SELECT DISTINCT ON (c.person_id) p.full_name, c.held_on, c.next_due
  FROM growth.check_ins c
  JOIN core.people p ON p.id = c.person_id
 ORDER BY c.person_id, c.held_on DESC;
-- Window-function alternative:
-- SELECT full_name, held_on, next_due FROM (
--   SELECT p.full_name, c.held_on, c.next_due,
--          row_number() OVER (PARTITION BY c.person_id ORDER BY c.held_on DESC) AS rn
--     FROM growth.check_ins c JOIN core.people p ON p.id = c.person_id) x
--  WHERE rn = 1 ORDER BY full_name;
