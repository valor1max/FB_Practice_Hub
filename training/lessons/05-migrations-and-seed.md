---
id: 05
slug: migrations-and-seed
title: Migrations, seed data and change discipline
track: Database
minutes: 90
summary: How schema changes ship (embedded, checksummed, append-only), how the owner and API logins split the work, how the demo seed stays realistic, and your first capstone step.
---

# Migrations, seed data and change discipline

**By the end of this lesson you can:** write a migration that adds a secure,
practice-scoped table; apply it the way production does; and explain every
"why won't it start?" error a migration can cause.

## A migration is a numbered, permanent change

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

## Migrations are compiled into the binary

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

## Who runs migrations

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

## Writing a good migration

A migration in this repo has a recognizable shape:

```sql
-- ============================================================================
-- 0014_something.sql — one line on what and why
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

### Idempotency where it matters

Roles are server-wide, not per database, so creating one can collide with an
earlier run. Migration 0007 guards it:

```sql
DO $$ BEGIN
    CREATE ROLE practiceops_api LOGIN PASSWORD 'change-me-in-every-environment';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
```

Tables don't need this. The migration table already guarantees each file
runs once.

## Errors you'll meet, and what they mean

| Error | Cause | Fix |
|---|---|---|
| "migration N was previously applied but has been modified" | An applied file was edited | Revert the edit; write a new migration |
| "migration N was previously applied but is missing" | The database is ahead of the code (you switched branches) | Switch back, or remove that migration from the database |
| "cached plan must not change result type" | A migration changed a column or view type while the API held prepared statements | Restart the API once |
| "permission denied to create schema" | Migrating as the API login | Migrate with `OWNER_DATABASE_URL` |
| New table missing after `cargo run` | Binary not rebuilt with the new file | `cargo build`; `build.rs` normally handles it |

## The demo seed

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

## The capstone: a study log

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

## Try it

```bash
psql "$OWNER_DATABASE_URL" -c "SELECT version, description FROM _sqlx_migrations ORDER BY 1"
sed -n 1,40p db/migrations/0007_practices_and_fixes.sql
grep -n "NO FORCE\|FORCE ROW" db/seed/demo.sql
```

## Key terms

- **Migration** — a numbered SQL file that changes the schema; applied once, in order, and recorded.
- **Checksum** — a fingerprint of a migration's contents; a mismatch means an applied file was edited.
- **Fix forward** — correct a mistake with a new migration instead of editing an old one.
- **Embedded migrations** — `sqlx::migrate!` compiles the SQL files into the binary at build time.
- **build.rs** — a Rust build script; here it makes cargo rebuild when `db/migrations` changes.
- **PreSync hook** — an Argo CD step that runs (the migrate Job) before the new version deploys.
- **Seed data** — demo rows for development only, loaded by a guarded script, never by a migration.

## Check your understanding

```quiz
{"q": "You notice a typo in a comment in migration 0004, which has run everywhere. What should you do?", "options": ["Fix it in place", "Leave it, or fix it in a new migration; never edit an applied file", "Delete the migration and re-run", "Edit _sqlx_migrations to match"], "answer": 1, "why": "Even a comment changes the checksum, and the API refuses to start. Applied migrations are permanent history."}
```

```quiz
{"q": "You add 0014_x.sql and restart the already-built API binary without rebuilding. What happens?", "options": ["The migration runs", "Nothing; the binary still embeds only 0001–0013", "The API crashes", "sqlx reads the new file at runtime"], "answer": 1, "why": "migrate! embeds the directory at compile time. A rebuild (cargo run/build, triggered by build.rs) is needed to include the new file."}
```

```quiz
{"q": "Why doesn't the serving API run migrations itself?", "options": ["It's too slow", "Migrations need the owner's privileges, and the serving login is deliberately least-privilege", "sqlx can't migrate while serving", "Kubernetes forbids it"], "answer": 1, "why": "practiceops_api owns nothing and can't create schemas or tables. Migrations run once as the owner (a Job on the cluster); servers set SKIP_MIGRATIONS=true."}
```

```quiz
{"q": "A new practice-run table has RLS ENABLED but not FORCED. What's the risk?", "options": ["None", "The table owner bypasses the policies", "The API can't read it", "Inserts fail"], "answer": 1, "why": "Without FORCE, the owner is exempt from its own table's policies. FORCE keeps even the owner inside the rules, which is how the bugs in 0009 were found."}
```

```quiz
{"q": "Why is demo data loaded by db/seed/seed.sh rather than by a migration?", "options": ["Migrations can't insert rows", "Migrations run in every environment; demo data must never reach a real one", "Seeds run faster", "sqlx forbids INSERT"], "answer": 1, "why": "Anything in db/migrations ships to production. The seed script is separate and refuses non-localhost databases."}
```

```quiz
{"q": "After you switch back to main, the API says 'migration 14 was previously applied but is missing'. What happened?", "options": ["The file was corrupted", "The database has a migration your current code doesn't include", "Postgres lost data", "The checksum changed"], "answer": 1, "why": "The database recorded migration 14 from your branch. Either switch back to the branch, or remove that migration's objects and its _sqlx_migrations row (node training/check.mjs reset-db does that for the study log)."}
```

## Lab 05: Study log, part 1: the migration

**Goal:** create a practice-scoped, least-privilege table for study sessions.

1. `git switch -c learn/study-log` (if you haven't).
2. Create `db/migrations/0014_study_log.sql` defining `growth.study_sessions`:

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
