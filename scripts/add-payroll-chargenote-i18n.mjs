// Payroll.liq.chargedValueNote — referencia del cobro registrado en
// la cita, bajo el nombre del servicio. Ancla: liq.refresh (última
// clave de liq), sangría-agnóstico.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { refresh: "Refrescar", note: "cobrado: {value}" },
  en: { refresh: "Refresh", note: "charged: {value}" },
  pt: { refresh: "Atualizar", note: "cobrado: {value}" },
  ko: { refresh: "새로고침", note: "청구: {value}" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.liq?.chargedValueNote !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const payStart = src.indexOf('"Payroll": {');
  if (payStart === -1) throw new Error(`${lang}: Payroll no encontrado`);
  const refreshIdx = src.indexOf(`"refresh": ${JSON.stringify(k.refresh)}`, payStart);
  if (refreshIdx === -1) throw new Error(`${lang}: ancla refresh no encontrada`);
  const lineEnd = src.indexOf("\n", refreshIdx) + 1;
  const lineStart = src.lastIndexOf("\n", refreshIdx) + 1;
  const indent = src.slice(lineStart, refreshIdx).match(/^(\s+)/)?.[1] ?? "      ";
  // "refresh" era la última clave de liq: hereda la coma.
  src =
    src.slice(0, lineStart) +
    `${indent}"refresh": ${JSON.stringify(k.refresh)},\n` +
    `${indent}"chargedValueNote": ${JSON.stringify(k.note)}` +
    "\n" +
    src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.chargedValueNote !== k.note) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.note}")`);
}
console.log("Listo.");
