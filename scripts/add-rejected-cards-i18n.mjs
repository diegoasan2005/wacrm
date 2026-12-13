// Agrega TxDashboard.cards.rejected + rejectedAmount en los 4 catálogos.
// El ancla "review" es la ÚLTIMA clave del objeto cards (sin coma final).
import { readFileSync, writeFileSync } from "node:fs";

const labels = {
  es: { review: "Pendientes de revisión", rejected: "Rechazadas", rejectedAmount: "Valor rechazado" },
  en: { review: "Pending review", rejected: "Rejected", rejectedAmount: "Rejected amount" },
  pt: { review: "Pendentes de revisão", rejected: "Rejeitadas", rejectedAmount: "Valor rejeitado" },
  ko: { review: "검토 대기", rejected: "거부됨", rejectedAmount: "거부 금액" },
};

for (const [lang, k] of Object.entries(labels)) {
  const path = `messages/${lang}.json`;
  let src = readFileSync(path, "utf8");
  const parsed = JSON.parse(src);
  if (parsed.TxDashboard?.cards?.rejected !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  const anchor = `      "review": ${JSON.stringify(k.review)}\n    },`;
  const count = src.split(anchor).length - 1;
  if (count !== 1) throw new Error(`${lang}: ancla encontrada ${count} veces`);
  const replacement =
    `      "review": ${JSON.stringify(k.review)},\n` +
    `      "rejected": ${JSON.stringify(k.rejected)},\n` +
    `      "rejectedAmount": ${JSON.stringify(k.rejectedAmount)}\n    },`;
  src = src.replace(anchor, replacement);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.TxDashboard.cards.rejected !== k.rejected || check.TxDashboard.cards.rejectedAmount !== k.rejectedAmount) {
    throw new Error(`${lang}: verificación de posición falló`);
  }
  console.log(`${lang}: ok ("${k.rejected}" / "${k.rejectedAmount}")`);
}
console.log("Listo.");
