-- ============================================================================
-- db/seed/demo.sql — DEMO DATA for local development. WIPES EVERY TABLE.
-- ============================================================================
-- Run with db/seed/seed.sh (it refuses non-localhost databases). This is NOT a
-- migration: migrations ship to every environment, demo data must never.
--
-- DESIGN: every date is relative to current_date, so re-seeding next month
-- still produces expiring certs, a coverage gap inside 30 days, an idea that
-- has waited over a week, overdue 1:1s, and a recompete inside 18 months —
-- i.e. every signal the dashboard knows how to raise. The fictional firm has
-- two practices (ServiceNow, Full Stack) so practice scoping is visible.
--
-- LEARNING NOTE — pg_temp helper functions: functions created in the pg_temp
-- schema vanish when the session ends. They let the inserts below say
-- pid('dana') instead of repeating a sub-select fifty times, without leaving
-- anything behind in the real schema.
-- ============================================================================

\set ON_ERROR_STOP on
BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Clean slate. CASCADE follows foreign keys; RESTART IDENTITY is moot
--    (uuid keys) but harmless. Order doesn't matter with CASCADE.
-- ---------------------------------------------------------------------------
TRUNCATE
    knowledge.entries, knowledge.documents,
    voice.ideas, voice.gigs,
    challenge.scores, challenge.team_members, challenge.accelerators, challenge.teams,
    challenge.problem_statements, challenge.challenges,
    capture.report_outs, capture.competitors, capture.proposal_docs,
    recognition.ledger, recognition.compliance_flags, recognition.incentive_weights,
    growth.check_ins, growth.competency_history, growth.competency, growth.training_topics,
    growth.skills,
    capacity.demand, capacity.pto, capacity.assignments,
    creds.clearances, creds.person_certs, creds.cert_catalog,
    core.practice_members, core.projects, capture.opportunities,
    core.practices, core.people
CASCADE;

-- ---------------------------------------------------------------------------
-- 0b. Row-level security vs. the seeding owner
-- ---------------------------------------------------------------------------
-- The seed runs as the OWNER role, which is not a superuser. The practice-run
-- tables and clearances use FORCE ROW LEVEL SECURITY, which binds even the
-- owner, and no policy names the owner, so every insert would be refused.
-- Fix: lift FORCE for the length of THIS transaction and restore it before
-- COMMIT. DDL is transactional in Postgres, so if anything fails the ROLLBACK
-- restores FORCE too: there is no moment where another session sees it lifted
-- that wasn't going to be undone. Step 11 re-applies it.
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'creds.clearances',
        'recognition.ledger', 'recognition.incentive_weights',
        'challenge.challenges', 'challenge.accelerators',
        'voice.ideas', 'voice.gigs',
        'knowledge.entries', 'knowledge.documents'
    ] LOOP
        EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------------
