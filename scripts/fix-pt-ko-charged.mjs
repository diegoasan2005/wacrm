// Repara pt (bloque roto del script original) e inserta las claves
// charged* en ko. Valores correctos, con comas correctas.
import { readFileSync, writeFileSync } from "node:fs";

// --- PT: reparar bloque dañado ---
const ptPath = "messages/pt.json";
let pt = readFileSync(ptPath, "utf8");
const ptBad = `        "outOfHoursConfirm": "Este atendimento ficou entre as 22 h e as 5 h — tem certeza de que é o horário certo? Confira AM/PM.",

        "chargedValueLabel": undefined,
        "chargedValueRequired": undefined,
        "chargedValueHint": undefined
      "createTitle": "Novo agendamento",`;
if (pt.split(ptBad).length - 1 === 1) {
  pt = pt.replace(
    ptBad,
    `        "outOfHoursConfirm": "Este atendimento ficou entre as 22 h e as 5 h — tem certeza de que é o horário certo? Confira AM/PM.",
        "chargedValueLabel": "Valor do serviço",
        "chargedValueRequired": "O valor do serviço é obrigatório quando o atendimento está CONFIRMADA ou LLEGA TARDE",
        "chargedValueHint": "Controle do que será pago à especialista por este serviço.",
      "createTitle": "Novo agendamento",`
  );
  writeFileSync(ptPath, pt);
  console.log("pt: bloque roto reparado con claves correctas");
} else if (pt.split('"chargedValueLabel": "Valor do serviço"').length - 1 > 0) {
  console.log("pt: ya reparado");
} else {
  throw new Error("pt: bloque roto no encontrado");
}

// --- KO: insertar tras outOfHoursConfirm (primera clave del dialog,
// ya lleva coma) — sin garbage previo en ko.
const koPath = "messages/ko.json";
let ko = readFileSync(koPath, "utf8");
if (ko.split('"chargedValueLabel"').length - 1 > 0) {
  console.log("ko: ya tiene claves charged");
} else {
  const k = {
    label: "서비스 금액",
    required: "CONFIRMADA 또는 LLEGA TARDE 상태에서는 서비스 금액이 필수입니다",
    hint: "이 서비스에 대해 전문가에게 지급될 금액을 관리합니다.",
  };
  const oohLine = `        "outOfHoursConfirm": "이 예약은 밤 10시부터 새벽 5시 사이입니다 — 시간이 맞습니까? AM/PM을 확인하세요.",`;
  if (ko.split(oohLine).length - 1 !== 1) throw new Error("ko: ancla outOfHoursConfirm x" + ko.split(oohLine).length - 1);
  ko = ko.replace(
    oohLine,
    oohLine +
      `\n        "chargedValueLabel": ${JSON.stringify(k.label)},` +
      `\n        "chargedValueRequired": ${JSON.stringify(k.required)},` +
      `\n        "chargedValueHint": ${JSON.stringify(k.hint)}`
  );
  writeFileSync(koPath, ko);
  console.log("ko: claves charged insertadas");
}

// Validar ambos JSON
for (const [lang, path] of [["pt", ptPath], ["ko", koPath]]) {
  const j = JSON.parse(readFileSync(path, "utf8"));
  console.log(
    `${lang} válido — label: ${j.Agenda.dialog.chargedValueLabel ?? "FALTA"} | req: ${j.Agenda.dialog.chargedValueRequired ?? "FALTA"} | hint: ${j.Agenda.dialog.chargedValueHint ?? "FALTA"}`
  );
}
