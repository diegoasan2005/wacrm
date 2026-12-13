'use client';

// ============================================================
// RatesView — Tarifarios: valor liquidable por servicio.
//
// Construido SOBRE los servicios existentes de la app (módulo
// Servicios). Valor $ 0 o vacío = sin configurar (la cita
// liquidará $ 0). Excepciones por especialista agregables/quitable
// por fila. Solo admin+/owner (la página también bloquea).
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MoneyInput } from '@/components/payroll/money-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const fmt = (n: number) => '$ ' + Math.round(n).toLocaleString('es-CO');

interface RateService {
  service_id: string;
  name: string;
  value: number;
  configured: boolean;
  overrides: Array<{ assigned_user_id: string; name: string; value: number }>;
}

export function RatesView() {
  const t = useTranslations('Payroll.rates');
  const [services, setServices] = useState<RateService[] | null>(null);
  const [members, setMembers] = useState<Array<{ user_id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState('');
  const [overForm, setOverForm] = useState<Record<string, { user_id: string; value: number }>>({});
  // Servicios editados sin guardar aún (se guardan al salir del campo).
  const dirtyRef = useRef(new Set<string>());

  const flashSaved = useCallback((msg: string) => {
    setSaved(msg);
    window.setTimeout(() => setSaved(''), 2600);
  }, []);

  const loadRates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/payroll/rates', { cache: 'no-store' });
      const payload = (await res.json().catch(() => ({}))) as {
        services?: RateService[];
        members?: Array<{ user_id: string; name: string }>;
        error?: string;
      };
      if (!res.ok) {
        toast.error(payload.error || t('title'));
        setServices([]);
        return;
      }
      setServices(payload.services ?? []);
      setMembers(payload.members ?? []);
    } catch {
      toast.error('Network');
      setServices([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadRates();
  }, [loadRates]);

  const saveValue = useCallback(
    async (serviceId: string, value: number) => {
      const res = await fetch('/api/payroll/rates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_id: serviceId, value }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || 'Error');
        return false;
      }
      return true;
    },
    []
  );

  const onValueChange = useCallback(
    async (index: number, raw: string) => {
      if (!services) return;
      const value = Math.max(0, Number(raw) || 0);
      const ok = await saveValue(services[index].service_id, value);
      if (!ok) return;
      setServices((cur) =>
        cur
          ? cur.map((s, i) =>
              i === index
                ? { ...s, value, configured: value > 0 }
                : s
            )
          : cur
      );
      flashSaved(`${services[index].name} ${fmt(value)}`);
    },
    [services, saveValue, flashSaved]
  );

  const addOverride = useCallback(
    async (index: number) => {
      if (!services) return;
      const form = overForm[services[index].service_id];
      if (!form || !form.user_id) return;
      const value = Math.max(0, Number(form.value) || 0);
      const res = await fetch('/api/payroll/rates/override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_id: services[index].service_id, assigned_user_id: form.user_id, value }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || 'Error');
        return;
      }
      const memberName = members.find((m) => m.user_id === form.user_id)?.name ?? '';
      setServices((cur) =>
        cur
          ? cur.map((s, i) =>
              i === index
                ? {
                    ...s,
                    overrides: [
                      ...s.overrides.filter((o) => o.assigned_user_id !== form.user_id),
                      { assigned_user_id: form.user_id, name: memberName, value },
                    ],
                  }
                : s
            )
          : cur
      );
      setOverForm((cur) => ({ ...cur, [services[index].service_id]: { user_id: '', value: 0 } }));
      flashSaved(`— ${services[index].name}`);
    },
    [services, overForm, members, flashSaved]
  );

  const removeOverride = useCallback(
    async (index: number, userId: string) => {
      if (!services) return;
      const res = await fetch('/api/payroll/rates/override', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_id: services[index].service_id, assigned_user_id: userId }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(payload.error || 'Error');
        return;
      }
      setServices((cur) =>
        cur
          ? cur.map((s, i) =>
              i === index ? { ...s, overrides: s.overrides.filter((o) => o.assigned_user_id !== userId) } : s
            )
          : cur
      );
    },
    [services]
  );

  const configured = (services ?? []).filter((s) => s.value > 0).length;
  const overridesCount = (services ?? []).reduce((s, r) => s + r.overrides.length, 0);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <p className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">{t('menuNote')}</p>

      {loading ? (
        <Loader2 className="text-muted-foreground mx-auto my-10 size-6 animate-spin" />
      ) : (services ?? []).length === 0 ? (
        <p className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statsServices')}</p>
              <p className="text-lg font-semibold text-foreground">{services?.length ?? 0}</p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statsConfigured')}</p>
              <p className="text-lg font-semibold text-foreground">{configured}</p>
              <p className="text-[11px] text-muted-foreground">{t('statsMissing', { count: (services?.length ?? 0) - configured })}</p>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs font-semibold text-muted-foreground">{t('statsOverrides')}</p>
              <p className="text-lg font-semibold text-foreground">{overridesCount}</p>
            </div>
          </div>

          <div className="relative">
            {saved ? (
              <span className="absolute right-3 top-3 z-10 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                {t('saved')} {saved}
              </span>
            ) : null}
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{t('colService')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('colValue')}</th>
                    <th className="px-3 py-2 font-medium">{t('colOverrides')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(services ?? []).map((s, i) => (
                    <tr key={s.service_id} className="border-b last:border-b-0">
                      <td className="px-3 py-2 text-foreground">{s.name}</td>
                      <td className="px-3 py-2 text-right">
                        <span className="inline-flex flex-col items-end">
                          <MoneyInput
                            className="h-7 w-28 bg-muted text-right"
                            value={s.value}
                            onValueChange={(v) => {
                              // Solo actualizar en pantalla; guardar al salir.
                              dirtyRef.current.add(s.service_id);
                              setServices((cur) =>
                                cur
                                  ? cur.map((x, xi) =>
                                      xi === i ? { ...x, value: v, configured: v > 0 } : x
                                    )
                                  : cur
                              );
                            }}
                            onBlur={() => {
                              if (dirtyRef.current.has(s.service_id)) {
                                dirtyRef.current.delete(s.service_id);
                                void onValueChange(i, String(s.value));
                              }
                            }}
                            aria-label={`${t('colValue')} — ${s.name}`}
                          />
                          {s.value <= 0 ? (
                            <span className="mt-0.5 inline-block rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                              {t('notConfigured')}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <span className="flex flex-wrap items-center gap-2">
                          {s.overrides.map((o) => (
                            <span
                              key={o.assigned_user_id}
                              className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[11px] font-semibold text-violet-600 dark:text-violet-300"
                            >
                              {o.name.split(' ')[0]} · {fmt(o.value)}
                              <button
                                type="button"
                                className="text-inherit hover:underline"
                                onClick={() => void removeOverride(i, o.assigned_user_id)}
                                aria-label={`${o.name} ✕`}
                              >
                                ✕
                              </button>
                            </span>
                          ))}
                          <span className="inline-flex items-center gap-1">
                            <span className="w-44">
                              <Select
                                items={members.map((m) => ({ value: m.user_id, label: m.name }))}
                                value={overForm[s.service_id]?.user_id ?? ''}
                                onValueChange={(v) =>
                                  setOverForm((cur) => ({ ...cur, [s.service_id]: { user_id: v ?? '', value: cur[s.service_id]?.value ?? 0 } }))
                                }
                              >
                                <SelectTrigger className="h-7 bg-muted text-xs">
                                  <SelectValue placeholder={t('overrideSpecialist')} />
                                </SelectTrigger>
                                <SelectContent>
                                  {members.map((m) => (
                                    <SelectItem key={m.user_id} value={m.user_id}>
                                      {m.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </span>
                            <MoneyInput
                              className="h-7 w-24 bg-muted text-right"
                              placeholder={t('overrideValue')}
                              value={overForm[s.service_id]?.value ?? 0}
                              onValueChange={(v) =>
                                setOverForm((cur) => ({ ...cur, [s.service_id]: { user_id: cur[s.service_id]?.user_id ?? '', value: v } }))
                              }
                              aria-label={t('overrideValue')}
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!(overForm[s.service_id]?.value > 0) || !overForm[s.service_id]?.user_id}
                              onClick={() => void addOverride(i)}
                            >
                              {t('overrideAdd')}
                            </Button>
                          </span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
