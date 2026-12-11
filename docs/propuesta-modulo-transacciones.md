# Propuesta: Módulo de transacciones bancarias (Microsoft Graph → Hotmail/Outlook)

**Fecha:** 2026-12-10 · **Estado:** ✅ aprobada (decisiones 1–6 de la dueña incorporadas) e implementada
**Base:** especificación completa de 99 secciones + análisis de la arquitectura actual del proyecto.
**Decisiones aprobadas:** OAuth sin dependencias nuevas; clave de cifrado **dedicada** (`TRANSACTIONS_ENCRYPTION_KEY`); secreto de cron **dedicado** (`TRANSACTIONS_CRON_SECRET`); menú con la estructura actual (visible por defecto, ocultable por rol); exportación solo CSV; rutas `/transacciones` + `/configuracion-transacciones` y tablas `transaction_*`.

---

## 1. Alcance en una frase

Implementar, sobre el proyecto actual y sin tecnologías nuevas, dos opciones de menú independientes (**Dashboard de transacciones** y **Configuración de transacciones**) que permitan conectar cuentas Hotmail/Outlook vía Microsoft Graph (OAuth delegado), leer notificaciones de Bancolombia de una carpeta específica, extraer ingresos con un motor 100 % configurable (remitentes, reglas, exclusiones, regex, plantillas), sincronizar automáticamente cada 5 minutos sin usuarios conectados, evitar duplicados, y ofrecer consulta/verificación/conciliación/auditoría de cada movimiento.

---

## 2. Análisis del proyecto actual — qué se reutiliza (obligatorio según §2–§3, §8, §27, §51)

| Requerimiento de la especificación | Mecanismo existente en el proyecto | Decisión |
|---|---|---|
| Cifrado autenticado de credenciales (§27–§28) | `src/lib/whatsapp/encryption.ts` — **AES-256-GCM** (iv:ct:tag hex), clave en env `ENCRYPTION_KEY` (fuera de la BD) | **Reutilizar** tal cual |
| Dominio / URL base (§18) | `NEXT_PUBLIC_SITE_URL` + helper `src/lib/site-url.ts` (hoy `https://luzdy.beauty`) | **Reutilizar** → URI = `NEXT_PUBLIC_SITE_URL + /api/microsoft/callback` |
| Tareas programadas sin usuario (§51) | Endpoints GET internos con header `x-cron-secret` + `timingSafeEqual` (`src/app/api/automations/cron/route.ts`), invocados por pinger externo | **Reutilizar el patrón y el mismo secreto `AUTOMATION_CRON_SECRET`** (no se crea variable nueva) |
| Contexto de propiedad (§72) | Multi-tenant por `accounts.id`; toda fila lleva `account_id`; RLS con `is_account_member(account_id, min_role)` | **Reutilizar** en todas las tablas nuevas |
| Roles y autorización (§5) | `owner > admin > agent > viewer`; `getCurrentAccount()` / `requireRole()` / `toErrorResponse()` en `src/lib/auth/`; permisos por módulo como predicados puros (patrón `src/lib/appointments/permissions.ts`) | **Reutilizar** + módulo nuevo `src/lib/transactions/permissions.ts` (no se crea sistema de permisos paralelo) |
| Menú (§4) | Array `navItems` en `src/components/layout/sidebar.tsx` + visibilidad por rol en `accounts.role_nav_config` (migración 055) + `NAV_KEYS` en `src/lib/auth/role-visibility.ts` | **Reutilizar**: 2 entradas nuevas con icono/ruta/clave propias |
| Protección de rutas | `protectedPaths` en `src/middleware.ts` (+ `src/middleware.test.ts` que valida cobertura) | Añadir las 2 rutas nuevas |
| Pestañas internas (§13) | `src/components/ui/tabs.tsx` + patrón `?tab=` de `src/app/(dashboard)/settings/page.tsx` | **Reutilizar** el patrón en página independiente |
| Tablas, modales, forms, cards, badges, selects, switch | `src/components/ui/*` (base-ui + cva), `sonner` para toasts | **Reutilizar** |
| Gráficos (§62) | `recharts` (ya está en el proyecto) | **Reutilizar**, sin librerías nuevas |
| Auditoría (§88) | Patrón por módulo: tabla `*_history` append-only alimentada por trigger AFTER (ej. `appointment_history`, migración 047) | **Reutilizar el patrón** (`transaction_audit_log`) |
| Notificaciones (§87) | Tabla `notifications` (migración 027) con CHECK de `type` | **Ampliar el CHECK** con los 8 tipos bancarios |
| Datos en tiempo real (§67) | Publicación `supabase_realtime` (patrón de migraciones) | Añadir `transaction_movements` |
| Procesos de fondo con permisos elevados | Cliente service-role lazy (`src/lib/automations/admin-client.ts`) | Mismo patrón (`src/lib/transactions/admin-client.ts`) |
| Errores localizados de BD | `src/lib/appointments/server-errors.ts` | Patrón equivalente |
| i18n (§2) | `next-intl` con catálogos cerrados `messages/{es,en,ko,pt}.json`; locale `es` | Toda clave nueva en **los 4 archivos** |
| Pruebas (§90) | `vitest`, tests co-ubicados `*.test.ts` | Tests unitarios del motor/permisos/duplicados con mocks de Graph |
| Fechas/moneda (§74) | `date-fns` + `@date-fns/tz` | TZ `America/Bogota`, dinero `numeric(18,2)` |

