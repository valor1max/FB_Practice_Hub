---
id: 01
slug: architecture
title: "Architecture: how a request travels"
track: Foundations
minutes: 75
summary: Follow one click from the browser through Next.js, the Rust API and PostgreSQL row-level security, and learn why each hop exists.
---

# Architecture: how a request travels

**By the end of this lesson you can:** trace any page in the console to the
SQL that feeds it, explain what each layer adds, and predict what a request
returns when its identity, role or practice changes.

## The whole path in one picture

```
Browser
  │  GET /knowledge            (cookie: practice_id=<uuid>)
  ▼
Next.js server  (web/)
  │  app/knowledge/page.tsx    async server component
  │  lib/api.ts                fetch(API_URL + "/api/knowledge/entries",
  │                              headers: X-Dev-User, X-Dev-Roles, X-Practice)
  ▼
Rust API  (api/)
  │  tower-http layers         CORS → trace → 30 s timeout → 1 MiB body limit
  │  Router .nest("/api/knowledge", …)
  │  AuthUser extractor        who is calling, which roles, which practice
  │  handler list_entries      user.practice()?  → 422 if none
  │  db::scoped()              BEGIN; SET LOCAL ROLE practiceops_app;
  │                            set_config('app.practice_id', …, true)
  ▼
PostgreSQL
  │  RLS policy practice_scope  keeps only rows of that practice
  ▼
rows → Rust structs (sqlx::FromRow) → JSON (serde) → TypeScript types → HTML
```

Every arrow is a boundary where something can be checked. Read it top to
bottom and you have the architecture.

## Hop 1: the browser and the cookie

The browser never talks to the Rust API. It only loads pages from Next.js.
The one piece of state it carries is the `practice_id` cookie, set by the
practice switcher through a server action (`web/app/actions.ts`). The cookie
is **HttpOnly**: JavaScript in the page cannot read or forge it.

Why not let the browser call the API directly? Because the browser would then
need the credentials. Today those are dev headers; later they are Keycloak
tokens. Keeping all API calls on the Next.js server means credentials never
reach the browser. This pattern is called **backend for frontend**.

## Hop 2: the Next.js server

`web/app/knowledge/page.tsx` is an `async` function. It runs on the server,
awaits its data, and returns JSX that becomes HTML:

```tsx
export default async function KnowledgePage() {
  const [entries, docs, reviews, trend, people] = await Promise.all([
    fetchKnowledge(), fetchDocuments(), fetchReviews(), fetchStandards(), fetchPeople(),
  ]);
  …
}
```

`Promise.all` runs the five fetches at the same time, so the page takes as
long as the slowest call, not the sum.

Every fetch goes through one function in `web/lib/api.ts`. It reads the
cookie, adds the identity headers, and turns API errors into readable
exceptions:

```ts
export async function devHeaders(): Promise<HeadersInit> {
  return {
    "X-Dev-User": process.env.DEV_USER ?? "dev@example.com",
    "X-Dev-Roles": process.env.DEV_ROLES ?? "lead",
    ...(await practiceHeader()),          // X-Practice from the cookie
  };
}
```

One place builds identity, so a page and a server action can never disagree
about who is calling.

## Hop 3: the Rust API

`api/src/main.rs` builds one `Router` and nests a sub-router per module:

```rust
let app = Router::new()
    .nest("/api/people", routes::people::router())
    .nest("/api/knowledge", routes::knowledge::router())
    …
    .layer(RequestBodyLimitLayer::new(1024 * 1024))
    .layer(TimeoutLayer::new(Duration::from_secs(30)))
    .layer(TraceLayer::new_for_http())
    .layer(cors(&config.cors_origins))
    .with_state(state);
```

The URL structure *is* the code structure: `/api/knowledge/...` lives in
`routes/knowledge.rs`, which reads the `knowledge` schema. Layers wrap every
route; the last one added runs first.

