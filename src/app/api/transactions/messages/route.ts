// /api/transactions/messages — metadatos de mensajes procesados
// (historial y auditoría del motor, spec §41/§54). Body content is
// only returned when the account policy stored it.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("view");
    const p = new URL(request.url).searchParams;
    let query = ctx.supabase
      .from("transaction_email_messages")
      .select("id, connection_id, message_id, internet_message_id, sender_email, sender_name, subject, received_at, result, reason, bank_account_id, template_id, template_version, extracted, body_content, body_stored, created_at, connection:transaction_email_connections(id, email)")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: false })
      .limit(200);
    const connectionId = p.get("connection_id");
    if (connectionId) query = query.eq("connection_id", connectionId);
    const result = p.get("result");
    if (result) query = query.eq("result", result);
    const { data, error } = await query;
    if (error) {
      console.error("[GET messages]", error);
      return NextResponse.json({ error: "No se pudo cargar el historial de mensajes" }, { status: 500 });
    }
    return NextResponse.json({ messages: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
