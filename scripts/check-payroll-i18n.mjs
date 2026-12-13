// Verifica que toda clave estática usada con t('...') en los
// componentes payroll exista en los 4 catálogos.
import { readFileSync } from "node:fs";

const files = {
  "src/components/payroll/liquidations-view.tsx": { ns: "liq", re: /\bt\('([A-Za-z0-9_.]+)'\)/g },
  "src/components/payroll/loans-view.tsx": { ns: "loans", re: /\bt\('([A-Za-z0-9_.]+)'\)/g },
  "src/components/payroll/rates-view.tsx": { ns: "rates", re: /\bt\('([A-Za-z0-9_.]+)'\)/g },
};
let faltan = 0;
for (const [lang] of ["es", "en", "pt", "ko"].map((l) => [l])) {
  const cat = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8"));
  for (const [file, { ns, re }] of Object.entries(files)) {
    const src = readFileSync(file, "utf8");
    const keys = new Set();
    for (const m of src.matchAll(re)) {
      const key = m[1];
      if (key.includes("${") || key.includes("`")) continue;
      keys.add(key);
    }
    for (const key of keys) {
      const parts = key.split(".");
      let cur = cat.Payroll?.[ns];
      let ok = true;
      for (const p of parts) {
        if (cur && typeof cur === "object" && p in cur) cur = cur[p];
        else { ok = false; break; }
      }
      if (!ok) {
        console.log(`${lang} FALTA: Payroll.${ns}.${key} (${file})`);
        faltan++;
      }
    }
  }
}
console.log(faltan === 0 ? "Todas las claves presentes ✓" : `${faltan} claves faltantes`);
