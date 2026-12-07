---
id: 08
slug: sqlx-and-errors
title: sqlx, transactions and error handling
track: Rust API
minutes: 120
summary: The connection pool, parameterized queries, mapping rows to structs, transactions, and turning every failure into the right HTTP answer.
---

# sqlx, transactions and error handling

**By the end of this lesson you can:** write inserts, updates and reads with
sqlx that can't be SQL-injected, map Postgres types to Rust correctly, and
turn database errors into helpful 422s instead of 500s.

## The pool

```rust
let pool = PgPoolOptions::new()
    .max_connections(10)
    .acquire_timeout(Duration::from_secs(5))
    .connect(database_url).await?;
```

Opening a Postgres connection costs a TCP (and TLS) handshake plus a new
backend process. A **pool** keeps warm connections and lends one to each
transaction. Postgres allows about 100 connections in total, so 10 per API
replica leaves room for other replicas, monitoring and you in psql. If all 10
are busy, a request waits up to 5 seconds, then fails, instead of queueing
forever.

## Four ways to run a query

| Call | Returns | Use for |
|---|---|---|
| `sqlx::query("…")` | rows you read by hand, or a count via `.execute` | statements with no result (`SET LOCAL`, `DELETE`) |
| `sqlx::query_as::<_, T>("…")` | `T` per row, via `#[derive(FromRow)]` | almost every read |
| `sqlx::query_scalar("…")` | one value per row | `RETURNING id`, `SELECT count(*)` |
| `sqlx::query!` / `query_as!` macros | the same, **checked against the live database at compile time** | a planned "phase 2": needs a database at build time |

Then pick how many rows you expect:

| Method | Gives | When zero rows |
|---|---|---|
| `.fetch_all` | `Vec<T>` | empty Vec |
| `.fetch_one` | `T` | error (`RowNotFound`) |
| `.fetch_optional` | `Option<T>` | `None` (you decide: 404?) |
| `.execute` | rows affected | 0 |

## Parameters are bound, never pasted

```rust
sqlx::query_as::<_, Person>(
    "SELECT … FROM core.people WHERE ($1::boolean IS NULL OR is_active = $1)
                                AND ($2::text    IS NULL OR seniority = $2)")
.bind(f.active)        // Option<bool>
.bind(f.seniority)     // Option<String>
```

`$1`, `$2` are placeholders. sqlx sends the SQL text and the values
**separately** (the Postgres extended protocol), so a value can never be
interpreted as SQL. Injection is structurally impossible, not merely
"escaped correctly".

The `($1 IS NULL OR col = $1)` trick makes each filter optional inside one
static query: pass `None` and that line is always true.

The only places the code builds SQL text with `format!` are (a) fixed
role names in `db::scoped`, (b) constant SQL fragments like `EVENT_SELECT`,
and (c) the report engine splicing **catalog constants** (lesson 10). Never
`format!` a value that came from a request.

## Rows to structs

`#[derive(sqlx::FromRow)]` matches **column names** to **field names**, so
aliases matter:

```rust
SELECT id, full_name, email::text AS email, …
```

`email` is `citext`, which sqlx doesn't map by default; `::text AS email`
casts it and keeps the name. The same trick handles enums
(`l.category::text AS category`).

### Type mapping cheat sheet

| Postgres | Rust |
|---|---|
| `uuid` | `uuid::Uuid` |
| `text`, `varchar` | `String` |
| `int4` (`int`) | `i32` |
| `int8` (`bigint`), **`count(*)`** | `i64` |
| `float8` | `f64` |
| `numeric` | cast to `float8` (or use a decimal type) |
| `bool` | `bool` |
| `date` | `chrono::NaiveDate` |
| `timestamptz` | `chrono::DateTime<chrono::Utc>` |
| `text[]` | `Vec<String>` |
| `jsonb` | `serde_json::Value` or `sqlx::types::Json<T>` |
| any nullable column | `Option<…>` |