**Variables de entorno nuevas: ninguna.** No se crean `MICROSOFT_*`, ni `TRANSACTIONS_ENCRYPTION_KEY`, ni `TRANSACTIONS_CRON_SECRET`: el modelo híbrido se resuelve con `ENCRYPTION_KEY`, `NEXT_PUBLIC_SITE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `AUTOMATION_CRON_SECRET` ya existentes (justificación por parámetro en §5).

---

## 3. Decisiones de arquitectura (adaptaciones justificadas)

**D1 — OAuth 2.0 Authorization Code + PKCE implementado a mano, sin dependencia nueva.**
Microsoft Identity Platform se consume con `fetch` puro (`login.microsoftonline.com/consumers/oauth2/v2.0` + `graph.microsoft.com/v1.0`), igual que la integración WhatsApp/Meta existente (que también es `fetch` puro). `@azure/msal-node` aportaría poco: su caché de tokens es en memoria y habría que adaptarla de todos modos; necesitamos control total de state de un solo uso, PKCE y almacenamiento cifrado propio. Alternativa (si la prefieres): usar `@azure/msal-node`.

**D2 — Cifrado: clave dedicada `TRANSACTIONS_ENCRYPTION_KEY` con AES-256-GCM propio del módulo.**
Decisión de la dueña: la clave de WhatsApp y la de transacciones protegen secretos distintos y **no deben ser la misma**. `src/lib/transactions/crypto.ts` implementa AES-256-GCM autenticado (iv aleatorio por operación, etiqueta, formato versionado `v1:iv:ct:tag`) con la variable dedicada; la clave vive solo en el entorno, nunca en la BD.

**D3 — Cron: secreto dedicado `TRANSACTIONS_CRON_SECRET`.**
Decisión de la dueña: no es el mismo secreto que `AUTOMATION_CRON_SECRET`. `/api/transactions/cron` valida su propio header `x-cron-secret` con `timingSafeEqual` (503 si no está configurado), mismo patrón que automations.

**D3 — Permisos: matriz por rol en `src/lib/transactions/permissions.ts`, no tabla nueva de permisos.**
El proyecto no tiene sistema de permisos granular en BD; su convención para módulos grandes son predicados puros por módulo consumidos desde UI y API y re-validados en RLS. Mapeo propuesto (ajustable):

| Permiso (espec. §5) | Rol mínimo |
|---|---|
| Ver dashboard, transacciones, detalle, correo origen | `viewer` |
| Verificar / rechazar / conciliar / anular conciliación / asociar contacto | `admin` |
| Sincronización manual, reprocesar, exportar, ver auditoría | `admin` |
| Configuración: bancos, cuentas, correos, remitentes, reglas, exclusiones, regex, plantillas, simulador, publicar | `admin` |
| Integración Microsoft: credenciales, Client Secret, activar/desactivar integración | `owner` |

La visibilidad de las dos opciones de menú usa el mecanismo existente (`role_nav_config`): **por defecto visibles y ocultables por rol desde Ajustes → Roles & access** (así funciona todo el menú actual). Los actions sensibles quedan además blindados por rol en backend, de modo que ocultar no es la única protección (§5 lo exige explícitamente).

**D4 — Exactamente dos opciones de menú independientes** (§4): rutas `/transacciones` y `/configuracion-transacciones`, claves de visibilidad `transacciones` y `configuracionTransacciones`, iconos propios (p. ej. `Wallet` y `Settings2`), sin opción padre.

**D5 — Configuración de transacciones es página propia** con pestañas internas vía `?tab=` (patrón de Ajustes), **no** una sección dentro de Ajustes generales (§4.3).

**D6 — Datos iniciales por acción "Cargar datos iniciales" en la UI, sin seed masivo.**
El proyecto es multi-tenant: la migración **no** inserta la integración ni Bancolombia en todas las cuentas. Se agrega el botón (ya previsto en §22) que precarga el formulario con los valores no confidenciales de la app Entra ID "Bancolombia Movimientos" (Client ID `db997b9e-4298-4794-9e40-435c45739a09`, Object ID `e4c17b88-baa8-4d59-bf9f-0fa2d5f1c5ad`, Directory `b31c9a32-…`, tenant `consumers`, carpeta `BANCOLOMBIA_MOVIMIENTOS`, 5 min, `isActive=false`) y otro equivalente para crear la entidad bancaria Bancolombia. El Client Secret **nunca** viaja en seed/migración/código; se ingresa por la UI.

**D7 — Expresiones regulares: motor nativo con blindajes (sin dependencia nativa RE2).**
RE2 requiere binario nativo (complicaría el build/deploy). Blindajes: validación de sintaxis y longitud (≤500 chars), límite de reglas por plantilla, límite de tamaño del texto evaluado (100k), presupuesto de tiempo por mensaje y por sincronización, `try/catch` por regla (un error no detiene el lote; la regla problemática se marca y se continúa), detección heurística de patrones catastróficos en el CRUD. Limitación honesta: un regex individual no es interrumpible a mitad de ejecución en Node; los límites de entrada lo hacen impráctico en la práctica.

**D8 — Cron: `/api/transactions/cron` con secreto dedicado `TRANSACTIONS_CRON_SECRET`** (header `x-cron-secret`). El pinger externo que ya existe para automations puede invocar ambos endpoints; con pinger cada 1 minuto, la frecuencia de 5 min por conexión se respeta por `next_sync_at`.

**D9 — Dinero y fechas:** `numeric(18,2)` (nunca float); `transaction_date` (date) y `transaction_time` (time, nullable) separados de `received_at`/`processed_at` (timestamptz); TZ `America/Bogota`; si el correo no trae hora, se guarda null y el movimiento muestra advertencia (§74).

**D10 — Exportación: CSV (con BOM UTF-8 y blindaje anti-inyección de fórmulas).** No existe librería Excel en el proyecto y la spec solo pide Excel "cuando sea compatible"; el CSV abre en Excel. Sin dependencia nueva.

---

## 4. Modelo de datos (migraciones 065–067)

Convenciones respetadas: `snake_case` sin prefijo `tbl_`, prefijo de dominio `transaction_*` (como `appointment_*`), `account_id NOT NULL REFERENCES accounts(id) ON DELETE CASCADE` (excepto donde la historia debe sobrevivir — se usa `ON DELETE SET NULL` hacia contacto), RLS `<tabla>_<operación>` con `is_account_member`, trigger `set_updated_at`, CHECKs nombrados, índices `idx_<tabla>_<propósito>` (parciales cuando aplique), cabecera idempotente con bloque de comentarios. Todas idempotentes y no destructivas.

**Migración `065_transaction_core.sql`** — configuración:
- `transaction_settings` (1 fila por cuenta): estado del procesamiento, sync automática, TZ, moneda, fecha inicial de importación, máx. mensajes por ejecución, reintentos, timeout, políticas (duplicados, no identificados, incompletos, retención), notificaciones on/off, modo estricto, almacenar contenido de excluidos (off por defecto).
- `transaction_microsoft_integrations`: nombre, descripción, client_id, object_id, directory_id, tenant_id (CHECK: consumers|organizations|common|uuid), secret_id, secret_desc, secret_expires_at, default_folder, sync_interval_minutes, estado (`NOT_CONFIGURED/PENDING_VALIDATION/ACTIVE/INVALID_CONFIGURATION/SECRET_EXPIRING/SECRET_EXPIRED/DISABLED/ERROR`), última validación, versión publicada. **Sin** redirect URI/authority/graph url/scopes como columnas (se derivan en servidor, §69).
- `transaction_microsoft_credentials`: client_secret **cifrado** + metadatos; RLS restringida (sin SELECT para clientes; acceso solo service-role/servidor).
- `transaction_banks`: entidades bancarias (código, nombre, corto, país, moneda, sitio, logo, color, estado).
- `transaction_bank_accounts`: entidad FK, nombre, tipo (ahorros|corriente|billetera|depósito|otro), titular, últimos 4 dígitos, número enmascarado, moneda, fecha inicial, observaciones, estado.
- `transaction_email_connections`: integración FK, correo, proveedor, ms_account_id estable, carpeta (nombre + folder_id real), fecha inicial, frecuencia (null = hereda), sync auto on/off, estado de autorización, última/última exitosa/próxima sync, último error, reintentos, **delta_link/cursor**, `locked_until` + `lock_token` (bloqueo atómico).
- `transaction_email_tokens`: access/refresh tokens **cifrados** por conexión (+ expiración, metadatos); RLS solo servidor.
- `transaction_bank_account_emails`: N:M cuenta bancaria ↔ conexión de correo.

**Migración `066_transaction_rules.sql`** — motor configurable:
- `transaction_senders` (remitentes autorizados): email exacto o dominio (+subdominios), banco FK opcional, conexión FK opcional, prioridad, estado.
- `transaction_filter_groups` + `transaction_filter_rules`: campo (sender|domain|recipient|subject|body|normalized_text), operador (contains|not_contains|equals|not_equals|starts|ends|regex|not_regex), valor, case/acento-insensitive, tipo (inclusión|exclusión|clasificación|banco|cuenta|plantilla), grupo con AND/OR, alcance (general|banco|cuenta|correo|plantilla), prioridad, estado.
- `transaction_exclusions`: tipo (email|domain|subdomain|pattern|subject|content_regex|keyword), campo, operador, valor, alcance, prioridad, estado + **ingreso masivo** (multi-línea desde la UI).
- `transaction_extraction_rules` (regex): patrón + flags, campo origen, campo destino (valor|moneda|fecha|hora|tipo|cuenta|últimos dígitos|ordenante|identificación|banco origen|referencia|comprobante|autorización|descripción), grupo de captura, transformación (catálogo cerrado §43), obligatorio, prioridad, estado, versión.
- `transaction_templates`: banco FK, tipo de movimiento, campos obligatorios, prioridad, versión, estado (draft/active/disabled).
- `transaction_config_versions`: snapshots JSONB publicados (quién, cuándo, qué cambió) para PREVIEW/SIMULAR/APLICAR y restauración (§56).

**Migración `067_transaction_operations.sql`** — operación:
- `transaction_email_messages`: metadatos de mensajes procesados (message_id inmutable, internet_message_id, remitente, asunto, recibido, resultado del procesamiento, motivo `EXCLUDED_EMAIL…PROCESSED`, plantilla aplicada, campos extraídos JSONB, contenido del cuerpo **solo** si la política lo permite).
- `transaction_movements`: la transacción (§71 completo): tipo (enum `TRANSFERENCIA_RECIBIDA…NO_IDENTIFICADO`), `amount numeric(18,2)`, moneda, fecha/hora efectiva, recibido, procesado, ordenante + identificación, banco origen, cuenta origen enmascarada, referencia, autorización, descripción, contacto FK nullable, estados independientes: procesamiento (`PENDING/PROCESSED/IGNORED/EXCLUDED/DUPLICATE/REVIEW_REQUIRED/ERROR`), verificación (`DETECTED/PENDING_VERIFICATION/VERIFIED/REJECTED/REVERSED`), conciliación (`UNRECONCILED/SUGGESTED/PARTIALLY_RECONCILED/RECONCILED/CANCELLED`), plantilla+versión aplicada, fingerprint de duplicados.
- `transaction_reconciliations`: conciliaciones totales/parciales (valor, contacto/registro relacionado, usuario, observaciones, estado activo/anulada); validación transaccional de que la suma activa ≤ valor del movimiento.
- `transaction_sync_runs`: historial de ejecuciones (§54 completo: conteos, duración, estado, errores).
- `transaction_audit_log`: auditoría del módulo (§88: usuario, acción, entidad, id, valores anteriores/nuevos no sensibles, correlación).
- Unicidad/idempotencia: unique `(account_id, email_connection_id, internet_message_id)` en mensajes; unique parcial por fingerprint `(account_id, bank_account, type, amount, txn_date, reference)` donde reference no nulo; coincidencias parciales → `REVIEW_REQUIRED` como posible duplicado (§75).
- Ampliar CHECK `notifications.type` con: `bank_movement_detected`, `bank_movement_verified`, `bank_movement_reconciled`, `bank_movement_reversed`, `bank_sync_failed`, `bank_connection_requires_reconnection`, `microsoft_secret_expiring`, `microsoft_secret_expired`.
- Realtime: agregar `transaction_movements` a `supabase_realtime`.
- RPCs SECURITY DEFINER: reclamo atómico de conexión para sync (`claim_transaction_connection`), registro idempotente de movimiento (`record_transaction_movement`), conciliación con validación de tope (`reconcile_transaction_movement`).

---

## 5. Modelo híbrido — distribución final de la configuración

| Parámetro | Fuente de verdad | Editable en UI |
|---|---|---|
| Nombre/descripción integración, Client ID, Object/Directory/Tenant ID, secret_id/desc/expiración, carpeta predeterminada, frecuencia | BD (`transaction_microsoft_integrations`) | Sí |
| Client Secret, access/refresh tokens | BD **cifrados** AES-256-GCM (`*_credentials` / `*_tokens`), RLS solo servidor | Secret: solo reemplazo |
| Redirect URI | Derivada: `NEXT_PUBLIC_SITE_URL` (existente) + `/api/microsoft/callback` | No (solo lectura + copiar) |
| Authority | Derivada del tenant (`https://login.microsoftonline.com/{tenant}`) | No |
| Graph URL | Constante servidor `https://graph.microsoft.com/v1.0` | No |
| Scopes | Constante servidor: `openid profile offline_access User.Read Mail.Read` | No |
| Clave de cifrado | Env `ENCRYPTION_KEY` (existente) | No |
| Protección del cron | Env `AUTOMATION_CRON_SECRET` (existente, reutilizado) | No |
| Configuración operativa (settings, reglas, exclusiones, plantillas, frecuencias por conexión) | BD | Sí |
| Contexto de ejecución de fondo | `SUPABASE_SERVICE_ROLE_KEY` (existente) | No |

