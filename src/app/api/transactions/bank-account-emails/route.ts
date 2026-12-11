// /api/transactions/bank-account-emails — N:M relation between bank
// accounts and mailboxes (spec §32: one mailbox can feed several
// accounts; one account can be monitored from several mailboxes).
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse, fieldErrorResponse, F, pickFields } from "@/lib/transactions/api";

export async function GET() {
  try {
    const ctx = await requireTx("config");
    const { data, error } = await ctx.supabase
      .from("transaction_bank_account_emails")
      .select("id, bank_account_id, email_connection_id")
      .eq("account_id", ctx.accountId);
    if (error) {
      console.error("[GET bank-account-emails]", error);
      return NextResponse.json({ error: "No se pudieron cargar las relaciones" }, { status: 500 });
    }
    return NextResponse.json({ relations: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("config");
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
    const parsed = pickFields(body, {
      bank_account_id: F.uuid,
      email_connection_id: F.uuid,
    });
    // Upsert keeps the relation idempotent across double-clicks.
    const { data, error } = await ctx.supabase
      .from("transaction_bank_account_emails")
      .upsert({ ...parsed, account_id: ctx.accountId }, { onConflict: "bank_account_id,email_connection_id" })
      .select("id, bank_account_id, email_connection_id")
      .single();
    if (error) {
      console.error("[POST bank-account-emails]", error);
      return NextResponse.json({ error: "No se pudo crear la relación" }, { status: 500 });
    }
    return NextResponse.json({ relation: data }, { status: 201 });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireTx("config");
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Falta el id de la relación" }, { status: 400 });
    const { error } = await ctx.supabase
      .from("transaction_bank_account_emails")
      .delete()
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      console.error("[DELETE bank-account-emails]", error);
      return NextResponse.json({ error: "No se pudo eliminar la relación" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
