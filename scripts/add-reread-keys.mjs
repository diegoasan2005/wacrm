// One-shot: add mail reread keys (rereadFolder / rereadHint /
// rereadConfirm / rereadDone) to TxConfig.mail — ×4 languages,
// anchored after syncNow (first occurrence = TxConfig.mail, which
// precedes TxDashboard in file order). Placement validated parsed.
import { readFileSync, writeFileSync } from "node:fs";

const labels = {
  es: {
    anchor: '"syncNow": "Sincronizar ahora",',
    rereadFolder: "Releer carpeta completa",
    rereadHint: "Reinicia la lectura desde el principio de la carpeta: re-procesa los correos según la fecha Procesar desde; los ya registrados se saltan",
    rereadConfirm:
      "Se reiniciará la lectura de TODA la carpeta de {email}: los correos ya registrados se saltan y los demás se procesan según la fecha «Procesar desde». ¿Continuar?",
    rereadDone: "Lectura completa de {email} terminada",
  },
  en: {
    anchor: '"syncNow": "Sync now",',
    rereadFolder: "Re-read entire folder",
    rereadHint: "Restarts reading from the beginning of the folder: re-processes emails per the Process-from date; already-registered ones are skipped",
    rereadConfirm:
      "Reading of the ENTIRE folder of {email} will restart: already-registered emails are skipped and the rest are processed per the «Process from» date. Continue?",
    rereadDone: "Full re-read of {email} finished",
  },
  pt: {
    anchor: '"syncNow": "Sincronizar agora",',
    rereadFolder: "Reler pasta completa",
    rereadHint: "Reinicia a leitura do início da pasta: reprocessa os e-mails conforme a data Processar desde; os já registrados são ignorados",
    rereadConfirm:
      "A leitura de TODA a pasta de {email} será reiniciada: e-mails já registrados são ignorados e os demais processados conforme a data «Processar desde». Continuar?",
    rereadDone: "Relêitura completa de {email} concluída",
  },
  ko: {
    anchor: '"syncNow": "지금 동기화",',
    rereadFolder: "폴더 전체 다시 읽기",
    rereadHint: "폴더 처음부터 읽기를 다시 시작합니다: '처리 시작일' 기준으로 메일을 재처리하며 이미 등록된 것은 건너뜁니다",
    rereadConfirm:
      "{email}의 전체 폴더 읽기가 다시 시작됩니다: 이미 등록된 메일은 건너뛰고 나머지는 '처리 시작일' 기준으로 처리됩니다. 계속할까요?",
    rereadDone: "{email} 전체 재읽기 완료",
  },
};

for (const [lang, k] of Object.entries(labels)) {
  const p = `messages/${lang}.json`;
  let s = readFileSync(p, "utf8");
  if (s.includes('"rereadFolder"')) {
    console.log(lang, "ya existe");
    continue;
  }
  if (!s.includes(k.anchor)) throw new Error(`${lang}: anchor missing`);
  s = s.replace(
    k.anchor,
    `${k.anchor},\n      "rereadFolder": ${JSON.stringify(k.rereadFolder)},\n      "rereadHint": ${JSON.stringify(k.rereadHint)},\n      "rereadConfirm": ${JSON.stringify(k.rereadConfirm)},\n      "rereadDone": ${JSON.stringify(k.rereadDone)},`,
  );
  writeFileSync(p, s);
  const check = JSON.parse(readFileSync(p, "utf8"));
  if (check.TxConfig.mail?.rereadFolder !== k.rereadFolder) throw new Error(`${lang}: bad placement`);
  console.log(lang, "ok → TxConfig.mail.reread*");
}
