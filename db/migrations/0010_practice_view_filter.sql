-- ============================================================================
-- 0010 — the practice switcher filters firm-level data too.
-- ============================================================================
-- BEFORE: only practice-RUN tables (ledger, challenges, ideas, gigs, knowledge)
-- followed the switcher, via RLS. Firm-level data (people, capacity, certs,
-- clearances, competency) ignored it, so picking "ServiceNow" still listed
-- the Full Stack team. Users read that as "the switcher is broken".
--
-- NOW: firm-level reads are narrowed to the selected practice's MEMBERS.
-- "Firm-wide" (no practice selected) still shows everyone.
--
-- THIS IS A VIEW FILTER, NOT SECURITY. People stay firm-level rows (one person
-- can be in several practices; cross-staffing is the point), and nothing here
-- hides a row from someone who clears the switcher. RLS remains the security
-- boundary for practice-run data; these functions only shape what a page shows.
--
-- A project belongs to a practice's view when any of that practice's members
-- is (or was) assigned to it. Projects carry no practice column of their own.

CREATE FUNCTION core.current_practice() RETURNS uuid
    LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('app.practice_id', true), '')::uuid $$;

CREATE FUNCTION core.in_practice_view(person uuid) RETURNS boolean
    LANGUAGE sql STABLE
AS $$
    SELECT core.current_practice() IS NULL
        OR EXISTS (SELECT 1 FROM core.practice_members m
                    WHERE m.person_id = person
                      AND m.practice_id = core.current_practice())
$$;

CREATE FUNCTION core.project_in_practice_view(project uuid) RETURNS boolean
    LANGUAGE sql STABLE
AS $$
    SELECT core.current_practice() IS NULL
        OR EXISTS (SELECT 1 FROM capacity.assignments a
                     JOIN core.practice_members m ON m.person_id = a.person_id
                    WHERE a.project_id = project
                      AND m.practice_id = core.current_practice())
$$;

-- Same convention as 0007: revoke from PUBLIC, grant to the role that calls.
-- (practiceops_clearance_reader inherits practiceops_app since 0008.)
REVOKE ALL ON FUNCTION core.current_practice()              FROM PUBLIC;
REVOKE ALL ON FUNCTION core.in_practice_view(uuid)          FROM PUBLIC;
REVOKE ALL ON FUNCTION core.project_in_practice_view(uuid)  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.current_practice()             TO practiceops_app;
GRANT EXECUTE ON FUNCTION core.in_practice_view(uuid)         TO practiceops_app;
GRANT EXECUTE ON FUNCTION core.project_in_practice_view(uuid) TO practiceops_app;

-- SPOF has to be computed INSIDE the practice, not filtered afterwards: a skill
-- with two experts firm-wide but only one in ServiceNow is a ServiceNow single
-- point of failure. Same columns as before, one extra condition on the join.
CREATE OR REPLACE VIEW growth.spof_flags AS
SELECT s.id AS skill_id,
       s.name AS skill,
       s.domain,
       min(p.full_name) AS sole_expert
  FROM growth.skills s
  JOIN growth.competency c ON c.skill_id = s.id AND c.level >= 3
  JOIN core.people p       ON p.id = c.person_id AND p.is_active
                          AND core.in_practice_view(p.id)
 GROUP BY s.id, s.name, s.domain
HAVING count(*) = 1;
