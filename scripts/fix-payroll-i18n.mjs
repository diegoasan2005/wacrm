// Repara es.json: el bloque Payroll se insertó como objeto anónimo
// (sin la clave "Payroll"). La reparación es textual: la línea `{`
// del wrapper se convierte en la clave `  "Payroll": {` y el cierre
// del wrapper pasa a ser el cierre de "Payroll" (json válido).
import { readFileSync, writeFileSync } from "node:fs";

const path = "messages/es.json";
let src = readFileSync(path, "utf8");
// Paso 1 (si falta): relabel del wrapper.
const anchor = "  },\n{\n    \"Payroll\": {";
if (src.split(anchor).length - 1 === 1) {
  src = src.replace(anchor, "  },\n  \"Payroll\": {");
}
// Paso 2: colapsar el cierre duplicado del wrapper.
const dup = "\n    }\n  },\n  \"AgendaHistory\": {";
if (src.split(dup).length - 1 !== 1) throw new Error(`duplicado x${src.split(dup).length - 1}`);
src = src.replace(dup, "\n  },\n  \"AgendaHistory\": {");
writeFileSync(path, src);
const check = JSON.parse(readFileSync(path, "utf8"));
if (!check.Payroll || check.Payroll.liq.title !== "Liquidaciones") {
  throw new Error("verificación falló");
}
console.log("es.json reparado y validado");
