// Claves faltantes en Payroll.loans: totalLoans / totalPayments / saldo
// (los tres totales del detalle). Se insertan tras "selectSpecialist"
// (última clave del objeto), sin depender de la sangría.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    selectSpecialist: "Selecciona una especialista para ver el detalle",
    totalLoans: "Total préstamos",
    totalPayments: "Total abonos",
    saldo: "SALDO global",
  },
  en: {
    selectSpecialist: "Select a specialist to see the detail",
    totalLoans: "Total loans",
    totalPayments: "Total payments",
    saldo: "GLOBAL balance",
  },
  pt: {
    selectSpecialist: "Selecione uma especialista para ver o detalhe",
    totalLoans: "Total empréstimos",
    totalPayments: "Total abonos",
    saldo: "SALDO global",
  },
  ko: {
    selectSpecialist: "상세를 보려면 전문가를 선택하세요",
    totalLoans: "대출 합계",
    totalPayments: "납부 합계",
    saldo: "전체 잔액",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.loans?.totalLoans !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const re = new RegExp(`\\n(\\s+)"selectSpecialist": ${JSON.stringify(k.selectSpecialist)}`);
  const match = src.match(re);
  if (!match) throw new Error(`${lang}: ancla no encontrada`);
  const indent = match[1];
  src = src.replace(
    re,
    `\n${indent}"selectSpecialist": ${JSON.stringify(k.selectSpecialist)},` +
      `\n${indent}"totalLoans": ${JSON.stringify(k.totalLoans)},` +
      `\n${indent}"totalPayments": ${JSON.stringify(k.totalPayments)},` +
      `\n${indent}"saldo": ${JSON.stringify(k.saldo)}`,
  );
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.loans.totalLoans !== k.totalLoans || check.Payroll.loans.saldo !== k.saldo) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (totalLoans / totalPayments / saldo)`);
}
console.log("Listo.");
