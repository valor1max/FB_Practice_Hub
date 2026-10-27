-- ============================================================================
-- 0005_views_grants.sql — Cross-module intelligence as VIEWS, plus grants.
-- ============================================================================
-- LEARNING NOTE — why views are the payoff of the modular monolith:
-- Every "smart" feature in your spec is a JOIN across modules. Because all
-- modules share one database, each feature below is a view (a saved query),
-- not an integration project. Views recompute from source truth on every
-- read — nothing to sync, nothing to drift. If one ever gets slow, promote
-- it to a MATERIALIZED VIEW refreshed by the nightly CronJob; the consumers
-- don't change. That upgrade path IS the scale-up story for reads.

-- ---------------------------------------------------------------------------
-- Incentive contribution score  =  ledger × period weights × compliance gate
-- ---------------------------------------------------------------------------
CREATE VIEW recognition.contribution_scores AS
SELECT
    p.id                AS person_id,
    p.full_name,
    w.period,
    -- Weighted sum of this person's ledger entries for the period.
    SUM(w.weight)       AS raw_score,
    -- THE COMPLIANCE GATE as a WHERE-less boolean: any open flag zeroes payout.
    NOT EXISTS (
        SELECT 1 FROM recognition.compliance_flags f
        WHERE f.person_id = p.id AND f.resolved_on IS NULL
    )                   AS compliance_clear,
    CASE WHEN NOT EXISTS (
        SELECT 1 FROM recognition.compliance_flags f
        WHERE f.person_id = p.id AND f.resolved_on IS NULL
    ) THEN SUM(w.weight) ELSE 0 END AS payable_score
FROM core.people p
JOIN recognition.ledger l ON l.person_id = p.id
JOIN recognition.incentive_weights w
     ON w.category = l.category
    -- Map an occurrence date to its half-year period label, e.g. '2026H2'.
    AND w.period = to_char(l.occurred_on, 'YYYY') ||
                   CASE WHEN extract(month FROM l.occurred_on) <= 6 THEN 'H1' ELSE 'H2' END
WHERE p.is_active
GROUP BY p.id, p.full_name, w.period;

-- Quarterly visibility review: "who ISN'T in the ledger" — performance is
-- often a visibility problem. One LEFT JOIN answers it.
CREATE VIEW recognition.ledger_absent AS
SELECT p.id, p.full_name, p.seniority
FROM core.people p
LEFT JOIN recognition.ledger l
       ON l.person_id = p.id
      AND l.occurred_on >= date_trunc('quarter', current_date)
WHERE p.is_active AND l.id IS NULL;

-- ---------------------------------------------------------------------------
-- SPOF flags: skills where exactly ONE active person is at level >= 3.
-- ---------------------------------------------------------------------------
CREATE VIEW growth.spof_flags AS
SELECT s.id AS skill_id, s.name AS skill, s.domain,
       MIN(p.full_name) AS sole_expert          -- the one person (min of a 1-row set)
FROM growth.skills s
JOIN growth.competency c ON c.skill_id = s.id AND c.level >= 3
JOIN core.people p       ON p.id = c.person_id AND p.is_active
GROUP BY s.id, s.name, s.domain
HAVING COUNT(*) = 1;

-- Largest competency delta per half — computed from history snapshots so
-- juniors' growth is visible and awardable, not just seniors' altitude.
-- LEARNING NOTE — this view was originally written as a "clever" one-pass
-- window-function-inside-aggregate query, which Postgres rightly rejects
-- (aggregates cannot contain window calls). The fix is the general lesson:
-- when a query gets subtle, decompose it into named CTE steps. Each CTE
-- below is independently testable with a bare SELECT — debuggability you
-- simply don't get from a one-liner.
CREATE VIEW growth.competency_deltas AS
WITH snapshots AS (
    -- Step 1: tag every history row with its half-year period label.
    SELECT person_id, skill_id, level, recorded_at,
           to_char(recorded_at, 'YYYY') ||
             CASE WHEN extract(month FROM recorded_at) <= 6 THEN 'H1' ELSE 'H2' END AS period
    FROM growth.competency_history
),
first_last AS (
    -- Step 2: per (person, skill, period), the earliest and latest level.
    -- DISTINCT ON is the Postgres idiom for "one row per group, by order";
    -- we use ordered aggregates instead so first and last come in one pass:
    SELECT person_id, skill_id, period,
           (array_agg(level ORDER BY recorded_at ASC ))[1] AS first_level,
           (array_agg(level ORDER BY recorded_at DESC))[1] AS last_level
    FROM snapshots
    GROUP BY person_id, skill_id, period
)
-- Step 3: a person's delta for the period = total growth across skills.
SELECT fl.person_id, p.full_name, fl.period,
       SUM(fl.last_level - fl.first_level) AS delta
