-- ============================================================================
-- 0012 — the parts of the design brief that had no tables yet.
-- ============================================================================
--   1. Career pathways beyond ServiceNow (cloud/DevSecOps, security, EA,
--      delivery leadership, AI), each a ladder of certs and skill levels tied
--      to a business driver.
--   2. A firm calendar of holidays, change (CR) windows and shutdowns, and a
--      coverage-gap view that knows about them.
--   3. Gap match that requires the right cert, not just skill and clearance.
--   4. The knowledge library's two review gates, enforced in the database,
--      with a merged entry writing its own recognition-ledger row.
--   5. Peer review as coaching against the practice's coding standards.
--   6. Culture events: tech talks, cert study groups, office hours.
--
-- As in 0011, tables created here state their own grants.

-- ---------------------------------------------------------------------------
-- 1. Pathways (firm-level: the same paths for every practice)
-- ---------------------------------------------------------------------------
-- The purpose is retention: show ServiceNow people where the work can take
-- them, so the fear of vendor lock-in has an answer on the page.
CREATE TABLE growth.pathways (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    key         text NOT NULL UNIQUE,              -- 'cloud_devsecops'
    name        text NOT NULL,
    summary     text NOT NULL DEFAULT '',
    sort_order  int  NOT NULL DEFAULT 0
);

-- A step is met by holding a cert OR by reaching a skill level (or both, if
-- both are set). business_driver says why the firm wants this step.
CREATE TABLE growth.pathway_steps (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pathway_id      uuid NOT NULL REFERENCES growth.pathways(id),
    step_no         int  NOT NULL CHECK (step_no > 0),
    title           text NOT NULL,
    cert_id         uuid REFERENCES creds.cert_catalog(id),
    skill_id        uuid REFERENCES growth.skills(id),
    min_level       int  CHECK (min_level BETWEEN 0 AND 4),
    business_driver text NOT NULL DEFAULT '',
    UNIQUE (pathway_id, step_no),
    CHECK (cert_id IS NOT NULL OR skill_id IS NOT NULL),
    CHECK ((skill_id IS NULL) = (min_level IS NULL))
);

-- Who is on which path. Chosen together in a 1:1, like competency levels.
CREATE TABLE growth.person_pathways (
    person_id  uuid NOT NULL REFERENCES core.people(id),
    pathway_id uuid NOT NULL REFERENCES growth.pathways(id),
    is_primary boolean NOT NULL DEFAULT true,
    chosen_on  date NOT NULL DEFAULT current_date,
    PRIMARY KEY (person_id, pathway_id)
);

-- Progress is computed, never stored: a step is done when the person holds
-- the cert (current, expiring or delta count; expired does not) and/or has
-- the skill level. The first step not done is the person's next step.
CREATE VIEW growth.pathway_progress AS
SELECT pp.person_id,
       pp.pathway_id,
       pw.name                AS pathway,
       pp.is_primary,
       st.id                  AS step_id,
       st.step_no,
       st.title,
       st.business_driver,
       cc.name                AS cert,
       sk.name                AS skill,
       st.min_level,
       (st.cert_id IS NULL OR EXISTS (
            SELECT 1 FROM creds.person_certs pc
             WHERE pc.person_id = pp.person_id AND pc.cert_id = st.cert_id
               AND pc.status IN ('current','expiring','delta')))
       AND
       (st.skill_id IS NULL OR EXISTS (
            SELECT 1 FROM growth.competency c
             WHERE c.person_id = pp.person_id AND c.skill_id = st.skill_id
               AND c.level >= st.min_level))  AS is_done,
       (SELECT pc.status::text FROM creds.person_certs pc
         WHERE pc.person_id = pp.person_id AND pc.cert_id = st.cert_id) AS cert_status,
       (SELECT c.level FROM growth.competency c
         WHERE c.person_id = pp.person_id AND c.skill_id = st.skill_id) AS skill_level
FROM growth.person_pathways pp
JOIN growth.pathways pw      ON pw.id = pp.pathway_id
JOIN growth.pathway_steps st ON st.pathway_id = pp.pathway_id
LEFT JOIN creds.cert_catalog cc ON cc.id = st.cert_id
LEFT JOIN growth.skills sk      ON sk.id = st.skill_id;

GRANT SELECT ON growth.pathways, growth.pathway_steps, growth.pathway_progress TO practiceops_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON growth.person_pathways TO practiceops_app;
-- training_topics (0003) never had an API; it gets one now, fed partly by
-- the peer-review trend below.
GRANT SELECT, INSERT, UPDATE ON growth.training_topics TO practiceops_app;

