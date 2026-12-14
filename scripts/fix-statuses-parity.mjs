// Repara la paridad: agendaRows.keys — transforma las 5 claves planas
// (pendiente..cancelada en AgendaDetalle de es/en/pt/ko) en el objeto
// anidado "statuses". POSICIONAL dentro del bloque AgendaDetalle.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    empty: "Sin servicios en este rango",
    flat: ['"pendiente": "Pendiente"', '"confirmada": "Confirmada"', '"llegaTarde": "Llega tarde"', '"noLlega": "No llega"', '"cancelada": "Cancelada"'],
    statuses: {
      pendiente: "Pendiente",
      confirmada: "Confirmada",
      llegaTarde: "Llega tarde",
      noLlega: "No llega",
      cancelada: "Cancelada",
    },
  },
  en: {
    empty: "No services in this range",
    flat: ['"pendiente": "Pending"', '"confirmada": "Confirmed"', '"llegaTarde": "Arrived late"', '"noLlega": "No show"', '"cancelada": "Cancelled"'],
    statuses: {
      pendiente: "Pending",
      confirmada: "Confirmed",
      llegaTarde: "Arrived late",
      noLlega: "No show",
      cancelada: "Cancelled",
    },
  },
  pt: {
    empty: "Sem serviços neste intervalo",
    flat: ['"pendiente": "Pendente"', '"confirmada": "Confirmada"', '"llegaTarde": "Chegou tarde"', '"noLlega": "Não compareceu"', '"cancelada": "Cancelada"'],
    statuses: {
      pendiente: "Pendente",
      confirmada: "Confirmada",
      llegaTarde: "Chegou tarde",
      noLlega: "Não compareceu",
      cancelada: "Cancelada",
    },
  },
  ko: {
    empty: "해당 기간에 서비스가 없습니다",
    flat: ['"pendiente": "대기"', '"confirmada": "확정"', '"llegaTarde": "지각 도착"', '"noLlega": "불참"', '"cancelada": "취소"'],
    statuses: {
      pendiente: "대기",
      confirmada: "확정",
      llegaTarde: "지각 도착",
      noLlega: "불참",
      cancelada: "취소",
    },
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.AgendaDetalle?.statuses?.pendiente !== undefined) {
    console.log(`${lang}: ya tiene statuses anidados, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");

  const detStart = src.indexOf('"AgendaDetalle": {');
  if (detStart === -1) throw new Error(`${lang}: AgendaDetalle no encontrado`);
  const emptyIdx = src.indexOf(`"empty": ${JSON.stringify(k.empty)}`, detStart);
  if (emptyIdx === -1) throw new Error(`${lang}: ancla empty no encontrada`);
  const lineStart = src.lastIndexOf("\n", emptyIdx) + 1;
  const indent = src.slice(lineStart, emptyIdx).match(/^(\s+)/)?.[1] ?? "      ";
  const lineEnd = src.indexOf("\n", emptyIdx) + 1;

  // Las 5 claves planas mal insertadas (el script roto las puso sin
  // anidar) — quitarlas: la primera hereda la coma de "empty".
  const flatBlock = k.flat.map((f) => `${indent}${f}`).join(",\n") + ",\n";
  if (src.split(flatBlock).length - 1 !== 1) throw new Error(`${lang}: bloque plano x${src.split(flatBlock).length - 1}`);
  src = src.replace(flatBlock, "");

  // Insertar el objeto statuses anidado tras "empty" (con coma, pues
  // los keys del paginador siguen después).
  const statusEntries = Object.entries(k.statuses);
  const statusLines = statusEntries
    .map(([key, value], idx) => `${indent}  "${key}": ${JSON.stringify(value)}${idx < statusEntries.length - 1 ? "," : ""}`)
    .join("\n");
  src =
    src.slice(0, lineEnd) +
    `${indent}"statuses": {\n` +
    statusLines +
    "\n" +
    `${indent}},\n` +
    src.slice(lineEnd);

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.AgendaDetalle.statuses.cancelada !== k.statuses.cancelada) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok (statuses anidados)`);
}
function entriesLength(e) {
  return e.length;
}
