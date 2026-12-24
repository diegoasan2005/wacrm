-- ============================================================
-- EXPORT DE TERCEROS — clientes de la agenda → estructura TER_*
-- (formato de la plataforma de facturación).
--
-- CÓMO USARLO: pegar en el SQL Editor de Supabase y ejecutar. La
-- grilla resultante tiene EXACTAMENTE las columnas TER_* en orden;
-- copiarla a Excel (o al importador de la plataforma).
--
-- QUÉ MAPEA (de la tabla contacts de la agenda):
--   TER_IDENTIFICACION ← identification
--   TER_NOMBRE         ← APELLIDO + ' ' + NOMBRES (mayúsculas)
--   TER_NOMBRE1        ← name completo (aunque tenga 2 palabras)
--   TER_APELLIDO1      ← last_name completo (aunque tenga 2 palabras)
--   TER_EMAIL          ← email
--   TER_CELULAR        ← phone (los teléfonos de la agenda son
--                        celulares con indicativo 57…; si tu
--                        plataforma lo espera en TER_TELEFONO,
--                        mueve la columna en el SELECT final)
--   TER_FECHACUMPLE    ← birth_month + birth_day con año 1900
--                        provisional (la agenda no guarda el año;
--                        ajusta el año o deja que la plataforma lo
--                        pida aparte)
--
-- LOS CÓDIGOS NUMÉRICOS (ciudad 828, clase documento 1204, país
-- 1117, etc.) son de TU plataforma — tomados de tu ejemplo
-- (HURTADO DIANA). Están en el CTE `params`: cámbialos ahí una sola
-- vez si difieren. La agenda NO guarda dirección/ciudad/género:
-- esas columnas salen vacías.
--
-- Solo lectura. El filtro de cuenta usa el nombre de la cuenta;
-- quítalo si quieres exportar todas.
--
-- OMITE (para no duplicar al hacer el insert en el otro sistema):
--   1. Contactos SIN identificación (no se pueden importar).
--   2. Los ya registrados en el otro sistema — lista `excluir`
--      con las identificaciones que trajiste en tu reporte; cada
--      vez que importes una tanda, agrega esas cédulas a la lista.
--
-- SIN NULLS ni TER_ID (owner request 2026-12-23): la consulta NO
-- incluye TER_ID (es el identity de la otra tabla — el sistema lo
-- asigna al importar) y ningún valor sale NULL: los string salen ''
-- y los enteros en 0. Solo TER_FECHACUMPLE/TER_FECHACAMBIACLAVE son
-- fechas (1900-01-01 provisional / NOW()).
-- ============================================================

