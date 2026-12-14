// AgendaDetalle.statuses ×4 — labels para el chip de estado del
// detalle (todos los estados del enum appointment_status_enum).
// POSICIONAL: la línea "empty" DENTRO del bloque "AgendaDetalle"
// (no la de otros namespaces). "empty" hereda coma; los statuses
// entran después (la última sin coma).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    empty: "Sin servicios en este rango",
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
  if (parsed.AgendaDetalle?.statuses !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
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

  const entries = Object.entries(k.statuses);
  const inserts = entries
    .map(([key, value], idx) => `${indent}"${key}": ${JSON.stringify(value)}${idx < entries.length - 1 ? "," : ","}`)
    .join("\n");

  // "empty" hereda la coma y la última clave insertada TAMBIÉN (en
  // en/pt/ko siguen los keys del paginador después de los statuses).
  src = src.slice(0, emptyIdx) + `"empty": ${JSON.stringify(k.empty)},\n` + inserts + "\n" + src.slice(lineEnd);

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.AgendaDetalle.statuses.pendiente !== k.statuses.pendiente ||
    check.AgendaDetalle.statuses.cancelada !== k.statuses.cancelada
  ) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (statuses ×${entries.length})`);
}
console.log("Listo.");
