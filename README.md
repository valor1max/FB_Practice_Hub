# PracticeOps — Practice Management Platform Scaffold

A modular-monolith platform for running a ServiceNow consulting practice (the
*practice*, not ServiceNow): roster, certifications, clearances, capacity/PTO,
recognition ledger + incentive plan, competency matrix, build challenge,
idea/gig boards, and pipeline/capture — Rust (Axum) API, PostgreSQL, Next.js
frontend, deployed to Kubernetes via GitOps.

---

## Your three questions, answered up front

### 1. Develop on the MacBook Air (M3): SSH to the Linux desktop, or a local VM?

**Neither, for daily work — develop natively on macOS.** Here's the reasoning:

- Rust, Node, and `psql` all run first-class on macOS/arm64. `cargo run` on
  the M3 is fast and needs no Linux.
- The only genuinely Linux-shaped need is **containers**, and every container
  runtime on macOS (**OrbStack** — recommended, lighter and faster — or Docker
  Desktop, or Colima) already runs a managed Linux VM under the hood. Running
  your *own* Linux VM on top of that would duplicate what Docker gives you for
  free, cost RAM the Air doesn't have to spare, and add zero capability.
- **The M3's hidden advantage:** it's arm64 — the *same architecture as the
  Raspberry Pis*. Images you build and run locally are natively the images the
  Pi nodes will run. Most home-labbers have this problem in reverse.

**The Linux desktop over SSH is the *secondary* environment, used for three
specific jobs:** (a) native **amd64** build/test — verifying the multi-arch
image behaves on the x86 node's architecture (VS Code Remote-SSH makes this
feel local); (b) heavy compiles or long-running jobs you don't want cooking a
fanless laptop; (c) later, a **k3d/k3s rehearsal cluster** to practice the
Kubernetes manifests before hardware arrives. Set up Remote-SSH once; reach
for it when one of those three applies.

**Verdict:** MacBook native + OrbStack/Docker as primary; desktop via SSH as
the amd64/staging arm; no standalone Linux VM.

### 2. Must the physical cluster be configured before code is written?

**No — and the scaffold is deliberately built so hardware comes later.**
The dependency chain is:

```
docker compose (laptop)  ->  everything in this repo runs TODAY
K3s cluster (hardware)   ->  needed only for deploy/k8s/*.yaml, Keycloak-for-real,
                             Gitea webhooks, MinIO, and multi-node behavior
```

Postgres runs in Docker on the laptop; migrations are embedded in the binary;
auth has a laptop-only dev mode (`DEV_AUTH=true`); the K8s manifests sit in
`deploy/` waiting. You can build modules 1–8 of the platform entirely on the
MacBook and deploy the day the cluster boots. **Recommended interleave:** order
hardware now, write code while it ships, do the cluster build (plan §2.5) as a
weekend break from coding — each side makes the other more concrete.

The only items that truly block on hardware: Longhorn storage behavior, the
QuickSync transcode path (media server, not this project), real Keycloak SSO
flows, and anything multi-node (failover, rolling updates).

### 3. Learning-grade comments

Every file carries `LEARNING NOTE` blocks explaining the *why*, not just the
*what*: why UUIDs, why enums vs CHECKs, why RLS, why append-only via grants,
why pools, why `Arc`, why extractors, why liveness ≠ readiness, why
multi-stage Docker builds. Read files in this order:

1. `db/migrations/0001` → `0005` (the data model IS the product)
2. `api/src/main.rs` (request flow + scale-up notes)
3. `api/src/error.rs` (the most "Rust" lesson in the repo)
4. `api/src/routes/people.rs` (the pattern every module copies)
5. `api/src/auth.rs` (dev vs production identity)

---

## Quick start (MacBook)

The full walkthrough, with every gotcha, is the guide **"PracticeOps: Up and
Running"**. This is the short form. Every command here was run end to end on a
clean PostgreSQL 16 and Next.js 16.4.