Mismatches compile fine and fail **at run time** with a decode error naming
the column ("mismatched types; Rust type `i32` is not compatible with SQL type
`INT8`"). `count(*)` and `sum(int)` are `bigint`. When unsure, cast in SQL
(`::int8`) so the type is explicit.

## Writing: RETURNING and PATCH

```rust
INSERT INTO core.people (full_name, email, title, seniority, hired_on)
VALUES ($1, $2, $3, COALESCE($4, 'developer'), $5)
RETURNING id, full_name, …
```

`RETURNING` sends back the stored row, with database defaults and generated
ids, in the same round trip.

PATCH (change only the fields sent) is one static statement:

```sql
UPDATE core.people SET
    full_name = COALESCE($2, full_name),   -- None → keep the current value
    title     = COALESCE($3, title)
WHERE id = $1
RETURNING …
```

## Transactions

```rust
let mut tx = db::scoped(&state.pool, &user).await?;  // BEGIN + role + practice
sqlx::query(…).execute(&mut *tx).await?;
sqlx::query(…).execute(&mut *tx).await?;
tx.commit().await?;
```

- Everything between begin and commit is **atomic**: all of it happens or
  none of it does. `record_attendance` deletes then re-inserts the attendee
  list; a failure midway leaves the old list intact.
- If `tx` is dropped without `commit()` (an early `?` return, a panic), sqlx
  **rolls back**. Errors therefore never leave half-written data.
- **Always commit writes.** Forgetting `commit()` on a read is harmless;
  on a write, it silently discards the insert.
- `&mut *tx` reborrows the transaction as an executor for one call.

## Errors: from database to HTTP

`api/src/error.rs` is the hub:

```rust
#[derive(thiserror::Error, Debug)]
pub enum AppError {
    #[error("database error: {0}")]   Db(#[from] sqlx::Error),
    #[error("not found")]             NotFound,
    #[error("validation error: {0}")] Validation(String),
    #[error("unauthorized: {0}")]     Unauthorized(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match &self {
            AppError::Db(e) => {
                tracing::error!(error = %e, "database error");          // detail → log
                (StatusCode::INTERNAL_SERVER_ERROR, "internal error".to_string()) // generic → client
            }
            AppError::NotFound        => (StatusCode::NOT_FOUND, self.to_string()),
            AppError::Validation(_)   => (StatusCode::UNPROCESSABLE_ENTITY, self.to_string()),
            AppError::Unauthorized(_) => (StatusCode::UNAUTHORIZED, self.to_string()),
        };
        (status, Json(serde_json::json!({ "error": message }))).into_response()
    }
}
```

- `thiserror` generates `Display` from the `#[error]` strings and `From`
  from `#[from]`.
- **Unexpected** database errors become a 500 with a generic message: SQL
  error text can leak table names and data. The detail goes to the log.
- **Expected** database errors (the user did something invalid) should be
  mapped *before* `?` turns them into `Db`:

```rust
.fetch_one(&mut *tx)
.await
.map_err(|e| match &e {
    sqlx::Error::Database(d) if d.is_unique_violation()      => AppError::Validation("a person with that email already exists".into()),
    sqlx::Error::Database(d) if d.is_foreign_key_violation() => AppError::Validation("unknown host, cert or topic".into()),
    sqlx::Error::Database(d) if d.is_check_violation()       => AppError::Validation("kind must be …".into()),
    _ => AppError::Db(e),
})?;
```

The knowledge gates go one step further: the trigger raises a
`check_violation` with a sentence ("an entry in proposed cannot move to
merged"), and the handler passes the database's message through as the 422.

### Validate first, constrain always

Validate in Rust for a friendly message *before* the database round trip
(`if body.full_name.trim().is_empty() { return Err(Validation(…)) }`), and
keep the database constraint as the backstop that holds for every writer.
They don't duplicate each other; they serve different readers.

## Guardrails for expensive queries

The report engine runs user-designed queries, so it sets a per-transaction
limit:

```rust
sqlx::query("SET LOCAL statement_timeout = '10s'").execute(&mut **tx).await?;
```

Postgres cancels anything slower, and the 30-second request timeout in
`main.rs` is the outer backstop.

## Try it

```bash
grep -n "map_err" -A8 api/src/routes/people.rs
grep -n "is_check_violation\|is_foreign_key_violation" api/src/routes/*.rs
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' -H 'Content-Type: application/json' \
     -d '{"full_name":"Dup","email":"ben@footbridge.example"}' localhost:8080/api/people
```

The last call hits the unique constraint on email: a friendly 422, not a 500.

## Key terms

- **Connection pool** — a set of reusable database connections shared by all requests.
- **Bind parameter** — a `$n` placeholder whose value is sent separately from the SQL text; prevents injection.
- **FromRow** — derive that builds a struct from a result row by matching column names to fields.
- **RETURNING** — a clause that makes INSERT/UPDATE return the written row.
- **Transaction** — a group of statements that commit or roll back together.
- **Rollback on drop** — sqlx rolls back a transaction that goes out of scope without `commit()`.
- **Error mapping** — converting specific database errors (unique, FK, check) into specific API errors.
- **thiserror / IntoResponse** — derive for error types / axum trait that turns a value into an HTTP response.
- **statement_timeout** — a Postgres setting that cancels statements running longer than a limit.

## Check your understanding

```quiz
{"q": "Why is `.bind(value)` safe from SQL injection even if value contains `'; DROP TABLE …`?", "options": ["sqlx escapes quotes", "The value is sent separately from the SQL text and is never parsed as SQL", "Postgres rejects semicolons", "UUIDs can't contain quotes"], "answer": 1, "why": "With bound parameters the statement is parsed first, then values are supplied as data. There's nothing to escape because the value never becomes part of the SQL."}
```

```quiz
{"q": "A struct field is i32 but the query selects count(*). What happens?", "options": ["Compile error", "Run-time decode error: count(*) is INT8 (i64)", "Silent truncation", "It works"], "answer": 1, "why": "Runtime queries are checked when rows are decoded. count(*) returns bigint, so use i64 or cast in SQL."}
```

```quiz
{"q": "A handler inserts two rows, then returns early with ? because of a validation error, without calling commit. What's in the database?", "options": ["Both rows", "The first row only", "Neither row: the dropped transaction rolls back", "It depends on the pool"], "answer": 2, "why": "The transaction is dropped uncommitted, and sqlx rolls it back. Atomicity means partial work never persists."}
```

```quiz
{"q": "Why does AppError::Db return 'internal error' to the client instead of the SQL error?", "options": ["To save bandwidth", "SQL errors can leak schema and data details; the detail goes to the server log", "Clients can't read JSON", "Postgres errors are always wrong"], "answer": 1, "why": "It's a security habit: generic messages outward, specifics in logs. Expected errors are mapped to meaningful 422s before reaching this branch."}
```

```quiz
{"q": "Which query shape implements PATCH (only change supplied fields) in one static statement?", "options": ["Build the SET clause with format!", "SET col = COALESCE($n, col)", "DELETE then INSERT", "Two queries"], "answer": 1, "why": "Binding None makes COALESCE keep the existing value. One statement, no dynamic SQL, no injection surface."}
```

```quiz
{"q": "Why select `email::text AS email` instead of just `email`?", "options": ["To lowercase it", "email is citext, which sqlx doesn't decode into String by default; the cast fixes the type and the alias keeps the field name", "To hide it", "Postgres requires it"], "answer": 1, "why": "FromRow matches by column name, and decoding needs a supported type. Casting to text and aliasing back satisfies both."}
```

## Lab 08: Study log, part 3: log a session

**Goal:** add `POST /api/study/sessions` that records a session for the
selected practice and returns it.

1. In `study.rs`, add an input struct `NewSession` (`Deserialize`):
   `person_id: Uuid`, `cert_id: Option<Uuid>`,
   `studied_on: Option<NaiveDate>`, `minutes: i32`, and
   `#[serde(default)] notes: String`.
2. Add `log_session` and route it: `get(list_sessions).post(log_session)`.
   It must:
   - require a practice (`let pid = user.practice()?;`);
   - return **422** when `minutes` is outside 1–600, before touching the
     database;
   - insert with the practice id from the request scope (never from the
     body), `COALESCE($n, current_date)` for the date, and `RETURNING id`;
   - map a foreign-key violation (unknown person or cert) to a **422**;
   - commit, and return the new session as JSON (same shape as the list).
3. Restart the API and run `node training/check.mjs 08`. The checker logs a
   real session in ServiceNow, confirms it appears there and **not** in Full
   Stack, and probes the error cases.

**Hints**
- `sqlx::query_scalar("INSERT … RETURNING id")` returns the id; then re-use
  your list SELECT with `WHERE s.id = $1` to return the full row.
- Factor the SELECT into a `const SESSION_SELECT: &str` and use
  `format!("{SESSION_SELECT} WHERE s.id = $1")`, exactly as `culture.rs` does.
- `!(1..=600).contains(&body.minutes)` reads well.
- **Gotcha (found while testing this lab):** `current_date` is evaluated in
  the *session's* time zone, and sqlx connects with `TimeZone=UTC`. So
  after 7 pm Eastern, a session logged without a date gets *tomorrow's*
  date, while `SELECT current_date` in psql (local time) still says today.
  For a real feature you'd send the user's local date from the browser
  rather than trust the server's default. The checker compares in UTC.
