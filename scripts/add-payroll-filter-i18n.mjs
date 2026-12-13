// Payroll.liq: filterFrom/filterTo/quickCurrentMonth/quickPrevMonth/quickClear
// (ancla: "refresh" dentro de liq, sangría-agnóstico).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    refresh: "Refrescar",
    filterFrom: "Desde",
    filterTo: "Hasta",
    quickCurrentMonth: "Mes actual",
    quickPrevMonth: "Mes anterior",
    quickClear: "Limpiar fechas",
  },
  en: {
    refresh: "Refresh",
    filterFrom: "From",
    filterTo: "To",
    quickCurrentMonth: "Current month",
    quickPrevMonth: "Previous month",
    quickClear: "Clear dates",
  },
  pt: {
    refresh: "Atualizar",
    filterFrom: "De",
    filterTo: "Até",
    quickCurrentMonth: "Mês atual",
    quickPrevMonth: "Mês anterior",
    quickClear: "Limpar datas",
  },
  ko: {
    refresh: "새로고침",
    filterFrom: "부터",
    filterTo: "까지",
    quickCurrentMonth: "이번 달",
    quickPrevMonth: "지난달",
    quickClear: "날짜 지우기",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.liq?.quickClear !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  // Ancla POR POSICIÓN: el "refresh" de Payroll.liq (dentro del bloque
  // "Payroll": { ... }), no el de otros namespaces con el mismo valor.
  const payStart = src.indexOf('"Payroll": {');
  if (payStart === -1) throw new Error(`${lang}: Payroll no encontrado`);
  const refreshIdx = src.indexOf(`"refresh": ${JSON.stringify(k.refresh)}`, payStart);
  if (refreshIdx === -1) throw new Error(`${lang}: ancla refresh no encontrada`);
  const lineEnd = src.indexOf("\n", refreshIdx) + 1;
  const lineStart = src.lastIndexOf("\n", refreshIdx) + 1;
  const indent = src.slice(lineStart, refreshIdx);
  const entries = [
    "filterFrom", "filterTo", "quickCurrentMonth", "quickPrevMonth", "quickClear",
  ];
  const inserts = entries
    .map((key, idx) => `\n${indent}"${key}": ${JSON.stringify(k[key])}${idx < entries.length - 1 ? "," : ""}`)
    .join("");
  src =
    src.slice(0, lineStart) +
    `${indent}"refresh": ${JSON.stringify(k.refresh)},\n` +
    inserts +
    "\n" +
    src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.quickClear !== k.quickClear) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok (filtro de fechas)`);
}
console.log("Listo.");
