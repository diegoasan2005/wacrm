'use client';

// ============================================================
// HistoryView — "Agenda Historial" (module spec: visits history).
//
// Per-contact rollup of appointments: last visit, days since,
// status, specialist, phone and next pending appointment. Clicking
// the phone opens a WhatsApp contact dialog pre-filled with a
// reminder (next appointment) or come-back invitation (no next
// appointment); sending records it so the table shows when each
// contact was last contacted.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  SortableTableHead,
  type SortDir,
} from '@/components/ui/sortable-table-head';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import { isContactablePhone } from '@/lib/whatsapp/phone-utils';
import { STATUS_META } from '@/lib/appointments/statuses';
import { FALLBACK_TIMEZONE } from '@/lib/appointments/constants';
import type { AppointmentService } from '@/types/appointments';
import type { AccountMember } from '@/types';
import { cn } from '@/lib/utils';
import type { AppointmentStatus } from '@/types/appointments';

interface HistoryRow {
  contact_id: string;
  identification: string | null;
  name: string;
  phone: string;
  last_visit: {
    starts_at: string;
    status: string;
    service_id: string | null;
    service_name: string | null;
    specialist: string;
    assigned_user_id: string;
  } | null;
  days_since: number | null;
  next: {
    starts_at: string;
    service_name: string | null;
    status: string;
    assigned_user_id: string;
  } | null;
  last_reminder_at: string | null;
  last_invitation_at: string | null;
  // True for contacts with zero appointments ever ("sin visitas").
  no_visits?: boolean;
}

const MIN_DAYS_OPTIONS = [0, 7, 15, 30, 60, 90, 180, 365];

// Plantilla Meta vinculada en Ajustes → Plantillas (migración 061).
interface AgendaTemplateRow {
  id: string;
  name: string;
  language: string | null;
  status: string;
  body_text: string;
}

// Variables canónicas compartidas por ambas plantillas
// (docs/plantillas-meta-textos.md): {{1}} nombre · {{2}} negocio ·
// {{3}} servicio · {{4}} fecha · {{5}} hora. La reactivación solo
// usa {{1}}–{{3}} (sin fecha, por la regla de +90 días).
function buildTemplateValues(
  row: HistoryRow,
  mode: 'reminder' | 'invitation',
  accountName: string,
  timezone: string,
  noVisitService: string
): string[] {
  const firstName = (row.name || row.phone).split(' ')[0];
  const serviceName =
    (mode === 'reminder'
      ? row.next?.service_name
      : row.last_visit?.service_name) ?? (row.no_visits ? noVisitService : '');
  const startsAt =
    mode === 'reminder' ? row.next?.starts_at : row.last_visit?.starts_at;
  let fecha = '';
  let hora = '';
  if (startsAt) {
    const d = new Date(
      new Date(startsAt).toLocaleString('en-US', { timeZone: timezone })
    );
    fecha = `${d.getDate()} de ${d.toLocaleDateString(undefined, { month: 'long' })}`;
    const h24 = d.getHours();
    const period = h24 < 12 ? 'a. m.' : 'p. m.';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    hora = `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${period}`;
  }
  return [firstName, accountName, serviceName, fecha, hora];
}

// Sustituye {{n}} por los valores para la vista previa en pantalla.
function fillTemplate(text: string, values: string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (match, n: string) => {
    const value = values[Number(n) - 1];
    return value && value.trim() ? value : match;
  });
}

// Ordenamiento por clic en el encabezado: primer clic ascendente,
// segundo descendente, tercero vuelve al orden del servidor.
type SortKey =
  | 'identification'
  | 'client'
  | 'lastVisit'
  | 'days'
  | 'status'
  | 'specialist'
  | 'phone'
  | 'next'
  | 'sent';

interface SortState {
  key: SortKey;
  dir: SortDir;
}

function SortableHead({
  label,
  sortKey,
  sort,
  onToggle,
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: SortState | null;
  onToggle: (key: SortKey) => void;
  className?: string;
}) {
  const dir: SortDir | null = sort?.key === sortKey ? sort.dir : null;
  return (
    <SortableTableHead
      label={label}
      dir={dir}
      onToggle={() => onToggle(sortKey)}
      className={className}
    />
  );
}

