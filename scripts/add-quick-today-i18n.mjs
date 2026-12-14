// quickToday "Hoy" ×4 — POSICIONAL: dentro de AgendaDetalle y de
// Payroll.loans respectivamente (quickCurrentMonth existe en ambos
// y también en Payroll.liq — el ancla por valor colisiona).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: { current: "Mes actual", today: "Hoy" },
  en: { current: "Current month", today: "Today" },
  pt: { current: "Mês atual", today: "Hoje" },
  ko: { current: "이번 달", today: "오늘" },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  let src = readFileSync(path, "utf8");
  let added = [];

  const insertAfter = (startIdx, anchor) => {
    const at = src.indexOf(anchor, startIdx);
    if (at === -1) throw new Error(`${lang}: ancla no encontrada (${anchor.slice(0, 40)})`);
    const lineEnd = src.indexOf("\n", at) + 1;
    src = src.slice(0, lineEnd) + `      "quickToday": ${JSON.stringify(k.today)},\n` + src.slice(lineEnd);
    added.push(anchor.slice(2, 30));
  };

  // 1. AgendaDetalle.quickToday (posicional tras el bloque AgendaDetalle)
  const detStart = src.indexOf('"AgendaDetalle": {');
  if (detStart === -1) throw new Error(`${lang}: AgendaDetalle no encontrado`);
  const detAnchor = `"quickCurrentMonth": ${JSON.stringify(k.current)},`;
  if (src.indexOf(detAnchor, detStart) === -1) throw new Error(`${lang}: quickCurrentMonth no está en AgendaDetalle`);
  insertAfter(detStart, detAnchor);

  // 2. Payroll.loans.quickToday (posicional tras "loans": { dentro de Payroll)
  const payStart = src.indexOf('"Payroll": {');
  if (payStart === -1) throw new Error(`${lang}: Payroll no encontrado`);
  const loansStart = src.indexOf('"loans": {', payStart);
  if (loansStart === -1) throw new Error(`${lang}: loans no encontrado`);
  const loansAnchor = `"quickCurrentMonth": ${JSON.stringify(k.current)},`;
  if (src.indexOf(loansAnchor, loansStart) === -1) throw new Error(`${lang}: quickCurrentMonth no está en loans`);
  insertAfter(loansStart, loansAnchor);

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.AgendaDetalle.quickToday !== k.today || check.Payroll.loans.quickToday !== k.today) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (AgendaDetalle.quickToday + Payroll.loans.quickToday)`);
}
console.log("Listo.");
