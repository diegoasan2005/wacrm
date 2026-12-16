'use client';

// ============================================================
// LiquidationsView — módulo Liquidaciones (comisiones).
//
// Lista (con filtros) + creación con control de cobertura +
// detalle: citas de la agenda (valores ajustables por liquidación),
// líneas manuales (facturado fuera de agenda), pagos pendientes
// (sobrantes agregados después del cierre — liquidar y pagar ya /
// pasar a la siguiente), deducciones desde Préstamos y cierre como
// PAGADA.
//
// Permisos: admin+ gestiona; agente (si le asignan la opción) solo
// ve sus propias liquidaciones en lectura — el API lo refuerza.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, CalendarPlus, Loader2, Pencil, Plus, RefreshCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MoneyInput } from '@/components/payroll/money-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/hooks/use-auth';
import { fetchAccountMembers } from '@/lib/account/members';
import { hasMinRole } from '@/lib/auth/roles';
import { FALLBACK_TIMEZONE } from '@/lib/appointments/constants';
import { utcToDateKey } from '@/lib/appointments/time';
import { cn } from '@/lib/utils';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function fechaFull(iso: string): string {
  if (!iso) return '';
  const p = iso.split('-');
  if (p.length !== 3) return iso;
  return `${Number(p[2])} de ${MESES[Number(p[1]) - 1]} de ${p[0]}`;
}

/** Primer y último día del mes actual (offset -1 = mes anterior) en
 *  la zona horaria de la cuenta. */
function monthRange(offset: number, tz: string): { from: string; to: string } {
  const todayKey = utcToDateKey(new Date(), tz);
  const [y, m] = todayKey.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + offset, 1));
  const yy = first.getUTCFullYear();
  const mm = String(first.getUTCMonth() + 1).padStart(2, '0');
  const lastDay = String(new Date(Date.UTC(yy, first.getUTCMonth() + 1, 0)).getUTCDate()).padStart(2, '0');
  return { from: `${yy}-${mm}-01`, to: `${yy}-${mm}-${lastDay}` };
}

