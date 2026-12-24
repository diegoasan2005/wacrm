// i18n invoiceReminder (Agenda.dialog) — aviso de facturación junto
// al valor del servicio.
import { readFileSync, writeFileSync } from 'node:fs';

const texts = {
  es: {
    invoiceReminder:
      'Realice el registro en facturación con la información del cliente agendado.',
  },
  en: {
    invoiceReminder:
      'Complete the billing record using the scheduled client information.',
  },
  pt: {
    invoiceReminder:
      'Faça o registro no faturamento com as informações do cliente agendado.',
  },
  ko: {
    invoiceReminder:
      '예약된 고객 정보로 청구 등록을 진행하세요.',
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
  if (ns.invoiceReminder) throw new Error(`${lang}: key exists`);

  json.Agenda.dialog = insertAfter(ns, 'lastNamesCopied', [
    ['invoiceReminder', texts[lang].invoiceReminder],
  ]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
