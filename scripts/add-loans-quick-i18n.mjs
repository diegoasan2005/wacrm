// Payroll.loans: agrega los quick* que le faltaban al bloque
// (quickCurrentMonth / quickToday / quickPrevMonth — "Mes actual"
// y "Mes anterior" mostraban la clave cruda en Préstamos).
// Posicional: al inicio del bloque "loans" dentro de Payroll.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    first: '"title": "Préstamos"',
    quickCurrentMonth: "Mes actual",
    quickToday: "Hoy",
    quickPrevMonth: "Mes anterior",
  },
  en: {
    first: '"title": "Loans"',
    quickCurrentMonth: "Current month",
    quickToday: "Today",
    quickPrevMonth: "Previous month",
  },
  pt: {
    first: '"title": "Empréstimos"',
    quickCurrentMonth: "Mês atual",
    quickToday: "Hoje",
    quickPrevMonth: "Mês anterior",
  },
  ko: {
    first: '"title": "대출"',
    quickCurrentMonth: "이번 달",
    quickToday: "오늘",
    quickPrevMonth: "지난달",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  let src = readFileSync(path, "utf8");
  if (src.includes('"quickToday"')) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  if (src.split('"quickToday"').length - 1 > 0) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  const payStart = src.indexOf('"Payroll": {');
  if (payStart === -1) throw new Error(`${lang}: Payroll no encontrado`);
  const loansStart = src.indexOf('"loans": {', payStart);
  if (loansStart === -1) throw new Error(`${lang}: loans no encontrado`);
  const firstKeyIdx = src.indexOf(k.first, loansStart);
  if (firstKeyIdx === -1) throw new Error(`${lang}: ancla ${k.first} no encontrada en loans`);
  const lineStart = src.lastIndexOf("\n", firstKeyIdx) + 1;
  const indent = src.slice(lineStart, firstKeyIdx).match(/^(\s+)/)?.[1] ?? "        ";
  const insert =
    `${indent}"quickCurrentMonth": ${JSON.stringify(k.quickCurrentMonth)},\n` +
    `${indent}"quickToday": ${JSON.stringify(k.quickToday)},\n` +
    `${indent}"quickPrevMonth": ${JSON.stringify(k.quickPrevMonth)},\n`;
  src = src.slice(0, lineStart) + insert + src.slice(lineStart);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.loans.quickCurrentMonth !== k.quickCurrentMonth || check.Payroll.loans.quickToday !== k.today) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (loans.quick*)`);
}
console.log("Listo.");