FROM first_last fl
JOIN core.people p ON p.id = fl.person_id AND p.is_active
GROUP BY fl.person_id, p.full_name, fl.period;

-- ---------------------------------------------------------------------------
-- Coverage gaps: teams whose staffing dips below floor during PTO clusters.
-- ---------------------------------------------------------------------------
-- For each project and each PTO day-window, compare assigned-and-present
-- headcount to a floor (here: 60% of assigned headcount, tune as data, not code).
CREATE VIEW capacity.coverage_gaps AS
WITH pto_days AS (
    -- Explode PTO ranges into individual dates within the next 120 days.
    SELECT pt.person_id, d::date AS day
    FROM capacity.pto pt,
         generate_series(pt.starts_on, pt.ends_on, interval '1 day') AS d
    WHERE pt.ends_on >= current_date
      AND pt.starts_on <= current_date + 120
),
staffing AS (
    SELECT a.project_id, d.day,
           COUNT(*) AS assigned,
           COUNT(*) FILTER (WHERE pd.person_id IS NULL) AS present
    FROM capacity.assignments a
    CROSS JOIN generate_series(current_date, current_date + 120, interval '1 day') AS d(day)
    LEFT JOIN pto_days pd ON pd.person_id = a.person_id AND pd.day = d.day
    WHERE a.starts_on <= d.day AND (a.ends_on IS NULL OR a.ends_on >= d.day)
    GROUP BY a.project_id, d.day
)
SELECT pr.name AS project, s.day, s.assigned, s.present
FROM staffing s
JOIN core.projects pr ON pr.id = s.project_id
WHERE s.present::numeric < s.assigned * 0.6      -- the coverage floor
ORDER BY s.day;

-- ---------------------------------------------------------------------------
-- Claw-out finder: on-vehicle opportunities entering their recompete window.
-- ---------------------------------------------------------------------------
CREATE VIEW capture.clawout_candidates AS
SELECT o.id, o.name, o.agency, o.vehicle, o.current_prime,
       o.recompete_on, o.est_value, o.pwin_pct
FROM capture.opportunities o
WHERE o.on_vehicle
  AND o.stage IN ('watch','shaping')
  AND o.recompete_on IS NOT NULL
  AND o.recompete_on <= current_date + interval '18 months'  -- capture starts 12–18mo out
ORDER BY o.recompete_on;

-- Build Challenge weighted totals: your 30/25/25/20 rubric applied at read
-- time over per-judge raw scores (each 0–10), averaged across judges.
CREATE VIEW challenge.weighted_scores AS
SELECT t.id AS team_id, t.name AS team,
       ROUND(AVG(s.mission)     * 3.0
           + AVG(s.technical)   * 2.5
           + AVG(s.demo_impact) * 2.5
           + AVG(s.reusability) * 2.0, 1) AS weighted_total   -- max 100
FROM challenge.teams t
JOIN challenge.scores s ON s.team_id = t.id
GROUP BY t.id, t.name;

-- ---------------------------------------------------------------------------
-- GRANTS — default-deny, then open exactly what the app needs.
-- ---------------------------------------------------------------------------
-- The API connects as a login role that inherits practiceops_app, and
-- escalates to practiceops_clearance_reader per-request via SET LOCAL ROLE
-- only when the caller's Keycloak token carries the clearance-reader role.
GRANT USAGE ON SCHEMA core, creds, capacity, growth, challenge, voice, capture
    TO practiceops_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA
    core, capacity, growth, challenge, voice, capture TO practiceops_app;
GRANT SELECT, INSERT, UPDATE ON creds.cert_catalog, creds.person_certs TO practiceops_app;
-- Note what is ABSENT: DELETE nearly everywhere (soft-delete instead),
-- UPDATE/DELETE on recognition.ledger (append-only, granted in 0003), and
-- any grant on creds.clearances for practiceops_app (RLS + no grant = dark).
GRANT USAGE ON SCHEMA creds, recognition TO practiceops_clearance_reader;
GRANT SELECT, INSERT, UPDATE ON creds.clearances TO practiceops_clearance_reader;
GRANT SELECT ON recognition.contribution_scores, recognition.ledger_absent,
               growth.spof_flags, capacity.coverage_gaps,
               capture.clawout_candidates, challenge.weighted_scores
    TO practiceops_app;
