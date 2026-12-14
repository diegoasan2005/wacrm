// Completa KO: quick* faltantes en Payroll.loans y objeto statuses
// en AgendaDetalle. POSICIONAL por bloques (sin anclas por valor).
import { readFileSync, writeFileSync } from "node:fs";

// --- 1. Payroll.loans: quick* tras la primera clave del bloque ---
const loansPath = "messages/ko.json";
let ko = readFileSync(loansPath, "utf8");
const payStart = ko.indexOf('"Payroll": {');
if (payStart === -1) throw new Error("Payroll no encontrado");
const loansStart = ko.indexOf('"loans": {', payStart);
if (loansStart === -1) throw new Error("loans no encontrado");
if (ko.slice(loansStart).includes('"quickCurrentMonth"')) {
  console.log("ko: loans ya tiene quick*");
} else {
  const insert =
    `      "quickCurrentMonth": "이번 달",\n` +
    `      "quickToday": "오늘",\n` +
    `      "quickPrevMonth": "지난달",\n`;
  const firstKeyIdx = ko.indexOf("{", loansStart) + 1;
  ko = ko.slice(0, firstKeyIdx) + "\n" + insert + ko.slice(firstKeyIdx);
  writeFileSync(loansPath, ko);
  console.log("ko: loans quick* insertados");
}

// --- 2. AgendaDetalle: objeto statuses tras "empty" del bloque ---
const detStart = ko.indexOf('"AgendaDetalle": {');
if (detStart === -1) throw new Error("AgendaDetalle no encontrado");
if (ko.slice(detStart).indexOf('"statuses": {') !== -1) {
  console.log("ko: AgendaDetalle ya tiene statuses");
} else {
  const emptyIdx = ko.indexOf('"empty":', detStart);
  if (emptyIdx === -1) throw new Error("empty no encontrado");
  const lineStart = ko.lastIndexOf("\n", emptyIdx) + 1;
  const lineEnd = ko.indexOf("\n", emptyIdx) + 1;
  const indent = ko.slice(lineStart, emptyIdx).match(/^(\s+)/)?.[1] ?? "    ";
  const statuses =
    `${indent}"statuses": {\n` +
    `      "pendiente": "대기",\n` +
    `      "confirmada": "확정",\n` +
    `      "llegaTarde": "지각 도착",\n` +
    `      "noLlega": "불참",\n` +
    `      "cancelada": "취소"\n` +
    `${indent}},\n`;
  ko = ko.slice(0, lineStart) + statuses + ko.slice(lineEnd);
  writeFileSync(loansPath, ko);
  console.log("ko: statuses insertados");
}

// --- Validación ---
const j = JSON.parse(readFileSync(loansPath, "utf8"));
console.log(
  "KO — loans.cur:", j.Payroll.loans.quickCurrentMonth,
  "| loans.today:", j.Payroll.loans.quickToday,
  "| loans.prev:", j.Payroll.loans.quickPrevMonth,
  "| AgendaDetalle.statuses.confirmada:", j.AgendaDetalle.statuses?.confirmada
);
