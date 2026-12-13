// Payroll.loans.detailSuffix — texto junto al badge de nombre.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { reactivated: "Registro reactivado", suffix: "Préstamos y abonos" },
  en: { reactivated: "Record reactivated", suffix: "Loans and payments" },
  pt: { reactivated: "Registro reativado", suffix: "Empréstimos e abonos" },
  ko: { reactivated: "기록이 재활성화되었습니다", suffix: "대출 및 납부" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.loans?.detailSuffix !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const re = new RegExp(`\\n(\\s+)"reactivated": ${JSON.stringify(k.reactivated)}`);
  const match = src.match(re);
  if (!match) throw new Error(`${lang}: ancla no encontrada`);
  const indent = match[1];
  src = src.replace(
    re,
    `\n${indent}"reactivated": ${JSON.stringify(k.reactivated)},\n${indent}"detailSuffix": ${JSON.stringify(k.suffix)}`,
  );
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.loans.detailSuffix !== k.suffix) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.suffix}")`);
}
console.log("Listo.");