Caché de configuración efectiva en memoria del servidor con invalidación explícita al publicar/editar/activar/desactivar (§12); nunca se cachea el secreto descifrado.

---

## 6. Menú, rutas y permisos

- Sidebar: `Dashboard de transacciones` → `/transacciones` (icono `Wallet`), `Configuración de transacciones` → `/configuracion-transacciones` (icono `Settings2`); claves i18n en namespace `Sidebar`; visibilidad por `role_nav_config`; `NAV_KEYS` + `protectedPaths` + `middleware.test.ts` actualizados.
- Páginas: `src/app/(dashboard)/transacciones/page.tsx`, `src/app/(dashboard)/configuracion-transacciones/page.tsx` (client components con `<RequireRole>` y fail-closed como el resto).
- API (todas con `getCurrentAccount()` + predicados de `lib/transactions/permissions.ts` + `toErrorResponse`, y `.eq("account_id", …)` explícito):
  `/api/transactions/{settings,integration,banks,bank-accounts,connections,senders,rules,exclusions,regex-rules,templates,versions,simulate,movements,dashboard,sync,cron,export,audit}`, sub-rutas `[id]` y acciones (`/[id]/verify|reject|reconcile|reprocess|contact|folders|sync|disconnect|publish|duplicate|restore|test`), y **`/api/microsoft/callback`** (ruta exacta exigida; `/api/transactions/connections/[id]/authorize` inicia el flujo).
