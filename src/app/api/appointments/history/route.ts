// ============================================================
// /api/appointments/history — "Agenda Historial" aggregation
//
// Per-contact rollup of the account's appointments:
//   - last visit  — most recent appointment that already started,
//     with its status / service / specialist
//   - days since  — whole days between that visit and now
//   - next        — earliest future appointment still PENDIENTE
//     (owner decision 2026-12-14: "próxima cita" = pendiente; this
//     account confirms on arrival, so future bookings live as
//     PENDIENTE and CONFIRMADA/LLEGA TARDE are visit-day states)
//   - last reminder / invitation sent (from appointment_reminder_log)
//
// Contacts that never booked any appointment (account-wide set from
// the RPC in migration 064) join the table as "sin visitas" rows so
// they can be recontacted via WhatsApp; their visit columns stay
// empty. The RPC is what makes that classification correct for
// agents, whose appointments RLS only covers their own bookings.
//
// Query params:
//   service    — filter by last visit's service id
//   minDays    — only contacts whose last visit is >= N days ago;
//                "sinvisitas" shows only the never-booked rows
//   search     — name / identification / phone substring
//   next       — "with" only contacts that HAVE a next appointment,
//                "without" only contacts WITHOUT one; default all
//   specialist — user id: contacts whose LAST VISIT or NEXT
//                appointment belongs to that specialist
//   → response { rows, total, with_next } where with_next counts
//     contacts with a next appointment across the WHOLE universe
//     (before any filter) for the table's counter.
//
// RLS scopes every query to the caller's account (agents only see
// their own appointments, so their rollup covers their contacts).
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { localizeAppointmentDbError } from "@/lib/appointments/server-errors";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

interface ApptRow {
  id: string;
  contact_id: string;
  service_id: string | null;
  service_name: string | null;
  assigned_user_id: string;
  starts_at: string;
  status: string;
  contact: {
    id: string;
    name: string | null;
    last_name: string | null;
    identification: string | null;
    phone: string;
  } | null;
}

