// i18n showingOf (AgendaDetalle) — contador "Mostrando X–Y de N registros".
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: { showingOf: 'Mostrando {from}–{to} de {total} registros' },
  en: { showingOf: 'Showing {from}–{to} of {total} records' },
  pt: { showingOf: 'Mostrando {from}–{to} de {total} registros' },
  ko: { showingOf: '{total}개 중 {from}–{to}개 표시' },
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
  if (ns.showingOf) throw new Error(`${lang}: key exists`);

  // Ancla por objeto resuelto (pageOf existe en 2 namespaces — usar
  // json.AgendaDetalle evita la colisión).
  json.AgendaDetalle = insertAfter(ns, 'pageOf', [['showingOf', texts[lang].showingOf]]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
