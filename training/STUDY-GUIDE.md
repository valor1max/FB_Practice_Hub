# PracticeOps Engineering Course: Study Guide

*Every lesson in one place, for reading away from the keyboard. Generated 2026-12-06
from `training/lessons/`; rebuild with `node training/build-guide.mjs`.*

**How to use this guide.** Each lesson has the same shape: what you'll be able
to do, the ideas with real code from PracticeOps, key terms, self-check
questions, and the hands-on lab. Read a lesson here, answer its self-check on
paper, check yourself against the answer key, then do the lab at the keyboard
when you can (`node training/check.mjs NN` grades it). The glossary and quick
reference at the end are built for review.

**Course length:** 16 lessons, about 29 hours including labs.

## Contents

| # | Lesson | Track | Time |
|---|---|---|---|
| 00 | [Orientation and setup](#lesson-00-orientation-and-setup) | Foundations | 45 min |
| 01 | [Architecture: how a request travels](#lesson-01-architecture-how-a-request-travels) | Foundations | 75 min |
| 02 | [PostgreSQL data modeling](#lesson-02-postgresql-data-modeling) | Database | 120 min |
| 03 | [Views, functions, triggers and advanced SQL](#lesson-03-views-functions-triggers-and-advanced-sql) | Database | 120 min |
| 04 | [Security inside the database: roles, grants and RLS](#lesson-04-security-inside-the-database-roles-grants-and-rls) | Database | 100 min |
| 05 | [Migrations, seed data and change discipline](#lesson-05-migrations-seed-data-and-change-discipline) | Database | 90 min |
| 06 | [Rust fundamentals for this codebase](#lesson-06-rust-fundamentals-for-this-codebase) | Rust API | 180 min |
| 07 | [Async Rust and Axum](#lesson-07-async-rust-and-axum) | Rust API | 120 min |
| 08 | [sqlx, transactions and error handling](#lesson-08-sqlx-transactions-and-error-handling) | Rust API | 120 min |
| 09 | [Authentication, authorization and scoping](#lesson-09-authentication-authorization-and-scoping) | Rust API | 100 min |
| 10 | [The report engine](#lesson-10-the-report-engine) | Rust API | 100 min |
| 11 | [TypeScript and Next.js server components](#lesson-11-typescript-and-next-js-server-components) | Web | 150 min |
| 12 | [Server actions and client islands](#lesson-12-server-actions-and-client-islands) | Web | 120 min |
| 13 | [Design system and UX rules](#lesson-13-design-system-and-ux-rules) | Web | 60 min |
| 14 | [Testing, operations and deployment](#lesson-14-testing-operations-and-deployment) | Operations | 120 min |
| 15 | [Capstone: shipping a feature end to end](#lesson-15-capstone-shipping-a-feature-end-to-end) | Capstone | 120 min |
| | [Answer key](#answer-key) | | |
| | [Glossary](#glossary) | | |
| | [Quick reference](#quick-reference) | | |


# Lesson 00: Orientation and setup

*Foundations · about 45 minutes.* What PracticeOps is, the tools it is built from, how this course works, and a checked working environment.

**By the end of this lesson you can:** name every technology in PracticeOps
and the job each one does, start the whole system from a cold laptop, and
find your way around the repository.

### What PracticeOps is

PracticeOps runs a technical consulting *practice*: the roster, certifications
and clearances, who is staffed where, coverage gaps, recognition, career
growth, the build challenge, the idea channel, the sales pipeline, the
knowledge library, culture events and a report builder.

It is a **modular monolith**: one deployable API and one database, divided
internally into modules (people, creds, capacity, recognition, growth,
challenge, voice, capture, knowledge, culture, reports). Each module is a
PostgreSQL *schema* and a Rust *routes file*, and each has a page in the
console. The seams are clean enough that a module could be extracted into its
own service later, but you pay none of the cost of microservices today.

### The technology map

| Layer | Technology | Its job here |
|---|---|---|
| Database | PostgreSQL 16 | Stores everything; enforces rules (constraints, triggers) and security (roles, row-level security) |
| API | Rust + Axum 0.7 | HTTP endpoints; one file per module in `api/src/routes/` |
| Async runtime | tokio | Runs many requests concurrently on a few threads |
| Database access | sqlx 0.7 | Connection pool, parameterized queries, embedded migrations |
| Serialization | serde | Rust structs ⇄ JSON |
| Console | Next.js 16 (App Router) + React 19 | Server-rendered pages; small client "islands" for interactivity |
| Language (web) | TypeScript | Types that mirror the Rust structs |
| Styling | Plain CSS with custom properties | Light and dark themes from one set of variables |
| Packaging | Docker multi-stage builds | Small arm64/amd64 images |
| Platform | K3s (Kubernetes) + CloudNativePG | Failover for the API and Postgres on three Raspberry Pis |
| Identity (planned) | Keycloak (OIDC) | Real sign-in; today `DEV_AUTH` headers stand in |

A useful way to hold it all: **the database decides what is true and who may
see it; the API decides who may ask and shapes the answer; the console
decides how it looks.** Each layer trusts the one below it to hold its rules,
and each adds its own.

### The repository

```
practiceops/
├── db/migrations/     numbered SQL files: the data model IS the product
├── db/seed/           demo data + a localhost-only loader
├── api/src/           Rust: main.rs (wiring), config, db, auth, error,
│   ├── routes/        one file per module
│   └── reports/       the report catalog and engine
├── web/app/           Next.js routes: <module>/page.tsx + actions.ts
├── web/lib/           api.ts (reads), write.ts (writes), ui.tsx
├── scripts/           smoke-test.sh
├── deploy/            K3s install, host hardening, Kubernetes manifests
└── training/          this course
```

Every source file carries `LEARNING NOTE` comments explaining *why* it is
written the way it is. This course leans on them; when a lesson says "read
`api/src/error.rs`", the notes in that file are part of the lesson.

### Starting the system

You need three processes: PostgreSQL, the API, and the console.

```bash
# 1. Postgres: your local install, or `docker compose up -d db`

# 2. Load the environment into this terminal (every new tab!)
cd practiceops
set -a; source .env; set +a
echo "[$OWNER_DATABASE_URL]"          # must not print []

# 3. Migrate as the owner, then serve as the least-privilege login
DATABASE_URL="$OWNER_DATABASE_URL" cargo run --manifest-path api/Cargo.toml -- --migrate-only
cargo run --manifest-path api/Cargo.toml          # API on :8080

# 4. Demo data (wipes and reloads; localhost only)
db/seed/seed.sh

# 5. Console, in a second terminal
cd web && npm run dev                              # http://localhost:3000
```

Two details trip everyone up once:

- **`.env` is per terminal tab.** `set -a; source .env; set +a` exports the
  variables into *that* shell only. A new tab starts empty.
- **Port 8080 is JSON.** The API answers on 8080; the console you look at is
  on 3000.

### How the course works

Each lesson has the same shape: concepts with real code from this repository,
**Try it** commands, **Key terms**, a short quiz, and a **lab**. Labs are
graded by `node training/check.mjs <lab>`. Lessons 05–15 build one feature,
the study log, through every layer, so by the end you have shipped a real
change from migration to page to smoke test.

Two habits will make you an expert faster than anything else:

1. **Predict, then run.** Before each command, say what you expect. When the
   result differs, you have found the exact edge of your understanding.
2. **Read the error.** Every layer here was built to fail loudly with a
   reason: Postgres names the constraint, the API returns
   `{"error": "..."}`, the console shows that message on the page.

### Try it

```bash
curl -s localhost:8080/api/health/live
curl -s localhost:8080/api/health/ready
curl -s -H 'X-Dev-User: you@example.com' localhost:8080/api/practices
```

The first two need no identity; the third does. Remove the `-H` flag from the
third and read the error you get back.

### Key terms

- **Modular monolith** — one deployable application divided into modules with clear boundaries (here: one schema and one routes file per module).
- **Schema (PostgreSQL)** — a namespace inside one database, such as `core` or `capacity`; tables are named `schema.table`.
- **Server component** — a React component that runs only on the server and sends HTML; the default in the Next.js App Router.
- **Client island** — a small `"use client"` component that ships JavaScript for interactivity inside an otherwise server-rendered page.
- **DEV_AUTH** — the development identity mode: the API trusts `X-Dev-User` and `X-Dev-Roles` headers instead of verifying a token. Never enabled where real data lives.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Which layer is the final authority on which practice's rows a request can see?**

- A. The Next.js page
- B. The Rust handler's WHERE clause
- C. PostgreSQL row-level security
- D. The practice switcher cookie


**2. You open a new terminal tab and `cargo run` fails with 'DATABASE_URL is empty'. What is the most likely cause?**

- A. The database is down
- B. The .env file was not sourced in this tab
- C. The migration failed
- D. Port 8080 is taken


**3. What makes PracticeOps a modular monolith rather than microservices?**

- A. It uses Rust
- B. It is one deployable API and one database, divided into modules with clear seams
- C. It has no modules
- D. Every module runs in its own container


**4. You browse to http://localhost:8080 and see JSON or nothing useful. Why?**

- A. The console is broken
- B. 8080 is the API; the console is on 3000
- C. You need to log in
- D. The seed failed


### Lab 00: Environment check

**Goal:** prove every part of the stack is running and reachable.

1. Start Postgres, the API and the console as above, and load the demo data.
2. From the repo root, run:
   ```bash
   node training/check.mjs 00
   ```
3. Fix whatever it reports, and run it again until every check passes.

The checker verifies Node, cargo and psql; your `.env`; that both database
logins connect; that all migrations are applied; that the demo data is
loaded; and that the API and console answer.

**Hints**
- API on another port? `API=http://localhost:8090 node training/check.mjs 00`
- Console on another port? Add `WEB=http://localhost:3001`.
- "password authentication failed for practiceops_api": run
  `psql "$OWNER_DATABASE_URL" -c "ALTER ROLE practiceops_api PASSWORD 'devpassword'"`
  with the password from your `.env`.

# Lesson 01: Architecture: how a request travels

*Foundations · about 75 minutes.* Follow one click from the browser through Next.js, the Rust API and PostgreSQL row-level security, and learn why each hop exists.

**By the end of this lesson you can:** trace any page in the console to the
SQL that feeds it, explain what each layer adds, and predict what a request
returns when its identity, role or practice changes.

### The whole path in one picture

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

### Hop 1: the browser and the cookie

The browser never talks to the Rust API. It only loads pages from Next.js.
The one piece of state it carries is the `practice_id` cookie, set by the
practice switcher through a server action (`web/app/actions.ts`). The cookie
is **HttpOnly**: JavaScript in the page cannot read or forge it.

Why not let the browser call the API directly? Because the browser would then
need the credentials. Today those are dev headers; later they are Keycloak
tokens. Keeping all API calls on the Next.js server means credentials never
reach the browser. This pattern is called **backend for frontend**.

### Hop 2: the Next.js server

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

### Hop 3: the Rust API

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

### Hop 4: PostgreSQL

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

### Two kinds of data, two behaviors

| | Firm-level data | Practice-run data |
|---|---|---|
| Examples | people, certs, capacity, competency, pipeline | recognition ledger, challenge, voice, knowledge, culture |
| Stored | once for the firm | one practice per row (`practice_id`) |
| Switcher effect | a *view filter*: `core.in_practice_view()` narrows lists to members | *security*: RLS hides other practices' rows |
| Firm-wide (no practice) | everyone | nothing (or a 422 asking you to pick one) |

Knowing which kind a table is tells you what an unscoped request returns.
Lesson 04 covers the mechanics.

### The three possible "no" answers

| Status | Meaning | Where it comes from |
|---|---|---|
| **401** | We don't know who you are, or you lack the role | `AuthUser` extractor, `user.require(Role::Lead)?` |
| **422** | Your request is invalid, such as no practice selected or a bad value | `user.practice()?`, validation, mapped constraint errors |
| **500** | Something broke on our side; details are in the API log, not the response | `AppError::Db` |

`api/src/error.rs` guarantees every error body is `{"error": "..."}`, and the
console shows that text on the page.

### Why it is built this way

- **Stateless API.** All state lives in Postgres, so you can run one API
  replica or ten. Scaling is a replica count.
- **Config from the environment** (12-factor). The same container image runs
  on a laptop and on the cluster.
- **Security in depth.** The browser has no credentials, the API checks
  identity and roles, and the database enforces practice isolation even if a
  handler has a bug.

### Try it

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

### Key terms

- **Backend for frontend (BFF)** — a server layer that sits between the browser and the API; here Next.js holds the credentials and calls the API on the browser's behalf.
- **Extractor** — an axum handler argument built from the request before the handler runs, such as `AuthUser`, `Path`, `Json` or `State`.
- **Row-level security (RLS)** — PostgreSQL policies that filter which rows a role may read (`USING`) or write (`WITH CHECK`).
- **Fail closed** — when information is missing, deny or return nothing rather than allow everything.
- **Stateless service** — a process that keeps no data between requests, so any replica can serve any request.
- **12-factor config** — configuration read from environment variables, never baked into the code or image.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Why does the browser never call the Rust API directly?**

- A. Rust can't serve browsers
- B. So credentials stay on the Next.js server and never reach the browser
- C. CORS is impossible to configure
- D. It would be slower


**2. A lead calls GET /api/recognition/ledger with no X-Practice header. What comes back?**

- A. 401
- B. 422
- C. 200 with every practice's rows
- D. 200 with an empty list


**3. Which line in a handler makes a request with no practice fail with a helpful 422 instead of an empty list?**

- A. tx.commit().await?
- B. user.practice()?
- C. user.require(Role::Lead)?
- D. Json(rows)


**4. With a practice selected, the People page lists only that practice's members. What mechanism does that?**

- A. RLS on core.people
- B. core.in_practice_view(id) in the query's WHERE clause
- C. The FilterTable component
- D. A separate database per practice


**5. In main.rs, layers are added in the order body limit, timeout, trace, CORS. Which runs first on an incoming request?**

- A. Body limit
- B. Timeout
- C. Trace
- D. CORS


**6. A database error occurs inside a handler. What does the client see?**

- A. The full SQL error text
- B. {"error": "internal error"} with status 500
- C. An empty 200
- D. A 422 naming the column


### Lab 01: Trace requests with curl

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

# Lesson 02: PostgreSQL data modeling

*Database · about 120 minutes.* Tables, types, keys, constraints and indexes as PracticeOps uses them, plus the SQL you need to read any query in the codebase.

**By the end of this lesson you can:** read any table definition in
`db/migrations/`, explain why each column has the type and constraint it
has, and write joins and aggregates against the real data.

> The README says it plainly: *the data model IS the product.* Every page in
> the console is a view of these tables. Learn them and the rest of the system
> becomes predictable.

### Getting around in psql

```bash
set -a; source .env; set +a
psql "$OWNER_DATABASE_URL"
```

| Command | Shows |
|---|---|
| `\dn` | schemas (one per module) |
| `\dt core.*` | tables in a schema |
| `\d+ core.people` | columns, defaults, constraints, indexes, triggers |
| `\dv growth.*` | views |
| `\df core.*` | functions |
| `\x` | toggles expanded output (one column per line) |
| `\q` | quit |

Run `\d+ core.people` now and keep it open while you read the next section.

### Schemas are module boundaries

```sql
CREATE SCHEMA IF NOT EXISTS core;      -- people, projects, practices
CREATE SCHEMA IF NOT EXISTS creds;     -- certifications & clearances
CREATE SCHEMA IF NOT EXISTS capacity;  -- assignments, PTO, demand
…
```

A schema is a namespace inside one database. Each module owns one, so
`capacity.assignments` and `growth.competency` can never collide, grants can
be given per schema, and a JOIN across modules is still one query. If a
module ever becomes its own service, its schema is the cut line.

### Reading a table: `core.people`

```sql
CREATE TABLE core.people (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name     text        NOT NULL,
    email         citext      NOT NULL UNIQUE,
    title         text        NOT NULL DEFAULT '',
    seniority     text        NOT NULL DEFAULT 'developer'
                  CHECK (seniority IN ('junior','developer','senior','lead','architect','principal')),
    hired_on      date,
    is_active     boolean     NOT NULL DEFAULT true,
    oidc_subject  text UNIQUE,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
```

Each choice has a reason:

| Column | Choice | Why |
|---|---|---|
| `id` | `uuid` + `gen_random_uuid()` | Can be generated anywhere, doesn't leak row counts, merges cleanly across databases |
| `email` | `citext UNIQUE` | Case-insensitive text: `Max@x.com` and `max@x.com` are the same person |
| `title` | `NOT NULL DEFAULT ''` | "No title" is an empty string, not NULL, so code never has two kinds of empty |
| `seniority` | `text` + `CHECK` | A vocabulary that may grow; a CHECK is easy to change in a later migration |
| `hired_on` | nullable `date` | Genuinely unknown for some people; `date` because there's no time of day |
| `is_active` | soft delete | People leave but their history (ledger, assignments) must still join |
| `created_at` | `timestamptz` | An absolute instant; the practice spans time zones |
| `updated_at` | maintained by a trigger | Application code can't forget to update it (lesson 03) |

#### ENUM or CHECK?

Both restrict a column to known values. PracticeOps uses an **ENUM** for
vocabularies fixed by definition (`creds.cert_status`: suggested, interested,
in_progress, expired, expiring, delta, current) and a **CHECK** for ones
expected to evolve (seniority, project impact level). Adding a value to an
enum is easy, but removing or renaming one is painful; a CHECK is replaced
in one statement.

One practical wrinkle: an enum column comes out of sqlx as a custom type, so
the API selects it as text (`l.category::text AS category`).

### Keys and relationships

- **Primary key**: unique and not null; one per table. `core.practice_members`
  uses a *composite* key, `PRIMARY KEY (practice_id, person_id)`, so a person
  can join a practice only once.
- **Foreign key**: `person_id uuid NOT NULL REFERENCES core.people(id)`. The
  database refuses a row pointing at nobody, and refuses to delete a person
  that rows still point at.
- **Unique**: `email citext NOT NULL UNIQUE`. The API turns the violation into
  a friendly 422 ("a person with that email already exists").

Relationship shapes you'll see:

| Shape | Example | How |
|---|---|---|
| one-to-many | a person has many PTO entries | `capacity.pto.person_id → core.people` |
| many-to-many | people ⇄ practices | the join table `core.practice_members` |
| many-to-many with data | people ⇄ projects, with allocation and dates | `capacity.assignments` |
| self-reference | a check-in's mentor is also a person | `growth.check_ins.mentor_id → core.people` |

### Constraints are business rules

Constraints move rules from "hopefully every code path checks" to "impossible
to violate". Examples from the migrations:

```sql
allocation_pct int NOT NULL CHECK (allocation_pct BETWEEN 1 AND 100)
CHECK (ends_on IS NULL OR ends_on >= starts_on)
-- proposal vault: classified material can never be stored
CHECK (classification = 'unclassified')
```

The error names the constraint, and the API maps the error class to a 422:

```rust
sqlx::Error::Database(d) if d.is_check_violation() =>
    AppError::Validation("kind must be tech_talk, study_group or office_hours".into()),
```

### Indexes

An index makes lookups on its columns fast, at the cost of slower writes and
some space. PracticeOps indexes the columns queries filter and sort on:

```sql
CREATE INDEX idx_ledger_practice ON recognition.ledger (practice_id, occurred_on DESC);
CREATE INDEX idx_practice_members_person ON core.practice_members (person_id);
```

A composite index serves queries that filter on its *leading* columns. So
`(practice_id, occurred_on DESC)` serves "this practice's ledger, newest
first" in one scan. Primary keys and unique constraints create their own
indexes. Foreign keys do **not**, which is why `idx_practice_members_person`
exists. Use `EXPLAIN` to see whether a query uses an index.

### The SQL you need

**Joins.** `JOIN` keeps rows that match on both sides; `LEFT JOIN` keeps every
left row and fills NULLs when nothing matches. Use LEFT JOIN when "none" is a
valid answer (a project with no assignments, a ledger entry with no giver).

```sql
SELECT l.occurred_on, p.full_name AS recipient, g.full_name AS giver
  FROM recognition.ledger l
  JOIN core.people p      ON p.id = l.person_id      -- always a recipient
  LEFT JOIN core.people g ON g.id = l.given_by;      -- maybe a giver
```

**Aggregates.** `GROUP BY` collapses rows; `count`, `sum`, `avg`, `min` and
`max` summarize each group; `HAVING` filters groups (WHERE filters rows
before grouping). `count(*)` counts rows, while `count(col)` skips NULLs.
That difference is what makes a LEFT JOIN count of zero work:

```sql
SELECT pr.name, count(a.id) AS assignments       -- 0 for unstaffed projects
  FROM core.projects pr
  LEFT JOIN capacity.assignments a ON a.project_id = pr.id
 GROUP BY pr.name;
```

**FILTER** counts several things in one pass:
`count(*) FILTER (WHERE status = 'expired')`.

**Existence.** `EXISTS (SELECT 1 …)` and `NOT EXISTS` ask "is there any?"
without multiplying rows. `core.in_practice_view` is built on `EXISTS`.

**NULL is "unknown".** `NULL = NULL` is not true, it's NULL. Use `IS NULL`,
`IS DISTINCT FROM`, and `COALESCE(x, default)`. This is exactly why the RLS
policy fails closed: `practice_id = NULL` never passes.

**Dates.** `current_date + 90`, `date '2026-01-31'`,
`col BETWEEN current_date AND current_date + 30`, and
`extract(month FROM d)`. The demo seed builds every date relative to
`current_date`, so the data is always "live".

### Try it

```sql
\d+ capacity.assignments
SELECT seniority, count(*) FROM core.people GROUP BY seniority ORDER BY 2 DESC;
SELECT p.full_name, count(m.practice_id) AS practices
  FROM core.people p LEFT JOIN core.practice_members m ON m.person_id = p.id
 GROUP BY p.full_name ORDER BY 2 DESC, 1;
EXPLAIN SELECT * FROM core.people WHERE email = 'ben@footbridge.example';
```

Then try to break a rule and read the error:

```sql
BEGIN;
UPDATE core.people SET seniority = 'wizard' WHERE email = 'ben@footbridge.example';
ROLLBACK;
```

### Key terms

- **Primary key** — the column(s) that uniquely identify a row; unique and not null.
- **Foreign key** — a column that must match a primary key in another table; protects relationships from dangling references.
- **CHECK constraint** — a boolean rule every row must satisfy, such as `allocation_pct BETWEEN 1 AND 100`.
- **ENUM type** — a database type with a fixed list of values; strict and fast, but awkward to change.
- **citext** — case-insensitive text, used for emails.
- **Soft delete** — marking a row inactive (`is_active = false`) instead of deleting it, so history still joins.
- **Composite index** — an index on several columns; it serves queries that filter on its leading columns.
- **LEFT JOIN** — keeps every row of the left table, with NULLs where nothing matches.
- **Three-valued logic** — SQL comparisons can be true, false or NULL (unknown); NULL never equals anything.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Why is core.people.email `citext` rather than `text`?**

- A. It's smaller on disk
- B. So uniqueness and lookups ignore case
- C. citext encrypts the value
- D. text can't be UNIQUE


**2. Seniority uses a CHECK constraint, but cert status uses an ENUM. What's the reasoning?**

- A. ENUMs are faster to change
- B. CHECK for vocabularies expected to evolve, ENUM for fixed ones
- C. CHECKs can't hold text
- D. There is no reason


**3. You need every project with its number of assignments, including projects with none. Which query shape works?**

- A. JOIN … count(*)
- B. LEFT JOIN … count(a.id)
- C. LEFT JOIN … count(*)
- D. JOIN … count(a.id)


**4. Why are people soft-deleted with is_active instead of DELETE?**

- A. DELETE is slow
- B. So ledger entries, assignments and other history still join to the person
- C. Postgres can't delete rows with UUIDs
- D. To save space


**5. Which statement about foreign keys is true in PostgreSQL?**

- A. They automatically create an index on the referencing column
- B. They don't create an index on the referencing column; add one if you filter by it
- C. They prevent NULLs
- D. They only work within one schema


**6. What does `WHERE practice_id = NULL` return?**

- A. Rows whose practice_id is NULL
- B. Every row
- C. No rows
- D. An error


### Lab 02: Write SQL queries

**Goal:** answer five questions about the demo data in SQL.

The tasks are in `training/labs/02-sql/q1.sql` to `q5.sql`. Each file has a
comment describing the question and the exact columns to return. Write your
query under the comment, try it in psql, then check:

```bash
psql "$OWNER_DATABASE_URL" -f training/labs/02-sql/q1.sql
node training/check.mjs 02
```

The checker runs your query and a reference query in a **read-only**
transaction and compares the rows (order doesn't matter, column names don't
matter, the values and the number of columns do).

**Hints**
- Use `\d+ <table>` to find column names.
- q4 needs a LEFT JOIN and a careful definition of "current" assignments.
- q5 is a classic `NOT EXISTS`.

# Lesson 03: Views, functions, triggers and advanced SQL

*Database · about 120 minutes.* How PracticeOps computes answers inside the database with views, CTEs, generate_series, LATERAL, window functions, SQL functions and triggers.

**By the end of this lesson you can:** read the coverage-gap view line by
line, write CTEs, calendars, LATERAL joins and window functions, and explain
when logic belongs in a view, a function or a trigger.

### Why so much logic lives in the database

PracticeOps computes many of its answers in SQL: coverage gaps, single points
of failure, staffing matches, contribution scores, pathway progress. Three
reasons:

1. **One definition.** The Today page, the Capacity page and the report
   builder all read `capacity.coverage_gaps`. Change the rule once; every
   consumer agrees.
2. **The data is already there.** Shipping thousands of rows to Rust to count
   them is slower than letting Postgres count them.
3. **The scale path doesn't change consumers.** A slow view can become a
   *materialized* view refreshed nightly, then move to a read replica. The
   API's query doesn't change.

### Views

A view is a saved query you can select from like a table. It stores no data;
it runs each time.

```sql
CREATE OR REPLACE VIEW growth.spof_flags AS
SELECT s.id AS skill_id, s.name AS skill, s.domain, min(p.full_name) AS sole_expert
  FROM growth.skills s
  JOIN growth.competency c ON c.skill_id = s.id AND c.level >= 3
  JOIN core.people p       ON p.id = c.person_id AND p.is_active
                          AND core.in_practice_view(p.id)
 GROUP BY s.id, s.name, s.domain
HAVING count(*) = 1;     -- exactly one expert = single point of failure
```

Note the last line: a skill with one expert *in the selected practice* is a
SPOF for that practice, even if the firm has two experts. The view computes
inside the practice rather than filtering afterwards (migration 0010
explains why).

#### `security_invoker`: whose rights does a view use?

By default a view reads its tables with the **view owner's** privileges, and
row-level security is evaluated for the owner. Migration 0009 found the bug
this causes: the owner has no `practice_scope` policy, so views over
practice-scoped tables returned nothing. The fix:

```sql
ALTER VIEW recognition.contribution_scores SET (security_invoker = true);
```

Now the view runs with the **caller's** rights, so the caller's policy
applies. Rule of thumb: views over RLS tables should be `security_invoker`.

### CTEs: naming the steps

`WITH name AS (…)` defines a named intermediate result (a common table
expression). It reads top to bottom like a recipe. Here is the shape of
`capacity.coverage_gaps` (migration 0012):

```sql
CREATE VIEW capacity.coverage_gaps AS
WITH days AS (                       -- 1. the next 120 days, one row each
    SELECT d::date AS day
    FROM generate_series(current_date, current_date + 120, interval '1 day') AS d
),
pto_days AS (                        -- 2. explode each PTO range into days
    SELECT pt.person_id, d::date AS day
    FROM capacity.pto pt,
         generate_series(pt.starts_on, pt.ends_on, interval '1 day') AS d
),
staffing AS (                        -- 3. per project per day: assigned vs present
    SELECT a.project_id, d.day,
           COUNT(*) AS assigned,
           COUNT(*) FILTER (WHERE pd.person_id IS NULL) AS present
    FROM capacity.assignments a
    JOIN days d ON a.starts_on <= d.day AND (a.ends_on IS NULL OR a.ends_on >= d.day)
    LEFT JOIN pto_days pd ON pd.person_id = a.person_id AND pd.day = d.day
    GROUP BY a.project_id, d.day
),
marked AS (                          -- 4. tag days inside CR windows / days off
    SELECT s.*, (SELECT w.name FROM capacity.calendar_windows w WHERE …) AS change_window,
                (SELECT w.name FROM capacity.calendar_windows w WHERE …) AS day_off
    FROM staffing s
)
SELECT … FROM marked m JOIN core.projects pr ON pr.id = m.project_id
WHERE CASE
        WHEN m.change_window IS NOT NULL AND m.day_off IS NOT NULL THEN true
        WHEN m.change_window IS NOT NULL THEN m.present < m.assigned
        WHEN m.day_off IS NOT NULL THEN false
        ELSE m.present::numeric < m.assigned * 0.6
      END;
```

Techniques to take away:

- **`generate_series`** produces rows from nothing: a calendar of days, or
  every day inside a PTO range. Any "for each day" question starts here.
- **`COUNT(*) FILTER (WHERE …)`** counts a subset in the same pass.
- **LEFT JOIN, then test for NULL**: "present" means *no* PTO row matched.
- **Scalar subqueries** in the SELECT list fetch one value per row (the
  window's name).
- **`CASE` in `WHERE`** encodes a business rule with several branches. Read
  it aloud: a CR window on a day off is always a gap; a CR window needs
  everyone; a holiday expects absence; otherwise below 60% present is a gap.
- **`::numeric`** before multiplying, so `3 < 5 * 0.6` isn't integer math.

### LATERAL: a subquery per row

`LATERAL` lets a subquery in FROM refer to the row before it, like a
for-each loop. The staffing-match view uses it to compute each candidate's
current load:

```sql
SELECT …, (100 - load.pct) >= d.allocation_pct AS fits
FROM capacity.demand d
JOIN growth.competency c  ON c.skill_id = s.id AND c.level >= d.min_level
JOIN core.people pe       ON pe.id = c.person_id AND pe.is_active
…
CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(a.allocation_pct), 0)::int AS pct
      FROM capacity.assignments a
     WHERE a.person_id = pe.id                    -- refers to the row above
       AND a.starts_on <= current_date
       AND (a.ends_on IS NULL OR a.ends_on >= current_date)
) load
WHERE d.is_open
  AND creds.meets_clearance(pe.id, d.clearance_required)
  AND load.pct < 100;
```

### Window functions: compare rows without collapsing them

`GROUP BY` collapses rows. A **window function** computes across related rows
while keeping each row:

```sql
SELECT person_id, held_on,
       row_number() OVER (PARTITION BY person_id ORDER BY held_on DESC) AS rn
  FROM growth.check_ins;          -- rn = 1 is each person's latest check-in
```

| Function | Gives |
|---|---|
| `row_number()` | 1, 2, 3… within each partition |
| `rank()` / `dense_rank()` | ties share a rank (`dense_rank` leaves no gaps) |
| `lag(x)` / `lead(x)` | the previous / next row's value |
| `sum(x) OVER (…)` | running totals |

PostgreSQL also has **`DISTINCT ON (col)`**: keep the first row per `col`
according to `ORDER BY`. It's the shortest way to write "latest per person".

### Functions

PracticeOps uses small SQL functions as reusable predicates:

```sql
CREATE FUNCTION core.current_practice() RETURNS uuid
    LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('app.practice_id', true), '')::uuid $$;

CREATE FUNCTION core.in_practice_view(person uuid) RETURNS boolean
    LANGUAGE sql STABLE
AS $$
    SELECT core.current_practice() IS NULL
        OR EXISTS (SELECT 1 FROM core.practice_members m
                    WHERE m.person_id = person AND m.practice_id = core.current_practice())
$$;
```

- **`STABLE`** promises the result doesn't change within one statement, so
  the planner can call it fewer times. (`IMMUTABLE` = never changes;
  `VOLATILE` = may change on every call, the default.)
- **`SECURITY DEFINER`** runs the function with its *owner's* rights.
  `creds.meets_clearance(person, level)` uses it to answer yes/no about a
  clearance without granting the caller read access to the clearances table.
  The pattern exposes a decision without exposing the data.
- **`REVOKE ALL … FROM PUBLIC; GRANT EXECUTE … TO practiceops_app`**: new
  functions are executable by everyone by default, so the migrations remove
  that and grant only to the role that needs it.

### Triggers

A trigger runs a function automatically when rows change.

**Housekeeping:** `core.touch_updated_at()` runs `BEFORE UPDATE` on every
table with `updated_at`, setting `NEW.updated_at = now()`. In a row trigger,
`NEW` is the row about to be written, `OLD` is the row before, and what you
`RETURN` is what gets stored.

**Business rules:** the knowledge library's review gates (migration 0012):

```sql
CREATE OR REPLACE FUNCTION knowledge.enforce_review_gates() RETURNS trigger AS $$
BEGIN
    IF NEW.review_state = OLD.review_state THEN RETURN NEW; END IF;
    IF NOT (
        (OLD.review_state = 'proposed'     AND NEW.review_state IN ('technical_ok','rejected')) OR
        (OLD.review_state = 'technical_ok' AND NEW.review_state IN ('sanitized','rejected')) OR
        (OLD.review_state = 'sanitized'    AND NEW.review_state IN ('merged','rejected'))
    ) THEN
        RAISE EXCEPTION 'an entry in % cannot move to %', OLD.review_state, NEW.review_state
              USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.review_state = 'merged' THEN
        INSERT INTO recognition.ledger (person_id, category, evidence_url, source, notes, practice_id)
        VALUES (NEW.contributor_id, 'kb_contribution', NEW.pr_url, 'kb-merge', NEW.title, NEW.practice_id);
    END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER review_gates BEFORE UPDATE OF review_state ON knowledge.entries
    FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_review_gates();
```

Two ideas here. First, the state machine lives in the database, so the
console, a future Gitea webhook and a hand-typed SQL update all obey it.
Second, `USING ERRCODE = 'check_violation'` makes the error look like a CHECK
failure, which the API already knows how to turn into a 422.

#### When to use which

| Need | Use |
|---|---|
| A computed answer several places read | **View** |
| A reusable yes/no or lookup inside queries | **SQL function** (`STABLE`) |
| Reveal a decision but not the data | **`SECURITY DEFINER` function** |
| A rule that must hold no matter who writes | **Constraint**, or a **trigger** if it depends on the old value |
| A side effect that must happen with a write | **Trigger** (keep it small and obvious) |

Triggers are powerful and invisible, so PracticeOps keeps them few and
documents each one in its migration.

### Try it

```sql
SELECT * FROM capacity.coverage_gaps LIMIT 10;
SELECT d::date FROM generate_series(current_date, current_date + 6, interval '1 day') d;
SELECT pathway, step_no, title, is_done FROM growth.pathway_progress LIMIT 10;
\sf core.in_practice_view          -- show a function's source
\d knowledge.entries               -- triggers are listed at the bottom
```

### Key terms

- **View** — a saved query that runs each time it's selected; stores no data.
- **Materialized view** — a view whose result is stored and refreshed on demand; a scale path for slow views.
- **security_invoker** — a view option that evaluates permissions and RLS as the caller, not the view's owner.
- **CTE (WITH)** — a named intermediate result inside one query.
- **generate_series** — a function that produces a series of numbers or timestamps as rows.
- **LATERAL** — lets a FROM-clause subquery reference columns of earlier FROM items; a per-row subquery.
- **Window function** — computes over related rows (a window) without collapsing them, e.g. `row_number() OVER (PARTITION BY …)`.
- **STABLE / IMMUTABLE / VOLATILE** — function volatility: how much the planner may assume the result stays the same.
- **SECURITY DEFINER** — a function that runs with its owner's privileges instead of the caller's.
- **Trigger** — a function the database runs automatically before or after rows change; `NEW` and `OLD` hold the row versions.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Before migration 0009, recognition.contribution_scores returned nothing when queried by the API. Why?**

- A. The view had a syntax error
- B. The view ran with its owner's rights, and RLS gave the owner no rows
- C. The API forgot to commit
- D. The ledger table was empty


**2. In coverage_gaps, why is `present` computed as COUNT(*) FILTER (WHERE pd.person_id IS NULL)?**

- A. Because PTO rows are deleted
- B. After a LEFT JOIN to PTO days, a NULL means no PTO matched, so the person is present
- C. To count holidays
- D. FILTER removes duplicates


**3. Which tool produces one row per day for the next two weeks?**

- A. LATERAL
- B. generate_series
- C. DISTINCT ON
- D. string_agg


**4. What's the difference between rank() and dense_rank() for values 5, 5, 3?**

- A. None
- B. rank gives 1,1,3; dense_rank gives 1,1,2
- C. rank gives 1,2,3; dense_rank gives 1,1,2
- D. dense_rank skips numbers


**5. Why is creds.meets_clearance() SECURITY DEFINER?**

- A. To make it faster
- B. So callers get a yes/no answer without being able to read the clearances table
- C. So it can modify clearances
- D. Triggers require it


**6. Someone runs `UPDATE knowledge.entries SET review_state = 'merged'` on a 'proposed' entry in psql. What happens?**

- A. It succeeds; psql bypasses triggers
- B. The trigger raises 'an entry in proposed cannot move to merged'
- C. It merges and writes a ledger row
- D. It silently does nothing


**7. A function's result depends on current_setting('app.practice_id'), which is fixed for a transaction. Which volatility fits?**

- A. IMMUTABLE
- B. STABLE
- C. VOLATILE
- D. SECURITY DEFINER


### Lab 03: Analytical queries

**Goal:** use views, `generate_series`, `DISTINCT ON` and window functions
on the demo data.

The tasks are in `training/labs/03-sql/q1.sql` to `q5.sql`. Write each
query, run it in psql, then check:

```bash
node training/check.mjs 03
```

**Hints**
- q2: `DISTINCT ON (c.person_id)` needs an `ORDER BY` that starts with
  `c.person_id`, then `held_on DESC`.
- q3: start from `generate_series` and LEFT JOIN PTO onto it, or the empty
  days disappear. Count `DISTINCT` people.
- q5: you can use an aggregate inside a window: `dense_rank() OVER (ORDER BY count(*) DESC)`.

# Lesson 04: Security inside the database: roles, grants and RLS

*Database · about 100 minutes.* The two logins, SET LOCAL ROLE, append-only grants, row-level security with fail-closed policies, and the bugs that only appear when the owner isn't a superuser.

**By the end of this lesson you can:** explain every role PracticeOps uses,
reproduce by hand what `db::scoped()` does on each request, and prove that
one practice cannot read or write another's rows.

### Why put security in the database at all?

The API checks identity and roles, so why repeat it in Postgres? Because a
rule enforced in one handler is only as strong as the *least careful*
handler. A rule enforced by the database holds for every handler, every
report, every future webhook and every hand-typed query. This is **defense
in depth**: each layer assumes the one above it might have a bug.

### The roles

| Role | Logs in? | What it is |
|---|---|---|
| `practiceops` (owner) | yes | Owns every schema and table. Used **only** to run migrations and the seed. Not a superuser. |
| `practiceops_api` | yes | What the running API connects as. Owns nothing. A *member* of the two roles below. |
| `practiceops_app` | no | The baseline privileges every request runs with: specific SELECT/INSERT/UPDATE grants. |
| `practiceops_clearance_reader` | no | `practiceops_app` plus read access to `creds.clearances`. Used only when the caller's token allows it. |

`.env` carries both login URLs, `OWNER_DATABASE_URL` and `DATABASE_URL`. The
`--migrate-only` run uses the first; the server uses the second.

A role that "logs in" is just a role with the `LOGIN` attribute. In
PostgreSQL, users and groups are the same thing: roles. Membership
(`GRANT practiceops_app TO practiceops_api`) lets the API *become* that role
with `SET ROLE`.

### What `db::scoped()` does, in SQL

Every handler starts with `db::scoped(&state.pool, &user)`
(`api/src/db.rs`). Here's what that sends:

```sql
BEGIN;
SET LOCAL ROLE practiceops_app;          -- or practiceops_clearance_reader
SELECT set_config('app.practice_id', '<uuid>', true);   -- only if a practice was sent
-- … the handler's queries …
COMMIT;
```

- **`SET LOCAL`** lasts until the transaction ends. A pooled connection goes
  back to the pool clean, so one request's role and practice can never leak
  into the next. A plain `SET` would persist on the connection, which is a
  classic multi-tenant bug.
- **`set_config(name, value, true)`** is the function form of `SET LOCAL`.
  Its value can be a **bound parameter** (`$1`), so the UUID is never pasted
  into SQL text.
- The role name *is* pasted into the text (`format!("SET LOCAL ROLE {role}")`),
  which is safe only because it's one of two hard-coded strings, never input.

`session_user` stays `practiceops_api` (who logged in); `current_user`
becomes `practiceops_app` (whose privileges apply).

### Grants: what a role may do at all

Grants are the first gate. No grant, no access, whatever the policies say.

```sql
GRANT USAGE ON SCHEMA recognition TO practiceops_app;
GRANT SELECT, INSERT ON recognition.ledger TO practiceops_app;   -- no UPDATE, no DELETE
```

That second line makes the recognition ledger **append-only by
construction**. The application cannot edit or erase history even if it
wanted to: corrections are new rows. When "should never happen" matters, make
it "cannot happen".

Clearances go further. `practiceops_app` has **no** grant on
`creds.clearances` at all; only the clearance reader does. A request from an
ordinary user gets `permission denied`, not an empty list.

### Row-level security: which rows

Grants decide *whether* a role may touch a table. RLS decides *which rows*.

```sql
ALTER TABLE recognition.ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE recognition.ledger FORCE ROW LEVEL SECURITY;

CREATE POLICY practice_scope ON recognition.ledger
  TO practiceops_app
  USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
  WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid);
```

Read it piece by piece:

- **`ENABLE`** turns policies on. With RLS enabled and *no* policy matching
  your role, you see zero rows (default deny).
- **`FORCE`** applies policies to the table's owner too (otherwise owners are
  exempt).
- **`TO practiceops_app`**: the policy applies when acting as that role (and
  roles that inherit from it).
- **`USING`** filters rows for SELECT, UPDATE and DELETE.
- **`WITH CHECK`** validates rows being written by INSERT and UPDATE. Without
  it, a request scoped to ServiceNow could insert a row stamped "Full Stack".
- **`current_setting('app.practice_id', true)`**: the `true` means "return
  NULL instead of erroring if the setting doesn't exist".
- **`NULLIF(…, '')`**: the subtle part. Once a pooled connection has *ever*
  had the setting, an unset read returns `''`, not NULL, and `''::uuid`
  throws. NULLIF maps both to NULL, and `practice_id = NULL` is never true. So
  an unscoped request sees nothing and can write nothing. **Fail closed.**

Migration 0007 applies this one policy shape to every practice-run table
in a `DO` loop, so nothing gets missed.

### Superusers bypass everything

A superuser ignores RLS, even `FORCE`d RLS. Migration 0009 documents two bugs
that were invisible while migrations ran as a superuser and appeared once the
owner became an ordinary role:

1. **Views over scoped tables returned nothing.** A view runs as its owner by
   default, and the owner had no policy. Fix: `security_invoker = true`.
2. **`meets_clearance()` said no to everyone.** As a `SECURITY DEFINER`
   function it ran as the owner, and FORCE'd RLS gave the owner no clearance
   rows. Fix: a read-only policy for the function's owner.

The lesson in that migration's own words: *"works as superuser" is not
"works"*. Test security as the exact roles production uses. The seed and the
smoke test both do.

### The view filter is not security

`core.in_practice_view()` (lesson 03) narrows *firm-level* lists to the
selected practice's members. It lives in WHERE clauses and anyone who picks
"Firm-wide" sees everyone. That's intended: people are shared across
practices. Keep the two ideas apart:

| | RLS `practice_scope` | `core.in_practice_view()` |
|---|---|---|
| Purpose | security: isolate practice-run data | convenience: focus lists on one practice |
| Enforced by | the database, for every query | the queries that call it |
| Unscoped result | nothing | everyone |

### Try it

Connect as the **API login**, not the owner:

```bash
set -a; source .env; set +a
psql "$DATABASE_URL"
```

```sql
\set VERBOSITY verbose            -- show SQLSTATE codes in errors
SELECT session_user, current_user;

BEGIN;
SET LOCAL ROLE practiceops_app;
SELECT session_user, current_user;
SELECT count(*) FROM recognition.ledger;                 -- unscoped
SELECT id, name FROM core.practices;
SELECT set_config('app.practice_id', '<ServiceNow id>', true);
SELECT count(*) FROM recognition.ledger;                 -- scoped
SELECT count(*) FROM creds.clearances;                   -- denied: no grant
ROLLBACK;
```

After an error the transaction is aborted; `ROLLBACK` and start again.

### Key terms

- **Role** — PostgreSQL's single concept for users and groups; a role with `LOGIN` can connect.
- **SET LOCAL ROLE** — switch the current role until the transaction ends; `current_user` changes, `session_user` doesn't.
- **GRANT / REVOKE** — give or remove privileges (SELECT, INSERT, UPDATE, DELETE, USAGE, EXECUTE) on objects.
- **Append-only table** — a table whose app role has no UPDATE or DELETE grant, so history can only grow.
- **USING clause** — the RLS condition rows must meet to be read, updated or deleted.
- **WITH CHECK clause** — the RLS condition new or changed rows must meet to be written.
- **FORCE ROW LEVEL SECURITY** — apply policies to the table owner too.
- **SQLSTATE 42501** — `insufficient_privilege`: no grant, or a row rejected by an RLS policy.
- **Defense in depth** — several independent layers of protection, so one bug doesn't expose data.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Why does db::scoped use SET LOCAL ROLE instead of SET ROLE?**

- A. SET ROLE is deprecated
- B. SET LOCAL ends with the transaction, so a pooled connection can't carry one request's role or practice into the next
- C. SET LOCAL is faster
- D. SET ROLE needs superuser


**2. How is the recognition ledger made append-only?**

- A. A trigger deletes updates
- B. practiceops_app is granted SELECT and INSERT only, no UPDATE or DELETE
- C. The API never calls UPDATE
- D. RLS blocks updates


**3. Scoped to ServiceNow, a request INSERTs a voice.ideas row with the Full Stack practice_id. What stops it?**

- A. The USING clause
- B. The WITH CHECK clause
- C. The foreign key
- D. Nothing; it succeeds


**4. Why does the policy wrap current_setting in NULLIF(…, '')?**

- A. To trim whitespace
- B. On a reused connection an unset setting reads as '', and ''::uuid would throw; NULLIF turns it into NULL so the check simply fails
- C. To make it case-insensitive
- D. It's required syntax


**5. Why did migration 0009's bugs only show up after the owner stopped being a superuser?**

- A. Superusers bypass row-level security entirely
- B. Superusers can't create views
- C. The migration was skipped
- D. Superusers use a different schema


**6. An ordinary member (no clearance role) requests clearance data. What does the database do?**

- A. Returns an empty list
- B. Raises permission denied, because practiceops_app has no grant on creds.clearances
- C. Returns only their own clearance
- D. Returns everything


### Lab 04: Prove the isolation rules

**Goal:** reproduce the API's scoping by hand and record what the database
does. The checker runs the same experiments and compares.

1. Run `node training/check.mjs 04` once to create `training/work/lab-04.txt`.
2. Connect with `psql "$DATABASE_URL"` and `\set VERBOSITY verbose`. Inside a
   transaction with `SET LOCAL ROLE practiceops_app`, find:

   | Key | What to find |
   |---|---|
   | `current_user` | `current_user` after the SET LOCAL ROLE |
   | `session_user` | `session_user` at the same moment |
   | `ledger_unscoped` | `count(*)` of `recognition.ledger` with no practice set |
   | `ledger_servicenow` | the same count after `set_config` to ServiceNow |
   | `clearances_sqlstate` | the SQLSTATE when selecting from `creds.clearances` |
   | `ledger_update_sqlstate` | the SQLSTATE of `UPDATE recognition.ledger SET notes = 'x'` |
   | `cross_insert_sqlstate` | scoped to ServiceNow, the SQLSTATE of inserting a `voice.ideas` row (`submitted_by`, `title`, `practice_id`) with the **Full Stack** id |
   | `clearances_as_reader` | `count(*)` of `creds.clearances` after `SET LOCAL ROLE practiceops_clearance_reader` |

3. Fill in the file and run `node training/check.mjs 04`.

**Hints**
- Errors abort the transaction. `ROLLBACK;`, then `BEGIN;` and set the role
  again before the next experiment.
- SQLSTATE codes are five characters, such as `23505`. With
  `VERBOSITY verbose` they appear right after `ERROR:`.
- Any person's id works for `submitted_by`:
  `SELECT id FROM core.people LIMIT 1;`

# Lesson 05: Migrations, seed data and change discipline

*Database · about 90 minutes.* How schema changes ship (embedded, checksummed, append-only), how the owner and API logins split the work, how the demo seed stays realistic, and your first capstone step.

**By the end of this lesson you can:** write a migration that adds a secure,
practice-scoped table; apply it the way production does; and explain every
"why won't it start?" error a migration can cause.

### A migration is a numbered, permanent change

`db/migrations/` holds files named `NNNN_description.sql`. Each runs once, in
order, and is recorded in the `_sqlx_migrations` table along with a
**checksum** of its contents:

```sql
SELECT version, description, success FROM _sqlx_migrations ORDER BY version;
```

Two rules follow from the checksum:

1. **Never edit a migration that has run anywhere.** sqlx compares checksums
   at startup and refuses to start if an applied file changed ("migration 7
   was previously applied but has been modified").
2. **Fix forward.** A mistake in 0007 is corrected by 0008, never by editing
   0007. That's how 0006 (`fix_coverage_gap_day_type`) and 0009
   (`rls_under_non_superuser_owner`) came to exist. It's the same discipline
   as the append-only ledger, for the same reason: history others relied on
   doesn't change under them.

### Migrations are compiled into the binary

```rust
sqlx::migrate!("../db/migrations").run(&pool).await?;
```

`migrate!` is a macro that reads the directory **at compile time** and embeds
every file in the executable. The container image needs no SQL files, and
every deploy carries exactly the migrations it was built with.

The consequence: **adding a .sql file does nothing until you rebuild.**
`api/build.rs` tells cargo to rebuild when the directory changes:

```rust
fn main() {
    println!("cargo:rerun-if-changed=../db/migrations");
}
```

So `cargo run` after adding a file recompiles and picks it up.

### Who runs migrations

Creating tables needs the owner. Serving requests should never have the
owner's power. So one binary has two modes:

| Mode | Login | Command |
|---|---|---|
| Migrate, then exit | owner (`OWNER_DATABASE_URL`) | `DATABASE_URL="$OWNER_DATABASE_URL" cargo run --manifest-path api/Cargo.toml -- --migrate-only` |
| Serve, never migrate | `practiceops_api` (`DATABASE_URL`) | `cargo run --manifest-path api/Cargo.toml` with `SKIP_MIGRATIONS=true` |

On the cluster the first is a Kubernetes **Job** (`deploy/k8s/practiceops-migrate.yaml`)
that Argo CD runs as a PreSync hook before the new API pods roll out. If a
serving pod ever logs "permission denied to create schema", it's trying to
migrate as the API login, and the split is doing its job.

### Writing a good migration

A migration in this repo has a recognizable shape:

```sql
-- ============================================================================
-- 0013_something.sql — one line on what and why
-- ============================================================================
-- Longer notes: the problem, the decision, anything surprising.

CREATE TABLE growth.example (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practice_id uuid NOT NULL REFERENCES core.practices(id),
    …
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_example_practice ON growth.example (practice_id, created_at DESC);

-- Practice-run data: isolate it like every other practice-run table (0007).
ALTER TABLE growth.example ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.example FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_scope ON growth.example
  TO practiceops_app
  USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
  WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid);

-- Least privilege: exactly what the API needs, nothing more.
GRANT SELECT, INSERT ON growth.example TO practiceops_app;
```

A checklist to run through for every new table:

- [ ] Firm-level or practice-run? Practice-run needs `practice_id NOT NULL`,
      RLS enabled **and forced**, and the `practice_scope` policy.
- [ ] Every foreign key that queries filter on has an index.
- [ ] CHECK constraints for every rule you can state.
- [ ] `GRANT` only the verbs the API uses. Append-only? Leave out UPDATE.
- [ ] Views over RLS tables: `WITH (security_invoker = true)`.
- [ ] New functions: `REVOKE ALL … FROM PUBLIC`, then grant EXECUTE.
- [ ] Does the seed need rows, and does its TRUNCATE list need the table?

#### Idempotency where it matters

Roles are server-wide, not per database, so creating one can collide with an
earlier run. Migration 0007 guards it:

```sql
DO $$ BEGIN
    CREATE ROLE practiceops_api LOGIN PASSWORD 'change-me-in-every-environment';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
```

Tables don't need this. The migration table already guarantees each file
runs once.

### Errors you'll meet, and what they mean

| Error | Cause | Fix |
|---|---|---|
| "migration N was previously applied but has been modified" | An applied file was edited | Revert the edit; write a new migration |
| "migration N was previously applied but is missing" | The database is ahead of the code (you switched branches) | Switch back, or remove that migration from the database |
| "cached plan must not change result type" | A migration changed a column or view type while the API held prepared statements | Restart the API once |
| "permission denied to create schema" | Migrating as the API login | Migrate with `OWNER_DATABASE_URL` |
| New table missing after `cargo run` | Binary not rebuilt with the new file | `cargo build`; `build.rs` normally handles it |

### The demo seed

`db/seed/demo.sql` is **not** a migration. Migrations ship everywhere; demo
data must never reach a real environment. `db/seed/seed.sh` refuses any
database URL that isn't `localhost`:

```bash
case "$URL" in
  *@localhost:*|*@localhost/*|*@127.0.0.1:*|*@127.0.0.1/*) ;;
  *) echo "Refusing to seed a non-local database" >&2; exit 1 ;;
esac
```

Design choices worth copying:

- **One transaction.** `BEGIN … COMMIT` with `ON_ERROR_STOP`: the seed fully
  applies or not at all.
- **Relative dates.** `current_date - 2900`, `current_date + 16`. Re-seeding
  next month still produces expiring certs, coverage gaps and overdue 1:1s,
  so every dashboard signal is always demonstrable.
- **Temporary helpers.** Functions in `pg_temp` (like `pid('dana')`) vanish
  at session end, keeping inserts readable without leaving objects behind.
- **Lifting FORCE briefly.** The owner can't insert into FORCE'd RLS tables
  without a policy, so the seed sets `NO FORCE` inside its transaction and
  restores `FORCE` before committing. No other session ever sees it lifted.

### The capstone: a study log

From here to lesson 15 you'll build one feature through every layer:

> Practitioners log study sessions (date, minutes, optional cert, notes) so
> leads can see who is preparing for what, and practitioners can see their
> own effort on their profile.

| Lab | Layer | You build |
|---|---|---|
| 05 | Database | the `growth.study_sessions` table, secured |
| 07 | API | `GET /api/study/sessions` |
| 08 | API | `POST /api/study/sessions` with validation |
| 09 | API | `GET /api/study/summary`, lead-only |
| 10 | Reports | a `study_log` report source |
| 11 | Web | the `/study` page |
| 12 | Web | the "Log study" form |
| 14 | Ops | smoke-test coverage |
| 15 | All | study time on profiles |

Do this work on a branch: `git switch -c learn/study-log`.

### Try it

```bash
psql "$OWNER_DATABASE_URL" -c "SELECT version, description FROM _sqlx_migrations ORDER BY 1"
sed -n 1,40p db/migrations/0007_practices_and_fixes.sql
grep -n "NO FORCE\|FORCE ROW" db/seed/demo.sql
```

### Key terms

- **Migration** — a numbered SQL file that changes the schema; applied once, in order, and recorded.
- **Checksum** — a fingerprint of a migration's contents; a mismatch means an applied file was edited.
- **Fix forward** — correct a mistake with a new migration instead of editing an old one.
- **Embedded migrations** — `sqlx::migrate!` compiles the SQL files into the binary at build time.
- **build.rs** — a Rust build script; here it makes cargo rebuild when `db/migrations` changes.
- **PreSync hook** — an Argo CD step that runs (the migrate Job) before the new version deploys.
- **Seed data** — demo rows for development only, loaded by a guarded script, never by a migration.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. You notice a typo in a comment in migration 0004, which has run everywhere. What should you do?**

- A. Fix it in place
- B. Leave it, or fix it in a new migration; never edit an applied file
- C. Delete the migration and re-run
- D. Edit _sqlx_migrations to match


**2. You add 0013_x.sql and restart the already-built API binary without rebuilding. What happens?**

- A. The migration runs
- B. Nothing; the binary still embeds only 0001–0012
- C. The API crashes
- D. sqlx reads the new file at runtime


**3. Why doesn't the serving API run migrations itself?**

- A. It's too slow
- B. Migrations need the owner's privileges, and the serving login is deliberately least-privilege
- C. sqlx can't migrate while serving
- D. Kubernetes forbids it


**4. A new practice-run table has RLS ENABLED but not FORCED. What's the risk?**

- A. None
- B. The table owner bypasses the policies
- C. The API can't read it
- D. Inserts fail


**5. Why is demo data loaded by db/seed/seed.sh rather than by a migration?**

- A. Migrations can't insert rows
- B. Migrations run in every environment; demo data must never reach a real one
- C. Seeds run faster
- D. sqlx forbids INSERT


**6. After you switch back to main, the API says 'migration 13 was previously applied but is missing'. What happened?**

- A. The file was corrupted
- B. The database has a migration your current code doesn't include
- C. Postgres lost data
- D. The checksum changed


### Lab 05: Study log, part 1: the migration

**Goal:** create a practice-scoped, least-privilege table for study sessions.

1. `git switch -c learn/study-log` (if you haven't).
2. Create `db/migrations/0013_study_log.sql` defining `growth.study_sessions`:

   | Column | Type and rules |
   |---|---|
   | `id` | `uuid`, primary key, default `gen_random_uuid()` |
   | `practice_id` | `uuid`, not null, references `core.practices` |
   | `person_id` | `uuid`, not null, references `core.people` |
   | `cert_id` | `uuid`, nullable, references `creds.cert_catalog` |
   | `studied_on` | `date`, not null, default `current_date` |
   | `minutes` | `int`, not null, between 1 and 600 |
   | `notes` | `text`, not null, default `''` |
   | `created_at` | `timestamptz`, not null, default `now()` |

   Plus: an index on `(practice_id, studied_on DESC)`; RLS **enabled and
   forced**; the `practice_scope` policy for `practiceops_app` with both
   `USING` and `WITH CHECK`; and `GRANT SELECT, INSERT` to `practiceops_app`
   (study history is append-only, like the ledger).
3. Apply it as the owner:
   ```bash
   DATABASE_URL="$OWNER_DATABASE_URL" cargo run --manifest-path api/Cargo.toml -- --migrate-only
   ```
4. Check: `node training/check.mjs 05`. The checker inspects the table,
   policy and grants, then tries real inserts as the API role (valid, out of
   range, wrong practice) inside a transaction it rolls back.

**Hints**
- Copy the policy shape from this lesson, or from migration 0012's
  `culture.events`.
- Made a mistake after applying? Since only you have run it, run
  `node training/check.mjs reset-db`, fix the file and apply again. (On a
  shared database, you'd fix forward instead.)

# Lesson 06: Rust fundamentals for this codebase

*Rust API · about 180 minutes.* Ownership and borrowing, structs and enums, Option and Result, the ? operator, traits and derives, iterators and closures, lifetimes, modules and Arc, each shown in PracticeOps code.

**By the end of this lesson you can:** read every line of `api/src/` and
know what the compiler is enforcing, and write small Rust functions with
confidence.

Rust is strict, and the strictness is the point: whole classes of bugs
(null dereferences, data races, forgotten error cases, use-after-free) are
compile errors instead of 3 a.m. incidents. The cost is learning the rules.
This lesson covers the rules the API actually uses.

### Cargo in five commands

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

### Variables, types and mutability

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

### Ownership and borrowing: the core idea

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

#### `String` vs `&str`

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

### Structs and impl blocks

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

### Enums and match: modeling "one of these"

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

### Option and Result: no null, no exceptions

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

### The `?` operator

`expr?` means: if `expr` is `Err(e)`, return `Err(e.into())` from this
function right now; otherwise unwrap the `Ok` value. The `.into()` is the
magic: `AppError` has `#[from] sqlx::Error`, which generates
`impl From<sqlx::Error> for AppError`, so a database error converts
automatically. Handlers read as a straight line of happy-path steps, and
every failure still produces the right HTTP status.

### Traits and derive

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

### Iterators and closures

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

### Lifetimes: how long a borrow is valid

Most lifetimes are inferred. You write them when a function returns a
reference and the compiler needs to know *which input* it borrows from:

```rust
pub async fn scoped<'a>(pool: &'a PgPool, user: &AuthUser) -> Result<Transaction<'a, Postgres>, AppError>
```

Read `'a` as "the transaction can't outlive the pool it came from". The user
isn't tied to `'a` because the transaction doesn't keep it. `&'static str`
means "valid for the whole program": string literals and the catalog
constants.

### Modules and visibility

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

### Sharing across threads: `Arc`

```rust
pub struct AppState { pub pool: sqlx::PgPool, pub config: config::Config }
let state = Arc::new(AppState { pool, config: config.clone() });
```

Handlers run concurrently on many threads, and all need the pool. `Arc`
(atomically reference-counted pointer) lets them share one `AppState`.
Cloning an `Arc` copies a pointer and bumps a counter, not the data. Shared
data behind an `Arc` is read-only unless wrapped in a lock; PracticeOps keeps
all mutable state in Postgres, so it needs no locks.

### Macros you'll see

`format!` (build a String), `vec!` (build a Vec), `println!`/`tracing::info!`
(log), `todo!` (placeholder that panics), `matches!` (pattern → bool),
`#[derive]`, `sqlx::migrate!`, `serde_json::json!` (JSON literal). A `!`
marks a macro: code that writes code at compile time.

### Reading compiler errors

Rust's errors are long because they're specific. Read them in order: the
error code (`E0382: borrow of moved value`), the arrows pointing at the
lines involved, and the `help:` line, which often contains the exact fix.
`rustc --explain E0382` prints a tutorial for any code.

### Try it

```bash
cd api
cargo check
grep -n "fn require\|fn practice" src/auth.rs
grep -n "ok_or\|map_err" src/routes/people.rs
cargo test reports::engine          # the engine's unit tests
```

### Key terms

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

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Why can't you use `tx` after `tx.commit().await?`?**

- A. commit() closes the pool
- B. commit takes the transaction by value (consumes it), so you no longer own it
- C. It's a runtime error
- D. You can; it starts a new transaction


**2. What does `?` do on `Err(sqlx::Error)` inside a handler returning Result<_, AppError>?**

- A. Panics
- B. Converts it to AppError::Db via From and returns it immediately
- C. Ignores it
- D. Retries the query


**3. A function only needs to read some text. Which parameter type is most idiomatic?**

- A. String
- B. &str
- C. &mut String
- D. Box<String>


**4. You add a variant `Conflict` to AppError. What happens to `impl IntoResponse`'s match with no wildcard arm?**

- A. Conflict returns 500 automatically
- B. It stops compiling until you handle Conflict
- C. Nothing; it's ignored
- D. A warning only


**5. What does the 'a in `fn scoped<'a>(pool: &'a PgPool, …) -> Result<Transaction<'a, Postgres>, AppError>` express?**

- A. The function is async
- B. The returned transaction can't outlive the pool it borrows from
- C. The pool is static
- D. The user must live forever


**6. Why is AppState wrapped in Arc?**

- A. To make it mutable
- B. So many concurrent handlers can share one instance cheaply and safely
- C. Axum requires all state to be static
- D. To encrypt the pool


**7. Which is the right tool to turn `Option<Person>` into a 404 when None?**

- A. .unwrap()
- B. .ok_or(AppError::NotFound)?
- C. .expect("404")
- D. if let Some(p) = … else { panic!() }


### Lab 06: Rust kata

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

# Lesson 07: Async Rust and Axum

*Rust API · about 120 minutes.* async/await and tokio, Axum routers, handlers and extractors, serde for JSON, middleware layers, health checks and graceful shutdown; then your first endpoint.

**By the end of this lesson you can:** explain what `async` buys a web
server, add a route to the API, choose the right extractors for a handler,
and shape the JSON it returns.

### Why async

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

### Axum in one file

Axum builds on **hyper** (HTTP) and **tower** (middleware). The whole model:

- A **Router** maps paths and methods to handlers.
- A **handler** is an `async fn` whose arguments are **extractors** and whose
  return type implements **`IntoResponse`**.
- **Layers** wrap routes with cross-cutting behavior.
- **State** is shared data every handler can request.

#### Routes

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

#### Extractors: the handler signature is the request contract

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

#### Return types

Anything implementing `IntoResponse` can be returned. The house style is
`Result<Json<T>, AppError>`: success becomes `200` with JSON, and `AppError`
becomes the right status with `{"error": "..."}`.

#### State

```rust
pub struct AppState { pub pool: sqlx::PgPool, pub config: config::Config }
let state = Arc::new(AppState { … });
let app = Router::new() … .with_state(state);
```

`Router<Arc<AppState>>` in each module's signature means "this router needs
that state type"; `.with_state` supplies it once at the top.

### serde: JSON in and out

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

### Layers (middleware)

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

### Health checks

```rust
.route("/live", get(live))     // process is running: no dependencies
.route("/ready", get(ready))   // can serve: SELECT 1 against the pool
```

Kubernetes restarts a pod whose **liveness** probe fails, and stops sending
traffic to one whose **readiness** probe fails. If liveness checked the
database, a 10-second database failover would restart every API pod at
once (a restart storm). Readiness is the right place for dependencies.

### Graceful shutdown

```rust
axum::serve(listener, app)
    .with_graceful_shutdown(shutdown_signal())
    .await?;
```

On SIGTERM (a rolling deploy) the server stops accepting new connections and
lets in-flight requests finish, so a deploy doesn't cut transactions off
halfway.

### Try it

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

### Key terms

- **Future** — a value representing work that completes later; lazy until awaited.
- **async / await** — syntax for writing futures as straight-line code; `.await` yields the thread while waiting.
- **tokio** — the async runtime that schedules futures onto threads, plus timers, I/O and signals.
- **Router** — maps paths and HTTP methods to handlers; `.nest` mounts sub-routers.
- **Handler** — an async function whose arguments are extractors and whose return value implements `IntoResponse`.
- **Layer** — tower middleware wrapping routes (tracing, timeouts, limits, CORS); last added runs first.
- **serde** — the serialization framework; `Serialize`/`Deserialize` derive JSON mapping.
- **Liveness vs readiness** — "restart me if this fails" vs "don't send me traffic if this fails".
- **Graceful shutdown** — stop accepting new requests and finish in-flight ones before exiting.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. What happens if a handler calls std::thread::sleep(5 seconds)?**

- A. Only that request waits
- B. The tokio worker thread is blocked, stalling other requests scheduled on it
- C. Axum cancels it
- D. Nothing; sleep is async


**2. Why must `Json(body)` be the last argument of a handler?**

- A. Alphabetical order
- B. It consumes the request body, and only the last extractor may
- C. Serde requires it
- D. So it runs after auth


**3. A request to /api/people/12345 (not a UUID) arrives at a handler with Path<Uuid>. What happens?**

- A. The handler gets None
- B. Axum rejects it with 400 before the handler runs
- C. A 500 from Postgres
- D. It returns an empty list


**4. Why does PracticeOps use a separate CreatePerson struct instead of deserializing into Person?**

- A. Performance
- B. So clients can't set server-controlled fields like id, created_at or is_active
- C. serde can't deserialize Person
- D. Person has no Deserialize derive for style reasons only


**5. Why should the liveness probe not check the database?**

- A. It's too slow
- B. A brief database outage would make Kubernetes restart every API pod (a restart storm)
- C. Liveness can't run SQL
- D. The database has its own probe


**6. CORS_ORIGINS is empty. Can the console still use the API?**

- A. No, nothing works
- B. Yes; the console calls the API from the Next.js server, where CORS doesn't apply
- C. Only GET requests work
- D. Only in dark mode


### Lab 07: Study log, part 2: list sessions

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

# Lesson 08: sqlx, transactions and error handling

*Rust API · about 120 minutes.* The connection pool, parameterized queries, mapping rows to structs, transactions, and turning every failure into the right HTTP answer.

**By the end of this lesson you can:** write inserts, updates and reads with
sqlx that can't be SQL-injected, map Postgres types to Rust correctly, and
turn database errors into helpful 422s instead of 500s.

### The pool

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

### Four ways to run a query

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

### Parameters are bound, never pasted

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

### Rows to structs

`#[derive(sqlx::FromRow)]` matches **column names** to **field names**, so
aliases matter:

```rust
SELECT id, full_name, email::text AS email, …
```

`email` is `citext`, which sqlx doesn't map by default; `::text AS email`
casts it and keeps the name. The same trick handles enums
(`l.category::text AS category`).

#### Type mapping cheat sheet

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

### Writing: RETURNING and PATCH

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

### Transactions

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

### Errors: from database to HTTP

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

#### Validate first, constrain always

Validate in Rust for a friendly message *before* the database round trip
(`if body.full_name.trim().is_empty() { return Err(Validation(…)) }`), and
keep the database constraint as the backstop that holds for every writer.
They don't duplicate each other; they serve different readers.

### Guardrails for expensive queries

The report engine runs user-designed queries, so it sets a per-transaction
limit:

```rust
sqlx::query("SET LOCAL statement_timeout = '10s'").execute(&mut **tx).await?;
```

Postgres cancels anything slower, and the 30-second request timeout in
`main.rs` is the outer backstop.

### Try it

```bash
grep -n "map_err" -A8 api/src/routes/people.rs
grep -n "is_check_violation\|is_foreign_key_violation" api/src/routes/*.rs
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' -H 'Content-Type: application/json' \
     -d '{"full_name":"Dup","email":"ben@footbridge.example"}' localhost:8080/api/people
```

The last call hits the unique constraint on email: a friendly 422, not a 500.

### Key terms

- **Connection pool** — a set of reusable database connections shared by all requests.
- **Bind parameter** — a `$n` placeholder whose value is sent separately from the SQL text; prevents injection.
- **FromRow** — derive that builds a struct from a result row by matching column names to fields.
- **RETURNING** — a clause that makes INSERT/UPDATE return the written row.
- **Transaction** — a group of statements that commit or roll back together.
- **Rollback on drop** — sqlx rolls back a transaction that goes out of scope without `commit()`.
- **Error mapping** — converting specific database errors (unique, FK, check) into specific API errors.
- **thiserror / IntoResponse** — derive for error types / axum trait that turns a value into an HTTP response.
- **statement_timeout** — a Postgres setting that cancels statements running longer than a limit.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Why is `.bind(value)` safe from SQL injection even if value contains `'; DROP TABLE …`?**

- A. sqlx escapes quotes
- B. The value is sent separately from the SQL text and is never parsed as SQL
- C. Postgres rejects semicolons
- D. UUIDs can't contain quotes


**2. A struct field is i32 but the query selects count(*). What happens?**

- A. Compile error
- B. Run-time decode error: count(*) is INT8 (i64)
- C. Silent truncation
- D. It works


**3. A handler inserts two rows, then returns early with ? because of a validation error, without calling commit. What's in the database?**

- A. Both rows
- B. The first row only
- C. Neither row: the dropped transaction rolls back
- D. It depends on the pool


**4. Why does AppError::Db return 'internal error' to the client instead of the SQL error?**

- A. To save bandwidth
- B. SQL errors can leak schema and data details; the detail goes to the server log
- C. Clients can't read JSON
- D. Postgres errors are always wrong


**5. Which query shape implements PATCH (only change supplied fields) in one static statement?**

- A. Build the SET clause with format!
- B. SET col = COALESCE($n, col)
- C. DELETE then INSERT
- D. Two queries


**6. Why select `email::text AS email` instead of just `email`?**

- A. To lowercase it
- B. email is citext, which sqlx doesn't decode into String by default; the cast fixes the type and the alias keeps the field name
- C. To hide it
- D. Postgres requires it


### Lab 08: Study log, part 3: log a session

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

# Lesson 09: Authentication, authorization and scoping

*Rust API · about 100 minutes.* The AuthUser extractor, dev headers versus the planned Keycloak tokens, roles from the token to the database role, lead-only surfaces, self-or-lead visibility, and why the practice header must be verified in production.

**By the end of this lesson you can:** explain how a request's identity is
established today and how it will be in production, gate any endpoint by
role, and reason about every way a request could reach data it shouldn't.

### Three different questions

| Question | Name | PracticeOps answer |
|---|---|---|
| Who are you? | **Authentication** | `AuthUser.email` (dev header today; a verified token later) |
| What may you do? | **Authorization** | `AuthUser.roles`: Member, Lead, ClearanceReader |
| Which data is in play? | **Scoping** | `AuthUser.practice_id`, pushed into Postgres for RLS |

Mixing these up causes most access-control bugs. Keep them separate in your
head and in the code.

### The AuthUser extractor

`api/src/auth.rs` implements axum's `FromRequestParts` for `AuthUser`, so any
handler can declare it as an argument:

```rust
#[axum::async_trait]
impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &Arc<AppState>) -> Result<Self, Self::Rejection> {
        // X-Practice: absent/empty → None; malformed → 422 (loud, not silent)
        let practice_id = match parts.headers.get("x-practice").and_then(|v| v.to_str().ok()) {
            None | Some("") => None,
            Some(raw) => Some(Uuid::parse_str(raw)
                .map_err(|_| AppError::Validation("X-Practice must be a UUID".into()))?),
        };

        if state.config.dev_auth {
            let email = parts.headers.get("x-dev-user").and_then(|v| v.to_str().ok())
                .ok_or_else(|| AppError::Unauthorized("DEV_AUTH on: send X-Dev-User header".into()))?
                .to_string();
            let mut roles = vec![Role::Member];
            if let Some(r) = parts.headers.get("x-dev-roles").and_then(|v| v.to_str().ok()) {
                if r.contains("lead") { roles.push(Role::Lead); }
                if r.contains("clearance") { roles.push(Role::ClearanceReader); }
            }
            return Ok(AuthUser { email, roles, practice_id });
        }

        Err(AppError::Unauthorized("OIDC verification not yet configured …".into()))
    }
}
```

Three design points:

1. **Auth as a type.** A handler that takes `AuthUser` can't run for an
   anonymous request. A handler that *forgets* to take it doesn't get a user
   to work with, which is visible in review. The only endpoints without it
   are the health checks.
2. **Fail closed.** With `DEV_AUTH` off and no OIDC configured, every request
   is refused. A misconfiguration denies access; it never grants it.
3. **Loud on malformed input.** A garbage `X-Practice` is a 422, not a
   quietly-ignored header that makes pages mysteriously empty.

### Authorization: roles and guards

```rust
pub enum Role { Member, Lead, ClearanceReader }

impl AuthUser {
    pub fn require(&self, role: Role) -> Result<(), AppError> { … }  // → 401
    pub fn practice(&self) -> Result<Uuid, AppError> { … }           // → 422
    pub fn can_read_clearances(&self) -> bool { … }
}
```

A handler states its rules in its first lines:

```rust
async fn scores(user: AuthUser, …) -> … {
    user.require(Role::Lead)?;           // the incentive plan is a lead surface
    …
}
```

Where the roles matter today:

| Surface | Rule |
|---|---|
| Recognition scores, absent list, compliance flags, ledger writes | Lead |
| Pipeline (capture) and its reports | Lead |
| Creating people, enrolling pathways, topic status | Lead |
| Clearances | ClearanceReader, enforced by the **database role** |
| Culture events, study sessions, ideas | any member (culture that needs permission isn't culture) |

#### One vocabulary, end to end

`ClearanceReader` shows the design best. The role name means the same thing
in Keycloak (a realm role), in Rust (`Role::ClearanceReader`), and in
Postgres (`practiceops_clearance_reader`):

```rust
let role = if user.can_read_clearances() { "practiceops_clearance_reader" } else { "practiceops_app" };
sqlx::query(&format!("SET LOCAL ROLE {role}")).execute(&mut *tx).await?;
```

So even a handler bug that queried clearances for an ordinary member would
hit `permission denied` in the database.

#### Row-aware rules: self or lead

Some rules depend on *which* row. A profile is visible to the person it
describes and to leads (`routes/profile.rs`):

```rust
let is_self = person.email.eq_ignore_ascii_case(&user.email);
let is_lead = user.require(Role::Lead).is_ok();
if !is_self && !is_lead {
    return Err(AppError::Unauthorized("…".into()));
}
```

And part of the response is role-dependent: `pursuits` is `None` for
non-leads. Shape responses by role on the server; never send data and hide
it in the browser.

### Scoping: the practice

The practice is not an identity or a role; it's *which slice of data* the
request acts on:

```
cookie practice_id (HttpOnly)  →  lib/api.ts adds X-Practice  →  AuthUser.practice_id
   →  db::scoped: set_config('app.practice_id', $1, true)  →  RLS practice_scope
```

Two handler styles:

- **Require it:** `user.practice()?` returns a 422 "select a practice". Use
  this when an empty answer would be confusing (Knowledge, Culture, the
  study log).
- **Tolerate it:** skip the call; RLS returns nothing unscoped. The ledger
  list does this.

#### The production gap you must close

In DEV mode the API trusts `X-Practice` as sent. **In production that's not
enough.** The planned OIDC path in `auth.rs` lists the steps:

1. Read `Authorization: Bearer <jwt>`.
2. Verify the signature against Keycloak's public keys (JWKS, cached).
3. Check `exp` (not expired), `iss` (our issuer) and `aud` (meant for us).
4. Map the `sub` claim to `core.people.oidc_subject`; realm roles to `Role`.
5. **Verify the caller is a member of the requested practice**
   (`core.practice_members`). Never trust the header alone.

Without step 5, any authenticated user could read another practice's data by
editing one header. RLS enforces *whatever practice the API sets*; it's the
API's job to set only practices the caller belongs to.

### Cookies, briefly

The practice cookie is set by a server action with deliberate flags
(`web/app/actions.ts`):

| Flag | Protects against |
|---|---|
| `httpOnly` | scripts in the page reading or forging it (XSS) |
| `sameSite: "lax"` | other sites sending it on cross-site POSTs (CSRF) |
| `secure` (production) | sending it over plain HTTP |
| `path: "/"` | — every route sees it |

And the principle on top: *a cookie is a convenience, never an
authorization*. The API decides what the practice allows.

### Try it

```bash
A=http://localhost:8080
curl -s $A/api/people                                                    # 401: no identity
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Practice: nope' $A/api/people     # 422: malformed practice
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Dev-User: a@b.c' $A/api/recognition/flags   # 401: lead only
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' $A/api/creds/clearances   # predict first
```

Predict the last one before running it, then read `list_clearances` in
`routes/creds.rs` to see how it answers.

### Key terms

- **Authentication** — establishing who the caller is.
- **Authorization** — deciding what the caller may do.
- **Scoping** — limiting which data a request acts on (here, one practice).
- **OIDC / JWT** — OpenID Connect, the sign-in protocol Keycloak speaks / the signed token it issues.
- **JWKS** — the identity provider's published public keys, used to verify token signatures.
- **Claims** — fields inside a JWT: `sub` (subject id), `exp` (expiry), `iss` (issuer), `aud` (audience), roles.
- **HttpOnly / SameSite** — cookie flags that block script access / cross-site sending.
- **Fail closed** — deny when configuration or information is missing.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. DEV_AUTH is false and OIDC isn't configured. What happens to a request with valid-looking X-Dev-User headers?**

- A. It's accepted
- B. 401: the extractor refuses everything until real verification exists
- C. 500
- D. It's accepted as a member only


**2. In production, why must the API check core.practice_members before using X-Practice?**

- A. For performance
- B. RLS enforces whichever practice the API sets; without the check, a user could read another practice by changing one header
- C. Keycloak requires it
- D. To set the cookie


**3. A non-lead requests another person's profile. What does the API do?**

- A. Returns it without pursuits
- B. 401: profiles are visible to the person and to leads
- C. Returns an empty object
- D. 404


**4. Why is the practice cookie HttpOnly?**

- A. So the server can't read it
- B. So JavaScript in the page can't read or forge it
- C. To make it expire
- D. Next.js requires it


**5. Which statement about user.practice()? is right?**

- A. It verifies membership
- B. It turns a missing practice into a clear 422 instead of letting RLS return an empty result
- C. It sets the RLS setting
- D. It's required on every handler


### Lab 09: Study log, part 4: a lead-only summary

**Goal:** add `GET /api/study/summary`: per person, total minutes and
sessions in the last 90 days, visible to **leads only**.

1. Add a `PersonSummary` struct with `person_id`, `person`,
   `minutes_90d` (i64), `sessions_90d` (i64) and `last_studied_on`
   (`Option<NaiveDate>`).
2. Add the handler and route `.route("/summary", get(summary))`. First
   lines: `user.require(Role::Lead)?;` then `user.practice()?;`.
3. Query: group `growth.study_sessions` by person, using
   `sum(minutes) FILTER (WHERE studied_on >= current_date - 90)` and a
   matching `count(*) FILTER (…)`, plus `max(studied_on)`. Order by
   minutes, most first.
4. Restart the API and run `node training/check.mjs 09`.

**Hints**
- `sum(int)` returns `bigint`, but `sum` of zero matching rows is `NULL`:
  wrap it in `COALESCE(…, 0)` and cast `::int8` so it decodes as `i64`.
- Import `Role` with `use crate::auth::{AuthUser, Role};`.
- The checker calls it as a member (expects 401) and as a lead (expects a
  list including the session you logged in lab 08).

# Lesson 10: The report engine

*Rust API · about 100 minutes.* How a user-designed report becomes one safe SQL statement: the catalog as the security boundary, data components at a fixed grain, a pure compile step with unit tests, typed decoding and saved reports.

**By the end of this lesson you can:** explain why the report builder can't
be used for SQL injection, add a new data component to the catalog, and test
compiler rules without a database.

The report builder was the main reason to write the API in Rust: let people
build their own reports from selected data components, *without* ever letting
their input become SQL. Strong types, exhaustive enums and pure functions
make that guarantee easy to state and easy to test.

### The pipeline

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

### The catalog is the security boundary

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

#### Why pre-joined components, not "pick tables and join"

Each source has one **grain**: one row per person, per pursuit, per cert
held, per staffing link. Related facts are already joined in at that grain.
Free-form joins are how report tools produce silent row multiplication (join
certs to assignments and every count doubles). A fixed grain makes counts and
sums trustworthy.

### compile(): a pure function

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

### run(): execute and decode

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

### Around the engine

- **Saved reports** store the spec as `jsonb`, are shared, and are
  re-validated on every run.
- **CSV export** is formula-safe: a cell starting with `=`, `+`, `-` or `@`
  gets a leading `'` so a spreadsheet won't execute it (CSV injection).
- **Authorization** is checked separately from compilation
  (`engine::authorize(src, &user)`), so tests can compile without a user.

### Try it

```bash
cargo test --manifest-path api/Cargo.toml reports
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' localhost:8080/api/reports/catalog \
  | python3 -c 'import sys,json; print([s["key"] for s in json.load(sys.stdin)["sources"]])'
curl -s -H 'X-Dev-User: a@b.c' -H 'X-Dev-Roles: lead' -H 'Content-Type: application/json' \
  -d '{"source":"people","group_by":["seniority"]}' localhost:8080/api/reports/run
```

Then try a field that doesn't exist, and an aggregate that doesn't fit
(`{"agg":"sum","field":"person"}`), and read the 422s.

### Key terms

- **Data component (source)** — a catalog entry with a fixed FROM clause and grain, such as one row per pursuit.
- **Grain** — what one row represents; fixing it prevents double counting.
- **Catalog** — the compile-time list of sources and fields; the only SQL the engine can emit.
- **Pure function** — output depends only on input, with no I/O; trivially testable.
- **Bind** — a typed value sent as a query parameter.
- **Truncation detection** — fetching `limit + 1` rows to know whether more exist.
- **CSV injection** — spreadsheet formulas smuggled into exported cells; neutralized by prefixing `'`.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. A saved report filters on `person contains "'; DROP TABLE x; --"`. Why is that harmless?**

- A. The engine strips semicolons
- B. The value is sent as a bind parameter; only catalog constants become SQL text
- C. Postgres blocks DROP
- D. Reports are read-only


**2. Why does ORDER BY use positions like `ORDER BY 2 DESC` instead of column names?**

- A. It's faster
- B. So nothing user-typed reaches the SQL, even as an identifier
- C. Postgres requires it with GROUP BY
- D. Names are ambiguous in JSON


**3. Why are sources pre-joined at a fixed grain instead of letting users join tables?**

- A. Joins are slow
- B. Free-form joins silently multiply rows and corrupt counts and sums
- C. sqlx can't join
- D. To save memory


**4. How does the engine know a result was truncated?**

- A. A second COUNT(*) query
- B. It fetches limit + 1 rows; if it got more than limit, it drops the extra and sets truncated
- C. Postgres returns a flag
- D. It doesn't


**5. Why is compile() kept free of database access?**

- A. Rust forbids async in compile
- B. So every rule (validation, binding, injection resistance) can be unit-tested quickly without a database
- C. To make it faster at run time
- D. Because sqlx can't be used in modules


### Lab 10: Study log, part 5: a report source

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

# Lesson 11: TypeScript and Next.js server components

*Web · about 150 minutes.* The TypeScript you need for the console, then the Next.js 16 App Router - file-based routes, layouts, async server components, dynamic params, cookies, environment variables and the lib/api.ts data layer.

**By the end of this lesson you can:** add a page to the console that loads
data from the API on the server, type that data to match the Rust structs,
and explain what runs where.

> Next.js 16 differs from older versions in ways that matter: `params` and
> `cookies()` are async, and fetches aren't cached unless you ask. The docs
> for the exact installed version are in `web/node_modules/next/dist/docs/`.
> Read those, not a blog post about Next 13.

### TypeScript essentials

TypeScript is JavaScript plus types checked at build time. The types vanish
at run time; they're there to catch mistakes before they ship.

#### Object shapes mirror the API

```ts
export interface Person {
  id: string;            // Uuid serializes as a string
  full_name: string;
  email: string;
  hired_on: string | null;   // Option<NaiveDate> → ISO date string or null
  is_active: boolean;
}
```

Same snake_case field names as the Rust struct and the database column: one
vocabulary end to end. `string | null` is a **union**: either type. The
compiler then insists you handle `null` before calling string methods.

#### Literal unions model closed vocabularies

```ts
export interface AttentionItem {
  kind: "cert_expired" | "cert_expiring" | "spof" | "idea_unanswered" | "coverage_gap" | "one_on_one_overdue";
  severity: "red" | "amber";
  title: string;
  detail: string;
}
```

A typo like `"amberr"` is now a compile error. This mirrors the Rust enum
and the database CHECK.

#### Discriminated unions: Result, TypeScript style

```ts
export type ActionResult = { ok: true } | { ok: false; error: string };

const r = await action(values);
if (r.ok) router.refresh();
else setError(r.error);      // only reachable when ok is false
```

Checking the `ok` field **narrows** the type, so `r.error` only exists on the
failure branch. It's Rust's `Result<T, E>` in TypeScript clothing, and the
same benefit: callers can't forget the failure case.

#### Generics

```ts
async function get<T>(path: string): Promise<T> { … return res.json(); }
export const fetchPeople = () => get<Person[]>("/api/people");
```

One fetch helper, typed per call. (`res.json()` isn't actually checked at
run time, so the interfaces must be kept honest with the Rust structs. When
you change a Rust struct, change its interface.)

#### Operators you'll see everywhere

| Syntax | Meaning | Watch out |
|---|---|---|
| `a ?? b` | `a`, unless it's `null`/`undefined` | Use for numbers: `0 ?? 5` is `0` |
| `a \|\| b` | `a`, unless it's falsy | `0 \|\| 5` is `5`, which is wrong for a score of 0 |
| `a?.b` | `a.b`, or `undefined` if `a` is null | |
| `x as T` | trust me, it's a `T` | Bypasses checking; use sparingly |
| `Record<string, string>` | an object with string keys and values | Form values |
| `import type { … }` | import only types (erased at build) | |

The README's gotcha: competency level 0 and score 0 are real values, so use
`??`, never `||`, for numbers.

#### Dates are strings

The API sends `"2026-12-06"`. `new Date("2026-12-06")` parses that as **UTC
midnight**, which displays as the previous day in US time zones.
`shortDate()` in `lib/ui.tsx` formats the string without building a `Date`.

### The App Router: files are routes

```
web/app/
├── layout.tsx            the shell around every page (nav, switcher, theme)
├── page.tsx              /          (Today)
├── globals.css
├── people/
│   ├── page.tsx          /people
│   ├── actions.ts        server actions for People (lesson 12)
│   └── [id]/page.tsx     /people/<id>   — a dynamic segment
└── pipeline/[id]/page.tsx
```

Special file names: `page.tsx` (a route's content), `layout.tsx` (wraps
child routes and persists across navigation), `loading.tsx`, `error.tsx`
(an error boundary for that route), `not-found.tsx`, and `route.ts` (an HTTP
handler instead of a page).

### Server components: the default

Every component is a **server component** unless its file starts with
`"use client"`. Server components:

- run only on the server, per request (with `force-dynamic`);
- can be `async` and `await` data directly: no `useEffect`, no loading
  spinners for the first render;
- can read cookies, environment variables and secrets;
- ship **no JavaScript** to the browser, only HTML;
- can't use state, effects or browser APIs (`useState`, `onClick`, `window`).

```tsx
export const dynamic = "force-dynamic";      // always render fresh: an ops console

export default async function CulturePage() {
  let data;
  try {
    data = await Promise.all([fetchEvents(), fetchCadence(), fetchPeople()]);
  } catch (e) {
    return <LoadError message={e instanceof Error ? e.message : String(e)} />;
  }
  const [events, cadence, people] = data;
  return <> … </>;
}
```

Notice the try/catch only wraps the *data loading*, and the JSX is built
outside it. React renders JSX lazily, so a try around JSX doesn't catch
render errors, which is what the `react-hooks/error-boundaries` lint rule
complains about in the older pages. `error.tsx` boundaries are the proper
tool for render errors.

#### Dynamic routes: `params` is a Promise

```tsx
export default async function PursuitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  …
}
```

In Next 15+, `params` and `searchParams` are Promises. Await them.
Validate the value before using it in an API path (`isUuid(id)`).

#### Layouts and cookies

`app/layout.tsx` is an async server component too. It loads the practice
list once per request, reads the cookies, and passes plain props to the
client switcher:

```tsx
const jar = await cookies();                       // async in Next 15+
const current = jar.get(PRACTICE_COOKIE)?.value ?? null;
<PracticeSwitcher practices={practices} current={current} />
```

Props passed from server to client components must be **serializable**:
strings, numbers, arrays, plain objects. Not functions, except server actions.

### The data layer: `web/lib/api.ts`

All reads go through one module:

```ts
const BASE = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: await devHeaders(), cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(`${path}: ${body.error ?? res.status}`);
  }
  return res.json();
}
```

- **`cache: "no-store"`**: live data, every time.
- **Errors carry the API's message**, so `LoadError` can show "select a
  practice" and turn it into "Pick a practice in the switcher".
- **`API_URL`, not `NEXT_PUBLIC_API_URL`.** Next replaces every
  `process.env.NEXT_PUBLIC_*` with its value **at build time**, even in
  server code. An image built on a laptop would carry `localhost:8080`
  forever. A plain name is read when the server runs, so one image works
  everywhere. Rule: `NEXT_PUBLIC_` only for values that are safe to publish
  and fixed at build time.

### Navigation

`next/link`'s `<Link>` does client-side transitions and prefetching; a plain
`<a>` reloads the whole app. The nav is data in `app/Nav.tsx`: adding a page
to the menu is one line.

### Try it

```bash
cd web
npx tsc --noEmit                      # type-check everything
grep -n "export const fetch" lib/api.ts | head -20
sed -n 1,40p app/culture/page.tsx
```

Change an interface field name in `lib/api.ts` (say `full_name` →
`fullName`), run `npx tsc --noEmit`, read the errors, and undo it.

### Key terms

- **Union type** — a value that may be one of several types, such as `string | null` or `"red" | "amber"`.
- **Discriminated union** — a union whose members share a literal field (`ok`) that narrows which member you have.
- **Narrowing** — TypeScript refining a type after a check such as `if (r.ok)`.
- **Generic** — a type parameter, as in `get<T>()`, that makes one function work for many types.
- **App Router** — Next.js routing where folders and special files (`page.tsx`, `layout.tsx`) define routes.
- **Server component** — renders on the server only, can be async, ships no JavaScript.
- **Dynamic segment** — a `[param]` folder; its value arrives in the awaited `params` prop.
- **force-dynamic** — render the route on every request instead of caching it.
- **NEXT_PUBLIC_ variable** — inlined into the build output; never use for secrets or per-environment values.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. A competency level of 0 displays as 'unknown' using `level || 'unknown'`. What's the fix?**

- A. level && 'unknown'
- B. level ?? 'unknown'
- C. String(level)
- D. level === 0


**2. Why does lib/api.ts read API_URL instead of NEXT_PUBLIC_API_URL?**

- A. Shorter name
- B. NEXT_PUBLIC_ values are inlined at build time, so an image would carry the build machine's URL forever
- C. NEXT_PUBLIC_ is deprecated
- D. API_URL is encrypted


**3. In Next 16, how do you read the id in app/pipeline/[id]/page.tsx?**

- A. props.params.id
- B. const { id } = await params
- C. useParams()
- D. router.query.id


**4. Which of these can a server component NOT do?**

- A. await fetch
- B. read cookies()
- C. useState and onClick
- D. read process.env secrets


**5. Why does a page catch errors only around the data loading, not around the JSX?**

- A. Style preference
- B. React renders JSX lazily, so a try around JSX doesn't catch render errors; error.tsx boundaries handle those
- C. JSX can't throw
- D. TypeScript forbids it


**6. `if (r.ok) { … } else { r.error }` compiles but `r.error` before the check doesn't. Why?**

- A. A bug in TypeScript
- B. ActionResult is a discriminated union; checking ok narrows it, and only the failure member has error
- C. error is private
- D. r is any


### Lab 11: Study log, part 6: the page

**Goal:** a `/study` page that lists the selected practice's study sessions.

1. In `web/lib/api.ts`, add an interface `StudySession` matching your Rust
   struct field for field, and
   `export const fetchStudySessions = () => get<StudySession[]>("/api/study/sessions");`
2. Create `web/app/study/page.tsx`: an async server component with
   `export const dynamic = "force-dynamic"`, a `<PageHead title="Study log" …/>`,
   data loading in try/catch with `LoadError`, an `Empty` state, and a table
   (`FilterTable`) of date, person, cert, minutes and notes. Use `shortDate`.
3. Add `{ label: "Study", href: "/study" }` to the nav in `app/Nav.tsx`.
4. Check: `node training/check.mjs 11`. It type-checks the web project and
   loads `/study` from the running console.

**Hints**
- Copy the structure of `app/culture/page.tsx`; it's the same pattern.
- With "Firm-wide" selected the API returns 422 and `LoadError` already
  turns that into "Pick a practice". Pick ServiceNow to see your session.
- `cert` is `string | null`: render `s.cert ?? "—"`.

# Lesson 12: Server actions and client islands

*Web · about 120 minutes.* How the console writes - fixed-path server actions, form value converters, bound ids - and how small "use client" islands add interactivity with state, transitions, effects and refresh.

**By the end of this lesson you can:** add a write form to any page safely,
explain exactly what code runs in the browser, and choose between state,
effects, transitions and refresh for an interaction.

### The server/client split

```
Server components (default)          Client islands ("use client")
─────────────────────────────        ─────────────────────────────
render HTML per request              ship JavaScript to the browser
await data, read cookies, secrets    useState, useEffect, onClick
no state, no event handlers          no secrets, no direct API calls
```

The console is mostly server components. Interactivity lives in a few small
islands: `Nav` (current path), `PracticeSwitcher`, `ThemeToggle`,
`QuickForm`, `ActionButton`, `FilterTable`, `ReportBuilder`. Each one is the
*smallest* piece that needs the browser, so most of every page ships zero
JavaScript.

### Server actions

A file starting with `"use server"` exports **server actions**: functions
that run on the server but can be called from the browser as if they were
local. Next.js replaces each one in the client bundle with a stub that POSTs
the arguments to a generated endpoint.

```ts
// web/app/culture/actions.ts
"use server";
import { postJson, str, opt, isUuid, type FormValues } from "@/lib/write";

export async function addEvent(v: FormValues) {
  return postJson("/api/culture/events", {
    kind: str(v.kind),
    title: str(v.title),
    held_on: str(v.held_on),
    host_id: opt(v.host_id),
    notes: str(v.notes),
  });
}
```

#### The security rule: every export is a public endpoint

Anyone can call an exported server action with **any arguments**. So:

1. **Fixed paths.** Each action names its own API path. `lib/write.ts`
   (where the generic `postJson(path, body)` lives) is deliberately *not*
   `"use server"`. If it were, its `postJson` would be an open proxy: any
   visitor could make the server send arbitrary writes with its credentials.
2. **Validate arguments.** Actions that take an id check its shape before
   building a path:

   ```ts
   export async function recordAttendance(id: string, v: FormValues) {
     if (!isUuid(id)) return { ok: false as const, error: "Not an event id." };
     …
     return postJson(`/api/culture/events/${id}/attendance`, { person_ids });
   }
   ```

   Without the check, `id = "../../people"` could steer the request to a
   different endpoint.
3. **The API still authorizes.** Actions carry the server's identity headers
   (`devHeaders()`), and the API applies roles, practice and RLS as for any
   request.

#### Binding an id on the server

```tsx
<QuickForm action={recordAttendance.bind(null, e.id)} … />
<ActionButton label="Mark followed up" action={markFollowedUp.bind(null, r.id)} />
```

`.bind(null, id)` creates a new action with the first argument fixed. It's
done in the server component, so the browser receives an action that can
only ever act on *that* row.

#### Form values to API types

HTML forms produce strings. Rust expects real types, and `Option` fields
must be `null`, not `""`. The converters in `lib/write.ts` keep that rule in
one place:

| Helper | `""` becomes | Use for |
|---|---|---|
| `str(v)` | `""` | `#[serde(default)] String` |
| `opt(v)` | `null` | `Option<String>`, `Option<Uuid>`, dates |
| `optNum(v)` | `null` | `Option<i32>`/numbers (NaN → null too) |
| `bool(v)` | `false` | checkboxes (`"true"`/`"false"`) |
| `list(v)` | `[]` | `"a, b"` → `["a","b"]` for `text[]` |

Sending `""` for an `Option<NaiveDate>` is a 422 from serde. That's the most
common form bug, and these helpers prevent it.

#### Results, not exceptions

```ts
export type ActionResult = { ok: true } | { ok: false; error: string };
```

`postJson` never throws: it returns the API's own `{"error": …}` message, or
"Can't reach the API at … Is it running?". The form shows it next to the
fields.

### QuickForm: one form, many pages

`app/QuickForm.tsx` renders any field list (text, email, url, date, number,
select, textarea, checkbox). Its lifecycle:

```tsx
const [values, setValues] = useState(initial);
const [error, setError] = useState<string | null>(null);
const [saving, setSaving] = useState(false);

async function submit(e: React.FormEvent) {
  e.preventDefault();
  setError(null);
  setSaving(true);
  try {
    const result = await action(values);   // the server action
    if (!result.ok) { setError(result.error); return; }
    setValues(initial());
    setOpen(false);
    setSaved(true);                         // shows a quiet "Saved."
    router.refresh();                       // re-render the server components
  } finally {
    setSaving(false);                       // runs on success, failure or throw
  }
}
```

Behaviors worth copying: collapsed until wanted; the submit button says what
will happen ("Log session", never "Submit"); disabled while saving (no double
submits); the API's error shown inline; `router.refresh()` on success.

#### What `router.refresh()` does

It asks the server to re-render the current route's server components and
merges the new HTML into the page, **keeping client state** (an open form,
filter chips, scroll position). The table gets the new row; nothing else
resets. That's why filters in `FilterTable` survive a save.

### The hooks you'll meet

| Hook | Use it for | In the console |
|---|---|---|
| `useState` | values that change and re-render | form values, open/closed, errors |
| `useTransition` | marking an update as non-urgent; get a `pending` flag | the practice switcher's refresh |
| `useEffect` | syncing with something outside React after render | clearing a stale practice cookie; menu listeners |
| `useLayoutEffect` | DOM work that must happen before paint | `FilterTable` hiding rows (no flicker) |
| `useRef` | a mutable value or DOM node that doesn't trigger re-renders | the table and menu elements |
| `useRouter`, `usePathname` | navigation, current path | `refresh()`, nav highlight |

Two rules: call hooks at the **top level** of a component (never in
conditions or loops), and list everything an effect reads in its
**dependency array**.

#### Three islands, three lessons

**PracticeSwitcher**: a select that calls a server action, then refreshes,
inside a transition so the control stays responsive:

```tsx
start(async () => {
  await selectPractice(id);   // sets the HttpOnly cookie on the server
  router.refresh();           // every server component re-renders for the new practice
});
```

It also heals itself: if the saved practice id isn't in the list (after a
reseed), an effect clears the cookie once. Without it, every page read empty
while the dropdown claimed "Firm-wide".

**ThemeToggle**: deliberately *no React state*. The server can't know the
OS's dark-mode setting, so rendering a label from state would flash or
mismatch during **hydration** (React attaching to server HTML). Both labels
are rendered and CSS shows the right one; the click handler reads the live
document.

**FilterTable**: a drop-in replacement for `<table>` that receives the
server-rendered rows as `children` and filters them by toggling the `hidden`
attribute on the DOM rows. Working on the DOM rather than on data means no
page had to change how it renders. A `MutationObserver` re-applies the
filters when `router.refresh()` swaps in new rows.

#### Passing server things into client components

Props crossing the boundary must be serializable (strings, numbers, plain
objects, arrays) or **server actions**. Server-rendered JSX can be passed as
`children`, which is how `<FilterTable>` wraps server-rendered rows without
those rows becoming client code.

### Try it

```bash
grep -rn '"use server"' web/app | head
grep -rn '"use client"' web/app | head
grep -n "bind(null" -r web/app | head -5
```

In the browser, open DevTools → Network, submit any form, and find the POST
to the page URL with a `Next-Action` header: that's the server action stub.

### Key terms

- **Server action** — an async function in a `"use server"` file, callable from the browser, running on the server.
- **Open proxy** — an endpoint that forwards arbitrary requests with its own credentials; what a generic exported `post(path)` would be.
- **`.bind(null, id)`** — fixes an action's first argument on the server so the browser can only act on that row.
- **Client island** — a small `"use client"` component; only islands ship JavaScript.
- **Hydration** — React attaching event handlers to server-rendered HTML in the browser.
- **router.refresh()** — re-render the route's server components while keeping client state.
- **Transition** — a non-urgent state update (`useTransition`) that keeps the UI responsive and exposes `pending`.
- **MutationObserver** — a browser API that reports DOM changes.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. Why is lib/write.ts NOT a 'use server' file?**

- A. It has no async functions
- B. Its generic postJson(path, body) would become a public endpoint that writes anything with the server's credentials
- C. use server files can't import
- D. It runs in the browser


**2. A form's optional date field is left blank and the action sends studied_on: "". What happens?**

- A. Today is used
- B. serde rejects "" for Option<NaiveDate>: a 422
- C. It's stored as empty
- D. The database default applies


**3. What does `markFollowedUp.bind(null, r.id)` achieve when done in a server component?**

- A. Speeds it up
- B. The browser gets an action that can only act on that one review
- C. It runs immediately
- D. It hides the id


**4. After a successful save, QuickForm calls router.refresh(). What happens to active filter chips in a FilterTable on the page?**

- A. They reset
- B. They stay: refresh re-renders server components but keeps client state
- C. The page reloads
- D. They're saved to a cookie


**5. Why does ThemeToggle avoid React state for its label?**

- A. State is slow
- B. The server can't know the OS theme, so a state-driven label would flash or mismatch during hydration
- C. Cookies can't be read
- D. useState is forbidden in islands


**6. Which hook marks the practice switch as non-urgent and provides a pending flag to disable the select?**

- A. useEffect
- B. useTransition
- C. useRef
- D. useLayoutEffect


### Lab 12: Study log, part 7: the form

**Goal:** let anyone log a study session from `/study`.

1. Create `web/app/study/actions.ts` with `"use server"` and one export,
   `logStudy(v: FormValues)`, that posts to the **fixed** path
   `/api/study/sessions` with `person_id` (`str`), `cert_id` (`opt`),
   `studied_on` (`opt`), `minutes` (`optNum`) and `notes` (`str`).
2. On the page, add a `QuickForm` (`trigger="Log study"`, a submit label that
   says what happens) with fields: person (select from `fetchPeople()`),
   cert (select from `fetchCatalog()`, optional), date, minutes
   (`type: "number"`, `min: 1`, `max: 600`) and notes (textarea).
3. Run `node training/check.mjs 12` (static checks plus a type-check), then
   **test it by hand**: log a session for ServiceNow, see it appear, and try
   0 minutes to see the API's error shown in the form.

**Hints**
- `app/culture/actions.ts` and the event form in `app/culture/page.tsx` are
  the pattern to copy.
- If the form says "Request failed (422)" with no detail, a field has the
  wrong type: check the converters.

# Lesson 13: Design system and UX rules

*Web · about 60 minutes.* Ten CSS custom properties that make the whole visual system, light and dark from one set of tokens, and the writing and accessibility rules every page follows.

**By the end of this lesson you can:** style a new page so it fits the
console in both themes without new colors, and review a screen against the
console's UX rules.

### Tokens: the whole system is ten variables

`web/app/globals.css` starts with the design tokens:

```css
:root {
  color-scheme: light dark;
  --paper:   light-dark(#F6F7F5, #12171C);   /* the room the console lives in */
  --surface: light-dark(#FFFFFF, #1A2129);   /* raised surfaces: tables, panels */
  --ink:     light-dark(#1C2733, #E3E8ED);   /* body text */
  --muted:   light-dark(#5B6B7A, #97A5B2);   /* secondary text */
  --line:    light-dark(#D8DDE0, #2D3741);   /* hairlines */
  --act:     light-dark(#24527A, #82B2DE);   /* interactive: links, focus, nav */
  --act-ink: light-dark(#FFFFFF, #0F1B27);   /* text on an --act background */
  --amber:   light-dark(#B97C10, #E2A845);   /* status: expiring / waiting */
  --red:     light-dark(#A8402F, #E8826F);   /* status: expired / SPOF / gap */
  --green:   light-dark(#2E6B4F, #66BF92);   /* status: clear */
}
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"]  { color-scheme: dark; }
```

Use the tokens, never raw colors. A new component written with
`var(--surface)` and `var(--line)` is correct in both themes for free.

#### How light and dark work

- **`light-dark(a, b)`** picks `a` or `b` from the element's `color-scheme`.
- `color-scheme: light dark` follows the operating system's setting.
- The header toggle **pins** a theme: it writes a `theme` cookie and sets
  `data-theme` on `<html>`. `layout.tsx` reads the cookie on the server and
  writes `data-theme` into the first HTML, so a pinned theme never flashes.
- `color-scheme` also themes native controls (date pickers, selects,
  scrollbars), which hand-written CSS can't reach.
- Dark values aren't inverted light values: status colors are lifted so they
  keep contrast on a dark surface.

#### Signal colors carry status, never decoration

Amber, red and green mean something operational every time. When a lead sees
red, it's an expired cert, a single point of failure or a coverage gap, never
a decorative accent. Interactive things use `--act` only.

### The UX rules the console follows

1. **Color is never the only signal.** `<Tag tone="red">expired</Tag>`: the
   word carries the meaning, color reinforces it. Required for color-blind
   users, grayscale printouts and screenshots.
2. **The page renders; the API decides.** The Today queue arrives ranked from
   the API. The page doesn't re-sort or re-judge.
3. **Empty states invite action.** "Nothing scheduled. A 20-minute talk on
   the last gotcha someone hit is a fine start." Not "No data".
4. **Errors give directions.** `LoadError` names the fix: start the API with
   this command, or pick a practice in the switcher. No apologies, no vague
   "something went wrong".
5. **Buttons say what happens.** "Log session", "Save attendance",
   "Record outcome". Never "Submit" or "OK".
6. **Forms stay out of the way.** Collapsed until wanted, so the page's
   focus stays on the data.
7. **Destructive actions ask twice.** `ActionButton`'s `confirm` prop.
8. **Honest navigation.** The nav only links to what works.

### Accessibility details in the code

| Technique | Where | Why |
|---|---|---|
| `aria-current="page"` | `Nav.tsx` | screen readers announce the current section |
| `aria-label` on icon-only buttons | filter chip × | a button needs a name |
| `role="menu"` / `menuitem`, arrow keys, Escape | `FilterTable` context menu | keyboard and screen-reader use |
| `:focus-visible` outlines in `--act` | forms, menu | keyboard users see where they are |
| `font-variant-numeric: tabular-nums` | counts, numbers | digits line up in columns |
| `.scroll-x` wrapper | wide tables | one wide table doesn't make the whole page scroll |
| real `<label>` for every input | `QuickForm` | clicking the label focuses the field |

### Layout conventions

- `PageHead`: an `<h1>` and one sentence saying what the screen is for.
- `<h2>` per section; `.note` for a rule or definition under a table.
- Tables: `th.num`/`td.num` right-align numbers; `table.compact` for small
  reference tables.
- One `@media (max-width: 720px)` block tightens the header for narrow
  screens.

### Try it

1. Open the console, toggle the theme, and inspect `<html>`: watch
   `data-theme` change.
2. In DevTools, change `--act` on `:root` and watch every link and button
   follow.
3. In DevTools' Rendering panel, emulate `prefers-color-scheme: dark` with no
   cookie set (clear the `theme` cookie) and see the OS setting take over.

### Key terms

- **Design token** — a named value (`--act`, `--line`) used instead of raw colors or sizes.
- **CSS custom property** — a CSS variable, `--name: value`, read with `var(--name)`.
- **light-dark()** — a CSS function returning its first or second argument based on `color-scheme`.
- **color-scheme** — tells the browser which themes an element supports; also themes native controls.
- **Signal color** — a color reserved for status meaning.
- **Empty state / error state** — what a screen shows with no data / when loading failed; both should tell the user what to do.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. You add a new panel with background #fff. What breaks?**

- A. Nothing
- B. It stays white in dark mode; use var(--surface) instead
- C. The cookie
- D. Hydration


**2. Why does layout.tsx write data-theme on the server instead of letting ThemeToggle set it after load?**

- A. Servers are faster
- B. So a pinned theme is correct in the first paint, with no flash
- C. Cookies can't be read in the browser
- D. It's required by Next


**3. A designer wants green buttons for 'Save'. What does the console's rule say?**

- A. Fine
- B. No: green means 'status: clear'; interactive elements use --act
- C. Only in dark mode
- D. Use amber instead


**4. Why does every Tag contain a word even though it's also colored?**

- A. SEO
- B. Color must never be the only carrier of meaning (accessibility, print, screenshots)
- C. To fill space
- D. Tags require text


### Lab 13: Theme audit

**Goal:** find facts in the source, the way you would when reviewing a
design change. Run `node training/check.mjs 13` once to create
`training/work/lab-13.txt`, then fill in:

| Key | What to find |
|---|---|
| `interactive_token` | the custom property used for links, focus and nav (with `--`) |
| `status_red_token` | the custom property for expired / SPOF / gap |
| `theme_cookie` | the theme cookie's name |
| `theme_attribute` | the attribute on `<html>` that pins the theme |
| `css_function` | the CSS function that picks a light or dark value (name only) |
| `token_count` | how many custom properties are declared in the `:root` block that starts `globals.css` |

Then run `node training/check.mjs 13`.

**Hint:** `grep -n "^  --" web/app/globals.css | head -20`, `web/lib/theme.ts`,
and `web/app/layout.tsx`.

# Lesson 14: Testing, operations and deployment

*Operations · about 120 minutes.* What is tested where (unit tests, the smoke test, type-checks, builds), how to read the logs, how images are built, and how the K3s cluster keeps the API and Postgres running through failures.

**By the end of this lesson you can:** decide which kind of test a change
needs, extend the smoke test, diagnose a failure from the logs, and explain
what happens to PracticeOps when a node, a pod or the database primary dies.

### What gets tested, where

| Check | Command | Catches | Speed |
|---|---|---|---|
| Rust unit tests | `cargo test --manifest-path api/Cargo.toml` | logic in pure functions: report compiler, catalog hygiene, config parsing, CSV safety | seconds |
| Rust compiler | `cargo build` / `cargo check` | type errors, unhandled cases, borrow mistakes | seconds |
| TypeScript | `cd web && npx tsc --noEmit` | interface mismatches, null handling | seconds |
| Lint | `cd web && npx eslint app` | React rule violations (known debt: JSX in try/catch) | seconds |
| Production build | `cd web && npm run build` | everything the dev server forgives | a minute |
| **Smoke test** | `scripts/smoke-test.sh` | the system as a whole: every endpoint, every practice, auth rules, every write, against a real database with the real roles | ~20 s |
| By hand | the console | UX, layout, the things scripts don't see | minutes |

The shape follows one principle: **test logic where it's pure, test wiring
where it's real.** The report compiler is pure, so it has dense unit tests.
RLS, grants, triggers and HTTP status codes are wiring, so the smoke test
exercises them through the real API, as the real database roles.

#### Unit tests in Rust

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_url_explains_itself() {
        let err = check_database_url("").unwrap_err().to_string();
        assert!(err.contains("DATABASE_URL is empty"));
    }
}
```

(That's the real test from `api/src/config.rs`.)

`#[cfg(test)]` compiles the module only for `cargo test`; `use super::*`
brings in the parent module's private items. `cargo test engine` runs tests
whose names contain "engine".

### The smoke test

`scripts/smoke-test.sh` is a bash script built around one function:

```bash
check() {  # check <label> <expected-status> <curl args...>
  local label=$1 want=$2; shift 2
  out=$(curl -s -w '\n%{http_code}' "$@")
  …
  if [[ "$code" == "$want" ]]; then printf '  ok   %3s  %-48s %s\n' …
  else printf '  FAIL %3s  %-48s %s\n' …; FAIL=1; fi
}
```

It runs in four sections:

1. **Every GET, firm-wide.** Endpoints that require a practice are listed in
   `PRACTICE_ONLY` and must answer **422** without one.
2. **Every GET, once per practice.** Must answer 200.
3. **Authorization.** Members get 401 on lead surfaces; clearances need the
   clearance role; a profile is visible to self and leads; unknown report
   fields are 422.
4. **Writes.** One of each, plus the error cases (bad enum values, skipped
   review gates, 150% allocation), and a check that merging a knowledge
   entry wrote exactly one ledger row.

It exits non-zero on any failure, so CI can gate on it. Writes create real
rows; run `db/seed/seed.sh` afterwards for a clean demo.

**Test the negative cases.** Half the value is in the 401s and 422s: a
change that accidentally opened a lead surface to members fails loudly here.

### Logs

```bash
RUST_LOG=practiceops_api=debug,tower_http=info cargo run --manifest-path api/Cargo.toml
```

- **`tracing`** writes structured events; `TraceLayer` logs each request's
  method, path, status and latency.
- **`RUST_LOG`** filters by module and level (`error`, `warn`, `info`,
  `debug`, `trace`).
- Every 500 has a matching `database error` line in the log with the real
  cause, because `AppError::Db` logs the detail and returns a generic message.

**Diagnosis routine:** reproduce with curl (status and body), read the API
log line for that request, then reproduce the SQL in psql *as the API role*
(`SET LOCAL ROLE practiceops_app` plus `set_config`), because "works as the
owner" proves nothing.

### Building images

`api/Dockerfile` is a **multi-stage** build:

```dockerfile
FROM rust:1-bookworm AS builder
COPY api/Cargo.toml api/Cargo.lock* ./api/
COPY api/build.rs ./api/
COPY db ./db
RUN mkdir -p api/src && echo "fn main() {}" > api/src/main.rs \
 && cargo build --release --manifest-path api/Cargo.toml || true   # cache deps
COPY api/src ./api/src
RUN touch api/src/main.rs && cargo build --release --manifest-path api/Cargo.toml

FROM debian:bookworm-slim
RUN … useradd --system --uid 10001 app
USER app
COPY --from=builder /build/api/target/release/practiceops-api /usr/local/bin/
ENTRYPOINT ["practiceops-api"]
```

- Stage 1 has the full toolchain (~1.5 GB); stage 2 is a slim runtime with
  just the binary. Smaller image, smaller attack surface.
- Copying manifests and building a dummy `main.rs` first caches dependency
  compilation as its own layer, so code edits rebuild in seconds.
- `db/` is copied because `migrate!` embeds the migrations at compile time.
- The container runs as a non-root user.
- `docker buildx --platform linux/arm64,linux/amd64` builds for the Pis and
  the x86 node. The M3 laptop is arm64, the same as the Pis.

### The cluster, in one table

`deploy/README.md` has the full plan. The failure-handling summary:

| Failure | What happens | Provided by |
|---|---|---|
| An API pod crashes | restarted; the other replica keeps serving | Deployment, liveness probe |
| A Pi running an API replica dies | traffic shifts; a replacement schedules elsewhere | Service, readiness, pod anti-affinity |
| Postgres replica's node dies | nothing visible; replica rebuilt | CloudNativePG |
| Postgres primary's node dies | replica promoted in seconds; `-rw` service repointed | CloudNativePG |
| Any one of three Pis dies | cluster keeps scheduling | K3s embedded etcd (3 servers) |
| A bad DELETE or dropped table | point-in-time restore, 14 days | WAL archive + nightly backup |
| The whole site is lost | rebuild from the offsite copy | Backblaze B2 / R2 |

Manifest details that encode those guarantees (`deploy/k8s/practiceops-api.yaml`):

- `replicas: 2` with `rollingUpdate: { maxUnavailable: 0, maxSurge: 1 }`:
  a new pod is ready before an old one stops, so deploys drop no requests.
- **Required pod anti-affinity** on `kubernetes.io/hostname`: never two API
  replicas on one node.
- `DEV_AUTH: "false"`: fail closed off the laptop.
- `DATABASE_URL` points at `practiceops-db-rw`, the service that always
  follows the current primary, so a failover needs no config change.
- `SKIP_MIGRATIONS: "true"`, with the migrate Job running first as the owner.
- Resource requests and limits: Rust services are small (64–256 MiB).

Two habits from the deploy guide, worth adopting anywhere: *a failover you
haven't watched and a backup you haven't restored are both hypotheses*.
Delete the primary pod on purpose, and restore last night's backup into a
scratch cluster, before trusting either.

### Try it

```bash
cargo test --manifest-path api/Cargo.toml 2>&1 | tail -3
API=http://localhost:8080 scripts/smoke-test.sh | tail -5
grep -n "Probe\|replicas\|maxUnavailable\|podAntiAffinity" deploy/k8s/practiceops-api.yaml
```

### Key terms

- **Unit test** — tests one function in isolation; fast; best for pure logic.
- **Smoke test** — a broad, shallow end-to-end check that every part of the running system answers correctly.
- **Negative test** — checks that something is refused (401, 422), not just that the happy path works.
- **tracing / RUST_LOG** — structured logging / its level filter.
- **Multi-stage build** — a Dockerfile that builds in one image and copies the result into a smaller one.
- **Rolling update** — replacing pods gradually; `maxUnavailable: 0` keeps full capacity during a deploy.
- **Pod anti-affinity** — a scheduling rule that keeps replicas on different nodes.
- **CloudNativePG** — a Kubernetes operator running Postgres with a replica, automatic failover and backups.
- **PITR** — point-in-time recovery: restore the database to any moment covered by the WAL archive.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. You changed a CHECK constraint and an RLS policy. Which test is most likely to catch a mistake?**

- A. cargo test
- B. npx tsc
- C. The smoke test against a real database with the real roles
- D. next build


**2. Why does the smoke test expect 422 for some GETs when no practice is sent?**

- A. They're broken
- B. Those handlers require a practice by design; 200 would mean the guard was removed
- C. 422 is the default
- D. The API is slow


**3. A user reports a 500. Where's the real cause?**

- A. In the response body
- B. In the API log, as a 'database error' line from AppError::Db
- C. In the browser console
- D. Nowhere


**4. Why does the Dockerfile build a dummy main.rs before copying the real source?**

- A. To test the compiler
- B. To cache the dependency build as its own layer, so code changes don't recompile every crate
- C. Cargo requires it
- D. To shrink the image


**5. The Postgres primary's node dies. What must change in the API's configuration?**

- A. DATABASE_URL
- B. Nothing: it uses practiceops-db-rw, which CloudNativePG repoints to the promoted replica
- C. The image tag
- D. DEV_AUTH


**6. What does `maxUnavailable: 0, maxSurge: 1` guarantee during a deploy?**

- A. Faster deploys
- B. A new pod is up and ready before an old one is removed, so capacity never drops
- C. Only one deploy at a time
- D. Zero downtime for the database


### Lab 14: Smoke-test the study log

**Goal:** the study log is covered by the smoke test, and the whole suite
passes.

1. In `scripts/smoke-test.sh`:
   - add `/api/study/sessions` and `/api/study/summary` to `GETS`;
   - add both to `PRACTICE_ONLY` (they answer 422 firm-wide);
   - in the authorization section, check that a plain member gets **401** from
     `/api/study/summary` (send an `X-Practice` header so the 401 comes from
     the role check, not the missing practice);
   - in the writes section, POST a valid session (200) and one with
     `"minutes": 0` (422), both with `-H "X-Practice: $PID"`.
2. Run it: `API=http://localhost:8080 scripts/smoke-test.sh`
3. Check: `node training/check.mjs 14` (it runs the smoke test too).

**Hints**
- The firm-wide loop decides 200 vs 422 by searching `PRACTICE_ONLY`, which
  needs a space on both sides of each path.
- `$PERSON` and `$PID` are already defined in the writes section.
- Reseed afterwards (`db/seed/seed.sh`) if you want the demo data clean. That
  also empties your study sessions, which is fine.

# Lesson 15: Capstone: shipping a feature end to end

*Capstone · about 120 minutes.* The repeatable checklist for adding any feature to PracticeOps, a review of the study log you built, the final lab, and where to go next.

**By the end of this lesson you can:** take a feature from idea to
production-ready change across every layer, in the right order, and review
someone else's change against the same checklist.

### The change checklist

You've now done every step once. Here they are in order, with the question
each step answers:

| # | Layer | Step | Question it answers |
|---|---|---|---|
| 1 | Design | Decide the grain and the owner | One row per what? Firm-level or practice-run? Who may read and write? |
| 2 | Database | Migration: table, constraints, indexes | What must always be true? |
| 3 | Database | RLS (enable + force + policy) and grants | Who can see and change which rows? |
| 4 | Database | Seed rows (optional) | Can the demo show it? |
| 5 | API | Row and input structs | What goes in and comes out? |
| 6 | API | Handlers: auth → validate → scoped query → map errors | What can go wrong, and what does the caller see? |
| 7 | API | `pub mod` + `.nest()` | Is it reachable? |
| 8 | Reports | Catalog source (optional) | Can people analyze it? |
| 9 | Web | Interface + fetcher in `lib/api.ts` | Do the types match Rust exactly? |
| 10 | Web | Page (server component), nav link | Can people see it? Empty and error states? |
| 11 | Web | Fixed-path server action + `QuickForm` | Can people change it, safely? |
| 12 | Tests | Unit tests for pure logic; smoke-test lines incl. negative cases | Will we know if it breaks? |
| 13 | Docs | README module list, LEARNING NOTEs where something surprised you | Will the next person understand why? |
| 14 | Verify | `cargo test`, `tsc`, `next build`, smoke test, click through | Does it actually work? |

The order isn't arbitrary: each layer trusts the one below it, so you build
bottom-up and test top-down.

### Review: what the study log taught

| Lab | Concept you used |
|---|---|
| 05 | A practice-scoped, append-only table; RLS with `USING` and `WITH CHECK`; the owner/API split for migrations |
| 06 | Enums, `match`, `Result`, `?`, iterators, ownership: the vocabulary of every handler |
| 07 | Router, extractors, `user.practice()?`, `db::scoped`, `FromRow` |
| 08 | Validation before the database, constraint as backstop, mapped FK/CHECK errors, `RETURNING` |
| 09 | Role gates, `FILTER` aggregates, `COALESCE` on empty sums |
| 10 | The catalog as the security boundary; a pure, tested compiler |
| 11 | Async server components, typed fetchers, `LoadError`/`Empty` |
| 12 | Fixed-path server actions, value converters, `router.refresh()` |
| 13 | Tokens, not colors; words, not just color |
| 14 | Negative tests; the smoke test as the system-level contract |

### A subtlety to notice: scope follows the request

Study sessions are practice-run. A profile, though, is firm-level: one
person, possibly in two practices. So when the profile sums study minutes,
**which sessions does it see?** Only the selected practice's, because RLS
applies to every query in a scoped transaction, including the profile's.
With "Firm-wide" selected, the sum is 0.

Is that right? It's *consistent* (the switcher scopes everything), and it
keeps practice-run data isolated, which is the security promise. But a
practitioner might expect their total across practices. The alternatives are
a `SECURITY DEFINER` function that returns only the person's own total (the
`meets_clearance` pattern from lesson 03), or a firm-level table. Recognizing
that this is a *design decision with a security dimension*, and not just a
query to write, is the expert skill.

### Lab 15: Study time on profiles

**Goal:** show each person's study time on their profile.

1. In `api/src/routes/profile.rs`:
   - add `study_minutes_90d: i64` to `Profile` (with a doc comment noting
     it follows the selected practice);
   - compute it with a `query_scalar` like `kudos_given`:
     `SELECT COALESCE(sum(minutes), 0)::int8 FROM growth.study_sessions WHERE person_id = $1 AND studied_on >= current_date - 90`;
   - include it in the returned `Profile`.
2. In `web/lib/api.ts`, add `study_minutes_90d: number` to the `Profile`
   interface.
3. In `web/app/people/ProfileView.tsx`, add a fact to the `<dl className="facts">`
   block: `Study (90 days)` showing the minutes (or hours and minutes).
4. Restart the API, then `node training/check.mjs 15`. The checker reads a
   profile with and without a practice, and type-checks the web project.

**Stretch goals** (not checked; each is a real feature):
- A Today attention item: someone on a pathway with no study logged in 30 days.
- Link study to pathways: show minutes per pathway step's cert on the
  Growth page.
- A saved report "Study minutes by cert, this quarter".
- Make the profile total cross-practice with a `SECURITY DEFINER` function,
  and write the migration note explaining why it's safe.

### Where to go next

| Topic | Read |
|---|---|
| Rust | *The Rust Programming Language* (doc.rust-lang.org/book), chapters 4, 6, 9, 10, 13, 16 |
| Async Rust | the tokio tutorial (tokio.rs/tokio/tutorial) |
| Axum | docs.rs/axum: extractors and middleware sections |
| sqlx | docs.rs/sqlx; then try the `query!` macros on one handler |
| PostgreSQL | postgresql.org/docs/16: "Row Security Policies", "Window Functions", "Queries → WITH" |
| TypeScript | the TypeScript Handbook (typescriptlang.org/docs/handbook): narrowing, unions, generics |
| React | react.dev: "Thinking in React", "You Might Not Need an Effect" |
| Next.js | `web/node_modules/next/dist/docs/` (the docs for the exact installed version) |
| Kubernetes | kubernetes.io/docs: Deployments, probes, PodDisruptionBudgets; cloudnative-pg.io docs |

And the README's "Still to build" list is a ready-made syllabus of real
work: the Gitea webhook (HTTP signatures, idempotency), Keycloak OIDC (JWT
verification, JWKS caching), the sqlx 0.8 upgrade (dependency migration with
tests as the safety net), and won pursuit → project (transactions across
modules).

### Key terms

- **Grain** — what one row of a table or report represents.
- **Bottom-up build, top-down test** — implement from the database upward; verify from the user's view downward.
- **Change checklist** — the ordered set of steps every feature passes through.

### Self-check

*Answers are in the Answer key at the end of the guide.*

**1. You're adding 'mentor notes' visible only to the mentor and the mentee's lead. Which step decides that rule first?**

- A. The page
- B. The server action
- C. Design: who may read and write, then grants, RLS or SECURITY DEFINER in the migration
- D. The smoke test


**2. Why does the profile's study total read 0 when Firm-wide is selected?**

- A. A bug in the sum
- B. RLS on growth.study_sessions applies to every query in an unscoped transaction, so no rows are visible
- C. Profiles ignore the practice
- D. The cache


**3. Which layer order is right for building a feature?**

- A. Page → API → migration
- B. Migration → API → page, then tests
- C. Tests only
- D. Any order


**4. A new endpoint passes every happy-path test. What's most likely missing?**

- A. More happy paths
- B. Negative tests: 401 for the wrong role, 422 without a practice or with bad input
- C. A bigger timeout
- D. CSS

# Answer key

## Lesson 00: Orientation and setup

1. **C.** PostgreSQL row-level security  
   RLS policies in the database filter rows by the practice set on the transaction. The API and console add their own checks, but even a buggy query cannot read past the policy.
2. **B.** The .env file was not sourced in this tab  
   `set -a; source .env; set +a` exports variables into the current shell only. Each new tab needs it again.
3. **B.** It is one deployable API and one database, divided into modules with clear seams  
   One binary and one database, with each module owning a schema and a routes file. The seams allow extraction later without paying distributed-system costs now.
4. **B.** 8080 is the API; the console is on 3000  
   The API speaks JSON on 8080. The human-facing console runs on 3000 and calls the API from the server.

## Lesson 01: Architecture: how a request travels

1. **B.** So credentials stay on the Next.js server and never reach the browser  
   Server components and server actions call the API with identity headers (later, tokens) that live only on the server. That's the backend-for-frontend pattern.
2. **D.** 200 with an empty list  
   The ledger handler doesn't demand a practice, so the query runs. RLS compares practice_id with NULL, which is never true, so zero rows come back. Knowledge handlers instead call user.practice()? first and return a 422 that explains the problem.
3. **B.** user.practice()?  
   practice() turns a missing X-Practice header into AppError::Validation, which error.rs maps to 422 with the message 'select a practice'.
4. **B.** core.in_practice_view(id) in the query's WHERE clause  
   People are firm-level rows (one person can be in several practices). The switcher narrows the list with a view-filter function, not with RLS; Firm-wide shows everyone.
5. **D.** CORS  
   Each .layer() wraps everything added before it, so the last layer added is the outermost and sees the request first.
6. **B.** {"error": "internal error"} with status 500  
   AppError::Db logs the detail server-side and returns a generic message, because SQL errors can leak schema details. Expected database errors (unique, check, FK) are mapped to 422s with friendly messages first.

## Lesson 02: PostgreSQL data modeling

1. **B.** So uniqueness and lookups ignore case  
   citext compares case-insensitively, so Max@x.com and max@x.com collide on the UNIQUE constraint and match in lookups.
2. **B.** CHECK for vocabularies expected to evolve, ENUM for fixed ones  
   A CHECK can be replaced in one migration statement. Enum values are easy to add but hard to remove or rename, so they suit fixed vocabularies.
3. **B.** LEFT JOIN … count(a.id)  
   LEFT JOIN keeps unstaffed projects with NULLs on the assignment side; count(a.id) skips the NULL and returns 0. count(*) would count that NULL row as 1.
4. **B.** So ledger entries, assignments and other history still join to the person  
   Recognition, assignments and check-ins reference people. Deleting would either be refused by foreign keys or erase history; a flag keeps both.
5. **B.** They don't create an index on the referencing column; add one if you filter by it  
   Postgres indexes the referenced primary key, not the referencing column. That's why migrations add indexes such as idx_practice_members_person.
6. **C.** No rows  
   Comparing with NULL yields NULL (unknown), never true, so no row qualifies. Use IS NULL to find NULLs. The RLS policies rely on this to fail closed.

## Lesson 03: Views, functions, triggers and advanced SQL

1. **B.** The view ran with its owner's rights, and RLS gave the owner no rows  
   Views use the owner's privileges by default. The owner had no practice_scope policy on the FORCE'd tables. security_invoker = true makes the view run as the caller, whose policy applies.
2. **B.** After a LEFT JOIN to PTO days, a NULL means no PTO matched, so the person is present  
   The LEFT JOIN keeps every assignment-day. Where no PTO row matched, the PTO columns are NULL, so counting those rows counts people who are in.
3. **B.** generate_series  
   generate_series(current_date, current_date + 13, interval '1 day') yields 14 timestamps; cast to ::date.
4. **B.** rank gives 1,1,3; dense_rank gives 1,1,2  
   Both give ties the same rank. rank() then skips (next is 3); dense_rank() continues with the next integer (2).
5. **B.** So callers get a yes/no answer without being able to read the clearances table  
   The function runs with its owner's rights and returns only a boolean. Staffing logic can use the decision while clearance details stay behind the clearance-reader role.
6. **B.** The trigger raises 'an entry in proposed cannot move to merged'  
   Triggers run for every writer. The gates only allow proposed → technical_ok or rejected, so the update fails with a check_violation.
7. **B.** STABLE  
   STABLE means the result won't change within a single statement. IMMUTABLE would be wrong because the setting changes between requests.

## Lesson 04: Security inside the database: roles, grants and RLS

1. **B.** SET LOCAL ends with the transaction, so a pooled connection can't carry one request's role or practice into the next  
   Connections are reused. Anything set with plain SET would persist on that connection and leak into a later request. SET LOCAL is automatically undone at COMMIT or ROLLBACK.
2. **B.** practiceops_app is granted SELECT and INSERT only, no UPDATE or DELETE  
   Without the grant the database refuses the statement (42501). Corrections become new rows, so history can't be rewritten.
3. **B.** The WITH CHECK clause  
   WITH CHECK validates rows being written. The new row's practice_id doesn't equal the session's practice, so the insert fails with 'new row violates row-level security policy'.
4. **B.** On a reused connection an unset setting reads as '', and ''::uuid would throw; NULLIF turns it into NULL so the check simply fails  
   Without NULLIF an unscoped request on a previously-used connection becomes a 500 error instead of an empty result. With it, the comparison is against NULL and no row passes: fail closed.
5. **A.** Superusers bypass row-level security entirely  
   Superusers ignore RLS even when FORCE'd, so views and SECURITY DEFINER functions 'worked'. Testing as the real roles exposed the problems.
6. **B.** Raises permission denied, because practiceops_app has no grant on creds.clearances  
   Grants are checked before policies. With no grant at all, the statement fails. Only practiceops_clearance_reader has access, and only requests whose roles include clearance run as it.

## Lesson 05: Migrations, seed data and change discipline

1. **B.** Leave it, or fix it in a new migration; never edit an applied file  
   Even a comment changes the checksum, and the API refuses to start. Applied migrations are permanent history.
2. **B.** Nothing; the binary still embeds only 0001–0012  
   migrate! embeds the directory at compile time. A rebuild (cargo run/build, triggered by build.rs) is needed to include the new file.
3. **B.** Migrations need the owner's privileges, and the serving login is deliberately least-privilege  
   practiceops_api owns nothing and can't create schemas or tables. Migrations run once as the owner (a Job on the cluster); servers set SKIP_MIGRATIONS=true.
4. **B.** The table owner bypasses the policies  
   Without FORCE, the owner is exempt from its own table's policies. FORCE keeps even the owner inside the rules, which is how the bugs in 0009 were found.
5. **B.** Migrations run in every environment; demo data must never reach a real one  
   Anything in db/migrations ships to production. The seed script is separate and refuses non-localhost databases.
6. **B.** The database has a migration your current code doesn't include  
   The database recorded migration 13 from your branch. Either switch back to the branch, or remove that migration's objects and its _sqlx_migrations row (node training/check.mjs reset-db does that for the study log).

## Lesson 06: Rust fundamentals for this codebase

1. **B.** commit takes the transaction by value (consumes it), so you no longer own it  
   commit(self) takes ownership. The compiler rejects any later use of tx, so 'query after commit' bugs can't happen.
2. **B.** Converts it to AppError::Db via From and returns it immediately  
   #[from] on the Db variant generates From<sqlx::Error> for AppError. ? calls .into() and returns early.
3. **B.** &str  
   &str accepts both borrowed Strings and literals without forcing the caller to give up or copy anything.
4. **B.** It stops compiling until you handle Conflict  
   match must be exhaustive. The compiler lists the missing variant, so a new error kind can't silently get the wrong status.
5. **B.** The returned transaction can't outlive the pool it borrows from  
   Lifetimes connect outputs to inputs. The transaction holds a connection from that pool, so it must not outlive it.
6. **B.** So many concurrent handlers can share one instance cheaply and safely  
   Cloning an Arc copies a pointer and increments a count. All handlers share the same pool and config without copying them.
7. **B.** .ok_or(AppError::NotFound)?  
   ok_or converts the Option to a Result, and ? returns the 404 error. unwrap/expect/panic would crash the request instead of answering it.

## Lesson 07: Async Rust and Axum

1. **B.** The tokio worker thread is blocked, stalling other requests scheduled on it  
   Blocking calls hold the OS thread. Use tokio::time::sleep (async) or spawn_blocking for blocking work.
2. **B.** It consumes the request body, and only the last extractor may  
   Extractors that only read headers or the URL (FromRequestParts) can run in any order; the one that reads the body (FromRequest) must be last.
3. **B.** Axum rejects it with 400 before the handler runs  
   The Path extractor fails to parse and responds itself. Your code only ever sees valid UUIDs.
4. **B.** So clients can't set server-controlled fields like id, created_at or is_active  
   The input type defines exactly what a client may send. Everything else is set by the server or the database.
5. **B.** A brief database outage would make Kubernetes restart every API pod (a restart storm)  
   Liveness failure means 'restart me'. Database trouble should only mark pods not ready, so traffic pauses without killing healthy processes.
6. **B.** Yes; the console calls the API from the Next.js server, where CORS doesn't apply  
   CORS is a browser rule for cross-origin requests. Server-to-server calls aren't subject to it.

## Lesson 08: sqlx, transactions and error handling

1. **B.** The value is sent separately from the SQL text and is never parsed as SQL  
   With bound parameters the statement is parsed first, then values are supplied as data. There's nothing to escape because the value never becomes part of the SQL.
2. **B.** Run-time decode error: count(*) is INT8 (i64)  
   Runtime queries are checked when rows are decoded. count(*) returns bigint, so use i64 or cast in SQL.
3. **C.** Neither row: the dropped transaction rolls back  
   The transaction is dropped uncommitted, and sqlx rolls it back. Atomicity means partial work never persists.
4. **B.** SQL errors can leak schema and data details; the detail goes to the server log  
   It's a security habit: generic messages outward, specifics in logs. Expected errors are mapped to meaningful 422s before reaching this branch.
5. **B.** SET col = COALESCE($n, col)  
   Binding None makes COALESCE keep the existing value. One statement, no dynamic SQL, no injection surface.
6. **B.** email is citext, which sqlx doesn't decode into String by default; the cast fixes the type and the alias keeps the field name  
   FromRow matches by column name, and decoding needs a supported type. Casting to text and aliasing back satisfies both.

## Lesson 09: Authentication, authorization and scoping

1. **B.** 401: the extractor refuses everything until real verification exists  
   The production branch returns Unauthorized until token verification is implemented. Misconfiguration fails closed.
2. **B.** RLS enforces whichever practice the API sets; without the check, a user could read another practice by changing one header  
   RLS is only as good as the practice the API puts on the transaction. The API must ensure the caller belongs to it.
3. **B.** 401: profiles are visible to the person and to leads  
   profile.rs computes is_self and is_lead; if neither, it returns Unauthorized. Leads also get the pursuits section; others get None.
4. **B.** So JavaScript in the page can't read or forge it  
   HttpOnly hides the cookie from document.cookie, so an injected script can't steal or change it. Only the server action sets it.
5. **B.** It turns a missing practice into a clear 422 instead of letting RLS return an empty result  
   It's a usability guard: it explains the missing header. db::scoped sets the setting, and membership verification is the production step still to build.

## Lesson 10: The report engine

1. **B.** The value is sent as a bind parameter; only catalog constants become SQL text  
   Filter values become Bind::Text and $n placeholders. The SQL text comes only from catalog constants and engine keywords chosen by match.
2. **B.** So nothing user-typed reaches the SQL, even as an identifier  
   Sort keys are matched against output columns, and only the resulting position number is written into the SQL.
3. **B.** Free-form joins silently multiply rows and corrupt counts and sums  
   Joining two one-to-many relations multiplies rows. One grain per component keeps every aggregate correct.
4. **B.** It fetches limit + 1 rows; if it got more than limit, it drops the extra and sets truncated  
   One extra row answers 'are there more?' in the same query.
5. **B.** So every rule (validation, binding, injection resistance) can be unit-tested quickly without a database  
   Pure core, thin shell: decisions in pure functions you can test exhaustively; I/O in a small run() step.

## Lesson 11: TypeScript and Next.js server components

1. **B.** level ?? 'unknown'  
   || treats 0 as missing. ?? only falls back on null or undefined, so a real 0 is shown.
2. **B.** NEXT_PUBLIC_ values are inlined at build time, so an image would carry the build machine's URL forever  
   Plain variables are read when the server runs, so the same image works on the laptop and the cluster.
3. **B.** const { id } = await params  
   params is a Promise in Next 15+. Server components await it; client components use React's use().
4. **C.** useState and onClick  
   Server components render once on the server and ship no JavaScript, so they have no state or event handlers. Interactivity goes in a 'use client' island.
5. **B.** React renders JSX lazily, so a try around JSX doesn't catch render errors; error.tsx boundaries handle those  
   That's the react-hooks/error-boundaries lint rule. Data errors are caught where they happen; render errors need an error boundary.
6. **B.** ActionResult is a discriminated union; checking ok narrows it, and only the failure member has error  
   Narrowing on the discriminant field proves which member you have, the same way matching on a Rust Result does.

## Lesson 12: Server actions and client islands

1. **B.** Its generic postJson(path, body) would become a public endpoint that writes anything with the server's credentials  
   Every export of a 'use server' file is callable from the browser with any arguments. Only small actions with fixed paths are exported.
2. **B.** serde rejects "" for Option<NaiveDate>: a 422  
   Option accepts null or a valid date, not an empty string. opt() turns blanks into null.
3. **B.** The browser gets an action that can only act on that one review  
   The bound id is fixed on the server. The client can trigger the action but can't choose another row.
4. **B.** They stay: refresh re-renders server components but keeps client state  
   refresh merges new server output while client components stay mounted; FilterTable's MutationObserver re-applies its filters to the new rows.
5. **B.** The server can't know the OS theme, so a state-driven label would flash or mismatch during hydration  
   Both labels are rendered and CSS picks the right one, so the first paint is already correct.
6. **B.** useTransition  
   start(async () => …) runs the action and refresh as a transition; pending is true until it settles.

## Lesson 13: Design system and UX rules

1. **B.** It stays white in dark mode; use var(--surface) instead  
   Raw colors don't follow the theme. Tokens defined with light-dark() switch automatically.
2. **B.** So a pinned theme is correct in the first paint, with no flash  
   The server reads the theme cookie and renders <html data-theme> directly, so the page never paints in the wrong theme first.
3. **B.** No: green means 'status: clear'; interactive elements use --act  
   Signal colors carry status meaning only, so red, amber and green on screen are always operational facts.
4. **B.** Color must never be the only carrier of meaning (accessibility, print, screenshots)  
   Color-blind users, grayscale printouts and screen readers all rely on the word.

## Lesson 14: Testing, operations and deployment

1. **C.** The smoke test against a real database with the real roles  
   Constraints, grants and policies only exist in a live database. The smoke test exercises them through the API as practiceops_api.
2. **B.** Those handlers require a practice by design; 200 would mean the guard was removed  
   PRACTICE_ONLY endpoints call user.practice()?. Expecting 422 is a negative test of that guard.
3. **B.** In the API log, as a 'database error' line from AppError::Db  
   Clients get a generic message; the detail is logged server-side with tracing.
4. **B.** To cache the dependency build as its own layer, so code changes don't recompile every crate  
   Docker caches layers. Dependencies change rarely, so compiling them in a separate layer makes rebuilds after code edits fast.
5. **B.** Nothing: it uses practiceops-db-rw, which CloudNativePG repoints to the promoted replica  
   The -rw service always targets the current primary. The API reconnects through the pool.
6. **B.** A new pod is up and ready before an old one is removed, so capacity never drops  
   Combined with readiness probes, traffic only moves to pods that can serve, and the old ones leave one at a time.

## Lesson 15: Capstone: shipping a feature end to end

1. **C.** Design: who may read and write, then grants, RLS or SECURITY DEFINER in the migration  
   Access rules start in design and are enforced lowest first, in the database. The API and page build on that guarantee.
2. **B.** RLS on growth.study_sessions applies to every query in an unscoped transaction, so no rows are visible  
   The profile's transaction has no practice set, and the practice_scope policy fails closed.
3. **B.** Migration → API → page, then tests  
   Each layer depends on the one below it. Building bottom-up means each step can be verified on a working foundation.
4. **B.** Negative tests: 401 for the wrong role, 422 without a practice or with bad input  
   Security and validation regressions show up as a request that should be refused but isn't. The smoke test checks those explicitly.


# Glossary

124 terms, alphabetical. The number is the lesson that teaches it.

- **12-factor config** (01): configuration read from environment variables, never baked into the code or image.
- **Append-only table** (04): a table whose app role has no UPDATE or DELETE grant, so history can only grow.
- **App Router** (11): Next.js routing where folders and special files (`page.tsx`, `layout.tsx`) define routes.
- **Arc** (06): an atomically reference-counted pointer for sharing read-only data across threads.
- **async / await** (07): syntax for writing futures as straight-line code; `.await` yields the thread while waiting.
- **Authentication** (09): establishing who the caller is.
- **Authorization** (09): deciding what the caller may do.
- **Backend for frontend (BFF)** (01): a server layer that sits between the browser and the API; here Next.js holds the credentials and calls the API on the browser's behalf.
- **Bind** (10): a typed value sent as a query parameter.
- **`.bind(null, id)`** (12): fixes an action's first argument on the server so the browser can only act on that row.
- **Bind parameter** (08): a `$n` placeholder whose value is sent separately from the SQL text; prevents injection.
- **Borrow** (06): a reference (`&T` shared, `&mut T` exclusive) that uses a value without owning it.
- **Bottom-up build, top-down test** (15): implement from the database upward; verify from the user's view downward.
- **build.rs** (05): a Rust build script; here it makes cargo rebuild when `db/migrations` changes.
- **Catalog** (10): the compile-time list of sources and fields; the only SQL the engine can emit.
- **Change checklist** (15): the ordered set of steps every feature passes through.
- **CHECK constraint** (02): a boolean rule every row must satisfy, such as `allocation_pct BETWEEN 1 AND 100`.
- **Checksum** (05): a fingerprint of a migration's contents; a mismatch means an applied file was edited.
- **citext** (02): case-insensitive text, used for emails.
- **Claims** (09): fields inside a JWT: `sub` (subject id), `exp` (expiry), `iss` (issuer), `aud` (audience), roles.
- **Client island** (00): a small `"use client"` component that ships JavaScript for interactivity inside an otherwise server-rendered page.
- **Client island** (12): a small `"use client"` component; only islands ship JavaScript.
- **CloudNativePG** (14): a Kubernetes operator running Postgres with a replica, automatic failover and backups.
- **color-scheme** (13): tells the browser which themes an element supports; also themes native controls.
- **Composite index** (02): an index on several columns; it serves queries that filter on its leading columns.
- **Connection pool** (08): a set of reusable database connections shared by all requests.
- **Crate / feature** (06): a Rust package / an optional part of a crate switched on in Cargo.toml.
- **CSS custom property** (13): a CSS variable, `--name: value`, read with `var(--name)`.
- **CSV injection** (10): spreadsheet formulas smuggled into exported cells; neutralized by prefixing `'`.
- **CTE (WITH)** (03): a named intermediate result inside one query.
- **Data component (source)** (10): a catalog entry with a fixed FROM clause and grain, such as one row per pursuit.
- **Defense in depth** (04): several independent layers of protection, so one bug doesn't expose data.
- **Design token** (13): a named value (`--act`, `--line`) used instead of raw colors or sizes.
- **DEV_AUTH** (00): the development identity mode: the API trusts `X-Dev-User` and `X-Dev-Roles` headers instead of verifying a token. Never enabled where real data lives.
- **Discriminated union** (11): a union whose members share a literal field (`ok`) that narrows which member you have.
- **Dynamic segment** (11): a `[param]` folder; its value arrives in the awaited `params` prop.
- **Embedded migrations** (05): `sqlx::migrate!` compiles the SQL files into the binary at build time.
- **Empty state / error state** (13): what a screen shows with no data / when loading failed; both should tell the user what to do.
- **ENUM type** (02): a database type with a fixed list of values; strict and fast, but awkward to change.
- **Error mapping** (08): converting specific database errors (unique, FK, check) into specific API errors.
- **Extractor** (01): an axum handler argument built from the request before the handler runs, such as `AuthUser`, `Path`, `Json` or `State`.
- **Fail closed** (01): when information is missing, deny or return nothing rather than allow everything.
- **Fail closed** (09): deny when configuration or information is missing.
- **Fix forward** (05): correct a mistake with a new migration instead of editing an old one.
- **force-dynamic** (11): render the route on every request instead of caching it.
- **FORCE ROW LEVEL SECURITY** (04): apply policies to the table owner too.
- **Foreign key** (02): a column that must match a primary key in another table; protects relationships from dangling references.
- **FromRow** (08): derive that builds a struct from a result row by matching column names to fields.
- **Future** (07): a value representing work that completes later; lazy until awaited.
- **generate_series** (03): a function that produces a series of numbers or timestamps as rows.
- **Generic** (11): a type parameter, as in `get<T>()`, that makes one function work for many types.
- **Graceful shutdown** (07): stop accepting new requests and finish in-flight ones before exiting.
- **Grain** (10): what one row represents; fixing it prevents double counting.
- **Grain** (15): what one row of a table or report represents.
- **GRANT / REVOKE** (04): give or remove privileges (SELECT, INSERT, UPDATE, DELETE, USAGE, EXECUTE) on objects.
- **Handler** (07): an async function whose arguments are extractors and whose return value implements `IntoResponse`.
- **HttpOnly / SameSite** (09): cookie flags that block script access / cross-site sending.
- **Hydration** (12): React attaching event handlers to server-rendered HTML in the browser.
- **JWKS** (09): the identity provider's published public keys, used to verify token signatures.
- **LATERAL** (03): lets a FROM-clause subquery reference columns of earlier FROM items; a per-row subquery.
- **Layer** (07): tower middleware wrapping routes (tracing, timeouts, limits, CORS); last added runs first.
- **LEFT JOIN** (02): keeps every row of the left table, with NULLs where nothing matches.
- **Lifetime** (06): a compile-time name (`'a`) for how long a borrow is valid.
- **light-dark()** (13): a CSS function returning its first or second argument based on `color-scheme`.
- **Liveness vs readiness** (07): "restart me if this fails" vs "don't send me traffic if this fails".
- **Materialized view** (03): a view whose result is stored and refreshed on demand; a scale path for slow views.
- **Migration** (05): a numbered SQL file that changes the schema; applied once, in order, and recorded.
- **Modular monolith** (00): one deployable application divided into modules with clear boundaries (here: one schema and one routes file per module).
- **Move** (06): transferring ownership; the old binding can no longer be used.
- **Multi-stage build** (14): a Dockerfile that builds in one image and copies the result into a smaller one.
- **MutationObserver** (12): a browser API that reports DOM changes.
- **Narrowing** (11): TypeScript refining a type after a check such as `if (r.ok)`.
- **Negative test** (14): checks that something is refused (401, 422), not just that the happy path works.
- **NEXT_PUBLIC_ variable** (11): inlined into the build output; never use for secrets or per-environment values.
- **OIDC / JWT** (09): OpenID Connect, the sign-in protocol Keycloak speaks / the signed token it issues.
- **Open proxy** (12): an endpoint that forwards arbitrary requests with its own credentials; what a generic exported `post(path)` would be.
- **`?` operator** (06): return early with the error (converted via `From`) or continue with the success value.
- **Option / Result** (06): enums for "maybe a value" and "a value or an error"; Rust's replacements for null and exceptions.
- **Ownership** (06): each value has one owner; when the owner goes out of scope the value is dropped.
- **PITR** (14): point-in-time recovery: restore the database to any moment covered by the WAL archive.
- **Pod anti-affinity** (14): a scheduling rule that keeps replicas on different nodes.
- **PreSync hook** (05): an Argo CD step that runs (the migrate Job) before the new version deploys.
- **Primary key** (02): the column(s) that uniquely identify a row; unique and not null.
- **Pure function** (10): output depends only on input, with no I/O; trivially testable.
- **RETURNING** (08): a clause that makes INSERT/UPDATE return the written row.
- **Role** (04): PostgreSQL's single concept for users and groups; a role with `LOGIN` can connect.
- **Rollback on drop** (08): sqlx rolls back a transaction that goes out of scope without `commit()`.
- **Rolling update** (14): replacing pods gradually; `maxUnavailable: 0` keeps full capacity during a deploy.
- **Router** (07): maps paths and HTTP methods to handlers; `.nest` mounts sub-routers.
- **router.refresh()** (12): re-render the route's server components while keeping client state.
- **Row-level security (RLS)** (01): PostgreSQL policies that filter which rows a role may read (`USING`) or write (`WITH CHECK`).
- **Schema (PostgreSQL)** (00): a namespace inside one database, such as `core` or `capacity`; tables are named `schema.table`.
- **Scoping** (09): limiting which data a request acts on (here, one practice).
- **SECURITY DEFINER** (03): a function that runs with its owner's privileges instead of the caller's.
- **security_invoker** (03): a view option that evaluates permissions and RLS as the caller, not the view's owner.
- **Seed data** (05): demo rows for development only, loaded by a guarded script, never by a migration.
- **serde** (07): the serialization framework; `Serialize`/`Deserialize` derive JSON mapping.
- **Server action** (12): an async function in a `"use server"` file, callable from the browser, running on the server.
- **Server component** (00): a React component that runs only on the server and sends HTML; the default in the Next.js App Router.
- **Server component** (11): renders on the server only, can be async, ships no JavaScript.
- **SET LOCAL ROLE** (04): switch the current role until the transaction ends; `current_user` changes, `session_user` doesn't.
- **Signal color** (13): a color reserved for status meaning.
- **Smoke test** (14): a broad, shallow end-to-end check that every part of the running system answers correctly.
- **Soft delete** (02): marking a row inactive (`is_active = false`) instead of deleting it, so history still joins.
- **SQLSTATE 42501** (04): `insufficient_privilege`: no grant, or a row rejected by an RLS policy.
- **STABLE / IMMUTABLE / VOLATILE** (03): function volatility: how much the planner may assume the result stays the same.
- **Stateless service** (01): a process that keeps no data between requests, so any replica can serve any request.
- **statement_timeout** (08): a Postgres setting that cancels statements running longer than a limit.
- **`String` / `&str`** (06): owned text vs a borrowed view of text.
- **thiserror / IntoResponse** (08): derive for error types / axum trait that turns a value into an HTTP response.
- **Three-valued logic** (02): SQL comparisons can be true, false or NULL (unknown); NULL never equals anything.
- **tokio** (07): the async runtime that schedules futures onto threads, plus timers, I/O and signals.
- **tracing / RUST_LOG** (14): structured logging / its level filter.
- **Trait** (06): a named set of behavior a type implements; `#[derive]` generates common ones.
- **Transaction** (08): a group of statements that commit or roll back together.
- **Transition** (12): a non-urgent state update (`useTransition`) that keeps the UI responsive and exposes `pending`.
- **Trigger** (03): a function the database runs automatically before or after rows change; `NEW` and `OLD` hold the row versions.
- **Truncation detection** (10): fetching `limit + 1` rows to know whether more exist.
- **Union type** (11): a value that may be one of several types, such as `string | null` or `"red" | "amber"`.
- **Unit test** (14): tests one function in isolation; fast; best for pure logic.
- **USING clause** (04): the RLS condition rows must meet to be read, updated or deleted.
- **View** (03): a saved query that runs each time it's selected; stores no data.
- **Window function** (03): computes over related rows (a window) without collapsing them, e.g. `row_number() OVER (PARTITION BY …)`.
- **WITH CHECK clause** (04): the RLS condition new or changed rows must meet to be written.

# Quick reference

## Everyday commands

| Task | Command |
|---|---|
| Load `.env` into the shell | `set -a; source .env; set +a` |
| Apply migrations (as the owner) | `DATABASE_URL="$OWNER_DATABASE_URL" cargo run --manifest-path api/Cargo.toml -- --migrate-only` |
| Load demo data (wipes first) | `db/seed/seed.sh` |
| Run the API | `cargo run --manifest-path api/Cargo.toml` |
| API with debug logs | `RUST_LOG=practiceops_api=debug,tower_http=info cargo run --manifest-path api/Cargo.toml` |
| Run the console | `cd web && npm run dev` |
| Rust unit tests | `cargo test --manifest-path api/Cargo.toml` |
| Type-check the console | `cd web && npx tsc --noEmit` |
| Production build | `cd web && npm run build` |
| Smoke test | `API=http://localhost:8080 scripts/smoke-test.sh` |
| psql as the owner / as the API | `psql "$OWNER_DATABASE_URL"` / `psql "$DATABASE_URL"` |
| Check a lab | `node training/check.mjs 05` |

## Calling the API with curl (DEV_AUTH)

```bash
H=(-H 'X-Dev-User: me@example.com' -H 'X-Dev-Roles: lead,clearance')
curl -s "${H[@]}" localhost:8080/api/practices
curl -s "${H[@]}" -H "X-Practice: $PID" localhost:8080/api/culture/events
curl -s "${H[@]}" -H "X-Practice: $PID" -H 'Content-Type: application/json' \
     -d '{"person_id":"…","minutes":45}' localhost:8080/api/study/sessions
curl -s -o /dev/null -w '%{http_code}\n' "${H[@]}" localhost:8080/api/knowledge/entries
```

## Acting as the API in psql

```sql
BEGIN;
SET LOCAL ROLE practiceops_app;                               -- or practiceops_clearance_reader
SELECT set_config('app.practice_id', '<practice uuid>', true); -- true = this transaction only
SELECT count(*) FROM recognition.ledger;
ROLLBACK;
```

`\set VERBOSITY verbose` shows the SQLSTATE of each error.

## HTTP statuses the API uses

| Status | `AppError` | Meaning in PracticeOps |
|---|---|---|
| 200 | — | OK (writes return the created or updated row) |
| 401 | `Unauthorized` | no user, or missing role (`user.require(Role::Lead)?`) |
| 400 | (Axum) | malformed path parameter, e.g. a bad uuid in the URL; plain-text body |
| 404 | `NotFound` | no such row *visible to you* (RLS hides other practices' rows) |
| 422 | `Validation` | bad input, missing practice (`user.practice()?`), FK/CHECK/unique violations the handler maps, illegal state move; also Axum's JSON body rejections (plain text) |
| 500 | `Db` | any database error the handler didn't map; the client sees "internal error", the log has the detail |

## SQLSTATEs worth knowing

| Code | Name | Typical cause here |
|---|---|---|
| `23505` | unique_violation | duplicate email, duplicate enrolment |
| `23503` | foreign_key_violation | unknown person, cert or practice id |
| `23514` | check_violation | minutes out of range, allocation over 100 |
| `23502` | not_null_violation | a required column left out |
| `42501` | insufficient_privilege | no grant, or an RLS `WITH CHECK` refused the row |
| `22P02` | invalid_text_representation | a malformed uuid or number cast |

## Database roles

| Role | Login | Can |
|---|---|---|
| `practiceops` | yes (owner) | owns every object; runs migrations and seeds; never used by the running API |
| `practiceops_api` | yes | nothing by itself; may `SET ROLE` to the two below |
| `practiceops_app` | no | the baseline grants every request runs with; subject to RLS |
| `practiceops_clearance_reader` | no | `practiceops_app` + read `creds.clearances` |

## One request, end to end

```
browser ─► Next.js server component (await fetchX())
          └─ lib/api.ts get(): API_URL + X-Dev-User/X-Dev-Roles + X-Practice (from cookie)
               ─► Axum router (.nest) ─► handler(AuthUser, State, Json)
                    ├─ user.require(Role)? / user.practice()?   → 401 / 422
                    ├─ validate input                            → 422
                    └─ db::scoped(): BEGIN; SET LOCAL ROLE; set_config(app.practice_id)
                         ─► Postgres: grants ► RLS policy ► constraints ► triggers
                    ◄─ rows (FromRow) → Json → commit
          ◄─ HTML rendered on the server; client islands hydrate
```

## Where things live

| Path | What |
|---|---|
| `db/migrations/NNNN_*.sql` | schema, grants, RLS, views, functions, triggers (append-only history) |
| `db/seed/demo.sql` | demo data |
| `api/src/main.rs` | config, pool, router assembly |
| `api/src/auth.rs` | `AuthUser`, roles, practice header |
| `api/src/db.rs` | `scoped()`: role and practice per transaction |
| `api/src/error.rs` | `AppError` → status codes |
| `api/src/routes/*.rs` | one module per area |
| `api/src/reports/` | catalog (what may be queried) and engine (compiles specs to SQL) |
| `web/lib/api.ts` | types mirroring Rust structs, fetchers |
| `web/lib/write.ts` | `postJson` and form converters (not `"use server"`) |
| `web/app/<area>/page.tsx` | server-component pages |
| `web/app/<area>/actions.ts` | fixed-path server actions |
| `web/app/globals.css` | the ten tokens and all styles |
| `scripts/smoke-test.sh` | the end-to-end contract |
| `deploy/` | K3s manifests and the cluster plan |

## Form value converters (`lib/write.ts`)

| Rust field | Helper | Blank becomes |
|---|---|---|
| `String` with `#[serde(default)]` | `str()` | `""` |
| `Option<String>`, `Option<Uuid>`, `Option<NaiveDate>` | `opt()` | `null` |
| `i32`, `Option<i32>`, numbers | `optNum()` | `null` |
| `bool` | `bool()` | `false` |
| `Vec<String>` (`text[]`) | `list()` | `[]` |
