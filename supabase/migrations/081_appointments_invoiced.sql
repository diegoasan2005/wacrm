-- ============================================================
-- 081_appointments_invoiced
--
-- Flag "Facturado" por CITA para Agenda Detalle (owner request
-- 2026-12-16): el control va en el DETALLE (uno a uno con la agenda),
-- NO por servicio — la tabla agenda_detail_service_billing de la
-- migración 080 queda OBSOLETA y se elimina aquí (si 080 no llegó a
-- aplicarse, el DROP es un no-op inocuo).
--
-- appointments.invoiced:
--   - Los toggles pasan por la API admin+ (route invoiced), así que
--     el guard appointment_guard_transition no estorba: un cambio que
--     SOLO toca invoiced no entra en el freeze de fechas pasadas de
--     079 ni cambia estado — el early-return lo deja pasar.
--   - El trigger set_updated_at estampa updated_at: la marca violeta
--     "modificada" de Liquidaciones lo reflejará (es una modificación
--     real de la cita — comportamiento consistente).
--
-- Idempotente — safe to run multiple times.
-- ⚠️ Aplicar vía SQL Editor.
-- ============================================================

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS invoiced BOOLEAN NOT NULL DEFAULT FALSE;

DROP TABLE IF EXISTS agenda_detail_service_billing;
