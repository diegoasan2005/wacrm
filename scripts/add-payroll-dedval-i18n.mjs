// Payroll.liq.deductionValueLabel — control de valor parcial por
// deducción. Ancla: chipPendingNoPay (última clave de liq, sin coma
// → hereda coma).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { chip: "PENDIENTE — no suma", label: "Valor a abonar" },
  en: { chip: "PENDING — no pay", label: "Amount to pay" },
  pt: { chip: "PENDENTE — não soma", label: "Valor a abonar" },
  ko: { chip: "PENDING — 미포함", label: "납부할 금액" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.liq?.deductionValueLabel !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const keyIdx = src.indexOf(`"chipPendingNoPay": ${JSON.stringify(k.chip)}`);
  if (keyIdx === -1) throw new Error(`${lang}: ancla chipPendingNoPay no encontrada`);
  const lineEnd = src.indexOf("\n", keyIdx) + 1;
  const lineStart = src.lastIndexOf("\n", keyIdx) + 1;
  const indent = src.slice(lineStart, keyIdx);
  src =
    src.slice(0, lineStart) +
    `${indent}"chipPendingNoPay": ${JSON.stringify(k.chip)},\n` +
    `${indent}"deductionValueLabel": ${JSON.stringify(k.label)}` +
    "\n" +
    src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.deductionValueLabel !== k.label) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.label}")`);
}
console.log("Listo.");