-- ---------------------------------------------------------------------------
-- 2. Calendar windows and coverage gaps that know about them
-- ---------------------------------------------------------------------------
--   holiday       : the firm is off. Absence is expected, not a gap.
--   shutdown      : a facility or customer shutdown. Same as a holiday.
--   change_window : a CR/deployment window. Every assigned person is needed,
--                   so ANY absence is a gap — and a change window that lands
--                   on a holiday or shutdown is a gap by itself.
-- project_id NULL means the window applies to every project.
CREATE TABLE capacity.calendar_windows (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL CHECK (length(btrim(name)) > 0),
    kind       text NOT NULL CHECK (kind IN ('holiday','shutdown','change_window')),
    starts_on  date NOT NULL,
    ends_on    date NOT NULL,
    project_id uuid REFERENCES core.projects(id),
    notes      text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_on >= starts_on)
);
CREATE INDEX idx_calendar_windows ON capacity.calendar_windows (starts_on, ends_on);
GRANT SELECT, INSERT, DELETE ON capacity.calendar_windows TO practiceops_app;

-- Same first four columns as before (project, day, assigned, present), so
-- existing callers keep working; reason and window_name are new.
DROP VIEW IF EXISTS capacity.coverage_gaps;
CREATE VIEW capacity.coverage_gaps AS
WITH days AS (
    SELECT d::date AS day
    FROM generate_series(current_date, current_date + 120, interval '1 day') AS d
),
pto_days AS (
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
    JOIN days d ON a.starts_on <= d.day AND (a.ends_on IS NULL OR a.ends_on >= d.day)
    LEFT JOIN pto_days pd ON pd.person_id = a.person_id AND pd.day = d.day
    GROUP BY a.project_id, d.day
),
marked AS (
    SELECT s.*,
           (SELECT w.name FROM capacity.calendar_windows w
             WHERE w.kind = 'change_window' AND s.day BETWEEN w.starts_on AND w.ends_on
               AND (w.project_id IS NULL OR w.project_id = s.project_id)
             ORDER BY w.starts_on LIMIT 1) AS change_window,
           (SELECT w.name FROM capacity.calendar_windows w
             WHERE w.kind IN ('holiday','shutdown') AND s.day BETWEEN w.starts_on AND w.ends_on
               AND (w.project_id IS NULL OR w.project_id = s.project_id)
             ORDER BY w.starts_on LIMIT 1) AS day_off
    FROM staffing s
)
SELECT pr.name AS project, m.day, m.assigned, m.present,
       CASE
         WHEN m.change_window IS NOT NULL AND m.day_off IS NOT NULL THEN 'change_window_on_day_off'
         WHEN m.change_window IS NOT NULL                          THEN 'change_window'
         ELSE 'pto'
       END::text AS reason,
       COALESCE(m.change_window, m.day_off, '')::text AS window_name
FROM marked m
JOIN core.projects pr ON pr.id = m.project_id
WHERE CASE
        -- A CR window on a day off is a gap no matter who is in.
        WHEN m.change_window IS NOT NULL AND m.day_off IS NOT NULL THEN true
        -- A CR window needs everyone.
        WHEN m.change_window IS NOT NULL THEN m.present < m.assigned
        -- Holidays and shutdowns: absence is expected.
        WHEN m.day_off IS NOT NULL THEN false
        ELSE m.present::numeric < m.assigned * 0.6
      END
ORDER BY m.day;
GRANT SELECT ON capacity.coverage_gaps TO practiceops_app;

-- ---------------------------------------------------------------------------
-- 3. Gap match: cert + clearance + skill + utilization
-- ---------------------------------------------------------------------------
ALTER TABLE capacity.demand ADD COLUMN required_cert_id uuid REFERENCES creds.cert_catalog(id);

-- Same leading columns as 0007's view; the cert rule and headroom are new.
-- `fits` = the person's free capacity covers the slot's allocation.
CREATE OR REPLACE VIEW capacity.staffing_matches AS
SELECT d.id            AS demand_id,
       pr.name         AS project,
       d.skill,
       d.min_level,
       d.clearance_required,
       pe.id           AS person_id,
       pe.full_name,
       c.level         AS skill_level,
       load.pct        AS allocated_pct,
       cc.name         AS required_cert,
       d.allocation_pct AS needed_pct,
       (100 - load.pct) >= d.allocation_pct AS fits
FROM capacity.demand d
JOIN core.projects pr     ON pr.id = d.project_id
JOIN growth.skills s      ON s.name = d.skill
JOIN growth.competency c  ON c.skill_id = s.id AND c.level >= d.min_level
JOIN core.people pe       ON pe.id = c.person_id AND pe.is_active
LEFT JOIN creds.cert_catalog cc ON cc.id = d.required_cert_id
CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(a.allocation_pct), 0)::int AS pct
      FROM capacity.assignments a
     WHERE a.person_id = pe.id
       AND a.starts_on <= current_date
       AND (a.ends_on IS NULL OR a.ends_on >= current_date)
) load
WHERE d.is_open
  AND creds.meets_clearance(pe.id, d.clearance_required)
  AND (d.required_cert_id IS NULL OR EXISTS (
        SELECT 1 FROM creds.person_certs pc
         WHERE pc.person_id = pe.id AND pc.cert_id = d.required_cert_id
           AND pc.status IN ('current','expiring','delta')))
  AND NOT EXISTS (SELECT 1 FROM capacity.assignments a
                   WHERE a.person_id = pe.id AND a.project_id = d.project_id)
  AND load.pct < 100;

