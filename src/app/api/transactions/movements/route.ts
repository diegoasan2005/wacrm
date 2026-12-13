// ============================================================
// /api/transactions/movements — server-side paginated, filtered
// list of movements (spec §63: never load everything into the
// browser) + {rows,total} envelope (total BEFORE pagination,
// mirroring the agenda-historial convention).
// Filters (spec §60): date range + date type, bank, account,
// mailbox, movement type, statuses, payer, contact, reference,
// amount range, currency, general search.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";

const SELECT = `*,
  contact:contacts(id, name, last_name, identification, phone),
  connection:transaction_email_connections(id, email),
  template:transaction_templates(id, name)`;

const DATE_COLUMNS: Record<string, string> = {
  transaction: "txn_date",
  received: "received_at",
  processed: "processed_at",
};

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("view");
    const p = new URL(request.url).searchParams;

    const dateType = DATE_COLUMNS[p.get("date_type") ?? "transaction"] ?? "txn_date";
    const from = p.get("from");
    const to = p.get("to");
    const eqFilters: Array<[string, string | null]> = [
      ["bank_id", p.get("bank_id")],
      ["bank_account_id", p.get("bank_account_id")],
      ["connection_id", p.get("connection_id")],
      ["movement_type", p.get("movement_type")],
      ["processing_status", p.get("processing_status")],
      ["verification_status", p.get("verification_status")],
      ["reconciliation_status", p.get("reconciliation_status")],
      ["contact_id", p.get("contact_id")],
      ["currency", p.get("currency")],
      ["template_id", p.get("template_id")],
    ];
    const payer = p.get("payer");
    const payerDoc = p.get("payer_document");
    const reference = p.get("reference");
    const min = p.get("min_amount");
    const max = p.get("max_amount");
    const q = p.get("q");

    // One filter function, applied to BOTH the id-only count builder
    // and the data builder — `total` and `rows` always agree.
    const applyDate = <T extends { gte: (c: string, v: unknown) => T; lte: (c: string, v: unknown) => T }>(
      query: T,
    ): T => {
      if (!from || !to) return query;
      if (dateType === "txn_date") return query.gte("txn_date", from).lte("txn_date", to);
      return query.gte(dateType, `${from}T05:00:00Z`).lte(dateType, `${to}T04:59:59.999Z`);
    };

    let countQuery = applyDate(
      ctx.supabase.from("transaction_movements").select("id", { count: "exact", head: true }).eq("account_id", ctx.accountId),
    );
    for (const [column, value] of eqFilters) {
      if (value) countQuery = countQuery.eq(column, value);
    }
    if (payer) countQuery = countQuery.ilike("payer_name", `%${payer}%`);
    if (payerDoc) countQuery = countQuery.ilike("payer_document", `%${payerDoc}%`);
    if (reference) countQuery = countQuery.ilike("reference", `%${reference}%`);
    if (min && Number.isFinite(Number(min))) countQuery = countQuery.gte("amount", Number(min));
    if (max && Number.isFinite(Number(max))) countQuery = countQuery.lte("amount", Number(max));
    if (q) {
      const needle = `%${q.replace(/[%_]/g, "")}%`;
      countQuery = countQuery.or(`payer_name.ilike.${needle},description.ilike.${needle},reference.ilike.${needle},origin_bank.ilike.${needle}`);
    }
    const { count } = await countQuery;

    let query = applyDate(
      ctx.supabase.from("transaction_movements").select(SELECT).eq("account_id", ctx.accountId),
    );
    for (const [column, value] of eqFilters) {
      if (value) query = query.eq(column, value);
    }
    if (payer) query = query.ilike("payer_name", `%${payer}%`);
    if (payerDoc) query = query.ilike("payer_document", `%${payerDoc}%`);
    if (reference) query = query.ilike("reference", `%${reference}%`);
    if (min && Number.isFinite(Number(min))) query = query.gte("amount", Number(min));
    if (max && Number.isFinite(Number(max))) query = query.lte("amount", Number(max));
    if (q) {
      const needle = `%${q.replace(/[%_]/g, "")}%`;
      query = query.or(`payer_name.ilike.${needle},description.ilike.${needle},reference.ilike.${needle},origin_bank.ilike.${needle}`);
    }

    const sortColumn = p.get("sort") ?? "txn_date";
    const allowedSorts = new Set(["txn_date", "received_at", "processed_at", "amount", "created_at"]);
    const ascending = p.get("order") === "asc";
    if (allowedSorts.has(sortColumn) && sortColumn !== "txn_date") {
      // Explicit sort column (received/processed/amount/created).
      query = query.order(sortColumn, { ascending, nullsFirst: false });
    } else {
      // Default: newest first by effective date AND time — all
      // same-day payments ordered by their hour (owner request).
      query = query.order("txn_date", { ascending: false, nullsFirst: false });
      query = query.order("txn_time", { ascending: false, nullsFirst: false });
    }
    // Stable tertiary sort (spec §63).
    query = query.order("id", { ascending: false });

    const page = Math.max(1, Number(p.get("page") ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(10, Number(p.get("page_size") ?? 50) || 50));
    const fromIdx = (page - 1) * pageSize;

    const { data, error } = await query.range(fromIdx, fromIdx + pageSize - 1);
    if (error) {
      console.error("[GET movements]", error);
      return NextResponse.json({ error: "No se pudieron cargar las transacciones" }, { status: 500 });
    }

    return NextResponse.json({ movements: data, total: count ?? 0 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
