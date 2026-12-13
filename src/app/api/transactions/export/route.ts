// ============================================================
// /api/transactions/export — CSV of ALL filtered movements (not
// just the visible page; spec §66). UTF-8 BOM so Excel opens it
// correctly; formula-injection guard (' prefix on =,+,-,@);
// excludes credentials/tokens by construction; audited (admin+).
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";

const HEADERS = [
  "Fecha", "Hora", "Banco", "Cuenta bancaria", "Últimos dígitos", "Tipo de transacción",
  "Cliente", "Identificación del cliente", "Contacto", "Referencia", "Valor", "Moneda",
  "Estado de verificación", "Estado de conciliación", "Valor conciliado", "Valor pendiente",
];

/** CSV field escaping + formula-injection guard. */
function csvField(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",;\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("operate");
    const p = new URL(request.url).searchParams;

    // Same filter contract as /movements — full set, no pagination.
    let query = ctx.supabase
      .from("transaction_movements")
      .select(`*,
        contact:contacts(name, last_name),
        connection:transaction_email_connections(email),
        template:transaction_templates(name)`)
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

    query = query.order("txn_date", { ascending: false, nullsFirst: false }).order("txn_time", { ascending: false, nullsFirst: false }).order("id", { ascending: false });

    const rows: Array<Record<string, unknown>> = [];
    const PAGE = 1000;
    for (let offset = 0; offset < 100_000; offset += PAGE) {
      const { data, error } = await query.range(offset, offset + PAGE - 1);
      if (error) {
        console.error("[GET export]", error);
        return NextResponse.json({ error: "No se pudo exportar" }, { status: 500 });
      }
      if (!data || data.length === 0) break;
      rows.push(...(data as Array<Record<string, unknown>>));
      if (data.length < PAGE) break;
    }

    const lines = [HEADERS.join(";")];
    for (const r of rows) {
      const amount = Number(r.amount ?? 0);
      const reconciled = Number(r.reconciled_amount ?? 0);
      const contact = r.contact as { name?: string; last_name?: string | null } | null;
      const connection = r.connection as { email?: string } | null;
      lines.push(
        [
          r.txn_date ?? "",
          r.txn_time ?? "",
          r.bank_name ?? "",
          r.bank_account_name ?? "",
          (r.origin_account_masked as string) ?? "",
          r.movement_type ?? "",
          r.payer_name ?? "",
          r.payer_document ?? "",
          contact ? [contact.name, contact.last_name].filter(Boolean).join(" ") : "",
          r.reference ?? "",
          amount.toFixed(2),
          r.currency ?? "",
          r.verification_status ?? "",
          r.reconciliation_status ?? "",
          reconciled.toFixed(2),
          Math.max(0, amount - reconciled).toFixed(2),
        ]
          .map(csvField)
          .join(";"),
      );
    }

    await writeAudit(ctx, "exported", "transaction_movements", null, `${rows.length} registro(s)`);

    const csv = `\uFEFF${lines.join("\r\n")}`;
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="transacciones-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
