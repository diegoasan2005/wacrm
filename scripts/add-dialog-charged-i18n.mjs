// Inserta chargedValueLabel/Required/Hint en Agenda.dialog de pt/ko
// (los que faltan) tras outOfHoursConfirm, heredando su sangría.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  pt: {
    label: "Valor do serviço",
    required: "O valor do serviço é obrigatório quando o atendimento está CONFIRMADA ou LLEGA TARDE",
    hint: "Controle do que será pago à especialista por este serviço.",
  },
  ko: {
    label: "서비스 금액",
    required: "CONFIRMADA 또는 LLEGA TARDE 상태에서는 서비스 금액이 필수입니다",
    hint: "이 서비스에 대해 전문가에게 지급될 금액을 관리합니다.",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Agenda?.dialog?.chargedValueLabel !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  const payStart = src.indexOf('"Payroll": {');
  const oohIdx = src.indexOf('"outOfHoursConfirm":', payStart === -1 ? 0 : payStart - 200);
  // Buscar DENTRO del bloque Agenda.dialog (no Payroll ni otros):
  const dlgStart = src.indexOf('"dialog": {', src.indexOf('"Agenda": {'));
  const dlgOoh = src.indexOf('"outOfHoursConfirm":', dlgStart);
  if (dlgOoh === -1) throw new Error(`${lang}: ancla no encontrada`);
  const lineEnd = src.indexOf("\n", dlgOoh) + 1;
  const lineStart = src.lastIndexOf("\n", dlgOoh) + 1;
  const indent = src.slice(lineStart, dlgOoh).match(/^(\s+)/)?.[1] ?? "        ";
  // outOfHoursConfirm es la primera clave del dialog: ya lleva coma.
  const entries = [
    "chargedValueLabel", "chargedValueRequired", "chargedValueHint",
  ];
  const inserts = entries
    .map((key, idx) => `\n${indent}"${key}": ${JSON.stringify(k[key])}${idx < entries.length - 1 ? "," : ""}`)
    .join("");
  src = src.slice(0, lineEnd) + inserts + "\n" + src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Agenda.dialog.chargedValueLabel !== k.label) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok ("${k.label}")`);
}
console.log("Listo.");
