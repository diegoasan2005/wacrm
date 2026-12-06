# Análisis: el invitado queda como `owner` en vez del rol enviado (agent)

**Fecha:** 2026-12-06 · **Estado:** ✅ aprobada e implementada (Opción B). Migración `062_bind_invitation_on_signup.sql` + cambios en signup; **la migración debe aplicarse en Supabase SQL Editor** (el resto del cambio es código de la app). El contenido siguiente conserva el análisis original.

## 1. Problema reportado

Cuando se envía una invitación con rol **agent** y la persona crea su cuenta a
través del enlace, la cuenta queda con rol **owner** (dueño de su propia cuenta
personal) en lugar de quedar asignada de una vez con el rol enviado.

## 2. Cómo funciona hoy

El rol invitado **nunca se aplica en el momento del registro**. Está diseñado
como un proceso de dos fases:

**Fase 1 — Registro (aquí nace el owner).** Cada nuevo usuario que se registra,
*venga o no de una invitación*, recibe por base de datos su propia cuenta
personal con rol `owner`:

- El trigger `handle_new_user` (migración `017_account_sharing.sql`, líneas
  659–689) inserta una fila en `accounts` con `owner_user_id = nuevo usuario` y
  crea `profiles` con `account_role = 'owner'`.
- Este trigger se dispara en el instante del `signUp`, antes de verificar el
  correo, y **no tiene conocimiento alguno de las invitaciones**.

**Fase 2 — Aceptación (aquí se aplicaría el rol agent).** El rol enviado solo
se aplica *después*, si el usuario vuelve a llegar autenticado a
`/join/<token>` y pulsa el botón **«Aceptar invitación»**:

1. La página `/join/[token]/page.tsx` llama a `POST /api/invitations/[token]/redeem`.
2. El endpoint (`src/app/api/invitations/[token]/redeem/route.ts`) ejecuta el
   RPC `redeem_invitation` (migración `019_invitation_rpcs.sql`), que mueve el
   `profiles.account_id` y `account_role` del usuario a la cuenta del admin con
   el rol de la invitación (agent) y borra la cuenta personal huérfana.

El registro conserva el token para intentar llegar a la fase 2:
`/signup?invite=<token>` → `emailRedirectTo=/auth/callback?next=/join/<token>`
(`src/app/(auth)/signup/page.tsx:73-76`). Pero es una *cadena de buena
voluntad*: si cualquier eslabón se rompe, la fase 2 nunca ocurre.

## 3. Causa raíz

**El sistema hace exactamente lo que fue programado: todo registro crea un
owner.** El rol agent depende de un paso manual posterior («Aceptar
invitación») que en la práctica se pierde con frecuencia. Escenarios concretos
en los que el invitado queda owner para siempre:

| # | Escenario | Qué pasa |
|---|-----------|----------|
| a | **Plantilla «Confirm signup» con destino fijo.** `docs/auth-emails.md` (líneas 103–105) recomienda cambiar la plantilla de Supabase a la forma `token_hash` con `next=/dashboard` **escrito a mano en la plantilla**. Con esa plantilla, el `next=/join/<token>` que el signup pide vía `emailRedirectTo` **se ignora**: tras verificar el correo la persona cae en `/dashboard` y nunca ve el botón «Aceptar». | Muy probable — es la configuración que el propio repo recomienda |
| b | **Confirmación de correo desactivada en Supabase.** `signUp` devuelve sesión inmediata, pero la página de registro la ignora y muestra «Revisa tu correo» (`signup/page.tsx:95-97` no inspecciona `data.session`). El usuario ya está autenticado, entra directo al dashboard y jamás pasa por `/join`. | Muy probable si la confirmación está apagada |
| c | **Verificación en otro navegador o dispositivo.** El flujo PKCE necesita la cookie *code verifier* del navegador que pidió el correo. Abrir el enlace en otro equipo hace fallar el intercambio → `/login?error=link_invalid` **sin el token de invitación** → dashboard → owner. (La dirección de correo sí queda verificada.) | Frecuente en la vida real |
| d | **La persona no pulsa «Aceptar invitación».** Es un paso manual extra; si cierra la pestaña o no entiende la pantalla, queda owner. | Frecuente |
| e | Cualquier variante donde no se complete la cadena exacta *registrarse → abrir el correo en el mismo navegador → volver a `/join` → pulsar Aceptar*. | — |

