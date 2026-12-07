SELECT p.full_name, count(*) AS current_certs,
       dense_rank() OVER (ORDER BY count(*) DESC) AS rank
  FROM creds.person_certs pc
  JOIN core.people p ON p.id = pc.person_id
 WHERE pc.status = 'current'
 GROUP BY p.id, p.full_name
 ORDER BY rank, p.full_name;
