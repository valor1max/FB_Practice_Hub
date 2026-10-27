-- ============================================================================
-- 0004_challenge_voice_capture.sql — Build Challenge, Voice & Gigs,
--                                    Pipeline & Capture, Proposal Vault index
-- ============================================================================

-- ---------------------------------------------------------------------------
-- PIPELINE & CAPTURE (defined first: the Build Challenge references it —
-- problem statements are drawn from the live pipeline, your flywheel.)
-- ---------------------------------------------------------------------------
CREATE TABLE capture.opportunities (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name           text NOT NULL,
    agency         text NOT NULL DEFAULT '',
    vehicle        text NOT NULL DEFAULT '',      -- GSA MAS, SEWP, CIO-SP4, ...
    current_prime  text NOT NULL DEFAULT '',      -- who holds it today
    recompete_on   date,                          -- when the rebid window opens
    est_value      numeric(14,2),
    pwin_pct       int CHECK (pwin_pct BETWEEN 0 AND 100),
    stage          text NOT NULL DEFAULT 'watch'
                   CHECK (stage IN ('watch','shaping','proposal','submitted','won','lost','archived')),
    -- The claw-out signal: are we positioned on the vehicle even if not prime?
    on_vehicle     boolean NOT NULL DEFAULT false,
    notes          text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_opps BEFORE UPDATE ON capture.opportunities
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

-- Structured report-outs from the classified capture monitoring team.
-- CRITICAL BOUNDARY: content must be unclassified-appropriate summaries only.
-- The sanitization discipline from your knowledge library applies here with
-- full force — this table is why the platform stays on-prem behind the VPN.
CREATE TABLE capture.report_outs (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id uuid REFERENCES capture.opportunities(id),
    reported_by    uuid NOT NULL REFERENCES core.people(id),
    reported_on    date NOT NULL DEFAULT current_date,
    summary        text NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);

-- Competitor tracking for continuity-of-work planning during rebids.
CREATE TABLE capture.competitors (
    opportunity_id uuid NOT NULL REFERENCES capture.opportunities(id),
    competitor     text NOT NULL,
    threat_level   text NOT NULL DEFAULT 'unknown'
                   CHECK (threat_level IN ('unknown','low','medium','high','incumbent')),
    notes          text NOT NULL DEFAULT '',
    PRIMARY KEY (opportunity_id, competitor)
);

-- Proposal Vault INDEX. Documents themselves live in MinIO (object storage);
-- the database stores metadata + the object key. Separating bytes from
-- metadata is the standard scalable pattern: Postgres stays small and fast,
-- MinIO handles versioned blobs with bucket policies and object lock.
CREATE TABLE capture.proposal_docs (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    opportunity_id uuid REFERENCES capture.opportunities(id),
    title          text NOT NULL,
    minio_key      text NOT NULL,                -- 'proposals/<opp-id>/<filename>'
    uploaded_by    uuid NOT NULL REFERENCES core.people(id),
    classification text NOT NULL DEFAULT 'unclassified'
                   CHECK (classification = 'unclassified'),  -- hard rule, in the schema
    created_at     timestamptz NOT NULL DEFAULT now()
);
-- LEARNING NOTE: the CHECK above only allows one value. That looks silly
-- until you realize what it does: any code path that ever tries to store a
-- different marking fails loudly at the database, making the "unclassified
-- storage only" rule impossible to violate silently.

-- ---------------------------------------------------------------------------
-- MISSION BUILD CHALLENGE
-- ---------------------------------------------------------------------------
CREATE TABLE challenge.challenges (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL,                       -- 'Q1 2027 Mission Build Challenge'
    starts_on  date NOT NULL,
    ends_on    date NOT NULL,
    status     text NOT NULL DEFAULT 'planned'
               CHECK (status IN ('planned','running','judging','complete'))
);

-- Problem statements DRAWN FROM THE LIVE PIPELINE — the FK is the flywheel.
CREATE TABLE challenge.problem_statements (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    challenge_id   uuid NOT NULL REFERENCES challenge.challenges(id),
    opportunity_id uuid REFERENCES capture.opportunities(id),  -- the pipeline link
    title          text NOT NULL,
    description    text NOT NULL DEFAULT ''
);

CREATE TABLE challenge.teams (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    challenge_id         uuid NOT NULL REFERENCES challenge.challenges(id),
    problem_statement_id uuid REFERENCES challenge.problem_statements(id),
    name                 text NOT NULL
);
CREATE TABLE challenge.team_members (
    team_id   uuid NOT NULL REFERENCES challenge.teams(id),
    person_id uuid NOT NULL REFERENCES core.people(id),
    PRIMARY KEY (team_id, person_id)
    -- Mixed-seniority mentoring pairing is a UI/report concern (join to
    -- core.people.seniority) — the schema doesn't need to duplicate it.
);

-- Weighted judging: your 30/25/25/20 rubric. Raw scores stored per judge;
-- the weighted total is computed in a view, so if the rubric weights ever
-- change, history remains honestly re-scorable.
CREATE TABLE challenge.scores (
    team_id      uuid NOT NULL REFERENCES challenge.teams(id),
    judge_id     uuid NOT NULL REFERENCES core.people(id),
    mission      int NOT NULL CHECK (mission     BETWEEN 0 AND 10),
    technical    int NOT NULL CHECK (technical   BETWEEN 0 AND 10),
    demo_impact  int NOT NULL CHECK (demo_impact BETWEEN 0 AND 10),
    reusability  int NOT NULL CHECK (reusability BETWEEN 0 AND 10),
    PRIMARY KEY (team_id, judge_id)
);

-- Accelerator catalog: winners harden through explicit maturity stages so
-- nothing is oversold — 'demo_ready' can never quietly masquerade as prod.
CREATE TYPE challenge.maturity AS ENUM ('demo_ready', 'hardened', 'deployed');
CREATE TABLE challenge.accelerators (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name         text NOT NULL,
    origin_team  uuid REFERENCES challenge.teams(id),
    maturity     challenge.maturity NOT NULL DEFAULT 'demo_ready',
    repo_url     text NOT NULL DEFAULT '',        -- lives in Gitea
    demo_minutes int,                             -- scripted demo length
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_accel BEFORE UPDATE ON challenge.accelerators
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

-- ---------------------------------------------------------------------------
-- VOICE: idea channel with the ENFORCED response rule, and the gig board
-- ---------------------------------------------------------------------------
CREATE TABLE voice.ideas (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    submitted_by uuid NOT NULL REFERENCES core.people(id),
    title        text NOT NULL,
    body         text NOT NULL DEFAULT '',
    status       text NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open','in_review','accepted','declined')),
    response     text,                             -- the written answer
    responded_by uuid REFERENCES core.people(id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    -- "Every submission gets a response, even 'no, and here's why'" — as a
    -- table constraint. A row cannot reach a terminal status without a
    -- non-empty written response. The rule is now physics, not policy.
    CONSTRAINT response_required CHECK (
        status IN ('open','in_review')
        OR (response IS NOT NULL AND length(trim(response)) > 0)
    )
);
CREATE TRIGGER touch_ideas BEFORE UPDATE ON voice.ideas
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();

-- Gig board: internal requests joined (in queries) to growth.competency so
-- requesters see who actually has the skills.
CREATE TABLE voice.gigs (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    requested_by  uuid NOT NULL REFERENCES core.people(id),
    title         text NOT NULL,
    description   text NOT NULL DEFAULT '',
    skills_needed text[] NOT NULL DEFAULT '{}',    -- names matched against growth.skills
    est_hours     int,
    status        text NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','claimed','done','withdrawn')),
    claimed_by    uuid REFERENCES core.people(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch_gigs BEFORE UPDATE ON voice.gigs
    FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