CREATE FUNCTION pg_temp.pid(handle text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM core.people WHERE email = handle || '@footbridge.example' $$;
CREATE FUNCTION pg_temp.prac(n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM core.practices WHERE name = n $$;
CREATE FUNCTION pg_temp.proj(n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM core.projects WHERE name = n $$;
CREATE FUNCTION pg_temp.cert(v text, n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM creds.cert_catalog WHERE vendor = v AND name = n $$;
CREATE FUNCTION pg_temp.skill(n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM growth.skills WHERE name = n $$;
CREATE FUNCTION pg_temp.opp(n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM capture.opportunities WHERE name = n $$;
CREATE FUNCTION pg_temp.chal(n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM challenge.challenges WHERE name = n $$;
CREATE FUNCTION pg_temp.team(n text) RETURNS uuid LANGUAGE sql AS
$$ SELECT id FROM challenge.teams WHERE name = n $$;

-- ---------------------------------------------------------------------------
-- 2. People (firm-level) and practices
-- ---------------------------------------------------------------------------
INSERT INTO core.people (full_name, email, title, seniority, hired_on) VALUES
  ('Dana Whitfield',    'dana@footbridge.example',    'Practice Lead, ServiceNow',  'principal', current_date - 2900),
  ('Marcus Oyelaran',   'marcus@footbridge.example',  'Practice Lead, Full Stack',  'principal', current_date - 2400),
  ('Priya Raman',       'priya@footbridge.example',   'Technical Architect',        'architect', current_date - 2100),
  ('Theo Castellanos',  'theo@footbridge.example',    'Senior ServiceNow Developer','senior',    current_date - 1500),
  ('Hannah Brooks',     'hannah@footbridge.example',  'ServiceNow Developer',       'developer', current_date - 900),
  ('Jamal Pierce',      'jamal@footbridge.example',   'SecOps Engineer',            'senior',    current_date - 1300),
  ('Lena Kowalski',     'lena@footbridge.example',    'ServiceNow Developer',       'developer', current_date - 700),
  ('Omar Haddad',       'omar@footbridge.example',    'Associate Developer',        'junior',    current_date - 200),
  ('Grace Liu',         'grace@footbridge.example',   'Full Stack Tech Lead',       'lead',      current_date - 1800),
  ('Ravi Menon',        'ravi@footbridge.example',    'Senior Full Stack Engineer', 'senior',    current_date - 1400),
  ('Sofia Marchetti',   'sofia@footbridge.example',   'Full Stack Engineer',        'developer', current_date - 800),
  ('Ben Adeyemi',       'ben@footbridge.example',     'Cloud Platform Engineer',    'senior',    current_date - 1100),
  ('Kira Nakamura',     'kira@footbridge.example',    'Associate Engineer',         'junior',    current_date - 120),
  ('Victor Hale',       'victor@footbridge.example',  'Integration Developer',      'developer', current_date - 1000);

-- A departed employee: soft-deleted, so they must NOT show up anywhere.
INSERT INTO core.people (full_name, email, title, seniority, hired_on, is_active) VALUES
  ('Nora Ellison', 'nora@footbridge.example', 'Former Developer', 'developer', current_date - 1600, false);

INSERT INTO core.practices (name) VALUES ('ServiceNow'), ('Full Stack');

INSERT INTO core.practice_members (practice_id, person_id, role)
SELECT pg_temp.prac('ServiceNow'), pg_temp.pid(h), r FROM (VALUES
  ('dana','lead'), ('priya','member'), ('theo','member'), ('hannah','member'),
  ('jamal','member'), ('lena','member'), ('omar','member'), ('victor','member')) v(h, r);
INSERT INTO core.practice_members (practice_id, person_id, role)
SELECT pg_temp.prac('Full Stack'), pg_temp.pid(h), r FROM (VALUES
  ('marcus','lead'), ('grace','member'), ('ravi','member'), ('sofia','member'),
  ('ben','member'), ('kira','member'),
  ('priya','member'), ('victor','member')) v(h, r);   -- cross-staffed

-- ---------------------------------------------------------------------------
-- 3. Pipeline first (projects link to the pursuit that produced them)
-- ---------------------------------------------------------------------------
INSERT INTO capture.opportunities
  (name, agency, vehicle, current_prime, recompete_on, est_value, pwin_pct, stage, on_vehicle, notes) VALUES
  ('DHA ITSM Modernization',     'Defense Health Agency', 'CIO-SP3',   'Leidos',        current_date + 300, 48000000, 35, 'shaping',   true,  'Incumbent struggling on CMDB health.'),
  ('USCG SecOps Expansion',      'US Coast Guard',        'SeaPort-NxG','Booz Allen',   current_date + 420, 22000000, 25, 'watch',     true,  'SecOps module gap — our Jamal is the differentiator.'),
  ('VA HR Service Delivery',     'Veterans Affairs',      'T4NG2',     'Accenture Federal', current_date + 610, 61000000, 15, 'watch', false, 'Not on vehicle — teaming required.'),
  ('Army Enterprise Portal',     'US Army',               'ITES-4H',   '',              current_date + 120, 14500000, 55, 'proposal',  true,  'Proposal due in six weeks.'),
  ('DOE Field Office Workflows', 'Dept of Energy',        'GSA MAS',   '',              NULL,               3200000,  70, 'submitted', true,  'Orals scheduled.'),
  ('NAVSEA Asset Tracking',      'NAVSEA',                'SeaPort-NxG','',             NULL,               9800000,  100,'won',       true,  'Won Q3 — now delivery.'),
  ('Treasury Case Mgmt Pilot',   'Dept of the Treasury',  'GSA MAS',   'Deloitte',      current_date + 200, 4100000,  0,  'lost',      true,  'Lost on price.');

INSERT INTO capture.competitors (opportunity_id, competitor, threat_level, notes) VALUES
  (pg_temp.opp('DHA ITSM Modernization'), 'Leidos',            'incumbent', 'Recompete defense will be aggressive.'),
  (pg_temp.opp('DHA ITSM Modernization'), 'GDIT',              'high',      ''),
  (pg_temp.opp('DHA ITSM Modernization'), 'Acorio',            'medium',    ''),
  (pg_temp.opp('USCG SecOps Expansion'),  'Booz Allen',        'incumbent', ''),
  (pg_temp.opp('Army Enterprise Portal'), 'SAIC',              'high',      'Bidding with a ServiceNow partner.'),
  (pg_temp.opp('Army Enterprise Portal'), 'Peraton',           'low',       ''),
  (pg_temp.opp('VA HR Service Delivery'), 'Accenture Federal', 'incumbent', '');

INSERT INTO capture.report_outs (opportunity_id, reported_by, reported_on, summary) VALUES
  (pg_temp.opp('DHA ITSM Modernization'), pg_temp.pid('theo'),  current_date - 6,  'Client PM complained again about stale CIs — capture should lead with CMDB health.'),
  (pg_temp.opp('Army Enterprise Portal'), pg_temp.pid('priya'), current_date - 3,  'Draft architecture volume ready for red team.'),
  (NULL,                                  pg_temp.pid('ben'),   current_date - 11, 'Heard USCG is piloting GovCloud landing zones next FY.');

INSERT INTO core.projects (name, client, impact_level, funded_through, opportunity_id) VALUES
  ('NAVSEA Asset Tracking',  'NAVSEA',                'il4',          current_date + 400, pg_temp.opp('NAVSEA Asset Tracking')),
  ('DHA Service Desk O&M',   'Defense Health Agency', 'il5',          current_date + 180, NULL),
  ('USCG SecOps',            'US Coast Guard',        'il5',          current_date + 240, NULL),
  ('GSA Grants Portal',      'GSA',                   'unclassified', current_date + 90,  NULL),
  ('Internal: PracticeOps',  'Footbridge',            'unclassified', NULL,               NULL);

-- ---------------------------------------------------------------------------
-- 4. Credentials
-- ---------------------------------------------------------------------------
INSERT INTO creds.cert_catalog (vendor, name, ladder_stage, business_driver, valid_months) VALUES
  ('ServiceNow', 'CSA',               1, 'Baseline for every ServiceNow billable seat', 24),
  ('ServiceNow', 'CAD',               2, 'Required on DHA and NAVSEA task orders',      24),
  ('ServiceNow', 'CIS-ITSM',          3, 'DHA ITSM Modernization recompete',            24),
  ('ServiceNow', 'CIS-SecOps',        3, 'USCG SecOps Expansion',                       24),
  ('ServiceNow', 'CIS-HR',            3, 'VA HR Service Delivery',                      24),
  ('ServiceNow', 'CTA',               4, 'Architect seats on large pursuits',           NULL),
  ('CompTIA',    'Security+',         1, 'DoD 8140 IAT II — required on il5 work',      36),
  ('CompTIA',    'CySA+',             2, 'DoD 8140 CSSP Analyst',                       36),
  ('AWS',        'Solutions Architect – Associate', 1, 'GovCloud landing zones',        36),
  ('AWS',        'Developer – Associate',           1, 'Full Stack delivery',           36),
  ('Microsoft',  'AZ-900',            1, 'Azure Government awareness',                  NULL),
  ('Axelos',     'ITIL 4 Foundation', 1, 'Process fluency for ITSM work',               NULL);

-- (handle, vendor, cert, status, earned days ago, expires in days | NULL)
-- Deliberate edge cases:
--   * theo CAD 'current' but expires in 40 days  -> expiry run flips to 'expiring'
--   * hannah Security+ 'current' but expired 5 days ago -> expiry run flips to 'expired'
--   * lena CSA already 'expired', jamal Security+ already 'expiring'
--   * nora (inactive) has an expired cert that must NOT reach the dashboard
INSERT INTO creds.person_certs (person_id, cert_id, status, earned_on, expires_on, notes)
SELECT pg_temp.pid(h), pg_temp.cert(v, n), s::creds.cert_status,
       CASE WHEN e IS NULL THEN NULL ELSE current_date - e END,
       CASE WHEN x IS NULL THEN NULL ELSE current_date + x END,
       note
FROM (VALUES
  ('dana',   'ServiceNow','CSA',        'current',     600,  130, ''),
  ('dana',   'ServiceNow','CTA',        'current',     900,  NULL,''),
  ('dana',   'Axelos',    'ITIL 4 Foundation','current',1500, NULL,''),
  ('priya',  'ServiceNow','CSA',        'current',     300,  430, ''),
  ('priya',  'ServiceNow','CAD',        'current',     280,  450, ''),
  ('priya',  'ServiceNow','CIS-ITSM',   'current',     250,  480, ''),
  ('priya',  'AWS',       'Solutions Architect – Associate','current',400,690,''),
  ('theo',   'ServiceNow','CSA',        'current',     500,  230, ''),
  ('theo',   'ServiceNow','CAD',        'current',     690,  40,  'Renewal exam booked?'),
  ('theo',   'ServiceNow','CIS-ITSM',   'in_progress', NULL, NULL,'Targeting next quarter'),
  ('hannah', 'ServiceNow','CSA',        'current',     200,  530, ''),
  ('hannah', 'CompTIA',   'Security+',  'current',     1100, -5,  ''),
  ('jamal',  'CompTIA',   'Security+',  'expiring',    1040, 55,  'CE credits nearly done'),
  ('jamal',  'CompTIA',   'CySA+',      'current',     300,  795, ''),
  ('jamal',  'ServiceNow','CIS-SecOps', 'current',     350,  380, ''),
  ('jamal',  'ServiceNow','CSA',        'delta',       700,  30,  'Certified on an older release'),
  ('lena',   'ServiceNow','CSA',        'expired',     760,  -30, 'Missed the delta exam window'),
  ('lena',   'ServiceNow','CAD',        'interested',  NULL, NULL,''),
  ('omar',   'ServiceNow','CSA',        'in_progress', NULL, NULL,'Week 3 of the study plan'),
  ('victor', 'ServiceNow','CSA',        'current',     400,  330, ''),
  ('victor', 'ServiceNow','CAD',        'current',     380,  350, ''),
  ('grace',  'AWS',       'Solutions Architect – Associate','current',500,595,''),
  ('grace',  'AWS',       'Developer – Associate',          'current',480,615,''),
  ('ravi',   'AWS',       'Developer – Associate',          'expiring',1020,75,''),
  ('ravi',   'CompTIA',   'Security+',  'current',     500,  595, ''),
  ('sofia',  'Microsoft', 'AZ-900',     'current',     300,  NULL,''),
  ('ben',    'AWS',       'Solutions Architect – Associate','current',200,895,''),
  ('ben',    'CompTIA',   'Security+',  'current',     700,  395, ''),
  ('kira',   'AWS',       'Developer – Associate',          'suggested',NULL,NULL,''),
  ('nora',   'ServiceNow','CSA',        'expired',     900,  -170,'Departed')
) v(h, v, n, s, e, x, note);

INSERT INTO creds.clearances (person_id, level, has_poly, investigation_date, reinvestigation_due, facility_access)
SELECT pg_temp.pid(h), lvl, poly, current_date - inv, current_date + due, fac
FROM (VALUES
  ('dana',   'ts',           false, 1500, 690,  ARRAY['PENT','NMCSD']),
  ('priya',  'secret',       false, 2000, 1650, ARRAY['NMCSD']),
  ('theo',   'secret',       false, 1700, 60,   ARRAY['NMCSD']),          -- reinvestigation soon
  ('jamal',  'ts_sci',       true,  900,  1290, ARRAY['USCG-HQ','PENT']),
  ('hannah', 'public_trust', false, 500,  1300, ARRAY[]::text[]),
  ('victor', 'secret',       false, 1200, 2450, ARRAY['NAVSEA-DC']),
  ('ben',    'secret',       false, 800,  2850, ARRAY['USCG-HQ']),
  ('ravi',   'public_trust', false, 400,  1420, ARRAY[]::text[])
) v(h, lvl, poly, inv, due, fac);

-- ---------------------------------------------------------------------------
-- 5. Growth — skills and the competency matrix (0 none .. 4 expert)
-- ---------------------------------------------------------------------------
INSERT INTO growth.skills (name, domain, related_cert_id) VALUES
  ('ITSM',             'ServiceNow', pg_temp.cert('ServiceNow','CIS-ITSM')),
  ('CMDB',             'ServiceNow', NULL),
  ('Flow Designer',    'ServiceNow', pg_temp.cert('ServiceNow','CAD')),
  ('Integration Hub',  'ServiceNow', pg_temp.cert('ServiceNow','CAD')),
  ('Service Portal',   'ServiceNow', NULL),
  ('SecOps',           'ServiceNow', pg_temp.cert('ServiceNow','CIS-SecOps')),
  ('HRSD',             'ServiceNow', pg_temp.cert('ServiceNow','CIS-HR')),
  ('React',            'Full Stack', NULL),
  ('Rust',             'Full Stack', NULL),
  ('PostgreSQL',       'Full Stack', NULL),
  ('Kubernetes',       'Platform',   NULL),
  ('AWS GovCloud',     'Platform',   pg_temp.cert('AWS','Solutions Architect – Associate')),
  ('Terraform',        'Platform',   NULL);

-- SPOFs designed in: SecOps (only jamal >= 3), HRSD (only dana), Rust (only ravi),
-- Terraform (only ben). Everything else has 2+ practitioners at level 3+.
INSERT INTO growth.competency (person_id, skill_id, level, assessed_on)
SELECT pg_temp.pid(h), pg_temp.skill(s), l, current_date - 30
FROM (VALUES
  ('dana','ITSM',4), ('dana','CMDB',3), ('dana','HRSD',3), ('dana','Flow Designer',3),
  ('priya','ITSM',4), ('priya','CMDB',4), ('priya','Integration Hub',3), ('priya','Flow Designer',4),
  ('priya','AWS GovCloud',2), ('priya','PostgreSQL',3),
  ('theo','ITSM',3), ('theo','Flow Designer',3), ('theo','Service Portal',3), ('theo','CMDB',2),
  ('hannah','ITSM',2), ('hannah','Service Portal',3), ('hannah','Flow Designer',2),
  ('jamal','SecOps',4), ('jamal','ITSM',2), ('jamal','Kubernetes',1),
  ('lena','ITSM',2), ('lena','Flow Designer',2), ('lena','HRSD',2),
  ('omar','ITSM',1), ('omar','Flow Designer',1),
  ('victor','Integration Hub',4), ('victor','Flow Designer',3), ('victor','PostgreSQL',2),
  ('grace','React',4), ('grace','PostgreSQL',3), ('grace','Kubernetes',3), ('grace','AWS GovCloud',3),
  ('ravi','Rust',4), ('ravi','React',3), ('ravi','PostgreSQL',3),
  ('sofia','React',3), ('sofia','PostgreSQL',2), ('sofia','Rust',1),
  ('ben','Kubernetes',4), ('ben','AWS GovCloud',4), ('ben','Terraform',4),
  ('kira','React',1), ('kira','Kubernetes',1)
) v(h, s, l);

-- History rows from earlier in the half, so competency_deltas shows growth.
-- (The snapshot trigger has already recorded today's levels.)
INSERT INTO growth.competency_history (person_id, skill_id, level, recorded_at)
SELECT pg_temp.pid(h), pg_temp.skill(s), l, now() - interval '150 days'
FROM (VALUES ('hannah','Service Portal',2), ('omar','ITSM',0), ('sofia','React',2),
             ('theo','Service Portal',2), ('victor','Integration Hub',3)) v(h, s, l);

INSERT INTO growth.check_ins (person_id, mentor_id, held_on, goals, notes, next_due)
SELECT pg_temp.pid(p), pg_temp.pid(m), current_date - ago, goals, '', current_date - ago + 30
FROM (VALUES
  ('omar',   'theo',   12, 'Finish CSA study plan; shadow Theo on DHA tickets'),
  ('hannah', 'priya',  45, 'Lead the Service Portal refresh'),          -- overdue
  ('lena',   'dana',   70, 'Recover CSA; pick a CIS track'),             -- overdue
  ('kira',   'grace',  8,  'First production PR; pair on Kubernetes'),
  ('sofia',  'ravi',   20, 'Ship the Rust module tutorial')
) v(p, m, ago, goals);

INSERT INTO growth.training_topics (title, source, status, scheduled_for) VALUES
  ('Flow Designer error handling patterns', 'gotcha_log',    'scheduled', current_date + 9),
  ('CMDB health dashboards for DHA',        'pipeline_need', 'proposed',  NULL),
  ('GovCloud landing zone walkthrough',     'poll',          'delivered', current_date - 20);

-- ---------------------------------------------------------------------------
-- 6. Capacity — assignments, PTO, surge demand
-- ---------------------------------------------------------------------------
INSERT INTO capacity.assignments (person_id, project_id, allocation_pct, starts_on, ends_on, role_on_project)
SELECT pg_temp.pid(h), pg_temp.proj(p), pct, current_date - s, CASE WHEN e IS NULL THEN NULL ELSE current_date + e END, r
FROM (VALUES
  ('dana',   'DHA Service Desk O&M',  20, 400, NULL, 'Engagement lead'),
  ('priya',  'NAVSEA Asset Tracking', 60, 150, 400,  'Architect'),
  ('priya',  'DHA Service Desk O&M',  40, 300, 180,  'Architect'),
  ('theo',   'DHA Service Desk O&M', 100, 500, 180,  'Tech lead'),
  ('hannah', 'DHA Service Desk O&M', 100, 300, 180,  'Developer'),
  ('lena',   'DHA Service Desk O&M', 100, 200, 180,  'Developer'),
  ('jamal',  'USCG SecOps',          100, 250, 240,  'SecOps engineer'),
  ('victor', 'NAVSEA Asset Tracking',100, 150, 400,  'Integration developer'),
  ('omar',   'Internal: PracticeOps', 50, 60,  NULL, 'Apprentice'),
  ('grace',  'GSA Grants Portal',     80, 320, 90,   'Tech lead'),
  ('ravi',   'GSA Grants Portal',    100, 320, 90,   'Senior engineer'),
  ('sofia',  'GSA Grants Portal',    100, 200, 90,   'Engineer'),
  ('ben',    'USCG SecOps',           50, 250, 240,  'Platform engineer'),
  ('ben',    'Internal: PracticeOps', 25, 100, NULL, 'Cluster build'),
  ('kira',   'Internal: PracticeOps',100, 60,  NULL, 'Apprentice')
) v(h, p, pct, s, e, r);

-- The PTO cluster: Theo, Hannah AND Lena overlap on DHA (5 assigned), which
-- drops it to 2 of 5 present. coverage_gaps fires below 60% present, so two
-- out (3 of 5 = 60%) would NOT trip it — the third person is what makes the
-- dashboard raise the gap.
INSERT INTO capacity.pto (person_id, starts_on, ends_on, kind, notes)
SELECT pg_temp.pid(h), current_date + s, current_date + e, k, n
FROM (VALUES
  ('theo',   14, 18, 'pto',      'Family trip'),
  ('hannah', 15, 19, 'pto',      ''),
  ('lena',   16, 17, 'pto',      'Long weekend'),
  ('sofia',  22, 26, 'holiday',  ''),
  ('jamal',  40, 44, 'training', 'SANS course'),
  ('grace',  55, 60, 'pto',      ''),
  ('victor', -2, 2,  'pto',      'Out this week')
) v(h, s, e, k, n);

INSERT INTO capacity.demand (project_id, skill, min_level, needed_from, needed_to, allocation_pct, clearance_required)
SELECT pg_temp.proj(p), s, l, current_date + f, current_date + t, pct, clr
FROM (VALUES
  ('USCG SecOps',           'SecOps',        3, 30, 240, 100, 'secret'),  -- only Jamal qualifies, and he's full
  ('NAVSEA Asset Tracking', 'Flow Designer', 2, 14, 200, 50,  'secret'),
  ('GSA Grants Portal',     'React',         2, 7,  90,  50,  'none'),
  ('DHA Service Desk O&M',  'CMDB',          3, 21, 180, 50,  'public_trust')
) v(p, s, l, f, t, pct, clr);

-- ---------------------------------------------------------------------------
-- 7. Recognition (practice-scoped)
-- ---------------------------------------------------------------------------
-- Weights per practice per half. The current half is computed so the scores
-- view always has a matching period.
INSERT INTO recognition.incentive_weights (practice_id, period, category, weight)
SELECT pr.id, per.period, c.category::recognition.category, c.w * pr.mult
FROM (SELECT pg_temp.prac('ServiceNow') AS id, 1.0 AS mult
      UNION ALL SELECT pg_temp.prac('Full Stack'), 1.0) pr
CROSS JOIN (
  SELECT to_char(d, 'YYYY') || CASE WHEN extract(month FROM d) <= 6 THEN 'H1' ELSE 'H2' END AS period
    FROM (VALUES (current_date), (current_date - 183)) x(d)
) per
CROSS JOIN (VALUES
  ('peer_kudos', 1.0), ('referral', 5.0), ('team_support', 2.0), ('kb_contribution', 3.0),
  ('community_contribution', 2.0), ('customer_recognition', 4.0), ('competency_delta', 3.0),
  ('help_channel_answer', 0.5), ('streak', 1.5)
) c(category, w);

INSERT INTO recognition.ledger (practice_id, person_id, category, occurred_on, evidence_url, source, given_by, notes)
SELECT pg_temp.prac(pr), pg_temp.pid(h), c::recognition.category, current_date - ago, ev, src,
       CASE WHEN g IS NULL THEN NULL ELSE pg_temp.pid(g) END, n
FROM (VALUES
  ('ServiceNow','theo',   'customer_recognition', 10, 'https://mail.example/kudos/811', 'manual', 'dana',  'DHA COR thanked him by name'),
  ('ServiceNow','hannah', 'kb_contribution',      18, 'https://git.lab.internal/kb/pull/42', 'gitea', NULL, 'Service Portal widget gotchas'),
  ('ServiceNow','hannah', 'peer_kudos',           5,  '', 'manual', 'theo',  'Covered a P1 at 2am'),
  ('ServiceNow','victor', 'team_support',         25, '', 'manual', 'priya', 'Unblocked NAVSEA integration'),
  ('ServiceNow','omar',   'help_channel_answer',  3,  '', 'manual', NULL,    ''),
  ('ServiceNow','jamal',  'competency_delta',     40, '', 'manual', 'dana',  'SecOps 3 -> 4'),
  ('ServiceNow','priya',  'referral',             55, '', 'manual', NULL,    'Referred Kira'),
  ('ServiceNow','lena',   'peer_kudos',           130,'', 'manual', 'hannah','Last half — nothing this quarter'),
  ('Full Stack','ravi',   'kb_contribution',      12, 'https://git.lab.internal/kb/pull/51', 'gitea', NULL, 'sqlx transaction patterns'),
  ('Full Stack','sofia',  'peer_kudos',           7,  '', 'manual', 'grace', ''),
  ('Full Stack','ben',    'community_contribution',30,'', 'manual', NULL,    'Spoke at AWS Public Sector meetup'),
  ('Full Stack','kira',   'streak',               2,  '', 'manual', NULL,    '4-week PR streak'),
  ('Full Stack','grace',  'team_support',         60, '', 'manual', 'marcus','Mentored two new hires'),
  ('Full Stack','priya',  'team_support',         20, '', 'manual', 'marcus','Cross-practice architecture review')
) v(pr, h, c, ago, ev, src, g, n);

INSERT INTO recognition.compliance_flags (person_id, issue, opened_on, notes) VALUES
  (pg_temp.pid('lena'), 'Timesheet not submitted for two periods', current_date - 9, 'Payout held until resolved');
INSERT INTO recognition.compliance_flags (person_id, issue, opened_on, resolved_on, notes) VALUES
  (pg_temp.pid('ravi'), 'Annual security training overdue', current_date - 60, current_date - 41, 'Completed');

-- ---------------------------------------------------------------------------
-- 8. Build challenge (practice-scoped)
-- ---------------------------------------------------------------------------
INSERT INTO challenge.challenges (practice_id, name, starts_on, ends_on, status) VALUES
  (pg_temp.prac('ServiceNow'), 'Fall Build Challenge',   current_date - 45, current_date - 3,  'judging'),
  (pg_temp.prac('ServiceNow'), 'Spring Build Challenge', current_date + 120, current_date + 160, 'planned'),
  (pg_temp.prac('Full Stack'), 'Hack Week',              current_date - 20, current_date - 14, 'complete');

INSERT INTO challenge.problem_statements (challenge_id, opportunity_id, title, description) VALUES
  (pg_temp.chal('Fall Build Challenge'), pg_temp.opp('DHA ITSM Modernization'), 'CMDB health autopilot', 'Detect and fix stale CIs automatically.'),
  (pg_temp.chal('Fall Build Challenge'), pg_temp.opp('USCG SecOps Expansion'),  'Vuln response in one click', 'Auto-create change requests from SecOps findings.'),
  (pg_temp.chal('Hack Week'),            NULL,                                  'PracticeOps mobile view', 'Read-only console on a phone.');

INSERT INTO challenge.teams (challenge_id, problem_statement_id, name)
SELECT pg_temp.chal(c), (SELECT id FROM challenge.problem_statements WHERE title = ps), n
FROM (VALUES
  ('Fall Build Challenge', 'CMDB health autopilot',      'Stale Mates'),
  ('Fall Build Challenge', 'Vuln response in one click', 'Patch Adams'),
  ('Hack Week',            'PracticeOps mobile view',    'Pocket Ops')
) v(c, ps, n);

INSERT INTO challenge.team_members (team_id, person_id)
SELECT pg_temp.team(t), pg_temp.pid(h) FROM (VALUES
  ('Stale Mates','priya'), ('Stale Mates','hannah'), ('Stale Mates','omar'),
  ('Patch Adams','jamal'), ('Patch Adams','victor'), ('Patch Adams','lena'),
  ('Pocket Ops','sofia'),  ('Pocket Ops','kira'),    ('Pocket Ops','ravi')) v(t, h);

INSERT INTO challenge.scores (team_id, judge_id, mission, technical, demo_impact, reusability)
SELECT pg_temp.team(t), pg_temp.pid(j), m, te, d, r FROM (VALUES
  ('Stale Mates','dana', 9, 8, 9, 8), ('Stale Mates','theo', 8, 8, 8, 9),
  ('Patch Adams','dana', 8, 9, 7, 6), ('Patch Adams','theo', 7, 9, 8, 7),
  ('Pocket Ops', 'marcus', 7, 8, 9, 6), ('Pocket Ops', 'grace', 8, 7, 9, 7)) v(t, j, m, te, d, r);

INSERT INTO challenge.accelerators (practice_id, name, origin_team, maturity, repo_url, demo_minutes) VALUES
  (pg_temp.prac('ServiceNow'), 'CMDB Health Autopilot', pg_temp.team('Stale Mates'), 'hardened',   'https://git.lab.internal/accel/cmdb-autopilot', 8),
  (pg_temp.prac('ServiceNow'), 'Federal ATO Evidence Pack', NULL,                    'deployed',   'https://git.lab.internal/accel/ato-pack',       12),
  (pg_temp.prac('ServiceNow'), 'One-click Vuln Response', pg_temp.team('Patch Adams'), 'demo_ready','https://git.lab.internal/accel/vuln-response',  6),
  (pg_temp.prac('Full Stack'), 'Pocket Ops',            pg_temp.team('Pocket Ops'),  'demo_ready', 'https://git.lab.internal/accel/pocket-ops',     5);

-- ---------------------------------------------------------------------------
-- 9. Voice — ideas and gigs (practice-scoped)
-- ---------------------------------------------------------------------------
INSERT INTO voice.ideas (practice_id, submitted_by, title, body, status, response, responded_by, created_at)
SELECT pg_temp.prac(pr), pg_temp.pid(h), t, b, s, resp,
       CASE WHEN rb IS NULL THEN NULL ELSE pg_temp.pid(rb) END, now() - make_interval(days => ago)
FROM (VALUES
  ('ServiceNow','omar',  'Shared PDI pool for study',         'Personal dev instances expire; a shared pool would help CSA prep.', 'open',     NULL, NULL, 12),
  ('ServiceNow','hannah','Monthly gotcha lightning talks',    '15 minutes, one gotcha each, recorded.',                           'open',     NULL, NULL, 3),
  ('ServiceNow','victor','Integration test harness for IH',   'Mock spokes so we can test flows offline.',                        'in_review',NULL, NULL, 20),
  ('ServiceNow','lena',  'Pay for delta exam retakes',        'Retakes are out of pocket today.',                                 'accepted', 'Approved from the training budget starting next quarter.', 'dana', 30),
  ('ServiceNow','theo',  'Four-day week during challenge',    '',                                                                 'declined', 'Client coverage makes this unworkable on DHA; revisit for internal-only teams.', 'dana', 50),
  ('Full Stack','kira',  'Pair-programming Fridays',          'Rotate pairs weekly.',                                             'open',     NULL, NULL, 9),
  ('Full Stack','sofia', 'Adopt Playwright for e2e',          '',                                                                 'open',     NULL, NULL, 2)
) v(pr, h, t, b, s, resp, rb, ago);

INSERT INTO voice.gigs (practice_id, requested_by, title, description, skills_needed, est_hours, status, claimed_by)
SELECT pg_temp.prac(pr), pg_temp.pid(h), t, d, sk, hrs, s, CASE WHEN c IS NULL THEN NULL ELSE pg_temp.pid(c) END
FROM (VALUES
  ('ServiceNow','dana',  'Draft CMDB section of DHA white paper', 'Two pages, technical.', ARRAY['CMDB','ITSM'],          12, 'open',    NULL),
  ('ServiceNow','priya', 'Review Army portal demo script',        '',                      ARRAY['Service Portal'],       4,  'claimed', 'hannah'),
  ('ServiceNow','jamal', 'Pair on SecOps playbook build',         'Knowledge transfer — reduce the SecOps SPOF.', ARRAY['SecOps'], 20, 'open', NULL),
  ('Full Stack','marcus','Terraform module for GovCloud VPC',     '',                      ARRAY['Terraform','AWS GovCloud'], 16, 'open', NULL),
  ('Full Stack','grace', 'Accessibility audit of Pocket Ops',     '',                      ARRAY['React'],                6,  'done',    'kira')
) v(pr, h, t, d, sk, hrs, s, c);

-- ---------------------------------------------------------------------------
-- 10. Knowledge index (practice-scoped)
-- ---------------------------------------------------------------------------
INSERT INTO knowledge.entries (practice_id, contributor_id, type, category, title, repo_path, pr_url, review_state)
SELECT pg_temp.prac(pr), pg_temp.pid(h), ty, cat, t, rp, pr_url, st
FROM (VALUES
  ('ServiceNow','hannah','gotcha',   'Service Portal', 'Widget server script runs twice on load',  'gotchas/portal/double-server-script.md', 'https://git.lab.internal/kb/pull/42', 'merged'),
  ('ServiceNow','victor','pattern',  'Integration',    'Retry with backoff in Integration Hub',    'patterns/ih/retry-backoff.md',          'https://git.lab.internal/kb/pull/47', 'sanitized'),
  ('ServiceNow','omar',  'snippet',  'Scripting',      'GlideRecord query with encoded query',     'snippets/glide/encoded-query.md',       'https://git.lab.internal/kb/pull/49', 'proposed'),
  ('ServiceNow','theo',  'template', 'Delivery',       'Sprint demo deck template',                'templates/sprint-demo.md',              '',                                    'technical_ok'),
  ('Full Stack','ravi',  'pattern',  'Rust',           'sqlx transactions as executors',           'patterns/rust/sqlx-tx.md',              'https://git.lab.internal/kb/pull/51', 'merged'),
  ('Full Stack','sofia', 'gotcha',   'Next.js',        'cookies() is async since Next 15',         'gotchas/next/async-cookies.md',         'https://git.lab.internal/kb/pull/53', 'proposed')
) v(pr, h, ty, cat, t, rp, pr_url, st);

INSERT INTO knowledge.documents (practice_id, category, title, repo_path, version, owner_id)
SELECT pg_temp.prac(pr), c, t, rp, ver, pg_temp.pid(o)
FROM (VALUES
  ('ServiceNow','governance',              'ServiceNow Practice Charter',     'docs/charter.md',            '2.1', 'dana'),
  ('ServiceNow','coding_standards',        'Scripting Standards',             'docs/coding-standards.md',   '1.4', 'priya'),
  ('ServiceNow','career_progression',      'Developer Career Ladder',         'docs/career-ladder.md',      '1.0', 'dana'),
  ('ServiceNow','build_challenge_program', 'Build Challenge Rules & Scoring', 'docs/build-challenge.md',    '1.2', 'dana'),
  ('Full Stack','coding_standards',        'Rust & TypeScript Standards',     'docs/standards.md',          '1.0', 'grace'),
  ('Full Stack','onboarding',              'First Two Weeks',                 'docs/onboarding.md',         '1.1', 'marcus')
) v(pr, c, t, rp, ver, o);

-- Summary, so a seed run ends with something to eyeball. (Runs BEFORE FORCE is
-- restored: afterwards the owner can't see the RLS-protected rows either.)
SELECT 'people' AS what, count(*) FROM core.people
UNION ALL SELECT 'practices', count(*) FROM core.practices
UNION ALL SELECT 'person_certs', count(*) FROM creds.person_certs
UNION ALL SELECT 'clearances', count(*) FROM creds.clearances
UNION ALL SELECT 'assignments', count(*) FROM capacity.assignments
UNION ALL SELECT 'ledger', count(*) FROM recognition.ledger
UNION ALL SELECT 'ideas', count(*) FROM voice.ideas
UNION ALL SELECT 'opportunities', count(*) FROM capture.opportunities;

-- ---------------------------------------------------------------------------
-- 11. Restore FORCE row-level security (see 0b)
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'creds.clearances',
        'recognition.ledger', 'recognition.incentive_weights',
        'challenge.challenges', 'challenge.accelerators',
        'voice.ideas', 'voice.gigs',
        'knowledge.entries', 'knowledge.documents'
    ] LOOP
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    END LOOP;
END $$;

COMMIT;