- OAuth: `state` firmado (HMAC con la sesión/usuario iniciador, un solo uso, expira en 10 min), PKCE en cookie httpOnly temporal, validación de callback contra destinos oficiales de Microsoft (anti-SSRF), todo el intercambio en servidor.

---

## 7. Motor de procesamiento (§38–§47)

`src/lib/transactions/engine/` — pipeline por mensaje, independiente y tolerante a fallos por mensaje (un error no detiene el lote; el cursor solo avanza con resultados duraderos):

1. Config activa + validación de integración → 2. conexión autorizada + bloqueo atómico → 3. token válido (renovación con anti-concurrencia) → 4. metadatos del mensaje → 5. normalizar remitente/dominio/asunto → 6. **exclusiones por metadatos** → 7. remitentes autorizados → 8. cuerpo solo para candidatos → 9. HTML→texto seguro → 10. normalizar → 11. **exclusiones por contenido** → 12. identificar banco → 13. plantilla (prioridad/versión) → 14. reglas AND/OR → 15. regex → 16. transformaciones → 17. cuenta destino (ambigua → revisión, nunca asignación automática) → 18. exclusiones específicas → 19. campos obligatorios + consistencia → 20. señales de autenticidad → 21. duplicados → 22. registrar movimiento o enviar a revisión → 23. log + cursor + métricas → 24. liberar bloqueo.

