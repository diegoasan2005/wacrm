// Filtro por especialista en Agenda Historial:
//  AgendaHistory.filters.specialist + allSpecialists
import { readFileSync, writeFileSync } from "node:fs";

const data = {
  es: {
    withoutNext: "Sin próxima cita",
    specialist: "Especialista",
    allSpecialists: "Todos los especialistas",
  },
  en: {
    withoutNext: "Without next appointment",
    specialist: "Specialist",
    allSpecialists: "All specialists",
  },
  pt: {
    withoutNext: "Sem próxima visita",
    specialist: "Especialista",
    allSpecialists: "Todos os especialistas",
  },
  ko: {
    withoutNext: "다음 예약 없음",
    specialist: "전문가",
    allSpecialists: "모든 전문가",
  },
};

for (const [lang, k] of Object.entries(data)) {
  const path = `messages/${lang}.json`;
  const before = JSON.parse(readFileSync(path, "utf8"));
  if (before.AgendaHistory?.filters?.specialist !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");

  const anchor = `\n      "withoutNext": ${JSON.stringify(k.withoutNext)}\n    },`;
  const found = src.split(anchor).length - 1;
  if (found !== 1) throw new Error(`${lang} withoutNext: ancla x${found} (esperado 1)`);
  src = src.replace(
    anchor,
    `\n      "withoutNext": ${JSON.stringify(k.withoutNext)},\n      "specialist": ${JSON.stringify(k.specialist)},\n      "allSpecialists": ${JSON.stringify(k.allSpecialists)}\n    },`,
  );

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.AgendaHistory.filters.specialist !== k.specialist ||
    check.AgendaHistory.filters.allSpecialists !== k.allSpecialists
  ) {
    throw new Error(`${lang}: verificación de posición falló`);
  }
  console.log(`${lang}: ok ("${k.specialist}" / "${k.allSpecialists}")`);
}
console.log("Listo.");