Before a handler's body runs, axum builds its arguments. `AuthUser` is a
custom **extractor** (`api/src/auth.rs`) that reads the identity headers. If
they are missing, the request is rejected with 401 and the handler never
runs.

Then the handler asks for a scoped transaction:

```rust
user.practice()?;                                   // no practice → 422
let mut tx = db::scoped(&state.pool, &user).await?; // role + practice set
let rows = sqlx::query_as::<_, Entry>("SELECT … FROM knowledge.entries …")
    .fetch_all(&mut *tx).await?;
tx.commit().await?;
Ok(Json(rows))
```

## Hop 4: PostgreSQL

The API logs in as `practiceops_api`, a role that owns nothing. Inside each
transaction, `db::scoped` switches to `practiceops_app` (least privilege)
and records the practice in a setting. Tables that belong to a practice carry
a row-level security policy:

```sql
CREATE POLICY practice_scope ON knowledge.entries TO practiceops_app
  USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
  WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid);
```

`USING` filters what you can read. `WITH CHECK` filters what you can write.
With no practice set, the comparison is against NULL, which is never true,
so you see **nothing**. That is called **failing closed**.

## Two kinds of data, two behaviors

| | Firm-level data | Practice-run data |
|---|---|---|
| Examples | people, certs, capacity, competency, pipeline | recognition ledger, challenge, voice, knowledge, culture |
| Stored | once for the firm | one practice per row (`practice_id`) |
| Switcher effect | a *view filter*: `core.in_practice_view()` narrows lists to members | *security*: RLS hides other practices' rows |
| Firm-wide (no practice) | everyone | nothing (or a 422 asking you to pick one) |

Knowing which kind a table is tells you what an unscoped request returns.
Lesson 04 covers the mechanics.

## The three possible "no" answers

| Status | Meaning | Where it comes from |
|---|---|---|
| **401** | We don't know who you are, or you lack the role | `AuthUser` extractor, `user.require(Role::Lead)?` |
| **422** | Your request is invalid, such as no practice selected or a bad value | `user.practice()?`, validation, mapped constraint errors |
| **500** | Something broke on our side; details are in the API log, not the response | `AppError::Db` |

`api/src/error.rs` guarantees every error body is `{"error": "..."}`, and the
console shows that text on the page.

## Why it is built this way

- **Stateless API.** All state lives in Postgres, so you can run one API
  replica or ten. Scaling is a replica count.
- **Config from the environment** (12-factor). The same container image runs
  on a laptop and on the cluster.
- **Security in depth.** The browser has no credentials, the API checks
  identity and roles, and the database enforces practice isolation even if a
  handler has a bug.

## Try it

Load the environment, then find the practice ids:

```bash
set -a; source .env; set +a
A=http://localhost:${PORT:-8080}
H=(-H 'X-Dev-User: you@example.com' -H 'X-Dev-Roles: lead')
curl -s "${H[@]}" $A/api/practices | python3 -m json.tool
```

Copy the ServiceNow id, then compare:

```bash
SN=<paste id>
curl -s "${H[@]}" $A/api/knowledge/entries                       # 422
curl -s "${H[@]}" -H "X-Practice: $SN" $A/api/knowledge/entries   # rows
curl -s -H 'X-Dev-User: you@example.com' $A/api/recognition/scores  # 401: no lead role
```

Add `-w '\n%{http_code}\n'` to any curl to print the status code.

## Key terms

- **Backend for frontend (BFF)** — a server layer that sits between the browser and the API; here Next.js holds the credentials and calls the API on the browser's behalf.
- **Extractor** — an axum handler argument built from the request before the handler runs, such as `AuthUser`, `Path`, `Json` or `State`.
- **Row-level security (RLS)** — PostgreSQL policies that filter which rows a role may read (`USING`) or write (`WITH CHECK`).
- **Fail closed** — when information is missing, deny or return nothing rather than allow everything.
- **Stateless service** — a process that keeps no data between requests, so any replica can serve any request.
- **12-factor config** — configuration read from environment variables, never baked into the code or image.

