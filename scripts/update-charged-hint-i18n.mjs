// Nuevos textos de chargedValueHint ×4 ("Valor cobrado al cliente").
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: "Valor cobrado al cliente",
  en: "Value charged to the client",
  pt: "Valor cobrado do cliente",
  ko: "고객에게 청구된 금액",
};

for (const [lang, hint] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  const old = parsed.Agenda?.dialog?.chargedValueHint;
  if (old === undefined) throw new Error(`${lang}: chargedValueHint no existe`);
  if (old === hint) {
    console.log(`${lang}: ya actualizado, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const anchor = `"chargedValueHint": ${JSON.stringify(old)}`;
  if (src.split(anchor).length - 1 !== 1) throw new Error(`${lang}: ancla x${src.split(anchor).length - 1}`);
  src = src.replace(anchor, `"chargedValueHint": ${JSON.stringify(hint)}`);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Agenda.dialog.chargedValueHint !== hint) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${hint}")`);
}
console.log("Listo.");
