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
