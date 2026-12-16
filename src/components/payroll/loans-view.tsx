'use client';

// ============================================================
// LoansView — módulo Préstamos.
//
// Resumen por especialista (total préstamos, total abonos, SALDO
// global) + detalle: préstamos discriminados por concepto (con
// abonado/saldo de cada uno) y abonos (general o ligado a un
// concepto, con la liquidación que lo descontó).
//
// Permisos: admin+ gestiona; agente solo ve lo suyo en lectura.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { MoneyInput } from '@/components/payroll/money-input';
import { cn } from '@/lib/utils';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function fechaFull(iso: string): string {
  if (!iso) return '';
  const p = iso.split('-');
  if (p.length !== 3) return iso;
  return `${Number(p[2])} de ${MESES[Number(p[1]) - 1]} de ${p[0]}`;
}

const fmt = (n: number) => '$ ' + Math.round(n).toLocaleString('es-CO');

interface LoanSummaryRow {
  user_id: string;
  name: string;
  loans_total: number;
  payments_total: number;
  saldo: number;
}

interface LoanDetail {
  user_id: string;
  name: string;
  loans: Array<{ id: string; loan_date: string; value: number; description: string; active: boolean; paid: number; saldo: number }>;
  payments: Array<{
    id: string;
    payment_date: string;
    value: number;
    description: string;
    loan_id: string | null;
    applied_period_id: string | null;
    active: boolean;
  }>;
  loans_total: number;
  payments_total: number;
  saldo: number;
}

// Pestañas del detalle: activos (cuentan en el saldo), finalizados
// (préstamos saldados por completo) e inactivos (historial de
// registros errados — no cuentan).
type LoanTab = "active" | "finalized" | "inactive";

