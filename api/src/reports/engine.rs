//! The report engine: ReportSpec (JSON from the builder, or a saved report)
//! -> validated plan -> one parameterized SQL statement -> typed rows.
//!
//! THE PIPELINE, and why it's shaped this way:
//!   1. `compile()` is a PURE function: spec in, SQL text + bind values +
//!      column metadata out, or a validation error naming exactly what's
//!      wrong. No database, so every rule is unit-tested below.
//!   2. `run()` executes the compiled statement inside the caller's scoped
//!      transaction (RLS + practice view apply) with a statement timeout.
//!   3. Rows are decoded by each column's Kind into serde_json values, so
//!      the client gets real numbers, dates as ISO strings, and nulls.
//!
//! The only strings that reach SQL text are catalog constants and engine
//! keywords chosen by enum match. Every user-supplied value is a bind ($n).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{postgres::PgRow, Postgres, Row, Transaction};

use super::catalog::{self, Field, Kind, Source};
use crate::{auth::AuthUser, error::AppError};

// ---------------------------------------------------------------------------
// The spec: what the builder sends and what a saved report stores
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportSpec {
    pub source: String,
    /// List mode: the fields to show, in order. Ignored in summary mode.
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default)]
    pub filters: Vec<Filter>,
    /// Summary mode: group by these fields...
    #[serde(default)]
    pub group_by: Vec<String>,
    /// ...and compute these. Summary mode = either list is non-empty.
    #[serde(default)]
    pub measures: Vec<Measure>,
    #[serde(default)]
    pub sort: Vec<Sort>,
    pub limit: Option<i64>,
    /// How to draw the result (Show Me). Presentation only: it never changes
    /// the SQL, but compile() checks every key it names is a column of the
    /// result, so a saved chart can't point at a field that was removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chart: Option<Chart>,
}

/// A chart over the report's OUTPUT columns (the keys in ReportResult).
/// Which slots a type uses:
///   bar / stacked_bar / line / area   x = category or date, y = measure,
///                                     series = optional 2nd grouping (color)
///   share                             x = the parts, y = measure
///   number                            y = the measure to show big
///   scatter                           x and y = two numbers, series = optional
///   heatmap                           x and y = two groupings, value = measure
///   table                             nothing: the plain table
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Chart {
    #[serde(rename = "type")]
    pub kind: ChartKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChartKind {
    Table,
    Number,
    Bar,
    StackedBar,
    Line,
    Area,
    Share,
    Scatter,
    Heatmap,
}

/// Date grouping: `"hired_on:month"` in group_by groups by the first day of
/// each month. The output column is keyed `hired_on__month`, still a date
/// (so it sorts and charts in time order), and carries `bucket` so the
/// console labels it "Nov 2026" rather than "2026-11-01".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Bucket {
    Week,
    Month,
    Quarter,
    Year,
}

impl Bucket {
    fn parse(s: &str) -> Option<Bucket> {
        match s {
            "week" => Some(Bucket::Week),
            "month" => Some(Bucket::Month),
            "quarter" => Some(Bucket::Quarter),
            "year" => Some(Bucket::Year),
            _ => None,
        }
    }
    fn word(self) -> &'static str {
        match self {
            Bucket::Week => "week",
            Bucket::Month => "month",
            Bucket::Quarter => "quarter",
            Bucket::Year => "year",
        }
    }
}

/// How one group_by entry groups its field:
///   "seniority"            Plain: each distinct value
///   "hired_on:month"       Bucket: dates by week/month/quarter/year
///   "tenure_years:bin:5"   Bin: numbers in ranges of 5 (0–5, 5–10, …)
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Grouping {
    Plain,
    Bucket(Bucket),
    Bin(f64),
}

/// Largest range width accepted (and the smallest is anything above 0).
const MAX_BIN: f64 = 1e15;

/// Split a group_by entry into its field key and how it groups. Words are
/// matched against closed lists; a bin width is parsed as a number and
/// travels as a bind, so nothing here reaches SQL as text.
pub fn parse_group(key: &str) -> Result<(&str, Grouping), AppError> {
    let Some((field, rest)) = key.split_once(':') else {
        return Ok((key, Grouping::Plain));
    };
    if let Some(width) = rest.strip_prefix("bin:") {
        let n: f64 = width
            .trim()
            .parse()
            .map_err(|_| bad(format!("'{width}' isn't a range width; use a number like 5")))?;
        if !(n.is_finite() && n > 0.0 && n <= MAX_BIN) {
            return Err(bad("a range width must be a number above 0"));
        }
        return Ok((field, Grouping::Bin(n)));
    }
    let b = Bucket::parse(rest)
        .ok_or_else(|| bad(format!("'{rest}' isn't a date grouping (use week, month, quarter or year)")))?;
    Ok((field, Grouping::Bucket(b)))
}

/// The output column key a grouping produces (mirrored by the console).
fn group_key(f: &Field, g: Grouping) -> String {
    match g {
        Grouping::Plain => f.key.to_string(),
        Grouping::Bucket(b) => format!("{}__{}", f.key, b.word()),
        Grouping::Bin(_) => format!("{}__bin", f.key),
    }
}

