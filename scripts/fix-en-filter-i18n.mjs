// Repara en.json (inserción caída en un namespace ajeno) e inserta
// las claves del filtro en Payroll.liq por posición (dentro del
// bloque "Payroll": { ... }).
import { readFileSync, writeFileSync } from "node:fs";

const k = {
  refresh: "Refresh",
  filterFrom: "From",
  filterTo: "To",
  quickCurrentMonth: "Current month",
  quickPrevMonth: "Previous month",
  quickClear: "Clear dates",
};
const path = "messages/en.json";
let src = readFileSync(path, "utf8");

// 1. Quitar las 5 claves mal ubicadas del namespace ajeno.
const foreign = `      "refresh": "Refresh",\n      "filterFrom": "From",\n      "filterTo": "To",\n      "quickCurrentMonth": "Current month",\n      "quickPrevMonth": "Previous month",\n      "quickClear": "Clear dates",`;
if (src.split(foreign).length - 1 === 1) {
  src = src.replace(foreign, `      "refresh": "Refresh",`);
  console.log("en: claves mal ubicadas removidas");
}

// 2. Insertar en Payroll.liq por posición (su "refresh" es la última
// clave del objeto liq → hereda la coma).
const payStart = src.indexOf('"Payroll": {');
if (payStart === -1) throw new Error("Payroll no encontrado");
const refreshIdx = src.indexOf(`"refresh": "Refresh"`, payStart);
if (refreshIdx === -1) throw new Error("refresh de Payroll.liq no encontrado");
const lineEnd = src.indexOf("\n", refreshIdx) + 1;
const lineStart = src.lastIndexOf("\n", refreshIdx) + 1;
const indent = src.slice(lineStart, refreshIdx);
const entries = ["filterFrom", "filterTo", "quickCurrentMonth", "quickPrevMonth", "quickClear"];
const inserts = entries
  .map((key, idx) => `${indent}"${key}": ${JSON.stringify(k[key])}${idx < entries.length - 1 ? "," : ""}`)
  .join("\n");
src =
  src.slice(0, lineStart) +
  `${indent}"refresh": ${JSON.stringify(k.refresh)},\n` +
  inserts +
  "\n" +
  src.slice(lineEnd);

writeFileSync(path, src);
const check = JSON.parse(readFileSync(path, "utf8"));
if (check.Payroll.liq.quickClear !== k.quickClear) throw new Error("verificación falló");
// El namespace ajeno debe seguir intacto:
if (check.Payroll.liq.refresh !== "Refresh") throw new Error("liq.refresh roto");
console.log("en: reparado + filtro insertado en Payroll.liq ✓");
