-- ============================================================================
-- 0014_study_log.sql — study sessions toward a cert (training capstone)
-- ============================================================================
-- Practitioners log time spent studying, optionally toward a cert in the
-- catalog. Practice-run data: each session belongs to the practice it was
-- logged in, isolated by the same practice_scope policy as 0007. History is
-- append-only (no UPDATE/DELETE grant), like the recognition ledger.

CREATE TABLE growth.study_sessions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practice_id uuid NOT NULL REFERENCES core.practices(id),
    person_id   uuid NOT NULL REFERENCES core.people(id),
    cert_id     uuid REFERENCES creds.cert_catalog(id),
    studied_on  date NOT NULL DEFAULT current_date,
    minutes     int  NOT NULL CHECK (minutes BETWEEN 1 AND 600),
    notes       text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_study_sessions_practice ON growth.study_sessions (practice_id, studied_on DESC);
CREATE INDEX idx_study_sessions_person   ON growth.study_sessions (person_id);

ALTER TABLE growth.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth.study_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_scope ON growth.study_sessions
  TO practiceops_app
  USING      (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid)
  WITH CHECK (practice_id = NULLIF(current_setting('app.practice_id', true), '')::uuid);

GRANT SELECT, INSERT ON growth.study_sessions TO practiceops_app;