function fmtTime(iso: string, tz: string): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).toLocaleString('en-US', { timeZone: tz }));
  const h24 = d.getHours();
  const period = h24 < 12 ? 'a. m.' : 'p. m.';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${period}`;
}

/** Stamps "creada / modificada" SOLO cuando el día (tz de la cuenta) en
 *  que se registró o tocó por última vez la cita es POSTERIOR al día del
 *  servicio — crearon o modificaron "desde el futuro" algo que ya pasó
 *  (ej. hoy 14 tocaron algo del 4). Reservar para una fecha futura
 *  (creada ANTES del servicio) es comportamiento normal y no marca;
 *  cambios del mismo día del servicio tampoco. */
function lateStamps(
  r: { startsAt: string | null; createdAt: string | null; updatedAt: string | null },
  tz: string
): Array<{ kind: 'created' | 'modified'; date: string; time: string }> {
  if (!r.startsAt) return [];
  const apptKey = utcToDateKey(r.startsAt, tz);
  const out: Array<{ kind: 'created' | 'modified'; date: string; time: string }> = [];
  if (r.createdAt) {
    const key = utcToDateKey(r.createdAt, tz);
    if (key > apptKey) out.push({ kind: 'created', date: fechaFull(key), time: fmtTime(r.createdAt, tz) });
  }
  if (r.updatedAt) {
    const key = utcToDateKey(r.updatedAt, tz);
    if (key > apptKey) out.push({ kind: 'modified', date: fechaFull(key), time: fmtTime(r.updatedAt, tz) });
  }
  return out;
}

const fmt = (n: number) => '$ ' + Math.round(n).toLocaleString('es-CO');

interface LiqRow {
  id: string;
  assigned_user_id: string;
  specialist: string;
  date_from: string;
  date_to: string;
  lines_count: number;
  services_total: number;
  commission_pct: number;
  commission: number;
  deductions_total: number;
  net_to_pay: number;
  status: 'DRAFT' | 'PAID';
  paid_amount: number;
  paid_at: string | null;
  pending_surplus: number;
}

interface DetailLine {
  id: string;
  line_type: 'APPOINTMENT' | 'MANUAL';
  line_date: string;
  starts_at: string | null;
  client_name: string;
  description: string;
  tariff_value: number;
  value: number;
  /** Valor cobrado registrado en la cita (referencia bajo el servicio). */
  charged_value?: number | null;
  /** Huella de la cita — marca violeta cuando se creó/modificó en
   *  fecha distinta a la del servicio. */
  appointment_created_at?: string | null;
  appointment_updated_at?: string | null;
  surplus: boolean;
  settled_mode: 'PAID_NOW' | 'CARRIED' | null;
}

interface DetailDeduction {
  id: string;
  description: string;
  value: number;
}

interface CoverageLine {
  appointment_id: string;
  line_date: string;
  starts_at: string;
  client_name: string;
  service_name: string | null;
  value: number;
  /** Presente solo en pending_control del detalle (marca violeta). */
  created_at?: string | null;
  updated_at?: string | null;
}

interface Coverage {
  counted_total: number;
  unliquidated: CoverageLine[];
  already_liquidated_total: number;
  pending_control: CoverageLine[];
}

interface DetailData {
  period: {
    id: string;
    assigned_user_id: string;
    specialist: string;
    date_from: string;
    date_to: string;
    commission_pct: number;
    status: 'DRAFT' | 'PAID';
    paid_amount: number;
    paid_at: string | null;
    paid_note: string;
  };
  lines: DetailLine[];
  deductions: DetailDeduction[];
  pending_control: CoverageLine[];
  available_deductions: Array<{ loan_id: string; concept: string; value: number; saldo: number }>;
  available_surplus: Array<
    CoverageLine & { line_id: string; period_id: string; description: string }
  >;
}

export function LiquidationsView() {
  const t = useTranslations('Payroll.liq');
  const { accountRole, accountTimezone, userId } = useAuth();
  const tz = accountTimezone || FALLBACK_TIMEZONE;
  const canManage = !!accountRole && hasMinRole(accountRole, 'admin');

  const [rows, setRows] = useState<LiqRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterSpecialist, setFilterSpecialist] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  // Filtro por rango de fechas de la liquidación (solapa con el rango).
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [members, setMembers] = useState<Array<{ user_id: string; name: string }>>([]);

  const [detail, setDetail] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // Deducciones seleccionadas para el cierre (borrador): loan_id → valor.
  const [deductionSel, setDeductionSel] = useState<Record<string, number>>({});
  const [manualDeds, setManualDeds] = useState<Array<{ description: string; value: number }>>([]);
  const [pctDraft, setPctDraft] = useState(50);
  const [finalizing, setFinalizing] = useState(false);
  // Fila cuyo campo de valor tiene el foco — resaltado tenue.
  const [focusedLineId, setFocusedLineId] = useState<string | null>(null);
  // Candado síncrono anti doble-clic para las mutaciones con dinero.
  const opRef = useRef(false);

  // Creación con control de cobertura.
  const [createOpen, setCreateOpen] = useState(false);
  const [createUserId, setCreateUserId] = useState('');
  const [createFrom, setCreateFrom] = useState('');
  const [createTo, setCreateTo] = useState('');
  const [createPct, setCreatePct] = useState(50);
  const [includeCarried, setIncludeCarried] = useState(true);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [creating, setCreating] = useState(false);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/payroll/liquidations', { cache: 'no-store' });
      const payload = (await res.json().catch(() => ({}))) as { rows?: LiqRow[]; error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        setRows([]);
        return;
      }
      setRows(payload.rows ?? []);
    } catch {
      toast.error(t('networkError'));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadRows();
    void fetchAccountMembers().then((list) =>
      setMembers(
        list
          // Solo "Visible en agenda" (mismo criterio de la Agenda).
          .filter((m) => m.show_in_agenda ?? true)
          .map((m) => ({ user_id: m.user_id, name: m.full_name || m.email || m.user_id }))
      )
    );
  }, [loadRows]);

  const openDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true);
      setDeductionSel({});
      setManualDeds([]);
      try {
        const res = await fetch(`/api/payroll/liquidations/${id}`, { cache: 'no-store' });
        const payload = (await res.json().catch(() => ({}))) as { error?: string } & DetailData;
        if (!res.ok) {
          toast.error(payload.error || t('loadFailed'));
          return;
        }
        setDetail(payload);
        setPctDraft(payload.period.commission_pct);
        const preset: Record<string, number> = {};
        for (const d of payload.available_deductions) preset[d.loan_id] = d.saldo;
        setDeductionSel(preset);
      } catch {
        toast.error(t('networkError'));
      } finally {
        setDetailLoading(false);
      }
    },
    [t]
  );

  // Cobertura al cambiar especialista/fechas del formulario de creación.
  useEffect(() => {
    if (!createOpen || !canManage || !createUserId || !createFrom || !createTo || createTo < createFrom) {
      setCoverage(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const qs = new URLSearchParams({ assigned_user_id: createUserId, date_from: createFrom, date_to: createTo });
        const res = await fetch(`/api/payroll/coverage?${qs}`, { cache: 'no-store' });
        const payload = (await res.json().catch(() => ({}))) as { error?: string } & Coverage;
        if (!cancelled) setCoverage(res.ok ? payload : null);
      } catch {
        if (!cancelled) setCoverage(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [createOpen, canManage, createUserId, createFrom, createTo]);

  const createLiq = useCallback(async () => {
    if (!createUserId || !createFrom || !createTo || createTo < createFrom) return;
    if (opRef.current || creating) return;
    opRef.current = true;
    setCreating(true);
    try {
      const res = await fetch('/api/payroll/liquidations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assigned_user_id: createUserId,
          date_from: createFrom,
          date_to: createTo,
          commission_pct: createPct,
          include_carried: includeCarried,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !payload.id) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      toast.success(t('created'));
      setCreateOpen(false);
      await loadRows();
      await openDetail(payload.id);
    } catch {
      toast.error(t('networkError'));
    } finally {
      setCreating(false);
      opRef.current = false;
    }
  }, [createUserId, createFrom, createTo, createPct, includeCarried, loadRows, openDetail, t]);

  // Totales del detalle (cliente): líneas que computan + deducciones.
  const totals = useMemo(() => {
    if (!detail) return null;
    const counted = detail.lines.filter((l) => !(l.surplus && l.settled_mode !== 'PAID_NOW'));
    const servicesTotal = counted.reduce((s, l) => s + l.value, 0);
    const pct = detail.period.status === 'DRAFT' ? pctDraft : detail.period.commission_pct;
    const commission = servicesTotal * (pct / 100);
    const storedDed = detail.deductions.reduce((s, d) => s + d.value, 0);
    const selDed = Object.values(deductionSel).reduce((s, v) => s + v, 0);
    const manualDedTotal = manualDeds.reduce((s, d) => s + d.value, 0);
    const deductionsTotal = detail.period.status === 'DRAFT' ? selDed + manualDedTotal : storedDed;
    return { servicesTotal, pct, commission, deductionsTotal, net: commission - deductionsTotal };
  }, [detail, deductionSel, manualDeds, pctDraft]);

  // Citas del detalle: líneas que liquidan + PENDIENTE pasadas como
  // control (badge, sin valor) — ordenadas juntas por fecha/hora.
  const agendaRows = useMemo(() => {
    if (!detail) return [] as Array<{
      key: string;
      lineId: string | null;
      lineDate: string;
      startsAt: string | null;
      client: string;
      service: string;
      value: number;
      tarifa: number;
      chargedValue: number | null;
      createdAt: string | null;
      updatedAt: string | null;
      pending: boolean;
    }>;
    const appt = detail.lines
      .filter((l) => l.line_type === 'APPOINTMENT')
      .map((l) => ({
        key: l.id,
        lineId: l.id,
        lineDate: l.line_date,
        startsAt: l.starts_at,
        client: l.client_name,
        service: l.description,
        value: l.value,
        tarifa: l.tariff_value,
        chargedValue: l.charged_value ?? null,
        createdAt: l.appointment_created_at ?? null,
        updatedAt: l.appointment_updated_at ?? null,
        pending: false,
      }));
    const control = detail.pending_control.map((p) => ({
      key: `pending-${p.appointment_id}`,
      lineId: null,
      lineDate: p.line_date,
      startsAt: p.starts_at,
      client: p.client_name,
      service: p.service_name ?? '',
      value: 0,
      tarifa: 0,
      chargedValue: null,
      createdAt: p.created_at ?? null,
      updatedAt: p.updated_at ?? null,
      pending: true,
    }));
    return [...appt, ...control].sort((a, b) =>
      (a.startsAt ?? a.lineDate).localeCompare(b.startsAt ?? b.lineDate)
    );
  }, [detail]);

  const adjustLine = useCallback(
    async (lineId: string, value: number) => {
      if (!detail) return;
      const res = await fetch(`/api/payroll/liquidations/${detail.period.id}/lines`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line_id: lineId, value }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      setDetail((cur) =>
        cur
          ? {
              ...cur,
              lines: cur.lines.map((l) => (l.id === lineId ? { ...l, value } : l)),
            }
          : cur
      );
      // Refrescar los agregados de la lista (Vlr servicios, comisión…).
      void loadRows();
    },
    [detail, loadRows, t]
  );

  const addManualLine = useCallback(
    async (lineDate: string, description: string, value: number) => {
      if (!detail) return;
      if (opRef.current) return;
      opRef.current = true;
      try {
        const res = await fetch(`/api/payroll/liquidations/${detail.period.id}/lines`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ line_date: lineDate, description, value }),
        });
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          toast.error(payload.error || t('loadFailed'));
          return;
        }
        toast.success(t('manualAdded'));
        await openDetail(detail.period.id);
      } catch {
        toast.error(t('networkError'));
      } finally {
        opRef.current = false;
      }
    },
    [detail, openDetail, t]
  );

  const deleteLine = useCallback(
    async (lineId: string) => {
      if (!detail) return;
      const res = await fetch(`/api/payroll/liquidations/${detail.period.id}/lines?line_id=${lineId}`, {
        method: 'DELETE',
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      await openDetail(detail.period.id);
      void loadRows();
    },
    [detail, openDetail, loadRows, t]
  );

  const surplusAction = useCallback(
    async (lineId: string, action: 'PAY_NOW' | 'CARRIED') => {
      if (!detail) return;
      const res = await fetch(`/api/payroll/liquidations/${detail.period.id}/surplus`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line_id: lineId, action }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      await openDetail(detail.period.id);
      void loadRows();
    },
    [detail, openDetail, loadRows, t]
  );

  const includeSurplus = useCallback(
    async (lineId: string) => {
      if (!detail) return;
      const res = await fetch(`/api/payroll/liquidations/${detail.period.id}/surplus`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line_id: lineId, action: 'CARRIED', target_period_id: detail.period.id }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      await openDetail(detail.period.id);
      void loadRows();
    },
    [detail, openDetail, loadRows, t]
  );

  const savePct = useCallback(
    async (value: number) => {
      if (!detail || detail.period.status !== 'DRAFT') return;
      const res = await fetch(`/api/payroll/liquidations/${detail.period.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commission_pct: value }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      setDetail((cur) => (cur ? { ...cur, period: { ...cur.period, commission_pct: value } } : cur));
      // El % cambia la comisión de la fila en la lista.
      void loadRows();
    },
    [detail, loadRows, t]
  );

  const finalize = useCallback(async () => {
    if (!detail || detail.period.status !== 'DRAFT') return;
    if (!window.confirm(t('finalizeConfirm'))) return;
    if (opRef.current || finalizing) return;
    opRef.current = true;
    setFinalizing(true);
    try {
      const deductions = [
        ...Object.entries(deductionSel).map(([loan_id, value]) => ({ loan_id, value })),
        ...manualDeds,
      ];
      const res = await fetch(`/api/payroll/liquidations/${detail.period.id}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deductions }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      toast.success(t('finalized'));
      await loadRows();
      await openDetail(detail.period.id);
    } catch {
      toast.error(t('networkError'));
    } finally {
      setFinalizing(false);
      opRef.current = false;
    }
  }, [detail, deductionSel, manualDeds, loadRows, openDetail, t]);

  const deletePeriod = useCallback(
    async (id: string) => {
      if (!window.confirm(t('deleteConfirm'))) return;
      const res = await fetch(`/api/payroll/liquidations/${id}`, { method: 'DELETE' });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      toast.success(t('deleted'));
      setDetail(null);
      await loadRows();
    },
    [loadRows, t]
  );

  const visibleRows = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (!filterSpecialist || r.assigned_user_id === filterSpecialist) &&
          (!filterStatus || r.status === filterStatus) &&
          // Solapa con el rango seleccionado: la liquidación cuenta si
          // su fecha final >= desde y su fecha inicial <= hasta.
          (!filterFrom || r.date_to >= filterFrom) &&
          (!filterTo || r.date_from <= filterTo)
      ),
    [rows, filterSpecialist, filterStatus, filterFrom, filterTo]
  );

  const memberName = (userId: string) => members.find((m) => m.user_id === userId)?.name ?? '';

  // ============================ RENDER ============================
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {detail || detailLoading ? (
        detailLoading ? (
          <Loader2 className="text-muted-foreground mx-auto size-6 animate-spin" />
        ) : detail ? (
          <div className="space-y-4">
            <div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDetail(null);
                  // La sincronización del borrador pudo agregar/quitar
                  // líneas — refrescar los agregados de la lista.
                  void loadRows();
                }}
              >
                <ArrowLeft className="mr-1 size-4" /> {t('back')}
              </Button>
            </div>

            {/* Encabezado */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3">
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className="inline-flex items-center rounded-full bg-violet-600 px-3 py-1 text-sm font-bold text-white"
                  title={detail.period.specialist}
                >
                  {detail.period.specialist}
                </span>
                <p className="text-xs text-muted-foreground">
                  {fechaFull(detail.period.date_from)} — {fechaFull(detail.period.date_to)}
                </p>
                {canManage && detail.period.status === 'DRAFT' ? (
                  <Label className="flex items-center gap-2 text-xs text-muted-foreground">
                    {t('pctLabel')}
                    <Input
                      type="number"
                      className="w-20 bg-muted"
                      value={pctDraft}
                      min={0}
                      max={100}
                      onChange={(e) => {
                        const v = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                        setPctDraft(v);
                      }}
                      onBlur={() => pctDraft !== detail.period.commission_pct && void savePct(pctDraft)}
                    />
                  </Label>
                ) : (
                  <p className="text-xs text-muted-foreground">{t('pctLabel')}: {detail.period.commission_pct}%</p>
                )}
                <span
                  className={cn(
                    'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                    detail.period.status === 'PAID'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                  )}
                >
                  {detail.period.status === 'PAID' ? t('chipPaid') : t('chipDraft')}
                </span>
                {!canManage ? <span className="text-xs text-muted-foreground">{t('agentOwn')}</span> : null}
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void openDetail(detail.period.id)}
                  disabled={detailLoading}
                  title={t('refresh')}
                >
                  <RefreshCcw className={cn('mr-1 size-4', detailLoading && 'animate-spin')} /> {t('refresh')}
                </Button>
                {canManage && detail.period.status === 'DRAFT' ? (
                  <>
                    <Button variant="outline" size="sm" onClick={() => void deletePeriod(detail.period.id)}>
                      <Trash2 className="mr-1 size-4" /> {t('delete')}
                    </Button>
                    <Button onClick={() => void finalize()} disabled={finalizing}>
                      {finalizing ? <Loader2 className="mr-1 size-4 animate-spin" /> : null}
                      {t('finalize')}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            {detail.period.status === 'PAID' ? (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm font-semibold text-emerald-600 dark:text-emerald-300">
                {t('paidBanner', {
                  value: fmt(detail.period.paid_amount),
                  date: detail.period.paid_at ? fechaFull(detail.period.paid_at.slice(0, 10)) : '',
                })}
                {detail.period.paid_note ? <span className="font-normal"> — {detail.period.paid_note}</span> : null}
              </div>
            ) : null}

            {/* Citas de la agenda */}
            <div className="rounded-lg border border-border bg-card p-3">
              <h2 className="mb-1 flex items-center gap-2 text-sm font-medium text-foreground">
                {t('agendaSection')}
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                  {t('autoTag')}
                </span>
              </h2>
              <p className="mb-2 text-xs text-muted-foreground">{t('agendaNote')}</p>
              <div className="rounded-md border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                      <th className="px-3 py-2 font-medium">{t('colDate')}</th>
                      <th className="px-3 py-2 font-medium">{t('colClient')}</th>
                      <th className="px-3 py-2 font-medium">{t('colService')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colValue')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Citas liquidadas + PENDIENTE pasadas como control
                        (badge, sin valor — NO LLEGA y CANCELADA no se
                        muestran). Ordenadas por fecha/hora juntas. */}
                    {agendaRows.map((r) => (
                      <tr
                        key={r.key}
                        className={cn(
                          'border-b transition-colors last:border-b-0',
                          r.pending && 'bg-amber-500/5',
                          !r.pending && focusedLineId === r.lineId && 'bg-violet-500/5'
                        )}
                      >
                        <td className="px-3 py-2">
                          <span className="block text-[11px] text-foreground">{fechaFull(r.lineDate)}</span>
                          {r.startsAt ? <span className="block text-[11px] text-muted-foreground">{fmtTime(r.startsAt, tz)}</span> : null}
                        </td>
                        <td className="px-3 py-2 text-foreground">{r.client || '—'}</td>
                        <td className="px-3 py-2 text-[11px] text-foreground">
                          {r.service || '—'}
                          {r.chargedValue && r.chargedValue > 0 ? (
                            <span className="block text-[11px] text-muted-foreground">
                              {t('chargedValueNote', { value: fmt(r.chargedValue) })}
                            </span>
                          ) : null}
                          {/* Marca violeta: cita creada o modificada en
                              fecha distinta a la del servicio. */}
                          {lateStamps(r, tz).map((s) => (
                            <span
                              key={s.kind}
                              className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-violet-600 dark:text-violet-400"
                            >
                              {s.kind === 'created' ? (
                                <CalendarPlus className="size-3 shrink-0" aria-hidden />
                              ) : (
                                <Pencil className="size-3 shrink-0" aria-hidden />
                              )}
                              {s.kind === 'created'
                                ? t('stampCreated', { date: s.date, time: s.time })
                                : t('stampModified', { date: s.date, time: s.time })}
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {r.pending ? (
                            <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                              {t('chipPendingNoPay')}
                            </span>
                          ) : canManage && detail.period.status === 'DRAFT' ? (
                            <span className="inline-flex flex-col items-end">
                              <MoneyInput
                                className="h-7 w-28 bg-muted text-right"
                                value={r.value}
                                aria-label={`${t('colValue')} — ${r.client}`}
                                onFocus={() => setFocusedLineId(r.lineId)}
                                onBlur={() => {
                                  setFocusedLineId(null);
                                  if (r.lineId) void adjustLine(r.lineId, r.value);
                                }}
                                onValueChange={(v) => {
                                  setDetail((cur) =>
                                    cur
                                      ? {
                                          ...cur,
                                          lines: cur.lines.map((x) => (x.id === r.lineId ? { ...x, value: v } : x)),
                                        }
                                      : cur
                                  );
                                }}
                              />
                              {r.value !== r.tarifa ? (
                                <span className="mt-0.5 text-[10px] text-muted-foreground">
                                  {t('valueAjustedNote', { value: fmt(r.tarifa) })}
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="inline-flex flex-col items-end">
                              <span className="font-medium text-foreground">{fmt(r.value)}</span>
                              {r.value !== r.tarifa ? (
                                <span className="text-[10px] text-muted-foreground">
                                  {t('valueAjustedNote', { value: fmt(r.tarifa) })}
                                </span>
                              ) : null}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {agendaRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-sm text-muted-foreground">
                          {t('coverageNone')}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              {detail.pending_control.length > 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t('coveragePending')}: {detail.pending_control.length}
                </p>
              ) : null}
            </div>

            {/* Líneas manuales */}
            <div className="rounded-lg border border-border bg-card p-3">
              <h2 className="mb-1 flex items-center gap-2 text-sm font-medium text-foreground">
                {t('manualSection')}
                <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                  {t('manualTag')}
                </span>
              </h2>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{t('colDate')}</th>
                    <th className="px-3 py-2 font-medium">{t('colDescription')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('colValue')}</th>
                    {canManage ? <th className="px-3 py-2"></th> : null}
                  </tr>
                </thead>
                <tbody>
                  {detail.lines
                    .filter((l) => l.line_type === 'MANUAL')
                    .map((l) => (
                      <tr key={l.id} className="border-b last:border-b-0">
                        <td className="px-3 py-2 text-[11px] text-foreground">{fechaFull(l.line_date)}</td>
                        <td className="px-3 py-2 text-foreground">{l.description}</td>
                        <td className="px-3 py-2 text-right font-medium text-foreground">{fmt(l.value)}</td>
                        {canManage ? (
                          <td className="px-3 py-2 text-right">
                            {detail.period.status === 'DRAFT' || (l.surplus && !l.settled_mode) ? (
                              <Button variant="ghost" size="sm" onClick={() => void deleteLine(l.id)} aria-label={t('delete')}>
                                <Trash2 className="size-4" />
                              </Button>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                </tbody>
              </table>
              {canManage ? (
                <ManualLineForm onAdd={(d, desc, v) => void addManualLine(d, desc, v)} />
              ) : null}
            </div>

            {/* Sobrantes disponibles para incluir (de períodos pagados) */}
            {canManage && detail.period.status === 'DRAFT' && detail.available_surplus.length > 0 ? (
              <div className="rounded-lg border border-border bg-card p-3">
                <h2 className="mb-2 text-sm font-medium text-foreground">{t('surplusAvailable')}</h2>
                <ul className="space-y-1">
                  {detail.available_surplus.map((s) => (
                    <li key={s.line_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="text-foreground">
                        {fechaFull(s.line_date)} · {s.description || '—'} ({s.client_name || '—'})
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="font-medium text-foreground">{fmt(s.value)}</span>
                        <Button variant="outline" size="sm" onClick={() => void includeSurplus(s.line_id)}>
                          {t('surplusInclude')}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Pagos pendientes (sobrantes tras el cierre) */}
            <PendingPaymentsCard
              lines={detail.lines.filter((l) => l.surplus)}
              canManage={canManage}
              t={t}
              onPayNow={(id) => void surplusAction(id, 'PAY_NOW')}
              onCarry={(id) => void surplusAction(id, 'CARRIED')}
            />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Deducciones */}
              <div className="rounded-lg border border-border bg-card p-3">
                <h2 className="mb-1 flex items-center gap-2 text-sm font-medium text-foreground">
                  {t('deductionsSection')}
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                    {t('deductionsTag')}
                  </span>
                </h2>
                {detail.period.status === 'PAID' ? (
                  detail.deductions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">—</p>
                  ) : (
                    <ul className="space-y-1">
                      {detail.deductions.map((d) => (
                        <li key={d.id} className="flex items-center justify-between gap-2 text-sm">
                          <span className="text-foreground">{d.description}</span>
                          <span className="font-medium text-red-600 dark:text-red-300">− {fmt(d.value)}</span>
                        </li>
                      ))}
                    </ul>
                  )
                ) : canManage ? (
                  <>
                    {detail.available_deductions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">—</p>
                    ) : (
                      detail.available_deductions.map((d) => {
                        const checked = deductionSel[d.loan_id] !== undefined;
                        return (
                          <div key={d.loan_id} className="mt-1 space-y-1">
                            <div className="flex items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                id={`ded-${d.loan_id}`}
                                className="mt-1"
                                checked={checked}
                                onChange={(e) =>
                                  setDeductionSel((cur) => {
                                    const next = { ...cur };
                                    if (e.target.checked) next[d.loan_id] = d.saldo;
                                    else delete next[d.loan_id];
                                    return next;
                                  })
                                }
                              />
                              <label htmlFor={`ded-${d.loan_id}`} className="text-foreground">
                                {d.concept} — <strong>{fmt(d.saldo)}</strong>{' '}
                                <span className="text-xs text-muted-foreground">({t('deductionSaldo')})</span>
                              </label>
                            </div>
                            {/* Valor parcial a abonar de ese saldo (default: el saldo completo). */}
                            {checked ? (
                              <div className="ml-6 flex items-center gap-2">
                                <MoneyInput
                                  className="h-7 w-28 bg-muted text-right"
                                  value={deductionSel[d.loan_id] ?? 0}
                                  max={d.saldo}
                                  aria-label={`${t('deductionValueLabel')} — ${d.concept}`}
                                  onValueChange={(v) =>
                                    setDeductionSel((cur) => ({
                                      ...cur,
                                      [d.loan_id]: Math.min(v, d.saldo),
                                    }))
                                  }
                                />
                                <span className="text-[10px] text-muted-foreground">{t('deductionValueLabel')}</span>
                              </div>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                    <ManualDeductionsForm
                      items={manualDeds}
                      onChange={setManualDeds}
                    />
                  </>
                ) : null}
              </div>

              {/* Totales */}
              {totals ? (
                <div className="rounded-lg border border-border bg-card p-3">
                  <h2 className="mb-2 text-sm font-medium text-foreground">{t('totalsTitle')}</h2>
                  <div className="space-y-1 text-sm">
                    <div className="flex items-center justify-between border-b border-dashed border-border pb-1">
                      <span className="text-muted-foreground">{t('totalsAgenda')}</span>
                      <span className="text-foreground">
                        {fmt(detail.lines.filter((l) => l.line_type === 'APPOINTMENT').reduce((s, l) => s + l.value, 0))}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-border pb-1">
                      <span className="text-muted-foreground">{t('totalsManual')}</span>
                      <span className="text-foreground">
                        {fmt(detail.lines.filter((l) => l.line_type === 'MANUAL').reduce((s, l) => s + l.value, 0))}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-border pb-1 font-medium">
                      <span className="text-foreground">{t('totalsServices')}</span>
                      <span className="text-foreground">{fmt(totals.servicesTotal)}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-border pb-1">
                      <span className="text-muted-foreground">{t('totalsCommission', { pct: totals.pct })}</span>
                      <span className="font-medium text-emerald-600 dark:text-emerald-300">{fmt(totals.commission)}</span>
                    </div>
                    <div className="flex items-center justify-between pb-1">
                      <span className="text-muted-foreground">{t('totalsDeductions')}</span>
                      <span className="font-medium text-red-600 dark:text-red-300">− {fmt(totals.deductionsTotal)}</span>
                    </div>
                    <div
                      className={cn(
                        'flex items-center justify-between rounded-md px-3 py-2 text-base font-bold',
                        totals.net < 0 ? 'bg-red-500/10 text-red-600 dark:text-red-300' : 'bg-muted text-foreground'
                      )}
                    >
                      <span>{t('totalsNet')}</span>
                      <span>{fmt(totals.net)}</span>
                    </div>
                    {detail.period.status === 'DRAFT' && canManage ? (
                      <p className="pt-1 text-xs text-muted-foreground">{t('totalsNote')}</p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null
      ) : (
        <>
          {/* Filtros + creación */}
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('filterSpecialist')}</Label>
              <Select
                items={[{ value: 'all', label: t('filterAll') }, ...members.map((m) => ({ value: m.user_id, label: m.name }))]}
                value={filterSpecialist || 'all'}
                onValueChange={(v) => setFilterSpecialist(!v || v === 'all' ? '' : v)}
              >
                <SelectTrigger className="w-52 bg-card">
                  <SelectValue>
                    {filterSpecialist ? (memberName(filterSpecialist) || t('filterAll')) : t('filterAll')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('filterAll')}</SelectItem>
                  {members.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('filterStatus')}</Label>
              <Select
                items={[
                  { value: 'all', label: t('statusAll') },
                  { value: 'DRAFT', label: t('statusDraft') },
                  { value: 'PAID', label: t('statusPaid') },
                ]}
                value={filterStatus || 'all'}
                onValueChange={(v) => setFilterStatus(!v || v === 'all' ? '' : v)}
              >
                <SelectTrigger className="w-44 bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('statusAll')}</SelectItem>
                  <SelectItem value="DRAFT">{t('statusDraft')}</SelectItem>
                  <SelectItem value="PAID">{t('statusPaid')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('filterFrom')}</Label>
              <Input type="date" className="w-40 bg-card" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} aria-label={t('filterFrom')} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('filterTo')}</Label>
              <Input type="date" className="w-40 bg-card" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} aria-label={t('filterTo')} />
            </div>
            <div className="flex items-center gap-1.5 pb-0.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const r = monthRange(0, tz);
                  setFilterFrom(r.from);
                  setFilterTo(r.to);
                }}
              >
                {t('quickCurrentMonth')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const r = monthRange(-1, tz);
                  setFilterFrom(r.from);
                  setFilterTo(r.to);
                }}
              >
                {t('quickPrevMonth')}
              </Button>
              {filterFrom || filterTo ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setFilterFrom('');
                    setFilterTo('');
                  }}
                >
                  {t('quickClear')}
                </Button>
              ) : null}
            </div>
            {canManage ? (
              <Button
                className="ml-auto"
                onClick={() => {
                  setCreateOpen(true);
                }}
              >
                <Plus className="mr-1 size-4" /> {t('newLiq')}
              </Button>
            ) : (
              <p className="ml-auto text-xs text-muted-foreground">{t('agentOwn')}</p>
            )}
          </div>

          {createOpen && canManage ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <h2 className="mb-2 text-sm font-medium text-foreground">{t('createTitle')}</h2>
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t('createSpecialist')}</Label>
                  <Select
                    items={members.map((m) => ({ value: m.user_id, label: m.name }))}
                    value={createUserId}
                    onValueChange={(v) => setCreateUserId(v ?? '')}
                  >
                    <SelectTrigger className="w-52 bg-muted">
                      <SelectValue placeholder={t('createSpecialist')} />
                    </SelectTrigger>
                    <SelectContent>
                      {members.map((m) => (
                        <SelectItem key={m.user_id} value={m.user_id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t('createFrom')}</Label>
                  <Input type="date" className="bg-muted" value={createFrom} onChange={(e) => setCreateFrom(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t('createTo')}</Label>
                  <Input type="date" className="bg-muted" value={createTo} onChange={(e) => setCreateTo(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t('createPct')}</Label>
                  <Input type="number" className="w-20 bg-muted" min={0} max={100} value={createPct} onChange={(e) => setCreatePct(Number(e.target.value) || 0)} />
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={includeCarried} onChange={(e) => setIncludeCarried(e.target.checked)} />
                  {t('createIncludeCarried')}
                </label>
                <Button onClick={() => void createLiq()} disabled={creating || !createUserId || !createFrom || !createTo || createTo < createFrom}>
                  {creating ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
                  {t('createGo')}
                </Button>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>
                  {t('back')}
                </Button>
              </div>
              {coverage ? (
                <div className="mt-3 space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('coverageTitle')}</h3>
                  <div className="rounded-md bg-emerald-500/10 p-2 text-xs text-foreground">
                    {t('coverageCounted')}: <strong>{coverage.unliquidated.length}</strong> ·{' '}
                    {fmt(coverage.unliquidated.reduce((s, l) => s + l.value, 0))}
                  </div>
                  <div className="rounded-md bg-blue-500/10 p-2 text-xs text-foreground">
                    {t('coverageAlready')}: <strong>{fmt(coverage.already_liquidated_total)}</strong> — no se duplican
                  </div>
                  <div className="rounded-md bg-amber-500/10 p-2 text-xs text-foreground">
                    {t('coveragePending')}: <strong>{coverage.pending_control.length}</strong>
                  </div>
                </div>
              ) : createUserId && createFrom && createTo ? (
                <Loader2 className="mt-3 size-4 animate-spin text-muted-foreground" />
              ) : null}
            </div>
          ) : null}

          {/* Lista */}
          <div className="overflow-hidden rounded-lg border border-border">
            {loading ? (
              <Loader2 className="text-muted-foreground mx-auto my-10 size-6 animate-spin" />
            ) : visibleRows.length === 0 ? (
              <p className="my-10 text-center text-sm text-muted-foreground">{t('empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                      <th className="px-3 py-2 font-medium">{t('colSpecialist')}</th>
                      <th className="px-3 py-2 font-medium">{t('colPeriod')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colServices')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colPct')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colCommission')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colDeductions')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('colNet')}</th>
                      <th className="px-3 py-2 font-medium">{t('colStatus')}</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((r) => (
                      <tr key={r.id} className="border-b last:border-b-0 hover:bg-muted/50">
                        <td className="px-3 py-2 font-medium text-foreground">{r.specialist}</td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          {fechaFull(r.date_from)} — {fechaFull(r.date_to)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmt(r.services_total)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.commission_pct}%</td>
                        <td className="px-3 py-2 text-right tabular-nums text-emerald-600 dark:text-emerald-300">{fmt(r.commission)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-red-600 dark:text-red-300">
                          {r.deductions_total ? '− ' + fmt(r.deductions_total) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums text-foreground">{fmt(r.net_to_pay)}</td>
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                              r.status === 'PAID'
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                            )}
                          >
                            {r.status === 'PAID' ? t('chipPaidOn', { date: r.paid_at ? fechaFull(r.paid_at.slice(0, 10)) : '' }) : t('chipDraft')}
                          </span>
                          {r.pending_surplus > 0 ? (
                            <span className="ml-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                              {r.pending_surplus}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {canManage || r.assigned_user_id === userId ? (
                            <Button variant="outline" size="sm" onClick={() => void openDetail(r.id)}>
                              {t('view')}
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Formularios auxiliares del detalle
// ------------------------------------------------------------

function ManualLineForm({ onAdd }: { onAdd: (date: string, description: string, value: number) => void }) {
  const t = useTranslations('Payroll.liq');
  const [date, setDate] = useState('');
  const [desc, setDesc] = useState('');
  const [value, setValue] = useState(0);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Input type="date" className="w-40 bg-muted" value={date} onChange={(e) => setDate(e.target.value)} aria-label={t('manualDate')} />
      <Input className="w-56 bg-muted" placeholder={t('manualDesc')} value={desc} onChange={(e) => setDesc(e.target.value)} aria-label={t('manualDesc')} />
      <MoneyInput className="w-32 bg-muted text-right" placeholder={t('manualValue')} value={value} onValueChange={setValue} aria-label={t('manualValue')} />
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          if (!date || !value) return;
          onAdd(date, desc, value);
          setDate(''); setDesc(''); setValue(0);
        }}
      >
        {t('manualAdd')}
      </Button>
    </div>
  );
}

function ManualDeductionsForm({
  items,
  onChange,
}: {
  items: Array<{ description: string; value: number }>;
  onChange: (items: Array<{ description: string; value: number }>) => void;
}) {
  const t = useTranslations('Payroll.liq');
  const [desc, setDesc] = useState('');
  const [value, setValue] = useState(0);
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-48 bg-muted" placeholder={t('deductionManualDesc')} value={desc} onChange={(e) => setDesc(e.target.value)} aria-label={t('deductionManualDesc')} />
        <MoneyInput className="w-32 bg-muted text-right" placeholder={t('manualValue')} value={value} onValueChange={setValue} aria-label={t('manualValue')} />
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (!desc || !value) return;
            onChange([...items, { description: desc, value }]);
            setDesc(''); setValue(0);
          }}
        >
          {t('deductionManualAdd')}
        </Button>
      </div>
      {items.map((d, i) => (
        <p key={i} className="mt-1 flex items-center justify-between text-xs text-foreground">
          <span>
            {d.description}{' '}
            <button
              type="button"
              className="text-muted-foreground hover:underline"
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              (✕)
            </button>
          </span>
          <span>− {fmt(d.value)}</span>
        </p>
      ))}
    </div>
  );
}

function PendingPaymentsCard({
  lines,
  canManage,
  t,
  onPayNow,
  onCarry,
}: {
  lines: DetailLine[];
  canManage: boolean;
  t: ReturnType<typeof useTranslations>;
  onPayNow: (lineId: string) => void;
  onCarry: (lineId: string) => void;
}) {
  const surplus = lines.filter((l) => l.surplus);
  if (surplus.length === 0) return null;
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-medium text-foreground">
        {t('surplusSection')}
        <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
          {t('surplusTag')}
        </span>
      </h2>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-3 py-2 font-medium">{t('colDate')}</th>
            <th className="px-3 py-2 font-medium">{t('colDescription')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('colValue')}</th>
            <th className="px-3 py-2 font-medium">{canManage ? t('colStatus') : ''}</th>
          </tr>
        </thead>
        <tbody>
          {surplus.map((l) => (
            <tr key={l.id} className="border-b last:border-b-0">
              <td className="px-3 py-2 text-[11px] text-foreground">{fechaFull(l.line_date)}</td>
              <td className="px-3 py-2 text-foreground">{l.description}</td>
              <td className="px-3 py-2 text-right font-medium text-foreground">{fmt(l.value)}</td>
              <td className="px-3 py-2">
                {l.settled_mode === 'PAID_NOW' ? (
                  <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                    {t('surplusPaidNow')}
                  </span>
                ) : l.settled_mode === 'CARRIED' ? (
                  <span className="rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">
                    {t('surplusCarried')}
                  </span>
                ) : canManage ? (
                  <span className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => onPayNow(l.id)}>
                      {t('surplusPayNow')}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => onCarry(l.id)}>
                      {t('surplusCarry')}
                    </Button>
                  </span>
                ) : (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    {t('chipPendingDecision')}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