-- ---------------------------------------------------------------------------
-- 4. Knowledge library: the two review gates, enforced where the data lives
-- ---------------------------------------------------------------------------
--   proposed -> technical_ok -> sanitized -> merged
--   any open state -> rejected;  merged and rejected are final.
-- Enforced by a trigger so the Gitea webhook, the console and pgAdmin all
-- obey the same order: no entry reaches the library unsanitized.
-- On merge the trigger writes the kb_contribution ledger row, which is what
-- "accepted/merged only" in the recognition rules means.
CREATE OR REPLACE FUNCTION knowledge.enforce_review_gates() RETURNS trigger AS $$
BEGIN
    IF NEW.review_state = OLD.review_state THEN
        RETURN NEW;
    END IF;
    IF NOT (
        (OLD.review_state = 'proposed'     AND NEW.review_state IN ('technical_ok','rejected')) OR
        (OLD.review_state = 'technical_ok' AND NEW.review_state IN ('sanitized','rejected')) OR
        (OLD.review_state = 'sanitized'    AND NEW.review_state IN ('merged','rejected'))
    ) THEN
        RAISE EXCEPTION 'an entry in % cannot move to %', OLD.review_state, NEW.review_state
              USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.review_state = 'merged' THEN
        INSERT INTO recognition.ledger
               (person_id, category, evidence_url, source, notes, practice_id)
        VALUES (NEW.contributor_id, 'kb_contribution', NEW.pr_url, 'kb-merge',
                NEW.title, NEW.practice_id);
    END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER review_gates BEFORE UPDATE OF review_state ON knowledge.entries
    FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_review_gates();

-- ---------------------------------------------------------------------------
-- 5. Peer review as coaching
-- ---------------------------------------------------------------------------
-- A record of what a reviewer coached on, against the practice's standards:
--   oob_first           out-of-the-box first, customize last
--   no_hardcoded_sys_ids
--   async_client        async-only client code (no synchronous GlideAjax)
--   script_includes     logic in Script Includes, not sprawled across rules
--   sanitized_logging   no client data in logs
-- DELIBERATELY not a scorecard: nothing here feeds the incentive score or a
-- compliance flag. The trend view tells the lead what to teach next.
CREATE TABLE knowledge.peer_reviews (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practice_id   uuid NOT NULL REFERENCES core.practices(id),
    author_id     uuid NOT NULL REFERENCES core.people(id),
    reviewer_id   uuid NOT NULL REFERENCES core.people(id),
    pr_url        text NOT NULL DEFAULT '',
    reviewed_on   date NOT NULL DEFAULT current_date,
    standards     text[] NOT NULL DEFAULT '{}'
                  CHECK (standards <@ ARRAY['oob_first','no_hardcoded_sys_ids','async_client',
                                            'script_includes','sanitized_logging']::text[]),
    coaching_note text NOT NULL DEFAULT '',
    followed_up   boolean NOT NULL DEFAULT false,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (author_id <> reviewer_id)
);
CREATE INDEX idx_peer_reviews ON knowledge.peer_reviews (practice_id, reviewed_on DESC);
ALTER TABLE knowledge.peer_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge.peer_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_scope ON knowledge.peer_reviews
  TO practiceops_app
  USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
  WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON knowledge.peer_reviews TO practiceops_app;

-- ---------------------------------------------------------------------------
-- 6. Culture events
-- ---------------------------------------------------------------------------
CREATE SCHEMA culture;
CREATE TABLE culture.events (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practice_id uuid NOT NULL REFERENCES core.practices(id),
    kind        text NOT NULL CHECK (kind IN ('tech_talk','study_group','office_hours')),
    title       text NOT NULL CHECK (length(btrim(title)) > 0),
    host_id     uuid REFERENCES core.people(id),
    held_on     date NOT NULL,
    cert_id     uuid REFERENCES creds.cert_catalog(id),   -- what a study group studies for
    topic_id    uuid REFERENCES growth.training_topics(id), -- the topic a talk delivers
    notes       text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_culture_events ON culture.events (practice_id, held_on DESC);
ALTER TABLE culture.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE culture.events FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_scope ON culture.events
  TO practiceops_app
  USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
  WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid);

-- Attendance hangs off an event, so it is reached only through a scoped
-- event (the same pattern as challenge teams).
CREATE TABLE culture.attendance (
    event_id  uuid NOT NULL REFERENCES culture.events(id),
    person_id uuid NOT NULL REFERENCES core.people(id),
    PRIMARY KEY (event_id, person_id)
);
GRANT USAGE ON SCHEMA culture TO practiceops_app;
GRANT SELECT, INSERT, UPDATE ON culture.events TO practiceops_app;
GRANT SELECT, INSERT, DELETE ON culture.attendance TO practiceops_app;
