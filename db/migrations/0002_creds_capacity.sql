-- ============================================================================
-- 0002_creds_capacity.sql — Credentials (certs + clearances) and Capacity/Time
-- ============================================================================

-- ---------------------------------------------------------------------------
-- CERTIFICATIONS
-- ---------------------------------------------------------------------------
-- Your exact status vocabulary, as an enum. 'delta' = a version-behind cert
-- (e.g., certified on an older release), matching your delta/expiry flags.
CREATE TYPE creds.cert_status AS ENUM
    ('current', 'delta', 'expiring', 'expired', 'in_progress', 'interested', 'suggested');

-- The multi-vendor catalog: the ServiceNow ladder, Security+/CySA+ (8140),
-- cloud/GovCloud, ITIL 4, AI literacy, etc. Seeded by you; referenced by
-- person_certs and by the Growth module's suggestion engine.
CREATE TABLE creds.cert_catalog (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor        text NOT NULL,                  -- 'ServiceNow', 'CompTIA', 'AWS', ...
    name          text NOT NULL,                  -- 'CSA', 'CAD', 'Security+', ...
    ladder_stage  int,                            -- ordering within a vendor ladder (CSA=1, CAD=2, ...)
    -- Which business driver this cert serves — lets the suggestion engine
    -- prefer certs tied to live pipeline needs, per your training plan.
    business_driver text NOT NULL DEFAULT '',
    valid_months  int,                            -- typical validity; NULL = doesn't expire
    UNIQUE (vendor, name)
);

CREATE TABLE creds.person_certs (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id   uuid NOT NULL REFERENCES core.people(id),
    cert_id     uuid NOT NULL REFERENCES creds.cert_catalog(id),
    status      creds.cert_status NOT NULL,
    earned_on   date,
    expires_on  date,
    notes       text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    -- One row per (person, cert): the row's status *is* the current state.
    -- Status history, if you later want it, becomes an audit table — don't
    -- complicate v1 for it.
    UNIQUE (person_id, cert_id)
);
CREATE TRIGGER touch_person_certs BEFORE UPDATE ON creds.person_certs
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

-- LEARNING NOTE — where does 'expiring' get set? Not by application code
-- remembering to check: a scheduled job (Kubernetes CronJob calling the API,
-- or pg_cron later) runs this idempotent statement nightly:
--   UPDATE creds.person_certs SET status='expiring'
--    WHERE status='current' AND expires_on IS NOT NULL
--      AND expires_on < current_date + interval '90 days';
--   UPDATE creds.person_certs SET status='expired'
--    WHERE status IN ('current','expiring') AND expires_on < current_date;
-- Keeping state transitions in one nightly job makes them auditable and easy
-- to reason about — a pattern worth stealing for every "time flips a flag"
-- requirement in the system.

-- ---------------------------------------------------------------------------
-- CLEARANCES — the most sensitive table in the platform.
-- ---------------------------------------------------------------------------
CREATE TABLE creds.clearances (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id            uuid NOT NULL REFERENCES core.people(id) UNIQUE,
    level                text NOT NULL
                         CHECK (level IN ('none','public_trust','secret','ts','ts_sci')),
    has_poly             boolean NOT NULL DEFAULT false,
    investigation_date   date,
    reinvestigation_due  date,     -- so you never lose a billable body to an expired investigation
    facility_access      text[] NOT NULL DEFAULT '{}',  -- Postgres arrays: list of site codes
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_clearances BEFORE UPDATE ON creds.clearances
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

-- ROW-LEVEL SECURITY (RLS) — defense in depth for clearance data.
-- LEARNING NOTE: RLS makes the *database* filter rows per connection role,
-- so even a bug in the API (or a future second app) cannot leak clearance
-- rows to a connection that lacks the clearance_reader role. The API sets
-- the role per request based on the caller's Keycloak roles:
--   SET LOCAL ROLE practiceops_clearance_reader;   -- inside the transaction
-- 'FORCE' applies RLS even to the table owner — no accidental bypass.
ALTER TABLE creds.clearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE creds.clearances FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
    CREATE ROLE practiceops_app NOLOGIN;                -- baseline app role
    CREATE ROLE practiceops_clearance_reader NOLOGIN;   -- elevated: may read clearances
EXCEPTION WHEN duplicate_object THEN NULL;              -- idempotent re-runs
END $$;

-- Policy: only the elevated role sees rows. (Writes go through the same gate.)
CREATE POLICY clearance_read ON creds.clearances
    FOR ALL TO practiceops_clearance_reader USING (true) WITH CHECK (true);
-- No policy exists for practiceops_app => it sees zero rows. RLS is
-- default-deny once enabled: no policy, no access. That's the whole trick.

-- ---------------------------------------------------------------------------
-- CAPACITY & TIME
-- ---------------------------------------------------------------------------
-- Assignments: who is on what, at what allocation, for what window.
-- Utilization = sum of allocation_pct across active assignments.
CREATE TABLE capacity.assignments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id      uuid NOT NULL REFERENCES core.people(id),
    project_id     uuid NOT NULL REFERENCES core.projects(id),
    allocation_pct int  NOT NULL CHECK (allocation_pct BETWEEN 1 AND 100),
    starts_on      date NOT NULL,
    ends_on        date,                       -- NULL = open-ended
    role_on_project text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
CREATE TRIGGER touch_assignments BEFORE UPDATE ON capacity.assignments
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
CREATE INDEX idx_assignments_person  ON capacity.assignments (person_id, starts_on);
CREATE INDEX idx_assignments_project ON capacity.assignments (project_id);

-- Unified PTO tracker. Coverage-gap detection is a view over this + assignments
-- (see 0005_views.sql) — the data model stays dumb; intelligence lives in queries.
CREATE TABLE capacity.pto (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id  uuid NOT NULL REFERENCES core.people(id),
    starts_on  date NOT NULL,
    ends_on    date NOT NULL,
    kind       text NOT NULL DEFAULT 'pto'
               CHECK (kind IN ('pto','holiday','training','surge_recovery','other')),
    notes      text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_on >= starts_on)
);
CREATE INDEX idx_pto_window ON capacity.pto (starts_on, ends_on);

-- Surge demand board: a project needs N% of a skill for a window. The surge
-- match query joins this against growth.competency + creds.clearances +
-- availability — exactly your "personnel surging based on team demand against
-- developer availability, skills, and clearance/facility access."
CREATE TABLE capacity.demand (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id   uuid NOT NULL REFERENCES core.projects(id),
    skill        text NOT NULL,               -- matches growth.competency.skill
    min_level    int  NOT NULL DEFAULT 2 CHECK (min_level BETWEEN 0 AND 4),
    needed_from  date NOT NULL,
    needed_to    date,
    allocation_pct int NOT NULL DEFAULT 100 CHECK (allocation_pct BETWEEN 1 AND 100),
    is_open      boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now()
);