/// "5", "0.5", "2.25": a width as people write it, for labels.
fn width_text(n: f64) -> String {
    let s = format!("{n:.6}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Filter {
    pub field: String,
    pub op: Op,
    #[serde(default)]
    pub value: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Eq,
    Ne,
    Lt,
    Lte,
    Gt,
    Gte,
    Contains,
    NotContains,
    In,
    IsEmpty,
    NotEmpty,
    WithinNextDays,
    WithinLastDays,
    IsTrue,
    IsFalse,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Measure {
    pub agg: Agg,
    /// Omitted (or "") for `count`, which counts rows.
    #[serde(default)]
    pub field: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Agg {
    Count,
    CountDistinct,
    Sum,
    Avg,
    Min,
    Max,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sort {
    /// An OUTPUT column key: a field key, or a measure key like "sum__est_value".
    pub key: String,
    #[serde(default)]
    pub desc: bool,
}

// ---------------------------------------------------------------------------
// What each kind allows — also served to the builder by /catalog, so the UI
// only ever offers combinations the engine accepts.
// ---------------------------------------------------------------------------

/// What a filter's value must look like, so the builder renders the right input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ValueShape {
    None,
    Text,
    TextList,
    Number,
    Date,
    Days,
}

pub fn op_shape(op: Op, kind: Kind) -> ValueShape {
    match op {
        Op::IsEmpty | Op::NotEmpty | Op::IsTrue | Op::IsFalse => ValueShape::None,
        Op::WithinNextDays | Op::WithinLastDays => ValueShape::Days,
        Op::In => ValueShape::TextList,
        Op::Contains | Op::NotContains => ValueShape::Text,
        _ => match kind {
            Kind::Text => ValueShape::Text,
            Kind::Date => ValueShape::Date,
            _ => ValueShape::Number,
        },
    }
}

pub fn ops_for(kind: Kind) -> &'static [(Op, &'static str)] {
    match kind {
        Kind::Text => &[
            (Op::Eq, "is"), (Op::Ne, "is not"), (Op::Contains, "contains"),
            (Op::NotContains, "doesn't contain"), (Op::In, "is one of"),
            (Op::IsEmpty, "is empty"), (Op::NotEmpty, "is not empty"),
        ],
        Kind::Int | Kind::Number | Kind::Money | Kind::Percent => &[
            (Op::Eq, "="), (Op::Ne, "≠"), (Op::Lt, "<"), (Op::Lte, "≤"),
            (Op::Gt, ">"), (Op::Gte, "≥"), (Op::IsEmpty, "is empty"), (Op::NotEmpty, "is not empty"),
        ],
        Kind::Date => &[
            (Op::Eq, "on"), (Op::Lt, "before"), (Op::Gt, "after"),
            (Op::Lte, "on or before"), (Op::Gte, "on or after"),
            (Op::WithinNextDays, "in the next N days"), (Op::WithinLastDays, "in the last N days"),
            (Op::IsEmpty, "is empty"), (Op::NotEmpty, "is not empty"),
        ],
        Kind::Bool => &[(Op::IsTrue, "is yes"), (Op::IsFalse, "is no")],
    }
}

pub fn aggs_for(kind: Kind) -> &'static [Agg] {
    match kind {
        Kind::Int | Kind::Number | Kind::Money | Kind::Percent => {
            &[Agg::Sum, Agg::Avg, Agg::Min, Agg::Max, Agg::CountDistinct]
        }
        Kind::Date => &[Agg::Min, Agg::Max, Agg::CountDistinct],
        Kind::Text | Kind::Bool => &[Agg::CountDistinct],
    }
}

fn agg_word(a: Agg) -> &'static str {
    match a {
        Agg::Count => "count",
        Agg::CountDistinct => "count_distinct",
        Agg::Sum => "sum",
        Agg::Avg => "avg",
        Agg::Min => "min",
        Agg::Max => "max",
    }
}

fn agg_label(a: Agg) -> &'static str {
    match a {
        Agg::Count => "Count",
        Agg::CountDistinct => "Distinct",
        Agg::Sum => "Total",
        Agg::Avg => "Average",
        Agg::Min => "Earliest/lowest",
        Agg::Max => "Latest/highest",
    }
}

// ---------------------------------------------------------------------------
// Compilation
// ---------------------------------------------------------------------------

pub const DEFAULT_LIMIT: i64 = 500;
pub const MAX_LIMIT: i64 = 5000;
const MAX_COLUMNS: usize = 40;
const MAX_FILTERS: usize = 20;
const MAX_GROUPS: usize = 4;
const MAX_MEASURES: usize = 10;

/// A value to bind, already parsed into the Rust type its column needs.
#[derive(Debug, Clone, PartialEq)]
pub enum Bind {
    Text(String),
    TextList(Vec<String>),
    Int(i64),
    Float(f64),
    Date(chrono::NaiveDate),
    Days(i32),
}

#[derive(Debug, Clone, Serialize)]
pub struct OutColumn {
    pub key: String,
    pub label: String,
    pub kind: Kind,
    /// Set on a date grouped by week/month/quarter/year.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bucket: Option<Bucket>,
    /// Set on a number grouped into ranges: the width of each range. The
    /// value is the range's lower end, so 5 with bin 5 means "5 to under 10".
    /// A binned column is a grouping (a dimension), not a measure.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bin: Option<f64>,
}

#[derive(Debug)]
pub struct Compiled {
    pub sql: String,
    pub binds: Vec<Bind>,
    pub columns: Vec<OutColumn>,
    /// Rows requested from the client; the SQL fetches one more to detect
    /// truncation.
    pub limit: i64,
}

fn bad(msg: impl Into<String>) -> AppError {
    AppError::Validation(msg.into())
}

/// The expression for a field, cast to its kind's Postgres type. Every use
/// (select, filter, group) goes through this, so types always line up with
/// the bound values and with decode().
fn expr(f: &Field) -> String {
    format!("({})::{}", f.sql, f.kind.pg_type())
}

fn lookup<'a>(src: &'a Source, key: &str, purpose: &str) -> Result<&'a Field, AppError> {
    src.field(key)
        .ok_or_else(|| bad(format!("{} has no field '{key}' ({purpose})", src.label)))
}

/// Check the caller may use this source. Separate from compile() so tests can
/// compile without an AuthUser.
pub fn authorize(src: &Source, user: &AuthUser) -> Result<(), AppError> {
    match &src.requires {
        Some(role) => user.require(role.clone()),
        None => Ok(()),
    }
}

