// agendaNote real: qué hace esta sección (sin jerga de estados).
import { readFileSync, writeFileSync } from "node:fs";

const NEW_NOTE = {
  es: "Servicios de la Agenda de esta especialista dentro del período de la liquidación, valorados automáticamente con su tarifario. Si un servicio se cobró diferente, ajusta aquí su valor; los que aún están PENDIENTE solo se muestran como recordatorio y no suman hasta confirmarse en la Agenda.",
  en: "Services from this specialist's Agenda within the liquidation period, valued automatically from the rate table. If a service was charged differently, adjust its value here; those still PENDING only show as a reminder until confirmed in the Agenda.",
  pt: "Serviços da Agenda desta especialista dentro do período da liquidação, valorados automaticamente pelo tarifário. Se um serviço foi cobrado diferente, ajuste aqui o seu valor; os que ainda estão PENDENTES aparecem só como lembrete até serem confirmados na Agenda.",
  ko: "정산 기간 내 이 전문가의 일정 서비스가 요율표로 자동 평가됩니다. 서비스 요금이 다르면 여기서 값을 조정하고, 아직 PENDING인 항목은 일정에서 확정될 때까지 알림으로만 표시됩니다.",
};

for (const [lang, note] of Object.entries(NEW_NOTE)) {
  const path = `messages/${lang}.json`;
  let src = readFileSync(path, "utf8");
  const lines = src.split("\n");
  const idx = lines.findIndex((l) => l.includes('"agendaNote":'));
  if (idx === -1) throw new Error(`${lang}: agendaNote no encontrada`);
  const indent = lines[idx].match(/^(\s+)/)?.[1] ?? "      ";
  lines[idx] = `${indent}"agendaNote": ${JSON.stringify(note)},`;
  src = lines.join("\n");
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.agendaNote !== note) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok`);
}
console.log("Listo.");
