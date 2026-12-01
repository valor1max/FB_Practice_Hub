-- ============================================================================
-- 0009_rls_under_non_superuser_owner.sql — two RLS bugs that only appear once
-- the database OWNER stops being a superuser
-- ============================================================================
-- Found while verifying the API against seeded demo data. Both were invisible
-- while migrations ran as a superuser (docker-compose's POSTGRES_USER), because
-- superusers bypass row-level security entirely — even FORCE'd RLS. The
-- two-login setup (owner = plain CREATEROLE role) exposed them.
--
-- BUG 1 — views over practice-scoped tables returned nothing.
--   A view reads its tables with the VIEW OWNER's privileges by default, and
--   RLS is evaluated against that owner too. The owner has no practice_scope
--   policy (those are written TO practiceops_app) and the tables are FORCE'd,
--   so recognition.contribution_scores was always empty and
--   recognition.ledger_absent listed EVERY active person as absent.
--   FIX: security_invoker = true (PostgreSQL 15+). The view then runs with the
--   CALLER's rights, so the caller's practice_scope policy applies — which is
--   what migration 0007's comment ("views ... now scope automatically")
--   assumed was already happening. practiceops_app already holds SELECT on
--   every table these views read (ledger: 0003; weights, flags: 0007; people:
--   0005).
--
-- BUG 2 — creds.meets_clearance() said "no" to everyone.
--   The function is SECURITY DEFINER, so it runs as the owner — and FORCE'd
--   RLS on creds.clearances gives the owner zero rows (only
--   practiceops_clearance_reader has a policy). Every staffing match that
--   required more than 'none' silently disappeared.
--   FIX: a read-only policy for the role that owns the function. `current_user`
--   here IS that role: this migration runs as the same owner that ran 0007,
--   whatever it is called in each environment (practiceops locally, the
--   CloudNativePG owner on the cluster). The owner could already disable RLS on
--   its own table, so this grants it nothing it couldn't take; it only lets
--   the function see what it was written to see.
--
-- LEARNING NOTE: "works as superuser" is not "works". Test RLS as the exact
-- roles production uses — the seed + scripts/smoke-test.sh now do.
-- ============================================================================

ALTER VIEW recognition.contribution_scores SET (security_invoker = true);
ALTER VIEW recognition.ledger_absent       SET (security_invoker = true);

DO $$
BEGIN
    EXECUTE format(
        'CREATE POLICY clearance_definer_read ON creds.clearances FOR SELECT TO %I USING (true)',
        current_user
    );
END $$;