export function LoansView() {
  const t = useTranslations('Payroll.loans');
  const { accountRole, userId, loading: authLoading } = useAuth();
  const canManage = !!accountRole && hasMinRole(accountRole, 'admin');

  const [rows, setRows] = useState<LoanSummaryRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<LoanDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loanTab, setLoanTab] = useState<LoanTab>('active');
  // Paginación de las tablas del detalle (préstamos: 10/fila por
  // defecto; abonos: 5 — owner request).
  const [loanPageSize, setLoanPageSize] = useState<number | 'all'>(10);
  const [loanPage, setLoanPage] = useState(1);
  const [payPageSize, setPayPageSize] = useState<number | 'all'>(5);
  const [payPage, setPayPage] = useState(1);
  const [members, setMembers] = useState<Array<{ user_id: string; name: string }>>([]);

  // Formularios (admin)
  const [loanForm, setLoanForm] = useState({ assigned: '', date: '', value: 0, description: '' });
  const [paymentForm, setPaymentForm] = useState({ date: '', value: 0, description: '', loan_id: '' });
  // Candados síncronos anti doble-clic + estado visual de guardado.
  const loanSubmittingRef = useRef(false);
  const paymentSubmittingRef = useRef(false);
  const [savingLoan, setSavingLoan] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/payroll/loans', { cache: 'no-store' });
      const payload = (await res.json().catch(() => ({}))) as { rows?: LoanSummaryRow[]; error?: string };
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

  const openDetail = useCallback(
    async (userId: string) => {
      setSelected(userId);
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/payroll/loans/${userId}`, { cache: 'no-store' });
        const payload = (await res.json().catch(() => ({}))) as { error?: string } & LoanDetail;
        if (!res.ok) {
          toast.error(payload.error || t('loadFailed'));
          return;
        }
        setDetail(payload);
        setPaymentForm((f) => ({ ...f, loan_id: '' }));
      } catch {
        toast.error(t('networkError'));
      } finally {
        setDetailLoading(false);
      }
    },
    [t]
  );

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
    // Solo AGENTES abren su propio detalle por defecto — y solo cuando
    // el rol ya cargó (un owner/admin no debe ver su propio detalle
    // abierto; su lista es la del equipo de agenda).
    if (!authLoading && accountRole && !canManage && userId) void openDetail(userId);
  }, [loadRows, canManage, userId, openDetail, authLoading, accountRole]);

  const addLoan = useCallback(async () => {
    const value = loanForm.value;
    if (!loanForm.assigned || !loanForm.date || !value) return;
    if (loanSubmittingRef.current) return;
    loanSubmittingRef.current = true;
    setSavingLoan(true);
    try {
      const res = await fetch('/api/payroll/loans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assigned_user_id: loanForm.assigned,
          loan_date: loanForm.date,
          value,
          description: loanForm.description,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      toast.success(t('loanAdded'));
      setLoanForm({ assigned: '', date: '', value: 0, description: '' });
      await loadRows();
      // Abrir el detalle de quien recibió el préstamo — alcanzable
      // incluso si era su primer préstamo (antes no aparecía en la lista).
      setSelected(loanForm.assigned);
      await openDetail(loanForm.assigned);
    } catch {
      toast.error(t('networkError'));
    } finally {
      loanSubmittingRef.current = false;
      setSavingLoan(false);
    }
  }, [loanForm, loadRows, openDetail, t]);

  const addPayment = useCallback(async () => {
    if (!selected) return;
    const value = paymentForm.value;
    if (!paymentForm.date || !value) return;
    if (paymentSubmittingRef.current) return;
    paymentSubmittingRef.current = true;
    setSavingPayment(true);
    try {
      // Solo préstamos con saldo pendiente son válidos como destino.
      const optionsNow = (detail?.loans ?? []).filter((l) => l.active && l.saldo > 0);
      const targetLoanId = optionsNow.some((l) => l.id === paymentForm.loan_id)
        ? paymentForm.loan_id
        : '';
      const res = await fetch(`/api/payroll/loans/${selected}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_date: paymentForm.date,
          value,
          description: paymentForm.description,
          loan_id: targetLoanId || null,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      toast.success(t('paymentAdded'));
      setPaymentForm({ date: '', value: 0, description: '', loan_id: '' });
      await openDetail(selected);
      await loadRows();
    } catch {
      toast.error(t('networkError'));
    } finally {
      paymentSubmittingRef.current = false;
      setSavingPayment(false);
    }
  }, [selected, paymentForm, detail, loadRows, openDetail, t]);

  const toggleActive = useCallback(
    async (kind: 'loan' | 'payment', itemId: string, active: boolean) => {
      if (!selected) return;
      if (!active && !window.confirm(t('confirmDeactivate'))) return;
      const res = await fetch(`/api/payroll/loans/${selected}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'loan' ? { loan_id: itemId, active } : { payment_id: itemId, active }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      toast.success(active ? t('reactivated') : t('deactivated'));
      await openDetail(selected);
      await loadRows();
    },
    [selected, loadRows, openDetail, t]
  );

  const loanName = useMemo(
    () => new Map((detail?.loans ?? []).map((l) => [l.id, l.description || 'Préstamo'])),
    [detail]
  );

  // Cambiar de pestaña o de especialista vuelve a la página 1.
  useEffect(() => {
    setLoanPage(1);
    setPayPage(1);
  }, [selected, loanTab]);
  // Tab-filtered: Activos (active with balance) · Finalizados (fully
  // paid) · Inactivos (history — does not count toward the balance).
  const detailLoans = detail?.loans ?? [];
  const detailPayments = detail?.payments ?? [];
  const loansForTab = detailLoans.filter((l) =>
    loanTab === 'inactive'
      ? !l.active
      : l.active && (loanTab === 'active' ? l.saldo > 0 : l.saldo <= 0 && l.paid > 0)
  );
  const paymentsForTab = detailPayments.filter((p) =>
    loanTab === 'inactive' ? !p.active : p.active
  );

  // Página segura (se acomoda si la lista se acorta) + filas visibles.
  const loanLimit = loanPageSize === 'all' ? Math.max(1, loansForTab.length) : loanPageSize;
  const loanPages = Math.max(1, Math.ceil(loansForTab.length / loanLimit));
  const loanPageSafe = Math.min(loanPage, loanPages);
  const loansPageRows = loansForTab.slice(
    (loanPageSafe - 1) * loanLimit,
    loanPageSafe * loanLimit
  );
  const payLimit = payPageSize === 'all' ? Math.max(1, paymentsForTab.length) : payPageSize;
  const payPages = Math.max(1, Math.ceil(paymentsForTab.length / payLimit));
  const payPageSafe = Math.min(payPage, payPages);
  const paymentsPageRows = paymentsForTab.slice(
    (payPageSafe - 1) * payLimit,
    payPageSafe * payLimit
  );

  // Combo de abonos: SOLO préstamos con saldo pendiente (activos y
  // sin saldar). Si el seleccionado ya se saldó, vuelve a General.
  const loanOptions = detailLoans.filter((l) => l.active && l.saldo > 0);
  const effectiveLoanId = loanOptions.some((l) => l.id === paymentForm.loan_id)
    ? paymentForm.loan_id
    : '';

  const periodLabel = (applied: string | null) =>
    applied ? t('appliedLiq', { id: applied.slice(0, 8) }) : null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {canManage ? (
        <div className="rounded-lg border border-border bg-card p-3">
          <h2 className="mb-2 text-sm font-medium text-foreground">{t('newLoan')}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-52">
              <Select
                items={members.map((m) => ({ value: m.user_id, label: m.name }))}
                value={loanForm.assigned}
                onValueChange={(v) => setLoanForm((f) => ({ ...f, assigned: v ?? '' }))}
              >
                <SelectTrigger className="bg-muted">
                  <SelectValue placeholder={t('colSpecialist')} />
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
            <Input type="date" className="w-40 bg-muted" value={loanForm.date} onChange={(e) => setLoanForm((f) => ({ ...f, date: e.target.value }))} aria-label={t('loanDate')} />
            <MoneyInput className="w-32 bg-muted text-right" placeholder={t('loanValue')} value={loanForm.value} onValueChange={(v) => setLoanForm((f) => ({ ...f, value: v }))} aria-label={t('loanValue')} />
            <Input className="w-56 bg-muted" placeholder={t('loanDesc')} value={loanForm.description} onChange={(e) => setLoanForm((f) => ({ ...f, description: e.target.value }))} aria-label={t('loanDesc')} />
            <Button onClick={() => void addLoan()} disabled={savingLoan || !loanForm.assigned || !loanForm.date || !(loanForm.value > 0)}>
              {savingLoan ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />} {t('loanAdd')}
            </Button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <Loader2 className="text-muted-foreground mx-auto my-10 size-6 animate-spin" />
      ) : (rows ?? []).length === 0 ? (
        <div className="overflow-hidden rounded-lg border border-border">
          <p className="my-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t('colSpecialist')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colLoansTotal')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colPaymentsTotal')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('colSaldo')}</th>
                <th className="px-3 py-2 font-medium">{t('colStatus')}</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => (
                  <tr key={r.user_id} className={cn('border-b last:border-b-0 hover:bg-muted/50', selected === r.user_id && 'bg-muted/40')}>
                    <td className="px-3 py-2 font-medium text-foreground">{r.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt(r.loans_total)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt(r.payments_total)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums text-foreground">{fmt(r.saldo)}</td>
                    <td className="px-3 py-2">
                      <span
                        className={cn(
                          'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                          r.saldo > 0
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                        )}
                      >
                        {r.saldo > 0 ? t('withBalance') : t('ok')}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button variant="outline" size="sm" onClick={() => void openDetail(r.user_id)}>
                        {t('view')}
                      </Button>
                    </td>
                  </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detailLoading ? (
        <Loader2 className="text-muted-foreground mx-auto size-6 animate-spin" />
      ) : detail ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                {/* Badge del nombre — resalta a quién se le hace el proceso */}
                <span className="inline-flex items-center rounded-full bg-violet-600 px-3 py-1 text-sm font-bold text-white">
                  {detail.name}
                </span>
                <span className="text-muted-foreground">{t('detailSuffix')}</span>
              </h2>
              <div className="flex gap-1.5" role="tablist" aria-label={t('loansSection')}>
                {(
                  [
                    ['active', t('tabActive')],
                    ['finalized', t('tabFinalized')],
                    ['inactive', t('tabInactive')],
                  ] as Array<[LoanTab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={loanTab === key}
                    onClick={() => setLoanTab(key)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium',
                      loanTab === key
                        ? 'border-pink-600 bg-pink-600 text-white'
                        : 'border-border bg-card text-muted-foreground hover:bg-muted'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('loansSection')}
                </h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="px-2 py-1.5 font-medium">{t('colDate')}</th>
                      <th className="px-2 py-1.5 font-medium">{t('colDescription')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('colValue')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('colPaid')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('colSaldo')}</th>
                      {canManage ? <th className="px-2 py-1.5"></th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {loansPageRows.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 6 : 5} className="px-2 py-4 text-center text-xs text-muted-foreground">—</td>
                      </tr>
                    ) : (
                      loansPageRows.map((l) => (
                        <tr key={l.id} className={cn('border-b last:border-b-0', !l.active && 'opacity-60')}>
                          <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-foreground">{fechaFull(l.loan_date)}</td>
                          <td className={cn('px-2 py-1.5 text-foreground', !l.active && 'line-through')}>{l.description || '—'}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-foreground">{fmt(l.value)}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-emerald-600 dark:text-emerald-300">{fmt(l.paid)}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right font-medium tabular-nums text-foreground">{fmt(l.saldo)}</td>
                          {canManage ? (
                            <td className="px-2 py-1.5 text-right">
                              {l.active ? (
                                <Button variant="ghost" size="sm" onClick={() => void toggleActive('loan', l.id, false)} aria-label={t('deactivate')} title={t('deactivate')}>
                                  <Trash2 className="size-4" />
                                </Button>
                              ) : (
                                <Button variant="outline" size="sm" onClick={() => void toggleActive('loan', l.id, true)}>
                                  {t('reactivate')}
                                </Button>
                              )}
                            </td>
                          ) : null}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                <TablePager
                  page={loanPageSafe}
                  pages={loanPages}
                  pageSize={loanPageSize}
                  onPageChange={setLoanPage}
                  onPageSizeChange={(v) => {
                    setLoanPageSize(v);
                    setLoanPage(1);
                  }}
                />
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('paymentsSection')}
                </h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="px-2 py-1.5 font-medium">{t('colDate')}</th>
                      <th className="px-2 py-1.5 text-right font-medium">{t('colValue')}</th>
                      <th className="px-2 py-1.5 font-medium">{t('colDescription')}</th>
                      {canManage ? <th className="px-2 py-1.5"></th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {paymentsPageRows.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 4 : 3} className="px-2 py-4 text-center text-xs text-muted-foreground">—</td>
                      </tr>
                    ) : (
                      paymentsPageRows.map((p) => (
                        <tr key={p.id} className={cn('border-b last:border-b-0', !p.active && 'opacity-60')}>
                          <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-foreground">{fechaFull(p.payment_date)}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-emerald-600 dark:text-emerald-300">{fmt(p.value)}</td>
                          <td className={cn('px-2 py-1.5 text-foreground', !p.active && 'line-through')}>
                            {p.description || '—'}
                            {p.loan_id ? (
                              <span className="mt-0.5 inline-block rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">
                                {t('appliesTo', { concept: loanName.get(p.loan_id) ?? '' })}
                              </span>
                            ) : (
                              <span className="mt-0.5 inline-block rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                {t('generalPayment')}
                              </span>
                            )}
                            {periodLabel(p.applied_period_id) ? (
                              <span className="mt-0.5 inline-block rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-300">
                                {periodLabel(p.applied_period_id)}
                              </span>
                            ) : null}
                          </td>
                          {canManage ? (
                            <td className="px-2 py-1.5 text-right">
                              {!p.applied_period_id ? (
                                p.active ? (
                                  <Button variant="ghost" size="sm" onClick={() => void toggleActive('payment', p.id, false)} aria-label={t('deactivate')} title={t('deactivate')}>
                                    <Trash2 className="size-4" />
                                  </Button>
                                ) : (
                                  <Button variant="outline" size="sm" onClick={() => void toggleActive('payment', p.id, true)}>
                                    {t('reactivate')}
                                  </Button>
                                )
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                <TablePager
                  page={payPageSafe}
                  pages={payPages}
                  pageSize={payPageSize}
                  onPageChange={setPayPage}
                  onPageSizeChange={(v) => {
                    setPayPageSize(v);
                    setPayPage(1);
                  }}
                />
                {canManage && loanTab === 'active' ? (
                  <>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Input type="date" className="w-40 bg-muted" value={paymentForm.date} onChange={(e) => setPaymentForm((f) => ({ ...f, date: e.target.value }))} aria-label={t('paymentDate')} />
                      <MoneyInput className="w-32 bg-muted text-right" placeholder={t('paymentValue')} value={paymentForm.value} onValueChange={(v) => setPaymentForm((f) => ({ ...f, value: v }))} aria-label={t('paymentValue')} />
                      <Input className="w-44 bg-muted" placeholder={t('paymentDesc')} value={paymentForm.description} onChange={(e) => setPaymentForm((f) => ({ ...f, description: e.target.value }))} aria-label={t('paymentDesc')} />
                      <div className="w-56">
                        <Select
                          items={[
                            { value: '', label: t('paymentGeneral') },
                            ...loanOptions.map((l) => ({
                              value: l.id,
                              label: `${l.description || 'Préstamo'} — saldo ${fmt(l.saldo)}`,
                            })),
                          ]}
                          value={effectiveLoanId}
                          onValueChange={(v) => setPaymentForm((f) => ({ ...f, loan_id: v ?? '' }))}
                        >
                          <SelectTrigger className="w-full bg-muted">
                            <SelectValue placeholder={t('paymentConcept')} />
                          </SelectTrigger>
                          <SelectContent className="w-80">
                            <SelectItem value="">{t('paymentGeneral')}</SelectItem>
                            {loanOptions.map((l) => (
                              <SelectItem key={l.id} value={l.id}>
                                {l.description || 'Préstamo'} — saldo {fmt(l.saldo)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <Button onClick={() => void addPayment()} disabled={savingPayment || !paymentForm.date || !(paymentForm.value > 0)}>
                        {savingPayment ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />} {t('paymentAdd')}
                      </Button>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{t('loanConceptNote')}</p>
                  </>
                ) : null}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3">
                <p className="text-xs font-semibold text-muted-foreground">{t('totalLoans')}</p>
                <p className="text-lg font-semibold text-foreground">{fmt(detail.loans_total)}</p>
              </div>
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="text-xs font-semibold text-muted-foreground">{t('totalPayments')}</p>
                <p className="text-lg font-semibold text-foreground">{fmt(detail.payments_total)}</p>
              </div>
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
                <p className="text-xs font-semibold text-muted-foreground">{t('saldo')}</p>
                <p className="text-lg font-semibold text-foreground">{fmt(detail.saldo)}</p>
              </div>
            </div>
          </div>
        </div>
      ) : !loading ? (
        <p className="text-sm text-muted-foreground">{t('selectSpecialist')}</p>
      ) : null}
    </div>
  );
}

// Paginador compacto para las tablas del detalle (Anterior/Siguiente
// + tamaño de página 5/10/20/50/100/Todos).
function TablePager({
  page,
  pages,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pages: number;
  pageSize: number | 'all';
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number | 'all') => void;
}) {
  const t = useTranslations('Payroll.loans');
  const sizes: Array<{ value: string; label: string }> = [
    { value: '5', label: '5' },
    { value: '10', label: '10' },
    { value: '20', label: '20' },
    { value: '50', label: '50' },
    { value: '100', label: '100' },
    { value: 'all', label: t('all') },
  ];
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <span>{t('perPage')}</span>
        <div className="w-24">
          <Select
            items={sizes}
            value={pageSize === 'all' ? 'all' : String(pageSize)}
            onValueChange={(v) => onPageSizeChange(v === 'all' ? 'all' : Number(v) || 5)}
          >
            <SelectTrigger className="h-7 bg-muted text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sizes.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          {t('prev')}
        </Button>
        <span>
          {t('pageOf', { page, pages })}
        </span>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
          {t('next')}
        </Button>
      </div>
    </div>
  );
}
