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

## Quick start (MacBook, ~10 minutes)

```bash
# One-time setup
# Rust — use the OFFICIAL installer, not `brew install rustup`.
# (Homebrew's rustup formula is "keg-only": it installs but is deliberately
#  NOT put on your PATH, so `rustup-init` appears missing. The official
#  script below is the supported path and ends with cargo on your PATH.)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"     # or just open a new terminal tab

# Container runtime — OrbStack (or Docker Desktop if you prefer)
brew install orbstack          # then launch OrbStack once so it finishes setup
docker version                 # verify the docker CLI responds before continuing

# Every day
cd practiceops
docker compose up -d                    # Postgres 16 on localhost:5432
cp .env.example .env
set -a; source .env; set +a
cargo run --manifest-path api/Cargo.toml   # migrations auto-apply, API on :8080

# Smoke test (DEV_AUTH mode uses headers instead of tokens)
curl localhost:8080/api/health/ready
curl -X POST localhost:8080/api/people \
  -H 'X-Dev-User: max@example.com' -H 'X-Dev-Roles: lead' \
  -H 'Content-Type: application/json' \
  -d '{"full_name":"Max Example","email":"max@example.com","title":"Practice Lead","seniority":"architect"}'
curl localhost:8080/api/people -H 'X-Dev-User: max@example.com'
```

Frontend (when ready): `npx create-next-app@latest web --typescript --tailwind --app`,
point its API client at `http://localhost:8080/api`, and reuse the patterns
from your Family Hub build — this stack is intentionally the same shape.

## Repository layout

```
practiceops/
├── db/migrations/        # numbered SQL; embedded into the binary at compile time
├── api/                  # Rust/Axum service (stateless; scale = replica count)
│   ├── Dockerfile        # multi-stage, multi-arch (arm64 Pis + amd64 node)
│   └── src/
│       ├── main.rs       # wiring + architecture notes
│       ├── config.rs     # env-only config (12-factor)
│       ├── db.rs         # connection pool
│       ├── error.rs      # AppError -> HTTP mapping
│       ├── auth.rs       # AuthUser extractor: DEV mode now, OIDC path documented
│       └── routes/       # one file per module (mirrors DB schemas)
├── deploy/k8s/           # Deployment/Service/Ingress for deploy day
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
return a 422 naming the header. Firm-level data (people, clearances, capacity,
pipeline, compliance) is deliberately unscoped. Tested: an unscoped request sees
nothing; a write into another practice is rejected by the database.

### Still to build

- **Credentials module** — certs and clearances routes + pages. `people.rs` is
  the template; clearances additionally need `SET LOCAL ROLE
  practiceops_clearance_reader` inside the request transaction (the RLS and
  grants are already in migration 0002).
- **Write forms for the read-only modules** — log PTO, add a ledger entry, set
  a competency level, respond to an idea, add an opportunity. Every endpoint
  already exists; copy `app/people/AddPersonForm.tsx` + `actions.ts` and swap
  the fields.
- **Nightly expiry job** — flips cert status current → expiring → expired. The
  SQL is written and commented in migration 0002; it becomes a Kubernetes
  CronJob hitting an internal endpoint.
- **Gitea webhook** → `kb_contribution` ledger rows on merged knowledge-library
  PRs (accepted/merged only, per the program design).
- **Keycloak OIDC** — replace DEV_AUTH. The production path is documented
  step-by-step in `api/src/auth.rs`.
- **Proposal Vault** — MinIO bucket + upload endpoint. The metadata table and
  its unclassified-only constraint already exist.
