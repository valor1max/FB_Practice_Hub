SELECT p.full_name
  FROM core.people p
 WHERE p.is_active
   AND NOT EXISTS (SELECT 1 FROM creds.person_certs pc WHERE pc.person_id = p.id)
 ORDER BY p.full_name;
