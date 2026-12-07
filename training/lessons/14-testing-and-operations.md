---
id: 14
slug: testing-and-operations
title: Testing, operations and deployment
track: Operations
minutes: 120
summary: What is tested where (unit tests, the smoke test, type-checks, builds), how to read the logs, how images are built, and how the K3s cluster keeps the API and Postgres running through failures.
---

# Testing, operations and deployment

**By the end of this lesson you can:** decide which kind of test a change
needs, extend the smoke test, diagnose a failure from the logs, and explain
what happens to PracticeOps when a node, a pod or the database primary dies.

## What gets tested, where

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

### Unit tests in Rust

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

## The smoke test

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

## Logs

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

## Building images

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

## The cluster, in one table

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

## Try it

```bash
cargo test --manifest-path api/Cargo.toml 2>&1 | tail -3
API=http://localhost:8080 scripts/smoke-test.sh | tail -5
grep -n "Probe\|replicas\|maxUnavailable\|podAntiAffinity" deploy/k8s/practiceops-api.yaml
```

## Key terms

- **Unit test** — tests one function in isolation; fast; best for pure logic.
- **Smoke test** — a broad, shallow end-to-end check that every part of the running system answers correctly.
- **Negative test** — checks that something is refused (401, 422), not just that the happy path works.
- **tracing / RUST_LOG** — structured logging / its level filter.
- **Multi-stage build** — a Dockerfile that builds in one image and copies the result into a smaller one.
- **Rolling update** — replacing pods gradually; `maxUnavailable: 0` keeps full capacity during a deploy.
- **Pod anti-affinity** — a scheduling rule that keeps replicas on different nodes.
- **CloudNativePG** — a Kubernetes operator running Postgres with a replica, automatic failover and backups.
- **PITR** — point-in-time recovery: restore the database to any moment covered by the WAL archive.

## Check your understanding

```quiz
{"q": "You changed a CHECK constraint and an RLS policy. Which test is most likely to catch a mistake?", "options": ["cargo test", "npx tsc", "The smoke test against a real database with the real roles", "next build"], "answer": 2, "why": "Constraints, grants and policies only exist in a live database. The smoke test exercises them through the API as practiceops_api."}
```

```quiz
{"q": "Why does the smoke test expect 422 for some GETs when no practice is sent?", "options": ["They're broken", "Those handlers require a practice by design; 200 would mean the guard was removed", "422 is the default", "The API is slow"], "answer": 1, "why": "PRACTICE_ONLY endpoints call user.practice()?. Expecting 422 is a negative test of that guard."}
```

```quiz
{"q": "A user reports a 500. Where's the real cause?", "options": ["In the response body", "In the API log, as a 'database error' line from AppError::Db", "In the browser console", "Nowhere"], "answer": 1, "why": "Clients get a generic message; the detail is logged server-side with tracing."}
```

```quiz
{"q": "Why does the Dockerfile build a dummy main.rs before copying the real source?", "options": ["To test the compiler", "To cache the dependency build as its own layer, so code changes don't recompile every crate", "Cargo requires it", "To shrink the image"], "answer": 1, "why": "Docker caches layers. Dependencies change rarely, so compiling them in a separate layer makes rebuilds after code edits fast."}
```

```quiz
{"q": "The Postgres primary's node dies. What must change in the API's configuration?", "options": ["DATABASE_URL", "Nothing: it uses practiceops-db-rw, which CloudNativePG repoints to the promoted replica", "The image tag", "DEV_AUTH"], "answer": 1, "why": "The -rw service always targets the current primary. The API reconnects through the pool."}
```

```quiz
{"q": "What does `maxUnavailable: 0, maxSurge: 1` guarantee during a deploy?", "options": ["Faster deploys", "A new pod is up and ready before an old one is removed, so capacity never drops", "Only one deploy at a time", "Zero downtime for the database"], "answer": 1, "why": "Combined with readiness probes, traffic only moves to pods that can serve, and the old ones leave one at a time."}
```

## Lab 14: Smoke-test the study log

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