pub fn compile(spec: &ReportSpec) -> Result<Compiled, AppError> {
    let src = catalog::source(&spec.source)
        .ok_or_else(|| bad(format!("unknown data component '{}'", spec.source)))?;

    let limit = spec.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(bad(format!("row limit must be between 1 and {MAX_LIMIT}")));
    }
    if spec.filters.len() > MAX_FILTERS {
        return Err(bad(format!("at most {MAX_FILTERS} filters")));
    }

    let mut binds: Vec<Bind> = Vec::new();
    let mut select: Vec<String> = Vec::new();
    let mut columns: Vec<OutColumn> = Vec::new();
    let summary = !spec.group_by.is_empty() || !spec.measures.is_empty();
    let mut group_count = 0;

    if summary {
        if spec.group_by.len() > MAX_GROUPS {
            return Err(bad(format!("group by at most {MAX_GROUPS} fields")));
        }
        if spec.measures.len() > MAX_MEASURES {
            return Err(bad(format!("at most {MAX_MEASURES} measures")));
        }
        for key in &spec.group_by {
            let (field_key, grouping) = parse_group(key)?;
            let f = lookup(src, field_key, "group by")?;
            let out_key = group_key(f, grouping);
            match grouping {
                Grouping::Plain => {
                    select.push(expr(f));
                    columns.push(OutColumn { key: out_key, label: f.label.into(), kind: f.kind, bucket: None, bin: None });
                }
                Grouping::Bucket(b) => {
                    if f.kind != Kind::Date {
                        return Err(bad(format!("only dates can be grouped by {}; '{}' isn't a date", b.word(), f.label)));
                    }
                    select.push(format!("date_trunc('{}', {})::date", b.word(), expr(f)));
                    columns.push(OutColumn {
                        key: out_key,
                        label: format!("{} ({})", f.label, b.word()),
                        kind: Kind::Date,
                        bucket: Some(b),
                        bin: None,
                    });
                }
                Grouping::Bin(w) => {
                    if !matches!(f.kind, Kind::Int | Kind::Number | Kind::Money | Kind::Percent) {
                        return Err(bad(format!("only numbers can be grouped into ranges; '{}' isn't a number", f.label)));
                    }
                    if f.kind == Kind::Int && w.fract() != 0.0 {
                        return Err(bad(format!("'{}' is a whole number, so its ranges need a whole-number width", f.label)));
                    }
                    // Lower end of the value's range: floor(v / w) * w. The
                    // width is a bind; the same placeholder is used twice.
                    binds.push(Bind::Float(w));
                    let p = format!("${}", binds.len());
                    select.push(format!(
                        "(floor({}::float8 / {p}::float8) * {p}::float8)::{}",
                        expr(f),
                        f.kind.pg_type()
                    ));
                    columns.push(OutColumn {
                        key: out_key,
                        label: format!("{} (ranges of {})", f.label, width_text(w)),
                        kind: f.kind,
                        bucket: None,
                        bin: Some(w),
                    });
                }
            }
        }
        group_count = spec.group_by.len();
        // Grouping with no measure still deserves a number: count the rows.
        let default_count = [Measure { agg: Agg::Count, field: String::new() }];
        let measures: &[Measure] =
            if spec.measures.is_empty() { &default_count } else { &spec.measures };
        for m in measures {
            let (sql, col) = measure(src, m)?;
            select.push(sql);
            columns.push(col);
        }
    } else {
        let keys: Vec<&str> = if spec.columns.is_empty() {
            src.default_columns.to_vec()
        } else {
            spec.columns.iter().map(String::as_str).collect()
        };
        if keys.len() > MAX_COLUMNS {
            return Err(bad(format!("at most {MAX_COLUMNS} columns")));
        }
        for key in keys {
            let f = lookup(src, key, "column")?;
            select.push(expr(f));
            columns.push(OutColumn { key: f.key.into(), label: f.label.into(), kind: f.kind, bucket: None, bin: None });
        }
    }

    // Duplicate output keys would make sorting ambiguous and confuse the
    // table and CSV headers.
    let mut seen = std::collections::HashSet::new();
    for c in &columns {
        if !seen.insert(c.key.as_str()) {
            return Err(bad(format!("'{}' appears twice", c.label)));
        }
    }

    // WHERE: the source's base condition, then each filter ANDed on.
    let mut where_sql = String::new();
    for flt in &spec.filters {
        let f = lookup(src, &flt.field, "filter")?;
        where_sql.push_str(" AND ");
        where_sql.push_str(&filter_sql(f, flt, &mut binds)?);
    }

    // ORDER BY: output positions, never names, so nothing user-typed is
    // spliced in even as an identifier.
    let mut order: Vec<String> = Vec::new();
    for s in &spec.sort {
        let pos = columns
            .iter()
            .position(|c| c.key == s.key)
            .ok_or_else(|| bad(format!("can't sort by '{}': it isn't a column in this report", s.key)))?;
        order.push(format!("{} {} NULLS LAST", pos + 1, if s.desc { "DESC" } else { "ASC" }));
    }
    if order.is_empty() {
        order.push("1 ASC NULLS LAST".into());
    }

    if let Some(chart) = &spec.chart {
        check_chart(chart, &columns)?;
    }

    let select_sql = select
        .iter()
        .enumerate()
        .map(|(i, e)| format!("{e} AS c{i}"))
        .collect::<Vec<_>>()
        .join(", ");
    let mut sql = format!("SELECT {select_sql} {}{where_sql}", src.from);
    if summary && group_count > 0 {
        let groups = (1..=group_count).map(|i| i.to_string()).collect::<Vec<_>>().join(", ");
        sql.push_str(&format!(" GROUP BY {groups}"));
    }
    sql.push_str(&format!(" ORDER BY {} LIMIT {}", order.join(", "), limit + 1));

    Ok(Compiled { sql, binds, columns, limit })
}

/// Every key a chart names must be a column of this report's result.
fn check_chart(chart: &Chart, columns: &[OutColumn]) -> Result<(), AppError> {
    for (slot, key) in [("x", &chart.x), ("y", &chart.y), ("series", &chart.series), ("value", &chart.value)] {
        if let Some(k) = key {
            if !columns.iter().any(|c| &c.key == k) {
                return Err(bad(format!(
                    "the chart's {slot} uses '{k}', which isn't a column in this report; pick the chart again"
                )));
            }
        }
    }
    Ok(())
}

fn measure(src: &Source, m: &Measure) -> Result<(String, OutColumn), AppError> {
    if m.agg == Agg::Count {
        return Ok((
            "count(*)::int8".into(),
            OutColumn { key: "count".into(), label: "Count".into(), kind: Kind::Int, bucket: None, bin: None },
        ));
    }
    let f = lookup(src, &m.field, "measure")?;
    if !aggs_for(f.kind).contains(&m.agg) {
        return Err(bad(format!("can't take {} of '{}'", agg_label(m.agg).to_lowercase(), f.label)));
    }
    let e = expr(f);
    let (sql, kind) = match m.agg {
        Agg::CountDistinct => (format!("count(DISTINCT {e})::int8"), Kind::Int),
        Agg::Sum if f.kind == Kind::Int => (format!("sum({e})::int8"), Kind::Int),
        Agg::Sum => (format!("sum({e})::float8"), f.kind),
        Agg::Avg => (
            format!("avg({e})::float8"),
            if f.kind == Kind::Int { Kind::Number } else { f.kind },
        ),
        Agg::Min => (format!("min({e})"), f.kind),
        Agg::Max => (format!("max({e})"), f.kind),
        Agg::Count => unreachable!("handled above"),
    };
    Ok((
        sql,
        OutColumn {
            key: format!("{}__{}", agg_word(m.agg), f.key),
            label: format!("{} {}", agg_label(m.agg), f.label.to_lowercase()),
            kind,
            bucket: None, bin: None,
        },
    ))
}

