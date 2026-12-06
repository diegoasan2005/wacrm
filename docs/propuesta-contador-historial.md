# Propuesta: contador de contactos en Agenda Historial

**Fecha:** 2026-12-06 · **Estado:** ✅ aprobada e implementada (Opción A). Cambio de código de la app; sin migraciones SQL. El contenido siguiente conserva la propuesta original.

## 1. Problema reportado

En **Agenda Historial** no se evidencia cuántos clientes están siendo
mostrados. Al aplicar los filtros (servicio, mín. días sin visitar,
búsqueda) la tabla simplemente se reduce, sin indicar cuántas filas
quedan ni cuántas existen en total; no hay forma de comparar «cuántos
contactos tengo» contra «cuántos estoy viendo».

## 2. Cómo funciona hoy

- El endpoint `GET /api/appointments/history`
  (`src/app/api/appointments/history/route.ts`) arma el consolidado por
  contacto — solo contactos con **al menos una cita en los últimos
  2 años** — y luego aplica los tres filtros (líneas 170–185):
  servicio, `minDays` y búsqueda. Devuelve únicamente `rows` ya
  filtradas (línea 190); **no devuelve ningún total**.
- La vista `HistoryView`
  (`src/components/agenda/history-view.tsx`) pinta las filas tal cual
  llegan; el orden por encabezado es local y no hay paginación, así que
  las filas mostradas son exactamente las que devuelve la API.
- Importante: el universo de esta vista es *contactos con historial*.
  Un contacto sin citas en los últimos 2 años no aparece en la tabla.

## 3. Opciones

### Opción A — «Mostrando X de Y contactos» (recomendada)

- **API:** contar el total **antes** de aplicar los filtros
  (`Y` = contactos con historial) y devolver `{ rows, total }`.
- **UI:** una línea de texto pequeño junto a los filtros:
  - Con filtros activos: `Mostrando 12 de 87 contactos`
  - Sin filtros: `87 contactos`
- Responde la comparativa dentro del mismo universo de la tabla
  (contactos con visitas), sin mezclar números de naturalezas distintas.

### Opción B — además, el total de contactos de la cuenta

- Todo lo de la Opción A **más** un conteo de la tabla `contacts`
  (consulta `head: true, count: 'exact'`, coste mínimo):
  `Mostrando 12 de 87 · 120 contactos en la cuenta`.
- Ese `120` incluye contactos **sin citas**, que nunca aparecerán en
  esta vista; el número es útil (tamaño real de la base) pero puede
  confundir junto al contador de la tabla.

**Recomendación:** Opción A. Si también interesa el tamaño total de la
base de contactos, se puede sumar la parte de B como un texto aparte; es
una consulta extra y sin riesgo.

## 4. Archivos a modificar

| # | Archivo | Cambio |
|---|---------|--------|
| 1 | `src/app/api/appointments/history/route.ts` | Calcular `total` (tamaño del consolidado antes de los filtros) y devolverlo en el JSON: `NextResponse.json({ rows, total })`. Si se aprueba B, agregar el conteo `contacts_total` con una consulta `head` a `contacts`. |
| 2 | `src/components/agenda/history-view.tsx` | Guardar `total` del payload en un estado; renderizar la línea de conteo al final de la fila de filtros (texto pequeño, `text-muted-foreground`). |
| 3 | `messages/es.json` · `en.json` · `ko.json` · `pt.json` | Claves nuevas en `AgendaHistory`: `countFiltered` («Mostrando {shown} de {total} contactos») y `countAll` («{total} contactos»), con su traducción a los 4 idiomas. |

**Sin migraciones SQL** — es código de la aplicación puro; no toca RLS ni
esquema.

## 5. Detalles de implementación

- `total` se calcula en la API como la longitud del consolidado
  después del filtro base (`r.last_visit`) y antes de los filtros de
  servicio/días/búsqueda; el conteo es exacto, sin paginación.
- La línea de contador se muestra siempre que haya datos cargados;
  durante la carga se conserva el valor anterior (la tabla ya tiene su
  propio spinner).
- El mensaje vacío actual («Ninguna visita coincide con los filtros»)
  no cambia; el contador complementa: `Mostrando 0 de 87 contactos`.
