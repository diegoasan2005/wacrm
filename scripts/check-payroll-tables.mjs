// Diagnóstico: ¿qué tablas payroll existen en la base de producción?
// SOLO LECTURA.
import { readFileSync } from "node:fs";

const env = readFileSync(".env", "utf8");
const get = (k) => {
  const m = env.match(new RegExp(`^${k}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
};
const url = get("NEXT_PUBLIC_SUPABASE_URL");
const key = get("SUPABASE_SERVICE_ROLE_KEY");
const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };

for (const table of [
  "payroll_rates",
  "payroll_rate_overrides",
  "payroll_loans",
  "payroll_loan_payments",
  "payroll_periods",
  "payroll_period_lines",
  "payroll_period_deductions",
]) {
  const res = await fetch(`${url}/rest/v1/${table}?select=id&limit=1`, { headers });
  console.log(`${table}: ${res.ok ? "EXISTE ✓" : "NO EXISTE ✗ (" + res.status + ")"}`);
}

// ¿La cuenta tiene timezone?
const acc = await fetch(`${url}/rest/v1/accounts?select=id,timezone&name=eq.Diego Sanchez`, { headers }).then((r) => r.json());
console.log("Account timezone:", acc[0]?.timezone);
