import { readFileSync } from "node:fs";
const lines = readFileSync("messages/es.json", "utf8").split("\n");
let depth = 0, inStr = false, esc = false;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  for (const ch of line) {
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === "{" || ch === "[") depth++;
    if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) console.log("root cierra en línea", i + 1, "→", line.trim().slice(0, 50));
      if (depth < 0) console.log("depth NEGATIVO en línea", i + 1);
    }
  }
  if (i >= 3104 && i <= 3114) console.log(`${i + 1} | d=${depth} | ${line.slice(0, 60)}`);
  if (i >= 3244 && i <= 3254) console.log(`${i + 1} | d=${depth} | ${line.slice(0, 60)}`);
}
console.log("depth final:", depth);