interface ContactRow {
  id: string;
  name: string | null;
  last_name: string | null;
  identification: string | null;
  phone: string;
}

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const url = new URL(request.url);
    const serviceFilter = url.searchParams.get("service") || "";
    const minDaysParam = url.searchParams.get("minDays") || "0";
    // "sinvisitas" — only contacts that never booked any appointment.
    const noVisitsOnly = minDaysParam === "sinvisitas";
    const minDays = Number(minDaysParam);
    const search = (url.searchParams.get("search") || "").trim().toLowerCase();
    // "with" / "without" — next-appointment presence filter.
    const nextFilter = url.searchParams.get("next") || "all";
    // Specialist filter (user id) — matches the last visit OR the
    // upcoming appointment's assigned specialist.
    const specialistFilter = url.searchParams.get("specialist") || "";

    // Last 2 years of appointments is the rollup universe — enough
    // for "última visita" while keeping the query bounded.
    const from = new Date(Date.now() - 2 * 365 * 86_400_000).toISOString();

    // PostgREST caps ANY unbounded fetch at 1000 rows (Supabase
    // default db-max-rows). Ordered ascending, that returned the
    // OLDEST 1000 appointments in the window — every FUTURE
    // appointment fell past the cutoff and "Próx. Cita" showed
    // "Sin próxima cita" for the whole table while "Última visita"
    // still looked right (owner report 2026-12-13). Page through the
    // full set instead; deterministic secondary sort keeps offset
    // pages stable.
    const PAGE = 1000;
    const pageAll = async <T>(
      run: (pFrom: number, pTo: number) => PromiseLike<unknown>,
    ): Promise<{ data: T[] | null; error: { message: string } | null }> => {
      const out: T[] = [];
      try {
        for (let offset = 0; ; offset += PAGE) {
          const res = (await run(offset, offset + PAGE - 1)) as {
            data: T[] | null;
            error: { message: string } | null;
          };
          if (res.error) return { data: null, error: res.error };
          const batch = res.data ?? [];
          out.push(...batch);
          if (batch.length < PAGE) return { data: out, error: null };
        }
      } catch (e) {
        return {
          data: null,
          error: { message: e instanceof Error ? e.message : String(e) },
        };
      }
    };

    const [apptsRes, remindersRes, profilesRes, contactsRes, apptContactsRes] =
      await Promise.all([
        pageAll<ApptRow>((pFrom, pTo) =>
          ctx.supabase
            .from("appointments")
            .select(
              "id, contact_id, service_id, service_name, assigned_user_id, starts_at, status, contact:contacts(id, name, last_name, identification, phone)",
            )
            .eq("account_id", ctx.accountId)
            .gte("starts_at", from)
            .order("starts_at", { ascending: true })
            .order("id", { ascending: true })
            .range(pFrom, pTo),
        ),
        pageAll<{ contact_id: string; type: string; sent_at: string }>(
          (pFrom, pTo) =>
            ctx.supabase
              .from("appointment_reminder_log")
              .select("contact_id, type, sent_at, id")
              .eq("account_id", ctx.accountId)
              .order("sent_at", { ascending: true })
              .order("id", { ascending: true })
              .range(pFrom, pTo),
        ),
        ctx.supabase
          .from("profiles")
          .select("user_id, full_name")
          .eq("account_id", ctx.accountId),
        pageAll<ContactRow>((pFrom, pTo) =>
          ctx.supabase
            .from("contacts")
            .select("id, name, last_name, identification, phone")
            .eq("account_id", ctx.accountId)
            .order("id", { ascending: true })
            .range(pFrom, pTo),
        ),
        pageAll<{ contact_id: string }>((pFrom, pTo) =>
          ctx.supabase
            .rpc("contact_ids_with_appointments", {
              p_account_id: ctx.accountId,
            })
            .order("contact_id", { ascending: true })
            .range(pFrom, pTo),
        ),
      ]);

    if (
      apptsRes.error ||
      remindersRes.error ||
      profilesRes.error ||
      contactsRes.error
    ) {
      const err =
        apptsRes.error ??
        remindersRes.error ??
        profilesRes.error ??
        contactsRes.error;
      console.error("[GET /api/appointments/history] fetch error:", err);
      return NextResponse.json(
        {
          error:
            localizeAppointmentDbError(err?.message ?? "") ||
            t("agenda.appointmentLoadFailed"),
        },
        { status: 500 },
      );
    }

    // Account-wide set of contacts that have at least one appointment
    // (all time). If the RPC from migration 064 is not applied yet,
    // degrade to the contacts visible in the fetched 2-year window
    // instead of failing the whole page — until the migration runs,
    // contacts whose only bookings are older than that may be
    // misclassified as "sin citas".
    const apptContactIds = new Set<string>();
    if (apptContactsRes.error) {
      console.warn(
        "[GET /api/appointments/history] contact_ids_with_appointments unavailable (apply migration 064):",
        apptContactsRes.error.message,
      );
      for (const appt of apptsRes.data as unknown as ApptRow[]) {
        apptContactIds.add(appt.contact_id);
      }
    } else {
      for (const row of (apptContactsRes.data ?? []) as {
        contact_id: string;
      }[]) {
        apptContactIds.add(row.contact_id);
      }
    }

    const appts = apptsRes.data as unknown as ApptRow[];
    const memberNames = new Map(
      (profilesRes.data ?? []).map((p) => [p.user_id, p.full_name]),
    );

    // Latest reminder / invitation per contact.
    const lastByType = new Map<string, { reminder: string | null; invitation: string | null }>();
    for (const r of (remindersRes.data ?? []) as {
      contact_id: string;
      type: string;
      sent_at: string;
    }[]) {
      const entry = lastByType.get(r.contact_id) ?? { reminder: null, invitation: null };
      if (r.type === "reminder") entry.reminder = r.sent_at;
      if (r.type === "invitation") entry.invitation = r.sent_at;
      lastByType.set(r.contact_id, entry);
    }

    // Rollup per contact.
    const now = Date.now();
    interface Rollup {
      contact_id: string;
      identification: string | null;
      name: string;
      phone: string;
      last_visit: {
        starts_at: string;
        status: string;
        service_id: string | null;
        service_name: string | null;
        specialist: string;
        assigned_user_id: string;
      } | null;
      days_since: number | null;
      next: {
        starts_at: string;
        service_name: string | null;
        status: string;
        assigned_user_id: string;
      } | null;
      last_reminder_at: string | null;
      last_invitation_at: string | null;
      // True only for never-booked "sin visitas" rows — the UI picks
      // the dedicated invitation template ("tu servicio favorito")
      // and shows "—" in Próx. Cita for them.
      no_visits?: boolean;
    }
    const byContact = new Map<string, Rollup>();

    for (const appt of appts) {
      if (!appt.contact) continue;
      const c = appt.contact;
      let entry = byContact.get(c.id);
      if (!entry) {
        entry = {
          contact_id: c.id,
          identification: c.identification || null,
          name: [c.name, c.last_name].filter(Boolean).join(" "),
          phone: c.phone,
          last_visit: null,
          days_since: null,
          next: null,
          last_reminder_at: lastByType.get(c.id)?.reminder ?? null,
          last_invitation_at: lastByType.get(c.id)?.invitation ?? null,
        };
        byContact.set(c.id, entry);
      }

      const at = new Date(appt.starts_at).getTime();
      if (at <= now) {
        // Ascending order → the last match wins = most recent visit.
        entry.last_visit = {
          starts_at: appt.starts_at,
          status: appt.status,
          service_id: appt.service_id,
          service_name: appt.service_name,
          specialist: memberNames.get(appt.assigned_user_id) ?? appt.assigned_user_id,
          assigned_user_id: appt.assigned_user_id,
        };
        entry.days_since = Math.floor((now - at) / 86_400_000);
      } else if (
        // "Próxima cita" = future appointment still PENDIENTE — see
        // header note.
        appt.status === "PENDIENTE" &&
        (entry.next === null || at < new Date(entry.next.starts_at).getTime())
      ) {
        entry.next = {
          starts_at: appt.starts_at,
          service_name: appt.service_name,
          status: appt.status,
          assigned_user_id: appt.assigned_user_id,
        };
      }
    }

    // Contacts with zero appointments ever join the table as "sin
    // visitas" rows (empty visit columns) so they can be recontacted;
    // their reminder log may already carry earlier sends.
    const noVisitRows: Rollup[] = ((contactsRes.data ?? []) as unknown as ContactRow[])
      .filter((c) => !apptContactIds.has(c.id))
      .map((c) => ({
        contact_id: c.id,
        identification: c.identification || null,
        name: [c.name, c.last_name].filter(Boolean).join(" "),
        phone: c.phone,
        last_visit: null,
        days_since: null,
        next: null,
        last_reminder_at: lastByType.get(c.id)?.reminder ?? null,
        last_invitation_at: lastByType.get(c.id)?.invitation ?? null,
        no_visits: true,
      }));

    // Filters. `total` is the table universe (con visitas + sin
    // citas) before they apply, so the UI can show "Mostrando X de
    // Y contactos".
    // Universe: contacts with at least one PAST visit, PLUS contacts
    // whose appointments are ALL in the future (brand-new clients
    // with their first booking — without the `|| r.next` they used
    // to vanish from the table entirely), plus the never-booked
    // "sin visitas" rows.
    let rows = [...byContact.values()]
      .filter((r) => r.last_visit || r.next)
      .concat(noVisitRows);
    const total = rows.length;
    // Universe-level counter for the UI ("N con próxima cita") —
    // intentionally computed BEFORE any filter so the number answers
    // the business question "¿cuántos de mis contactos ya tienen la
    // próxima cita?" regardless of the active filters.
    const withNext = rows.filter((r) => r.next !== null).length;
    if (serviceFilter) {
      rows = rows.filter((r) => r.last_visit?.service_id === serviceFilter);
    }
    if (noVisitsOnly) {
      // "Sin visitas" keeps its original meaning: contacts that
      // never booked anything. Clients whose only bookings are in
      // the future HAVE booked, so they stay out.
      rows = rows.filter((r) => !r.last_visit && !r.next);
    } else if (Number.isFinite(minDays) && minDays > 0) {
      // True sin-citas rows are the most stale — every days filter
      // keeps them. Future-booked clients are the opposite of stale
      // and have no "days since", so they drop out.
      rows = rows.filter(
        (r) => (!r.last_visit && !r.next) || (r.days_since ?? 0) >= minDays,
      );
    }
    if (nextFilter === "with") {
      rows = rows.filter((r) => r.next !== null);
    } else if (nextFilter === "without") {
      rows = rows.filter((r) => r.next === null);
    }
    if (specialistFilter) {
      rows = rows.filter(
        (r) =>
          r.last_visit?.assigned_user_id === specialistFilter ||
          r.next?.assigned_user_id === specialistFilter,
      );
    }
    if (search) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(search) ||
          (r.identification ?? "").toLowerCase().includes(search) ||
          r.phone.includes(search),
      );
    }

    // Soonest next appointment first, then oldest visit.
    rows.sort((a, b) => (b.last_visit?.starts_at ?? "").localeCompare(a.last_visit?.starts_at ?? ""));

    return NextResponse.json({ rows, total, with_next: withNext });
  } catch (err) {
    return toErrorResponse(err);
  }
}
