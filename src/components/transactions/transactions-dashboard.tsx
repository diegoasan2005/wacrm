"use client";

// ============================================================
// Dashboard de transacciones (spec §58–§67): header + filtros +
// cards + gráficos + tabla server-side + modal de detalle +
// exportación CSV. Aggregations cover the WHOLE filtered set; the
// table is server-paginated. Realtime keeps the view fresh while
// preserving the active filters.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  BadgeCheck,
  CircleDollarSign,
  Clock3,
  Download,
  Eye,
  Link2,
  Loader2,
  RefreshCcw,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { contactSearchParts } from "@/lib/contacts/search";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BarChart } from "@/components/tremor/bar-chart";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/hooks/use-can";
import { EmptyState, Loading, StatusBadge } from "./ui-bits";
import type {
  TransactionBank,
  TransactionBankAccount,
  TransactionMovement,
} from "@/types/transactions";

// ------------------------------------------------------------
// Types + filter state
// ------------------------------------------------------------

interface DashboardData {
  header: {
    last_success_sync_at: string | null;
    banks_active: number;
    bank_accounts_active: number;
    mailboxes_connected: number;
    integration_status: string;
    integration_active: boolean;
  };
  cards: {
    count: number;
    review_count: number;
    rejected_count: number;
    rejected: Record<string, number>;
    detected: Record<string, number>;
    verified: Record<string, number>;
    pending_verification: Record<string, number>;
    conciliated: Record<string, number>;
    pending_reconciliation: Record<string, number>;
    by_type: Record<string, Record<string, number>>;
  };
  charts: {
    by_day: Array<{ date: string; amount: number }>;
    by_bank: Array<{ id: string; name: string; amounts: Record<string, number> }>;
    by_account: Array<{ id: string; name: string; amounts: Record<string, number> }>;
    by_verification: Record<string, number>;
    by_reconciliation: Record<string, number>;
    missing_effective_date: number;
  };
}

const emptyFilters = {
  from: "",
  to: "",
  date_type: "transaction",
  bank_id: "",
  bank_account_id: "",
  connection_id: "",
  movement_type: "",
  processing_status: "",
  verification_status: "",
  reconciliation_status: "",
  payer: "",
  payer_document: "",
  contact_id: "",
  reference: "",
  min_amount: "",
  max_amount: "",
  currency: "",
  q: "",
};

