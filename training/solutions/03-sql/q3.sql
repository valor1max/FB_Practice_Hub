SELECT d::date AS day, count(DISTINCT pt.person_id) AS people_out
  FROM generate_series(current_date, current_date + 13, interval '1 day') AS d
  LEFT JOIN capacity.pto pt ON d::date BETWEEN pt.starts_on AND pt.ends_on
 GROUP BY d
 ORDER BY d;
