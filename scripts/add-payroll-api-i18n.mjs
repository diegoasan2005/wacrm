// Api.agenda.chargedValueRequired ×4 — error del PATCH cuando falta
// el valor en CONFIRMADA/LLEGA TARDE. Ancla: Api.agenda.statusInvalid
// (valor "Estado inválido" / "Invalid status" — el de Api.agenda, no
// el de otros namespaces), sangría-agnóstico por línea.
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    statusInvalid: "Estado inválido",
    next: "identificationRequired",
    required: "El valor del servicio es obligatorio cuando la cita está CONFIRMADA o LLEGA TARDE",
  },
  en: {
    statusInvalid: "Invalid status",
    next: "identificationRequired",
    required: "Service value is required when the appointment is CONFIRMADA or ARRIVED LATE",
  },
  pt: {
    statusInvalid: "Estado inválido",
    next: "identificationRequired",
    required: "O valor do serviço é obrigatório quando o atendimento está CONFIRMADA ou LLEGA TARDE",
  },
  ko: {
    statusInvalid: "잘못된 상태입니다",
    next: "identificationRequired",
    required: "CONFIRMADA 또는 LLEGA TARDE 상태에서는 서비스 금액이 필수입니다",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Api?.agenda?.chargedValueRequired !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  // Ubicar el bloque Api.agenda por posición: el "statusInvalid" que
  // va seguido de "identificationRequired" es el único en Api.agenda.
  const probe = `"statusInvalid": ${JSON.stringify(k.statusInvalid)},\n      "identificationRequired":`;
  const probeIdx = src.indexOf(probe);
  if (probeIdx === -1) throw new Error(`${lang}: ancla Api.agenda.statusInvalid no encontrada`);
  const lineStart = src.lastIndexOf("\n", probeIdx) + 1;
  const indent = src.slice(lineStart, probeIdx).match(/^(\s+)/)?.[1] ?? "      ";
  const insert =
    `\n${indent}"chargedValueRequired": ${JSON.stringify(k.required)},`;
  src = src.slice(0, probeIdx) + insert + "\n" + src.slice(probeIdx);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Api.agenda.chargedValueRequired !== k.required) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok (Api.agenda.chargedValueRequired)`);
}
console.log("Listo.");