Nota: aunque toda la cadena funcione, entre el registro y el clic en «Aceptar»
hay una ventana en la que la persona es owner de su cuenta personal; el admin
no la ve como agente hasta ese momento.

## 4. Opción recomendada — vincular la invitación en el registro

Que el profile **nazca directamente en la cuenta del admin con el rol
invitado**, en el mismo instante del registro. Nunca se crea la cuenta
personal, nunca queda owner, y el rol no depende del correo, del navegador ni
de un clic posterior.

### Mecánica

1. **Signup (`src/app/(auth)/signup/page.tsx`):** cuando la URL trae
   `?invite=<token>`, la página calcula el SHA-256 del token en el navegador
   (WebCrypto, mismo algoritmo hex que `hashInviteToken`) y añade
   `invite_token_hash` a `options.data` de `supabase.auth.signUp` (metadata del
   usuario). El token en claro nunca se envía.
2. **Migración nueva `062_bind_invitation_on_signup.sql`:** reemplaza
   `handle_new_user`. Si la metadata trae `invite_token_hash`:
   - busca la invitación por `token_hash` con `FOR UPDATE` (bloquea la fila:
     dos registros simultáneos con el mismo enlace no pueden ambos ganar);
   - valida que exista, no esté usada (`accepted_at IS NULL`) y no esté
     expirada (`expires_at > NOW()`);
   - inserta el `profiles` **directamente** con
     `account_id = invitación.account_id` y `account_role = invitación.role`
     (agent), y marca `accepted_at / accepted_by_user_id`;
   - **no crea** la cuenta personal.
   Si la validación falla (enlace usado/expirado mientras llenaban el
   formulario), cae al comportamiento actual: cuenta personal owner, igual que
   hoy, sin romper el registro.
3. **Corrección adicional en signup:** si `signUp` devuelve `data.session`
   (confirmación de correo desactivada), redirigir de inmediato a
   `/dashboard` en vez de mostrar «Revisa tu correo». Esto arregla también el
   escenario (b) para todos los registros, con o sin invitación.
4. **`emailRedirectTo`:** para registros con invitación pasa a ser
   `/dashboard` (ya no hace falta regresar a `/join`; el rol ya quedó
   aplicado).

### Por qué esta opción resuelve todos los escenarios

La vinculación viaja **dentro de la fila del usuario** (metadata de
`auth.users`), no en el navegador ni en el correo. Por lo tanto sobrevive a:
plantilla con destino fijo (a), verificación en otro dispositivo (c),
confirmación desactivada (b, con la corrección 3) y elimina el clic extra (d).

### Seguridad

- El cliente solo envía el **hash** del token (irreversible). El rol **nunca
  viaja desde el cliente**: el trigger lo lee de la fila `account_invitations`,
  que por la restricción `CHECK (role <> 'owner')` (migración 017, línea 94) no
  puede contener `owner`. Nadie puede auto-asignarse owner manipulando la
  metadata.
- El hash queda en `raw_user_meta_data` del usuario; no revela el token.
- `FOR UPDATE` evita el doble uso concurrente del mismo enlace.

### Compatibilidad con el resto del sistema

- **Quitar un miembro** (`remove_account_member`, migración 018) ya recrea una
  cuenta personal para el removido — el estado «miembro sin cuenta propia» ya
  existe hoy y es reversible. Sin cambios.
- **El flujo para usuarios que ya tienen cuenta** (abren el enlace, inician
  sesión) sigue igual: `/join/<token>` → botón «Aceptar invitación» → RPC
  `redeem_invitation` existente. No se toca.
- `peek_invitation`, creación de invitaciones, expiración y el botón de
  WhatsApp de invitaciones no cambian.

