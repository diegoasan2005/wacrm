// Claves del filtro "Próxima cita" + contador en Agenda Historial:
//  AgendaHistory.filters.nextLabel / nextAll / withNext / withoutNext
//  AgendaHistory.countWithNext
import { readFileSync, writeFileSync } from "node:fs";

const data = {
  es: {
    countAll: "{total} contactos",
    noVisits: "Sin visitas",
    nextLabel: "Próxima cita",
    nextAll: "Con o sin próxima cita",
    withNext: "Con próxima cita",
    withoutNext: "Sin próxima cita",
    countWithNext: "{count} con próxima cita",
  },
  en: {
    countAll: "{total} contacts",
    noVisits: "No visits",
    nextLabel: "Next appointment",
    nextAll: "With or without next appointment",
    withNext: "With next appointment",
    withoutNext: "Without next appointment",
    countWithNext: "{count} with a next appointment",
  },
  pt: {
    countAll: "{total} contatos",
    noVisits: "Sem visitas",
    nextLabel: "Próxima visita",
    nextAll: "Com ou sem próxima visita",
    withNext: "Com próxima visita",
    withoutNext: "Sem próxima visita",
    countWithNext: "{count} com próxima visita",
  },
  ko: {
    countAll: "총 {total}명",
    noVisits: "방문 없음",
    nextLabel: "다음 예약",
    nextAll: "다음 예약 있음/없음 전체",
    withNext: "다음 예약 있음",
    withoutNext: "다음 예약 없음",
    countWithNext: "{count}명 다음 예약 있음",
  },
};

for (const [lang, k] of Object.entries(data)) {
  const path = `messages/${lang}.json`;
  const before = JSON.parse(readFileSync(path, "utf8"));
  if (before.AgendaHistory?.filters?.nextLabel !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");

  // 1. countWithNext tras countAll (4 espacios, clave única)
  const anchorCount = `\n    "countAll": ${JSON.stringify(k.countAll)},`;
  const foundCount = src.split(anchorCount).length - 1;
  if (foundCount !== 1) throw new Error(`${lang} countAll: ancla x${foundCount}`);
  src = src.replace(
    anchorCount,
    `\n    "countAll": ${JSON.stringify(k.countAll)},\n    "countWithNext": ${JSON.stringify(k.countWithNext)},`,
  );

  // 2. Opciones del filtro tras "noVisits" (última clave del objeto filters)
  const anchorFilter = `\n      "noVisits": ${JSON.stringify(k.noVisits)}\n    },`;
  const foundFilter = src.split(anchorFilter).length - 1;
  if (foundFilter !== 1) throw new Error(`${lang} noVisits: ancla x${foundFilter}`);
  src = src.replace(
    anchorFilter,
    `\n      "noVisits": ${JSON.stringify(k.noVisits)},\n      "nextLabel": ${JSON.stringify(k.nextLabel)},\n      "nextAll": ${JSON.stringify(k.nextAll)},\n      "withNext": ${JSON.stringify(k.withNext)},\n      "withoutNext": ${JSON.stringify(k.withoutNext)}\n    },`,
  );

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.AgendaHistory.filters.nextLabel !== k.nextLabel ||
    check.AgendaHistory.filters.withNext !== k.withNext ||
    check.AgendaHistory.filters.withoutNext !== k.withoutNext ||
    check.AgendaHistory.filters.nextAll !== k.nextAll ||
    check.AgendaHistory.countWithNext !== k.countWithNext
  ) {
    throw new Error(`${lang}: verificación de posición falló`);
  }
  console.log(`${lang}: ok ("${k.nextLabel}" / "${k.countWithNext}")`);
}
console.log("Listo.");