function formatVisitDate(iso: string, tz: string): string {
  const date = new Date(
    new Date(iso).toLocaleString('en-US', { timeZone: tz })
  );
  const day = date.getDate();
  const month = date.toLocaleDateString(undefined, { month: 'long' });
  const h24 = date.getHours();
  const m = String(date.getMinutes()).padStart(2, '0');
  const period = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${day} de ${month} ${h12}:${m} ${period}`;
}

function formatShortDate(iso: string, tz: string): string {
  const date = new Date(
    new Date(iso).toLocaleString('en-US', { timeZone: tz })
  );
  const day = date.getDate();
  const month = date.toLocaleDateString(undefined, { month: 'long' });
  const h24 = date.getHours();
  const m = String(date.getMinutes()).padStart(2, '0');
  const period = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${day} de ${month} ${h12}:${m} ${period}`;
}

function daysLabel(
  days: number,
  t: (k: string, v?: Record<string, number>) => string
): string {
  if (days < 1) return t('daysToday');
  if (days === 1) return t('daysOne');
  if (days < 30) return t('daysCount', { count: days });
  const months = Math.round(days / 30);
  if (months < 12) return t('monthsCount', { count: months });
  const years = Math.max(1, Math.round(months / 12));
  return t('yearsCount', { count: years });
}