## 5. Alternativa (no recomendada como solución única)

**Auto-canje en el callback:** cuando `/auth/callback` recibe
`next=/join/<token>`, tras intercambiar la sesión el propio route llamaría
server-side a `redeem_invitation` y redirigiría a `/dashboard`. Elimina el clic
extra en el camino feliz, **pero no cubre** los escenarios (a) plantilla fija
ni (c) otro dispositivo (el `next` con el token se pierde igual), y sigue
creando la cuenta personal huérfana. Podría sumarse después como mejora
adicional; sola no resuelve el problema reportado.

## 6. Cambios de comportamiento a tener en cuenta

1. **La invitación se marca «usada» al registrarse, no al verificar el
   correo.** Si la persona nunca verifica, la invitación queda consumida (el
   admin la ve en el historial con `accepted_by`) y habrá que emitir otra.
   Hoy se consume solo al aceptar. Es el precio de evitar el doble uso del
   enlace.
2. **El miembro aparece en la pestaña Miembros como agent desde el registro**,
   aunque aún no haya verificado su correo (miembro «fantasma» hasta que
   verifique e ingrese).
3. **Textos:** `SignupPage.descJoin` dice «Verifica tu correo y luego acepta la
   invitación…» → pasará a algo como «Verifica tu correo y entrarás directo al
   equipo de <cuenta>». Opcional: llamar a `peek` al montar el signup para
   mostrar el nombre de la cuenta y el rol en el propio formulario.
4. La pantalla «Revisa tu correo» solo desaparece si la confirmación está
   desactivada; con confirmación activada se mantiene (pero al verificar ya
   entran como agent directo al dashboard).

## 7. Plan de implementación

| Archivo | Cambio |
|---|---|
| `supabase/migrations/062_bind_invitation_on_signup.sql` | Nuevo. `CREATE OR REPLACE FUNCTION handle_new_user` con la lógica de vinculación descrita. Idempotente (el trigger ya existe de la 017; solo se reemplaza la función). El número 062 evita chocar con la 061 reservada para el plan de plantillas WhatsApp. |
| `src/app/(auth)/signup/page.tsx` | Hash WebCrypto del token; `options.data.invite_token_hash`; redirect inmediato si `data.session`; `emailRedirectTo` → `/dashboard` cuando hay invitación. |
| `messages/es.json` (+ `en.json` si aplica) | Ajustar `SignupPage.descJoin`; opcionalmente textos para mostrar «Te unirás a X como Agent» en el formulario. |
| `src/lib/auth/invitations.ts` | Sin cambios funcionales (el algoritmo de hash ya coincide); opcionalmente exponer un helper compartido del formato hex. |
| Pruebas | `invitations.test.ts` sigue igual; pruebas manuales: registro con enlace (confirmación activada y desactivada), enlace usado, enlace expirado, correo ya registrado, dos registros simultáneos con el mismo enlace. |

No se toca: `redeem_invitation`, `/join/[token]`, la API de invitaciones ni el
flujo de login con `?invite=`.

## 8. Para aprobar antes de implementar

1. **¿Apruebas la Opción B** (vinculación en el registro, migración 062)?
2. **Consumo de la invitación en el signup** aunque el correo no se verifique
   aún (recomiendo: sí — es lo que impide el doble uso del enlace).
3. **¿Auto-aceptar también cuando un usuario ya autenticado abre el enlace**
   (sin botón «Aceptar»)? Recomiendo **no**: mantener el botón evita que un
   enlace reenviado enganche a alguien a una cuenta sin querer.
4. **Verificaciones en tu Supabase (informativo, independiente del código):**
   - Authentication → Providers → Email: ¿«Confirm email» está activado?
     Determina si aplica el escenario (b).
   - Authentication → Email Templates → «Confirm signup»: ¿la plantilla tiene
     `next=/dashboard` fijo? Ese es el escenario (a).
5. La migración 062 se aplicará igual que las anteriores, vía **Supabase SQL
   Editor**. Si las migraciones 057–060 siguen pendientes, aplicarlas primero.
