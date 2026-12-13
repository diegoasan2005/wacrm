// Encabezados de la tabla de lista de Liquidaciones que faltaban:
// colSpecialist / colPeriod / colServices / colPct / colCommission /
// colDeductions / colNet (tras liq.empty, sangría-agnóstico).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    empty: "Sin liquidaciones con estos filtros",
    cols: { colSpecialist: "Especialista", colPeriod: "Período", colServices: "Vlr servicios", colPct: "% Com.", colCommission: "Comisión", colDeductions: "Deducciones", colNet: "Total a pagar" },
  },
  en: {
    empty: "No liquidations with these filters",
    cols: { colSpecialist: "Specialist", colPeriod: "Period", colServices: "Services value", colPct: "Comm. %", colCommission: "Commission", colDeductions: "Deductions", colNet: "Total to pay" },
  },
  pt: {
    empty: "Sem liquidações com esses filtros",
    cols: { colSpecialist: "Especialista", colPeriod: "Período", colServices: "Vlr serviços", colPct: "% Com.", colCommission: "Comissão", colDeductions: "Deduções", colNet: "Total a pagar" },
  },
  ko: {
    empty: "해당 필터의 정산이 없습니다",
    cols: { colSpecialist: "전문가", colPeriod: "기간", colServices: "서비스 금액", colPct: "수수료율", colCommission: "수수료", colDeductions: "공제", colNet: "지급 총액" },
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  let src = readFileSync(path, "utf8");
  const parsed = JSON.parse(src);
  if (parsed.Payroll?.liq?.colSpecialist !== undefined) {
    console.log(`${lang}: ya existen, se omiten`);
    continue;
  }
  const re = new RegExp(`\\n(\\s+)"empty": ${JSON.stringify(k.empty)}`);
  const match = src.match(re);
  if (!match) throw new Error(`${lang}: ancla liq.empty no encontrada`);
  const indent = match[1];
  // Comas solo ENTRE claves — la última no lleva (el ancla "empty"
  // era la última clave del objeto y hereda el cierre sin coma).
  const entries = Object.entries(k.cols);
  const inserts = entries
    .map(([key, value], idx) => `\n${indent}"${key}": ${JSON.stringify(value)}${idx < entries.length - 1 ? "," : ""}`)
    .join("");
  src = src.replace(re, `\n${indent}"empty": ${JSON.stringify(k.empty)},${inserts}`);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  for (const [key, value] of Object.entries(k.cols)) {
    if (check.Payroll.liq[key] !== value) throw new Error(`${lang}: verificación falló (${key})`);
  }
  console.log(`${lang}: ok (7 encabezados de la tabla de lista)`);
}
console.log("Listo.");