```bash
# One-time: Rust via the OFFICIAL installer (Homebrew's rustup is keg-only and
# never lands on your PATH), and Node 20.9+ for Next.js 16.
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
brew install node

# Postgres 16: use the one you have (EDB installer: psql -U postgres;
# Homebrew postgresql@16: psql postgres), or `docker compose up -d db`.
# As the superuser, ONCE (development data only; roles are server-wide):
#   DROP DATABASE IF EXISTS practiceops;
#   DROP ROLE IF EXISTS practiceops_api; DROP ROLE IF EXISTS practiceops_clearance_reader;
#   DROP ROLE IF EXISTS practiceops_app;  DROP ROLE IF EXISTS practiceops;
#   CREATE ROLE practiceops LOGIN CREATEROLE PASSWORD 'devpassword';
#   CREATE DATABASE practiceops OWNER practiceops;

cd practiceops
cp .env.example .env
set -a; source .env; set +a                  # TWO URLs: owner (migrations) and API (serving)
echo "[$OWNER_DATABASE_URL]"                 # must print postgres://practiceops:...; [] means not loaded

# Migrate as the OWNER, then give the API's login its password
DATABASE_URL="$OWNER_DATABASE_URL" cargo run --manifest-path api/Cargo.toml -- --migrate-only
psql "$OWNER_DATABASE_URL" -c "ALTER ROLE practiceops_api PASSWORD 'devpassword'"

# Serve as the least-privilege login (SKIP_MIGRATIONS=true is in .env)
cargo run --manifest-path api/Cargo.toml     # API on :8080

# Smoke test + your first practice (DEV_AUTH mode uses headers instead of tokens)
curl localhost:8080/api/health/ready
curl -s -H 'X-Dev-User: max@example.com' -H 'X-Dev-Roles: lead' \
     -H 'Content-Type: application/json' -d '{"name":"ServiceNow Practice"}' \
     localhost:8080/api/practices
```