Reglas de oro implementadas: exclusiones con **prioridad absoluta** (nada se registra, notifica ni envía a IA de un correo excluido; solo metadatos mínimos si la política lo autoriza); una palabra clave sola nunca registra un ingreso; los correos con palabras bancarias de dominios excluidos se descartan; Delta Query (`/me/mailFolders/{id}/messages/delta`) con manejo de `nextLink/deltaLink`, cursor por conexión+carpeta, `Prefer: IdType="ImmutableId"`, reintentos con backoff y `Retry-After`; solo metadatos al inicio (sin adjuntos, sin imágenes remotas, sin seguir enlaces).

---

## 8. Sincronización (§48–§54)

- Cron GET `/api/transactions/cron` (secreto existente): reclama conexiones vencidas con `UPDATE … WHERE next_sync_at <= now() AND locked_until < now() RETURNING` (atómico, sin dobles ejecuciones), procesa y agenda la próxima.
- Sincronización manual (Dashboard, Configuración, tarjeta de conexión) usa **el mismo motor**, con los mismos permisos y bloqueos.
- Historial completo por ejecución en `transaction_sync_runs` + reprocesamiento autorizado (mensajes fallidos, revisión, rangos) con impacto estimado previo y auditoría.

---

## 9. Interfaz

**Dashboard `/transacciones`:** encabezado con estado de sync e integración + acciones (Actualizar = relee BD · Sincronizar ahora = ejecuta motor); filtros dinámicos (17 filtros + rápidosHoy…Año, mes actual por defecto, fecha efectiva por defecto); 10 cards de indicadores (totales calculados sobre **todo** el conjunto filtrado desde la BD, nunca sobre la página visible; separación por moneda); gráficos recharts (por día/semana/mes, banco, cuenta, tipos, verificación, conciliación, detectado vs verificado); tabla server-side con paginación/orden/búsqueda (patrón `sortable-table-head` existente); modal de detalle en secciones (transacción, bancaria, ordenante, correo, verificación, conciliación, auditoría); export CSV respetando filtros; actualización en tiempo real por realtime conservando filtros.

