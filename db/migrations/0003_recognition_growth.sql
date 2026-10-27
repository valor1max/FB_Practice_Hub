-- ============================================================================
-- 0003_recognition_growth.sql — Recognition Ledger, Compliance Gate,
--                               Incentive Plan, Competency Matrix, Training
-- ============================================================================

-- ---------------------------------------------------------------------------
-- RECOGNITION LEDGER — append-only by construction.
-- ---------------------------------------------------------------------------
-- Your tracked categories, verbatim, as an enum:
CREATE TYPE recognition.category AS ENUM (
    'peer_kudos',            -- givers tracked via given_by
    'referral',              -- logged at submission, per your rule
    'team_support',          -- team-attributed support
    'kb_contribution',       -- accepted/merged entries only (fed by Gitea webhook)
    'community_contribution',-- public ServiceNow Community posts
    'customer_recognition',
    'competency_delta',      -- largest delta per half — juniors can win
    'help_channel_answer',   -- validated answers
    'streak'                 -- quiet reliability: clean timekeeping, zero findings, ...
);

CREATE TABLE recognition.ledger (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id    uuid NOT NULL REFERENCES core.people(id),
    category     recognition.category NOT NULL,
    occurred_on  date NOT NULL DEFAULT current_date,
    evidence_url text NOT NULL DEFAULT '',   -- link to PR, kudos message, CPARS note...
    source       text NOT NULL DEFAULT '',   -- 'gitea-webhook', 'manual', 'peer', ...
    given_by     uuid REFERENCES core.people(id),  -- kudos giver — you track givers too
    notes        text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now()
    -- Deliberately NO updated_at: ledger rows are immutable facts.
);
CREATE INDEX idx_ledger_person ON recognition.ledger (person_id, occurred_on);

-- APPEND-ONLY, ENFORCED BY THE DATABASE — "Managing Recognition" made structural.
-- LEARNING NOTE: privileges in Postgres are default-deny. We grant the app
-- role only SELECT and INSERT; there is simply no UPDATE or DELETE permission
-- to exploit, no matter what bug ships in the API. Corrections are modeled as
-- new rows (a 'correction' note referencing the bad row), like an accounting
-- journal — which is exactly what an audit-clean ledger should be.
GRANT USAGE ON SCHEMA recognition TO practiceops_app;
GRANT SELECT, INSERT ON recognition.ledger TO practiceops_app;
-- (Other schemas/tables get standard grants in 0005; the ledger is special
-- and gets ONLY these two, so we state it explicitly here.)

-- ---------------------------------------------------------------------------
-- COMPLIANCE GATE — "No award outruns a compliance problem."
-- ---------------------------------------------------------------------------
CREATE TABLE recognition.compliance_flags (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id   uuid NOT NULL REFERENCES core.people(id),
    issue       text NOT NULL,               -- 'timekeeping', 'security_finding', 'training_overdue'...
    opened_on   date NOT NULL DEFAULT current_date,
    resolved_on date,                        -- NULL = still open = payout gate CLOSED
    notes       text NOT NULL DEFAULT ''
);
CREATE INDEX idx_compliance_open
    ON recognition.compliance_flags (person_id) WHERE resolved_on IS NULL;
-- ^ A *partial index*: only indexes open flags, so the gate check is instant.

-- ---------------------------------------------------------------------------
-- INCENTIVE WEIGHTS — measurement priorities change; weights are data, not code.
-- ---------------------------------------------------------------------------
-- Per your rule: "No unified points economy, with measurement priorities
-- changing, because point systems get gamed." Weights live in a table keyed
-- by period, so each half/quarter can weight categories differently, and the
-- score is always recomputable for any past period from ledger + weights.
CREATE TABLE recognition.incentive_weights (
    period    text NOT NULL,                       -- '2026H2', '2027H1', ...
    category  recognition.category NOT NULL,
    weight    numeric(6,2) NOT NULL DEFAULT 1.0,
    PRIMARY KEY (period, category)
);

-- The contribution score itself is a VIEW (0005_views.sql), not stored state:
-- ledger x weights x compliance gate, computed on demand. Nothing to drift.

-- ---------------------------------------------------------------------------
-- GROWTH: COMPETENCY MATRIX (0–4) with SPOF detection
-- ---------------------------------------------------------------------------
CREATE TABLE growth.skills (
    id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name     text NOT NULL UNIQUE,      -- 'Flow Designer', 'ITOM', 'UI Builder', 'AWS', ...
    domain   text NOT NULL DEFAULT '',  -- grouping: 'servicenow', 'cloud', 'security', 'delivery'
    -- Ties the matrix to the cert catalog so the suggestion engine can say
    -- "gap in X + business driver Y => suggest cert Z".
    related_cert_id uuid REFERENCES creds.cert_catalog(id)
);

CREATE TABLE growth.competency (
    person_id   uuid NOT NULL REFERENCES core.people(id),
    skill_id    uuid NOT NULL REFERENCES growth.skills(id),
    level       int  NOT NULL CHECK (level BETWEEN 0 AND 4),
    assessed_on date NOT NULL DEFAULT current_date,
    -- Updated *with* people, never surveillance — the app enforces that
    -- assessments are entered in 1:1s; the schema just records who agreed.
    assessed_with_person boolean NOT NULL DEFAULT true,
    PRIMARY KEY (person_id, skill_id)
);

-- Competency HISTORY — needed for "largest competency delta per half".
-- A trigger snapshots every change so deltas are computable per period.
CREATE TABLE growth.competency_history (
    person_id   uuid NOT NULL,
    skill_id    uuid NOT NULL,
    level       int  NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION growth.snapshot_competency() RETURNS trigger AS $$
BEGIN
    INSERT INTO growth.competency_history (person_id, skill_id, level)
    VALUES (NEW.person_id, NEW.skill_id, NEW.level);
    RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER competency_snapshot
    AFTER INSERT OR UPDATE ON growth.competency
    FOR EACH ROW EXECUTE FUNCTION growth.snapshot_competency();

-- Training topics sourced from actual problems (gotcha log + polls):
CREATE TABLE growth.training_topics (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title      text NOT NULL,
    source     text NOT NULL DEFAULT 'gotcha_log'
               CHECK (source IN ('gotcha_log','poll','pipeline_need','manual')),
    source_url text NOT NULL DEFAULT '',       -- e.g., link to the Gitea gotcha entry
    status     text NOT NULL DEFAULT 'proposed'
               CHECK (status IN ('proposed','scheduled','delivered','retired')),
    scheduled_for date,
    created_at timestamptz NOT NULL DEFAULT now()
);
