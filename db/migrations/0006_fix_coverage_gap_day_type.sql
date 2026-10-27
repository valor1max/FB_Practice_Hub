-- ============================================================================
-- 0006_fix_coverage_gap_day_type.sql
-- ============================================================================
-- BUG THIS FIXES (caught by running the API against seeded data, not by
-- reading the SQL — which is exactly why runtime testing matters):
--
--   GET /api/capacity/gaps returned 500 with:
--     "mismatched types; Rust type `NaiveDate` (as SQL type `DATE`) is not
--      compatible with SQL type `TIMESTAMPTZ`"
--
-- WHY: in 0005, capacity.coverage_gaps builds its calendar with
--   generate_series(current_date, current_date + 120, interval '1 day')
-- When the step is an INTERVAL, Postgres promotes the DATE bounds and returns
-- TIMESTAMPTZ, so the view's `day` column was a timestamptz all along. Every
-- psql smoke test passed because psql prints either type happily; only a
-- typed client (Rust, expecting DATE) noticed. A good reminder that "the
-- query runs" and "the query returns what you think" are different claims.
--
-- This was latent in TWO places: routes/capacity.rs and routes/dashboard.rs
-- (whose coverage-gap block would have started failing the moment a real gap
-- appeared). Fixing the VIEW fixes both callers at once — the right layer to
-- repair a type problem is where the type is produced.
--
-- WHY A NEW FILE RATHER THAN EDITING 0005: sqlx records a checksum of every
-- applied migration. Changing an applied file makes it refuse to start with a
-- "migration was previously applied but has been modified" error. Migrations
-- are append-only, exactly like the recognition ledger — and for the same
-- reason: history you can rewrite isn't history.

DROP VIEW IF EXISTS capacity.coverage_gaps;
CREATE VIEW capacity.coverage_gaps AS
WITH pto_days AS (
    SELECT pt.person_id, d::date AS day
    FROM capacity.pto pt,
         generate_series(pt.starts_on, pt.ends_on, interval '1 day') AS d
    WHERE pt.ends_on >= current_date
      AND pt.starts_on <= current_date + 120
),
staffing AS (
    SELECT a.project_id,
           -- THE FIX: cast the generated series back to date explicitly.
           d.day::date AS day,
           COUNT(*) AS assigned,
           COUNT(*) FILTER (WHERE pd.person_id IS NULL) AS present
    FROM capacity.assignments a
    CROSS JOIN generate_series(current_date, current_date + 120, interval '1 day') AS d(day)
    LEFT JOIN pto_days pd
           ON pd.person_id = a.person_id
          AND pd.day = d.day::date        -- compare date to date, not date to timestamptz
    WHERE a.starts_on <= d.day::date
      AND (a.ends_on IS NULL OR a.ends_on >= d.day::date)
    GROUP BY a.project_id, d.day::date
)
SELECT pr.name AS project, s.day, s.assigned, s.present
FROM staffing s
JOIN core.projects pr ON pr.id = s.project_id
WHERE s.present::numeric < s.assigned * 0.6
ORDER BY s.day;

-- WHY DROP INSTEAD OF "CREATE OR REPLACE": replacing a view requires the new
-- definition to keep the same column names AND types in the same order. We're
-- changing `day` from timestamptz to date, so REPLACE is rejected outright —
-- drop and recreate is the only route.
--
-- AND THE CONSEQUENCE, which is easy to forget: DROP takes the view's GRANTs
-- with it, because privileges attach to the object, not to the name. Without
-- the line below, the API would connect fine and then get "permission denied
-- for view coverage_gaps" at runtime.
GRANT SELECT ON capacity.coverage_gaps TO practiceops_app;

-- ---------------------------------------------------------------------------
-- TWO GOTCHAS THIS MIGRATION TAUGHT, both worth knowing before you hit them:
--
-- 1. ADDING A MIGRATION FILE REQUIRES A REBUILD.
--    sqlx::migrate!("../db/migrations") embeds the directory into the binary
--    at COMPILE time. Dropping a new .sql file in and restarting does
--    nothing — the running binary still contains yesterday's set. `cargo
--    build` (or `cargo run`) re-embeds. If a new migration seems to be
--    ignored, this is why.
--
-- 2. "cached plan must not change result type" AFTER A VIEW CHANGES TYPE.
--    Postgres caches prepared-statement plans per CONNECTION. The API applies
--    migrations at startup using connections from a pool that then keeps
--    serving requests — so those connections hold plans built against the OLD
--    view and error out. A restart (fresh pool, fresh plans) clears it, and
--    that's exactly what a Kubernetes rolling deploy does for free. On the
--    laptop: stop and re-run once after a type-changing migration.