Console: `web/` is a complete Next.js 16 project now. `cd web && npm ci`, copy
`web/.env.example` to `web/.env.local`, then `npm run dev` (http://localhost:3000;
the script pins `-p 3000` so a `PORT=8080` exported from `.env` can't move it
onto the API's port).

### Troubleshooting on the Mac

| Symptom | Cause | Fix |
|---|---|---|
| `--migrate-only` fails with `DATABASE_URL is empty` (older builds: `relative URL without a base`) | `$OWNER_DATABASE_URL` is empty: `.env` wasn't sourced in this terminal tab, or it was copied from an older `.env.example` with no `OWNER_DATABASE_URL` line | `set -a; source .env; set +a`, then `echo "[$OWNER_DATABASE_URL]"` and `grep OWNER_DATABASE_URL .env`. If the line is missing, `cp .env.example .env` again |
| `npm run dev` says port 8080 is in use | `PORT=8080` from `.env` is exported in this shell | Use `npm run dev` (pinned to 3000) or open a fresh tab |
| API starts, browser at `localhost:8080` shows nothing useful | That's the API (JSON), not the console | Open the console on :3000 |
| A page says "Pick a practice" | Practice-run data (Knowledge, Culture, Recognition, Challenge, Voice) is per-practice | Choose one in the header switcher |
| My page says you're not on the roster | `DEV_USER` in `web/.env.local` isn't a person in `core.people` | Add yourself on People, or set `DEV_USER` to a roster email |

## Repository layout

```
practiceops/
├── db/migrations/        # numbered SQL; embedded into the binary at compile time
├── db/seed/              # demo data (never a migration) + localhost-only loader
├── api/                  # Rust/Axum service (stateless; scale = replica count)
│   ├── Dockerfile        # multi-stage, multi-arch (arm64 Pis + amd64 node)
│   └── src/
│       ├── main.rs       # wiring + architecture notes
│       ├── config.rs     # env-only config (12-factor)
│       ├── db.rs         # connection pool
│       ├── error.rs      # AppError -> HTTP mapping
│       ├── auth.rs       # AuthUser extractor: DEV mode now, OIDC path documented
│       ├── reports/      # report catalog + engine (spec -> safe SQL)
│       └── routes/       # one file per module (mirrors DB schemas)
├── web/                  # Next.js console (server components + small client islands)
│   ├── app/<module>/     # page.tsx (reads) + actions.ts (fixed-path writes)
│   ├── app/QuickForm.tsx # the shared write form
│   └── lib/              # api.ts (reads), write.ts (writes), ui.tsx
├── scripts/smoke-test.sh # every endpoint, every practice, auth rules, writes
├── deploy/               # K3s HA install, host hardening, k8s manifests, drills
├── docker-compose.yml    # laptop Postgres (+ optional Keycloak)
└── .env.example
```

## Gotchas worth knowing before you hit them

**The API now connects as `practiceops_api`, not the owner.** Locally the
compose file still uses the owner for simplicity, so run migrations at startup
as before. On the cluster the owner runs migrations via the PreSync Job and
serving pods set `SKIP_MIGRATIONS=true`. If a cluster pod logs "permission
denied to create schema", it is connecting as the API role and trying to
migrate — that is the split working, not a bug.

**`current_setting(...)` returns `''`, not NULL, on a reused pooled connection.**
RLS policies compare with `NULLIF(…, '')::uuid` for that reason; without it an
unscoped request became a 500 instead of an empty list. Found in testing.

**Adding a migration requires a rebuild.** `sqlx::migrate!` embeds the
migrations directory into the binary at COMPILE time. Dropping in a new .sql
file and restarting does nothing — run `cargo build`/`cargo run` to re-embed.

**"cached plan must not change result type"** appears after a migration that
changes a column/view TYPE. Postgres caches prepared plans per connection, and
the pool is still holding plans built against the old definition. Restart once;
a Kubernetes rolling deploy does this for free.

**Migrations are append-only.** sqlx checksums every applied file, so editing
one that already ran makes the API refuse to start. Fix forward with a new
numbered file — same discipline as the recognition ledger, same reason.

**Nested routes and trailing slashes.** `.nest("/api/challenge", ..)` with a
`/` route answers `/api/challenge` — NOT `/api/challenge/`, which is a
different path that nothing handles. Cost one 404 during development.

**Lead-gated pages look broken without the role.** Recognition and Pipeline
are entirely Lead-gated. If `DEV_ROLES` in `web/.env.local` omits `lead`,
those pages show the error state. That's authorization working.

**`??` vs `||` in the frontend.** Competency level 0 and a score of 0 are
real values; `||` would treat them as missing. Use `??` for anything numeric.

**Dates from the API are strings.** `new Date("2026-09-17")` parses as UTC
midnight and can display as the previous day in US timezones. `shortDate()`
in `lib/ui.tsx` avoids constructing a Date at all.

## How this scales beyond the initial scope

- **Reads:** views → materialized views (nightly refresh CronJob) → read
  replicas via CloudNativePG. Consumers never change.
- **Writes/compute:** the API is stateless → `replicas: N`. Background work
  (cert-expiry flips, Gitea-webhook ledger ingestion, streak computation)
  runs as K8s CronJobs hitting internal endpoints — no queue infrastructure
  until a real need appears (then NATS drops in cleanly).
- **Modules:** schema-per-module + file-per-module means a module that
  outgrows the monolith extracts along an existing seam — its schema, its
  routes file, its `.nest()` line.
- **Tenancy:** if PracticeOps ever serves multiple practices, add
  `practice_id` to `core.people`/`core.projects` and thread it via RLS — the
  clearances table already demonstrates the exact mechanism.
- **Cloud:** the same image + manifests deploy to EKS; only Secrets, storage
  class, and ingress values change.

## Module status

Built and verified against a live PostgreSQL 16 (23/23 endpoints returning 200):

1. ✅ Scaffold — health, people, auth pattern, migrations
2. ✅ Dashboard — attention queue + the Today view
3. ✅ Capacity — utilization, PTO, coverage gaps, surge demand
4. ✅ Recognition — ledger, contribution scores, compliance gate, visibility review
5. ✅ Growth — competency matrix, SPOF flags, next-cert suggestions
6. ✅ Challenge — standings and the accelerator catalog
7. ✅ Voice — idea channel (response-required) and gig board
8. ✅ Pipeline — pursuits, claw-out candidates, competitor pressure
9. ✅ Multi-practice (migration 0007) — practices as rows with row-level
   security, least-privilege `practiceops_api` login, clearance-safe staffing
   matches, slot status, mentorship check-ins, knowledge index, practice
   switcher in the console
10. ✅ Failover deploy — 3-server K3s HA, CloudNativePG primary+replica with
    PITR backups, anti-affinity, PDBs, migrations as a PreSync Job (`deploy/`)

### Multi-practice: how a request is scoped

`X-Practice: <uuid>` (set from the header switcher's cookie) → `AuthUser.practice_id`
→ `db::scoped()` opens a transaction, `SET LOCAL ROLE practiceops_app` (or the
clearance reader), `set_config('app.practice_id', …)` → every practice-run table's
RLS policy filters on it. No header means practice-run reads return `[]` and writes
return a 422 naming the header. Tested: an unscoped request sees nothing; a
write into another practice is rejected by the database.

Firm-level data (people, capacity, certs, clearances, competency, compliance)
follows the switcher too, as a VIEW filter rather than security (migration
0010): with a practice selected, lists show that practice's members, and
projects that any of them are assigned to. Firm-wide shows everyone. Shared
reference lists (cert catalog, skills) and the Pipeline stay firm-wide —
opportunities have no practice yet.

11. ✅ Credentials — certs register, catalog with holder counts, clearances
    (clearance role only, three layers of protection), and the nightly expiry
    run as `POST /api/creds/expiry-run` (also a button on the page)
12. ✅ Write forms — log PTO, ledger entries, compliance issues, competency
    levels, check-ins, ideas + responses, gigs, pursuits, certs, clearances.
    One shared `web/app/QuickForm.tsx`; each module's `actions.ts` posts to a
    FIXED path (see `web/lib/write.ts` for why there is no generic action)
13. ✅ Demo data + smoke test — `db/seed/seed.sh`, `scripts/smoke-test.sh`
    (112 checks: every GET per practice and firm-wide, auth rules, every write)
14. ✅ Migration 0009 — two RLS bugs that only appear once the owner is not a
    superuser (empty contribution scores / everyone "absent"; staffing matches
    never satisfied a clearance). Details in the migration header.
15. ✅ Pursuit pages (migration 0011) — `/pipeline/<id>`: edit every field,
    a rewritable notes summary, an append-only comment thread, competitors,
    and practitioner links per phase (capture / proposal / delivery) with
    role, allocation, dates, key-personnel flag and status. The Pipeline page
    gains a 12-month **staffing outlook**: booked project load plus pursuit
    work, delivery seats weighted by pWin (`GET /api/capture/outlook`).
16. ✅ Report builder — `/reports`. The engine is `api/src/reports/`:
    `catalog.rs` lists every data component (people, pursuits, pursuit
    staffing, assignments, certifications, competency, time off, recognition,
    clearances) and every field's SQL as compile-time constants; `engine.rs`
    validates a JSON report spec against it and compiles one parameterized
    query (list or group-and-total, filters, sort, limit), then decodes rows
    by type. User input is only ever a bound value — `cargo test` covers the
    rules, including an injection attempt. Saved reports are shared, re-
    validated on every run, and export to CSV (formula-safe).
17. ✅ The rest of the design brief (migration 0012):
    - **Career pathways** beyond ServiceNow (ServiceNow platform, cloud/DevSecOps,
      security, enterprise architecture, delivery leadership, AI): ladders of
      certs and skill levels with business drivers; progress is a view; the
      next open step feeds the cert-suggestion engine (rule 3). Growth page.
    - **Training plan** — `growth.training_topics` gets an API; a tech talk can
      deliver a topic.
    - **Calendar windows** — holidays, shutdowns and change (CR) windows.
      `capacity.coverage_gaps` now flags any absence during a CR window and a
      CR window that lands on a day off; holidays alone are not gaps.
    - **Gap match** requires a cert too (`capacity.demand.required_cert_id`)
      and says whether the candidate's free capacity covers the seat.
    - **Knowledge review gates** enforced by a trigger (no skipped gates);
      merging writes the `kb_contribution` ledger row.
    - **Peer review as coaching** against the five coding standards, with a
      90-day trend that suggests a tech talk when 3+ authors need the same
      coaching. Never feeds the incentive score.
    - **Culture** — tech talks, study groups, office hours, attendance, and a
      cadence table. `/culture`.
    - **Person profile / My page** — `/people/<id>` and `/me`: growth path,
      suggested certs, recognition, coaching, work, skills, certs, challenge,
      events, 1:1s; pursuits for leads. Visible to the person and to leads.
    - **Reports**: Roster 360, Gap match, Pathway progress, Peer review
      coaching, Culture events join the catalog.
    - **Today** adds overdue 1:1s and CR-window gaps.
    - **API hardening**: graceful shutdown on SIGTERM/Ctrl-C, explicit CORS
      origins (`CORS_ORIGINS`, empty by default), 30 s request timeout, 1 MiB
      body limit, and a clear error when `DATABASE_URL` is empty.

### Demo data and smoke test

```bash
set -a; source .env; set +a
db/seed/seed.sh                          # WIPES and reloads demo data (localhost only)
scripts/smoke-test.sh                    # API=http://localhost:8090 to target another port
db/seed/seed.sh                          # again, if you want the demo clean after the writes
```

The seed is relative to today, so every dashboard signal is always live:
expired and expiring certs, a reinvestigation inside 90 days, four
single-point-of-failure skills, a DHA coverage gap (three people out the same
week), an idea waiting 12 days, overdue 1:1s, and recompetes inside 18 months.
Two practices (ServiceNow, Full Stack) with cross-staffed people. Pick a
practice in the header switcher: Recognition, Challenge, Voice and Knowledge
are per-practice.

### Still to build

- **Gitea webhook** → move knowledge entries through the gates from PR
  events. The ledger row on merge already happens in the database trigger;
  the webhook only needs to call `POST /api/knowledge/entries/:id/state`.
- **sqlx 0.8** (RUSTSEC-2024-0363, low exposure here: the API never sends
  4 GiB values). A dependency bump plus small API renames; do it with tests
  green and the smoke test as the check.
- **Expiry CronJob manifest** — the endpoint exists; the CronJob needs a
  service identity, so it lands with Keycloak.
- **Keycloak OIDC** — replace DEV_AUTH. The production path is documented
  step-by-step in `api/src/auth.rs`. (On hold until the app is verified.)
- **Proposal Vault** — MinIO bucket + upload endpoint. The metadata table and
  its unclassified-only constraint already exist. Needs MinIO.
- **Won pursuit → project** — marking a pursuit won doesn't yet create the
  project and assignments; until then, release its delivery links when the
  assignments are entered, or the outlook counts that work twice.
- **Pipeline by practice** — opportunities have no practice column, so the
  Pipeline list and pursuit reports stay firm-wide.
- **Lint debt** — `npx eslint` flags every page for JSX inside try/catch
  (React Compiler rule `react-hooks/error-boundaries`). The fix is moving the
  error state to an `error.tsx` boundary per route; behavior is fine today.
