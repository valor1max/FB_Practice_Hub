---
id: 06
slug: rust-fundamentals
title: Rust fundamentals for this codebase
track: Rust API
minutes: 180
summary: Ownership and borrowing, structs and enums, Option and Result, the ? operator, traits and derives, iterators and closures, lifetimes, modules and Arc, each shown in PracticeOps code.
---

# Rust fundamentals for this codebase

**By the end of this lesson you can:** read every line of `api/src/` and
know what the compiler is enforcing, and write small Rust functions with
confidence.

Rust is strict, and the strictness is the point: whole classes of bugs
(null dereferences, data races, forgotten error cases, use-after-free) are
compile errors instead of 3 a.m. incidents. The cost is learning the rules.
This lesson covers the rules the API actually uses.

## Cargo in five commands

```bash
cargo build --manifest-path api/Cargo.toml        # compile (debug)
cargo run   --manifest-path api/Cargo.toml        # compile + run
cargo test  --manifest-path api/Cargo.toml        # run unit tests
cargo check --manifest-path api/Cargo.toml        # type-check only, fastest
cargo clippy --manifest-path api/Cargo.toml       # lints: idiomatic suggestions
```

`Cargo.toml` lists dependencies (crates) with **features**, optional parts
switched on by name. For example `sqlx` with `postgres`, `uuid`, `chrono`,
`migrate`. `Cargo.lock` pins exact versions so every build is the same.

## Variables, types and mutability

```rust
let pid = user.practice()?;          // immutable by default
let mut binds: Vec<Bind> = Vec::new(); // `mut` to change it
let limit = spec.limit.unwrap_or(DEFAULT_LIMIT);   // type inferred: i64
const MAX_FILTERS: usize = 20;        // compile-time constant
```

Integers have explicit sizes (`i32`, `i64`, `u32`, `usize` for lengths and
indexes). Rust never converts between them silently; you write `as i64` or
use `i64::from(x)`. That's why the report engine casts SQL results to `int8`:
the Rust side always decodes the same type.

## Ownership and borrowing: the core idea

Every value has exactly one **owner**. When the owner goes out of scope, the
value is freed. No garbage collector, no manual `free`.

- **Move:** `let b = a;` transfers ownership of a `String`; `a` can no longer
  be used.
- **Borrow:** `&a` lends read access; `&mut a` lends exclusive write access.
- **The rule:** at any moment, either *many* `&` borrows or *one* `&mut`
  borrow, never both. That rule is what makes data races impossible.
- **Clone:** `a.clone()` makes an independent copy when you really need two
  owners.

In the codebase:

```rust
pub async fn scoped<'a>(pool: &'a PgPool, user: &AuthUser) -> Result<Transaction<'a, Postgres>, AppError>
```

