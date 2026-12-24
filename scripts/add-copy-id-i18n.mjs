// i18n copiar identificación (Agenda.dialog) — 4 catálogos.
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: {
    copyIdentification: 'Copiar identificación',
    idCopied: 'Identificación copiada',
    copyFailed: 'No se pudo copiar',
  },
  en: {
    copyIdentification: 'Copy ID number',
    idCopied: 'ID number copied',
    copyFailed: 'Could not copy',
  },
  pt: {
    copyIdentification: 'Copiar identificação',
    idCopied: 'Identificação copiada',
    copyFailed: 'Não foi possível copiar',
  },
  ko: {
    copyIdentification: '신분증 번호 복사',
    idCopied: '신분증 번호가 복사되었습니다',
    copyFailed: '복사할 수 없습니다',
  },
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
  const ns = json.Agenda.dialog;
  if (!ns) throw new Error(`${lang}: Agenda.dialog missing`);
  if (ns.copyIdentification) throw new Error(`${lang}: keys exist`);

  json.Agenda.dialog = insertAfter(ns, 'changeContact', [
    ['copyIdentification', texts[lang].copyIdentification],
    ['idCopied', texts[lang].idCopied],
    ['copyFailed', texts[lang].copyFailed],
  ]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
