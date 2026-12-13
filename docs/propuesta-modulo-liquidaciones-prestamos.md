# Propuesta — Módulos Liquidaciones y Préstamos

> Borrador para aprobación (2026-12-14). Mockup interactivo entregado en la
> conversación. NADA de esto está implementado todavía.

## Objetivo

Reemplazar el Excel quincenal (una pestaña por especialista) con dos módulos
integrados a la agenda:

1. **Liquidaciones** — comisiones por especialista: cruce automático de lo
   hecho en la agenda × tarifario × % de comisión, con líneas manuales para
   lo facturado fuera de agenda, deducciones de préstamos y cierre como
   **PAGADA** con registro del valor pagado.
2. **Préstamos** — préstamos y abonos por especialista con saldo vivo; los
   descuentos de una liquidación se registran como abonos automáticamente.

## Modelo de datos propuesto (prefijo `payroll_` / migraciones nuevas)

- `payroll_rates` — tarifario por servicio: `service_id`, `value`, y
  overrides por especialista (`payroll_rate_overrides`: `member_user_id`,
  `service_id`, `value`).
- `payroll_periods` — la liquidación: `assigned_user_id`, `date_from`,
  `date_to`, `commission_pct`, estado `DRAFT | PAID`, `paid_amount`,
  `paid_at`, `paid_note` (equivale al banner rojo "PAGO DIEGO …").
- `payroll_period_lines` — líneas: `period_id`, tipo `APPOINTMENT | MANUAL`,
  `appointment_id` (cuando automática), fecha, descripción, valor,
  `surplus` (true si se agregó después del cierre).
- `payroll_period_deductions` — deducciones del período: link a
  `loan_payment_id` (cuando viene de Préstamos) o manual.
- `payroll_loans` — préstamos: `assigned_user_id`, fecha, valor, descripción.
- `payroll_loan_payments` — abonos: `loan_id`-o-especialista, fecha, valor,
  descripción, `applied_period_id` (liquidación que lo descontó).
- RLS por cuenta; permisos: **admin+** crea/edita/finaliza; agente no ve
  módulos (opciones de menú ocultables por rol como siempre). Una agente
  podría VER solo su propia liquidación (decisión pendiente del dueño).

## Reglas de cálculo

- Citas incluidas: fecha dentro del rango, especialista asignada, estado
  CONFIRMADA / LLEGA TARDE / PENDIENTE (pasadas) — CANCELADA y NO LLEGA se
  excluyen. (Configurable por liquidación; punto a confirmar.)
- Valor de la cita: tarifario del servicio con override por especialista.
- Líneas manuales: fecha + descripción + valor (para lo facturado fuera de
  la agenda).
- Comisión = (líneas automáticas + manuales) × % (default por especialista,
  editable por liquidación, ej. Daymaris 45%).
- Deducciones: se marcan desde los préstamos con saldo (o manual); al
  finalizar quedan como **abonos** del préstamo → el saldo baja solo.
- Total a pagar = comisión − deducciones.
- **Finalizar/Pagar**: estado PAID, guarda valor pagado y fecha; bloquea
  edición. Líneas agregadas después del cierre NO la modifican: quedan
  marcadas `surplus` y se arrastran a la siguiente quincena abierta de esa
  especialista (visible en la lista como "sobrante").

## Pantallas

1. **Lista de liquidaciones** — filtros (especialista, estado, rango de
   fechas), stats del período, tabla con totales y estado, botón "Nueva
   liquidación" (elige especialista + rango; sugiere la quincena actual).
2. **Detalle de liquidación** — replica la hoja de Excel: citas automáticas,
   líneas manuales, deducciones, panel de totales, botón "Finalizar y
   registrar pago" (pide confirmación; opcional nota de pago).
3. **Tarifas** — tabla servicio→valor con overrides por especialista.
4. **Préstamos** — resumen de saldos por especialista + detalle préstamos/
   abonos (replica las pestañas del Excel), formularios de nuevo préstamo y
   nuevo abono (con checkbox "descontar en la liquidación actual").

## Decisiones del dueño (2026-12-14, respondidas sobre la v1)

1. **Estados que pagan:** SOLO lo que quedó CONFIRMADA (y LLEGA TARDE, que
   siempre pasó por confirmada). Las citas pasadas PENDIENTE se MUESTRAN en
   la liquidación como control pero **no suman valor** — la responsable debe
   confirmarlas en la Agenda (el módulo evidencia quién no está haciendo la
   tarea). CANCELADA y NO LLEGA se excluyen.
2. **Rangos libres + control de cobertura:** se liquida por rango de fechas
   cuando se necesite. Al crear una liquidación sobre un rango, el sistema
   muestra: lo YA liquidado dentro del rango (de otras liquidaciones, no se
   duplica), lo SIN liquidar que esta nueva toma, y las PENDIENTE pasadas
   como control. Un servicio ocurrido media hora después de haber pagado el
   día se liquida ahí mismo sin afectar lo ya pagado.
3. **Agente con la opción visible:** solo ve SU propia liquidación, en solo
   lectura — no ve lo de las demás ni registra información alguna.
4. **Línea sobre liquidación ya PAGADA:** la línea queda como **pago
   pendiente** y el dueño decide: liquidarla y pagarla **ahí mismo**
   (pago inmediato) o **pasarla a la siguiente liquidación**. Nunca se
   pierde nada de pago de la especialista.
5. **Préstamos — saldo global con discriminación:** el SALDO es GLOBAL
   (total préstamos − total abonos). Cada abono puede ser **general** (baja
   el saldo global) o **ligado a un préstamo específico** (ej. "abono cuota
   moto"), y cada préstamo muestra cuánto lleva abonado y su saldo
   particular. Un mismo día puede tener varios abonos de varios conceptos
   (descuento adelantos 300.000 + uniformes 50.000 + cuota moto 500.000).

## Preguntas abiertas para el dueño

(Resueltas 2026-12-14 — ver decisiones arriba. Restan solo: confirmar que
LLEGA TARDE cuenta como pagada, y la fase 2 de exportar PDF si se quiere.)

## Ajustes del dueño (ronda 2, 2026-12-14)

- **"Tarifarios" es una opción de menú INDEPENDIENTE** (no una pestaña de
  Liquidaciones), ocultable por rol como cualquier opción — no cualquiera la
  debe ver.
- **El tarifario se construye SOBRE los servicios existentes** en la app
  (módulo Servicios, FK `service_id`) — no se digitan servicios nuevos ahí.
  Si un servicio no tiene valor configurado, **liquida en $ 0** hasta que se
  le asigne (se muestra con insignia "sin configurar").
- (Mockup v3: corregido el bug de pestañas apiladas — CSS pisaba `hidden`.)
- **Tarifarios EDITABLES en la app (mockup v4):** el valor de cada servicio
  se edita en línea (guardado al salir del campo), las excepciones por
  especialista se agregan/quitan por fila, y las estadísticas se recalculan
  (configurados / sin configurar → $ 0).
- **Valores de las citas EDITABLES por liquidación (mockup v4, pedido del
  dueño):** aunque exista tarifario, cada línea de cita puede ajustar su
  valor (cobro adicional o descuento aplicado en ese servicio). El valor
  ajustado solo afecta ESA liquidación; la tarifa original queda visible
  como referencia y las líneas ajustadas se contabilizan ("N con valor
  ajustado"). Tras el cierre (PAGADA) quedan congeladas.

## Fuera de alcance inicial

- Exportar PDF de la liquidación (fase 2 si lo pide).
- Migración histórica completa del Excel (puede importarse a mano).