// Colombia (America/Bogota, UTC-5 fijo, sin horario de verano): las
// fechas de los rangos son fechas de CALENDARIO de Colombia, no UTC
// (el bug: después de las 19:00 Colombia la fecha UTC ya era el día
// siguiente y "Hoy" dejaba fuera los pagos de la tarde/noche).
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
const bogotaDate = (d: Date) => new Date(d.getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
const bogotaMidnightMs = (dateStr: string) => Date.parse(`${dateStr}T00:00:00Z`) + BOGOTA_OFFSET_MS;

function monthRange(): { from: string; to: string } {
  const today = bogotaDate(new Date());
  const [y, m] = today.split("-").map(Number);
  const from = `${y}-${String(m).padStart(2, "0")}-01`;
  return { from, to: today };
}

function todayRange(): { from: string; to: string } {
  const today = bogotaDate(new Date());
  return { from: today, to: today };
}

function formatMoney(value: number, currency: string): string {
  return new Intl.NumberFormat("es-CO", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
}

function firstAmount(record: Record<string, number>): string {
  const entries = Object.entries(record);
  if (entries.length === 0) return formatMoney(0, "COP");
  return entries.map(([cur, v]) => formatMoney(v, cur)).join(" + ");
}

// variant "today": locked to the Colombia-current-day range with NO
// filter controls (the /transacciones option). variant "full" keeps
// every filter (the /transacciones-detalle option).
export function TransactionsDashboard({ variant = "full" }: { variant?: "today" | "full" }) {
  const t = useTranslations("TxDashboard");
  const tCommon = useTranslations("Tx.common");
  const tMov = useTranslations("Tx.movementTypes");
  const tProcessing = useTranslations("Tx.processingStatus");
  const canView = useCan("view-transactions");
  const canOperate = useCan("operate-transactions");

  // Default on entry: EXACTLY today (owner request) — other dates via
  // the quick ranges / manual filters.
  const [filters, setFilters] = useState(() => ({ ...emptyFilters, ...todayRange() }));
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [movements, setMovements] = useState<TransactionMovement[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [banks, setBanks] = useState<TransactionBank[]>([]);
  const [accounts, setAccounts] = useState<TransactionBankAccount[]>([]);
  const [loading, setLoading] = useState(true);
  // The detail dialog stays open on in-place actions (assign/verify/
  // reject); it closes only via onChanged (conciliation). The dialog
  // derives its movement from the reloaded list, so in-place actions
  // update its content live.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const realtimeRef = useRef<RealtimeChannel | null>(null);
  const pendingRefreshRef = useRef(false);
  const detailIdRef = useRef<string | null>(null);
  useEffect(() => {
    detailIdRef.current = detailId;
  }, [detailId]);
  const detail = movements.find((m) => m.id === detailId) ?? null;

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v !== "" && v !== null && v !== undefined) params.set(k, String(v));
    }
    return params.toString();
  }, [filters]);

  // ------------------------------------------------------------
  // Data loading (dashboard aggregates + table page)
  // ------------------------------------------------------------
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dashRes, movRes] = await Promise.all([
        fetch(`/api/transactions/dashboard?${queryString}`, { cache: "no-store" }),
        fetch(`/api/transactions/movements?${queryString}&page=${page}&page_size=50`, { cache: "no-store" }),
      ]);
      const dash = await dashRes.json().catch(() => ({}));
      const movs = await movRes.json().catch(() => ({}));
      if (dashRes.ok) setDashboard(dash as DashboardData);
      if (movRes.ok) {
        setMovements((movs.movements as TransactionMovement[]) ?? []);
        setTotal((movs.total as number) ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [queryString, page]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    void (async () => {
      const [b, a] = await Promise.all([
        fetch("/api/transactions/banks", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/transactions/bank-accounts", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      setBanks((b.banks as TransactionBank[]) ?? []);
      setAccounts((a.bankAccounts as TransactionBankAccount[]) ?? []);
    })();
  }, []);

  // Realtime — new movements refresh cards/charts/table silently.
  // SAFE while working: if the user is typing or has the detail
  // dialog open, the reload is QUEUED and applied when they finish
  // (see the deferred-flush effect below) — never mid-edit.
  const scheduleRefresh = useCallback(() => {
    const el = document.activeElement;
    const typing =
      el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
    if (typing || detailIdRef.current !== null) {
      pendingRefreshRef.current = true;
      return;
    }
    void load();
  }, [load]);

  useEffect(() => {
    if (!canView) return;
    const supabase = createClient();
    // Event-driven refresh (no polling): coalesce realtime bursts —
    // a sync run fires INSERT + UPDATE on sync_runs plus an UPDATE on
    // the connection — into a single reload ~1.5s later.
    const channel = supabase
      .channel("tx-dashboard")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "transaction_movements" }, scheduleRefresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "transaction_movements" }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "transaction_sync_runs" }, scheduleRefresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "transaction_email_connections" }, scheduleRefresh)
      .subscribe();
    realtimeRef.current = channel;
    return () => {
      void supabase.removeChannel(channel);
      realtimeRef.current = null;
    };
  }, [canView, load, scheduleRefresh]);

  // Apply a QUEUED refresh once interaction ends: the detail dialog
  // closed, or focus left the input/textarea the user was typing in.
  useEffect(() => {
    if (detailId !== null || !pendingRefreshRef.current) return;
    pendingRefreshRef.current = false;
    void load();
  }, [detailId, load]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (!pendingRefreshRef.current) return;
      const el = document.activeElement;
      const typing =
        el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
      if (typing || detailIdRef.current !== null) return;
      pendingRefreshRef.current = false;
      void load();
    };
    const onFocusOut = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(check, 400);
    };
    window.addEventListener("focusout", onFocusOut);
    return () => {
      window.removeEventListener("focusout", onFocusOut);
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  // ------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------
  const syncNow = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/transactions/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("syncDone"));
      setRefreshKey((k) => k + 1);
    } finally {
      setSyncing(false);
    }
  };

  const quickRange = (days: number | "month" | "prevMonth" | "year") => {
    // All in Bogota calendar (bogotaDate/bogotaMidnightMs helpers).
    const today = bogotaDate(new Date());
    const midnightMs = bogotaMidnightMs;
    if (days === "month") return setFilters({ ...filters, ...monthRange() });
    if (days === "year") {
      return setFilters({ ...filters, from: `${today.slice(0, 4)}-01-01`, to: today });
    }
    if (days === "prevMonth") {
      const prevLast = bogotaDate(new Date(midnightMs(`${today.slice(0, 7)}-01`) - 86_400_000));
      const prevFirst = `${prevLast.slice(0, 7)}-01`;
      return setFilters({ ...filters, from: prevFirst, to: prevLast });
    }
    const from = new Date(midnightMs(today) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    setFilters({ ...filters, from, to: today });
  };

  const exportCsv = () => {
    // File download — router.push would try to render the CSV.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/api/transactions/export?${queryString}`;
  };

  const setFilter = (key: keyof typeof emptyFilters, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  if (!canView) {
    return <EmptyState text={t("noAccess")} />;
  }

  const totalPages = Math.max(1, Math.ceil(total / 50));

  return (
    <div>
      {/* Compact header: title + short description + actions in ONE row
          (the two-line block wasted vertical space). */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{variant === "today" ? t("title") : t("detailTitle")}</h1>
          <p className="text-sm text-muted-foreground">{variant === "today" ? t("description") : t("detailDescription")}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="outline" onClick={() => setRefreshKey((k) => k + 1)} disabled={loading}>
            <RefreshCcw className={loading ? "mr-1 h-4 w-4 animate-spin" : "mr-1 h-4 w-4"} />
            {t("refreshInfo")}
          </Button>
          {canOperate ? (
            <>
              <Button variant="outline" onClick={syncNow} disabled={syncing}>
                {syncing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ArrowDownUp className="mr-1 h-4 w-4" />}
                {t("syncNow")}
              </Button>
              {/* CSV solo en la vista completa (/transacciones-detalle):
                  la vista de hoy no exporta (owner request). */}
              {variant === "full" ? (
                <Button variant="outline" onClick={exportCsv}>
                  <Download className="mr-1 h-4 w-4" />
                  {t("export")}
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {/* Header status strip (spec §59) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
        <StatusBadge tone={dashboard?.header.integration_active ? "green" : "amber"}>
          {t(`integration.${dashboard?.header.integration_status ?? "NOT_CONFIGURED"}`)}
        </StatusBadge>
        <span>
          {t("lastSync")}: {dashboard?.header.last_success_sync_at ? new Date(dashboard.header.last_success_sync_at).toLocaleString() : t("never")}
        </span>
        <span>{t("banksActive", { count: dashboard?.header.banks_active ?? 0 })}</span>
        <span>{t("accountsActive", { count: dashboard?.header.bank_accounts_active ?? 0 })}</span>
        <span>{t("mailboxesActive", { count: dashboard?.header.mailboxes_connected ?? 0 })}</span>
      </div>

      {/* TABS: Resumen (cards + tabla, actualización en vivo) / Análisis (filtros + gráficos) */}
      <Tabs defaultValue="resumen" className="mt-2">
        <TabsList>
          <TabsTrigger value="resumen">{t("tabs.resumen")}</TabsTrigger>
          <TabsTrigger value="analisis">{t("tabs.analisis")}</TabsTrigger>
        </TabsList>
        <TabsContent value="resumen" className="space-y-4">
      {/* Filters (spec §60) */}
      <div className="mt-4 space-y-2 rounded-lg border border-border bg-card p-3">
        {variant === "full" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => quickRange(1)} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.today")}</button>
          <button type="button" onClick={() => quickRange(2)} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.yesterday")}</button>
          <button type="button" onClick={() => quickRange(7)} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.d7")}</button>
          <button type="button" onClick={() => quickRange(15)} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.d15")}</button>
          <button type="button" onClick={() => quickRange(30)} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.d30")}</button>
          <button type="button" onClick={() => quickRange("month")} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.month")}</button>
          <button type="button" onClick={() => quickRange("prevMonth")} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.prevMonth")}</button>
          <button type="button" onClick={() => quickRange("year")} className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{t("ranges.year")}</button>
          <button
            type="button"
            onClick={() => { setFilters({ ...emptyFilters, ...todayRange() }); setPage(1); }}
            className="rounded-md border border-border px-2 py-1 text-xs text-red-400 hover:bg-red-500/10"
          >
            <X className="mr-0.5 inline h-3 w-3" />
            {t("clear")}
          </button>
        </div>
        ) : null}

        <p className="text-xs text-muted-foreground">
          {t("showing", { page, total })}
          {dashboard && dashboard.charts.missing_effective_date > 0
            ? ` · ${t("missingDates", { count: dashboard.charts.missing_effective_date })}`
            : ""}
        </p>
      </div>


      {/* Cards (spec §61) */}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-5">
        <Card label={t("cards.detected")} value={firstAmount(dashboard?.cards.detected ?? {})} icon={<CircleDollarSign className="h-4 w-4" />} />
        <Card label={t("cards.verified")} value={firstAmount(dashboard?.cards.verified ?? {})} icon={<BadgeCheck className="h-4 w-4" />} />
        <Card label={t("cards.pendingVerification")} value={firstAmount(dashboard?.cards.pending_verification ?? {})} icon={<Clock3 className="h-4 w-4" />} />
        <Card label={t("cards.conciliated")} value={firstAmount(dashboard?.cards.conciliated ?? {})} icon={<ShieldCheck className="h-4 w-4" />} />
        <Card label={t("cards.pendingReconciliation")} value={firstAmount(dashboard?.cards.pending_reconciliation ?? {})} icon={<Link2 className="h-4 w-4" />} />
        <Card label={t("cards.count")} value={String(dashboard?.cards.count ?? 0)} icon={<CircleDollarSign className="h-4 w-4" />} />
        <Card label={t("cards.review")} value={String(dashboard?.cards.review_count ?? 0)} icon={<Clock3 className="h-4 w-4" />} tone={dashboard?.cards.review_count ? "amber" : undefined} />
        <Card label={t("cards.rejected")} value={String(dashboard?.cards.rejected_count ?? 0)} icon={<XCircle className="h-4 w-4" />} tone={dashboard?.cards.rejected_count ? "amber" : undefined} />
        <Card label={t("cards.rejectedAmount")} value={firstAmount(dashboard?.cards.rejected ?? {})} icon={<CircleDollarSign className="h-4 w-4" />} />
        {Object.entries(dashboard?.cards.by_type ?? {}).filter(([, m]) => Object.keys(m).length > 0).slice(0, 3).map(([type, m]) => (
          <Card key={type} label={tMov(type)} value={firstAmount(m)} icon={<CircleDollarSign className="h-4 w-4" />} />
        ))}
      </div>


      {/* Table (spec §63) */}
      <div className="mt-4">
        {loading ? (
          <Loading />
        ) : movements.length === 0 ? (
          <EmptyState text={t("table.empty")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{t("table.date")}</th>
                  <th className="px-3 py-2 font-medium">{t("table.bankAccount")}</th>
                  <th className="px-3 py-2 font-medium">{t("table.type")}</th>
                  <th className="px-3 py-2 font-medium">{t("table.payer")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("table.amount")}</th>
                  <th className="px-3 py-2 font-medium">{t("table.status")}</th>
                  <th className="px-3 py-2 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id} className="border-b last:border-0 hover:bg-muted/40">
                    <td className="whitespace-nowrap px-3 py-2">
                      {m.txn_date ?? "—"}
                      {m.txn_time ? <span className="text-xs text-muted-foreground"> {m.txn_time.slice(0, 5)}</span> : null}
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-medium text-foreground">{m.bank_account_name ?? "—"}</p>
                      <p className="text-xs text-muted-foreground">{m.bank_name ?? ""}</p>
                    </td>
                    <td className="px-3 py-2 text-xs">{tMov(m.movement_type)}</td>
                    <td className="max-w-40 px-3 py-2">
                      <p className="truncate text-foreground">{m.payer_name ?? "—"}</p>
                      {m.contact ? (
                        <span className="mt-1 inline-flex max-w-full items-center truncate rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[10px] font-medium text-primary">
                          {[m.contact.name, m.contact.last_name].filter(Boolean).join(" ")} · {m.contact.identification ?? "—"} · {m.contact.phone}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                      {formatMoney(m.amount, m.currency)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge tone={
                          m.verification_status === "VERIFIED" ? "green"
                            : m.verification_status === "REJECTED" || m.verification_status === "REVERSED" ? "red"
                              : "amber"
                        }>
                          {t(`verification.${m.verification_status}`)}
                        </StatusBadge>
                        {m.reconciliation_status !== "UNRECONCILED" ? (
                          <StatusBadge tone={m.reconciliation_status === "RECONCILED" ? "blue" : "violet"}>
                            {t(`reconciliation.${m.reconciliation_status}`)}
                          </StatusBadge>
                        ) : null}
                        {m.processing_status === "REVIEW_REQUIRED" ? (
                          <StatusBadge tone="amber">{t("needsReview")}</StatusBadge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <Button variant="ghost" size="icon-sm" onClick={() => setDetailId(m.id)} title={t("table.detail")}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 ? (
          <div className="mt-2 flex items-center justify-between text-sm text-muted-foreground">
            <span>{t("showing", { page, total })}</span>
            <div className="flex gap-1.5">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t("table.prev")}
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                {t("table.next")}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
        </TabsContent>
        <TabsContent value="analisis" className="space-y-4">
      {variant === "full" ? (
      <div className="space-y-2 rounded-lg border border-border bg-card p-3">
        <p className="text-xs font-medium text-foreground">{t("filtersTitle")}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <Input type="date" className="bg-muted" value={filters.from} onChange={(e) => setFilter("from", e.target.value)} title={t("from")} />
          <Input type="date" className="bg-muted" value={filters.to} onChange={(e) => setFilter("to", e.target.value)} title={t("to")} />
          <Select
            items={[
              { value: "transaction", label: t("dateType.transaction") },
              { value: "received", label: t("dateType.received") },
              { value: "processed", label: t("dateType.processed") },
            ]}
            value={filters.date_type}
            onValueChange={(v) => setFilter("date_type", v ?? "transaction")}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue>{t(`dateType.${filters.date_type}`)}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="transaction">{t("dateType.transaction")}</SelectItem>
              <SelectItem value="received">{t("dateType.received")}</SelectItem>
              <SelectItem value="processed">{t("dateType.processed")}</SelectItem>
            </SelectContent>
          </Select>
          <Select
            items={[{ value: "all", label: t("all") }, ...banks.map((b) => ({ value: b.id, label: b.name }))]}
            value={filters.bank_id || "all"}
            onValueChange={(v) => { setFilter("bank_id", v === "all" ? "" : v ?? ""); setFilter("bank_account_id", ""); }}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue placeholder={tCommon("bank")}>{filters.bank_id ? banks.find((b) => b.id === filters.bank_id)?.name : null}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tCommon("bank")} — {t("all")}</SelectItem>
              {banks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select
            items={[{ value: "all", label: t("all") }, ...accounts.filter((a) => !filters.bank_id || a.bank_id === filters.bank_id).map((a) => ({ value: a.id, label: a.name }))]}
            value={filters.bank_account_id || "all"}
            onValueChange={(v) => setFilter("bank_account_id", v === "all" ? "" : v ?? "")}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue placeholder={t("account")}>{filters.bank_account_id ? accounts.find((a) => a.id === filters.bank_account_id)?.name : null}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("account")} — {t("all")}</SelectItem>
              {accounts
                .filter((a) => !filters.bank_id || a.bank_id === filters.bank_id)
                .map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select
            items={[
              { value: "all", label: t("all") },
              ...["TRANSFERENCIA_RECIBIDA", "CONSIGNACION_RECIBIDA", "TRANSFERENCIA_INTERBANCARIA_RECIBIDA", "ABONO_RECIBIDO", "OTRO_INGRESO", "REVERSO", "NO_IDENTIFICADO"].map((v) => ({ value: v, label: tMov(v) })),
            ]}
            value={filters.movement_type || "all"}
            onValueChange={(v) => setFilter("movement_type", v === "all" ? "" : v ?? "")}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue placeholder={t("movementType")}>{filters.movement_type ? tMov(filters.movement_type) : null}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("movementType")} — {t("all")}</SelectItem>
              {["TRANSFERENCIA_RECIBIDA", "CONSIGNACION_RECIBIDA", "TRANSFERENCIA_INTERBANCARIA_RECIBIDA", "ABONO_RECIBIDO", "OTRO_INGRESO", "REVERSO", "NO_IDENTIFICADO"].map((v) => (
                <SelectItem key={v} value={v}>{tMov(v)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={[
              { value: "all", label: t("all") },
              ...["DETECTED", "PENDING_VERIFICATION", "VERIFIED", "REJECTED", "REVERSED"].map((v) => ({ value: v, label: t(`verification.${v}`) })),
            ]}
            value={filters.verification_status || "all"}
            onValueChange={(v) => setFilter("verification_status", v === "all" ? "" : v ?? "")}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue placeholder={t("verificationLabel")}>{filters.verification_status ? t(`verification.${filters.verification_status}`) : null}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("verificationLabel")} — {t("all")}</SelectItem>
              {["DETECTED", "PENDING_VERIFICATION", "VERIFIED", "REJECTED", "REVERSED"].map((v) => (
                <SelectItem key={v} value={v}>{t(`verification.${v}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={[
              { value: "all", label: t("all") },
              ...["UNRECONCILED", "SUGGESTED", "PARTIALLY_RECONCILED", "RECONCILED", "CANCELLED"].map((v) => ({ value: v, label: t(`reconciliation.${v}`) })),
            ]}
            value={filters.reconciliation_status || "all"}
            onValueChange={(v) => setFilter("reconciliation_status", v === "all" ? "" : v ?? "")}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue placeholder={t("reconciliationLabel")}>{filters.reconciliation_status ? t(`reconciliation.${filters.reconciliation_status}`) : null}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("reconciliationLabel")} — {t("all")}</SelectItem>
              {["UNRECONCILED", "SUGGESTED", "PARTIALLY_RECONCILED", "RECONCILED", "CANCELLED"].map((v) => (
                <SelectItem key={v} value={v}>{t(`reconciliation.${v}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={[
              { value: "all", label: t("all") },
              ...["PROCESSED", "REVIEW_REQUIRED", "PENDING", "DUPLICATE", "IGNORED", "EXCLUDED", "ERROR"].map((v) => ({ value: v, label: tProcessing(v) })),
            ]}
            value={filters.processing_status || "all"}
            onValueChange={(v) => setFilter("processing_status", v === "all" ? "" : v ?? "")}
          >
            <SelectTrigger className="w-full bg-muted" size="sm"><SelectValue placeholder={t("processing")}>{filters.processing_status ? tProcessing(filters.processing_status) : null}</SelectValue></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("processing")} — {t("all")}</SelectItem>
              {["PROCESSED", "REVIEW_REQUIRED", "PENDING", "DUPLICATE", "IGNORED", "EXCLUDED", "ERROR"].map((v) => (
                <SelectItem key={v} value={v}>{tProcessing(v)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input className="bg-muted" placeholder={t("payer")} value={filters.payer} onChange={(e) => setFilter("payer", e.target.value)} />
          <Input className="bg-muted" placeholder={t("reference")} value={filters.reference} onChange={(e) => setFilter("reference", e.target.value)} />
          <Input className="bg-muted" type="number" placeholder={t("minAmount")} value={filters.min_amount} onChange={(e) => setFilter("min_amount", e.target.value)} />
          <Input className="bg-muted" type="number" placeholder={t("maxAmount")} value={filters.max_amount} onChange={(e) => setFilter("max_amount", e.target.value)} />
          <Input className="bg-muted sm:col-span-2 lg:col-span-4" placeholder={t("search")} value={filters.q} onChange={(e) => setFilter("q", e.target.value)} />
        </div>
      </div>
      ) : null}

      {/* Charts (spec §62) */}
      {(dashboard?.charts.by_day.length ?? 0) > 0 || (dashboard?.charts.by_bank.length ?? 0) > 0 ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {dashboard && dashboard.charts.by_day.length > 0 ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="mb-2 text-sm font-medium">{t("charts.byDay")}</p>
              <BarChart
                data={dashboard.charts.by_day.map((d) => ({ date: d.date.slice(5), Ingresos: d.amount }))}
                index="date"
                categories={["Ingresos"]}
                valueFormatter={(v) => formatMoney(v, Object.keys(dashboard.cards.detected)[0] ?? "COP")}
                showLegend={false}
                yAxisWidth={96}
                barCategoryGap="35%"
              />
            </div>
          ) : null}
          {dashboard && dashboard.charts.by_bank.length > 0 ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="mb-2 text-sm font-medium">{t("charts.byBank")}</p>
              <BarChart
                data={dashboard.charts.by_bank.map((b) => ({ bank: b.name, Total: Object.values(b.amounts)[0] ?? 0 }))}
                index="bank"
                categories={["Total"]}
                valueFormatter={(v) => formatMoney(v, Object.keys(dashboard.cards.detected)[0] ?? "COP")}
                showLegend={false}
                layout="vertical"
                yAxisWidth={130}
                barCategoryGap="30%"
              />
            </div>
          ) : null}
        </div>
      ) : null}

        </TabsContent>
      </Tabs>


      {detail ? (
        <MovementDetailDialog
          movement={detail}
          onClose={() => setDetailId(null)}
          onChanged={() => {
            // Only the conciliation closes the dialog; other actions
            // update in place via onRefresh (realtime + reload).
            setDetailId(null);
            setRefreshKey((k) => k + 1);
          }}
          onRefresh={() => setRefreshKey((k) => k + 1)}
        />
      ) : null}
    </div>
  );
}

function Card({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone?: "amber";
}) {
  return (
    <div className={`rounded-lg border border-border bg-card p-3 ${tone === "amber" ? "border-amber-500/40" : ""}`}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  );
}

// ------------------------------------------------------------
// Detail dialog (spec §65) + verification/reconciliation actions
// ------------------------------------------------------------

function MovementDetailDialog({
  movement,
  onClose,
  onChanged,
  onRefresh,
}: {
  movement: TransactionMovement;
  onClose: () => void;
  /** Close + refresh — used by the conciliation (owner request: the
   *  dialog only closes via conciliation or the close button). */
  onChanged: () => void;
  /** Refresh in place — the dialog stays open with fresh data. */
  onRefresh: () => void;
}) {
  const t = useTranslations("TxDashboard.detail");
  // The status maps live at the TxDashboard level — the detail
  // namespace only carries dialog strings.
  const tStatus = useTranslations("TxDashboard");
  const tMov = useTranslations("Tx.movementTypes");
  const tCommon = useTranslations("Tx.common");
  const canOperate = useCan("operate-transactions");
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState("");
  const [evidence, setEvidence] = useState("");
  const [reconcileAmount, setReconcileAmount] = useState("");
  const [contactSearch, setContactSearch] = useState("");
  const [contacts, setContacts] = useState<Array<{ id: string; name: string; last_name: string | null; identification: string | null; phone: string }>>([]);
  const [reconciliations, setReconciliations] = useState<Array<{ id: string; amount: number; status: string; created_at: string; notes: string | null }>>([]);

  useEffect(() => {
    void (async () => {
      const rec = await fetch(`/api/transactions/reconciliations?movement_id=${movement.id}`, { cache: "no-store" })
        .then((r) => r.json())
        .catch(() => ({}));
      setReconciliations((rec.reconciliations as Array<{ id: string; amount: number; status: string; created_at: string; notes: string | null }>) ?? []);
    })();
  }, [movement.id]);

  const searchContacts = async (q: string) => {
    setContactSearch(q);
    if (q.trim().length < 2) {
      setContacts([]);
      return;
    }
    // Direct RLS-scoped query — the same pattern the contacts page uses.
    const supabase = createClient();
    const safe = q.replace(/[%_]/g, "");
    const { data } = await supabase
      .from("contacts")
      .select("id, name, last_name, identification, phone")
      .or(
        [
          ...contactSearchParts(safe),
          `identification.ilike.%${safe}%`,
          `phone.ilike.%${safe}%`,
        ].join(",")
      )
      .limit(25);
    setContacts((data as Array<{ id: string; name: string; last_name: string | null; identification: string | null; phone: string }>) ?? []);
  };

  const cancelReconciliation = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/transactions/reconciliations?id=${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(tCommon("done"));
      // Stay open with fresh data — only conciliation closes.
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const act = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(tCommon("done"));
      // Stay open with fresh data (assign/verify/reject/reprocess) —
      // only the conciliation closes the dialog (owner request).
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const available = movement.amount - movement.reconciled_amount;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>

        {canOperate ? (
          <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-3">
            {/* Asociar cliente — FIRST so staff can compare the payer
                against the candidate before verifying (owner request). */}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-foreground">{t("associateTitle")}</p>
              {movement.payer_name ? (
                <p className="mb-1.5 text-xs text-muted-foreground">
                  {t("paidBy")}: <span className="font-medium text-foreground">{movement.payer_name}</span>
                </p>
              ) : null}
              <Input
                className="bg-background"
                placeholder={t("searchContact")}
                value={contactSearch}
                onChange={(e) => searchContacts(e.target.value)}
              />
              {contacts.length > 0 ? (
                <ul className="mt-1.5 max-h-40 space-y-1.5 overflow-y-auto">
                  {contacts.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-left transition-colors hover:bg-muted disabled:opacity-50"
                        onClick={async () => {
                          await act(`/api/transactions/movements/${movement.id}/contact`, { contact_id: c.id });
                          // Clear the search so the filter closes after
                          // assigning — the dialog stays open.
                          setContactSearch("");
                          setContacts([]);
                        }}
                        disabled={busy}
                      >
                        <span className="text-sm font-medium text-foreground">
                          {c.name} {c.last_name ?? ""}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {t("payerDoc")}: {c.identification ?? "—"} · {t("phone")}: {c.phone}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {movement.contact ? (
                <div className="mt-2.5 flex items-center gap-2">
                  {/* Badge del contacto asignado: nombre + identificación
                      + celular, con ✕ para quitarlo. */}
                  <span className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-foreground">
                    {[movement.contact.name, movement.contact.last_name].filter(Boolean).join(" ")}
                    <span className="text-muted-foreground">· {movement.contact.identification ?? "—"}</span>
                    <span className="text-muted-foreground">· {movement.contact.phone}</span>
                    <button
                      type="button"
                      onClick={() => act(`/api/transactions/movements/${movement.id}/contact`, { contact_id: null })}
                      disabled={busy}
                      className="ml-1 rounded-full p-0.5 hover:bg-muted"
                      title={t("unlinkContact")}
                      aria-label={t("unlinkContact")}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </div>
              ) : null}
            </div>

            {/* Verificación y conciliación */}
            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-xs font-semibold text-foreground">{t("verificationSection")}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Input className="bg-background" placeholder={t("notesPlaceholder")} value={notes} onChange={(e) => setNotes(e.target.value)} />
                <Input className="bg-background" placeholder={t("evidencePlaceholder")} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-2">
                {movement.verification_status !== "VERIFIED" ? (
                  <Button
                    size="sm"
                    onClick={() => act(`/api/transactions/movements/${movement.id}/verify`, { status: "VERIFIED", notes, evidence })}
                    disabled={busy || !movement.contact}
                    title={!movement.contact ? t("verifyNeedsClient") : undefined}
                  >
                    <BadgeCheck className="mr-1 h-4 w-4" /> {t("verify")}
                  </Button>
                ) : null}
                {movement.verification_status !== "REJECTED" ? (
                  <Button size="sm" variant="outline" onClick={() => act(`/api/transactions/movements/${movement.id}/verify`, { status: "REJECTED", notes })} disabled={busy}>
                    <X className="mr-1 h-4 w-4" /> {t("reject")}
                  </Button>
                ) : null}
                {movement.processing_status === "REVIEW_REQUIRED" ? (
                  <Button size="sm" variant="outline" onClick={() => act(`/api/transactions/movements/${movement.id}/reprocess`, {})} disabled={busy}>
                    <RefreshCcw className="mr-1 h-4 w-4" /> {t("reprocess")}
                  </Button>
                ) : null}
              </div>
              {/* Verificar exige cliente asignado; rechazar no lo
                  requiere — la idea de rechazar es esa transacción. */}
              {!movement.contact && movement.verification_status !== "VERIFIED" ? (
                <p className="text-xs text-amber-600 dark:text-amber-400">{t("verifyNeedsClient")}</p>
              ) : null}
              {movement.verification_status === "VERIFIED" && available > 0 ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    step="0.01"
                    className="w-36 bg-background"
                    placeholder={t("reconcileAmount")}
                    value={reconcileAmount}
                    onChange={(e) => setReconcileAmount(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !Number(reconcileAmount)}
                    onClick={async () => {
                      // The conciliation is the closing action (owner
                      // request): refresh + close the dialog.
                      await act(`/api/transactions/movements/${movement.id}/reconcile`, {
                        amount: Number(reconcileAmount),
                        contact_id: movement.contact?.id ?? null,
                      });
                      onChanged();
                    }}
                  >
                    <ShieldCheck className="mr-1 h-4 w-4" /> {t("reconcile")}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-lg border border-border bg-card p-3">
            <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("transaction")}</h4>
            <dl className="space-y-1 text-sm">
              <Row label={t("type")} value={tMov(movement.movement_type)} />
              <Row label={t("amount")} value={`${formatMoney(movement.amount, movement.currency)} ${movement.currency}`} mono />
              <Row label={t("date")} value={movement.txn_date ?? t("notAvailable")} />
              <Row label={t("time")} value={movement.txn_time ?? t("notAvailable")} />
              <Row label={t("reference")} value={movement.reference ?? "—"} mono />
              <Row label={t("auth")} value={movement.auth_number ?? "—"} mono />
              <Row label={t("description")} value={movement.description ?? "—"} />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-card p-3">
            <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("payer")}</h4>
            <dl className="space-y-1 text-sm">
              {/* Nombre SIEMPRE = quien pagó (dato del correo); el nombre
                  del contacto va en la fila Contacto. */}
              <Row label={t("payerName")} value={movement.payer_name ?? "—"} />
              <Row label={t("payerDoc")} value={movement.contact?.identification ?? movement.payer_document ?? "—"} mono />
              <Row label={t("contact")} value={movement.contact ? `${movement.contact.name} ${movement.contact.last_name ?? ""} · ${movement.contact.phone}` : "—"} mono />
            </dl>
            <h4 className="mt-3 mb-1.5 text-xs font-semibold text-muted-foreground">{t("bank")}</h4>
            <dl className="space-y-1 text-sm">
              <Row label={t("bankName")} value={movement.bank_name ?? "—"} />
              <Row label={t("account")} value={movement.bank_account_name ?? "—"} />
              <Row label={t("originBank")} value={movement.origin_bank ?? "—"} />
              <Row label={t("originAccount")} value={movement.origin_account_masked ?? "—"} mono />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-card p-3">
            <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("email")}</h4>
            <dl className="space-y-1 text-sm">
              <Row label={t("mailbox")} value={maskEmail((movement.connection as { email?: string } | null)?.email ?? "") || "—"} />
              <Row label={t("received")} value={movement.received_at ? new Date(movement.received_at).toLocaleString() : "—"} />
              <Row label={t("processed")} value={new Date(movement.processed_at).toLocaleString()} />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-card p-3">
            <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("verificationSection")}</h4>
            <div className="space-y-1 text-sm">
              <StatusBadge tone={
                movement.verification_status === "VERIFIED" ? "green"
                  : movement.verification_status === "REJECTED" || movement.verification_status === "REVERSED" ? "red" : "amber"
              }>
                {tStatus(`verification.${movement.verification_status}`)}
              </StatusBadge>
              {movement.verified_at ? (
                <Row label={t("verifiedAt")} value={`${new Date(movement.verified_at).toLocaleString()}${movement.verification_notes ? ` · ${movement.verification_notes}` : ""}`} />
              ) : null}
              <Row label={t("reconciledAmount")} value={`${formatMoney(movement.reconciled_amount, movement.currency)} / ${formatMoney(available, movement.currency)}`} mono />
            </div>

            {reconciliations.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {reconciliations.map((r) => (
                  <li key={r.id} className="flex items-center justify-between rounded border border-border px-2 py-1 text-xs">
                    <span className="font-mono">{formatMoney(r.amount, movement.currency)}</span>
                    <span className={r.status === "ACTIVE" ? "text-emerald-500" : "text-muted-foreground line-through"}>{r.status}</span>
                    {canOperate && r.status === "ACTIVE" ? (
                      <button
                        type="button"
                        className="text-red-400 hover:underline"
                        onClick={() => cancelReconciliation(r.id)}
                        disabled={busy}
                      >
                        {t("cancel")}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{tCommon("close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Mask the mailbox for end-user display: di****@hotmail.com */
function maskEmail(email: string): string {
  if (!email) return "";
  const at = email.indexOf("@");
  if (at <= 0) return email;
  return email.slice(0, Math.min(2, at)) + "****" + email.slice(at);
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`text-right text-foreground ${mono ? "font-mono text-xs" : ""}`}>{value}</dd>
    </div>
  );
}