## Check your understanding

```quiz
{"q": "Why does the browser never call the Rust API directly?", "options": ["Rust can't serve browsers", "So credentials stay on the Next.js server and never reach the browser", "CORS is impossible to configure", "It would be slower"], "answer": 1, "why": "Server components and server actions call the API with identity headers (later, tokens) that live only on the server. That's the backend-for-frontend pattern."}
```

```quiz
{"q": "A lead calls GET /api/recognition/ledger with no X-Practice header. What comes back?", "options": ["401", "422", "200 with every practice's rows", "200 with an empty list"], "answer": 3, "why": "The ledger handler doesn't demand a practice, so the query runs. RLS compares practice_id with NULL, which is never true, so zero rows come back. Knowledge handlers instead call user.practice()? first and return a 422 that explains the problem."}
```

```quiz
{"q": "Which line in a handler makes a request with no practice fail with a helpful 422 instead of an empty list?", "options": ["tx.commit().await?", "user.practice()?", "user.require(Role::Lead)?", "Json(rows)"], "answer": 1, "why": "practice() turns a missing X-Practice header into AppError::Validation, which error.rs maps to 422 with the message 'select a practice'."}
```

```quiz
{"q": "With a practice selected, the People page lists only that practice's members. What mechanism does that?", "options": ["RLS on core.people", "core.in_practice_view(id) in the query's WHERE clause", "The FilterTable component", "A separate database per practice"], "answer": 1, "why": "People are firm-level rows (one person can be in several practices). The switcher narrows the list with a view-filter function, not with RLS; Firm-wide shows everyone."}
```

```quiz
{"q": "In main.rs, layers are added in the order body limit, timeout, trace, CORS. Which runs first on an incoming request?", "options": ["Body limit", "Timeout", "Trace", "CORS"], "answer": 3, "why": "Each .layer() wraps everything added before it, so the last layer added is the outermost and sees the request first."}
```

```quiz
{"q": "A database error occurs inside a handler. What does the client see?", "options": ["The full SQL error text", "{\"error\": \"internal error\"} with status 500", "An empty 200", "A 422 naming the column"], "answer": 1, "why": "AppError::Db logs the detail server-side and returns a generic message, because SQL errors can leak schema details. Expected database errors (unique, check, FK) are mapped to 422s with friendly messages first."}
```

## Lab 01: Trace requests with curl

**Goal:** use the API exactly as the console does, and record what you find.
The checker compares your answers with the live system.

1. Run `node training/check.mjs 01` once. It creates
   `training/work/lab-01.txt` with these keys to fill in:

   | Key | What to find |
   |---|---|
   | `practices` | How many practices exist |
   | `ledger_unscoped` | Rows from `GET /api/recognition/ledger` as a lead with **no** `X-Practice` |
   | `ledger_servicenow` | Rows from the same call with the ServiceNow practice |
   | `knowledge_unscoped_status` | HTTP status of `GET /api/knowledge/entries` with no practice |
   | `scores_member_status` | HTTP status of `GET /api/recognition/scores` without the `lead` role |
   | `people_firmwide` | Rows from `GET /api/people` with no practice |
   | `people_fullstack` | Rows from `GET /api/people` with the Full Stack practice |

2. Use curl (see **Try it**) to find each value. A quick way to count rows:
   `curl -s … | python3 -c 'import sys,json; print(len(json.load(sys.stdin)))'`
3. Write the answers as `key: value` lines, then run
   `node training/check.mjs 01`.

**Hints**
- Status codes: add `-o /dev/null -w '%{http_code}\n'` to curl.
- "Without the lead role" means sending `X-Dev-User` but no `X-Dev-Roles`.
- Explain to yourself *why* `ledger_unscoped` is what it is. That one fact is
  the security model of the whole system.
