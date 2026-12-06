-- ============================================================================
-- 0011 — pursuit comments, pursuit staffing, saved reports.
-- ============================================================================
-- Tables created after 0005 don't inherit its "ON ALL TABLES IN SCHEMA"
-- grants (that statement covers only tables that existed when it ran), so
-- every table here states its own grants, and they are deliberately narrow.

-- ---------------------------------------------------------------------------
-- 1. Comments on a pursuit: a dated thread, APPEND-ONLY.
-- ---------------------------------------------------------------------------
-- The pursuit's `notes` column (0004) is the current summary anyone can
-- rewrite. Comments are the history: who said what, when. No UPDATE grant,
-- so a comment can't be quietly reworded after the fact.
CREATE TABLE capture.opportunity_comments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id uuid NOT NULL REFERENCES capture.opportunities(id),
    author_email   text NOT NULL,               -- from the caller's token
    body           text NOT NULL CHECK (length(btrim(body)) > 0),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_opp_comments ON capture.opportunity_comments (opportunity_id, created_at DESC);
GRANT SELECT, INSERT ON capture.opportunity_comments TO practiceops_app;

-- ---------------------------------------------------------------------------
-- 2. Practitioners linked to a pursuit.
-- ---------------------------------------------------------------------------
-- PHASE is what makes the projection honest:
--   capture / proposal : effort spent WINNING the work. It happens whether or
--                        not we win, so it counts at full weight.
--   delivery           : the seat we'd fill if we win. It counts at pWin
--                        weight until the pursuit is marked won.
-- One row per (pursuit, person, phase); saving again updates it. Nothing is
-- deleted: 'released' keeps the history of who was once bid.
CREATE TABLE capture.pursuit_staffing (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id   uuid NOT NULL REFERENCES capture.opportunities(id),
    person_id        uuid NOT NULL REFERENCES core.people(id),
    role             text NOT NULL DEFAULT '',        -- 'Capture lead', 'Key personnel: PM'
    phase            text NOT NULL DEFAULT 'delivery'
                     CHECK (phase IN ('capture','proposal','delivery')),
    allocation_pct   int  NOT NULL DEFAULT 100 CHECK (allocation_pct BETWEEN 1 AND 100),
    starts_on        date,
    ends_on          date,
    is_key_personnel boolean NOT NULL DEFAULT false,
    status           text NOT NULL DEFAULT 'proposed'
                     CHECK (status IN ('proposed','committed','released')),
    notes            text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (opportunity_id, person_id, phase),
    CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX idx_pursuit_staffing_person ON capture.pursuit_staffing (person_id);
CREATE TRIGGER touch_pursuit_staffing BEFORE UPDATE ON capture.pursuit_staffing
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
GRANT SELECT, INSERT, UPDATE ON capture.pursuit_staffing TO practiceops_app;

-- ---------------------------------------------------------------------------
-- 3. Saved reports.
-- ---------------------------------------------------------------------------
-- `spec` is the report definition the Rust engine validates and compiles
-- (see api/src/reports/). It is stored as data, never as SQL: a saved report
-- can only ever name catalog keys, so changing the catalog in code changes
-- what every saved report is allowed to do. Archive instead of delete.
CREATE SCHEMA reports;
CREATE TABLE reports.saved_reports (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL CHECK (length(btrim(name)) > 0),
    description text NOT NULL DEFAULT '',
    spec        jsonb NOT NULL,
    created_by  text NOT NULL,
    is_archived boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_saved_reports BEFORE UPDATE ON reports.saved_reports
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
GRANT USAGE ON SCHEMA reports TO practiceops_app;
GRANT SELECT, INSERT, UPDATE ON reports.saved_reports TO practiceops_app;
