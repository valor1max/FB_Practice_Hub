---
id: 07
slug: async-axum
title: Async Rust and Axum
track: Rust API
minutes: 120
summary: async/await and tokio, Axum routers, handlers and extractors, serde for JSON, middleware layers, health checks and graceful shutdown; then your first endpoint.
---

# Async Rust and Axum

**By the end of this lesson you can:** explain what `async` buys a web
server, add a route to the API, choose the right extractors for a handler,
and shape the JSON it returns.

## Why async

A web server spends most of its time *waiting*: for the database, for the
network. With one OS thread per request, a thousand slow requests need a
thousand threads. With **async**, a handful of threads juggle thousands of
requests: when one is waiting, its thread runs another.

```rust
async fn list_people(…) -> Result<Json<Vec<Person>>, AppError> {
    let mut tx = db::scoped(&state.pool, &user).await?;   // waits for a connection
    let rows = sqlx::query_as::<_, Person>(…).fetch_all(&mut *tx).await?; // waits for Postgres
    …
}
```

- An `async fn` returns a **future**: a value describing work that hasn't
  happened yet. Nothing runs until something awaits it.
- `.await` means "pause here until this is ready; let the thread do other
  work meanwhile".
- A **runtime** drives futures to completion. Rust ships the syntax but not
  the runtime; **tokio** provides it. `#[tokio::main]` turns `main` into
  "start the runtime and run this future".

Two rules that keep async code healthy:

1. **Don't block.** A long CPU loop or a blocking call (`std::thread::sleep`,
   synchronous file or network I/O) inside an async function stalls every
   request sharing that thread. Use async APIs (`tokio::time::sleep`, sqlx)
   or `tokio::task::spawn_blocking`.
2. **Futures must be `Send`** to move between threads. You'll meet this as a
   compiler error if you hold something non-thread-safe across an `.await`.

`tokio::select!` waits on several futures and runs the branch of whichever
finishes first. `shutdown_signal()` in `main.rs` uses it to wait for Ctrl-C
*or* SIGTERM.

## Axum in one file

Axum builds on **hyper** (HTTP) and **tower** (middleware). The whole model:

- A **Router** maps paths and methods to handlers.
- A **handler** is an `async fn` whose arguments are **extractors** and whose
  return type implements **`IntoResponse`**.
- **Layers** wrap routes with cross-cutting behavior.
- **State** is shared data every handler can request.

### Routes

```rust
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/", get(list_people).post(create_person))
        .route("/:id", get(get_person).merge(patch(update_person)))
}
// main.rs
.nest("/api/people", routes::people::router())
```

- `get(…)`, `post(…)`, `patch(…)` build a method router; chain them for one path.
- `/:id` is a path parameter (axum 0.7 syntax; 0.8 changes it to `/{id}`).
- `.nest(prefix, router)` mounts a module's router under a prefix.
- **Gotcha:** nesting a `/` route under `/api/challenge` answers
  `/api/challenge`, not `/api/challenge/`. A trailing slash is a different
  path.

### Extractors: the handler signature is the request contract

| Extractor | Gives you | Fails with |
|---|---|---|
| `State(state): State<Arc<AppState>>` | the shared pool and config | never |
| `user: AuthUser` (custom) | identity, roles, practice | 401 / 422 |
| `Path(id): Path<Uuid>` | a URL segment, parsed | 400 for a malformed UUID |
| `Query(f): Query<ListFilter>` | `?active=true&…` parsed into a struct | 400 |
| `Json(body): Json<NewThing>` | the request body, deserialized | 400/415/422 |

Axum runs the extractors in order before your body runs. **`Json` must be
last**, because it consumes the request body and only one extractor can do
that. If an extractor fails, the handler never runs; that's how an
unauthenticated request can't reach business logic.

### Return types

Anything implementing `IntoResponse` can be returned. The house style is
`Result<Json<T>, AppError>`: success becomes `200` with JSON, and `AppError`
becomes the right status with `{"error": "..."}`.

### State

```rust
pub struct AppState { pub pool: sqlx::PgPool, pub config: config::Config }
let state = Arc::new(AppState { … });
let app = Router::new() … .with_state(state);
```

