// i18n 079: owner-only past-date keys in the 4 catalogs.
// - Api.agenda.ownerPastEdit / ownerPastCreate (after agentStatusLocked)
// - Agenda.dialog.pastFrozenNotice (after pastDateForbidden)
// - Reword pastDateForbidden (now applies to every non-owner role, not just agents)
import { readFileSync, writeFileSync } from 'node:fs';

const files = ['es', 'en', 'pt', 'ko'];

const texts = {
  es: {
    pastDateForbidden:
      'No puedes registrar ni mover citas a fechas anteriores a hoy. Solo el propietario puede hacerlo.',
    ownerPastEdit:
      'Solo el propietario puede modificar citas de fechas pasadas.',
    ownerPastCreate:
      'Solo el propietario puede registrar citas en fechas pasadas.',
    pastFrozenNotice:
      'Las citas de fechas pasadas solo puede modificarlas el propietario. Puedes consultar la información, pero no editarla.',
  },
  en: {
    pastDateForbidden:
      'You cannot book or move appointments to dates before today. Only the owner can do that.',
    ownerPastEdit: 'Only the owner can modify appointments from past dates.',
    ownerPastCreate: 'Only the owner can book appointments on past dates.',
    pastFrozenNotice:
      'Appointments on past dates can only be modified by the owner. You can view the details but not edit them.',
  },
  pt: {
    pastDateForbidden:
      'Você não pode registrar nem mover agendamentos para datas anteriores a hoje. Apenas o proprietário pode fazer isso.',
    ownerPastEdit:
      'Apenas o proprietário pode modificar agendamentos de datas passadas.',
    ownerPastCreate:
      'Apenas o proprietário pode registrar agendamentos em datas passadas.',
    pastFrozenNotice:
      'Agendamentos de datas passadas só podem ser modificados pelo proprietário. Você pode consultar as informações, mas não editá-las.',
  },
  ko: {
    pastDateForbidden:
      '오늘 이전 날짜로 예약을 등록하거나 이동할 수 없습니다. 소유자만 가능합니다.',
    ownerPastEdit: '과거 날짜의 예약은 소유자만 수정할 수 있습니다.',
    ownerPastCreate: '과거 날짜로 예약을 등록할 수 있는 사람은 소유자뿐입니다.',
    pastFrozenNotice:
      '과거 날짜의 예약은 소유자만 수정할 수 있습니다. 정보는 조회할 수 있지만 편집할 수 없습니다.',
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

for (const lang of files) {
  const path = `messages/${lang}.json`;
  const json = JSON.parse(readFileSync(path, 'utf8'));
  const t = texts[lang];

  const agenda = json.Api.agenda;
  if (agenda.ownerPastEdit || agenda.ownerPastCreate) {
    throw new Error(`${lang}: keys already exist`);
  }
  agenda.pastDateForbidden = t.pastDateForbidden;
  json.Api.agenda = insertAfter(agenda, 'agentStatusLocked', [
    ['ownerPastEdit', t.ownerPastEdit],
    ['ownerPastCreate', t.ownerPastCreate],
  ]);

  const dialog = json.Agenda.dialog;
  if (dialog.pastFrozenNotice) throw new Error(`${lang}: notice exists`);
  json.Agenda.dialog = insertAfter(dialog, 'pastDateForbidden', [
    ['pastFrozenNotice', t.pastFrozenNotice],
  ]);

  writeFileSync(path, JSON.stringify(json, null, 2) + '\n', 'utf8');
  // Re-parse to prove validity.
  JSON.parse(readFileSync(path, 'utf8'));
  console.log(`${lang}: ok`);
}
console.log('done');