fn filter_sql(f: &Field, flt: &Filter, binds: &mut Vec<Bind>) -> Result<String, AppError> {
    if !ops_for(f.kind).iter().any(|(op, _)| *op == flt.op) {
        return Err(bad(format!("that comparison doesn't apply to '{}'", f.label)));
    }
    let e = expr(f);
    // Push a bind and return its placeholder. Numbering is positional, so
    // the order binds are pushed IS the order they're bound in run().
    let mut param = |b: Bind| {
        binds.push(b);
        format!("${}", binds.len())
    };
    Ok(match flt.op {
        Op::IsEmpty if f.kind == Kind::Text => format!("({e} IS NULL OR {e} = '')"),
        Op::NotEmpty if f.kind == Kind::Text => format!("({e} IS NOT NULL AND {e} <> '')"),
        Op::IsEmpty => format!("{e} IS NULL"),
        Op::NotEmpty => format!("{e} IS NOT NULL"),
        Op::IsTrue => format!("{e} IS TRUE"),
        Op::IsFalse => format!("{e} IS FALSE"),
        Op::Contains => {
            let p = param(Bind::Text(text_value(f, &flt.value)?));
            format!("strpos(lower({e}), lower({p})) > 0")
        }
        Op::NotContains => {
            let p = param(Bind::Text(text_value(f, &flt.value)?));
            format!("({e} IS NULL OR strpos(lower({e}), lower({p})) = 0)")
        }
        Op::In => {
            let p = param(Bind::TextList(list_value(f, &flt.value)?));
            format!("{e} = ANY({p})")
        }
        Op::WithinNextDays => {
            let p = param(Bind::Days(days_value(f, &flt.value)?));
            format!("{e} BETWEEN current_date AND current_date + {p}::int4")
        }
        Op::WithinLastDays => {
            let p = param(Bind::Days(days_value(f, &flt.value)?));
            format!("{e} BETWEEN current_date - {p}::int4 AND current_date")
        }
        Op::Eq | Op::Ne | Op::Lt | Op::Lte | Op::Gt | Op::Gte => {
            let p = param(scalar_value(f, &flt.value)?);
            let sym = match flt.op {
                Op::Eq => "=",
                Op::Ne => "IS DISTINCT FROM",
                Op::Lt => "<",
                Op::Lte => "<=",
                Op::Gt => ">",
                _ => ">=",
            };
            format!("{e} {sym} {p}::{}", f.kind.pg_type())
        }
    })
}

// ---- value parsing: JSON from the builder -> the Rust type for the column --

fn text_value(f: &Field, v: &Value) -> Result<String, AppError> {
    let s = match v {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    };
    if s.is_empty() {
        return Err(bad(format!("enter a value to compare '{}' with", f.label)));
    }
    Ok(s)
}

fn list_value(f: &Field, v: &Value) -> Result<Vec<String>, AppError> {
    // Accept a JSON array or a comma-separated string ("watch, shaping").
    let items: Vec<String> = match v {
        Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).collect(),
        Value::String(s) => s.split(',').map(|s| s.trim().to_string()).collect(),
        _ => Vec::new(),
    };
    let items: Vec<String> = items.into_iter().filter(|s| !s.is_empty()).collect();
    if items.is_empty() {
        return Err(bad(format!("list at least one value for '{}'", f.label)));
    }
    Ok(items)
}

fn days_value(f: &Field, v: &Value) -> Result<i32, AppError> {
    let n = number(v).ok_or_else(|| bad(format!("enter a number of days for '{}'", f.label)))?;
    if !(0.0..=3650.0).contains(&n) || n.fract() != 0.0 {
        return Err(bad("days must be a whole number from 0 to 3650"));
    }
    Ok(n as i32)
}

fn number(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
    .filter(|n| n.is_finite())
}

fn scalar_value(f: &Field, v: &Value) -> Result<Bind, AppError> {
    match f.kind {
        Kind::Text => Ok(Bind::Text(text_value(f, v)?)),
        Kind::Date => {
            let s = v.as_str().unwrap_or("").trim();
            chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                .map(Bind::Date)
                .map_err(|_| bad(format!("'{}' needs a date (YYYY-MM-DD)", f.label)))
        }
        Kind::Int => {
            let n = number(v).ok_or_else(|| bad(format!("'{}' needs a number", f.label)))?;
            if n.fract() != 0.0 {
                return Err(bad(format!("'{}' needs a whole number", f.label)));
            }
            Ok(Bind::Int(n as i64))
        }
        Kind::Number | Kind::Money | Kind::Percent => number(v)
            .map(Bind::Float)
            .ok_or_else(|| bad(format!("'{}' needs a number", f.label))),
        Kind::Bool => Err(bad("yes/no fields use 'is yes' or 'is no'")),
    }
}

// ---------------------------------------------------------------------------
// Derived reports: drilling into a mark, and dashboard filters
// ---------------------------------------------------------------------------
// Both take a spec and return a NEW spec that compile() then validates like
// any other, so they can't produce anything a person couldn't have built by
// hand in the builder. Neither touches SQL.

/// DRILL DOWN: the rows behind one mark of a summarized report.
///
/// `point` names output columns of the summary (the keys a chart uses) and
/// the value clicked, e.g. {"seniority": "senior", "hired_on__year":
/// "2023-01-01"}. The result is a list report over the same component with
/// the same filters, plus one filter per point value:
///   plain value      is (or "is empty" for a blank)
///   date bucket      on or after the bucket's start AND before the next one
///   number range     ≥ the range's lower end AND < the lower end + width
///   yes/no           is yes / is no
/// An empty point drills into every row (a big-number chart).
pub fn drill(spec: &ReportSpec, point: &serde_json::Map<String, Value>) -> Result<ReportSpec, AppError> {
    let src = catalog::source(&spec.source)
        .ok_or_else(|| bad(format!("unknown data component '{}'", spec.source)))?;
    if spec.group_by.is_empty() && spec.measures.is_empty() {
        return Err(bad("this report already lists its rows"));
    }
    let mut filters = spec.filters.clone();
    // The component's usual columns, then each grouped field, so the rows
    // show why they matched.
    let mut columns: Vec<String> = src.default_columns.iter().map(|c| c.to_string()).collect();
    let mut matched = 0;
    for g in &spec.group_by {
        let (field_key, grouping) = parse_group(g)?;
        let f = lookup(src, field_key, "group by")?;
        if !columns.iter().any(|c| c == f.key) {
            columns.push(f.key.to_string());
        }
        let Some(v) = point.get(&group_key(f, grouping)) else { continue };
        matched += 1;
        filters.extend(point_filters(f, grouping, v)?);
    }
    if matched != point.len() {
        return Err(bad("that point names a column that isn't one of this report's groupings"));
    }
    Ok(ReportSpec {
        source: spec.source.clone(),
        columns,
        filters,
        group_by: Vec::new(),
        measures: Vec::new(),
        sort: Vec::new(),
        limit: Some(DEFAULT_LIMIT),
        chart: None,
    })
}

