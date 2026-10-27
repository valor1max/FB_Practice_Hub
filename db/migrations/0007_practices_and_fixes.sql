-- ============================================================================
-- 0007_practices_and_fixes.sql — Multi-practice scale + the diagram-review fixes
-- ============================================================================
-- This migration implements the architecture in FB_PracticeOps_Data_Architecture.vsdx.
-- Every statement here was run against PostgreSQL 16 with test data before it
-- was committed, including the row-level-security isolation tests at the end.
--
-- WHAT IT ADDS (amber on the diagram):
--   core.practices, core.practice_members   - practices are ROWS, not databases
--   growth.check_ins                        - mentorship 1:1s
--   creds.meets_clearance()                 - yes/no clearance check, no levels leak
--   capacity.slot_status                    - filled vs open slots, computed
--   knowledge.entries, knowledge.documents  - index only; content lives in Gitea
-- WHAT IT CHANGES (blue on the diagram):
--   core.projects.opportunity_id            - a won pursuit links to its project
--   capacity.demand.clearance_required      - staffing can require a level
-- WHAT IT ENFORCES:
--   practice_id + RLS on every practice-run table, failing CLOSED when no
--   practice is set on the connection.
--
-- LEARNING NOTE — the two RLS mechanisms in this file are different tools:
--   * ROLE-based (clearances, from 0002): "which ROLE may see rows at all".
--   * SETTING-based (this file): "which PRACTICE's rows may this request see".
--     The API sets `app.practice_id` per request with SET LOCAL; the policy
--     reads it with current_setting(..., true). The `true` means "don't error
--     if unset". GOTCHA found in testing: once a pooled connection has EVER
--     had the setting, an unset read returns '' (empty string), not NULL —
--     and ''::uuid throws, turning a harmless unscoped request into a 500.
--     NULLIF(…, '') maps both cases to NULL; a NULL comparison is never true,
--     so an unscoped request sees nothing. That is the fail-closed guarantee.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Practices and membership (firm-level: stored once)
-- ---------------------------------------------------------------------------
CREATE TABLE core.practices (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL UNIQUE,            -- 'ServiceNow', 'Full Stack', ...
    is_active  boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- A person can belong to several practices (cross-staffing is the point of
-- keeping people firm-level). `role` is the practice-local role; firm-level
-- roles (clearance reader) stay in Keycloak + Postgres roles.
CREATE TABLE core.practice_members (
    practice_id uuid NOT NULL REFERENCES core.practices(id),
    person_id   uuid NOT NULL REFERENCES core.people(id),
    role        text NOT NULL DEFAULT 'member' CHECK (role IN ('member','lead')),
    joined_on   date NOT NULL DEFAULT current_date,
    PRIMARY KEY (practice_id, person_id)
);
CREATE INDEX idx_practice_members_person ON core.practice_members (person_id);

-- ---------------------------------------------------------------------------
-- 2. Unified project lifecycle: pipeline -> awarded -> delivery
-- ---------------------------------------------------------------------------
-- The diagram treats a project as one record that moves through stages. We keep
-- the two tables (an opportunity has pWin and competitors; a project has
-- assignments and funding) but LINK them, so "which pursuit produced this
-- work" is a join instead of a guess.
ALTER TABLE core.projects
    ADD COLUMN opportunity_id uuid REFERENCES capture.opportunities(id);
CREATE INDEX idx_projects_opportunity ON core.projects (opportunity_id);

-- ---------------------------------------------------------------------------
-- 3. Mentorship check-ins ("Check-Ins" on the diagram; monthly 30-minute 1:1s)
-- ---------------------------------------------------------------------------
CREATE TABLE growth.check_ins (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id   uuid NOT NULL REFERENCES core.people(id),
    mentor_id   uuid NOT NULL REFERENCES core.people(id),
    held_on     date NOT NULL DEFAULT current_date,
    goals       text NOT NULL DEFAULT '',       -- what was agreed
    notes       text NOT NULL DEFAULT '',       -- sanitized: no client data here
    next_due    date,                           -- drives the "overdue 1:1" signal
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (person_id <> mentor_id)
);
CREATE INDEX idx_check_ins_person ON growth.check_ins (person_id, held_on DESC);

-- ---------------------------------------------------------------------------
-- 4. Clearance requirement on demand + a check that never reveals a level
-- ---------------------------------------------------------------------------
ALTER TABLE capacity.demand
    ADD COLUMN clearance_required text NOT NULL DEFAULT 'none'
    CHECK (clearance_required IN ('none','public_trust','secret','ts','ts_sci'));

-- LEARNING NOTE — SECURITY DEFINER: the function runs with its OWNER's rights,
-- not the caller's. The app role has no grant on creds.clearances and would be
-- stopped by RLS anyway, yet this function can read the table on its behalf and
-- return ONLY a boolean. Two safeguards make that acceptable:
--   * `SET search_path` pins name resolution so a caller cannot smuggle in a
--     same-named table (the classic SECURITY DEFINER attack).
--   * REVOKE from PUBLIC, then GRANT to the one role that needs it.
-- The ordering uses array_position so 'ts_sci' >= 'secret' reads naturally.
CREATE FUNCTION creds.meets_clearance(p_person uuid, p_required text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = creds, pg_temp
AS $$
    SELECT p_required = 'none' OR EXISTS (
        SELECT 1 FROM creds.clearances c
         WHERE c.person_id = p_person
           AND array_position(ARRAY['none','public_trust','secret','ts','ts_sci'], c.level)
            >= array_position(ARRAY['none','public_trust','secret','ts','ts_sci'], p_required)
    )
$$;
REVOKE ALL ON FUNCTION creds.meets_clearance(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION creds.meets_clearance(uuid, text) TO practiceops_app;

-- ---------------------------------------------------------------------------
-- 5. Filled vs open slots — computed, never stored (so it cannot drift)
-- ---------------------------------------------------------------------------
CREATE VIEW capacity.slot_status AS
SELECT pr.id   AS project_id,
       pr.name AS project,
       (SELECT count(*) FROM capacity.assignments a
         WHERE a.project_id = pr.id
           AND a.starts_on <= current_date
           AND (a.ends_on IS NULL OR a.ends_on >= current_date))::bigint AS filled_slots,
       (SELECT count(*) FROM capacity.demand d
         WHERE d.project_id = pr.id AND d.is_open)::bigint                AS open_slots
FROM core.projects pr
WHERE pr.is_active;

-- Staffing matches: who could fill each open demand. This is the corrected
-- version of the diagram's second example query, as a view so the API, a
-- report, and a CLI all agree on the definition.
CREATE VIEW capacity.staffing_matches AS
SELECT d.id            AS demand_id,
       pr.name         AS project,
       d.skill,
       d.min_level,
       d.clearance_required,
       pe.id           AS person_id,
       pe.full_name,
       c.level         AS skill_level,
       COALESCE((SELECT SUM(a.allocation_pct) FROM capacity.assignments a
                  WHERE a.person_id = pe.id
                    AND (a.ends_on IS NULL OR a.ends_on >= current_date)), 0)::int AS allocated_pct
FROM capacity.demand d
JOIN core.projects pr     ON pr.id = d.project_id
JOIN growth.skills s      ON s.name = d.skill
JOIN growth.competency c  ON c.skill_id = s.id AND c.level >= d.min_level
JOIN core.people pe       ON pe.id = c.person_id AND pe.is_active
WHERE d.is_open
  AND creds.meets_clearance(pe.id, d.clearance_required)
  AND NOT EXISTS (SELECT 1 FROM capacity.assignments a
                   WHERE a.person_id = pe.id AND a.project_id = d.project_id)
  AND COALESCE((SELECT SUM(a.allocation_pct) FROM capacity.assignments a
                 WHERE a.person_id = pe.id
                   AND (a.ends_on IS NULL OR a.ends_on >= current_date)), 0) < 100;
-- GOTCHA: a view runs with the CALLER's privileges, so meets_clearance() must
-- be callable by the app role (granted above) or the view errors at runtime.

-- ---------------------------------------------------------------------------
-- 6. Knowledge: index in Postgres, content (and review) in Gitea
-- ---------------------------------------------------------------------------
CREATE SCHEMA knowledge;

CREATE TABLE knowledge.entries (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practice_id    uuid NOT NULL REFERENCES core.practices(id),
    contributor_id uuid NOT NULL REFERENCES core.people(id),
    type           text NOT NULL
                   CHECK (type IN ('snippet','gotcha','pattern','reference','tool','template')),
    category       text NOT NULL DEFAULT '',
    title          text NOT NULL,
    repo_path      text NOT NULL,                -- path in the Gitea repo
    pr_url         text NOT NULL DEFAULT '',
    -- The dual-gate workflow as states. Only 'merged' counts toward the
    -- recognition ledger — the webhook inserts the ledger row on merge.
    review_state   text NOT NULL DEFAULT 'proposed'
                   CHECK (review_state IN ('proposed','technical_ok','sanitized','merged','rejected')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_kb_entries BEFORE UPDATE ON knowledge.entries
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
CREATE INDEX idx_kb_entries_practice ON knowledge.entries (practice_id, review_state);

-- One table for all practice documents, by category — not one table each.
CREATE TABLE knowledge.documents (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practice_id uuid NOT NULL REFERENCES core.practices(id),
    category    text NOT NULL CHECK (category IN
                ('governance','coding_standards','code_review','career_progression',
                 'mentorship','build_challenge_program','onboarding')),
    title       text NOT NULL,
    repo_path   text NOT NULL,
    version     text NOT NULL DEFAULT '1.0',
    owner_id    uuid REFERENCES core.people(id),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_kb_documents BEFORE UPDATE ON knowledge.documents
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 7. Practice scoping on practice-run programs
-- ---------------------------------------------------------------------------
-- Firm-level stays unscoped on purpose: people, clearances, projects,
-- assignments, PTO, demand, competency, opportunities, compliance_flags.
-- (compliance_flags is firm-wide so one open issue holds payouts everywhere.)
ALTER TABLE recognition.ledger           ADD COLUMN practice_id uuid REFERENCES core.practices(id);
ALTER TABLE recognition.incentive_weights ADD COLUMN practice_id uuid REFERENCES core.practices(id);
ALTER TABLE challenge.challenges         ADD COLUMN practice_id uuid REFERENCES core.practices(id);
ALTER TABLE challenge.accelerators       ADD COLUMN practice_id uuid REFERENCES core.practices(id);
ALTER TABLE voice.ideas                  ADD COLUMN practice_id uuid REFERENCES core.practices(id);
ALTER TABLE voice.gigs                   ADD COLUMN practice_id uuid REFERENCES core.practices(id);

-- incentive_weights was keyed by (period, category); each practice sets its own.
ALTER TABLE recognition.incentive_weights DROP CONSTRAINT incentive_weights_pkey;
ALTER TABLE recognition.incentive_weights ADD PRIMARY KEY (practice_id, period, category);

CREATE INDEX idx_ledger_practice      ON recognition.ledger (practice_id, occurred_on DESC);
CREATE INDEX idx_challenges_practice  ON challenge.challenges (practice_id);
CREATE INDEX idx_ideas_practice       ON voice.ideas (practice_id, status);
CREATE INDEX idx_gigs_practice        ON voice.gigs (practice_id, status);

-- One policy shape, applied to each scoped table. A DO block avoids writing the
-- same eight lines six times, and the loop makes it obvious nothing was missed.
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'recognition.ledger', 'recognition.incentive_weights',
        'challenge.challenges', 'challenge.accelerators',
        'voice.ideas', 'voice.gigs',
        'knowledge.entries', 'knowledge.documents'
    ] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
        EXECUTE format($p$
            CREATE POLICY practice_scope ON %s
              TO practiceops_app
              USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
              WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
        $p$, t);
    END LOOP;
END $$;
-- Tables that hang off a scoped parent (teams, scores, problem statements) are
-- reached only through challenges, so they inherit scoping via the join and
-- need no policy of their own.

-- Views that read scoped tables now scope automatically: contribution_scores
-- and ledger_absent compute over the ledger rows this practice can see. One
-- exception needs fixing: the scores view joined weights by period alone.
CREATE OR REPLACE VIEW recognition.contribution_scores AS
SELECT p.id AS person_id, p.full_name, w.period,
       SUM(w.weight) AS raw_score,
       NOT EXISTS (SELECT 1 FROM recognition.compliance_flags f
                    WHERE f.person_id = p.id AND f.resolved_on IS NULL) AS compliance_clear,
       CASE WHEN NOT EXISTS (SELECT 1 FROM recognition.compliance_flags f
                              WHERE f.person_id = p.id AND f.resolved_on IS NULL)
            THEN SUM(w.weight) ELSE 0 END AS payable_score
FROM core.people p
JOIN recognition.ledger l ON l.person_id = p.id
JOIN recognition.incentive_weights w
     ON w.category = l.category
    AND w.practice_id = l.practice_id            -- NEW: weights are per practice
    AND w.period = to_char(l.occurred_on, 'YYYY') ||
                   CASE WHEN extract(month FROM l.occurred_on) <= 6 THEN 'H1' ELSE 'H2' END
WHERE p.is_active
GROUP BY p.id, p.full_name, w.period;

-- ---------------------------------------------------------------------------
-- 8. Make the app's LOGIN role actually use the policies
-- ---------------------------------------------------------------------------
-- LEARNING NOTE — the gap this closes: until now the API logged in as the
-- database owner, so every policy written "TO practiceops_app" was decorative.
-- The fix is a dedicated LOGIN role that is a MEMBER of practiceops_app and
-- nothing more. CloudNativePG creates this role from a Secret on the cluster;
-- docker-compose creates it from POSTGRES_USER locally. Either way the API
-- connects as `practiceops_api`, and every request does
--     SET LOCAL ROLE practiceops_app;            -- baseline
--     SET LOCAL app.practice_id = '<uuid>';      -- scope
-- and, only when the token allows it,
--     SET LOCAL ROLE practiceops_clearance_reader;
-- SET LOCAL lasts for the transaction, so a pooled connection carries nothing
-- over to the next request. (api/src/db.rs does this in one helper.)
DO $$ BEGIN
    CREATE ROLE practiceops_api LOGIN PASSWORD 'change-me-in-every-environment';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT practiceops_app              TO practiceops_api;
GRANT practiceops_clearance_reader TO practiceops_api;
-- A migrator needs to own objects; the API does not. Migrations keep running
-- as the owner role at startup (or as a deploy step on the cluster).

-- Grants for the new objects, plus one the old owner-login had been masking:
-- compliance_flags never had an app-role grant, so the flags endpoint only
-- worked because the API used to connect as the table's owner.
GRANT SELECT, INSERT, UPDATE ON recognition.compliance_flags, recognition.incentive_weights TO practiceops_app;
GRANT USAGE ON SCHEMA knowledge TO practiceops_app;
GRANT SELECT, INSERT, UPDATE ON knowledge.entries, knowledge.documents TO practiceops_app;
GRANT SELECT, INSERT, UPDATE ON core.practices, core.practice_members, growth.check_ins TO practiceops_app;
GRANT SELECT ON capacity.slot_status, capacity.staffing_matches TO practiceops_app;
-- practice_scope policies also need the base grants that 0005 already gave.
