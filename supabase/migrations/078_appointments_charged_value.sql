-- ============================================================
-- 078_appointments_charged_value.sql — Valor del servicio cobrado
--
-- Se registra obligatoriamente al marcar una cita como CONFIRMADA o
-- LLEGA TARDE (owner request 2026-12-14): control de lo que se le
-- va a pagar a la especialista. Las Liquidaciones prefieren este
-- valor al tarifario cuando existe; NULL en los demás estados
-- (PENDIENTE/NO LLEGA/CANCELADA).
--
-- Sin CHECK de BD: las citas CONFIRMADA históricas no lo tienen y
-- la obligatoriedad se aplica en la UI + API.
-- Idempotente — seguro de ejecutar varias veces.
-- ============================================================

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS charged_value NUMERIC(14,2);
