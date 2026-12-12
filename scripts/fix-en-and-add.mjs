// One-shot: repair en.json double comma + add reread keys to pt/ko
// using comma-less anchors (comma added by the replacement).
import { readFileSync, writeFileSync } from "node:fs";

// 1) Repair en.json
{
  const p = "messages/en.json";
  let s = readFileSync(p, "utf8");
  const broken = '"syncNow": "Sync now",,\n      "rereadFolder"';
  if (s.includes(broken)) {
    s = s.replace(broken, '"syncNow": "Sync now",\n      "rereadFolder"');
    writeFileSync(p, s);
    console.log("en.json reparado");
  } else {
    JSON.parse(s); // must be valid
    console.log("en ya válido");
  }
}

// 2) pt + ko — comma-less anchor, comma added by replacement
const labels = {
  pt: {
    anchor: '"syncNow": "Sincronizar agora"',
    rereadFolder: "Reler pasta completa",
    rereadHint: "Reinicia a leitura do início da pasta: reprocessa os e-mails conforme a data Processar desde; os já registrados são ignorados",
    rereadConfirm: "A leitura de TODA a pasta de {email} será reiniciada: e-mails já registrados são ignorados e os demais processados conforme a data «Processar desde». Continuar?",
    rereadDone: "Relêitura completa de {email} concluída",
  },
  ko: {
    anchor: '"syncNow": "지금 동기화"',
    rereadFolder: "폴더 전체 다시 읽기",
    rereadHint: "폴더 처음부터 읽기를 다시 시작합니다: 처리 시작일 기준으로 메일을 재처리하며 이미 등록된 것은 건너뜁니다",
    rereadConfirm: "{email}의 전체 폴더 읽기가 다시 시작됩니다: 이미 등록된 메일은 건너뛰고 나머지는 처리 시작일 기준으로 처리됩니다. 계속할까요?",
    rereadDone: "{email} 전체 재읽기 완료",
  },
};

for (const [lang, k] of Object.entries(labels)) {
  const p = `messages/${lang}.json`;
  let s = readFileSync(p, "utf8");
  const c = JSON.parse(s);
  if (c.TxConfig?.mail?.rereadFolder) {
    console.log(lang, "ya existe");
    continue;
  }
  // First occurrence = TxConfig.mail (precedes TxDashboard in file
  // order); placement is validated on the parsed object below.
  if (!s.includes(k.anchor)) throw new Error(`${lang}: anchor missing`);
  const serialized = JSON.stringify(
    { rereadFolder: k.rereadFolder, rereadHint: k.rereadHint, rereadConfirm: k.rereadConfirm, rereadDone: k.rereadDone },
    null,
    2,
  ).replace(/\n/g, "\n      ");
  s = s.replace(k.anchor, `${k.anchor},\n    ${serialized}`);
  writeFileSync(p, s);
  const check = JSON.parse(readFileSync(p, "utf8"));
  if (check.TxConfig.mail?.rereadFolder !== k.rereadFolder) throw new Error(`${lang}: bad placement`);
  console.log(lang, "ok");
}
