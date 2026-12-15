// i18n stamps "creada/modificada fuera de fecha" en Payroll.liq — 4 catálogos.
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: { stampCreated: 'creada: {date}, {time}', stampModified: 'modificada: {date}, {time}' },
  en: { stampCreated: 'created: {date}, {time}', stampModified: 'modified: {date}, {time}' },
  pt: { stampCreated: 'criada: {date}, {time}', stampModified: 'modificada: {date}, {time}' },
  ko: { stampCreated: '생성: {date}, {time}', stampModified: '수정: {date}, {time}' },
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
  const liq = json.Payroll.liq;
  const occurrences = Object.keys(liq).filter((k) => k.startsWith('stampC') || k.startsWith('stampM'));
  if (occurrences.length) throw new Error(`${lang}: keys already exist`);

  json.Payroll.liq = insertAfter(liq, 'chargedValueNote', [
    ['stampCreated', texts[lang].stampCreated],
    ['stampModified', texts[lang].stampModified],
  ]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
