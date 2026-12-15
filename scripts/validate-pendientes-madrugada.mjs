// Validación (SOLO LECTURA): citas PENDIENTE con hora Colombia entre
// 23:00 y 05:59 — candidatas a CANCELADA masiva (mal registro AM/PM,
// decisión de la dueña 2026-12-14). No escribe nada.
import { readFileSync } from "node:fs";

const env = readFileSync(".env", "utf8");
const get = (k) => {
  const m = env.match(new RegExp(`^${k}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
};
const url = get("NEXT_PUBLIC_SUPABASE_URL");
const key = get("SUPABASE_SERVICE_ROLE_KEY");
const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };

const accounts = await fetch(`${url}/rest/v1/accounts?select=id,name`, { headers }).then((r) => r.json());
console.log(`Cuentas: ${accounts.length}`);

const MESES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const bogota = (iso) => {
  const d = new Date(new Date(iso).toLocaleString("en-US", { timeZone: "America/Bogota" }));
  return {
    fecha: `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`,
    hora: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
    inWindow: d.getHours() >= 23 || d.getHours() < 6,
  };
};

const nowIso = new Date().toISOString();
let total = 0;
for (const acc of accounts) {
  const [appts, profiles] = await Promise.all([
    fetch(
      `${url}/rest/v1/appointments?select=id,starts_at,status,assigned_user_id,service_name,contact:contacts(name,last_name)&account_id=eq.${acc.id}&status=eq.PENDIENTE&order=starts_at.asc`,
      { headers }
    ).then((r) => r.json()),
    fetch(`${url}/rest/v1/profiles?select=user_id,full_name&account_id=eq.${acc.id}`, { headers }).then((r) => r.json()),
  ]);
  const nameOf = new Map(profiles.map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]));
  const hits = (appts ?? []).filter((a) => bogota(a.starts_at).inWindow);
  if (hits.length === 0) {
    console.log(`\n[${acc.name}] 0 candidatas`);
    continue;
  }
  console.log(`\n[${acc.name}] ${hits.length} citas PENDIENTE en ventana 23:00–05:59:`);
  for (const a of hits) {
    const t = bogota(a.starts_at);
    const pasado = a.starts_at < nowIso ? "pasado" : "FUTURO";
    const cli = [a.contact?.name, a.contact?.last_name].filter(Boolean).join(" ");
    console.log(
      `  ${t.fecha} ${t.hora} (${pasado}) — ${cli || "—"} · ${a.service_name ?? "—"} · ${nameOf.get(a.assigned_user_id)} · ${a.id}`
    );
  }
  total += hits.length;
}
console.log(`\nTOTAL candidatas: ${total}`);
