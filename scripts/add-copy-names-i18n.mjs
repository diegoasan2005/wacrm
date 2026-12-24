// i18n copiar nombres/apellidos (Agenda.dialog) — 4 catálogos.
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: {
    copyNames: 'Copiar nombres',
    copyLastNames: 'Copiar apellidos',
    namesCopied: 'Nombres copiados',
    lastNamesCopied: 'Apellidos copiados',
  },
  en: {
    copyNames: 'Copy first names',
    copyLastNames: 'Copy last names',
    namesCopied: 'First names copied',
    lastNamesCopied: 'Last names copied',
  },
  pt: {
    copyNames: 'Copiar nomes',
    copyLastNames: 'Copiar sobrenomes',
    namesCopied: 'Nomes copiados',
    lastNamesCopied: 'Sobrenomes copiados',
  },
  ko: {
    copyNames: '이름 복사',
    copyLastNames: '성 복사',
    namesCopied: '이름이 복사되었습니다',
    lastNamesCopied: '성이 복사되었습니다',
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
  if (ns.copyNames) throw new Error(`${lang}: keys exist`);

  json.Agenda.dialog = insertAfter(ns, 'copyFailed', [
    ['copyNames', texts[lang].copyNames],
    ['copyLastNames', texts[lang].copyLastNames],
    ['namesCopied', texts[lang].namesCopied],
    ['lastNamesCopied', texts[lang].lastNamesCopied],
  ]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
