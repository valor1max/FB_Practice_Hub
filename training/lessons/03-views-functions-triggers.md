---
id: 03
slug: views-functions-triggers
title: Views, functions, triggers and advanced SQL
track: Database
minutes: 120
summary: How PracticeOps computes answers inside the database with views, CTEs, generate_series, LATERAL, window functions, SQL functions and triggers.
---

# Views, functions, triggers and advanced SQL

**By the end of this lesson you can:** read the coverage-gap view line by
line, write CTEs, calendars, LATERAL joins and window functions, and explain
when logic belongs in a view, a function or a trigger.

## Why so much logic lives in the database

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

## Views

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

### `security_invoker`: whose rights does a view use?

By default a view reads its tables with the **view owner's** privileges, and
row-level security is evaluated for the owner. Migration 0009 found the bug
this causes: the owner has no `practice_scope` policy, so views over
practice-scoped tables returned nothing. The fix:

```sql
ALTER VIEW recognition.contribution_scores SET (security_invoker = true);
```

Now the view runs with the **caller's** rights, so the caller's policy
applies. Rule of thumb: views over RLS tables should be `security_invoker`.

## CTEs: naming the steps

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

## LATERAL: a subquery per row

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

## Window functions: compare rows without collapsing them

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

## Functions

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

## Triggers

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

### When to use which

| Need | Use |
|---|---|
| A computed answer several places read | **View** |
| A reusable yes/no or lookup inside queries | **SQL function** (`STABLE`) |
| Reveal a decision but not the data | **`SECURITY DEFINER` function** |
| A rule that must hold no matter who writes | **Constraint**, or a **trigger** if it depends on the old value |
| A side effect that must happen with a write | **Trigger** (keep it small and obvious) |

Triggers are powerful and invisible, so PracticeOps keeps them few and
documents each one in its migration.

## Try it

```sql
SELECT * FROM capacity.coverage_gaps LIMIT 10;
SELECT d::date FROM generate_series(current_date, current_date + 6, interval '1 day') d;
SELECT pathway, step_no, title, is_done FROM growth.pathway_progress LIMIT 10;
\sf core.in_practice_view          -- show a function's source
\d knowledge.entries               -- triggers are listed at the bottom
```

## Key terms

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

## Check your understanding

```quiz
{"q": "Before migration 0009, recognition.contribution_scores returned nothing when queried by the API. Why?", "options": ["The view had a syntax error", "The view ran with its owner's rights, and RLS gave the owner no rows", "The API forgot to commit", "The ledger table was empty"], "answer": 1, "why": "Views use the owner's privileges by default. The owner had no practice_scope policy on the FORCE'd tables. security_invoker = true makes the view run as the caller, whose policy applies."}
```

```quiz
{"q": "In coverage_gaps, why is `present` computed as COUNT(*) FILTER (WHERE pd.person_id IS NULL)?", "options": ["Because PTO rows are deleted", "After a LEFT JOIN to PTO days, a NULL means no PTO matched, so the person is present", "To count holidays", "FILTER removes duplicates"], "answer": 1, "why": "The LEFT JOIN keeps every assignment-day. Where no PTO row matched, the PTO columns are NULL, so counting those rows counts people who are in."}
```

```quiz
{"q": "Which tool produces one row per day for the next two weeks?", "options": ["LATERAL", "generate_series", "DISTINCT ON", "string_agg"], "answer": 1, "why": "generate_series(current_date, current_date + 13, interval '1 day') yields 14 timestamps; cast to ::date."}
```

```quiz
{"q": "What's the difference between rank() and dense_rank() for values 5, 5, 3?", "options": ["None", "rank gives 1,1,3; dense_rank gives 1,1,2", "rank gives 1,2,3; dense_rank gives 1,1,2", "dense_rank skips numbers"], "answer": 1, "why": "Both give ties the same rank. rank() then skips (next is 3); dense_rank() continues with the next integer (2)."}
```

```quiz
{"q": "Why is creds.meets_clearance() SECURITY DEFINER?", "options": ["To make it faster", "So callers get a yes/no answer without being able to read the clearances table", "So it can modify clearances", "Triggers require it"], "answer": 1, "why": "The function runs with its owner's rights and returns only a boolean. Staffing logic can use the decision while clearance details stay behind the clearance-reader role."}
```

```quiz
{"q": "Someone runs `UPDATE knowledge.entries SET review_state = 'merged'` on a 'proposed' entry in psql. What happens?", "options": ["It succeeds; psql bypasses triggers", "The trigger raises 'an entry in proposed cannot move to merged'", "It merges and writes a ledger row", "It silently does nothing"], "answer": 1, "why": "Triggers run for every writer. The gates only allow proposed → technical_ok or rejected, so the update fails with a check_violation."}
```

```quiz
{"q": "A function's result depends on current_setting('app.practice_id'), which is fixed for a transaction. Which volatility fits?", "options": ["IMMUTABLE", "STABLE", "VOLATILE", "SECURITY DEFINER"], "answer": 1, "why": "STABLE means the result won't change within a single statement. IMMUTABLE would be wrong because the setting changes between requests."}
```

## Lab 03: Analytical queries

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
