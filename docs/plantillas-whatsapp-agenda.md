# Plan: Plantillas de WhatsApp para citas (recordatorio e invitación)

**Fecha:** 2026-11-09
**Alcance:** Historial de agenda (mensajes de recordatorio e invitación a agendar) — conectarlos a plantillas de WhatsApp aprobadas por Meta, **a nivel de cuenta**.
**Estado:** ⚠️ Propuesta. **No se ha aplicado ningún cambio al código.** Este documento espera tu validación y aprobación.

---

## 1. Contexto y problema

Hoy el historial de agenda envía los mensajes de recordatorio e invitación como **texto libre** a través de `/api/whatsapp/send`. WhatsApp Business solo permite texto libre dentro de la **ventana de 24 horas** (el cliente nos escribió en las últimas 24 h). Fuera de esa ventana, Meta **rechaza** el mensaje: justo el caso de la invitación a reactivar a clientas con 90+ días sin visitar, que hoy fallaría sin una plantilla aprobada.

**Lo que ya existe y se va a reutilizar (no se construye de nuevo):**

| Pieza | Estado |
|---|---|
| Tabla `message_templates` (Meta-integrada, migración 014): nombre, categoría, idioma, cuerpo con `{{1}}…{{n}}`, botones, estado de Meta, `sample_values` | ✅ Existe |
| Gestor de plantillas en **Ajustes → Plantillas**: crear, enviar a Meta, sincronizar estado | ✅ Existe |
| **Plantillas por cuenta**: `account_id NOT NULL` + RLS desde la migración 017 — todos los miembros de la cuenta las ven; solo propietario/admin las crean y editan | ✅ Ya cumple tu requisito (no es por usuario) |
| Envío de plantillas con parámetros desde `/api/whatsapp/send` (lo usa "Detalle de contacto → Enviar plantilla") | ✅ Existe |
| Difusiones listando plantillas `APPROVED` de la cuenta | ✅ Existe |

**Lo que falta:** vincular cuál plantilla aprobada corresponde al recordatorio y cuál a la invitación (decisión a nivel de cuenta), y que el historial de agenda las use al enviar.

---

## 2. Decisión: 2 plantillas en Meta, no 1

| | Recordatorio de cita | Reactivación (invitación) |
|---|---|---|
| Uso | Cliente con próxima cita | Cliente sin próxima cita (volver a agendar) |
| Categoría Meta | **Utility** (aprobación fácil y estable) | **Marketing** |
| Fecha en el texto | Sí (fecha y hora de la cita) | **No** — solo el último servicio (coherente con la regla de +90 días ya implementada) |
| Botones | Respuesta rápida: "Confirmar", "Reagendar" | Respuesta rápida: "Agendar" |

**Razones para no una sola plantilla:**
1. **Meta no soporta condicionales** dentro de una plantilla: cada `{{n}}` se rellena con un valor fijo al enviar. Un cuerpo "universal" con huecos genéricos produce textos forzados y Meta (que revisa la plantilla con valores de ejemplo) suele rechazarla.
2. **La categoría es de la plantilla completa**: una única tendría que ser Marketing, arrastrando escrutinio y riesgo de calidad al recordatorio, que es Utility por naturaleza.
3. **Los botones no pueden cambiar según el caso.**

La **reutilización** real está en el mecanismo: ambas comparten la misma estructura de variables y el mismo flujo de envío; solo cambia cuál está vinculada a cada tipo.

---

## 3. Textos sugeridos (para crearlas en Ajustes → Plantillas, idioma es)

**Recordatorio (Utility) — `cita_recordatorio`:**

> Hola {{1}}, te recordamos tu cita en {{2}}.
> Servicio: *{{3}}*
> Fecha: *{{4}}*
> Hora: *{{5}}*
> ¿Podrás asistir? Responde *CONFIRMA* o *REPROGRAMA*.

Botones de respuesta rápida: `Confirmar` · `Reagendar` · Variables: {{1}} nombre, {{2}} negocio, {{3}} servicio, {{4}} fecha, {{5}} hora.

**Reactivación (Marketing) — `cita_reactivacion`:**

> Hola {{1}}! Te extrañamos en {{2}} 💕
> Tu último servicio fue *{{3}}* y queremos verte de nuevo tan radiante.
> ¿Agendamos tu nueva cita? Escríbenos y te coordinamos el espacio.

Botón de respuesta rápida: `Agendar` · Variables: {{1}} nombre, {{2}} negocio, {{3}} servicio.

**Nota:** Meta exige valores de ejemplo para cada variable al enviarla a aprobación (`sample_values` — el gestor ya los pide). El emoji y el tono se ajustan a lo que apruebes en la validación.

---

## 4. Vinculación por cuenta (migración 061)

Dos columnas nuevas y anulables en `accounts` (mismo patrón que `business_title` de la 057):

```sql
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS reminder_template_id  UUID REFERENCES message_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invitation_template_id UUID REFERENCES message_templates(id) ON DELETE SET NULL;
```

