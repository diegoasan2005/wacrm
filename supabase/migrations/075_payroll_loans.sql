-- ============================================================
-- 075_payroll_loans.sql — Préstamos y abonos por especialista
--
-- El SALDO es GLOBAL (total préstamos − total abonos). Cada abono
-- puede ser GENERAL (loan_id NULL — solo baja el saldo global) o
-- LIGADO a un préstamo específico (loan_id) para discriminar a qué
-- concepto se abonó y el saldo particular de ese préstamo.
-- applied_period_id se agrega en 076 (la FK a payroll_periods se
-- crea cuando esa tabla existe).
--
-- RLS: lectura con appointment_read_allowed (owner/admin/viewer ven
-- todo; agente solo lo suyo). Escritura admin+.
-- Idempotente — seguro de ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS payroll_loans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  assigned_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  loan_date DATE NOT NULL,
  value NUMERIC(14,2) NOT NULL CHECK (value > 0),
  description TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll_loan_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  assigned_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- NULL = abono GENERAL (solo baja el saldo global).
  loan_id UUID REFERENCES payroll_loans(id) ON DELETE SET NULL,
  payment_date DATE NOT NULL,
  value NUMERIC(14,2) NOT NULL CHECK (value > 0),
  description TEXT NOT NULL DEFAULT '',
  -- Liquidación que lo descontó (se fija al finalizar el período).
  applied_period_id UUID,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_loans_account_user
  ON payroll_loans(account_id, assigned_user_id, loan_date);
CREATE INDEX IF NOT EXISTS idx_payroll_loan_payments_account_user
  ON payroll_loan_payments(account_id, assigned_user_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_payroll_loan_payments_loan
  ON payroll_loan_payments(loan_id);

ALTER TABLE payroll_loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_loan_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payroll_loans_select ON payroll_loans;
CREATE POLICY payroll_loans_select ON payroll_loans
  FOR SELECT USING (appointment_read_allowed(account_id, assigned_user_id));
DROP POLICY IF EXISTS payroll_loans_insert ON payroll_loans;
CREATE POLICY payroll_loans_insert ON payroll_loans
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_loans_update ON payroll_loans;
CREATE POLICY payroll_loans_update ON payroll_loans
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_loans_delete ON payroll_loans;
CREATE POLICY payroll_loans_delete ON payroll_loans
  FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS payroll_loan_payments_select ON payroll_loan_payments;
CREATE POLICY payroll_loan_payments_select ON payroll_loan_payments
  FOR SELECT USING (appointment_read_allowed(account_id, assigned_user_id));
DROP POLICY IF EXISTS payroll_loan_payments_insert ON payroll_loan_payments;
CREATE POLICY payroll_loan_payments_insert ON payroll_loan_payments
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_loan_payments_update ON payroll_loan_payments;
CREATE POLICY payroll_loan_payments_update ON payroll_loan_payments
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_loan_payments_delete ON payroll_loan_payments;
CREATE POLICY payroll_loan_payments_delete ON payroll_loan_payments
  FOR DELETE USING (is_account_member(account_id, 'admin'));
