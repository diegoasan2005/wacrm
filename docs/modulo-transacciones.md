# Módulo de transacciones bancarias (Microsoft Graph)

**Fecha:** 2026-12-10 · **Estado:** implementado (migraciones 065–067 pendientes de aplicar)

Guía técnica y funcional del módulo. La especificación original (99 secciones) y las decisiones de arquitectura están en `docs/propuesta-modulo-transacciones.md`.

---

## 1. Qué hace

Conecta buzones personales de Hotmail/Outlook vía Microsoft Graph (OAuth delegado, solo lectura `Mail.Read`), lee las notificaciones de movimientos que llegan a una carpeta concreta (p. ej. `BANCOLOMBIA_MOVIMIENTOS`), extrae los ingresos con un motor 100 % configurable y los registra como **movimientos detectados** que luego se verifican y concilian manualmente desde el Dashboard.

Dos opciones de menú independientes:

| Opción | Ruta | Quién la ve |
|---|---|---|
| Transacciones (Dashboard) | `/transacciones` | todos los roles (ocultable por rol en Ajustes → Roles) |
| Config. transacciones | `/configuracion-transacciones` | admin+ para consultar; owner para credenciales/activación |

Matriz de permisos completa: `src/lib/transactions/permissions.ts` (ver = todos; verificar/conciliar/exportar/sincronizar/auditar = admin+; Client Secret y activar/desactivar integración = **solo owner**).

---

## 2. Procedimiento inicial (una sola vez)

1. **Microsoft Entra ID** (manual):
   - En la app *Bancolombia Movimientos* → Authentication → agregar URI de redirección **Web**: `https://luzdy.beauty/api/microsoft/callback` (se genera sola desde `NEXT_PUBLIC_SITE_URL`; cópiala desde la pantalla de integración).
   - Verificar que *Supported account types* incluya **cuentas personales Microsoft** (tenant `consumers`).
   - **Crear un Client Secret nuevo** (el anterior se considera expuesto) y anotar valor + Secret ID + fecha de expiración.
