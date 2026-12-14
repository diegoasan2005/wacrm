// statPending ×4 (AgendaDetalle) — tarjeta de pendientes del rango.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { statPending: "Pendientes" },
  en: { statPending: "Pending" },
  pt: { statPending: "Pendentes" },
  ko: { statPending: "대기" },
};

for (const [lang, v] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.AgendaDetalle?.statPending !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const anchor = `"statClients": ${JSON.stringify(parsed.AgendaDetalle.statClients)},`;
  if (src.split(anchor).length - 1 !== 1) throw new Error(`${lang}: ancla statClients x${src.split(anchor).length - 1}`);
  src = src.replace(anchor, `${anchor}\n      "statPending": ${JSON.stringify(v.statPending)},`);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.AgendaDetalle.statPending !== v.statPending) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${v.statPending}")`);
}
console.log("Listo.");
