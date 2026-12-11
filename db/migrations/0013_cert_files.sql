-- ============================================================================
-- 0013 — proof of certification: one attached file (PDF, PNG or JPEG) per
-- person_certs row.
-- ============================================================================
-- WHY IN POSTGRES (bytea) AND NOT A BUCKET: the files are small (the API caps
-- them at 10 MiB; a cert PDF is usually well under 1 MiB) and few (one per
-- person+cert). Keeping them in the database means they are covered by the
-- same backups, the same grants and the same transaction as the cert row, and
-- deleting a cert row takes its file with it. If volumes ever grow, the table
-- keeps its metadata columns and `data` becomes an object-storage key.
--
-- ONE FILE PER CERT: person_cert_id is the primary key, so "replace" is an
-- upsert and there is never an orphaned older copy to reason about.
--
-- The API sniffs the first bytes of every upload and stores the type it
-- found, never the type the browser claimed; the CHECK below is the backstop.

CREATE TABLE creds.cert_files (
    person_cert_id uuid PRIMARY KEY REFERENCES creds.person_certs(id) ON DELETE CASCADE,
    file_name      text NOT NULL CHECK (length(btrim(file_name)) > 0),
    content_type   text NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg')),
    size_bytes     int  NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10 * 1024 * 1024),
    data           bytea NOT NULL,
    uploaded_by    text NOT NULL,
    uploaded_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (octet_length(data) = size_bytes)
);

-- Cert rows are firm-level data (no RLS on person_certs; the practice switcher
-- narrows them with core.in_practice_view), so their files follow the same
-- rule: readable by any member, written by leads (enforced in Rust).
GRANT SELECT, INSERT, UPDATE, DELETE ON creds.cert_files TO practiceops_app;
