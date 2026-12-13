-- ============================================================
-- 077_payroll_active_flags.sql — Inactivación con historial
--
-- Préstamos y abonos NO se borran: se marcan inactivos (error de
-- registro) y dejan de contar en los totales y el saldo global,
-- pero quedan en el historial consultable (pestaña Inactivos).
--
-- Regla del dueño: un abono ya aplicado en una liquidación
-- finalizada NO se puede inactivar (lo refuerza la API).
-- Idempotente — seguro de ejecutar varias veces.
-- ============================================================

ALTER TABLE payroll_loans
  ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE payroll_loan_payments
  ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_payroll_loans_account_user_active
  ON payroll_loans(account_id, assigned_user_id, active, loan_date);
CREATE INDEX IF NOT EXISTS idx_payroll_loan_payments_account_user_active
  ON payroll_loan_payments(account_id, assigned_user_id, active, payment_date);