fn flt(f: &Field, op: Op, value: Value) -> Filter {
    Filter { field: f.key.to_string(), op, value }
}

fn point_filters(f: &Field, g: Grouping, v: &Value) -> Result<Vec<Filter>, AppError> {
    if v.is_null() {
        // A yes/no field has no "is empty"; its blanks can't be singled out,
        // so the drill leaves that grouping unfiltered.
        return Ok(if f.kind == Kind::Bool { vec![] } else { vec![flt(f, Op::IsEmpty, Value::Null)] });
    }
    Ok(match g {
        Grouping::Bucket(b) => {
            let start = v
                .as_str()
                .and_then(|s| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
                .ok_or_else(|| bad(format!("'{}' needs a date", f.label)))?;
            let months = |n| start.checked_add_months(chrono::Months::new(n));
            let end = match b {
                Bucket::Week => start.checked_add_days(chrono::Days::new(7)),
                Bucket::Month => months(1),
                Bucket::Quarter => months(3),
                Bucket::Year => months(12),
            }
            .ok_or_else(|| bad("that date is out of range"))?;
            vec![
                flt(f, Op::Gte, Value::String(start.to_string())),
                flt(f, Op::Lt, Value::String(end.to_string())),
            ]
        }
        Grouping::Bin(w) => {
            let lo = number(v).ok_or_else(|| bad(format!("'{}' needs a number", f.label)))?;
            vec![flt(f, Op::Gte, serde_json::json!(lo)), flt(f, Op::Lt, serde_json::json!(lo + w))]
        }
        Grouping::Plain => match f.kind {
            Kind::Bool => vec![flt(f, if v.as_bool() == Some(true) { Op::IsTrue } else { Op::IsFalse }, Value::Null)],
            Kind::Text if v.as_str().is_some_and(|s| s.trim().is_empty()) => vec![flt(f, Op::IsEmpty, Value::Null)],
            _ => vec![flt(f, Op::Eq, v.clone())],
        },
    })
}

/// What a dashboard's filter bar holds right now.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct DashFilters {
    /// YYYY-MM-DD, inclusive.
    #[serde(default)]
    pub date_from: Option<String>,
    #[serde(default)]
    pub date_to: Option<String>,
    /// Field key -> the values chosen ("seniority" -> ["senior", "lead"]).
    #[serde(default)]
    pub values: std::collections::BTreeMap<String, Vec<String>>,
}

/// How a dashboard tile picks the date its date range applies to.
pub const DATE_FIELD_NONE: &str = "none";

#[derive(Debug)]
pub struct Applied {
    pub spec: ReportSpec,
    /// Label of the date field the range was applied to, if any.
    pub date_field: Option<&'static str>,
    /// Labels of chosen filters this tile's data has no field for.
    pub not_applied: Vec<String>,
}

/// The date field a tile's date range applies to. `choice` is the tile's
/// setting: None = automatic (the first date the report groups by), "none" =
/// never, or a field key.
pub fn tile_date_field(spec: &ReportSpec, choice: Option<&str>) -> Result<Option<&'static Field>, AppError> {
    let src = catalog::source(&spec.source)
        .ok_or_else(|| bad(format!("unknown data component '{}'", spec.source)))?;
    match choice {
        Some(DATE_FIELD_NONE) => Ok(None),
        Some(k) => {
            let f = lookup(src, k, "dashboard date range")?;
            if f.kind != Kind::Date {
                return Err(bad(format!("'{}' isn't a date, so a date range can't apply to it", f.label)));
            }
            Ok(Some(f))
        }
        None => {
            for g in &spec.group_by {
                let (k, _) = parse_group(g)?;
                if let Some(f) = src.field(k).filter(|f| f.kind == Kind::Date) {
                    return Ok(Some(f));
                }
            }
            Ok(None)
        }
    }
}

/// DASHBOARD FILTERS: the tile's report, narrowed by the dashboard's filter
/// bar. The date range lands on the tile's date field; each value filter
/// becomes "is one of" on the field with that key, where the tile's
/// component has it as text. Filters a component has no field for are
/// reported back, so the tile can say it isn't narrowed by them.
pub fn apply_dashboard(spec: &ReportSpec, date_choice: Option<&str>, chosen: &DashFilters) -> Result<Applied, AppError> {
    let src = catalog::source(&spec.source)
        .ok_or_else(|| bad(format!("unknown data component '{}'", spec.source)))?;
    let mut out = spec.clone();
    let mut not_applied = Vec::new();
    let date_field = tile_date_field(spec, date_choice)?;

    let parse = |s: &Option<String>| -> Result<Option<chrono::NaiveDate>, AppError> {
        match s.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            None => Ok(None),
            Some(d) => chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d")
                .map(Some)
                .map_err(|_| bad(format!("'{d}' isn't a date (YYYY-MM-DD)"))),
        }
    };
    let (from, to) = (parse(&chosen.date_from)?, parse(&chosen.date_to)?);
    if let (Some(a), Some(b)) = (from, to) {
        if a > b {
            return Err(bad("the date range starts after it ends"));
        }
    }
    if from.is_some() || to.is_some() {
        match date_field {
            Some(f) => {
                if let Some(a) = from {
                    out.filters.push(flt(f, Op::Gte, Value::String(a.to_string())));
                }
                if let Some(b) = to {
                    out.filters.push(flt(f, Op::Lte, Value::String(b.to_string())));
                }
            }
            None => not_applied.push("Date range".to_string()),
        }
    }

    for (key, values) in &chosen.values {
        let values: Vec<Value> = values
            .iter()
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
            .map(|v| Value::String(v.to_string()))
            .collect();
        if values.is_empty() {
            continue;
        }
        match src.field(key).filter(|f| f.kind == Kind::Text) {
            Some(f) => out.filters.push(flt(f, Op::In, Value::Array(values))),
            None => not_applied.push(field_label_anywhere(key).unwrap_or(key).to_string()),
        }
    }
    Ok(Applied { spec: out, date_field: date_field.map(|f| f.label), not_applied })
}

