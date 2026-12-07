SELECT p.full_name, c.name, pc.expires_on
  FROM creds.person_certs pc
  JOIN core.people p       ON p.id = pc.person_id
  JOIN creds.cert_catalog c ON c.id = pc.cert_id
 WHERE pc.expires_on BETWEEN current_date AND current_date + 90
 ORDER BY pc.expires_on, p.full_name;
