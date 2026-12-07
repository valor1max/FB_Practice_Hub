---
id: 02
slug: postgres-modeling
title: PostgreSQL data modeling
track: Database
minutes: 120
summary: Tables, types, keys, constraints and indexes as PracticeOps uses them, plus the SQL you need to read any query in the codebase.
---

# PostgreSQL data modeling

**By the end of this lesson you can:** read any table definition in
`db/migrations/`, explain why each column has the type and constraint it
has, and write joins and aggregates against the real data.

> The README says it plainly: *the data model IS the product.* Every page in
> the console is a view of these tables. Learn them and the rest of the system
> becomes predictable.

## Getting around in psql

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

## Schemas are module boundaries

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

## Reading a table: `core.people`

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

### ENUM or CHECK?

Both restrict a column to known values. PracticeOps uses an **ENUM** for
vocabularies fixed by definition (`creds.cert_status`: suggested, interested,
in_progress, expired, expiring, delta, current) and a **CHECK** for ones
expected to evolve (seniority, project impact level). Adding a value to an
enum is easy, but removing or renaming one is painful; a CHECK is replaced
in one statement.

One practical wrinkle: an enum column comes out of sqlx as a custom type, so
the API selects it as text (`l.category::text AS category`).

## Keys and relationships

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

## Constraints are business rules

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

## Indexes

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

## The SQL you need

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

## Try it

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

## Key terms

- **Primary key** — the column(s) that uniquely identify a row; unique and not null.
- **Foreign key** — a column that must match a primary key in another table; protects relationships from dangling references.
- **CHECK constraint** — a boolean rule every row must satisfy, such as `allocation_pct BETWEEN 1 AND 100`.
- **ENUM type** — a database type with a fixed list of values; strict and fast, but awkward to change.
- **citext** — case-insensitive text, used for emails.
- **Soft delete** — marking a row inactive (`is_active = false`) instead of deleting it, so history still joins.
- **Composite index** — an index on several columns; it serves queries that filter on its leading columns.
- **LEFT JOIN** — keeps every row of the left table, with NULLs where nothing matches.
- **Three-valued logic** — SQL comparisons can be true, false or NULL (unknown); NULL never equals anything.

## Check your understanding

```quiz
{"q": "Why is core.people.email `citext` rather than `text`?", "options": ["It's smaller on disk", "So uniqueness and lookups ignore case", "citext encrypts the value", "text can't be UNIQUE"], "answer": 1, "why": "citext compares case-insensitively, so Max@x.com and max@x.com collide on the UNIQUE constraint and match in lookups."}
```

```quiz
{"q": "Seniority uses a CHECK constraint, but cert status uses an ENUM. What's the reasoning?", "options": ["ENUMs are faster to change", "CHECK for vocabularies expected to evolve, ENUM for fixed ones", "CHECKs can't hold text", "There is no reason"], "answer": 1, "why": "A CHECK can be replaced in one migration statement. Enum values are easy to add but hard to remove or rename, so they suit fixed vocabularies."}
```

```quiz
{"q": "You need every project with its number of assignments, including projects with none. Which query shape works?", "options": ["JOIN … count(*)", "LEFT JOIN … count(a.id)", "LEFT JOIN … count(*)", "JOIN … count(a.id)"], "answer": 1, "why": "LEFT JOIN keeps unstaffed projects with NULLs on the assignment side; count(a.id) skips the NULL and returns 0. count(*) would count that NULL row as 1."}
```

```quiz
{"q": "Why are people soft-deleted with is_active instead of DELETE?", "options": ["DELETE is slow", "So ledger entries, assignments and other history still join to the person", "Postgres can't delete rows with UUIDs", "To save space"], "answer": 1, "why": "Recognition, assignments and check-ins reference people. Deleting would either be refused by foreign keys or erase history; a flag keeps both."}
```

```quiz
{"q": "Which statement about foreign keys is true in PostgreSQL?", "options": ["They automatically create an index on the referencing column", "They don't create an index on the referencing column; add one if you filter by it", "They prevent NULLs", "They only work within one schema"], "answer": 1, "why": "Postgres indexes the referenced primary key, not the referencing column. That's why migrations add indexes such as idx_practice_members_person."}
```

```quiz
{"q": "What does `WHERE practice_id = NULL` return?", "options": ["Rows whose practice_id is NULL", "Every row", "No rows", "An error"], "answer": 2, "why": "Comparing with NULL yields NULL (unknown), never true, so no row qualifies. Use IS NULL to find NULLs. The RLS policies rely on this to fail closed."}
```

## Lab 02: Write SQL queries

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
