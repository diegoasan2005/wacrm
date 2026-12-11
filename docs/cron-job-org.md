# Configurar cron-job.org para la sincronización automática (transacciones y automatizaciones)

**Fecha:** 2026-12-11 · **Aplica a:** deployed en `https://luzdy.beauty` (Vercel)

Guía operativa para programar las peticiones que disparan los procesos de fondo. Los módulos **no** traen un programador interno: un servicio externo ("pinger") debe llamar los endpoints GET con su secreto, cada cierto tiempo. Aquí se usa **cron-job.org** (gratis, permite headers personalizados y frecuencia de 1 minuto).

> 🔒 **Seguridad:** en este documento NUNCA se escriben los valores reales de los secretos. Donde vea `<MARCADOR>`, reemplace por el valor correspondiente de sus variables de entorno y no lo comparta por chat, correo ni capturas de pantalla.

---

## 1. Qué endpoints existen y qué necesitan

| Endpoint | Para qué sirve | Header requerido | Valor del header | Frecuencia |
|---|---|---|---|---|
| `GET https://luzdy.beauty/api/transactions/cron` | Sincronización automática de transacciones bancarias (Delta Query cada 5 min por buzón) | `x-cron-secret` | valor de `TRANSACTIONS_CRON_SECRET` | cada 1 minuto |
| `GET https://luzdy.beauty/api/automations/cron` | Drenar esperas ("Wait steps") de automatizaciones | `x-cron-secret` | valor de `AUTOMATION_CRON_SECRET` | cada 1 minuto |
| `GET https://luzdy.beauty/api/flows/cron` | Recuperar ejecuciones de flujos abandonadas | `x-cron-secret` | valor de `AUTOMATION_CRON_SECRET` | cada 1–5 minutos |

**Importante:** son **secretos distintos por módulo** (decisión de diseño: clave de transacciones dedicada). Un solo ping no puede llevar los dos valores en el mismo header `x-cron-secret`, por lo que se crean **cronjobs separados**, uno por endpoint con su propio secreto.

**Requisito previo:** la variable de entorno correspondiente debe estar configurada en Vercel (Settings → Environment Variables) y el proyecto redesplegado. Si falta, el endpoint responde **503** y el cronjob marcará errores — eso es esperado hasta configurarla.

---

## 2. Crear el cronjob de transacciones (paso a paso)

1. Entre a <https://cron-job.org> y cree una cuenta gratuita (o inicie sesión).
2. Panel → **Cronjobs** → botón **"+ Create Cronjob"**.
3. **Title:** `Transacciones - sync bancaria`
4. **URL:** `https://luzdy.beauty/api/transactions/cron`
5. **Schedule (Programación):** deje el intervalo en **"Every minute"** (cada 1 minuto). La frecuencia real de sincronización por buzón (5 minutos por defecto) la controla la aplicación con su propia agenda — el ping cada minuto solo garantiza puntualidad.
6. Abra la sección **"Advanced"**:
   - **Headers** → agregue uno:
     - **Name / Nombre:** `x-cron-secret`
     - **Value / Valor:** el valor de su variable `TRANSACTIONS_CRON_SECRET` (no lo escriba en el título ni en la URL — solo aquí).
   - **Notification** (opcional): active "Notify on failure" con su correo para enterarse si los pings fallan.
7. **Save / Crear**.

### 7. Repetir para automatizaciones (si usa Wait steps)

Cree un **segundo** cronjob idéntico cambiando:

- **Title:** `Automatizaciones - cron`
- **URL:** `https://luzdy.beauty/api/automations/cron`
- **Header `x-cron-secret`:** el valor de `AUTOMATION_CRON_SECRET` (distinto al anterior)

(Y un tercero para `/api/flows/cron` con el mismo secreto de automatizaciones, solo si usa Flujos.)

---

## 3. Probar y verificar

1. En el cronjob recién creado, pulse **"Run now"** (Ejecutar ahora).
2. Revise el resultado de la ejecución (History / última ejecución):
   - **HTTP 200** con cuerpo `{"ran":0}` → correcto. `ran` = cuántas conexiones de correo se intentaron sincronizar en ese disparo (0 es normal sin buzones vencidos).
   - **HTTP 401** `{"error":"Unauthorized"}` → el header `x-cron-secret` no coincide con la variable del despliegue. Copie el valor de nuevo desde Vercel y actualícelo en cron-job.org.
   - **HTTP 503** `{"error":"cron not configured"}` → la variable no existe en Vercel o no se redesplegó después de agregarla.
3. Verificación equivalente por terminal (opcional):

   ```bash
   curl -H "x-cron-secret: <SU_SECRETO>" https://luzdy.beauty/api/transactions/cron
   ```

---

## 4. Notas de seguridad

- El valor del header queda almacenado en su cuenta de cron-job.org: proteja esa cuenta con 2FA y una contraseña propia.
- Si sospecha fuga del secreto: genere uno nuevo (`openssl rand -hex 32`), actualícelo en Vercel (→ Redeploy) y en cron-job.org. Los dos cambios deben hacerse juntos; mientras tanto el cron devolverá 401 (la sync manual desde la app no se ve afectada).
- Nunca pegue el secreto en la URL como parámetro (`?secret=…`) — los endpoints lo rechazan y las URLs quedan en logs.
- No reutilice el secreto de transacciones para automatizaciones ni viceversa.

---

## 5. Problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| 503 `cron not configured` | Variable ausente en Vercel o sin redeploy | Agregarla y hacer Redeploy |
| 401 `Unauthorized` | Valor del header distinto al de Vercel | Copiar el valor exacto (sin espacios ni comillas) |
| Pings OK pero nada se sincroniza | No hay buzones autorizados/con carpeta, o la integración Microsoft está desactivada | Revisar Config. transacciones → Cuentas de correo y Microsoft Graph |
| Cron-job.org reporta timeouts intermitentes | Frio-start de Vercel o latencia puntual | Normal — el siguiente ping lo recupera; active notificaciones de fallo solo si se acumulan |
