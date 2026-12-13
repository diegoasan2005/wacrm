-- ============================================================
-- 076_payroll_periods.sql — Liquidaciones (períodos, líneas,
-- deducciones)
--
-- Estados que pagan: CONFIRMADA · LLEGA TARDE · FINALIZADA (pasó
-- por confirmada). La PENDIENTE pasada se muestra como control en
-- el detalle (desde la API) pero NO se registra como línea.
--
-- Reglas clave:
--   * Una cita vive en UNA sola línea de toda la cuenta
--     (UNIQUE account_id + appointment_id) — imposible liquidarla
--     dos veces.
--   * Línea agregada a un período YA PAGADA: surplus = true y el
--     dueño decide settled_mode = PAID_NOW (liquidar y pagar ya) o
--     CARRIED (pasar a la siguiente liquidación).
--   * Al finalizar, las deducciones ligadas a préstamos crean
--     abonos (payroll_loan_payments) con applied_period_id, y el
--     saldo del préstamo baja solo.
--
-- RLS: lectura con appointment_read_allowed; escritura admin+
-- (las líneas/deducciones validan por el período padre).
-- Idempotente — seguro de ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS payroll_periods (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  assigned_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  CONSTRAINT payroll_periods_range CHECK (date_to >= date_from),
  commission_pct NUMERIC(5,2) NOT NULL DEFAULT 50
    CHECK (commission_pct >= 0 AND commission_pct <= 100),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PAID')),
  paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ,
  paid_note TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll_period_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  line_type TEXT NOT NULL CHECK (line_type IN ('APPOINTMENT','MANUAL')),
  -- NULL en líneas manuales y en copias de sobrantes (la cita
  -- original ya tiene su propia línea en el período pagado).
  appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
  carried_from_period_id UUID REFERENCES payroll_periods(id) ON DELETE SET NULL,
  line_date DATE NOT NULL,
  -- Snapshot de la hora de la cita (para corroborar la agenda).
  starts_at TIMESTAMPTZ,
  client_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  -- Tarifa original de referencia (lo que el tarifario decía).
  tariff_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  surplus BOOLEAN NOT NULL DEFAULT false,
  settled_mode TEXT CHECK (settled_mode IS NULL OR settled_mode IN ('PAID_NOW','CARRIED')),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Una cita solo se liquida una vez en TODA la cuenta.
  UNIQUE (account_id, appointment_id)
);

CREATE TABLE IF NOT EXISTS payroll_period_deductions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  -- NULL = deducción manual (no toca préstamos).
  loan_payment_id UUID REFERENCES payroll_loan_payments(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  value NUMERIC(14,2) NOT NULL CHECK (value >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- El abono recuerda en qué liquidación fue descontado.
ALTER TABLE payroll_loan_payments
  ADD COLUMN IF NOT EXISTS applied_period_id UUID
  REFERENCES payroll_periods(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payroll_periods_account_user
  ON payroll_periods(account_id, assigned_user_id, date_from, date_to);
CREATE INDEX IF NOT EXISTS idx_payroll_period_lines_period
  ON payroll_period_lines(period_id);
CREATE INDEX IF NOT EXISTS idx_payroll_period_lines_appointment
  ON payroll_period_lines(account_id, appointment_id)
  WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payroll_period_lines_surplus
  ON payroll_period_lines(account_id, surplus)
  WHERE surplus;
CREATE INDEX IF NOT EXISTS idx_payroll_period_deductions_period
  ON payroll_period_deductions(period_id);

ALTER TABLE payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_period_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_period_deductions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payroll_periods_select ON payroll_periods;
CREATE POLICY payroll_periods_select ON payroll_periods
  FOR SELECT USING (appointment_read_allowed(account_id, assigned_user_id));
DROP POLICY IF EXISTS payroll_periods_insert ON payroll_periods;
CREATE POLICY payroll_periods_insert ON payroll_periods
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_periods_update ON payroll_periods;
CREATE POLICY payroll_periods_update ON payroll_periods
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS payroll_periods_delete ON payroll_periods;
CREATE POLICY payroll_periods_delete ON payroll_periods
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Líneas y deducciones se leen por su período padre; se escriben
-- solo si el período padre es de un admin+ de la cuenta.
DROP POLICY IF EXISTS payroll_period_lines_select ON payroll_period_lines;
CREATE POLICY payroll_period_lines_select ON payroll_period_lines
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM payroll_periods p
      WHERE p.id = payroll_period_lines.period_id
        AND appointment_read_allowed(p.account_id, p.assigned_user_id)
    )
  );
DROP POLICY IF EXISTS payroll_period_lines_write ON payroll_period_lines;
CREATE POLICY payroll_period_lines_write ON payroll_period_lines
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM payroll_periods p
      WHERE p.id = payroll_period_lines.period_id
        AND is_account_member(p.account_id, 'admin')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM payroll_periods p
      WHERE p.id = payroll_period_lines.period_id
        AND is_account_member(p.account_id, 'admin')
    )
  );

DROP POLICY IF EXISTS payroll_period_deductions_select ON payroll_period_deductions;
CREATE POLICY payroll_period_deductions_select ON payroll_period_deductions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM payroll_periods p
      WHERE p.id = payroll_period_deductions.period_id
        AND appointment_read_allowed(p.account_id, p.assigned_user_id)
    )
  );
DROP POLICY IF EXISTS payroll_period_deductions_write ON payroll_period_deductions;
CREATE POLICY payroll_period_deductions_write ON payroll_period_deductions
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM payroll_periods p
      WHERE p.id = payroll_period_deductions.period_id
        AND is_account_member(p.account_id, 'admin')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM payroll_periods p
      WHERE p.id = payroll_period_deductions.period_id
        AND is_account_member(p.account_id, 'admin')
    )
  );
