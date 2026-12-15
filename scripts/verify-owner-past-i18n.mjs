// Prove JSON.parse(newFile) === JSON.parse(HEAD file) + only the 4
// intended mutations — i.e. the re-stringify changed nothing the app
// loads; duplicated blocks in the raw file were already merged by the
// parser (and by next-intl) before this change.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MUTATIONS = {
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

function deepEqual(a, b, path) {
  if (a === b) return [];
  if (
    typeof a !== 'object' || a === null ||
    typeof b !== 'object' || b === null
  ) return [`${path}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`];
  const diffs = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a)) diffs.push(`${path}.${k}: MISSING in old`);
    else if (!(k in b)) diffs.push(`${path}.${k}: MISSING in new`);
    else diffs.push(...deepEqual(a[k], b[k], `${path}.${k}`));
  }
  return diffs;
}

let failed = false;
for (const lang of ['es', 'en', 'pt', 'ko']) {
  const headRaw = execSync(
    `git show HEAD:messages/${lang}.json`, { encoding: 'utf8', maxBuffer: 1e8 }
  );
  const old = JSON.parse(headRaw);
  const neu = JSON.parse(readFileSync(`messages/${lang}.json`, 'utf8'));
  const t = MUTATIONS[lang];

  old.Api.agenda.pastDateForbidden = t.pastDateForbidden;
  old.Api.agenda.ownerPastEdit = t.ownerPastEdit;
  old.Api.agenda.ownerPastCreate = t.ownerPastCreate;
  old.Agenda.dialog.pastFrozenNotice = t.pastFrozenNotice;

  const diffs = deepEqual(old, neu, lang);
  if (diffs.length) {
    failed = true;
    console.log(`${lang}: MISMATCH`);
    diffs.slice(0, 20).forEach((d) => console.log('  ' + d));
  } else {
    console.log(`${lang}: parse-identical (except the 4 mutations)`);
  }
}
process.exit(failed ? 1 : 0);
