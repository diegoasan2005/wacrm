# Propuesta: incluir contactos «sin citas» en Agenda Historial para contactarlos por WhatsApp

**Fecha:** 2026-12-06 · **Estado:** ✅ aprobada e implementada tal cual («aprobada como la propone»). Requiere la migración `064_contact_ids_with_appointments.sql` en Supabase SQL Editor (se suma a las pendientes 061–063). El contenido siguiente conserva la propuesta original.

## 1. Contexto

Agenda Historial hoy solo muestra **351** contactos con visita en los
últimos 2 años, mientras la base de Contactos supera los **900**. La
diferencia son contactos sin historial de citas. La dueña quiere
contactarlos por WhatsApp desde esta misma vista.

**Criterios aprobados por la dueña (2026-12-06):**

1. «Sin citas» = contactos **sin ninguna cita, jamás**. Los que solo
   tuvieron citas de hace más de 2 años **no** entran («igual ya
   tuvieron en el momento alguna cita»).
2. Los contactos **sin celular SÍ entran**, y la columna Celular debe
   indicar que hay que actualizar la información de contacto.
3. Cuando no exista último servicio, el mensaje debe indicar que
   **lleva tiempo sin visitarnos** (detalle técnico más abajo).
4. El filtro es para **todos los roles** — la página completa ya se
   asigna por permisos del menú (migración 055, `agenda-historial` es
   ocultable por rol).
5. El filtro «Mín. días sin visitar» gana la opción **«Sin visitas»**
   para aislar exactamente este grupo; y estas filas aplican (pasan)
   cualquier filtro numérico de días.

## 2. Qué pasa hoy

- `GET /api/appointments/history` solo consulta `appointments`
  (ventana de 2 años) y arma el consolidado desde ahí: un contacto sin
  citas **no existe** para este endpoint
  (`src/app/api/appointments/history/route.ts`).
- RLS: `appointments_select` permite al agente ver solo **sus**
  citas (`047_appointments.sql:414`); `contacts_select` da a **cualquier
  miembro de la cuenta** acceso a todos los contactos
  (`017_account_sharing.sql:386`). Por eso la clasificación «sin citas»
  debe hacerse contra una lista de contactos-con-citas **de toda la
  cuenta**, no contra lo que el rol ve en `appointments`.

## 3. Diseño

### 3.1 Clasificación «sin citas» correcta para todos los roles — migración 064

Nuevo RPC `contact_ids_with_appointments(p_account_id uuid)`:
`SECURITY DEFINER`, valida `is_account_member(p_account_id)` y devuelve
los `contact_id` distintos con al menos una cita **de toda la cuenta**,
sin importar el rol de quien consulta. Requerirá ejecutar la migración
en Supabase SQL Editor (se suma a las pendientes 061–063).

> Alternativa sin migración (descartada): clasificar con los
> appointments visibles por RLS. **Incorrecto para agentes**: las
> clientas de otros especialistas aparecerían como «sin citas».

### 3.2 API

- Consultar además `contacts` de la cuenta (id, nombre,
  identificación, celular) — RLS ya lo permite para todos los roles.
- Los contactos **que no aparecen** en el RPC se convierten en filas
  `no_visits: true` con `last_visit`, `next`, `days_since` en `null`.
- `total` del contador pasa a ser «con visitas + sin citas» (el nuevo
  universo completo de la tabla).
- Filtros:
  - `minDays=sinvisitas` → **solo** filas sin citas.
  - `minDays` numérico → visitas con días ≥ N **más todas** las sin
    citas (criterio 5).
  - `service` → excluye naturalmente las sin citas (no tienen
    servicio).
  - `search` → busca igual sobre nombre/identificación/celular.

### 3.3 UI (`history-view.tsx`)

- Filtro «Mín. días sin visitar»: nueva opción **«Sin visitas»**.
- Filas sin citas: Última visita, Días, Estado, Especialista y Próx.
  Cita muestran `—`; el orden por encabezado ya manda los vacíos al
  final.
