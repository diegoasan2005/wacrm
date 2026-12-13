// Pista "Última cita" en el diálogo de citas (solo admin+):
//  Agenda.dialog.lastVisitPrefix
import { readFileSync, writeFileSync } from "node:fs";

const data = {
  es: { anchor: "Crear nuevo cliente", key: "Última cita:" },
  en: { anchor: "Create new client", key: "Last appointment:" },
  pt: { anchor: "Criar novo cliente", key: "Última visita:" },
  ko: { anchor: "새 고객 만들기", key: "마지막 예약:" },
};

for (const [lang, k] of Object.entries(data)) {
  const path = `messages/${lang}.json`;
  const before = JSON.parse(readFileSync(path, "utf8"));
  if (before.Agenda?.dialog?.lastVisitPrefix !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const anchor = `\n      "createNewContact": ${JSON.stringify(k.anchor)},`;
  const found = src.split(anchor).length - 1;
  if (found !== 1) throw new Error(`${lang}: ancla x${found} (esperado 1)`);
  src = src.replace(
    anchor,
    `\n      "createNewContact": ${JSON.stringify(k.anchor)},\n      "lastVisitPrefix": ${JSON.stringify(k.key)},`,
  );
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Agenda.dialog.lastVisitPrefix !== k.key) {
    throw new Error(`${lang}: verificación de posición falló`);
  }
  console.log(`${lang}: ok ("${k.key}")`);
}
console.log("Listo.");
