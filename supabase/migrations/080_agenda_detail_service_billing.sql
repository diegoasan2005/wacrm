-- ============================================================
-- 080_agenda_detail_service_billing
--
-- Flag "Facturado" por SERVICIO para Agenda Detalle: la dueña marca
-- en la tabla "Totales por servicio" qué servicios ya fueron
-- facturados; cualquier usuario con acceso a la opción (admin+) lo
-- puede marcar y desmarcar (owner request 2026-12-16).
--
-- La llave es (account_id, service_name) — el mismo texto que agrupa
-- la tabla del análisis (los históricos llevan el nombre, no el id
-- del servicio, y así sobrevive a renombres/borrados del catálogo).
--
-- Idempotente — safe to run multiple times.
-- ⚠️ Aplicar vía SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS agenda_detail_service_billing (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  service_name TEXT NOT NULL,
  invoiced BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, service_name)
);

ALTER TABLE agenda_detail_service_billing ENABLE ROW LEVEL SECURITY;

-- Lectura: cualquier miembro (mismo gate de visibilidad del módulo
-- por API admin+; por BD basta membresía).
DROP POLICY IF EXISTS agenda_detail_billing_select ON agenda_detail_service_billing;
CREATE POLICY agenda_detail_billing_select ON agenda_detail_service_billing
  FOR SELECT USING (is_account_member(account_id));

-- Escritura: admin+ (quien tiene acceso a la opción Agenda Detalle).
DROP POLICY IF EXISTS agenda_detail_billing_insert ON agenda_detail_service_billing;
CREATE POLICY agenda_detail_billing_insert ON agenda_detail_service_billing
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS agenda_detail_billing_update ON agenda_detail_service_billing;
CREATE POLICY agenda_detail_billing_update ON agenda_detail_service_billing
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS agenda_detail_billing_delete ON agenda_detail_service_billing;
CREATE POLICY agenda_detail_billing_delete ON agenda_detail_service_billing
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- updated_at automático (mismo helper del esquema 001).
DROP TRIGGER IF EXISTS set_updated_at ON agenda_detail_service_billing;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON agenda_detail_service_billing
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