- Nivel de cuenta: la elige un admin/propietario una vez y **aplica a todos los miembros** (agentes incluidos) — requisito de "por cuenta".
- `ON DELETE SET NULL`: si se elimina la plantilla, el vínculo se limpia solo y el envío degrada a texto libre.
- El contexto de auth ya expone `account`; se agregan los dos ids como hoy se agregó `business_title`.

**UI de vinculación:** tarjeta nueva en **Ajustes → Plantillas** ("Plantillas de agenda"): dos selects que listan solo las plantillas `APPROVED` de la cuenta (misma consulta que ya usa Difusiones), con guardar igual que la tarjeta de moneda. Admin+.

---

## 5. Flujo de envío (historial de agenda)

Al abrir el diálogo de WhatsApp de una clienta:

1. Se determina el tipo: **recordatorio** (tiene próxima cita) o **invitación** (no tiene).
2. Se busca la plantilla vinculada a ese tipo en la cuenta.
3. **Si hay plantilla y está APPROVED** → el diálogo muestra la vista previa con cada variable ya rellenada con el dato real:
   - {{1}} nombre (primer nombre, como hoy)
   - {{2}} negocio — el *título* de la identidad del negocio (migración 057; fallback al nombre de la cuenta)
   - {{3}} servicio (próximo o último, según el tipo)
   - {{4}}/{{5}} fecha y hora de la cita **formateadas en la zona horaria de la cuenta** (Meta inserta texto plano)
   - Editable antes de enviar (los parámetros se pueden tocar; el texto base es el aprobado).
4. **Si no hay plantilla vinculada o no está aprobada** → comportamiento actual (texto libre con las plantillas i18n existentes) + aviso discreto de que fuera de la ventana de 24 h Meta puede rechazarlo.
5. **Envío:** siempre como plantilla Meta cuando hay vínculo (mensaje iniciado por el negocio, determinístico, sin necesidad de consultar la ventana de 24 h). El texto libre queda como ruta de respaldo cuando no hay plantilla. Los envíos quedan registrados igual que hoy (badge "Recordatorio/Invitación enviada" con fecha).

**Costo:** cada mensaje de plantilla tiene costo de Meta (Utility barato, Marketing más alto). Para el volumen de unaagenda individual es marginal; la alternativa (sondear la ventana de 24 h y usar texto libre cuando esté abierta) queda como refinamiento opcional fase 2 si quieres optimizar costo.

**Errores:** si Meta rechaza el envío de plantilla (p. ej. plantilla pausada), el toast muestra la explicación que ya traduce `meta-error-explain.ts`.

---

## 6. Cambios por archivo (estimación)

| Archivo | Cambio |
|---|---|
| `supabase/migrations/061_agenda_message_templates.sql` | **Nueva** — columnas `reminder_template_id` / `invitation_template_id` en `accounts` |
| `src/hooks/use-auth.tsx` | Exponer los dos ids en `AccountSummary` (select + mapeo, como `business_title`) |
| `src/components/settings/template-manager.tsx` | Tarjeta "Plantillas de agenda" con los dos selects y guardar |
| `src/components/agenda/history-view.tsx` | Resolver plantilla por tipo, mapear variables, enviar como plantilla; fallback texto libre + aviso |
| `src/components/agenda/history-view` (i18n) | Claves nuevas ×4 idiomas: título de la tarjeta, hints, aviso sin plantilla |
| `CHANGELOG.md` | Entrada + nota de migración 061 |

No se toca: Difusiones, el envío de plantilla de Detalle de contacto, los textos i18n actuales (siguen como respaldo), ni la BD de plantillas (solo se agrega la referencia desde `accounts`).

---

## 7. Verificación (tras implementar)

1. Aplicar migración 061 en Supabase.
2. Crear las 2 plantillas en Ajustes → Plantillas, enviarlas a Meta, esperar APPROVED (el sync ya lo refleja).
3. Vincularlas en la tarjeta "Plantillas de agenda".
4. Historial: abrir recordatorio (cliente con próxima cita) → vista previa con los 5 valores; enviar a un número de prueba → verificar llegada y botones.
5. Invitación (cliente sin próxima cita) → vista previa sin fecha; probar con un contacto de hace +90 días (caso de la ventana de 24 h cerrada, que hoy fallaría).
6. Quitar la vinculación → confirmar que degrada a texto libre como hoy.
7. Con una cuenta agente: verificar que usa la plantilla de la cuenta (no requiere que el agente cree nada).

---

## 8. Decisiones que necesito de ti

1. ✅/✏️ **2 plantillas separadas** (recordatorio Utility + reactivación Marketing) — ¿de acuerdo, o prefieres intentarlo con una única?
2. ✏️ **Textos y emoji** de las dos plantillas (sección 3) — aprueba o ajusta la redacción.
3. ✏️ **Botones** — ¿Confirmar/Reagendar/Agendar como respuesta rápida está bien?
4. ✏️ **Envío:** ¿siempre plantilla cuando haya vinculada (recomendado), o prefieres la variante híbrida que usa texto libre gratis cuando la ventana de 24 h esté abierta?

Con tus respuestas aplico los cambios en el orden: migración → vinculación en Ajustes → flujo del historial → verificación en local, y te dejo el servidor corriendo para validar antes del commit.
