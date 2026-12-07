---
id: 04
slug: database-security
title: "Security inside the database: roles, grants and RLS"
track: Database
minutes: 100
summary: The two logins, SET LOCAL ROLE, append-only grants, row-level security with fail-closed policies, and the bugs that only appear when the owner isn't a superuser.
---

# Security inside the database: roles, grants and RLS

**By the end of this lesson you can:** explain every role PracticeOps uses,
reproduce by hand what `db::scoped()` does on each request, and prove that
one practice cannot read or write another's rows.

## Why put security in the database at all?

The API checks identity and roles, so why repeat it in Postgres? Because a
rule enforced in one handler is only as strong as the *least careful*
handler. A rule enforced by the database holds for every handler, every
report, every future webhook and every hand-typed query. This is **defense
in depth**: each layer assumes the one above it might have a bug.

## The roles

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

## What `db::scoped()` does, in SQL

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

## Grants: what a role may do at all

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

## Row-level security: which rows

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

## Superusers bypass everything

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

## The view filter is not security

`core.in_practice_view()` (lesson 03) narrows *firm-level* lists to the
selected practice's members. It lives in WHERE clauses and anyone who picks
"Firm-wide" sees everyone. That's intended: people are shared across
practices. Keep the two ideas apart:

| | RLS `practice_scope` | `core.in_practice_view()` |
|---|---|---|
| Purpose | security: isolate practice-run data | convenience: focus lists on one practice |
| Enforced by | the database, for every query | the queries that call it |
| Unscoped result | nothing | everyone |

## Try it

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

## Key terms

- **Role** — PostgreSQL's single concept for users and groups; a role with `LOGIN` can connect.
- **SET LOCAL ROLE** — switch the current role until the transaction ends; `current_user` changes, `session_user` doesn't.
- **GRANT / REVOKE** — give or remove privileges (SELECT, INSERT, UPDATE, DELETE, USAGE, EXECUTE) on objects.
- **Append-only table** — a table whose app role has no UPDATE or DELETE grant, so history can only grow.
- **USING clause** — the RLS condition rows must meet to be read, updated or deleted.
- **WITH CHECK clause** — the RLS condition new or changed rows must meet to be written.
- **FORCE ROW LEVEL SECURITY** — apply policies to the table owner too.
- **SQLSTATE 42501** — `insufficient_privilege`: no grant, or a row rejected by an RLS policy.
- **Defense in depth** — several independent layers of protection, so one bug doesn't expose data.

## Check your understanding

```quiz
{"q": "Why does db::scoped use SET LOCAL ROLE instead of SET ROLE?", "options": ["SET ROLE is deprecated", "SET LOCAL ends with the transaction, so a pooled connection can't carry one request's role or practice into the next", "SET LOCAL is faster", "SET ROLE needs superuser"], "answer": 1, "why": "Connections are reused. Anything set with plain SET would persist on that connection and leak into a later request. SET LOCAL is automatically undone at COMMIT or ROLLBACK."}
```

```quiz
{"q": "How is the recognition ledger made append-only?", "options": ["A trigger deletes updates", "practiceops_app is granted SELECT and INSERT only, no UPDATE or DELETE", "The API never calls UPDATE", "RLS blocks updates"], "answer": 1, "why": "Without the grant the database refuses the statement (42501). Corrections become new rows, so history can't be rewritten."}
```

```quiz
{"q": "Scoped to ServiceNow, a request INSERTs a voice.ideas row with the Full Stack practice_id. What stops it?", "options": ["The USING clause", "The WITH CHECK clause", "The foreign key", "Nothing; it succeeds"], "answer": 1, "why": "WITH CHECK validates rows being written. The new row's practice_id doesn't equal the session's practice, so the insert fails with 'new row violates row-level security policy'."}
```

```quiz
{"q": "Why does the policy wrap current_setting in NULLIF(…, '')?", "options": ["To trim whitespace", "On a reused connection an unset setting reads as '', and ''::uuid would throw; NULLIF turns it into NULL so the check simply fails", "To make it case-insensitive", "It's required syntax"], "answer": 1, "why": "Without NULLIF an unscoped request on a previously-used connection becomes a 500 error instead of an empty result. With it, the comparison is against NULL and no row passes: fail closed."}
```

```quiz
{"q": "Why did migration 0009's bugs only show up after the owner stopped being a superuser?", "options": ["Superusers bypass row-level security entirely", "Superusers can't create views", "The migration was skipped", "Superusers use a different schema"], "answer": 0, "why": "Superusers ignore RLS even when FORCE'd, so views and SECURITY DEFINER functions 'worked'. Testing as the real roles exposed the problems."}
```

```quiz
{"q": "An ordinary member (no clearance role) requests clearance data. What does the database do?", "options": ["Returns an empty list", "Raises permission denied, because practiceops_app has no grant on creds.clearances", "Returns only their own clearance", "Returns everything"], "answer": 1, "why": "Grants are checked before policies. With no grant at all, the statement fails. Only practiceops_clearance_reader has access, and only requests whose roles include clearance run as it."}
```

## Lab 04: Prove the isolation rules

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