`Router<Arc<AppState>>` in each module's signature means "this router needs
that state type"; `.with_state` supplies it once at the top.

## serde: JSON in and out

```rust
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Person { pub id: Uuid, pub full_name: String, pub hired_on: Option<NaiveDate>, … }

#[derive(Debug, Deserialize)]
pub struct CreatePerson {
    pub full_name: String,
    pub email: String,
    #[serde(default)] pub title: String,        // missing → ""
    pub seniority: Option<String>,              // missing or null → None
}
```

- Field names are the JSON names: snake_case end to end, from the database
  column to the TypeScript interface.
- `Option<T>` serializes as `null` and accepts a missing field or `null`.
- `#[serde(default)]` fills a missing field with the type's default.
- `#[serde(rename_all = "snake_case")]` on an enum maps `WithinNextDays` to
  `"within_next_days"` (the report engine's operators).
- `Uuid` and `NaiveDate` serialize as strings (`"2026-12-06"`).
- A wrong type or a missing required field fails extraction before your
  code runs.

**Separate input and output types.** `CreatePerson` is not `Person`. If
clients could send a `Person`, they could set `id`, `created_at` or
`is_active`. A dedicated input struct makes the accepted surface explicit.

## Layers (middleware)

```rust
.layer(RequestBodyLimitLayer::new(1024 * 1024))   // 1 MiB max body → 413
.layer(TimeoutLayer::new(Duration::from_secs(30))) // slow handler → 408
.layer(TraceLayer::new_for_http())                 // logs method, path, status, latency
.layer(cors(&config.cors_origins))                 // browser cross-origin rules
```

Each `.layer` wraps everything above it, so the **last added runs first**:
CORS answers preflights before anything else; tracing measures the full
duration; the timeout bounds the handler and body limit.

**CORS** only matters for browsers calling the API directly. The console
calls it from the server, so `CORS_ORIGINS` is empty by default: no browser
origin is allowed. Allowing `*` "to make it work" would let any web page a
user visits call the API from their browser.

## Health checks

```rust
.route("/live", get(live))     // process is running: no dependencies
.route("/ready", get(ready))   // can serve: SELECT 1 against the pool
```

Kubernetes restarts a pod whose **liveness** probe fails, and stops sending
traffic to one whose **readiness** probe fails. If liveness checked the
database, a 10-second database failover would restart every API pod at
once (a restart storm). Readiness is the right place for dependencies.

## Graceful shutdown

```rust
axum::serve(listener, app)
    .with_graceful_shutdown(shutdown_signal())
    .await?;
```

On SIGTERM (a rolling deploy) the server stops accepting new connections and
lets in-flight requests finish, so a deploy doesn't cut transactions off
halfway.

## Try it

```bash
grep -n "\.nest(" api/src/main.rs
grep -n "pub fn router" -A6 api/src/routes/culture.rs
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Dev-User: a@b.c' localhost:8080/api/people/not-a-uuid
curl -s -i -H 'X-Dev-User: a@b.c' -H 'Content-Type: application/json' \
     -d '{"name": 5}' localhost:8080/api/practices | head -1
```

The last two show extractor failures: a bad path UUID (400) and a body of
the wrong type (422). Your handler code never runs for either. Notice the
second response body is plain text, not `{"error": …}`: built-in extractor
rejections are axum's own responses, not `AppError`. `postJson` in the
console falls back to "Request failed (422)" for those. Wrapping `Json` in a
custom extractor would unify the shape; for now the server actions send
well-typed bodies, so it rarely matters.

## Key terms

- **Future** — a value representing work that completes later; lazy until awaited.
- **async / await** — syntax for writing futures as straight-line code; `.await` yields the thread while waiting.
- **tokio** — the async runtime that schedules futures onto threads, plus timers, I/O and signals.
- **Router** — maps paths and HTTP methods to handlers; `.nest` mounts sub-routers.
- **Handler** — an async function whose arguments are extractors and whose return value implements `IntoResponse`.
- **Layer** — tower middleware wrapping routes (tracing, timeouts, limits, CORS); last added runs first.
- **serde** — the serialization framework; `Serialize`/`Deserialize` derive JSON mapping.
- **Liveness vs readiness** — "restart me if this fails" vs "don't send me traffic if this fails".
- **Graceful shutdown** — stop accepting new requests and finish in-flight ones before exiting.

## Check your understanding

```quiz
{"q": "What happens if a handler calls std::thread::sleep(5 seconds)?", "options": ["Only that request waits", "The tokio worker thread is blocked, stalling other requests scheduled on it", "Axum cancels it", "Nothing; sleep is async"], "answer": 1, "why": "Blocking calls hold the OS thread. Use tokio::time::sleep (async) or spawn_blocking for blocking work."}
```

```quiz
{"q": "Why must `Json(body)` be the last argument of a handler?", "options": ["Alphabetical order", "It consumes the request body, and only the last extractor may", "Serde requires it", "So it runs after auth"], "answer": 1, "why": "Extractors that only read headers or the URL (FromRequestParts) can run in any order; the one that reads the body (FromRequest) must be last."}
```

```quiz
{"q": "A request to /api/people/12345 (not a UUID) arrives at a handler with Path<Uuid>. What happens?", "options": ["The handler gets None", "Axum rejects it with 400 before the handler runs", "A 500 from Postgres", "It returns an empty list"], "answer": 1, "why": "The Path extractor fails to parse and responds itself. Your code only ever sees valid UUIDs."}
```

```quiz
{"q": "Why does PracticeOps use a separate CreatePerson struct instead of deserializing into Person?", "options": ["Performance", "So clients can't set server-controlled fields like id, created_at or is_active", "serde can't deserialize Person", "Person has no Deserialize derive for style reasons only"], "answer": 1, "why": "The input type defines exactly what a client may send. Everything else is set by the server or the database."}
```

```quiz
{"q": "Why should the liveness probe not check the database?", "options": ["It's too slow", "A brief database outage would make Kubernetes restart every API pod (a restart storm)", "Liveness can't run SQL", "The database has its own probe"], "answer": 1, "why": "Liveness failure means 'restart me'. Database trouble should only mark pods not ready, so traffic pauses without killing healthy processes."}
```

```quiz
{"q": "CORS_ORIGINS is empty. Can the console still use the API?", "options": ["No, nothing works", "Yes; the console calls the API from the Next.js server, where CORS doesn't apply", "Only GET requests work", "Only in dark mode"], "answer": 1, "why": "CORS is a browser rule for cross-origin requests. Server-to-server calls aren't subject to it."}
```

## Lab 07: Study log, part 2: list sessions

**Goal:** add `GET /api/study/sessions`, returning the selected practice's
study sessions, newest first.

1. Create `api/src/routes/study.rs` with:
   - a `StudySession` struct (`Serialize`, `sqlx::FromRow`) with `id`,
     `person_id`, `person` (the person's name), `cert_id`, `cert` (e.g.
     "ServiceNow CAD", or null), `studied_on`, `minutes`, `notes`;
   - `pub fn router() -> Router<Arc<AppState>>` with
     `.route("/sessions", get(list_sessions))`;
   - `list_sessions`, which calls `user.practice()?` (so no practice gives a
     422), runs a `SELECT` joining people and the cert catalog inside
     `db::scoped`, and returns `Json(rows)`.
2. Register it: `pub mod study;` in `routes/mod.rs`, and
   `.nest("/api/study", routes::study::router())` in `main.rs`.
3. Restart the API (`cargo run …`), then check:
   ```bash
   node training/check.mjs 07
   ```
   The checker calls the endpoint with and without a practice.

**Hints**
- Copy the shape of `list_events` in `routes/culture.rs`: it's the same
  pattern on a practice-run table.
- `minutes` is `int` in Postgres, which is `i32` in Rust. Getting the type
  wrong shows up at run time as a decode error, so read the API log.
- `c.vendor || ' ' || c.name AS cert` with a LEFT JOIN yields NULL when
  there's no cert: make that field `Option<String>`.
- There's no data yet, so expect `[]`. Lab 08 adds the write.
