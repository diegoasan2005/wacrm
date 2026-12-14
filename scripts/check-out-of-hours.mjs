// Diagnóstico: citas FUERA DEL HORARIO de la agenda (por hora
// Colombia) en toda la base. SOLO LECTURA.
import { readFileSync } from "node:fs";

const env = readFileSync(".env", "utf8");
const get = (k) => {
  const m = env.match(new RegExp(`^${k}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
};
const url = get("NEXT_PUBLIC_SUPABASE_URL");
const key = get("SUPABASE_SERVICE_ROLE_KEY");
const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };

const acc = await fetch(`${url}/rest/v1/accounts?select=id&name=eq.Diego Sanchez`, { headers }).then((r) => r.json());
const accountId = acc[0].id;

const [appts, profiles] = await Promise.all([
  fetch(
    `${url}/rest/v1/appointments?select=id,starts_at,status,assigned_user_id,service_name,contact:contacts(name,last_name)&account_id=eq.${accountId}&order=starts_at.asc`,
    { headers }
  ).then((r) => r.json()),
  fetch(`${url}/rest/v1/profiles?select=user_id,full_name&account_id=eq.${accountId}`, { headers }).then((r) => r.json()),
]);
const nameOf = new Map(profiles.map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]));

// Hora Colombia (UTC-5, sin DST).
const bogotaParts = (iso) => {
  const d = new Date(new Date(iso).toLocaleString("en-US", { timeZone: "America/Bogota" }));
  return {
    fecha: `${d.getDate()} de ${["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"][d.getMonth()]} de ${d.getFullYear()}`,
    hora: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
    h: d.getHours(),
  };
};

const byHour = {};
for (const a of appts) {
  const { h } = bogotaParts(a.starts_at);
  byHour[h] = (byHour[h] ?? 0) + 1;
}
console.log("Distribución por hora del día (todas las citas de la historia):");
console.log(Object.fromEntries(Object.entries(byHour).sort((a, b) => a[0] - b[0])));

// Fuera de horario: antes de 7 a. m. o desde 8 p. m.
const outside = appts.filter((a) => {
  const { h } = bogotaParts(a.starts_at);
  return h < 7 || h >= 20;
});
console.log(`\nFuera de horario (antes de 7 a. m. o desde 8 p. m.): ${outside.length}`);
for (const a of outside) {
  const c = a.contact;
  const { fecha, hora } = bogotaParts(a.starts_at);
  console.log(
    `  ${fecha} ${hora} — ${[c?.name, c?.last_name].filter(Boolean).join(" ")} · ${a.service_name ?? "—"} · ${a.status} · ${nameOf.get(a.assigned_user_id)}`
  );
}

// Madrugada estricta (la regla del aviso: 22:00–04:59)
const madrugada = appts.filter((a) => {
  const { h } = bogotaParts(a.starts_at);
  return h >= 22 || h < 5;
});
console.log(`\nMadrugada estricta (22:00–04:59): ${madrugada.length}`);