**Configuración `/configuracion-transacciones`:** pestañas `?tab=` (patrón de Ajustes) con las 13 secciones de §13: General · Microsoft Graph · Bancos · Cuentas bancarias · Correos · Remitentes · Reglas · Expresiones regulares · Exclusiones · Plantillas · Sincronización · Simulador · Historial y auditoría. Formulario de integración con secciones de §22, secreto como campo password ("Credencial configurada" + acción **Actualizar secreto**; vacío = conserva), OAuth (authority/URI/scopes) y Graph URL en solo lectura con botón copiar; botón **Probar configuración** que distingue configuración válida ≠ OAuth comprobado ≠ acceso efectivo a carpeta; estados de integración de §25 con alertas de vencimiento 90/60/30/15/7/1 días reutilizando `notifications`; selector de carpetas post-conexión (duplicados → selección explícita; inexistente → advertencia, sin crear ni cambiar a Inbox); Simulador que ejecuta el mismo motor sin efectos persistentes y muestra el trace completo; PREVIEW/SIMULAR/APLICAR con versionado y restauración.

Todo responsive, con temas existentes, estados de carga/vacío, confirmaciones para acciones sensibles y estados comunicados sin depender solo del color. Claves nuevas en los 4 catálogos i18n.

---

## 10. Fases de implementación (validando cada fase antes de la siguiente)

