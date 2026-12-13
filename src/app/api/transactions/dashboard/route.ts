// ============================================================
// /api/transactions/dashboard — header info + card indicators +
// chart series (spec §59–§62). Aggregations run over the WHOLE
// filtered set (never just the visible page) using exact
// cent-based arithmetic; multi-currency totals are separated.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { getEffectiveConfig } from "@/lib/transactions/config";

const SUM_COLUMNS = "amount, currency, movement_type, txn_date, processing_status, verification_status, reconciliation_status, reconciled_amount, bank_id, bank_account_id";

/** Exact accumulation in cents — money never accumulates as float. */
function addCents(map: Map<string, number>, currency: string, amount: unknown): void {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents)) return;
  map.set(currency, (map.get(currency) ?? 0) + cents);
}

function toAmounts(map: Map<string, number>): Record<string, number> {
  return Object.fromEntries([...map.entries()].map(([cur, cents]) => [cur, cents / 100]));
}

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("view");
    const p = new URL(request.url).searchParams;

    // --- Header facts (spec §59) ---
    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    const [banksC, accountsC, connsC] = await Promise.all([
      ctx.supabase.from("transaction_banks").select("id", { count: "exact", head: true }).eq("account_id", ctx.accountId).eq("is_active", true),
      ctx.supabase.from("transaction_bank_accounts").select("id", { count: "exact", head: true }).eq("account_id", ctx.accountId).eq("is_active", true),
      ctx.supabase
        .from("transaction_email_connections")
        .select("id, email, last_success_sync_at, auth_status", { count: "exact" })
        .eq("account_id", ctx.accountId)
        .eq("auth_status", "AUTHORIZED"),
    ]);
    const lastSync = (connsC.data ?? [])
      .map((c) => c.last_success_sync_at as string | null)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;

    // --- Filtered rows (same filter contract as /movements) ---
    let query = ctx.supabase
      .from("transaction_movements")
      .select(SUM_COLUMNS)
      .eq("account_id", ctx.accountId);
    const dateType = p.get("date_type") ?? "transaction";
    const dateColumn = dateType === "received" ? "received_at" : dateType === "processed" ? "processed_at" : "txn_date";
    const from = p.get("from");
    const to = p.get("to");
    if (from && to) {
      if (dateColumn === "txn_date") query = query.gte("txn_date", from).lte("txn_date", to);
      else query = query.gte(dateColumn, `${from}T05:00:00Z`).lte(dateColumn, `${to}T04:59:59.999Z`);
    }
    for (const [column, value] of [
      ["bank_id", p.get("bank_id")],
      ["bank_account_id", p.get("bank_account_id")],
      ["connection_id", p.get("connection_id")],
      ["movement_type", p.get("movement_type")],
      ["processing_status", p.get("processing_status")],
      ["verification_status", p.get("verification_status")],
      ["reconciliation_status", p.get("reconciliation_status")],
      ["currency", p.get("currency")],
      ["contact_id", p.get("contact_id")],
    ] as Array<[string, string | null]>) {
      if (value) query = query.eq(column, value);
    }
    const payer = p.get("payer");
    if (payer) query = query.ilike("payer_name", `%${payer}%`);
    const reference = p.get("reference");
    if (reference) query = query.ilike("reference", `%${reference}%`);
    const min = p.get("min_amount");
    if (min && Number.isFinite(Number(min))) query = query.gte("amount", Number(min));
    const max = p.get("max_amount");
    if (max && Number.isFinite(Number(max))) query = query.lte("amount", Number(max));
    const q = p.get("q");
    if (q) {
      const needle = `%${q.replace(/[%_]/g, "")}%`;
      query = query.or(`payer_name.ilike.${needle},description.ilike.${needle},reference.ilike.${needle}`);
    }

    const { data: rows, error } = await query;
    if (error) {
      console.error("[GET dashboard]", error);
      return NextResponse.json({ error: "No se pudieron calcular los indicadores" }, { status: 500 });
    }

    // --- Card aggregates (spec §61) ---
    const detected = new Map<string, number>();
    const verified = new Map<string, number>();
    const pendingVerification = new Map<string, number>();
    const byType: Record<string, Map<string, number>> = {};
    const conciliated = new Map<string, number>();
    const pendingConciliation = new Map<string, number>();
    const rejected = new Map<string, number>();
    const byDay = new Map<string, number>();
    const byBank = new Map<string, Map<string, number>>();
    const byAccount = new Map<string, Map<string, number>>();
    const byVerification = new Map<string, number>();
    const byReconciliation = new Map<string, number>();
    let count = 0;
    let reviewCount = 0;
    let rejectedCount = 0;

    for (const r of rows ?? []) {
      const amount = Number(r.amount);
      const isRejected = r.verification_status === "REJECTED";
      const isReversed = r.verification_status === "REVERSED";
      const isDuplicateConfirmed = r.processing_status === "DUPLICATE";
      count++;

      if (!isRejected && !isReversed && !isDuplicateConfirmed) {
        addCents(detected, r.currency, amount);
        byDay.set(r.txn_date ?? "sin-fecha", (byDay.get(r.txn_date ?? "sin-fecha") ?? 0) + Math.round(amount * 100));
        const bankMap = byBank.get(r.bank_id ?? "none") ?? new Map<string, number>();
        addCents(bankMap, r.currency, amount);
        byBank.set(r.bank_id ?? "none", bankMap);
        const acctMap = byAccount.get(r.bank_account_id ?? "none") ?? new Map<string, number>();
        addCents(acctMap, r.currency, amount);
        byAccount.set(r.bank_account_id ?? "none", acctMap);
      }
      if (r.verification_status === "VERIFIED") addCents(verified, r.currency, amount);
      if (isRejected) {
        addCents(rejected, r.currency, amount);
        rejectedCount++;
      }
      if (r.verification_status === "DETECTED" || r.verification_status === "PENDING_VERIFICATION") {
        addCents(pendingVerification, r.currency, amount);
      }
      const typeMap = (byType[r.movement_type] ??= new Map<string, number>());
      if (!isRejected && !isReversed && !isDuplicateConfirmed) addCents(typeMap, r.currency, amount);
      if (r.verification_status === "VERIFIED") {
        addCents(conciliated, r.currency, Number(r.reconciliation_status === "RECONCILED" ? amount : 0));
        if (r.reconciliation_status !== "RECONCILED" && r.reconciliation_status !== "CANCELLED") {
          addCents(pendingConciliation, r.currency, amount - Number(r.reconciled_amount));
        }
      }
      byVerification.set(r.verification_status, (byVerification.get(r.verification_status) ?? 0) + 1);
      byReconciliation.set(r.reconciliation_status, (byReconciliation.get(r.reconciliation_status) ?? 0) + 1);
      if (r.processing_status === "REVIEW_REQUIRED" || r.processing_status === "ERROR") reviewCount++;
    }

    // Names for the by-bank / by-account charts.
    const bankNames: Record<string, string> = {};
    const accountNames: Record<string, string> = {};
    const [banksRes, accountsRes] = await Promise.all([
      ctx.supabase.from("transaction_banks").select("id, name").eq("account_id", ctx.accountId),
      ctx.supabase.from("transaction_bank_accounts").select("id, name").eq("account_id", ctx.accountId),
    ]);
    for (const b of banksRes.data ?? []) bankNames[b.id] = b.name;
    for (const a of accountsRes.data ?? []) accountNames[a.id] = a.name;

    return NextResponse.json({
      header: {
        last_success_sync_at: lastSync,
        banks_active: banksC.count ?? 0,
        bank_accounts_active: accountsC.count ?? 0,
        mailboxes_connected: connsC.count ?? 0,
        integration_status: effective?.derived.effective_status ?? "NOT_CONFIGURED",
        integration_active: Boolean(effective?.integration.is_active),
      },
      cards: {
        count,
        review_count: reviewCount,
        rejected_count: rejectedCount,
        rejected: toAmounts(rejected),
        detected: toAmounts(detected),
        verified: toAmounts(verified),
        pending_verification: toAmounts(pendingVerification),
        conciliated: toAmounts(conciliated),
        pending_reconciliation: toAmounts(pendingConciliation),
        by_type: Object.fromEntries(
          Object.entries(byType).map(([k, m]) => [k, toAmounts(m)]),
        ),
      },
      charts: {
        by_day: [...byDay.entries()]
          .map(([d, cents]) => ({ date: d, amount: cents / 100 }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        by_bank: [...byBank.entries()].map(([id, m]) => ({
          id,
          name: bankNames[id] ?? "Sin banco",
          amounts: toAmounts(m),
        })),
        by_account: [...byAccount.entries()].map(([id, m]) => ({
          id,
          name: accountNames[id] ?? "Sin cuenta",
          amounts: toAmounts(m),
        })),
        by_verification: Object.fromEntries(byVerification),
        by_reconciliation: Object.fromEntries(byReconciliation),
        missing_effective_date: (rows ?? []).filter((r) => !r.txn_date).length,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
