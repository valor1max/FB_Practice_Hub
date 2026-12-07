SELECT seniority, count(*) AS people
  FROM core.people
 WHERE is_active
 GROUP BY seniority
 ORDER BY people DESC, seniority;
