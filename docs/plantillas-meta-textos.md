# Textos para las plantillas de WhatsApp de la agenda

**Fecha:** 2026-11-09
**Para qué:** crear las 2 plantillas que la agenda usa al enviar recordatorios e invitaciones. Créalas en **Ajustes → Plantillas → Nueva plantilla** (el gestor las envía a Meta y sincroniza el estado `APPROVED`), o directamente en Meta Business Manager con exactamente estos textos.
**Después de crearlas:** vincúlalas en la tarjeta **"Plantillas de agenda"** (misma sección) — recordatorio con la primera, invitación con la segunda.

**Regla importante:** el orden de las variables debe ser exactamente el de esta guía — el sistema rellena los huecos por posición: `{{1}}` nombre · `{{2}}` negocio · `{{3}}` servicio · `{{4}}` fecha · `{{5}}` hora.

---

## 1. Plantilla de RECORDATORIO (cita próxima)

| Campo              | Valor                                                              |
| ------------------ | ------------------------------------------------------------------ |
| **Nombre**         | `cita_recordatorio` (minúsculas, sin espacios — Meta lo exige así) |
| **Categoría**      | `UTILITY`                                                          |
| **Idioma**         | `es` (Spanish)                                                     |
| **Encabezado**     | Ninguno                                                            |
| **Pie (opcional)** | `Luzdy Jiménez — Especialista en Cejas y Belleza`                  |

**Cuerpo (copiar tal cual):**

```
Hola {{1}}, te recordamos tu cita en {{2}}. 💕

Servicio: {{3}}
Fecha: {{4}}
Hora: {{5}}

¿Podrás asistir? Responde CONFIRMO o escribe REPROGRAMAR.
```

**Valores de ejemplo** (Meta los pide para aprobar; también los pide el gestor de la app como `sample_values`):

| Variable | Ejemplo         |
| -------- | --------------- |
| {{1}}    | Angela          |
| {{2}}    | Luzdy Jiménez   |
| {{3}}    | Manicure        |
| {{4}}    | 22 de diciembre |
| {{5}}    | 3:00 p. m.      |

**Botones (respuesta rápida, exactamente 2):**

1. Texto del botón: `Confirmar`
2. Texto del botón: `Reagendar`

---

## 2. Plantilla de REACTIVACIÓN (invitación a agendar)

| Campo              | Valor                                             |
| ------------------ | ------------------------------------------------- |
| **Nombre**         | `cita_reactivacion`                               |
| **Categoría**      | `MARKETING`                                       |
| **Idioma**         | `es` (Spanish)                                    |
| **Encabezado**     | Ninguno                                           |
| **Pie (opcional)** | `Luzdy Jiménez — Especialista en Cejas y Belleza` |

**Cuerpo (copiar tal cual):**

```
Hola {{1}}! Te extrañamos en {{2}} 💕

Tu último servicio fue {{3}} y queremos verte de nuevo tan radiante.

¿Agendamos tu nueva cita? Escríbenos y coordinamos tu espacio.
```

**Valores de ejemplo:**

| Variable | Ejemplo             |
| -------- | ------------------- |
| {{1}}    | Diana               |
| {{2}}    | Luzdy Jiménez       |
| {{3}}    | Depilación de Cejas |

**Botones (respuesta rápida, 1):**

1. Texto del botón: `Agendar`

**Nota:** esta plantilla va **sin fecha** a propósito — así sirve también para clientas con más de 90 días sin visitar (la regla que omite la fecha desactualizada) y para las recientes.

---

## 3. Qué hace el sistema con cada variable al enviar

| Variable | Valor que la agenda pone                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| {{1}}    | Primer nombre de la clienta (o su celular si no tiene nombre)                                                                                               |
| {{2}}    | El **título del negocio** configurado en Ajustes → Negocios y moneda → "Identidad del negocio" (ej. "Luzdy Jiménez"; si está vacío, el nombre de la cuenta) |
| {{3}}    | Servicio de la cita próxima (recordatorio) o del último servicio (invitación)                                                                               |
| {{4}}    | Fecha de la cita en formato "22 de diciembre" (zona horaria de la cuenta)                                                                                   |
| {{5}}    | Hora de la cita en formato "3:00 p. m." (zona horaria de la cuenta)                                                                                         |

En el diálogo del historial verás la vista previa con estos valores ya rellenados y podrás ajustarlos antes de enviar. El texto base (lo aprobado por Meta) no es editable: si quieres cambiarlo, edita la plantilla y vuelve a enviarla a Meta.

---

## 4. Checklist rápido

- [ ] Crear `cita_recordatorio` (Utility, es) con el cuerpo y los 2 botones
- [ ] Crear `cita_reactivacion` (Marketing, es) con el cuerpo y el botón
- [ ] Esperar que ambas queden `APPROVED` (el gestor muestra el estado)
- [ ] Vincularlas en Ajustes → Plantillas → "Plantillas de agenda"
- [ ] Probar desde Historial de agenda: recordatorio con clienta con cita próxima; invitación con clienta de hace +90 días
