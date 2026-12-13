// Payroll.liq.chipPendingNoPay — badge de citas PENDIENTE pasadas en
// la liquidación (control, no suman valor). Ancla posicional: el
// "refresh" del bloque Payroll.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { quickClear: "Limpiar fechas", chip: "PENDIENTE — no suma" },
  en: { quickClear: "Clear dates", chip: "PENDING — no pay" },
  pt: { quickClear: "Limpar datas", chip: "PENDENTE — não soma" },
  ko: { quickClear: "날짜 지우기", chip: "PENDING — 미포함" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.liq?.chipPendingNoPay !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  // Ancla: quickClear (última clave de liq, sin coma → hereda coma).
  const keyIdx = src.indexOf(`"quickClear": ${JSON.stringify(k.quickClear)}`);
  if (keyIdx === -1) throw new Error(`${lang}: ancla quickClear no encontrada`);
  const lineEnd = src.indexOf("\n", keyIdx) + 1;
  const lineStart = src.lastIndexOf("\n", keyIdx) + 1;
  const indent = src.slice(lineStart, keyIdx);
  src =
    src.slice(0, lineStart) +
    `${indent}"quickClear": ${JSON.stringify(k.quickClear)},\n` +
    `${indent}"chipPendingNoPay": ${JSON.stringify(k.chip)}` +
    "\n" +
    src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.chipPendingNoPay !== k.chip) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.chip}")`);
}
console.log("Listo.");
