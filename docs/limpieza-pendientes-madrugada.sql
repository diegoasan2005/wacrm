-- ============================================================
-- LIMPIEZA: PENDIENTE entre 23:00 y 05:59 (hora Colombia) → CANCELADA
-- Decisión de la dueña (14 dic 2026): las citas PENDIENTE en esa
-- ventana son mal registro AM/PM de la encargada y no se tomarán en
-- cuenta — se cancelan en masa. Validado 2026-12-14: 21 citas
-- (scripts/validate-pendientes-madrugada.mjs, lista completa ahí).
--
-- Por qué replica: el trigger appointment_guard_transition exige un
-- perfil de miembro (auth.uid()); desde el SQL Editor no lo hay y el
-- UPDATE normal reventaría con 'Caller is not a member of this
-- account'. Con session_replication_role = replica los triggers se
-- saltan — y por eso esta bloque ESTAMPA A MANO lo que los triggers
-- harían: cancelled_at/cancelled_by y la fila de auditoría.
--
-- Idempotente: si ya se ejecutó, la ventana no encuentra PENDIENTE y
-- no hace nada. Envuelto en transacción: todo o nada.
-- ============================================================

BEGIN;

SET LOCAL session_replication_role = replica;

CREATE TEMP TABLE limpieza_madrugada ON COMMIT DROP AS
SELECT id, account_id
FROM appointments
WHERE status = 'PENDIENTE'
  AND (
    (starts_at AT TIME ZONE 'America/Bogota')::time >= TIME '23:00'
    OR (starts_at AT TIME ZONE 'America/Bogota')::time < TIME '06:00'
  );

UPDATE appointments a
SET status       = 'CANCELADA',
    cancelled_at = now(),
    cancelled_by = (
      SELECT p.user_id
      FROM profiles p
      WHERE p.account_id = a.account_id
        AND p.account_role = 'owner'
      ORDER BY p.created_at ASC
      LIMIT 1
    )
FROM limpieza_madrugada v
WHERE a.id = v.id;

-- Trazabilidad en el historial (mismo vocabulario que el trigger
-- appointment_write_history: action 'updated', OLD→NEW en jsonb).
INSERT INTO appointment_history
  (account_id, appointment_id, action, previous_values, new_values, changed_by)
SELECT
  v.account_id,
  v.id,
  'updated',
  jsonb_build_object('status', 'PENDIENTE'),
  jsonb_build_object('status', 'CANCELADA', 'limpieza_madrugada', true),
  a.cancelled_by
FROM limpieza_madrugada v
JOIN appointments a ON a.id = v.id;

-- Verificación (grilla final del SQL Editor): las filas tocadas.
SELECT to_char(a.starts_at AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY HH24:MI') AS fecha_hora_col,
       c.name || ' ' || COALESCE(c.last_name, '') AS cliente,
       a.service_name,
       a.status,
       a.cancelled_at IS NOT NULL AS cancelada_con_huella
FROM appointments a
LEFT JOIN contacts c ON c.id = a.contact_id
WHERE a.id IN (SELECT id FROM limpieza_madrugada)
ORDER BY a.starts_at;

COMMIT;
