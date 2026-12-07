SELECT pathway, count(DISTINCT person_id) AS people,
       count(*) FILTER (WHERE is_done) AS steps_done
  FROM growth.pathway_progress
 GROUP BY pathway
 ORDER BY pathway;
