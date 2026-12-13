// Localiza la cita de Ana Lucía Córdoba del 5 de dic (2:00 a. m. hora
// Colombia = 07:00 UTC) para moverla a las 2:00 p. m. (= 19:00 UTC).
// Muestra la candidata ANTES de modificar nada.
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

const profiles = await fetch(`${url}/rest/v1/profiles?select=user_id,full_name&account_id=eq.${accountId}`, { headers }).then((r) => r.json());
const nameOf = new Map(profiles.map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]));

const dayStart = "2026-12-05T05:00:00.000Z";
const dayEnd = "2026-12-06T05:00:00.000Z";
const appts = await fetch(
  `${url}/rest/v1/appointments?select=id,starts_at,ends_at,duration_minutes,status,assigned_user_id,contact:contacts(name,last_name)&account_id=eq.${accountId}&starts_at=gte.${dayStart}&starts_at=lt.${dayEnd}`,
  { headers }
).then((r) => r.json());

const ana = appts.filter((a) => {
  const c = a.contact;
  const name = [c?.name, c?.last_name].filter(Boolean).join(" ");
  return name.toLowerCase().includes("ana lucía") || name.toLowerCase().includes("ana lucia");
});
console.log(`Citas de Ana Lucía el 5 de dic: ${ana.length}`);
for (const a of ana) {
  const c = a.contact;
  console.log(
    `  id=${a.id}\n  cliente=${[c?.name, c?.last_name].filter(Boolean).join(" ")}\n  inicia=${a.starts_at} termina=${a.ends_at} duración=${a.duration_minutes}min estado=${a.status} especialista=${nameOf.get(a.assigned_user_id)}`
  );
}
console.log(`\nTotal citas del día (todas las especialistas): ${appts.length}`);