2. **Supabase SQL Editor**: aplicar `065_transaction_core.sql` → `066_transaction_rules.sql` → `067_transaction_operations.sql` (idempotentes, no destructivos).
3. **Variables de entorno** (`.env` del despliegue):
   - `TRANSACTIONS_ENCRYPTION_KEY` — 64 hex (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Clave **dedicada** del módulo; no compartir con `ENCRYPTION_KEY`. Rotarla obliga a reingresar el secreto y reconectar buzones.
   - `TRANSACTIONS_CRON_SECRET` — cadena larga aleatoria para el cron.
4. **Pinger externo**: agregar `GET https://luzdy.beauty/api/transactions/cron` con header `x-cron-secret: <TRANSACTIONS_CRON_SECRET>` cada 1 minuto (mismo job que `/api/automations/cron` puede llevar ambos).
5. En la app (Config. transacciones):
   - **Microsoft Graph → Cargar datos iniciales** (precarga la app Entra + banco Bancolombia) → **Actualizar secreto** (pegar el nuevo Client Secret + Secret ID + expiración) → **Probar configuración** → **Activar integración**.
   - **Cuentas de correo → Conectar cuenta** (ingresar el correo; Microsoft pide login en su ventana) → **Carpeta** (seleccionar `BANCOLOMBIA_MOVIMIENTOS`; si no existe, créala en Outlook/Hotmail y actualiza — la app nunca la crea ni cambia a la bandeja de entrada).
   - **Cuentas bancarias → Relacionar con correos** (vincular cada cuenta con su buzón).
   - **Exclusiones → Ingreso masivo** (correos/dominios personales y laborales).
   - **Remitentes / Reglas / Expresiones regulares / Plantillas**: crear la plantilla del formato real, **Simular** con una notificación real anonimizada, y solo cuando el resultado sea correcto → **Publicar (APLICAR)**. Las plantillas no publicadas jamás procesan.
   - Sincronización → **Sincronizar todo ahora** (primera importación) y verificar en el Dashboard.

---

## 3. Arquitectura

### Modelo híbrido de configuración (fuente única por parámetro)

| Parámetro | Fuente | Editable en UI |
|---|---|---|
| Datos de la app Entra (Client ID, Object/Directory/Tenant, carpeta, frecuencia) | BD `transaction_microsoft_integrations` | sí |
| Client Secret | BD `transaction_microsoft_credentials` **cifrado AES-256-GCM** (`TRANSACTIONS_ENCRYPTION_KEY`), sin policies RLS para clientes | solo reemplazo |
| Tokens OAuth por buzón | BD `transaction_email_tokens` cifrados, server-only | no |
| Redirect URI | `NEXT_PUBLIC_SITE_URL` (existente) + `/api/microsoft/callback` | no (solo lectura + copiar) |
| Authority | derivada del tenant (`login.microsoftonline.com/{tenant}`) | no |
| Graph URL / Scopes | constantes del servidor (`src/lib/transactions/config.ts`): `https://graph.microsoft.com/v1.0`, `openid profile offline_access User.Read Mail.Read` | no |
| Clave de cifrado / secreto de cron | env dedicados | no |
| Configuración operativa (reglas, exclusiones, plantillas, políticas, frecuencias) | BD | sí |

Caché en memoria de 60 s de los parámetros no sensibles, invalidada en cada mutación; **el secreto descifrado nunca se cachea** — se descifra solo cuando una llamada lo necesita.

### Motor de procesamiento (`src/lib/transactions/engine/`)

Pipeline por mensaje (§47 de la spec): exclusión por metadatos → remitente autorizado → **cuerpo solo para candidatos** → exclusión por contenido → plantilla (prioridad + reglas AND/OR) → regex con presupuesto de tiempo/límites ReDoS → transformaciones (catálogo cerrado) → campos obligatorios → valor exacto `numeric(18,2)` → identificación de cuenta por últimos dígitos (ambigua → revisión, nunca asignación automática) → señales de autenticidad (asunto reenviado → revisión) → movimiento **DETECTED** (jamás VERIFIED automático).

Garantías clave:
- Las exclusiones tienen **prioridad absoluta**: un correo excluido no registra, notifica ni guarda contenido.
- Un correo con error no detiene el lote; los errores de regex se registran y la ejecución continúa.
- El cursor Delta solo avanza cuando todo lo procesado quedó persistido.

### Sincronización (`src/lib/transactions/sync.ts`)

- Delta Query (`/me/mailFolders/{id}/messages/delta`) con cursor por conexión+carpeta, `Prefer: IdType="ImmutableId"`, recuperación de cursor inválido (se reinicializa; la idempotencia evita duplicados).
- Bloqueo atómico por conexión (`locked_until`/`lock_token`) — el cron y la sync manual comparten el mismo motor y bloqueos.
- Renovación de access token con el refresh token (cifrado en BD); 401/403 → conexión `RECONNECT_REQUIRED` + notificación.
- Duplicados: chequeo por `internet_message_id` y por fingerprint (cuenta+tipo+fecha+referencia); coincidencia parcial de monto+fecha → `POSSIBLE_DUPLICATE` a revisión; índice único como resguardo de concurrencia.
- Backoff exponencial en errores recuperables; `Retry-After` respetado vía `GraphError`.

### Seguridad

- Client Secret write-only: se guarda cifrado, nunca vuelve al cliente, nunca en logs/auditoría/exportaciones (trigger de auditoría lo elimina del snapshot).
- OAuth: `state` firmado HMAC + nonce de un solo uso en cookie httpOnly + PKCE S256 + verificación de que la cuenta autorizada == cuenta registrada + sesión iniciador == sesión callback. Solo se contacta `login.microsoftonline.com` y `graph.microsoft.com` (anti-SSRF en paginación).
- Regex: validación de sintaxis en el CRUD, heurística anti-ReDoS (`looksCatastrophic`), límites de longitud/cantidad/presupuesto de tiempo por mensaje.
- Export CSV: blindaje anti-inyección de fórmulas (`'` en `=+-@`), BOM UTF-8, audited.
- RLS: todas las tablas con `account_id` + `is_account_member`; credenciales y tokens **sin ninguna policy de cliente** (solo service-role).

### Auditoría y notificaciones

- `transaction_audit_log`: trigger genérico sobre las tablas de configuración + entradas explícitas de verificación/conciliación/exportación/reproceso.
- `transaction_sync_runs`: historial completo por ejecución (contadores, duración, errores por mensaje sin contenido).
- `notifications`: tipos nuevos `bank_movement_detected/verified/reconciled/reversed`, `bank_sync_failed`, `bank_connection_requires_reconnection`, `microsoft_secret_expiring/expired` (alertas de vencimiento a 90/60/30/15/7/1 días, sin repetición diaria).

---

## 4. Uso diario

- **Dashboard**: filtros (17 + rangos rápidos, mes actual por defecto sobre fecha efectiva), cards de totales (detectado/verificado/pendiente/conciliado; exactos, separados por moneda, calculados sobre TODO el conjunto filtrado), gráficos por día y por banco, tabla paginada server-side, modal de detalle con verificación (notas + evidencia bancaria), rechazo, conciliación total/parcial (tope validado transaccionalmente por RPC), asociación de contacto, reprocesamiento y export CSV. Actualización en vivo por Realtime conservando filtros.
- **Reglas de oro**: un correo de banco no es confirmación bancaria — verifica contra evidencia (extracto, app bancaria) antes de marcar VERIFIED; solo los VERIFIED concilian; las correcciones dejan trazabilidad.
- **Simulador**: ejecuta el motor real con traza completa sin efectos; úsalo antes de publicar cualquier cambio de plantillas/reglas.

## 5. Limitaciones conocidas

- Los **formatos reales de Bancolombia no están validados**: las regex de ejemplo son ilustrativas; las plantillas nacen DRAFT/inactivas hasta validarlas con notificaciones reales anonimizadas en el Simulador (spec §91).
- La interrupción de un regex individual no es posible a mitad de ejecución en Node; los límites de entrada/presupuesto lo mitigan (no hay RE2 nativo para no complicar el build).
- La sync automática depende del pinger externo (igual que automatizaciones); la manual no.
- La conciliación con extractos bancarios / APIs bancarias queda preparada en la arquitectura pero fuera de alcance (spec §81).
- La revocación completa del consentimiento de Microsoft se hace desde `account.live.com/consent/Manage` (la app informa esto al desconectar; borrar tokens locales no revoca en Microsoft).