`scoped` *borrows* the pool and the user (it doesn't take them), and the
returned transaction borrows the pool for `'a` (more on that below).

```rust
.fetch_all(&mut *tx)
```

`&mut *tx` reborrows the transaction mutably for one query, then gives it
back so the next line can use it again, ending with `tx.commit()`, which
*consumes* the transaction (takes it by value). You can't use a committed
transaction because you no longer own it. The compiler enforces that.

### `String` vs `&str`

`String` is owned, growable text. `&str` is a borrowed view into text owned by
someone else (or a literal baked into the binary, `&'static str`). Functions
usually *take* `&str` (flexible: works for both) and *return* `String` when
they create new text:

```rust
.bind(body.full_name.trim())            // &str view into the request's String
.bind(body.email.trim().to_lowercase()) // to_lowercase creates a new String
```

The report catalog is all `&'static str`. Keys, labels and SQL are constants
compiled into the binary, which is exactly why user input can't become SQL
there.

## Structs and impl blocks

```rust
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub email: String,
    pub roles: Vec<Role>,
    pub practice_id: Option<Uuid>,
}

impl AuthUser {
    pub fn require(&self, role: Role) -> Result<(), AppError> {
        if self.roles.contains(&role) { Ok(()) }
        else { Err(AppError::Unauthorized(format!("requires role {:?}", role))) }
    }
}
```

`&self` borrows the instance (read-only); `&mut self` would allow changes;
`self` would consume it. `pub` makes a field or method visible outside the
module.

## Enums and match: modeling "one of these"

Rust enums carry data per variant, and `match` must handle **every**
variant:

```rust
pub enum AppError {
    Db(sqlx::Error),
    NotFound,
    Validation(String),
    Unauthorized(String),
}

let (status, message) = match &self {
    AppError::Db(e)          => { tracing::error!(error = %e, "database error"); (500, "internal error") }
    AppError::NotFound       => (404, …),
    AppError::Validation(_)  => (422, …),
    AppError::Unauthorized(_) => (401, …),
};
```

Add a fifth variant and every `match` without a wildcard stops compiling
until you decide what it means. That's the compiler maintaining your error
handling for you.

Match patterns go further: `None | Some("")` matches either; `Some(raw) if
is_valid(raw)` adds a guard; `matches!(x, A | B)` returns a bool.

## Option and Result: no null, no exceptions

```rust
pub hired_on: Option<chrono::NaiveDate>,   // a nullable column
fn practice(&self) -> Result<Uuid, AppError>
```

`Option<T>` is `Some(value)` or `None`. `Result<T, E>` is `Ok(value)` or
`Err(error)`. You cannot use the value without deciding what happens in the
other case. Common moves:

| Method | Does |
|---|---|
| `opt.unwrap_or(default)` | value or a default |
| `opt.ok_or(err)` / `ok_or_else(‖ err)` | `Option` → `Result` |
| `res.map_err(f)` | convert the error type |
| `opt.map(f)` / `res.map(f)` | transform the success value |
| `.unwrap()` / `.expect("why")` | crash if absent; only for "impossible" cases and tests |

The `get_person` handler chains them:

```rust
let row = sqlx::query_as::<_, Person>("… WHERE id = $1")
    .bind(id)
    .fetch_optional(&mut *tx)   // Result<Option<Person>, sqlx::Error>
    .await?                     // sqlx error → AppError via ?
    .ok_or(AppError::NotFound)?; // None → 404
```

## The `?` operator

`expr?` means: if `expr` is `Err(e)`, return `Err(e.into())` from this
function right now; otherwise unwrap the `Ok` value. The `.into()` is the
magic: `AppError` has `#[from] sqlx::Error`, which generates
`impl From<sqlx::Error> for AppError`, so a database error converts
automatically. Handlers read as a straight line of happy-path steps, and
every failure still produces the right HTTP status.

## Traits and derive

A **trait** is a set of methods a type promises to implement (like an
interface). PracticeOps uses many, mostly through `#[derive]`, which
generates the implementation:

| Derive / trait | Gives |
|---|---|
| `Debug` | `{:?}` formatting for logs and tests |
| `Clone` | `.clone()` |
| `PartialEq` | `==` |
| `Serialize` / `Deserialize` (serde) | to and from JSON |
| `sqlx::FromRow` | build the struct from a result row, by column name |
| `thiserror::Error` | `std::error::Error` + `Display` from `#[error("…")]` |

And some written by hand: `impl IntoResponse for AppError` (lesson 08),
`impl FromRequestParts for AuthUser` (lesson 09), `impl Display`.

**Generics** let one function work for many types:
`sqlx::query_as::<_, Person>(…)` says "decode rows as `Person`". The
`Json<T>` wrapper is generic over any `T: Serialize`.

## Iterators and closures

Iterator chains replace most loops:

```rust
let select_sql = select.iter()
    .enumerate()
    .map(|(i, e)| format!("{e} AS c{i}"))   // closure: |args| body
    .collect::<Vec<_>>()
    .join(", ");

let list: Vec<HeaderValue> = origins.iter().filter_map(|o| o.parse().ok()).collect();
```

`iter()` borrows items, `into_iter()` takes ownership of them, `collect()`
builds a collection (tell it which with a type annotation or turbofish
`::<Vec<_>>`). Closures capture variables from their surroundings.
`filter_map` keeps only the `Some`s.

## Lifetimes: how long a borrow is valid

Most lifetimes are inferred. You write them when a function returns a
reference and the compiler needs to know *which input* it borrows from:

```rust
pub async fn scoped<'a>(pool: &'a PgPool, user: &AuthUser) -> Result<Transaction<'a, Postgres>, AppError>
```

Read `'a` as "the transaction can't outlive the pool it came from". The user
isn't tied to `'a` because the transaction doesn't keep it. `&'static str`
means "valid for the whole program": string literals and the catalog
constants.

## Modules and visibility

```rust
// main.rs
mod auth; mod config; mod db; mod error; mod reports; mod routes;
// routes/mod.rs
pub mod people; pub mod culture; …
// in a route file
use crate::{auth::AuthUser, db, error::AppError, AppState};
```

`mod x;` loads `x.rs` (or `x/mod.rs`). `crate::` is the root of this crate.
Items are private to their module unless `pub`. Adding a module is the
three-step recipe in `routes/mod.rs`: create the file, `pub mod` it, `.nest()`
it in `main.rs`.

## Sharing across threads: `Arc`

```rust
pub struct AppState { pub pool: sqlx::PgPool, pub config: config::Config }
let state = Arc::new(AppState { pool, config: config.clone() });
```

Handlers run concurrently on many threads, and all need the pool. `Arc`
(atomically reference-counted pointer) lets them share one `AppState`.
Cloning an `Arc` copies a pointer and bumps a counter, not the data. Shared
data behind an `Arc` is read-only unless wrapped in a lock; PracticeOps keeps
all mutable state in Postgres, so it needs no locks.

## Macros you'll see

`format!` (build a String), `vec!` (build a Vec), `println!`/`tracing::info!`
(log), `todo!` (placeholder that panics), `matches!` (pattern → bool),
`#[derive]`, `sqlx::migrate!`, `serde_json::json!` (JSON literal). A `!`
marks a macro: code that writes code at compile time.

## Reading compiler errors

Rust's errors are long because they're specific. Read them in order: the
error code (`E0382: borrow of moved value`), the arrows pointing at the
lines involved, and the `help:` line, which often contains the exact fix.
`rustc --explain E0382` prints a tutorial for any code.

## Try it

```bash
cd api
cargo check
grep -n "fn require\|fn practice" src/auth.rs
grep -n "ok_or\|map_err" src/routes/people.rs
cargo test reports::engine          # the engine's unit tests
```

## Key terms

- **Ownership** — each value has one owner; when the owner goes out of scope the value is dropped.
- **Borrow** — a reference (`&T` shared, `&mut T` exclusive) that uses a value without owning it.
- **Move** — transferring ownership; the old binding can no longer be used.
- **`String` / `&str`** — owned text vs a borrowed view of text.
- **Option / Result** — enums for "maybe a value" and "a value or an error"; Rust's replacements for null and exceptions.
- **`?` operator** — return early with the error (converted via `From`) or continue with the success value.
- **Trait** — a named set of behavior a type implements; `#[derive]` generates common ones.
- **Lifetime** — a compile-time name (`'a`) for how long a borrow is valid.
- **Arc** — an atomically reference-counted pointer for sharing read-only data across threads.
- **Crate / feature** — a Rust package / an optional part of a crate switched on in Cargo.toml.

## Check your understanding

```quiz
{"q": "Why can't you use `tx` after `tx.commit().await?`?", "options": ["commit() closes the pool", "commit takes the transaction by value (consumes it), so you no longer own it", "It's a runtime error", "You can; it starts a new transaction"], "answer": 1, "why": "commit(self) takes ownership. The compiler rejects any later use of tx, so 'query after commit' bugs can't happen."}
```

```quiz
{"q": "What does `?` do on `Err(sqlx::Error)` inside a handler returning Result<_, AppError>?", "options": ["Panics", "Converts it to AppError::Db via From and returns it immediately", "Ignores it", "Retries the query"], "answer": 1, "why": "#[from] on the Db variant generates From<sqlx::Error> for AppError. ? calls .into() and returns early."}
```

```quiz
{"q": "A function only needs to read some text. Which parameter type is most idiomatic?", "options": ["String", "&str", "&mut String", "Box<String>"], "answer": 1, "why": "&str accepts both borrowed Strings and literals without forcing the caller to give up or copy anything."}
```

```quiz
{"q": "You add a variant `Conflict` to AppError. What happens to `impl IntoResponse`'s match with no wildcard arm?", "options": ["Conflict returns 500 automatically", "It stops compiling until you handle Conflict", "Nothing; it's ignored", "A warning only"], "answer": 1, "why": "match must be exhaustive. The compiler lists the missing variant, so a new error kind can't silently get the wrong status."}
```

```quiz
{"q": "What does the 'a in `fn scoped<'a>(pool: &'a PgPool, …) -> Result<Transaction<'a, Postgres>, AppError>` express?", "options": ["The function is async", "The returned transaction can't outlive the pool it borrows from", "The pool is static", "The user must live forever"], "answer": 1, "why": "Lifetimes connect outputs to inputs. The transaction holds a connection from that pool, so it must not outlive it."}
```

```quiz
{"q": "Why is AppState wrapped in Arc?", "options": ["To make it mutable", "So many concurrent handlers can share one instance cheaply and safely", "Axum requires all state to be static", "To encrypt the pool"], "answer": 1, "why": "Cloning an Arc copies a pointer and increments a count. All handlers share the same pool and config without copying them."}
```

```quiz
{"q": "Which is the right tool to turn `Option<Person>` into a 404 when None?", "options": [".unwrap()", ".ok_or(AppError::NotFound)?", ".expect(\"404\")", "if let Some(p) = … else { panic!() }"], "answer": 1, "why": "ok_or converts the Option to a Result, and ? returns the 404 error. unwrap/expect/panic would crash the request instead of answering it."}
```

## Lab 06: Rust kata

**Goal:** implement eight small functions, each a real piece of PracticeOps
logic, until the tests pass.

```bash
cd training/labs/06-rust-kata
cargo test            # everything
cargo test ex3        # one exercise
```

Open `src/lib.rs`; each `todo!()` has a description, and `tests/kata.rs` is
the precise specification. When all 18 tests pass:

```bash
cd ../../.. && node training/check.mjs 06
```

**Hints**
- Ex 1: `str::contains`, and `if let Some(r) = header`.
- Ex 3: `s.split('-').collect::<Vec<_>>()`, `.len()`, `.chars().all(…)`.
  A `match` with `None | Some("")` and a guard `Some(raw) if …` reads well.
- Ex 4: `matches!((from, to), (Proposed, TechnicalOk | Rejected) | …)`.
- Ex 5: compare `present * 10 < assigned * 6` to stay in integers.
- Ex 6: `HashMap::entry(key).or_insert(0)`, then `sort_by` with
  `b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0))`.
- Ex 7: `str::parse::<i64>()` then `.map(Some).map_err(…)`.
- Ex 8: iterate and keep the best `&str`; return `Some(t.as_str())`.
