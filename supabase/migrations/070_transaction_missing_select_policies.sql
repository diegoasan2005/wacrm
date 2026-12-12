-- ============================================================
-- 070_transaction_missing_select_policies.sql
--
-- Bug fix: transaction_email_messages and transaction_reconciliations
-- were created (067) with RLS ENABLED but NO client SELECT policy —
-- the intended read access (members see message metadata and
-- reconciliations, spec §54/§65) was accidentally omitted, so those
-- lists rendered empty in the UI while the data sat in the tables.
--
-- Movements, sync_runs and audit_log already had their policies.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE transaction_email_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS transaction_email_messages_select ON transaction_email_messages;
CREATE POLICY transaction_email_messages_select ON transaction_email_messages FOR SELECT
  USING (is_account_member(account_id));

ALTER TABLE transaction_reconciliations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS transaction_reconciliations_select ON transaction_reconciliations;
CREATE POLICY transaction_reconciliations_select ON transaction_reconciliations FOR SELECT
  USING (is_account_member(account_id));
