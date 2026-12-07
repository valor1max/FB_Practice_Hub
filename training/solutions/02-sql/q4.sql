SELECT pr.name, count(a.id) AS current_assignments
  FROM core.projects pr
  LEFT JOIN capacity.assignments a
         ON a.project_id = pr.id
        AND a.starts_on <= current_date
        AND (a.ends_on IS NULL OR a.ends_on >= current_date)
 WHERE pr.is_active
 GROUP BY pr.id, pr.name
 ORDER BY pr.name;
