-- ============================================================
-- GENERADOR DE INSERTS — clientes de la agenda → [dbo].[TBL_TERCEROS]
-- (SQL Server de la plataforma de facturación).
--
-- CÓMO USARLO:
--   1. Pegar este script en el SQL Editor de Supabase y ejecutar.
--   2. La grilla devuelve UNA FILA POR CLIENTE; cada fila es un
--      INSERT completo de T-SQL listo para ejecutar.
--   3. Copie TODA la columna "insert_sql" y péguela en SSMS /
--      su SQL Server, y ejecútela allí.
--
-- SEGURIDAD CONTRA DUPLICADOS: cada INSERT va envuelto en
-- IF NOT EXISTS (por TER_EMPRESA + TER_IDENTIFICACION) … BEGIN…END
-- — si el tercero ya existe en esa empresa de la otra base, esa fila
-- se omite sin error (puede re-ejecutar el lote completo sin
-- riesgo). Si prefiere INSERT "pelados", borre las líneas
-- IF NOT EXISTS / BEGIN / END de cada statement.
--
-- OMITE (owner request 2026-12-23):
--   1. Contactos SIN identificación (no se pueden importar).
--   2. Los ya registrados en el otro sistema — lista `excluir`;
--      agregue ahí las cédulas de cada tanda importada.
--
-- FORMATO DE VALORES (sin NULLs — owner request):
--   - strings '' cuando la agenda no guarda el dato, recortados al
--     tamaño de cada columna (varchar(n)) para que el insert nunca
--     falle por longitud.
--   - enteros 0, decimales 0.000.
--   - fechas T-SQL 'YYYYMMDD HH:MM:SS': TER_FECHACUMPLE con año
--     1900 provisional (la agenda guarda solo mes y día);
--     TER_FECHACAMBIACLAVE = fecha actual.
--   - SIN TER_ID: es IDENTITY(1,1) — la otra tabla lo asigna.
--
-- Los códigos numéricos de su plataforma (ciudad 828, clase
-- documento 1204, etc.) están en el CTE `params`: ajústelos ahí.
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
    'COP'  AS codigo_moneda,
    10918  AS responsabilidad_fiscal,
    'A'    AS estado,
    'A'    AS relacion,
    'S'    AS cliente_paga
),
-- Terceros YA registrados en el otro sistema: los OMITE. La
-- comparación ignora ceros a la izquierda ("05798…" = "5798…").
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
),
base AS (
  SELECT
    c.id,
    COALESCE(NULLIF(btrim(c.identification), ''), '') AS ident,
    COALESCE(UPPER(btrim(concat_ws(' ', c.last_name, c.name))), '') AS nombre,
    COALESCE(NULLIF(btrim(c.email), ''), '') AS email,
    COALESCE(NULLIF(btrim(c.phone), ''), '') AS celular,
    COALESCE(UPPER(btrim(c.name)), '') AS nombre1,
    COALESCE(UPPER(btrim(c.last_name)), '') AS apellido1,
    COALESCE(
      TO_CHAR(
        CASE
          WHEN c.birth_month BETWEEN 1 AND 12 AND c.birth_day BETWEEN 1 AND 31
            THEN MAKE_DATE(1900, c.birth_month::INT, c.birth_day::INT)
        END,
        'YYYYMMDD HH24:MI:SS'
      ),
      '19000101 00:00:00'
    ) AS fechacumple,
    TO_CHAR(NOW(), 'YYYYMMDD HH24:MI:SS') AS fechacambia,
    p.ciudad1::TEXT AS ciudad1,
    p.clase_documento4::TEXT AS clase_documento4,
    p.ente6::TEXT AS ente6,
    p.pais3::TEXT AS pais3,
    p.transferencia7::TEXT AS transferencia7,
    p.autoretenedor AS autoretenedor,
    p.usu::TEXT AS usu,
    p.empresa::TEXT AS empresa,
    p.idreplicador::TEXT AS idreplicador,
    p.naturaleza::TEXT AS naturaleza,
    p.regimen::TEXT AS regimen,
    p.departamento::TEXT AS departamento,
    p.codigo_pais AS codigo_pais,
    p.codigo_moneda AS codigo_moneda,
    p.responsabilidad_fiscal::TEXT AS responsabilidad_fiscal,
    p.estado AS estado,
    p.relacion AS relacion,
    p.cliente_paga AS cliente_paga
  FROM contacts c
  CROSS JOIN params p
  WHERE c.account_id = p.account_id
    -- Sin documento no se puede importar como tercero: se omiten.
    AND NULLIF(btrim(c.identification), '') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM excluir e
      WHERE btrim(c.identification) = e.identificacion
         OR regexp_replace(btrim(c.identification), '^0+', '') =
            regexp_replace(e.identificacion, '^0+', '')
    )
)
SELECT
  -- Guard por EMPRESA + IDENTIFICACIÓN, envuelto en BEGIN/END
  -- (estructura exacta del owner request 2026-12-23) — re-ejecutar
  -- el lote no duplica; borrar el IF…BEGIN/END si quiere insert plano.
  'IF NOT EXISTS (SELECT 1 FROM [dbo].[TBL_TERCEROS] WHERE TER_EMPRESA = '
    || b.empresa || ' AND TER_IDENTIFICACION = ' || quote_literal(b.ident) || ')' || E'\n'
  || 'BEGIN' || E'\n'
  || 'INSERT INTO [dbo].[TBL_TERCEROS]' || E'\n'
  || '  ([TER_IDENTIFICACION], [TER_NOMBRE], [TER_DIRECCION], [TER_TELEFONO], [TER_FAX], [TER_EMAIL], [TER_CELULAR], [TER_CIUDAD1], [TER_NOMBRE1], [TER_NOMBRE2], [TER_APELLIDO1], [TER_APELLIDO2], [TER_CLASEDOCUMENTO4], [TER_ENTE6], [TER_PAIS3], [TER_TRANSFERENCIA7], [TER_AUTORETENEDOR], [TER_USU], [TER_DIGITOVERIFICA], [TER_EMPRESA], [TER_CUPOC], [TER_CUPOP], [TER_NOM_CONTACTO], [TER_IDREPLICADOR], [TER_NATURALEZA], [TER_REGIMEN], [TER_DEPARTAMENTO], [TER_SUBDIVISION], [TER_CODIGO_PAIS], [TER_CONTRASENA_ACCESO], [TER_TIPO_CONTRASENA], [TER_FECHACAMBIACLAVE], [TER_CODIGO_POSTAL], [TER_ESTADO], [TER_RELACION], [TER_FECHACUMPLE], [TER_GENERO], [TER_CODIGO_MONEDA], [TER_RESPONSABILIDAD_FISCAL], [TER_CLIENTE_PAGA])' || E'\n'
  || 'VALUES ('
  || quote_literal(left(b.ident, 20))                                   -- varchar(20)
  || ', ' || quote_literal(left(b.nombre, 450))                         -- varchar(450)
  || ', ' || quote_literal('PEREIRA')                                   -- varchar(250) dirección (default, la agenda no la guarda)
  || ', ' || quote_literal('')                                          -- varchar(20) teléfono
  || ', ' || quote_literal('')                                          -- varchar(20) fax
  || ', ' || quote_literal(left(b.email, 60))                           -- varchar(60)
  || ', ' || quote_literal(left(b.celular, 20))                         -- varchar(20)
  || ', ' || b.ciudad1                                                  -- int NOT NULL
  || ', ' || quote_literal(left(b.nombre1, 30))                         -- varchar(30)
  || ', ' || quote_literal('')                                          -- varchar(30) nombre2
  || ', ' || quote_literal(left(b.apellido1, 30))                       -- varchar(30)
  || ', ' || quote_literal('')                                          -- varchar(30) apellido2
  || ', ' || b.clase_documento4                                         -- int NOT NULL
  || ', ' || b.ente6                                                    -- int NOT NULL
  || ', ' || b.pais3                                                    -- int NOT NULL
  || ', ' || b.transferencia7                                           -- int NOT NULL
  || ', ' || quote_literal(left(b.autoretenedor, 1))                    -- char(1)
  || ', ' || b.usu                                                      -- int NOT NULL
  || ', ' || quote_literal('')                                          -- varchar(5) DV
  || ', ' || b.empresa                                                  -- int NOT NULL
  || ', 0.000, 0.000'                                                   -- decimal(16,3) cupos
  || ', ' || quote_literal('')                                          -- varchar(250) contacto
  || ', ' || b.idreplicador                                             -- int NOT NULL
  || ', ' || b.naturaleza                                               -- int
  || ', ' || b.regimen                                                  -- int
  || ', ' || b.departamento                                             -- int
  || ', ' || quote_literal('')                                          -- varchar(150) subdivisión
  || ', ' || quote_literal(left(b.codigo_pais, 10))                     -- varchar(10)
  || ', ' || quote_literal('')                                          -- varchar(100) contraseña
  || ', ' || quote_literal('')                                          -- char(1) tipo contraseña
  || ', ' || quote_literal(b.fechacambia)                               -- datetime
  || ', ' || quote_literal('')                                          -- char(1) código postal
  || ', ' || quote_literal(left(b.estado, 1))                           -- char(1)
  || ', ' || quote_literal(left(b.relacion, 450))                       -- varchar(450)
  || ', ' || quote_literal(b.fechacumple)                               -- datetime NOT NULL
  || ', ' || quote_literal('F')                                         -- char(1) género (default, la agenda no lo guarda)
  || ', ' || quote_literal(left(b.codigo_moneda, 10))                   -- varchar(10)
  || ', ' || quote_literal(left(b.responsabilidad_fiscal, 250))         -- varchar(250)
  || ', ' || quote_literal(left(b.cliente_paga, 1))                     -- char(1)
  || ');' || E'\n'
  || 'END' AS insert_sql
FROM base b
ORDER BY b.nombre, b.ident;
