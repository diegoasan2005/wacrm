// /api/transactions/simulate — Simulador (spec §55). Runs the SAME
// engine on manually entered data with a full trace and NO side
// effects: nothing is registered, notified, reconciled or
// cursor-advanced. Admin+.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { loadSnapshot } from "@/lib/transactions/sync";
import { processMessage, reasonLabel, type EngineSnapshot } from "@/lib/transactions/engine/engine";

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("config");
    const body = (await request.json().catch(() => null)) as
      | {
          from_email?: unknown;
          to_email?: unknown;
          subject?: unknown;
          body_text?: unknown;
          connection_id?: unknown;
        }
      | null;
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    const fromEmail = typeof body.from_email === "string" ? body.from_email.trim().toLowerCase() : "";
    const subject = typeof body.subject === "string" ? body.subject : "";
    const bodyText = typeof body.body_text === "string" ? body.body_text : "";
    if (!fromEmail || !bodyText) {
      return NextResponse.json(
        { error: "Remitente y cuerpo del correo son obligatorios" },
        { status: 400 },
      );
    }

    const admin = supabaseAdmin();
    const snapshot = await loadSnapshot(admin, ctx.accountId);
    const connectionId =
      typeof body.connection_id === "string" && body.connection_id
        ? body.connection_id
        : "simulated-connection";

    // SIMULAR evaluates the PROPOSED configuration (spec §56): draft
    // templates participate here so they can be validated BEFORE
    // publishing — in-memory only, the real sync still requires ACTIVE.
    const simulationSnapshot: EngineSnapshot = {
      ...snapshot,
      templates: snapshot.templates.map((t) => ({ ...t, status: "ACTIVE" as const })),
    };

    // Without a real connection there are no mailbox→bank relations, so
    // bank-scoped templates would never be candidates and last-digit
    // account matching would always fail. In simulation, relate ALL
    // active accounts to the simulated connection.
    if (connectionId === "simulated-connection") {
      simulationSnapshot.bankAccountEmails = simulationSnapshot.bankAccounts
        .filter((a) => a.is_active)
        .map((a) => ({ bank_account_id: a.id, email_connection_id: connectionId }));
    }

    const result = processMessage(
      simulationSnapshot,
      {
        connectionId,
        messageId: "simulated",
        internetMessageId: "simulated",
        fromEmail,
        fromName: null,
        toRecipients: typeof body.to_email === "string" && body.to_email ? [body.to_email] : [],
        subject,
        receivedAt: new Date().toISOString(),
      },
      { content: bodyText, contentType: "text" },
      { withTrace: true },
    );

    return NextResponse.json({
      outcome: result.outcome,
      reason: result.reason,
      reason_label: result.reason ? reasonLabel(result.reason) : null,
      reason_detail: result.reasonDetail,
      extracted: result.extracted,
      movement: result.movement,
      warnings: result.warnings,
      regex_errors: result.regexErrors,
      template_id: result.templateId,
      bank_account_ambiguous: result.bankAccountAmbiguous,
      trace: result.trace,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
