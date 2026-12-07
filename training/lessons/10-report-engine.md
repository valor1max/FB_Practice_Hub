---
id: 10
slug: report-engine
title: The report engine
track: Rust API
minutes: 100
summary: How a user-designed report becomes one safe SQL statement: the catalog as the security boundary, data components at a fixed grain, a pure compile step with unit tests, typed decoding and saved reports.
---

# The report engine

**By the end of this lesson you can:** explain why the report builder can't
be used for SQL injection, add a new data component to the catalog, and test
compiler rules without a database.

The report builder was the main reason to write the API in Rust: let people
build their own reports from selected data components, *without* ever letting
their input become SQL. Strong types, exhaustive enums and pure functions
make that guarantee easy to state and easy to test.

## The pipeline

```
ReportSpec (JSON from the builder or a saved report)
   │ compile()  — pure: no database, fully unit-tested
   ▼
Compiled { sql, binds, columns, limit }
   │ run()      — inside db::scoped(): RLS, practice view, 10 s statement_timeout
   ▼
ReportResult { columns, rows: Vec<Vec<serde_json::Value>>, truncated }
```

The spec:

```json
{
  "source": "pursuits",
  "columns": ["pursuit", "stage", "est_value"],
  "filters": [{"field": "stage", "op": "in", "value": ["shaping", "proposal"]}],
  "group_by": [],
  "measures": [],
  "sort": [{"key": "est_value", "desc": true}],
  "limit": 100
}
```

List mode uses `columns`; summary mode uses `group_by` and `measures`
(`{"agg": "sum", "field": "est_value"}`).

## The catalog is the security boundary

`api/src/reports/catalog.rs` lists every **source** (data component) and
every **field**, with its SQL, as compile-time constants:

```rust
Source {
    key: "culture_events",
    label: "Tech talks, study groups, office hours",
    description: "One row per culture event.",
    from: "FROM culture.events e LEFT JOIN core.people h ON h.id = e.host_id WHERE true",
    requires: None,
    fields: &[
        f("kind", "Kind", "replace(e.kind, '_', ' ')", Text),
        f("title", "Title", "e.title", Text),
        f("held_on", "Date", "e.held_on", Date),
        f("host", "Host", "COALESCE(h.full_name, '')", Text),
        f("attendees", "Attendees",
          "(SELECT count(*) FROM culture.attendance a WHERE a.event_id = e.id)", Int),
    ],
    default_columns: &["kind", "title", "held_on", "host", "attendees"],
},
```

