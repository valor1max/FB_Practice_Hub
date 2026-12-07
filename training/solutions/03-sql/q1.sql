SELECT project, reason, count(*) AS gap_days, min(day) AS first_day
  FROM capacity.coverage_gaps
 GROUP BY project, reason
 ORDER BY first_day, project;