- Columna Celular para contacto sin celular (`''`): insignia ámbar
  **«Actualizar datos de contacto»**, sin enlace de envío (mismo estilo
  ámbar del aviso de celular faltante en el diálogo de citas). Los que
  sí tienen celular mantienen el botón rosa de WhatsApp.
- El diálogo abre en modo **invitación** (no tienen próxima cita), con
  los mismos degradados actuales: plantilla Meta vinculada y aprobada,
  o texto libre.

### 3.4 Mensajes para contactos sin citas (criterio 3)

La plantilla Meta `cita_reactivacion` aprobada tiene el cuerpo fijo
«Tu último servicio fue {{3}}…» — Meta no permite condicionales, y el
envío exige todas las variables con valor. Propuesta:

| Camino                                                          | Texto usado                                                                                                                                                                                                           |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plantilla Meta** (caso normal: fuera de ventana 24 h)         | `{{3}}` se rellena con un valor neutro **editable** en el diálogo: **«tu servicio favorito»** → «Tu último servicio fue _tu servicio favorito_ y queremos verte de nuevo tan radiante.» Cero trámites nuevos en Meta. |
| **Texto libre** (dentro de ventana 24 h, degrada sin plantilla) | Nueva variante i18n: «Hola _{name}_! ¡Llevas tiempo sin visitarnos en {account}! ¿Agendamos tu cita? Dinos la _fecha_ y la _hora_ para consentirte.» — sin servicio, como pide el criterio 3.                         |

> Alternativa (si el texto de {{3}} no convence): crear una **tercera
> plantilla Meta** sin servicio («llevas tiempo sin visitarnos»
> literal), implica aprobación nueva de Meta (Marketing) y un tercer
> campo de vinculación en Ajustes → Plantillas. No la recomiendo de
> entrada: el valor de {{3}} es editable antes de cada envío.

### 3.5 Grupos que quedan fuera (consecuencia deliberate del criterio 1)

| Grupo                                             | Situción tras el cambio                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Solo tuvo citas de hace +2 años                   | No entra en «Sin visitas» (sí tuvo citas) ni en las 351 (ventana 2 años). Queda invisible, igual que hoy. |
| Solo tiene citas futuras (primera cita pendiente) | No es «sin citas»; aparece cuando la visita ocurra. Su próxima cita ya se verá al entrar.                 |

Si más adelante quieres recuperar alguno de estos grupos, es una
extensión aparte.

## 4. Archivos a modificar

| #   | Archivo                                                     | Cambio                                                                                                                                     |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `supabase/migrations/064_contact_ids_with_appointments.sql` | **Nueva.** RPC security-definer + `GRANT EXECUTE` a `authenticated`. El usuario la aplica en Supabase SQL Editor.                          |
| 2   | `src/app/api/appointments/history/route.ts`                 | Fetch de `contacts` + RPC; filas `no_visits`; filtros `minDays=sinvisitas`/numérico; `total` nuevo universo.                               |
| 3   | `src/components/agenda/history-view.tsx`                    | Opción «Sin visitas»; celdas `—` para filas sin citas; insignia ámbar «Actualizar datos de contacto»; valores de plantilla sin servicio.   |
| 4   | `messages/{es,en,pt,ko}.json`                               | Claves nuevas en `AgendaHistory`: `filters.noVisits`, `table.updateContact`, `invitationTemplateNoVisit` (y texto de `{{3}}` por defecto). |
| 5   | `CHANGELOG.md`                                              | Entrada en `[Unreleased]`.                                                                                                                 |

## 5. Esfuerzo y riesgos

- Sin cambios de RLS existentes; una migración pequeña y aditiva.
- La tabla pasa de ~351 a ~900 filas en pantalla: el ordenamiento ya
  es del lado del cliente y la carga completa cabe sin paginación; si
  algún día se vuelve lenta, paginar es una mejora separada.
- El contador «Mostrando X de Y contactos» sigue siendo exacto: Y pasa
  a ser el universo completo (con visitas + sin citas).
