---
id: 00
slug: orientation
title: Orientation and setup
track: Foundations
minutes: 45
summary: What PracticeOps is, the tools it is built from, how this course works, and a checked working environment.
---

# Orientation and setup

**By the end of this lesson you can:** name every technology in PracticeOps
and the job each one does, start the whole system from a cold laptop, and
find your way around the repository.

## What PracticeOps is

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

## The technology map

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

## The repository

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

## Starting the system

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

## How the course works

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

## Try it

```bash
curl -s localhost:8080/api/health/live
curl -s localhost:8080/api/health/ready
curl -s -H 'X-Dev-User: you@example.com' localhost:8080/api/practices
```

The first two need no identity; the third does. Remove the `-H` flag from the
third and read the error you get back.

## Key terms

- **Modular monolith** — one deployable application divided into modules with clear boundaries (here: one schema and one routes file per module).
- **Schema (PostgreSQL)** — a namespace inside one database, such as `core` or `capacity`; tables are named `schema.table`.
- **Server component** — a React component that runs only on the server and sends HTML; the default in the Next.js App Router.
- **Client island** — a small `"use client"` component that ships JavaScript for interactivity inside an otherwise server-rendered page.
- **DEV_AUTH** — the development identity mode: the API trusts `X-Dev-User` and `X-Dev-Roles` headers instead of verifying a token. Never enabled where real data lives.

## Check your understanding

```quiz
{"q": "Which layer is the final authority on which practice's rows a request can see?", "options": ["The Next.js page", "The Rust handler's WHERE clause", "PostgreSQL row-level security", "The practice switcher cookie"], "answer": 2, "why": "RLS policies in the database filter rows by the practice set on the transaction. The API and console add their own checks, but even a buggy query cannot read past the policy."}
```

```quiz
{"q": "You open a new terminal tab and `cargo run` fails with 'DATABASE_URL is empty'. What is the most likely cause?", "options": ["The database is down", "The .env file was not sourced in this tab", "The migration failed", "Port 8080 is taken"], "answer": 1, "why": "`set -a; source .env; set +a` exports variables into the current shell only. Each new tab needs it again."}
```

```quiz
{"q": "What makes PracticeOps a modular monolith rather than microservices?", "options": ["It uses Rust", "It is one deployable API and one database, divided into modules with clear seams", "It has no modules", "Every module runs in its own container"], "answer": 1, "why": "One binary and one database, with each module owning a schema and a routes file. The seams allow extraction later without paying distributed-system costs now."}
```

```quiz
{"q": "You browse to http://localhost:8080 and see JSON or nothing useful. Why?", "options": ["The console is broken", "8080 is the API; the console is on 3000", "You need to log in", "The seed failed"], "answer": 1, "why": "The API speaks JSON on 8080. The human-facing console runs on 3000 and calls the API from the server."}
```

## Lab 00: Environment check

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
