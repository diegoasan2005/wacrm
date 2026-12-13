// Dos claves adicionales de Payroll.liq (incluir sobrantes en borrador).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { anchor: '"manualAdded": "Línea agregada",', a: "Sobrantes disponibles para incluir", b: "Incluir" },
  en: { anchor: '"manualAdded": "Line added",', a: "Surplus available to include", b: "Include" },
  pt: { anchor: '"manualAdded": "Linha adicionada",', a: "Excedentes disponíveis para incluir", b: "Incluir" },
  ko: { anchor: '"manualAdded": "항목 추가됨",', a: "포함 가능한 잔여 항목", b: "포함" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.liq?.surplusAvailable !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  // Ancla sin depender de la sangría (el bloque de es.json quedó más
  // profundo tras la reparación textual).
  const re = /\n(\s+)"manualAdded": ("Línea agregada"|"Line added"|"Linha adicionada"|"항목 추가됨"),/;
  const match = src.match(re);
  if (!match) throw new Error(`${lang}: ancla no encontrada`);
  const indent = match[1];
  src = src.replace(
    re,
    `\n${indent}${k.anchor}\n${indent}"surplusAvailable": ${JSON.stringify(k.a)},\n${indent}"surplusInclude": ${JSON.stringify(k.b)},`,
  );
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.surplusInclude !== k.b) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.a}" / "${k.b}")`);
}
console.log("Listo.");
