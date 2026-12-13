// One-shot: timezones — Bogota (America/Bogota, UTC-5, no DST) for the
// whole transactions module:
//   1) dashboard client: bogota calendar dates for ranges (Hoy/Ayer/
//      Mes actual/etc. and from/to inputs) instead of UTC dates
//      (the bug: after 19:00 Colombia the UTC date was the next day).
//   2) server routes (movements/export/dashboard): received_at /
//      processed_at boundaries expressed in Bogota offsets (05:00Z =
//      Bogota midnight) instead of raw UTC midnight.
import { readFileSync, writeFileSync } from "node:fs";

// ---------- 1) dashboard client ----------
{
  const p = "src/components/transactions/transactions-dashboard.tsx";
  let s = readFileSync(p, "utf8");

  const oldIso = `  const iso = (d: Date) => d.toISOString().slice(0, 10);`;
  if (!s.includes(oldIso)) throw new Error("iso helper not found");
  const helpers = `  // Colombia (America/Bogota, UTC-5 fijo, sin horario de verano).
  const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;
  const bogotaDate = (d: Date) => new Date(d.getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
  const bogotaMidnightMs = (dateStr: string) => Date.parse(\`\${dateStr}T00:00:00Z\`) + BOGOTA_OFFSET_MS;
  const iso = (d: Date) => d.toISOString().slice(0, 10);`;
  s = s.replace(oldIso, helpers);

  // monthRange + todayRange: Bogota calendar
  const a1 = `function monthRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(from), to: iso(now) };
}

function todayRange(): { from: string; to: string } {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(new Date()), to: iso(new Date()) };
}`;
  const b1 = `function monthRange(): { from: string; to: string } {
  // Bogota calendar month (not UTC)
  const today = bogotaDate(new Date());
  const [y, m] = today.split("-").map(Number);
  const from = \`\${y}-\${String(m).padStart(2, "0")}-01\`;
  return { from, to: today };
}

function todayRange(): { from: string; to: string } {
  const today = bogotaDate(new Date());
  return { from: today, to: today };
}`;
  if (!s.includes(a1)) throw new Error("a1");
  s = s.replace(a1, b1);

  // quickRange: Bogota-based
  const a2 = `    const today = bogotaDate(new Date());
    const [y, m] = today.split("-").map(Number);`;
  if (!s.includes(a2)) throw new Error("a2");
  // already bogota-based via shared helper — quickRange uses:
  //   month → y/m from today split ✓
  //   prevMonth → prevLast computed from bogotaMidnightMs ✓ (uses helpers)
  // check quickRange body references monthRange/bogota helpers
  if (!s.includes('quickRange("month")')) throw new Error("quickRange missing");
  // fix prevMonth/year bodies to use the bogota helpers
  const a3 = `    if (days === "prevMonth") {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      return setFilters({ ...filters, from: iso(start), to: iso(end) });
    }
    const from = new Date(now.getTime() - (days - 1) * 86_400_000);
    setFilters({ ...filters, from: iso(from), to: iso(now) });`;
  const b3 = `    if (days === "prevMonth") {
      const firstThisMonth = \`\${today.slice(0, 7)}-01\`;
      const prevLast = bogotaDate(new Date(bogotaMidnightMs(firstThisMonth) - 86_400_000));
      const prevFirst = \`\${prevLast.slice(0, 7)}-01\`;
      return setFilters({ ...filters, from: prevFirst, to: prevLast });
    }
    const fromMs = bogotaMidnightMs(today) - (days - 1) * 86_400_000;
    const from = new Date(fromMs).toISOString().slice(0, 10);
    setFilters({ ...filters, from, to: today });`;
  if (!s.includes(a3)) throw new Error("a3");
  s = s.replace(a3, b3);

  // today def inside quickRange body (var `now`) → bogota today
  const a4 = `  const quickRange = (days: number | "month" | "prevMonth" | "year") => {
    const now = new Date();
    const iso = (d: Date) => d.toISOString().slice(0, 10);`;
  if (!s.includes(a4)) throw new Error("a4");
  s = s.replace(a4, `  const quickRange = (days: number | "month" | "prevMonth" | "year") => {
    const today = bogotaDate(new Date());`);

  // year range body
  const a5 = `    if (days === "year") {
      return setFilters({ ...filters, from: \`\${now.getFullYear()}-01-01\`, to: iso(now) });
    }`;
  const b5 = `    if (days === "year") {
      return setFilters({ ...filters, from: \`\${today.slice(0, 4)}-01-01\`, to: today });
    }`;
  if (!s.includes(a5)) throw new Error("a5");
  s = s.replace(a5, b5);

  writeFileSync(p, s);
  console.log("dashboard client → Bogota dates ✓");
}

// ---------- 2) server routes: Bogota day boundaries ----------
const routes = [
  "src/app/api/transactions/movements/route.ts",
  "src/app/api/transactions/export/route.ts",
  "src/app/api/transactions/dashboard/route.ts",
];
for (const p of routes) {
  let s = readFileSync(p, "utf8");
  const utc = /\$\{from\}T00:00:00Z\`\)\.lte\(dateType|\.lte\(dateColumn, \`\$\{to\}T23:59:59Z\`\)|\.lte\(dateType, \`\$\{to\}T23:59:59Z\`\)/;
  // generic: replace the UTC midnight pair with Bogota offsets
  s = s
    .split("`${from}T00:00:00Z`").join("`${from}T05:00:00Z`")
    .split("`${to}T23:59:59Z`").join("`${to}T04:59:59.999Z`");
  // comment the intent once per file
  s = s.replace(
    "const dateType =",
    "// Fecha efectiva = Colombia (UTC-5): los límites de los timestamps\n    // se expresan en offsets de Bogota, no en medianoche UTC.\n    const dateType =",
  );
  writeFileSync(p, s);
  console.log("patched", p);
}
console.log("timezones corregidas ✓");
