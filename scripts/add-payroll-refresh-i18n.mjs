// Payroll.liq.refresh — botón de refrescar el detalle (borrador vivo:
// incorpora citas nuevas del rango). Se inserta tras colNet (última
// clave de liq), sangría-agnóstico.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { colNet: "Total a pagar", refresh: "Refrescar" },
  en: { colNet: "Total to pay", refresh: "Refresh" },
  pt: { colNet: "Total a pagar", refresh: "Atualizar" },
  ko: { colNet: "지급 총액", refresh: "새로고침" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.liq?.refresh !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const re = new RegExp(`\\n(\\s+)"colNet": ${JSON.stringify(k.colNet)}`);
  const match = src.match(re);
  if (!match) throw new Error(`${lang}: ancla no encontrada`);
  const indent = match[1];
  src = src.replace(
    re,
    `\n${indent}"colNet": ${JSON.stringify(k.colNet)},\n${indent}"refresh": ${JSON.stringify(k.refresh)}`,
  );
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.refresh !== k.refresh) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.refresh}")`);
}
console.log("Listo.");
