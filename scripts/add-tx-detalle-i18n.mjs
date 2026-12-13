// Claves para la nueva opción "Transacciones Detalle":
//  1. Sidebar.transaccionesDetalle (menú principal)
//  2. Settings.rolesConfig.navKeys.transaccionesDetalle (visibilidad por rol)
//  3. TxDashboard.detailTitle + detailDescription (título de la página full)
import { readFileSync, writeFileSync } from "node:fs";

const data = {
  es: {
    sidebar: ["Transacciones", "Config. transacciones", "Transacciones Detalle"],
    navKeys: ["Transacciones", "Config. transacciones", "Transacciones Detalle"],
    txDesc: "Ingresos detectados por notificaciones bancarias.",
    detailTitle: "Detalle de transacciones",
    detailDescription: "Historial completo de ingresos con filtros avanzados.",
  },
  en: {
    sidebar: ["Transactions", "Transaction settings", "Transaction Details"],
    navKeys: ["Transactions", "Transaction settings", "Transaction Details"],
    txDesc: "Income detected from bank email notifications.",
    detailTitle: "Transaction details",
    detailDescription: "Full income history with advanced filters.",
  },
  pt: {
    sidebar: ["Transações", "Config. transações", "Detalhes de Transações"],
    navKeys: ["Transações", "Config. transações", "Detalhes de Transações"],
    txDesc: "Receitas detectadas por notificações bancárias.",
    detailTitle: "Detalhes de transações",
    detailDescription: "Histórico completo de receitas com filtros avançados.",
  },
  ko: {
    sidebar: ["거래 내역", "거래 설정", "거래 상세"],
    navKeys: ["거래 내역", "거래 설정", "거래 상세"],
    txDesc: "은행 알림으로 감지된 수입.",
    detailTitle: "거래 상세 정보",
    detailDescription: "필터를 사용해 감지된 수입의 전체 기록을 조회합니다.",
  },
};

function mustReplace(src, anchor, count, replacement, tag) {
  const found = src.split(anchor).length - 1;
  if (found !== count) throw new Error(`${tag}: ancla x${found} (esperado ${count})`);
  return src.replace(anchor, replacement);
}

for (const [lang, k] of Object.entries(data)) {
  const path = `messages/${lang}.json`;
  const before = JSON.parse(readFileSync(path, "utf8"));
  if (before.Sidebar.transaccionesDetalle !== undefined) {
    console.log(`${lang}: ya existe, se omite`);
    continue;
  }
  let src = readFileSync(path, "utf8");

  // 1. Sidebar (4 espacios de sangría; el bloque navKeys usa 8 → sin colisión)
  src = mustReplace(
    src,
    `\n    "transacciones": ${JSON.stringify(k.sidebar[0])},\n    "configuracionTransacciones": ${JSON.stringify(k.sidebar[1])}\n  },`,
    1,
    `\n    "transacciones": ${JSON.stringify(k.sidebar[0])},\n    "transaccionesDetalle": ${JSON.stringify(k.sidebar[2])},\n    "configuracionTransacciones": ${JSON.stringify(k.sidebar[1])}\n  },`,
    `${lang} Sidebar`,
  );

  // 2. Settings.rolesConfig.navKeys (8 espacios de sangría)
  src = mustReplace(
    src,
    `\n        "transacciones": ${JSON.stringify(k.navKeys[0])},\n        "configuracionTransacciones": ${JSON.stringify(k.navKeys[1])},`,
    1,
    `\n        "transacciones": ${JSON.stringify(k.navKeys[0])},\n        "transaccionesDetalle": ${JSON.stringify(k.navKeys[2])},\n        "configuracionTransacciones": ${JSON.stringify(k.navKeys[1])},`,
    `${lang} navKeys`,
  );

  // 3. TxDashboard.detailTitle + detailDescription (tras description)
  src = mustReplace(
    src,
    `\n    "description": ${JSON.stringify(k.txDesc)},`,
    1,
    `\n    "description": ${JSON.stringify(k.txDesc)},\n    "detailTitle": ${JSON.stringify(k.detailTitle)},\n    "detailDescription": ${JSON.stringify(k.detailDescription)},`,
    `${lang} TxDashboard`,
  );

  writeFileSync(path, src);
  const check = JSON.parse(readFileSync(path, "utf8"));
  if (
    check.Sidebar.transaccionesDetalle !== k.sidebar[2] ||
    check.Settings.rolesConfig.navKeys.transaccionesDetalle !== k.navKeys[2] ||
    check.TxDashboard.detailTitle !== k.detailTitle ||
    check.TxDashboard.detailDescription !== k.detailDescription
  ) {
    throw new Error(`${lang}: verificación de posición falló`);
  }
  console.log(`${lang}: ok (menu="${k.sidebar[2]}", titulo="${k.detailTitle}")`);
}
console.log("Listo.");
