SELECT p.full_name, count(*) AS practices
  FROM core.people p
  JOIN core.practice_members m ON m.person_id = p.id
 GROUP BY p.id, p.full_name
HAVING count(*) > 1
 ORDER BY p.full_name;