/// A field's label from whichever component has it (keys mean the same
/// thing across components: "seniority" is always a person's seniority).
pub fn field_label_anywhere(key: &str) -> Option<&'static str> {
    catalog::SOURCES.iter().find_map(|s| s.field(key)).map(|f| f.label)
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct ReportResult {
    pub columns: Vec<OutColumn>,
    pub rows: Vec<Vec<Value>>,
    /// True when more rows matched than the limit allowed.
    pub truncated: bool,
}

pub async fn run(
    tx: &mut Transaction<'_, Postgres>,
    compiled: &Compiled,
) -> Result<ReportResult, AppError> {
    // A runaway report (or a future catalog field with an expensive
    // subquery) fails fast instead of holding a connection. SET LOCAL ends
    // with the transaction.
    sqlx::query("SET LOCAL statement_timeout = '10s'").execute(&mut **tx).await?;

    let mut q = sqlx::query(&compiled.sql);
    for b in &compiled.binds {
        q = match b {
            Bind::Text(s) => q.bind(s.clone()),
            Bind::TextList(v) => q.bind(v.clone()),
            Bind::Int(n) => q.bind(*n),
            Bind::Float(n) => q.bind(*n),
            Bind::Date(d) => q.bind(*d),
            Bind::Days(n) => q.bind(*n),
        };
    }
    let mut pg_rows = q.fetch_all(&mut **tx).await?;
    let truncated = pg_rows.len() as i64 > compiled.limit;
    pg_rows.truncate(compiled.limit as usize);

    let mut rows = Vec::with_capacity(pg_rows.len());
    for r in &pg_rows {
        let mut out = Vec::with_capacity(compiled.columns.len());
        for (i, c) in compiled.columns.iter().enumerate() {
            out.push(decode(r, i, c.kind)?);
        }
        rows.push(out);
    }
    Ok(ReportResult { columns: compiled.columns.clone(), rows, truncated })
}

