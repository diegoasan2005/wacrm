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

import { useCallback, useEffect, useMemo, useState } from 'react';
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
  loans: Array<{ id: string; loan_date: string; value: number; description: string; paid: number; saldo: number }>;
  payments: Array<{
    id: string;
    payment_date: string;
    value: number;
    description: string;
    loan_id: string | null;
    applied_period_id: string | null;
  }>;
  loans_total: number;
  payments_total: number;
  saldo: number;
}

export function LoansView() {
  const t = useTranslations('Payroll.loans');
  const { accountRole, userId, loading: authLoading } = useAuth();
  const canManage = !!accountRole && hasMinRole(accountRole, 'admin');

  const [rows, setRows] = useState<LoanSummaryRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<LoanDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [members, setMembers] = useState<Array<{ user_id: string; name: string }>>([]);

  // Formularios (admin)
  const [loanForm, setLoanForm] = useState({ assigned: '', date: '', value: '', description: '' });
  const [paymentForm, setPaymentForm] = useState({ date: '', value: '', description: '', loan_id: '' });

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
    const value = Number(loanForm.value) || 0;
    if (!loanForm.assigned || !loanForm.date || !value) return;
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
    setLoanForm({ assigned: '', date: '', value: '', description: '' });
    await loadRows();
    // Abrir el detalle de quien recibió el préstamo — alcanzable
    // incluso si era su primer préstamo (antes no aparecía en la lista).
    setSelected(loanForm.assigned);
    await openDetail(loanForm.assigned);
  }, [loanForm, loadRows, openDetail, selected, t]);

  const addPayment = useCallback(async () => {
    if (!selected) return;
    const value = Number(paymentForm.value) || 0;
    if (!paymentForm.date || !value) return;
    const res = await fetch(`/api/payroll/loans/${selected}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payment_date: paymentForm.date,
        value,
        description: paymentForm.description,
        loan_id: paymentForm.loan_id || null,
      }),
    });
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.error(payload.error || t('loadFailed'));
      return;
    }
    toast.success(t('paymentAdded'));
    setPaymentForm({ date: '', value: '', description: '', loan_id: '' });
    await openDetail(selected);
    await loadRows();
  }, [selected, paymentForm, loadRows, openDetail, t]);

  const deleteLoan = useCallback(
    async (loanId: string) => {
      if (!selected || !window.confirm(t('confirmDeleteLoan'))) return;
      const res = await fetch(`/api/payroll/loans/${selected}?loan_id=${loanId}`, { method: 'DELETE' });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('loadFailed'));
        return;
      }
      await openDetail(selected);
      await loadRows();
    },
    [selected, loadRows, openDetail, t]
  );

  const deletePayment = useCallback(
    async (paymentId: string) => {
      if (!selected) return;
      const res = await fetch(`/api/payroll/loans/${selected}/payments?payment_id=${paymentId}`, {
        method: 'DELETE',
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || t('paymentDeleteBlocked'));
        return;
      }
      await openDetail(selected);
      await loadRows();
    },
    [selected, loadRows, openDetail, t]
  );

  const loanName = useMemo(
    () => new Map((detail?.loans ?? []).map((l) => [l.id, l.description || 'Préstamo'])),
    [detail]
  );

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
            <Input type="number" className="w-32 bg-muted" placeholder={t('loanValue')} value={loanForm.value} onChange={(e) => setLoanForm((f) => ({ ...f, value: e.target.value }))} aria-label={t('loanValue')} />
            <Input className="w-56 bg-muted" placeholder={t('loanDesc')} value={loanForm.description} onChange={(e) => setLoanForm((f) => ({ ...f, description: e.target.value }))} aria-label={t('loanDesc')} />
            <Button onClick={() => void addLoan()} disabled={!loanForm.assigned || !loanForm.date || !(Number(loanForm.value) > 0)}>
              <Plus className="mr-1 size-4" /> {t('loanAdd')}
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
            <h2 className="mb-2 text-sm font-medium text-foreground">
              {t('detailTitle', { name: detail.name })}
            </h2>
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
                    {detail.loans.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 6 : 5} className="px-2 py-4 text-center text-xs text-muted-foreground">—</td>
                      </tr>
                    ) : (
                      detail.loans.map((l) => (
                        <tr key={l.id} className="border-b last:border-b-0">
                          <td className="px-2 py-1.5 text-[11px] text-foreground">{fechaFull(l.loan_date)}</td>
                          <td className="px-2 py-1.5 text-foreground">{l.description || '—'}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-foreground">{fmt(l.value)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600 dark:text-emerald-300">{fmt(l.paid)}</td>
                          <td className="px-2 py-1.5 text-right font-medium tabular-nums text-foreground">{fmt(l.saldo)}</td>
                          {canManage ? (
                            <td className="px-2 py-1.5 text-right">
                              <Button variant="ghost" size="sm" onClick={() => void deleteLoan(l.id)} aria-label={t('loanDelete')}>
                                <Trash2 className="size-4" />
                              </Button>
                            </td>
                          ) : null}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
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
                    {detail.payments.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 4 : 3} className="px-2 py-4 text-center text-xs text-muted-foreground">—</td>
                      </tr>
                    ) : (
                      detail.payments.map((p) => (
                        <tr key={p.id} className="border-b last:border-b-0">
                          <td className="px-2 py-1.5 text-[11px] text-foreground">{fechaFull(p.payment_date)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-emerald-600 dark:text-emerald-300">{fmt(p.value)}</td>
                          <td className="px-2 py-1.5 text-foreground">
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
                                <Button variant="ghost" size="sm" onClick={() => void deletePayment(p.id)} aria-label={t('paymentDelete')}>
                                  <Trash2 className="size-4" />
                                </Button>
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                {canManage ? (
                  <>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Input type="date" className="w-40 bg-muted" value={paymentForm.date} onChange={(e) => setPaymentForm((f) => ({ ...f, date: e.target.value }))} aria-label={t('paymentDate')} />
                      <Input type="number" className="w-32 bg-muted" placeholder={t('paymentValue')} value={paymentForm.value} onChange={(e) => setPaymentForm((f) => ({ ...f, value: e.target.value }))} aria-label={t('paymentValue')} />
                      <Input className="w-44 bg-muted" placeholder={t('paymentDesc')} value={paymentForm.description} onChange={(e) => setPaymentForm((f) => ({ ...f, description: e.target.value }))} aria-label={t('paymentDesc')} />
                      <div className="w-48">
                        <Select
                          items={[
                            { value: '', label: t('paymentGeneral') },
                            ...detail.loans.map((l) => ({ value: l.id, label: l.description || 'Préstamo' })),
                          ]}
                          value={paymentForm.loan_id}
                          onValueChange={(v) => setPaymentForm((f) => ({ ...f, loan_id: v ?? '' }))}
                        >
                          <SelectTrigger className="bg-muted">
                            <SelectValue placeholder={t('paymentConcept')} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="">{t('paymentGeneral')}</SelectItem>
                            {detail.loans.map((l) => (
                              <SelectItem key={l.id} value={l.id}>
                                {l.description || 'Préstamo'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <Button onClick={() => void addPayment()} disabled={!paymentForm.date || !(Number(paymentForm.value) > 0)}>
                        <Plus className="mr-1 size-4" /> {t('paymentAdd')}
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
