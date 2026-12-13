// Claves del paginador de Payroll.loans (tras detailSuffix, última
// clave — hereda la coma).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    detailSuffix: "Préstamos y abonos",
    prev: "Anterior",
    next: "Siguiente",
    pageOf: "Página {page} de {pages}",
    perPage: "Por página",
    all: "Todos",
  },
  en: {
    detailSuffix: "Loans and payments",
    prev: "Previous",
    next: "Next",
    pageOf: "Page {page} of {pages}",
    perPage: "Per page",
    all: "All",
  },
  pt: {
    detailSuffix: "Empréstimos e abonos",
    prev: "Anterior",
    next: "Próxima",
    pageOf: "Página {page} de {pages}",
    perPage: "Por página",
    all: "Todos",
  },
  ko: {
    detailSuffix: "대출 및 납부",
    prev: "이전",
    next: "다음",
    pageOf: "{page} / {pages} 페이지",
    perPage: "페이지당",
    all: "전체",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.loans?.prev !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const keyIdx = src.indexOf(`"detailSuffix": ${JSON.stringify(k.detailSuffix)}`);
  if (keyIdx === -1) throw new Error(`${lang}: ancla detailSuffix no encontrada`);
  // detailSuffix era la última clave: hereda la coma.
  src = src.slice(0, keyIdx) + `"detailSuffix": ${JSON.stringify(k.detailSuffix)},` + src.slice(keyIdx + `"detailSuffix": ${JSON.stringify(k.detailSuffix)}`.length);
  const lineEnd = src.indexOf("\n", keyIdx) + 1;
  const lineStart = src.lastIndexOf("\n", keyIdx) + 1;
  const indent = src.slice(lineStart, keyIdx);
  const keys = ["prev", "next", "pageOf", "perPage", "all"];
  const inserts = keys
    .map((key, idx) => `${indent}"${key}": ${JSON.stringify(k[key])}${idx < keys.length - 1 ? "," : ""}`)
    .join("\n");
  src = src.slice(0, lineEnd) + inserts + "\n" + src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.loans.prev !== k.prev || check.Payroll.loans.all !== k.all) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (paginador)`);
}
console.log("Listo.");
