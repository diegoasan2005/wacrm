// Claves del campo Valor del servicio (Agenda.dialog) ×4. Ancla:
// outOfHoursConfirm dentro de Agenda.dialog, sangría-agnóstico.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    outOfHours: "Esta cita quedó entre las 10 p. m. y las 5 a. m. — ¿seguro que es la hora correcta? Revisa AM/PM.",
    label: "Valor del servicio",
    required: "El valor del servicio es obligatorio cuando la cita está CONFIRMADA o LLEGA TARDE",
    hint: "Control de lo que se le pagará a la especialista por este servicio.",
  },
  en: {
    outOfHours: "This appointment falls between 10 p. m. and 5 a. m. — is that really the right time? Check AM/PM.",
    label: "Service value",
    required: "Service value is required when the appointment is CONFIRMADA or ARRIVED LATE",
    hint: "Tracks what the specialist will be paid for this service.",
  },
  pt: {
    outOfHours: "Este atendimento ficou entre as 22 h e as 5 h — tem certeza de que é o horário certo? Confira AM/PM.",
    label: "Valor do serviço",
    required: "O valor do serviço é obrigatório quando o atendimento está CONFIRMADA ou LLEGA TARDE",
    hint: "Controle do que será pago à especialista por este serviço.",
  },
  ko: {
    outOfHours: "이 예약은 밤 10시부터 새벽 5시 사이입니다 — 시간이 맞습니까? AM/PM을 확인하세요.",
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
  const anchor = `"outOfHoursConfirm": ${JSON.stringify(k.outOfHours)},`;
  const anchorIdx = src.indexOf(anchor);
  if (anchorIdx === -1) throw new Error(`${lang}: ancla outOfHoursConfirm no encontrada`);
  const lineEnd = src.indexOf("\n", anchorIdx) + 1;
  const lineStart = src.lastIndexOf("\n", anchorIdx) + 1;
  const indent = src.slice(lineStart, anchorIdx).match(/^(\s+)/)?.[1] ?? "        ";
  const entries = [
    ["chargedValueLabel", k.label],
    ["chargedValueRequired", k.required],
    ["chargedValueHint", k.hint],
  ];
  const inserts = entries
    .map(([key, value], idx) => `\n${indent}"${key}": ${JSON.stringify(value)}${idx < entries.length - 1 ? "," : ""}`)
    .join("");
  src = src.slice(0, lineEnd) + inserts + "\n" + src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.Agenda.dialog.chargedValueLabel !== k.label ||
    check.Agenda.dialog.chargedValueHint !== k.hint
  ) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (Valor del servicio)`);
}
console.log("Listo.");
