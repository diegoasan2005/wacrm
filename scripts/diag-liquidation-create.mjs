// Reproduce paso a paso el POST /api/payroll/liquidations para
// encontrar el que lanza la excepción. SOLO LECTURA (el insert de
// prueba se revierte).
import { readFileSync } from "node:fs";

const env = readFileSync(".env", "utf8");
const get = (k) => {
  const m = env.match(new RegExp(`^${k}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
};
const url = get("NEXT_PUBLIC_SUPABASE_URL");
const key = get("SUPABASE_SERVICE_ROLE_KEY");
const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };
const step = (name, fn) =>
  fn()
    .then((r) => console.log(`✓ ${name}`))
    .catch((e) => console.log(`✗ ${name}: ${e.message}`));

const acc = await fetch(`${url}/rest/v1/accounts?select=id,timezone&name=eq.Diego Sanchez`, { headers }).then((r) => r.json());
const accountId = acc[0].id;
const tz = acc[0].timezone || "America/Bogota";
const profiles = await fetch(`${url}/rest/v1/profiles?select=user_id,full_name&account_id=eq.${accountId}`, { headers }).then((r) => r.json());
const valentina = profiles.find((p) => p.full_name?.startsWith("Valentina Cardona"));
const userId = valentina.user_id;
console.log("Especialista:", valentina.full_name, userId.slice(0, 8));

const dateFrom = "2026-12-01";
const dateTo = "2026-12-15";
// Límites en hora Colombia (lo mismo que wallTimeToUtc/addDaysToKey).
const start = `${dateFrom}T05:00:00.000Z`;
const end = `${dateTo}T05:00:00.000Z`;
const now = new Date().toISOString();

await step("1. citas del rango (con embed de contacto)", async () => {
  const q = `appointments?select=id,starts_at,status,service_id,service_name,contact:contacts(name,last_name)&account_id=eq.${accountId}&assigned_user_id=eq.${userId}&starts_at=gte.${start}&starts_at=lt.${end}&starts_at=lte.${now}&status=in.("CONFIRMADA","LLEGA TARDE","PENDIENTE")&order=starts_at.asc`;
  const res = await fetch(`${url}/rest/v1/${q}`, { headers });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const rows = await res.json();
  console.log(`   citas: ${rows.length}`);
});

await step("2. líneas existentes (payroll_period_lines)", async () => {
  const res = await fetch(`${url}/rest/v1/payroll_period_lines?select=appointment_id,value&account_id=eq.${accountId}&appointment_id=not.is.null`, { headers });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
});

await step("3. tarifarios (rates + overrides)", async () => {
  const [a, b] = await Promise.all([
    fetch(`${url}/rest/v1/payroll_rates?select=service_id,value&account_id=eq.${accountId}`, { headers }),
    fetch(`${url}/rest/v1/payroll_rate_overrides?select=service_id,value&account_id=eq.${accountId}&assigned_user_id=eq.${userId}`, { headers }),
  ]);
  if (!a.ok) throw new Error(`${a.status} ${await a.text()}`);
  if (!b.ok) throw new Error(`${b.status} ${await b.text()}`);
});

await step("4. INSERT payroll_periods (prueba + revertir)", async () => {
  const res = await fetch(`${url}/rest/v1/payroll_periods`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({
      account_id: accountId,
      assigned_user_id: userId,
      date_from: dateFrom,
      date_to: dateTo,
      commission_pct: 50,
      created_by: userId,
    }),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const created = (await res.json())[0];
  console.log(`   período creado ${created.id.slice(0, 8)} — revirtiendo...`);
  const del = await fetch(`${url}/rest/v1/payroll_periods?id=eq.${created.id}`, { method: "DELETE", headers });
  if (!del.ok) throw new Error("no se pudo revertir: " + (await del.text()));
});
console.log("Diagnóstico completo.");
