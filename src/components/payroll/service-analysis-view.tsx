'use client';

// ============================================================
// ServiceAnalysisView — "Agenda Detalle": análisis financiero de
// los servicios. Tarjetas de totales, totales por especialista y
// por servicio, y detalle paginado de cada cita con su valor
// (prioridad del owner 2026-12-16: cobro registrado al confirmar →
// línea de liquidación → tarifa solo si no existe ninguna de las
// dos; el API lo computa).
//
// Solo admin+/owner (la página y el API lo refuerzan).
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ArrowUpDown, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { STATUS_META } from '@/lib/appointments/statuses';
import type { AppointmentStatus } from '@/types/appointments';
import { cn } from '@/lib/utils';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function fechaFull(iso: string): string {
  if (!iso) return '';
  const p = iso.split('-');
  if (p.length !== 3) return iso;
  return `${Number(p[2])} de ${MESES[Number(p[1]) - 1]} de ${p[0]}`;
}

function fmtHora(iso: string, tz: string): string {
  const d = new Date(new Date(iso).toLocaleString('en-US', { timeZone: tz }));
  const h24 = d.getHours();
  const period = h24 < 12 ? 'a. m.' : 'p. m.';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${period}`;
}

const fmt = (n: number) => '$ ' + Math.round(n).toLocaleString('es-CO');

interface AnalysisRow {
  id: string;
  starts_at: string;
  line_date: string;
  client: string;
  specialist: string;
  assigned_user_id: string;
  service_name: string;
  status: string;
  charged_value: number | null;
  value: number;
  /** Flag "Facturado" por CITA (migración 081). */
  invoiced: boolean;
}

/** Columnas por las que se puede ordenar el detalle (clic en el
 *  encabezado; por defecto ascendente por fecha/hora — owner request
 *  2026-12-16). */
type DetailSortKey = 'starts_at' | 'client' | 'specialist' | 'service' | 'value';

interface AnalysisData {
  rows: AnalysisRow[];
  totals: {
    general: number;
    count: number;
    clients: number;
    specialists: number;
    pending: number;
  };
  by_specialist: Array<{ user_id: string; name: string; count: number; total: number }>;
  by_service: Array<{ name: string; count: number; total: number }>;
}

export function ServiceAnalysisView() {
  const t = useTranslations('AgendaDetalle');
  const { accountTimezone, accountRole } = useAuth();
  const tz = accountTimezone || FALLBACK_TIMEZONE;
  // Filtro de fechas libre SOLO para el propietario — cualquier otro
  // rol queda fijado al día actual (owner request 2026-12-14).
  const isOwner = accountRole === 'owner';

  const [data, setData] = useState<AnalysisData | null>(null);
  const [loading, setLoading] = useState(true);
  // Por defecto: HOY filtrado (owner request — "se muestre de
  // inmediato lo del día de hoy"). El API acepta rango vacío =
  // todo el historial, vía el botón "Limpiar fechas".
  const todayKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
  const [filterFrom, setFilterFrom] = useState(todayKey);
  const [filterTo, setFilterTo] = useState(todayKey);
  const [filterSpecialist, setFilterSpecialist] = useState('');
  const [members, setMembers] = useState<Array<{ user_id: string; name: string }>>([]);
  const [pageSize, setPageSize] = useState<number | 'all'>(100);
  const [page, setPage] = useState(1);
  // Orden del detalle: ascendente por fecha/hora por defecto; cada
  // encabezado alterna la columna y la dirección al hacer clic.
  const [sortKey, setSortKey] = useState<DetailSortKey>('starts_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const loadAnalysis = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterFrom) params.set('date_from', filterFrom);
      if (filterTo) params.set('date_to', filterTo);
      if (filterSpecialist) params.set('assigned_user_id', filterSpecialist);
      const res = await fetch(`/api/payroll/service-analysis?${params}`, { cache: 'no-store' });
      const payload = (await res.json().catch(() => ({}))) as { error?: string } & AnalysisData;
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        setData(null);
        return;
      }
      setData(payload);
    } catch {
      toast.error(t('networkError'));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [filterFrom, filterTo, filterSpecialist, t]);

  useEffect(() => {
    void loadAnalysis();
    void fetchAccountMembers().then((list) =>
      setMembers(
        list
          .filter((m) => m.show_in_agenda ?? true)
          .map((m) => ({ user_id: m.user_id, name: m.full_name || m.email || m.user_id }))
      )
    );
  }, [loadAnalysis]);

  // Cambiar filtros o tamaño de página vuelve a la página 1.
  useEffect(() => {
    setPage(1);
  }, [filterFrom, filterTo, filterSpecialist, pageSize]);

  const rows = useMemo(() => data?.rows ?? [], [data]);

  // Orden del detalle en cliente (las filas ya vienen completas del
  // API; la paginación es local). Desempate siempre por fecha/hora.
  const sortedRows = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    const collator = new Intl.Collator('es', { sensitivity: 'base' });
    return [...rows].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'starts_at') cmp = a.starts_at.localeCompare(b.starts_at);
      else if (sortKey === 'client') cmp = collator.compare(a.client || '', b.client || '');
      else if (sortKey === 'specialist') cmp = collator.compare(a.specialist, b.specialist);
      else if (sortKey === 'service') cmp = collator.compare(a.service_name || '', b.service_name || '');
      else cmp = a.value - b.value;
      if (cmp === 0) cmp = a.starts_at.localeCompare(b.starts_at);
      return cmp * dir;
    });
  }, [rows, sortKey, sortDir]);

  const toggleSort = (key: DetailSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  const limit = pageSize === 'all' ? Math.max(1, sortedRows.length) : pageSize;
  const pages = Math.max(1, Math.ceil(sortedRows.length / limit));
  const pageSafe = Math.min(page, pages);
  const pageRows = sortedRows.slice((pageSafe - 1) * limit, pageSafe * limit);

  const setToday = () => {
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    setFilterFrom(key);
    setFilterTo(key);
  };

  const setThisMonth = () => {
    const now = new Date();
    setFilterFrom(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`);
    setFilterTo(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, '0')}`);
  };

  const setPrevMonth = () => {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    setFilterFrom(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-01`);
    setFilterTo(`${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`);
  };

  // Flag "Facturado" por CITA en el detalle (owner request 2026-12-16:
  // uno a uno con la agenda, no por servicio). Actualización optimista
  // con reversión si el API falla; cualquier admin+ puede togglear.
  const [savingInvoiceFor, setSavingInvoiceFor] = useState<string | null>(null);
  const toggleInvoiced = useCallback(
    async (appointmentId: string, invoiced: boolean) => {
      setSavingInvoiceFor(appointmentId);
      const apply = (value: boolean) =>
        setData((cur) =>
          cur
            ? {
                ...cur,
                rows: cur.rows.map((r) =>
                  r.id === appointmentId ? { ...r, invoiced: value } : r,
                ),
              }
            : cur,
        );
      apply(invoiced);
      try {
        const res = await fetch('/api/payroll/service-analysis/invoiced', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appointment_id: appointmentId, invoiced }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(payload.error || t('loadFailed'));
          apply(!invoiced);
        }
      } catch {
        toast.error(t('networkError'));
        apply(!invoiced);
      } finally {
        setSavingInvoiceFor(null);
      }
    },
    [t],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">{t('filterSpecialist')}</Label>
          <Select
            items={[
              { value: 'all', label: t('filterAll') },
              ...members.map((m) => ({ value: m.user_id, label: m.name })),
            ]}
            value={filterSpecialist || 'all'}
            onValueChange={(v) => setFilterSpecialist(!v || v === 'all' ? '' : v)}
          >
            <SelectTrigger className="w-52 bg-card">
              <SelectValue>
                {filterSpecialist
                  ? (members.find((m) => m.user_id === filterSpecialist)?.name ?? t('filterAll'))
                  : t('filterAll')}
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
        {/* Fechas y presets: SOLO el propietario filtra libremente —
            los demás roles quedan fijados al día actual. */}
        {isOwner ? (
          <>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('filterFrom')}</Label>
              <Input type="date" className="w-40 bg-card" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} aria-label={t('filterFrom')} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('filterTo')}</Label>
              <Input type="date" className="w-40 bg-card" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} aria-label={t('filterTo')} />
            </div>
            <div className="flex items-center gap-1.5 pb-0.5">
              <Button variant="outline" size="sm" onClick={setToday}>
                {t('quickToday')}
              </Button>
              <Button variant="outline" size="sm" onClick={setThisMonth}>
                {t('quickCurrentMonth')}
              </Button>
              <Button variant="outline" size="sm" onClick={setPrevMonth}>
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
          </>
        ) : null}
      </div>

      {loading ? (
        <Loader2 className="text-muted-foreground mx-auto my-10 size-6 animate-spin" />
      ) : (
        <>
          {/* Tarjetas de totales — contadores sin signo de peso */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statGeneral')}</p>
              <p className="text-lg font-semibold text-foreground">{fmt(data?.totals.general ?? 0)}</p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statServices')}</p>
              <p className="text-lg font-semibold tabular-nums text-foreground">{fmt(data?.totals.count ?? 0).replace('$ ', '')}</p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statSpecialists')}</p>
              <p className="text-lg font-semibold text-foreground">{fmt(data?.totals.specialists ?? 0).replace('$ ', '')}</p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statClients')}</p>
              <p className="text-lg font-semibold text-foreground">{fmt(data?.totals.clients ?? 0).replace('$ ', '')}</p>
            </div>
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statPending')}</p>
              <p className="text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-300">{fmt(data?.totals.pending ?? 0).replace('$ ', '')}</p>
            </div>
          </div>

          {/* Totales por especialista */}
          <div className="rounded-lg border border-border bg-card p-3">
            <h2 className="mb-2 text-sm font-medium text-foreground">{t('bySpecialistTitle')}</h2>
            {/* Responsive: scroll horizontal en celular en vez de
                aplastar las columnas. */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[320px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-2 py-1.5 font-medium">{t('colSpecialist')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('colCount')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('colTotal')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.by_specialist ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-2 py-4 text-center text-xs text-muted-foreground">{t('empty')}</td>
                    </tr>
                  ) : (
                    (data?.by_specialist ?? []).map((s) => (
                      <tr key={s.user_id} className="border-b last:border-b-0">
                        <td className="whitespace-nowrap px-2 py-1.5 text-foreground">{s.name}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-foreground">{s.count}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-medium tabular-nums text-foreground">{fmt(s.total)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Totales por servicio */}
          <div className="rounded-lg border border-border bg-card p-3">
            <h2 className="mb-2 text-sm font-medium text-foreground">{t('byServiceTitle')}</h2>
            {/* Responsive: scroll horizontal en celular. */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[340px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-2 py-1.5 font-medium">{t('colService')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('colCount')}</th>
                    <th className="px-2 py-1.5 text-right font-medium">{t('colTotal')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.by_service ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-2 py-4 text-center text-xs text-muted-foreground">{t('empty')}</td>
                    </tr>
                  ) : (
                    (data?.by_service ?? []).map((s) => (
                      <tr key={s.name} className="border-b last:border-b-0">
                        <td className="whitespace-nowrap px-2 py-1.5 text-foreground">{s.name}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-foreground">{s.count}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right font-medium tabular-nums text-foreground">{fmt(s.total)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detalle */}
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-foreground">{t('detailTitle')}</h2>
              {/* Contador arriba y abajo de la tabla (owner request
                  2026-12-23). */}
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {t('showingOf', {
                    from: sortedRows.length === 0 ? 0 : (pageSafe - 1) * limit + 1,
                    to: Math.min(pageSafe * limit, sortedRows.length),
                    total: sortedRows.length,
                  })}
                  {' · '}
                  {t('pageOf', { page: pageSafe, pages })}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{t('perPage')}</span>
                <Select
                  items={[
                    { value: '10', label: '10' },
                    { value: '25', label: '25' },
                    { value: '50', label: '50' },
                    { value: '100', label: '100' },
                    { value: 'all', label: t('all') },
                  ]}
                  value={pageSize === 'all' ? 'all' : String(pageSize)}
                  onValueChange={(v) => setPageSize(v === 'all' ? 'all' : Number(v) || 25)}
                >
                  <SelectTrigger className="h-7 w-24 bg-muted text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {['10', '25', '50', '100', 'all'].map((s) => (
                      <SelectItem key={s} value={s}>
                        {s === 'all' ? t('all') : s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {/* Responsive: scroll horizontal en celular (6 columnas
                no caben en ~360px — mejor deslizar que aplastar). */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[580px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    {(
                      [
                        { key: 'starts_at', label: t('colDate'), right: false },
                        { key: 'client', label: t('colClient'), right: false },
                        { key: 'specialist', label: t('colSpecialist'), right: false },
                        { key: 'service', label: t('colService'), right: false },
                        { key: 'value', label: t('colValue'), right: true },
                      ] as Array<{ key: DetailSortKey; label: string; right: boolean }>
                    ).map((col) => (
                      <th
                        key={col.key}
                        className={cn('px-2 py-1.5 font-medium', col.right && 'text-right')}
                        aria-sort={
                          sortKey === col.key
                            ? sortDir === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                      >
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          className={cn(
                            'inline-flex items-center gap-1 transition-colors hover:text-foreground',
                            sortKey === col.key && 'font-semibold text-foreground',
                          )}
                        >
                          {col.label}
                          {sortKey === col.key ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="size-3" aria-hidden />
                            ) : (
                              <ArrowDown className="size-3" aria-hidden />
                            )
                          ) : (
                            <ArrowUpDown className="size-3 opacity-40" aria-hidden />
                          )}
                        </button>
                      </th>
                    ))}
                    <th className="px-2 py-1.5 text-center font-medium">{t('colInvoiced')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-2 py-4 text-center text-xs text-muted-foreground">{t('empty')}</td>
                    </tr>
                  ) : (
                    pageRows.map((r) => {
                      const meta = STATUS_META[r.status as AppointmentStatus];
                      return (
                        <tr key={r.id} className="border-b last:border-b-0">
                          <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-foreground">
                            {fechaFull(r.line_date)}
                            <span className="block text-muted-foreground">{fmtHora(r.starts_at, tz)}</span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-foreground">{r.client || '—'}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-foreground">{r.specialist}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-foreground">{r.service_name || '—'}</td>
                          <td className="px-2 py-1.5 text-right">
                            <span className="inline-flex flex-col items-end">
                              <span className="whitespace-nowrap font-medium tabular-nums text-foreground">{fmt(r.value)}</span>
                              {meta ? (
                                <span className={cn('text-[10px] font-semibold', meta.textClass)}>
                                  {t(`statuses.${meta.labelKey}`)}
                                </span>
                              ) : null}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="checkbox"
                              className="size-4 cursor-pointer accent-[#FC0178]"
                              checked={r.invoiced}
                              disabled={savingInvoiceFor === r.id}
                              onChange={() => void toggleInvoiced(r.id, !r.invoiced)}
                              aria-label={`${t('colInvoiced')} — ${r.client} · ${r.service_name}`}
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t('showingOf', {
                  from: sortedRows.length === 0 ? 0 : (pageSafe - 1) * limit + 1,
                  to: Math.min(pageSafe * limit, sortedRows.length),
                  total: sortedRows.length,
                })}
                {' · '}
                {t('pageOf', { page: pageSafe, pages })}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={pageSafe <= 1} onClick={() => setPage(pageSafe - 1)}>
                  {t('prev')}
                </Button>
                <Button variant="outline" size="sm" disabled={pageSafe >= pages} onClick={() => setPage(pageSafe + 1)}>
                  {t('next')}
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
