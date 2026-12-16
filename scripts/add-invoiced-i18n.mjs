// i18n colInvoiced (AgendaDetalle) — columna "Facturado" por servicio.
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: { colInvoiced: 'Facturado' },
  en: { colInvoiced: 'Invoiced' },
  pt: { colInvoiced: 'Faturado' },
  ko: { colInvoiced: '청구됨' },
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
  const ns = json.AgendaDetalle;
  if (!ns) throw new Error(`${lang}: AgendaDetalle missing`);
  if (ns.colInvoiced) throw new Error(`${lang}: key exists`);

  json.AgendaDetalle = insertAfter(ns, 'colTotal', [['colInvoiced', texts[lang].colInvoiced]]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