| Fase | Entregable | Migraciones / archivos clave |
|---|---|---|
| **1. Infraestructura** | Migraciones 065–067, 2 opciones de menú, permisos, i18n, middleware, páginas vacías funcionales | `065/066/067_*.sql`, `sidebar.tsx`, `role-visibility.ts`, `middleware.ts(+test)`, `lib/transactions/permissions.ts(+test)`, `messages/*.json` (×4) |
| **2. Configuración** | Servicio de configuración efectiva + UI General/Integración/Bancos/Cuentas + credenciales cifradas + "Cargar datos iniciales" + Probar configuración | `lib/transactions/{config,errors,admin-client}.ts`, `api/transactions/{settings,integration,banks,bank-accounts}`, componentes |
| **3. Microsoft OAuth** | Autorizar/callback PKCE, tokens cifrados, renovación, conexiones de correo, carpetas, desconexión | `lib/transactions/{oauth,graph}.ts`, `api/microsoft/callback`, `api/transactions/connections/*` |
| **4. Motor** | Senders/reglas/exclusiones/regex/transformaciones/plantillas + versionado PREVIEW/SIMULAR/APLICAR + Simulador | `lib/transactions/engine/*(+tests)`, `api/transactions/{senders,rules,exclusions,regex-rules,templates,versions,simulate}` |
| **5. Sincronización** | Delta Query, cron con bloqueos, sync manual, historial, duplicados | `lib/transactions/sync.ts`, `api/transactions/{sync,cron}`, RPCs 067 |
| **6. Dashboard** | Filtros, cards, gráficos, tabla, detalle, export, realtime | `api/transactions/{dashboard,movements,export}`, componentes `components/transactions/*` |
| **7. Verificación y conciliación** | Verificar/rechazar/conciliar parcial-total/anular, asociar contactos, notificaciones y alertas de secreto | `api/transactions/movements/[id]/*`, RPC conciliación, triggers de notificación |
| **8. Calidad** | Tests (motor, permisos, duplicados, OAuth mock, export), revisión de rendimiento, `docs/modulo-transacciones.md`, CHANGELOG, informe final con tabla de distribución de configuración y compilación `npm run build` | — |

