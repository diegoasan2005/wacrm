// i18n verifyNeedsClient (TxDashboard) — verificar exige cliente,
// rechazar no. Inserta tras "reject" en los 4 catálogos.
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: { verifyNeedsClient: 'Asocia un cliente para verificar; rechazar no lo requiere.' },
  en: { verifyNeedsClient: 'Assign a client to verify; rejecting does not require one.' },
  pt: { verifyNeedsClient: 'Associe um cliente para verificar; rejeitar não exige.' },
  ko: { verifyNeedsClient: '확인하려면 고객을 지정하세요. 거부에는 필요하지 않습니다.' },
};

function insertAfter(obj, anchorKey, entries) {
  const keys = Object.keys(obj);
  const idx = keys.indexOf(anchorKey);
  if (idx === -1) throw new Error(`anchor "${anchorKey}" not found`);
  const rebuilt = {};
  for (const k of keys) {
    rebuilt[k] = obj[k];
    if (k === anchorKey) {
      for (const [nk, nv] of entries) rebuilt[nk] = nv;
    }
  }
  return rebuilt;
}

for (const lang of ['es', 'en', 'pt', 'ko']) {
  const path = `messages/${lang}.json`;
  const json = JSON.parse(readFileSync(path, 'utf8'));
  const ns = json.TxDashboard?.detail;
  if (!ns) throw new Error(`${lang}: TxDashboard.detail missing`);
  if (ns.verifyNeedsClient) throw new Error(`${lang}: key exists`);

  // Ancla posicional: "reject" dentro de TxDashboard.detail (el diálogo
  // usa ese sub-namespace; "reject" existe en varios lugares).
  json.TxDashboard.detail = insertAfter(ns, 'reject', [['verifyNeedsClient', texts[lang].verifyNeedsClient]]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
