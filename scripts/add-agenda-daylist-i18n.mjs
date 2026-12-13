// Claves i18n:
//  1. Agenda.dialog.outOfHoursConfirm (confirmación madrugada)
//  2. Agenda.dayList.* (panel Citas del día)
// Inserta "dayList" como PRIMERA clave del namespace "Agenda"
// (posición: tras `"Agenda": {`) y outOfHoursConfirm al inicio de
// Agenda.dialog (tras la llave de apertura).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    outOfHours: "Esta cita quedó entre las 10 p. m. y las 5 a. m. — ¿seguro que es la hora correcta? Revisa AM/PM.",
    dayList: {
      button: "Citas del día",
      title: "Citas del día",
      empty: "Sin citas este día",
      colTime: "Hora",
      colClient: "Cliente",
      colSpecialist: "Especialista",
      colService: "Servicio",
      colStatus: "Estado",
      open: "Abrir",
    },
  },
  en: {
    outOfHours: "This appointment falls between 10 p. m. and 5 a. m. — is that really the right time? Check AM/PM.",
    dayList: {
      button: "Day appointments",
      title: "Day appointments",
      empty: "No appointments this day",
      colTime: "Time",
      colClient: "Client",
      colSpecialist: "Specialist",
      colService: "Service",
      colStatus: "Status",
      open: "Open",
    },
  },
  pt: {
    outOfHours: "Este atendimento ficou entre as 22 h e as 5 h — tem certeza de que é o horário certo? Confira AM/PM.",
    dayList: {
      button: "Atendimentos do dia",
      title: "Atendimentos do dia",
      empty: "Sem atendimentos neste dia",
      colTime: "Hora",
      colClient: "Cliente",
      colSpecialist: "Especialista",
      colService: "Serviço",
      colStatus: "Estado",
      open: "Abrir",
    },
  },
  ko: {
    outOfHours: "이 예약은 밤 10시부터 새벽 5시 사이입니다 — 시간이 맞습니까? AM/PM을 확인하세요.",
    dayList: {
      button: "당일 예약",
      title: "당일 예약",
      empty: "이 날짜에 예약이 없습니다",
      colTime: "시간",
      colClient: "고객",
      colSpecialist: "전문가",
      colService: "서비스",
      colStatus: "상태",
      open: "열기",
    },
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Agenda?.dayList !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");

  // 1. Agenda.dayList como PRIMERA clave del namespace Agenda.
  const agendaAnchor = `\n  "Agenda": {`;
  if (src.split(agendaAnchor).length - 1 !== 1) throw new Error(`${lang}: Agenda x${src.split(agendaAnchor).length - 1}`);
  const dayListEntries = Object.entries(k.dayList);
  const dayListLines = dayListEntries
    .map(([key, value], idx) => `      "${key}": ${JSON.stringify(value)}${idx < dayListEntries.length - 1 ? "," : ""}`)
    .join("\n");
  src = src.replace(
    agendaAnchor,
    `\n  "Agenda": {\n    "dayList": {\n${dayListLines}\n    },`
  );

  // 2. outOfHoursConfirm como PRIMERA clave de Agenda.dialog.
  const dialogAnchor = src.indexOf('"dialog": {', src.indexOf('"Agenda": {'));
  if (dialogAnchor === -1) throw new Error(`${lang}: Agenda.dialog no encontrado`);
  const insertAt = src.indexOf("{", dialogAnchor) + 1;
  src =
    src.slice(0, insertAt) +
    `\n        "outOfHoursConfirm": ${JSON.stringify(k.outOfHours)},` +
    src.slice(insertAt);

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.Agenda.dayList.button !== k.dayList.button ||
    check.Agenda.dialog.outOfHoursConfirm !== k.outOfHours
  ) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (dayList + outOfHoursConfirm)`);
}
console.log("Listo.");
