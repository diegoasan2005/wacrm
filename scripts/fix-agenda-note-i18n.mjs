// agendaNote sin FINALIZADA (el enum de producción no tiene ese estado).
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    old: "Cuentan para pago: CONFIRMADA · LLEGA TARDE · FINALIZADA.",
    nuevo: "Cuentan para pago: CONFIRMADA · LLEGA TARDE.",
  },
  en: {
    old: "Counted for pay: CONFIRMED · ARRIVED LATE · FINALIZED.",
    nuevo: "Counted for pay: CONFIRMED · ARRIVED LATE.",
  },
  pt: {
    old: "Contam para pagamento: CONFIRMADA · CHEGOU TARDE · FINALIZADA.",
    novo: "Contam para pagamento: CONFIRMADA · CHEGOU TARDE.",
  },
  ko: {
    old: "지급 대상: CONFIRMADA · LLEGA TARDE · FINALIZADA.",
    nuevo: "지급 대상: CONFIRMADA · LLEGA TARDE.",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  let src = readFileSync(path, "utf8");
  const oldText = JSON.stringify(k.old).slice(1, -1);
  const count = src.split(k.old).length - 1;
  if (count === 0) {
    console.log(`${lang}: ya actualizado, se omite`);
    continue;
  }
  if (count !== 1) throw new Error(`${lang}: agendaNote x${count}`);
  // Reemplazo del FRAGMENTO (la nota completa es más larga).
  src = src.split(k.old).join(k.nuevo);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.liq.agendaNote.includes("FINALIZADA")) throw new Error(`${lang}: verificación falló`);
  console.log(`${lang}: ok`);
}
console.log("Listo.");