fn decode(r: &PgRow, i: usize, kind: Kind) -> Result<Value, AppError> {
    Ok(match kind {
        Kind::Text => r.try_get::<Option<String>, _>(i)?.map(Value::from).unwrap_or(Value::Null),
        Kind::Int => r.try_get::<Option<i64>, _>(i)?.map(Value::from).unwrap_or(Value::Null),
        Kind::Number | Kind::Money | Kind::Percent => r
            .try_get::<Option<f64>, _>(i)?
            // JSON has no NaN/Infinity; serde_json would turn them into null
            // anyway, but say so explicitly.
            .and_then(serde_json::Number::from_f64)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        Kind::Date => r
            .try_get::<Option<chrono::NaiveDate>, _>(i)?
            .map(|d| Value::from(d.format("%Y-%m-%d").to_string()))
            .unwrap_or(Value::Null),
        Kind::Bool => r.try_get::<Option<bool>, _>(i)?.map(Value::from).unwrap_or(Value::Null),
    })
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/// RFC 4180 CSV with one extra rule: cells that a spreadsheet would treat as
/// a formula (leading = + - @, tab, CR) get a leading apostrophe. A pursuit
/// named "=HYPERLINK(...)" must open in Excel as text, not run.
pub fn to_csv(result: &ReportResult) -> String {
    fn cell(v: &Value) -> String {
        let raw = match v {
            Value::Null => String::new(),
            Value::Bool(b) => if *b { "yes".into() } else { "no".into() },
            Value::String(s) => s.clone(),
            // 48000000.0 -> "48000000": spreadsheets read both, people
            // read the second.
            Value::Number(n) => match n.as_f64() {
                Some(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", f as i64),
                _ => n.to_string(),
            },
            other => other.to_string(),
        };
        let guarded = if matches!(v, Value::String(_))
            && raw.starts_with(['=', '+', '-', '@', '\t', '\r'])
        {
            format!("'{raw}")
        } else {
            raw
        };
        if guarded.contains([',', '"', '\n', '\r']) {
            format!("\"{}\"", guarded.replace('"', "\"\""))
        } else {
            guarded
        }
    }
    let mut out = String::new();
    let header: Vec<String> =
        result.columns.iter().map(|c| cell(&Value::from(c.label.clone()))).collect();
    out.push_str(&header.join(","));
    out.push_str("\r\n");
    for row in &result.rows {
        out.push_str(&row.iter().map(cell).collect::<Vec<_>>().join(","));
        out.push_str("\r\n");
    }
    out
}

// ---------------------------------------------------------------------------
// Tests: every rule above, without a database
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn spec(v: Value) -> ReportSpec {
        serde_json::from_value(v).expect("valid spec json")
    }

    #[test]
    fn list_mode_uses_defaults_and_casts() {
        let c = compile(&spec(json!({"source": "pursuits"}))).unwrap();
        assert_eq!(c.columns[0].key, "pursuit");
        assert!(c.sql.starts_with("SELECT (o.name)::text AS c0"));
        assert!(c.sql.contains("FROM capture.opportunities o WHERE true"));
        assert!(c.sql.ends_with("ORDER BY 1 ASC NULLS LAST LIMIT 501"));
        assert!(c.binds.is_empty());
    }

    #[test]
    fn filter_values_are_bound_never_spliced() {
        let evil = "x'); DROP TABLE core.people; --";
        let c = compile(&spec(json!({
            "source": "people",
            "columns": ["person"],
            "filters": [{"field": "person", "op": "contains", "value": evil}]
        })))
        .unwrap();
        assert!(!c.sql.contains("DROP"));
        assert!(c.sql.contains("strpos(lower((p.full_name)::text), lower($1)) > 0"));
        assert_eq!(c.binds, vec![Bind::Text(evil.into())]);
    }

    #[test]
    fn unknown_keys_are_rejected_with_the_key_named() {
        let e = compile(&spec(json!({"source": "people", "columns": ["salary"]}))).unwrap_err();
        assert!(e.to_string().contains("'salary'"));
        let e = compile(&spec(json!({"source": "payroll"}))).unwrap_err();
        assert!(e.to_string().contains("payroll"));
    }

    #[test]
    fn summary_mode_groups_by_position_and_names_measures() {
        let c = compile(&spec(json!({
            "source": "pursuits",
            "group_by": ["stage"],
            "measures": [{"agg": "sum", "field": "est_value"}, {"agg": "count"}],
            "sort": [{"key": "sum__est_value", "desc": true}]
        })))
        .unwrap();
        assert!(c.sql.contains("sum((o.est_value)::float8)::float8 AS c1"));
        assert!(c.sql.contains("count(*)::int8 AS c2"));
        assert!(c.sql.contains("GROUP BY 1"));
        assert!(c.sql.contains("ORDER BY 2 DESC NULLS LAST"));
        assert_eq!(c.columns[1].kind, Kind::Money);
    }

    #[test]
    fn grouping_without_measures_counts_rows() {
        let c = compile(&spec(json!({"source": "certifications", "group_by": ["status"]}))).unwrap();
        assert_eq!(c.columns.last().unwrap().key, "count");
    }

    #[test]
    fn aggregates_must_fit_the_kind() {
        let e = compile(&spec(json!({
            "source": "people", "measures": [{"agg": "sum", "field": "person"}]
        })))
        .unwrap_err();
        assert!(e.to_string().contains("total"));
    }

    #[test]
    fn ops_must_fit_the_kind_and_values_must_parse() {
        let wrong_op = compile(&spec(json!({
            "source": "pursuits", "filters": [{"field": "est_value", "op": "contains", "value": "1"}]
        })));
        assert!(wrong_op.is_err());
        let bad_date = compile(&spec(json!({
            "source": "pursuits", "filters": [{"field": "recompete_on", "op": "gt", "value": "next year"}]
        })));
        assert!(bad_date.unwrap_err().to_string().contains("YYYY-MM-DD"));
        let ok = compile(&spec(json!({
            "source": "pursuits",
            "filters": [
                {"field": "recompete_on", "op": "within_next_days", "value": 365},
                {"field": "stage", "op": "in", "value": "watch, shaping"},
                {"field": "pwin_pct", "op": "gte", "value": "40"}
            ]
        })))
        .unwrap();
        assert_eq!(
            ok.binds,
            vec![
                Bind::Days(365),
                Bind::TextList(vec!["watch".into(), "shaping".into()]),
                Bind::Float(40.0)
            ]
        );
        assert!(ok.sql.contains("= ANY($2)"));
        assert!(ok.sql.contains(">= $3::float8"));
    }

    #[test]
    fn sorting_only_by_output_columns() {
        let e = compile(&spec(json!({
            "source": "people", "columns": ["person"], "sort": [{"key": "email"}]
        })))
        .unwrap_err();
        assert!(e.to_string().contains("isn't a column"));
    }

    #[test]
    fn limits_are_enforced() {
        assert!(compile(&spec(json!({"source": "people", "limit": 0}))).is_err());
        assert!(compile(&spec(json!({"source": "people", "limit": 5001}))).is_err());
        let c = compile(&spec(json!({"source": "people", "limit": 25}))).unwrap();
        assert!(c.sql.ends_with("LIMIT 26"));
    }

    #[test]
    fn duplicate_columns_are_rejected() {
        assert!(compile(&spec(json!({"source": "people", "columns": ["person", "person"]}))).is_err());
    }

    #[test]
    fn csv_quotes_and_defuses_formulas() {
        let r = ReportResult {
            columns: vec![
                OutColumn { key: "a".into(), label: "Name".into(), kind: Kind::Text, bucket: None, bin: None },
                OutColumn { key: "b".into(), label: "Value".into(), kind: Kind::Money, bucket: None, bin: None },
            ],
            rows: vec![
                vec![json!("=HYPERLINK(\"x\")"), json!(-5.5)],
                vec![json!("Big"), json!(48000000.0)],
                vec![json!("Smith, \"Jo\""), Value::Null],
            ],
            truncated: false,
        };
        let csv = to_csv(&r);
        assert_eq!(
            csv,
            "Name,Value\r\n\"'=HYPERLINK(\"\"x\"\")\",-5.5\r\nBig,48000000\r\n\"Smith, \"\"Jo\"\"\",\r\n"
        );
    }

    #[test]
    fn date_grouping_truncates_and_keys_by_bucket() {
        let c = compile(&spec(json!({
            "source": "people", "group_by": ["hired_on:quarter"],
            "sort": [{"key": "hired_on__quarter"}]
        }))).unwrap();
        assert!(c.sql.contains("date_trunc('quarter', (p.hired_on)::date)::date AS c0"), "{}", c.sql);
        assert_eq!(c.columns[0].key, "hired_on__quarter");
        assert_eq!(c.columns[0].label, "Hired (quarter)");
        assert_eq!(c.columns[0].bucket, Some(Bucket::Quarter));
        assert!(c.sql.contains("GROUP BY 1"));
    }

    #[test]
    fn date_grouping_rejects_unknown_buckets_and_non_dates() {
        let e = compile(&spec(json!({"source": "people", "group_by": ["hired_on:decade"]}))).unwrap_err();
        assert!(e.to_string().contains("isn't a date grouping"), "{e}");
        let e = compile(&spec(json!({"source": "people", "group_by": ["seniority:month"]}))).unwrap_err();
        assert!(e.to_string().contains("only dates"), "{e}");
        // The bucket is never spliced from input: an injection attempt is just an unknown bucket.
        let e = compile(&spec(json!({"source": "people", "group_by": ["hired_on:month') --"]}))).unwrap_err();
        assert!(e.to_string().contains("isn't a date grouping"), "{e}");
    }

    #[test]
    fn number_ranges_bind_the_width_and_key_by_field() {
        let c = compile(&spec(json!({
            "source": "people", "group_by": ["tenure_years:bin:2.5"],
            "filters": [{"field": "seniority", "op": "eq", "value": "senior"}]
        }))).unwrap();
        // The width is $1 (pushed while building SELECT); the filter is $2.
        assert!(c.sql.contains("(floor((round(((current_date - p.hired_on) / 365.25)::numeric, 1))::float8::float8 / $1::float8) * $1::float8)::float8 AS c0"), "{}", c.sql);
        assert_eq!(c.binds, vec![Bind::Float(2.5), Bind::Text("senior".into())]);
        assert!(c.sql.contains("= $2::text"), "{}", c.sql);
        assert_eq!(c.columns[0].key, "tenure_years__bin");
        assert_eq!(c.columns[0].label, "Tenure (years) (ranges of 2.5)");
        assert_eq!(c.columns[0].bin, Some(2.5));
    }

    #[test]
    fn number_ranges_reject_bad_widths_and_non_numbers() {
        for (g, msg) in [
            ("tenure_years:bin:0", "above 0"),
            ("tenure_years:bin:-3", "above 0"),
            ("tenure_years:bin:abc", "isn't a range width"),
            ("tenure_years:bin:1); DROP", "isn't a range width"),
            ("seniority:bin:5", "only numbers"),
            ("current_certs:bin:1.5", "whole-number width"),
        ] {
            let e = compile(&spec(json!({"source": "people", "group_by": [g]}))).unwrap_err();
            assert!(e.to_string().contains(msg), "{g}: {e}");
        }
    }

    fn point(v: Value) -> serde_json::Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn drill_turns_a_mark_into_filters_on_the_same_rows() {
        let summary = spec(json!({
            "source": "people",
            "filters": [{"field": "is_active", "op": "is_true"}],
            "group_by": ["seniority", "hired_on:quarter", "tenure_years:bin:5", "is_active"],
            "chart": {"type": "bar", "x": "seniority", "y": "count"}
        }));
        let d = drill(&summary, &point(json!({
            "seniority": "senior",
            "hired_on__quarter": "2026-10-01",
            "tenure_years__bin": 5.0,
            "is_active": false
        }))).unwrap();
        assert!(d.group_by.is_empty() && d.measures.is_empty() && d.chart.is_none());
        assert_eq!(d.columns, ["person", "title", "seniority", "practices", "current_load", "hired_on", "tenure_years", "is_active"]);
        let got: Vec<(String, Op, Value)> = d.filters.iter().map(|f| (f.field.clone(), f.op, f.value.clone())).collect();
        assert_eq!(got, vec![
            ("is_active".into(), Op::IsTrue, Value::Null),        // the report's own filter stays
            ("seniority".into(), Op::Eq, json!("senior")),
            ("hired_on".into(), Op::Gte, json!("2026-10-01")),
            ("hired_on".into(), Op::Lt, json!("2027-01-01")),     // quarter end crosses the year
            ("tenure_years".into(), Op::Gte, json!(5.0)),
            ("tenure_years".into(), Op::Lt, json!(10.0)),
            ("is_active".into(), Op::IsFalse, Value::Null),
        ]);
        // The drilled report is itself a valid report.
        compile(&d).unwrap();
    }

    #[test]
    fn drill_handles_blanks_whole_reports_and_bad_points() {
        let summary = spec(json!({"source": "people", "group_by": ["seniority", "hired_on:week"]}));
        let d = drill(&summary, &point(json!({"seniority": null, "hired_on__week": "2026-12-28"}))).unwrap();
        let ops: Vec<(&str, Op)> = d.filters.iter().map(|f| (f.field.as_str(), f.op)).collect();
        assert_eq!(ops, [("seniority", Op::IsEmpty), ("hired_on", Op::Gte), ("hired_on", Op::Lt)]);
        assert_eq!(d.filters[2].value, json!("2027-01-04"));
        compile(&d).unwrap();

        // A big number (measures, no groups) drills into every row.
        let total = spec(json!({"source": "people", "measures": [{"agg": "count"}]}));
        assert!(drill(&total, &point(json!({}))).unwrap().filters.is_empty());

        let e = drill(&summary, &point(json!({"title": "x"}))).unwrap_err();
        assert!(e.to_string().contains("isn't one of this report's groupings"), "{e}");
        let e = drill(&spec(json!({"source": "people"})), &point(json!({}))).unwrap_err();
        assert!(e.to_string().contains("already lists"), "{e}");
    }

    #[test]
    fn dashboard_filters_land_on_matching_fields_and_report_the_rest() {
        let by_year = spec(json!({"source": "people", "group_by": ["hired_on:year", "seniority"]}));
        let chosen = DashFilters {
            date_from: Some("2024-01-01".into()),
            date_to: Some("2025-12-31".into()),
            values: [
                ("seniority".to_string(), vec!["senior".to_string(), " lead ".to_string()]),
                ("stage".to_string(), vec!["capture".to_string()]),
                ("practices".to_string(), vec![]),
            ].into_iter().collect(),
        };
        let a = apply_dashboard(&by_year, None, &chosen).unwrap();
        assert_eq!(a.date_field, Some("Hired"));
        assert_eq!(a.not_applied, ["Stage"]);
        let got: Vec<(String, Op, Value)> = a.spec.filters.iter().map(|f| (f.field.clone(), f.op, f.value.clone())).collect();
        assert_eq!(got, vec![
            ("hired_on".into(), Op::Gte, json!("2024-01-01")),
            ("hired_on".into(), Op::Lte, json!("2025-12-31")),
            ("seniority".into(), Op::In, json!(["senior", "lead"])),
        ]);
        compile(&a.spec).unwrap();

        // No date grouping and no chosen date field: the range is reported, not guessed.
        let plain = spec(json!({"source": "people", "group_by": ["seniority"]}));
        let a = apply_dashboard(&plain, None, &chosen).unwrap();
        assert_eq!(a.date_field, None);
        assert_eq!(a.not_applied, ["Date range", "Stage"]);
        // ...unless the tile names one, or says never.
        assert_eq!(apply_dashboard(&plain, Some("hired_on"), &chosen).unwrap().date_field, Some("Hired"));
        assert_eq!(apply_dashboard(&by_year, Some(DATE_FIELD_NONE), &chosen).unwrap().date_field, None);

        let e = apply_dashboard(&plain, Some("seniority"), &chosen).unwrap_err();
        assert!(e.to_string().contains("isn't a date"), "{e}");
        let backwards = DashFilters { date_from: Some("2026-02-01".into()), date_to: Some("2026-01-01".into()), ..Default::default() };
        assert!(apply_dashboard(&by_year, None, &backwards).unwrap_err().to_string().contains("starts after"));
    }

    #[test]
    fn chart_keys_must_be_result_columns() {
        let ok = compile(&spec(json!({
            "source": "people", "group_by": ["seniority"],
            "chart": {"type": "bar", "x": "seniority", "y": "count"}
        })));
        assert!(ok.is_ok());
        let e = compile(&spec(json!({
            "source": "people", "group_by": ["seniority"],
            "chart": {"type": "bar", "x": "title", "y": "count"}
        }))).unwrap_err();
        assert!(e.to_string().contains("chart's x uses 'title'"), "{e}");
    }

    #[test]
    fn chart_round_trips_through_json() {
        let s = spec(json!({"source": "people", "chart": {"type": "stacked_bar", "x": "a", "series": "b"}}));
        let back = serde_json::to_value(&s).unwrap();
        assert_eq!(back["chart"], json!({"type": "stacked_bar", "x": "a", "series": "b"}));
        // Old saved specs (no chart) still load, and don't grow a null.
        let old = spec(json!({"source": "people"}));
        assert!(serde_json::to_value(&old).unwrap().get("chart").is_none());
    }
}
