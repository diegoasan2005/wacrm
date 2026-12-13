-- ============================================================
-- 074_payroll_rates.sql — Tarifarios: valor liquidable por servicio
--
-- El tarifario vive SOBRE los servicios existentes
-- (appointment_services): un servicio sin fila aquí liquida en $ 0.
-- Las excepciones por especialista (override) sustituyen al valor
-- general para esa especialista únicamente.
--
-- RLS: solo admin+/owner ve y escribe (opción de menú sensible).
-- Idempotente — seguro de ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS payroll_rates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES appointment_services(id) ON DELETE CASCADE,
  value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, service_id)
);

CREATE TABLE IF NOT EXISTS payroll_rate_overrides (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES appointment_services(id) ON DELETE CASCADE,
  assigned_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, service_id, assigned_user_id)
);

CREATE INDEX IF NOT EXISTS idx_payroll_rates_account
  ON payroll_rates(account_id);
CREATE INDEX IF NOT EXISTS idx_payroll_rate_overrides_account
  ON payroll_rate_overrides(account_id, assigned_user_id);

DROP TRIGGER IF EXISTS set_updated_at ON payroll_rates;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON payroll_rates
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON payroll_rate_overrides;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON payroll_rate_overrides
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE payroll_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_rate_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payroll_rates_select ON payroll_rates;
CREATE POLICY payroll_rates_select ON payroll_rates
  FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_rates_insert ON payroll_rates;
CREATE POLICY payroll_rates_insert ON payroll_rates
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_rates_update ON payroll_rates;
CREATE POLICY payroll_rates_update ON payroll_rates
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_rates_delete ON payroll_rates;
CREATE POLICY payroll_rates_delete ON payroll_rates
  FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS payroll_rate_overrides_select ON payroll_rate_overrides;
CREATE POLICY payroll_rate_overrides_select ON payroll_rate_overrides
  FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_rate_overrides_insert ON payroll_rate_overrides;
CREATE POLICY payroll_rate_overrides_insert ON payroll_rate_overrides
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_rate_overrides_update ON payroll_rate_overrides;
CREATE POLICY payroll_rate_overrides_update ON payroll_rate_overrides
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_rate_overrides_delete ON payroll_rate_overrides;
CREATE POLICY payroll_rate_overrides_delete ON payroll_rate_overrides
  FOR DELETE USING (is_account_member(account_id, 'admin'));
