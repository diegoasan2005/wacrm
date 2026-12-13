// ============================================================
// GET /api/appointments/last-visit?contact_id=…
//
// Most recent STARTED (non-cancelled) appointment for a contact,
// ANY specialist — powers the booking dialog's "última cita" hint
// so admins can assign the client to the specialist she already
// sees (owner request 2026-12-14).
//
// ADMIN+ only: agents book inside their own agenda (RLS also hides
// other specialists' rows from them), so agents and viewers get a
// null payload and the dialog renders nothing.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!hasMinRole(ctx.role, "admin")) {
      return NextResponse.json({ lastVisit: null });
    }

    const contactId =
      new URL(request.url).searchParams.get("contact_id") || "";
    if (!contactId) {
      return NextResponse.json({ lastVisit: null });
    }

    const { data, error } = await ctx.supabase
      .from("appointments")
      .select("starts_at, service_name, assigned_user_id")
      .eq("account_id", ctx.accountId)
      .eq("contact_id", contactId)
      .lt("starts_at", new Date().toISOString())
      .neq("status", "CANCELADA")
      .order("starts_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[GET /api/appointments/last-visit] fetch error:", error);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    return NextResponse.json({
      lastVisit: data
        ? {
            starts_at: data.starts_at,
            service_name: data.service_name,
            assigned_user_id: data.assigned_user_id,
          }
        : null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