Después de cada fase: `npm run lint`, `npm run typecheck`, `npm run test`, y commit.

---

## 11. Pasos manuales que tendrás que hacer (no automatizables)

1. **Microsoft Entra ID**: registrar la URI de redirección `https://luzdy.beauty/api/microsoft/callback` (tipo *Web*) en la app *Bancolombia Movimientos*; verificar que los tipos de cuenta admitidos incluyan *cuentas personales Microsoft*; **crear un Client Secret nuevo** (el anterior se considera expuesto) y anotar valor + Secret ID + expiración.
2. **Supabase SQL Editor**: aplicar `065`, `066`, `067` (como con 057–064).
3. **Pinger externo**: agregar `/api/transactions/cron` con header `x-cron-secret: <AUTOMATION_CRON_SECRET>` cada 1 minuto (mismo job que automations puede llevar ambos).
4. En la app: Ajustes de perfil → asignar/ocultar las dos opciones por rol; luego el procedimiento inicial de §93 desde la UI (ingresar secreto nuevo, conectar Hotmail, carpeta, banco, reglas, simular, activar).

---

## 12. Riesgos y limitaciones honestas

- **Formatos reales de Bancolombia sin validar**: las regex iniciales son ilustrativas (la spec lo exige así); las plantillas se crean **deshabilitadas** hasta validar con notificaciones reales anonimizadas mediante el Simulador (§91).
- **ReDoS**: motor nativo mitigado con límites (D7); no es interrupción dura por regex individual.
- **OAuth consumers**: las autorizaciones personales pueden vencer por políticas de Microsoft (refresh token ~90 días de inactividad); con sync cada 5 min no habrá inactividad, pero una revocación manual deja la conexión "pendiente de reconexión" — la UI lo comunicará.
- **El cron depende del pinger externo** (igual que automations hoy); sin pinger no hay sync automática (la manual sí funciona).
- **Volumen**: con Delta Query y procesamiento por lotes el costo de Graph es bajo; las agregaciones se hacen en SQL con índices.
- No se toca nada fuera del alcance: agenda, WhatsApp, flujos, etc. quedan intactos (verificado en Fase 8 con la suite existente).

## 13. Fuera de alcance (explícito)

Conciliación por extractos bancarios o APIs bancarias (solo se deja la arquitectura preparada, §81), comunicaciones externas automáticas de confirmación de pago (requieren verificación + configuración, §87), permisos de escritura de correo (`Mail.ReadWrite/Send` nunca se piden), adjuntos, IA externa sobre correos.

---

## 14. Decisiones que quedan sujetas a tu aprobación (además del plan global)

1. **OAuth sin dependencia nueva** (recomendado) vs. `@azure/msal-node`.
2. **Reutilizar `ENCRYPTION_KEY`** (recomendado) vs. clave dedicada `TRANSACTIONS_ENCRYPTION_KEY`.
3. **Cron reutiliza `AUTOMATION_CRON_SECRET`** (recomendado) vs. secreto dedicado.
4. **Menú visible por defecto y ocultable por rol** (convención actual del proyecto) vs. oculto por defecto para `agent`/`viewer`.
5. **Export solo CSV** (recomendado) vs. agregar librería Excel.
6. Rutas `/transacciones` y `/configuracion-transacciones`, y prefijo de tablas `transaction_*` — ¿OK?