WITH params AS (
  SELECT
    (SELECT id FROM accounts WHERE name = 'Diego Sanchez') AS account_id,
    -- ─── Códigos de TU plataforma (ajústalos aquí si difieren) ───
    828    AS ciudad1,            -- Pereira (ejemplo)
    1204   AS clase_documento4,   -- CC en tu ejemplo
    1211   AS ente6,
    1117   AS pais3,              -- Colombia
    1220   AS transferencia7,
    'N'    AS autoretenedor,
    13895  AS usu,
    19778  AS empresa,
    0      AS idreplicador,
    7489   AS naturaleza,
    7490   AS regimen,
    4472   AS departamento,
    'CO'   AS codigo_pais,
    'GTQ'  AS codigo_moneda,
    10918  AS responsabilidad_fiscal,
    'A'    AS estado,
    'A'    AS relacion,
    'S'    AS cliente_paga
),
-- ─────────────────────────────────────────────────────────────
-- Terceros YA registrados en el otro sistema: los OMITE para que
-- el insert no los duplique (owner request 2026-12-23). AGREGA
-- aquí las identificaciones nuevas cada vez que importes una tanda.
-- La comparación ignora ceros a la izquierda ("05798…" = "5798…").
-- ─────────────────────────────────────────────────────────────
excluir AS (
  SELECT btrim(x) AS identificacion
  FROM unnest(ARRAY[
    '0',           -- CONSUMIDOR FINAL
    '057985245',   -- SANCHEZ DIEGO
    '1088267022',  -- JIMENEZ LUZ
    '1088303033',  -- CASTAÑEDA ADRIANA
    '1088299492',  -- RAMIREZ JULIANA
    '1089333602',  -- PEREZ NICOLL
    '1093227217',  -- CARDONA VALENTINA
    '1088344652',  -- SERNA YULISSA
    '816002019',   -- ENERGIA DE PEREIRA
    '900276962',   -- D1 SAS
    '10006898',    -- DISTRIBUIDORA GUADALUPE
    '108257132',   -- DANAS DISTRIBUIDORA BELLEZA
    '108284689',   -- LÓPEZ MICHELLE
    '830037946',   -- PANAMERICANA
    '900505989',   -- GLOBUS SISTEMAS SAS
    '42064766',    -- VARELA GLORIA
    '42071968'     -- HURTADO DIANA
  ]) AS x
)
SELECT
  -- SIN la columna TER_ID: es el identity de la otra tabla y lo
  -- asigna el sistema al importar (owner request 2026-12-23).
  -- SIN NULLs: string vacío '' o 0 según el tipo del campo.
  COALESCE(NULLIF(btrim(c.identification), ''), '') AS "TER_IDENTIFICACION",
  COALESCE(UPPER(btrim(concat_ws(' ', c.last_name, c.name))), '') AS "TER_NOMBRE",
  ''                                  AS "TER_DIRECCION",             -- la agenda no guarda dirección
  ''                                  AS "TER_TELEFONO",
  ''                                  AS "TER_FAX",
  COALESCE(NULLIF(btrim(c.email), ''), '') AS "TER_EMAIL",
  COALESCE(NULLIF(btrim(c.phone), ''), '') AS "TER_CELULAR",
  p.ciudad1                           AS "TER_CIUDAD1",
  COALESCE(UPPER(btrim(c.name)), '')  AS "TER_NOMBRE1",
  ''                                  AS "TER_NOMBRE2",
  COALESCE(UPPER(btrim(c.last_name)), '') AS "TER_APELLIDO1",
  ''                                  AS "TER_APELLIDO2",
  p.clase_documento4                  AS "TER_CLASEDOCUMENTO4",
  p.ente6                             AS "TER_ENTE6",
  p.pais3                             AS "TER_PAIS3",
  p.transferencia7                    AS "TER_TRANSFERENCIA7",
  p.autoretenedor                     AS "TER_AUTORETENEDOR",
  p.usu                               AS "TER_USU",
  ''                                  AS "TER_DIGITOVERIFICA",        -- DV del NIT (no aplica para CC)
  p.empresa                           AS "TER_EMPRESA",
  0.000                               AS "TER_CUPOC",
  0.000                               AS "TER_CUPOP",
  ''                                  AS "TER_NOM_CONTACTO",
  p.idreplicador                      AS "TER_IDREPLICADOR",
  p.naturaleza                        AS "TER_NATURALEZA",
  p.regimen                           AS "TER_REGIMEN",
  p.departamento                      AS "TER_DEPARTAMENTO",
  ''                                  AS "TER_SUBDIVISION",
  p.codigo_pais                       AS "TER_CODIGO_PAIS",
  ''                                  AS "TER_CONTRASENA_ACCESO",
  ''                                  AS "TER_TIPO_CONTRASENA",
  NOW()::TIMESTAMP                    AS "TER_FECHACAMBIACLAVE",
  ''                                  AS "TER_CODIGO_POSTAL",
  p.estado                            AS "TER_ESTADO",
  p.relacion                          AS "TER_RELACION",
  -- Cumpleaños: la agenda guarda solo mes y día (sin año) → año 1900
  -- provisional; sin cumpleaños registrado → 1900-01-01 (nunca NULL).
  COALESCE(
    CASE
      WHEN c.birth_month BETWEEN 1 AND 12 AND c.birth_day BETWEEN 1 AND 31
        THEN MAKE_DATE(1900, c.birth_month::INT, c.birth_day::INT)
    END,
    MAKE_DATE(1900, 1, 1)
  )                                   AS "TER_FECHACUMPLE",
  ''                                  AS "TER_GENERO",                -- la agenda no guarda género
  p.codigo_moneda                     AS "TER_CODIGO_MONEDA",
  p.responsabilidad_fiscal            AS "TER_RESPONSABILIDAD_FISCAL",
  p.cliente_paga                      AS "TER_CLIENTE_PAGA"
FROM contacts c
CROSS JOIN params p
WHERE c.account_id = p.account_id
  -- Sin documento no se puede importar como tercero: se omiten.
  AND NULLIF(btrim(c.identification), '') IS NOT NULL
  -- Omite los YA registrados en el otro sistema (lista `excluir`,
  -- comparando también sin ceros a la izquierda).
  AND NOT EXISTS (
    SELECT 1 FROM excluir e
    WHERE btrim(c.identification) = e.identificacion
       OR regexp_replace(btrim(c.identification), '^0+', '') =
          regexp_replace(e.identificacion, '^0+', '')
  )
ORDER BY UPPER(btrim(concat_ws(' ', c.last_name, c.name))), c.created_at;
