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
            // "field" or "field:bucket". The bucket word is matched against
            // a closed list; only the matched constant reaches SQL.
            let (field_key, bucket) = match key.split_once(':') {
                Some((k, b)) => (
                    k,
                    Some(Bucket::parse(b).ok_or_else(|| {
                        bad(format!("'{b}' isn't a date grouping (use week, month, quarter or year)"))
                    })?),
                ),
                None => (key.as_str(), None),
            };
            let f = lookup(src, field_key, "group by")?;
            match bucket {
                None => {
                    select.push(expr(f));
                    columns.push(OutColumn { key: f.key.into(), label: f.label.into(), kind: f.kind, bucket: None });
                }
                Some(b) => {
                    if f.kind != Kind::Date {
                        return Err(bad(format!("only dates can be grouped by {}; '{}' isn't a date", b.word(), f.label)));
                    }
                    select.push(format!("date_trunc('{}', {})::date", b.word(), expr(f)));
                    columns.push(OutColumn {
                        key: format!("{}__{}", f.key, b.word()),
                        label: format!("{} ({})", f.label, b.word()),
                        kind: Kind::Date,
                        bucket: Some(b),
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
            columns.push(OutColumn { key: f.key.into(), label: f.label.into(), kind: f.kind, bucket: None });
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
            OutColumn { key: "count".into(), label: "Count".into(), kind: Kind::Int, bucket: None },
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
            bucket: None,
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
                OutColumn { key: "a".into(), label: "Name".into(), kind: Kind::Text, bucket: None },
                OutColumn { key: "b".into(), label: "Value".into(), kind: Kind::Money, bucket: None },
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