A request can only name things **by key**. The engine looks the key up and
splices in the constant; an unknown key is a 422 naming it ("People has no
field 'salary'"). Every user-supplied *value* travels as a bind parameter.
So the complete set of SQL the engine can ever produce is decided by
developers, in code review.

Consequences worth noticing:

- Removing a field from the catalog removes it from every saved report too;
  they fail validation with a clear message instead of running stale SQL.
- `requires: Some(Role::Lead)` gates a whole source (pursuits, recognition).
  The catalog endpoint only lists sources the caller may run, so the builder
  never offers what the engine would refuse.
- Scoping is free: the engine runs inside `db::scoped()`, so practice-run
  sources are filtered by RLS, and person-based sources include
  `core.in_practice_view(...)` in their `from`.

### Why pre-joined components, not "pick tables and join"

Each source has one **grain**: one row per person, per pursuit, per cert
held, per staffing link. Related facts are already joined in at that grain.
Free-form joins are how report tools produce silent row multiplication (join
certs to assignments and every count doubles). A fixed grain makes counts and
sums trustworthy.

## compile(): a pure function

```rust
pub fn compile(spec: &ReportSpec) -> Result<Compiled, AppError>
```

What it does, in order:

1. Looks up the source; checks the limit (1–5000) and the counts of
   filters, columns, groups and measures.
2. Builds the SELECT list, each field cast to its kind's Postgres type:
   `(e.held_on)::date AS c2`. Every output column then decodes as one of five
   Rust types, whatever the underlying SQL.
3. Checks each measure fits its field's kind (you can sum money, not names).
4. Rejects duplicate output columns.
5. Builds WHERE from the source's base condition plus each filter. Each
   operator is a `match` arm, and each value becomes a typed `Bind`:

   ```rust
   Op::Contains => {
       let p = param(Bind::Text(text_value(f, &flt.value)?));
       format!("strpos(lower({e}), lower({p})) > 0")
   }
   Op::In => {
       let p = param(Bind::TextList(list_value(f, &flt.value)?));
       format!("{e} = ANY({p})")
   }
   ```

6. Builds ORDER BY from **output positions** (`ORDER BY 2 DESC NULLS LAST`),
   never names, so nothing user-typed appears even as an identifier.
7. Appends `LIMIT limit + 1`: fetching one extra row is how `truncated` is
   detected without a second COUNT query.

Because it touches no database, every rule is a fast unit test:

```rust
#[test]
fn filter_values_are_bound_never_spliced() {
    let evil = "x'); DROP TABLE core.people; --";
    let c = compile(&spec(json!({
        "source": "people", "columns": ["person"],
        "filters": [{"field": "person", "op": "contains", "value": evil}]
    }))).unwrap();
    assert!(!c.sql.contains("DROP"));
    assert_eq!(c.binds, vec![Bind::Text(evil.into())]);
}
```

**Pure core, thin shell** is a design pattern worth stealing: put decisions
in pure functions you can test exhaustively, and keep the I/O layer around
them as small as possible.

## run(): execute and decode

```rust
sqlx::query("SET LOCAL statement_timeout = '10s'").execute(&mut **tx).await?;
let mut q = sqlx::query(&compiled.sql);
for b in &compiled.binds {
    q = match b { Bind::Text(s) => q.bind(s.clone()), Bind::Int(n) => q.bind(*n), … };
}
```

Then each cell is decoded by its column's `Kind` into a `serde_json::Value`:
real numbers, ISO date strings, booleans and nulls, so the console can format
them (money, percent, dates) from the column metadata alone. A new catalog
field needs no frontend change.

## Around the engine

- **Saved reports** store the spec as `jsonb`, are shared, and are
  re-validated on every run.
- **CSV export** is formula-safe: a cell starting with `=`, `+`, `-` or `@`
  gets a leading `'` so a spreadsheet won't execute it (CSV injection).
- **Authorization** is checked separately from compilation
  (`engine::authorize(src, &user)`), so tests can compile without a user.

## Try it

```bash
cargo test --manifest-path api/Cargo.toml reports
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' localhost:8080/api/reports/catalog \
  | python3 -c 'import sys,json; print([s["key"] for s in json.load(sys.stdin)["sources"]])'
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' -H 'Content-Type: application/json' \
  -d '{"source":"people","group_by":["seniority"]}' localhost:8080/api/reports/run
```

Then try a field that doesn't exist, and an aggregate that doesn't fit
(`{"agg":"sum","field":"person"}`), and read the 422s.

## Key terms

- **Data component (source)** — a catalog entry with a fixed FROM clause and grain, such as one row per pursuit.
- **Grain** — what one row represents; fixing it prevents double counting.
- **Catalog** — the compile-time list of sources and fields; the only SQL the engine can emit.
- **Pure function** — output depends only on input, with no I/O; trivially testable.
- **Bind** — a typed value sent as a query parameter.
- **Truncation detection** — fetching `limit + 1` rows to know whether more exist.
- **CSV injection** — spreadsheet formulas smuggled into exported cells; neutralized by prefixing `'`.

## Check your understanding

```quiz
{"q": "A saved report filters on `person contains \"'; DROP TABLE x; --\"`. Why is that harmless?", "options": ["The engine strips semicolons", "The value is sent as a bind parameter; only catalog constants become SQL text", "Postgres blocks DROP", "Reports are read-only"], "answer": 1, "why": "Filter values become Bind::Text and $n placeholders. The SQL text comes only from catalog constants and engine keywords chosen by match."}
```

```quiz
{"q": "Why does ORDER BY use positions like `ORDER BY 2 DESC` instead of column names?", "options": ["It's faster", "So nothing user-typed reaches the SQL, even as an identifier", "Postgres requires it with GROUP BY", "Names are ambiguous in JSON"], "answer": 1, "why": "Sort keys are matched against output columns, and only the resulting position number is written into the SQL."}
```

```quiz
{"q": "Why are sources pre-joined at a fixed grain instead of letting users join tables?", "options": ["Joins are slow", "Free-form joins silently multiply rows and corrupt counts and sums", "sqlx can't join", "To save memory"], "answer": 1, "why": "Joining two one-to-many relations multiplies rows. One grain per component keeps every aggregate correct."}
```

```quiz
{"q": "How does the engine know a result was truncated?", "options": ["A second COUNT(*) query", "It fetches limit + 1 rows; if it got more than limit, it drops the extra and sets truncated", "Postgres returns a flag", "It doesn't"], "answer": 1, "why": "One extra row answers 'are there more?' in the same query."}
```

```quiz
{"q": "Why is compile() kept free of database access?", "options": ["Rust forbids async in compile", "So every rule (validation, binding, injection resistance) can be unit-tested quickly without a database", "To make it faster at run time", "Because sqlx can't be used in modules"], "answer": 1, "why": "Pure core, thin shell: decisions in pure functions you can test exhaustively; I/O in a small run() step."}
```

## Lab 10: Study log, part 5: a report source

**Goal:** make study sessions available in the report builder.

1. In `api/src/reports/catalog.rs`, add a source to `SOURCES`:
   - `key: "study_log"`, a label and description ("One row per study
     session."), `requires: None`;
   - `from`: `growth.study_sessions s` joined to `core.people p` and LEFT
     JOIN `creds.cert_catalog c`, with base condition `WHERE true`;
   - fields at least: `person` (Text), `cert` (Text,
     `COALESCE(c.vendor || ' ' || c.name, '')`), `studied_on` (Date),
     `minutes` (Int), `notes` (Text);
   - `default_columns`: `person`, `studied_on`, `minutes`, `cert`.
2. Add a unit test in `engine.rs`'s test module that compiles
   `{"source": "study_log", "group_by": ["person"], "measures": [{"agg": "sum", "field": "minutes"}]}`
   and asserts the SQL contains `GROUP BY 1`.
3. `cargo test --manifest-path api/Cargo.toml`, restart the API, then
   `node training/check.mjs 10`. The checker reads the catalog, runs that
   summary report through the API, and runs the test suite.

**Hints**
- The existing test `catalog_keys_are_unique_and_defaults_exist` will catch
  a typo in `default_columns`.
- RLS scopes the table, so no extra condition is needed in `from`.
- Open `/reports/build` in the console afterwards: your source is there, with
  no frontend change.
