// Claves de pestañas e inactivación de Payroll.loans (tras "saldo").
import { readFileSync, writeFileSync } from "node:fs";

const DATA = {
  es: {
    saldoAnchor: '"saldo": "SALDO global"',
    tabActive: "Activos",
    tabFinalized: "Finalizados",
    tabInactive: "Inactivos",
    deactivate: "Inactivar",
    reactivate: "Reactivar",
    confirmDeactivate: "¿Inactivar este registro? Dejará de contar en el saldo y quedará en la pestaña Inactivos.",
    deactivated: "Registro inactivado",
    reactivated: "Registro reactivado",
  },
  en: {
    saldoAnchor: '"saldo": "GLOBAL balance"',
    tabActive: "Active",
    tabFinalized: "Fully paid",
    tabInactive: "Inactive",
    deactivate: "Deactivate",
    reactivate: "Reactivate",
    confirmDeactivate: "Deactivate this record? It will stop counting toward the balance and stay in the Inactive tab.",
    deactivated: "Record deactivated",
    reactivated: "Record reactivated",
  },
  pt: {
    saldoAnchor: '"saldo": "SALDO global"',
    tabActive: "Ativos",
    tabFinalized: "Quitados",
    tabInactive: "Inativos",
    deactivate: "Inativar",
    reactivate: "Reativar",
    confirmDeactivate: "Inativar este registro? Ele deixará de contar no saldo e ficará na aba Inativos.",
    deactivated: "Registro inativado",
    reactivated: "Registro reativado",
  },
  ko: {
    saldoAnchor: '"saldo": "전체 잔액"',
    tabActive: "활성",
    tabFinalized: "완납",
    tabInactive: "비활성",
    deactivate: "비활성화",
    reactivate: "재활성화",
    confirmDeactivate: "이 기록을 비활성화하시겠습니까? 잔액에서 제외되고 비활성 탭에 남습니다.",
    deactivated: "기록이 비활성화되었습니다",
    reactivated: "기록이 재활성화되었습니다",
  },
};

for (const [lang, k] of Object.entries(DATA)) {
  const path = `messages/${lang}.json`;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.Payroll?.loans?.tabActive !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");
  // Ancla solo dentro de Payroll.loans: buscar tras el objeto loans.
  const loansStart = src.indexOf('"loans": {', src.indexOf('"Payroll":'));
  const keyIdx = src.indexOf(k.saldoAnchor, loansStart);
  if (keyIdx === -1 || loansStart === -1) throw new Error(`${lang}: ancla saldo no encontrada`);
  // "saldo" era la ÚLTIMA clave del objeto: hereda la coma.
  src = src.slice(0, keyIdx) + k.saldoAnchor + "," + src.slice(keyIdx + k.saldoAnchor.length);
  const lineEnd = src.indexOf("\n", keyIdx) + 1;
  const lineStart = src.lastIndexOf("\n", keyIdx) + 1;
  const indent = src.slice(lineStart, keyIdx);
  const inserts = [
    "tabActive", "tabFinalized", "tabInactive", "deactivate",
    "reactivate", "confirmDeactivate", "deactivated", "reactivated",
  ]
    .map((key, idx) => `${indent}"${key}": ${JSON.stringify(k[key])}${idx < 7 ? "," : ""}`)
    .join("\n");
  src = src.slice(0, lineEnd) + inserts + "\n" + src.slice(lineEnd);
  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (check.Payroll.loans.tabActive !== k.tabActive || check.Payroll.loans.reactivate !== k.reactivate) {
    throw new Error(`${lang}: verificación falló`);
  }
  console.log(`${lang}: ok (tabs + inactivación)`);
}
console.log("Listo.");