export function HistoryView() {
  const t = useTranslations('AgendaHistory');
  const { accountRole, userId, accountTimezone, account } = useAuth();
  const timezone = accountTimezone || FALLBACK_TIMEZONE;
  const canSend = accountRole !== 'viewer';

  const [rows, setRows] = useState<HistoryRow[]>([]);
  // Total de contactos con historial antes de los filtros — alimenta
  // el contador "Mostrando X de Y contactos".
  const [totalCount, setTotalCount] = useState(0);
  // Contactos del universo total que ya tienen próxima cita — contador
  // fijo al lado del total (no reacciona a los filtros).
  const [withNextCount, setWithNextCount] = useState(0);
  const [services, setServices] = useState<AppointmentService[]>([]);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<SortState | null>(null);

  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [minDays, setMinDays] = useState('0');
  // Filtro por próxima cita: todas / con / sin.
  const [nextFilter, setNextFilter] = useState<'all' | 'with' | 'without'>(
    'all'
  );
  // Filtro por especialista ('' = todos).
  const [specialistFilter, setSpecialistFilter] = useState('');

  // Contact dialog state.
  const [dialogRow, setDialogRow] = useState<HistoryRow | null>(null);
  const [dialogMode, setDialogMode] = useState<'reminder' | 'invitation'>(
    'reminder'
  );
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  // Plantilla Meta vinculada por tipo (migración 061) y los valores
  // editables de sus variables para el envío en curso.
  const [agendaTemplates, setAgendaTemplates] = useState<{
    reminder: AgendaTemplateRow | null;
    invitation: AgendaTemplateRow | null;
  }>({ reminder: null, invitation: null });
  const [templateValues, setTemplateValues] = useState<string[]>([]);

  const supabase = useMemo(() => createClient(), []);

  // Carga las plantillas vinculadas en la cuenta; solo las APPROVED
  // son utilizables — el resto degrada a texto libre.
  useEffect(() => {
    const ids = [
      account?.reminder_template_id,
      account?.invitation_template_id,
    ].filter((x): x is string => !!x);
    if (ids.length === 0) {
      setAgendaTemplates({ reminder: null, invitation: null });
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('message_templates')
        .select('id, name, language, status, body_text')
        .in('id', ids);
      if (cancelled) return;
      const byId = new Map(
        ((data ?? []) as AgendaTemplateRow[]).map((r) => [r.id, r])
      );
      setAgendaTemplates({
        reminder: account?.reminder_template_id
          ? (byId.get(account.reminder_template_id) ?? null)
          : null,
        invitation: account?.invitation_template_id
          ? (byId.get(account.invitation_template_id) ?? null)
          : null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    supabase,
    account?.reminder_template_id,
    account?.invitation_template_id,
  ]);

  const accountName = account?.business_title?.trim() || account?.name || '';

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (serviceFilter) params.set('service', serviceFilter);
      if (minDays === 'sin') params.set('minDays', 'sinvisitas');
      else if (Number(minDays) > 0) params.set('minDays', minDays);
      if (nextFilter === 'with') params.set('next', 'with');
      else if (nextFilter === 'without') params.set('next', 'without');
      if (specialistFilter) params.set('specialist', specialistFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/appointments/history?${params}`, {
        cache: 'no-store',
      });
      const payload = (await res.json().catch(() => ({}))) as {
        rows?: HistoryRow[];
        total?: number;
        with_next?: number;
        error?: string;
      };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      setRows(payload.rows ?? []);
      setTotalCount(payload.total ?? 0);
      setWithNextCount(payload.with_next ?? 0);
    } catch (err) {
      console.error('[HistoryView] load error:', err);
      toast.error(t('networkError'));
    } finally {
      setLoading(false);
    }
  }, [serviceFilter, minDays, search, nextFilter, specialistFilter, t]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Team roster + services for the filter (role/member aware).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [svcRes, memberList] = await Promise.all([
        fetch('/api/services', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : { services: [] }))
          .catch(() => ({ services: [] })) as Promise<{
          services?: AppointmentService[];
        }>,
        fetchAccountMembers(),
      ]);
      if (cancelled) return;
      // Migration 054 — each member filters by the services assigned
      // to them PLUS the unassigned ("applies to all") ones.
      const all = svcRes.services ?? [];
      setServices(
        all.filter((s) => {
          const ids = s.member_ids ?? [];
          return ids.length === 0 || (!!userId && ids.includes(userId));
        })
      );
      setMembers(memberList);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // last_visit.specialist llega YA resuelto como nombre desde el API
  // (memberNames.get(...) ?? id crudo). Solo cuando el perfil no
  // existe llega el id — entonces sí se busca en el roster. Antes se
  // comparaba el nombre contra user_id, nunca coincidía y TODO nombre
  // caía al recorte slice(0,8): "Luzdy Jimenez" → "Luzdy Ji".
  const specialistName = useCallback(
    (specialist: string) => {
      const m = members.find((x) => x.user_id === specialist);
      return m ? memberLabel(m) : specialist;
    },
    [members]
  );

  function toggleSort(key: SortKey) {
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: 'asc' };
      if (cur.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  }

  // Valor de orden por columna; null = sin dato (siempre al final).
  function sortValue(row: HistoryRow, key: SortKey): string | number | null {
    switch (key) {
      case 'identification':
        return row.identification;
      case 'client':
        return row.name || null;
      case 'lastVisit':
        return row.last_visit?.starts_at ?? null;
      case 'days':
        return row.days_since;
      case 'status':
        return row.last_visit?.status ?? null;
      case 'specialist':
        return row.last_visit
          ? specialistName(row.last_visit.specialist)
          : null;
      case 'phone':
        return row.phone || null;
      case 'next':
        return row.next?.starts_at ?? null;
      case 'sent':
        return row.last_reminder_at ?? row.last_invitation_at ?? null;
    }
  }

  const visibleRows = useMemo(() => {
    if (!sort) return rows;
    const { key, dir } = sort;
    const factor = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = sortValue(a, key);
      const bv = sortValue(b, key);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number')
        return (av - bv) * factor;
      const cmp = String(av).localeCompare(String(bv), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return cmp * factor;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sortValue cierra sobre specialistName (members)
  }, [rows, sort, specialistName]);

  function buildMessage(
    row: HistoryRow,
    mode: 'reminder' | 'invitation'
  ): string {
    // La cuenta suele llamarse como su dueño; el mensaje al cliente
    // prefiere el título comercial configurado en Ajustes → Negocios
    // y moneda (migration 057) y solo cae al nombre de la cuenta si
    // ese título está vacío.
    const firstName = (row.name || row.phone).split(' ')[0];
    const serviceName =
      (mode === 'reminder'
        ? row.next?.service_name
        : row.last_visit?.service_name) ?? '';
    // Contacto sin citas nunca: no hay servicio ni fecha que citar.
    if (row.no_visits) {
      return t('invitationTemplateNoVisit', {
        name: firstName,
        account: accountName,
      });
    }
    if (mode === 'reminder' && row.next) {
      return t('reminderTemplate', {
        name: firstName,
        account: accountName,
        service: serviceName,
        date: formatShortDate(row.next.starts_at, timezone),
      });
    }
    // Cliente con más de 90 días sin visitar: la invitación menciona
    // el último servicio pero no la fecha — citar "el 12 de marzo"
    // cuando la visita fue hace meses se siente desactualizado.
    if (row.days_since != null && row.days_since > 90) {
      return t('invitationTemplateLongAgo', {
        name: firstName,
        account: accountName,
        service: serviceName,
      });
    }
    return t('invitationTemplate', {
      name: firstName,
      account: accountName,
      service: serviceName,
      date: row.last_visit
        ? formatShortDate(row.last_visit.starts_at, timezone)
        : '',
    });
  }

  // Plantilla activa para el modo del diálogo: la vinculada a la
  // cuenta y en estado APPROVED; si no, degrada a texto libre.
  const activeTemplate: AgendaTemplateRow | null = (() => {
    if (!dialogRow) return null;
    const tpl =
      dialogMode === 'reminder'
        ? agendaTemplates.reminder
        : agendaTemplates.invitation;
    return tpl && tpl.status === 'APPROVED' ? tpl : null;
  })();

  function openDialog(row: HistoryRow) {
    const mode = row.next ? ('reminder' as const) : ('invitation' as const);
    setDialogRow(row);
    setDialogMode(mode);
    setMessage(buildMessage(row, mode));
    setTemplateValues(
      buildTemplateValues(
        row,
        mode,
        accountName,
        timezone,
        t('noVisitServicePlaceholder')
      )
    );
  }

  function switchMode(mode: 'reminder' | 'invitation') {
    if (!dialogRow) return;
    setDialogMode(mode);
    setMessage(buildMessage(dialogRow, mode));
    setTemplateValues(
      buildTemplateValues(
        dialogRow,
        mode,
        accountName,
        timezone,
        t('noVisitServicePlaceholder')
      )
    );
  }

  async function handleSend() {
    if (!dialogRow) return;
    setSending(true);
    try {
      // 1. Deliver the WhatsApp message via the shared send endpoint
      // (find-or-creates the conversation). With a bound APPROVED
      // template it sends the Meta template (works outside the 24h
      // window); otherwise free text as before.
      const body = activeTemplate
        ? {
            contact_id: dialogRow.contact_id,
            message_type: 'template',
            template_name: activeTemplate.name,
            template_language: activeTemplate.language ?? 'es',
            template_params: templateValues,
            template_message_params: { body: templateValues },
          }
        : {
            contact_id: dialogRow.contact_id,
            message_type: 'text',
            content_text: message,
          };
      const sendRes = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!sendRes.ok) {
        const payload = (await sendRes.json().catch(() => ({}))) as {
          error?: string;
        };
        toast.error(payload.error || t('sendFailed'));
        return;
      }

      // 2. Record it so the table shows the contact was reached.
      const logRes = await fetch('/api/appointments/reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: dialogRow.contact_id,
          type: dialogMode,
        }),
      });
      if (!logRes.ok) {
        // Message delivered but not logged — tell the user; a
        // reload will still show the message in the conversation.
        toast.error(t('logFailed'));
        return;
      }

      toast.success(
        dialogMode === 'reminder' ? t('reminderSent') : t('invitationSent')
      );
      setDialogRow(null);
      await loadHistory();
    } catch (err) {
      console.error('[HistoryView] send error:', err);
      toast.error(t('networkError'));
    } finally {
      setSending(false);
    }
  }

  const statusChip = (status: string) => {
    const meta = STATUS_META[status as AppointmentStatus];
    if (!meta) return <span className="text-xs">{status}</span>;
    return (
      <span
        className={cn(
          'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
          meta.chipClass
        )}
      >
        {t(`statuses.${meta.labelKey}`)}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div>
        <h1 className="text-foreground text-2xl font-bold">{t('title')}</h1>
        <p className="text-muted-foreground mt-1 text-sm">{t('subtitle')}</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="bg-card border-border pl-8"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-muted-foreground text-xs">
            {t('filters.service')}
          </Label>
          <Select
            value={serviceFilter || 'all'}
            onValueChange={(v) => setServiceFilter(!v || v === 'all' ? '' : v)}
          >
            <SelectTrigger className="bg-card border-border w-52">
              <SelectValue placeholder={t('filters.service')}>
                {serviceFilter
                  ? (services.find((s) => s.id === serviceFilter)?.name ??
                    t('filters.service'))
                  : t('filters.allServices')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.allServices')}</SelectItem>
              {services.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-muted-foreground text-xs">
            {t('filters.minDays')}
          </Label>
          <Select value={minDays} onValueChange={(v) => v && setMinDays(v)}>
            <SelectTrigger className="bg-card border-border w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MIN_DAYS_OPTIONS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d === 0
                    ? t('filters.noMin')
                    : t('filters.minDaysValue', { count: d })}
                </SelectItem>
              ))}
              <SelectItem value="sin">{t('filters.noVisits')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-muted-foreground text-xs">
            {t('filters.nextLabel')}
          </Label>
          <Select
            value={nextFilter}
            onValueChange={(v) => v && setNextFilter(v as 'all' | 'with' | 'without')}
          >
            <SelectTrigger className="bg-card border-border w-52">
              <SelectValue>
                {nextFilter === 'with'
                  ? t('filters.withNext')
                  : nextFilter === 'without'
                    ? t('filters.withoutNext')
                    : t('filters.nextAll')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.nextAll')}</SelectItem>
              <SelectItem value="with">{t('filters.withNext')}</SelectItem>
              <SelectItem value="without">{t('filters.withoutNext')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-muted-foreground text-xs">
            {t('filters.specialist')}
          </Label>
          <Select
            value={specialistFilter || 'all'}
            onValueChange={(v) =>
              setSpecialistFilter(!v || v === 'all' ? '' : v)
            }
          >
            <SelectTrigger className="bg-card border-border w-52">
              <SelectValue>
                {specialistFilter
                  ? (memberLabel(
                      members.find((m) => m.user_id === specialistFilter)
                    ) || specialistFilter)
                  : t('filters.allSpecialists')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.allSpecialists')}</SelectItem>
              {/* Mismo criterio que las columnas de la Agenda:
                  solo miembros "Visible en agenda" (migration 048,
                  default true cuando el flag no viene). */}
              {members
                .filter((m) => m.show_in_agenda ?? true)
                .map((m) => (
                  <SelectItem key={m.user_id} value={m.user_id}>
                    {memberLabel(m)}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        {totalCount > 0 && (
          <p className="text-muted-foreground mb-2 ml-auto text-xs">
            {rows.length === totalCount
              ? t('countAll', { total: totalCount })
              : t('countFiltered', { shown: rows.length, total: totalCount })}
            {' · '}
            {t('countWithNext', { count: withNextCount })}
          </p>
        )}
        {loading && (
          <Loader2 className="text-muted-foreground mb-2 size-4 animate-spin" />
        )}
      </div>

      {/* Table */}
      <div className="border-border overflow-hidden rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <SortableHead
                label={t('table.identification')}
                sortKey="identification"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.client')}
                sortKey="client"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.lastVisit')}
                sortKey="lastVisit"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.days')}
                sortKey="days"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.status')}
                sortKey="status"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.specialist')}
                sortKey="specialist"
                sort={sort}
                onToggle={toggleSort}
                className="hidden md:table-cell"
              />
              <SortableHead
                label={t('table.phone')}
                sortKey="phone"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.next')}
                sortKey="next"
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHead
                label={t('table.sent')}
                sortKey="sent"
                sort={sort}
                onToggle={toggleSort}
                className="hidden lg:table-cell"
              />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="border-border">
                <TableCell colSpan={9} className="py-12 text-center">
                  <Loader2 className="text-primary mx-auto size-6 animate-spin" />
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow className="border-border">
                <TableCell
                  colSpan={9}
                  className="text-muted-foreground py-12 text-center text-sm"
                >
                  {t('empty')}
                </TableCell>
              </TableRow>
            ) : (
              visibleRows.map((row) => (
                <TableRow
                  key={row.contact_id}
                  className="border-border hover:bg-muted/50"
                >
                  <TableCell className="text-foreground font-mono text-xs">
                    {row.identification || '—'}
                  </TableCell>
                  <TableCell className="text-foreground text-sm font-medium">
                    {row.name || t('unnamedContact')}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {row.last_visit
                      ? formatVisitDate(row.last_visit.starts_at, timezone)
                      : '—'}
                    {row.last_visit?.service_name && (
                      <span className="block text-[10px]">
                        {row.last_visit.service_name}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {row.days_since != null
                      ? daysLabel(row.days_since, t)
                      : '—'}
                    <span className="block text-[10px]">
                      {row.days_since != null
                        ? t('daysShort', { count: row.days_since })
                        : ''}
                    </span>
                  </TableCell>
                  <TableCell>
                    {row.last_visit ? statusChip(row.last_visit.status) : '—'}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden text-[10px] leading-tight md:table-cell">
                    {/* Mismo tamaño que el servicio bajo Última visita;
                        ancho tope: los nombres largos ocupan hasta dos
                        filas sin engordar la columna. */}
                    {row.last_visit ? (
                      <span className="block max-w-28 break-words">
                        {specialistName(row.last_visit.specialist)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    {isContactablePhone(row.phone) ? (
                      canSend ? (
                        <button
                          type="button"
                          onClick={() => openDialog(row)}
                          className="text-sm font-medium text-pink-600 hover:underline dark:text-pink-400"
                        >
                          {row.phone}
                        </button>
                      ) : (
                        <span className="text-muted-foreground text-sm">
                          {row.phone}
                        </span>
                      )
                    ) : (
                      <Badge
                        title={t('table.updateContactHint')}
                        className="border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                      >
                        <AlertTriangle aria-hidden="true" />
                        {t('table.updateContact')}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {row.next ? (
                      <div className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-pink-600 dark:text-pink-400">
                          {formatShortDate(row.next.starts_at, timezone)}
                        </span>
                        {statusChip(row.next.status)}
                        {/* Especialista que atiende la próxima cita —
                            puede diferir de la de la última visita
                            (la columna Especialista), y mostrarla deja
                            claro por qué la fila aparece al filtrar. */}
                        <span className="text-[10px] text-muted-foreground">
                          {specialistName(row.next.assigned_user_id)}
                        </span>
                      </div>
                    ) : row.no_visits ? (
                      <span className="text-muted-foreground text-xs">—</span>
                    ) : (
                      <span className="text-muted-foreground text-xs">
                        {t('noNext')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <div className="flex flex-col gap-1">
                      {row.last_reminder_at && (
                        <Badge className="w-fit border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
                          {t('reminderSentBadge')} ·{' '}
                          {formatShortDate(row.last_reminder_at, timezone)}
                        </Badge>
                      )}
                      {row.last_invitation_at && (
                        <Badge className="w-fit border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300">
                          {t('invitationSentBadge')} ·{' '}
                          {formatShortDate(row.last_invitation_at, timezone)}
                        </Badge>
                      )}
                      {!row.last_reminder_at && !row.last_invitation_at && (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* WhatsApp contact dialog */}
      <Dialog
        open={dialogRow !== null}
        onOpenChange={(o) => !o && setDialogRow(null)}
      >
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('dialog.title')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            {dialogRow && (
              <div className="flex items-center gap-2">
                {dialogRow.next && (
                  <Button
                    variant={dialogMode === 'reminder' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => switchMode('reminder')}
                    className={
                      dialogMode === 'reminder'
                        ? 'bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }
                  >
                    {t('dialog.reminderMode')}
                  </Button>
                )}
                <Button
                  variant={dialogMode === 'invitation' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => switchMode('invitation')}
                  className={
                    dialogMode === 'invitation'
                      ? 'bg-primary text-primary-foreground'
                      : 'border-border text-muted-foreground hover:bg-muted'
                  }
                >
                  {t('dialog.invitationMode')}
                </Button>
              </div>
            )}
            {activeTemplate ? (
              <div className="space-y-2">
                {/* Vista previa con los valores actuales — el texto
                    base lo aprueba Meta y no es editable. */}
                <div className="border-border bg-muted/40 rounded-md border px-3 py-2 text-sm whitespace-pre-wrap">
                  {fillTemplate(activeTemplate.body_text, templateValues)}
                </div>
                <div className="grid gap-1.5">
                  {templateValues.map((value, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="text-muted-foreground w-12 shrink-0 font-mono text-xs">
                        {'{{'}
                        {i + 1}
                        {'}}'}
                      </span>
                      <Input
                        value={value}
                        onChange={(e) =>
                          setTemplateValues((vs) =>
                            vs.map((v, j) => (j === i ? e.target.value : v))
                          )
                        }
                        aria-label={t('dialog.variableLabel', { n: i + 1 })}
                        className="bg-background border-border h-8 text-xs"
                      />
                    </div>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">
                  {t('dialog.templateHint', { name: activeTemplate.name })}
                </p>
              </div>
            ) : (
              <>
                <Textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={5}
                  className="bg-background border-border text-sm"
                />
                <p className="text-muted-foreground text-xs">
                  {t('dialog.editHint')}
                </p>
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {t('dialog.freeTextNotice')}
                </p>
              </>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogRow(null)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('dialog.cancel')}
            </Button>
            <Button
              onClick={handleSend}
              disabled={
                sending ||
                (activeTemplate
                  ? templateValues.some((v) => !v.trim())
                  : !message.trim())
              }
              className="bg-pink-600 text-white hover:bg-pink-700"
            >
              {sending && <Loader2 className="size-4 animate-spin" />}
              {t('dialog.accept')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
