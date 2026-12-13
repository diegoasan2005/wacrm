// rates-view: valores de tarifarios con MoneyInput (formateados).
import { readFileSync, writeFileSync } from "node:fs";

const p = "src/components/payroll/rates-view.tsx";
let s = readFileSync(p, "utf8");

// 1. imports: useRef + MoneyInput
if (!s.includes("useRef")) {
  s = s.replace(
    "import { useCallback, useEffect, useState } from 'react';",
    "import { useCallback, useEffect, useRef, useState } from 'react';"
  );
}
if (!s.includes("money-input")) {
  s = s.replace(
    "import { Button } from '@/components/ui/button';",
    "import { MoneyInput } from '@/components/payroll/money-input';\nimport { Button } from '@/components/ui/button';"
  );
}

// 2. overForm value como número
s = s.replace(
  "useState<Record<string, { user_id: string; value: string }>>",
  "useState<Record<string, { user_id: string; value: number }>>"
);
s = s.replaceAll("{ user_id: '', value: '' }", "{ user_id: '', value: 0 }");
s = s.replaceAll("value: cur[s.service_id]?.value ?? ''", "value: cur[s.service_id]?.value ?? 0");

// 3. input base controlado con MoneyInput (guarda onBlur como antes)
const baseOld = `                          <Input
                            type="number"
                            className="h-7 w-28 bg-muted text-right"
                            defaultValue={s.value}
                            min={0}
                            onBlur={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              if (v !== s.value) void onValueChange(i, String(v));
                            }}`;
const baseNew = `                          <MoneyInput
                            className="h-7 w-28 bg-muted text-right"
                            value={s.value}
                            onValueChange={(v) => void onValueChange(i, String(v))}`;
if (!s.includes(baseOld)) throw new Error("base input no encontrado");
s = s.replace(baseOld, baseNew);

// 4. input de excepción con MoneyInput
const overOld = `                            <Input
                              type="number"
                              className="h-7 w-24 bg-muted text-right"
                              placeholder={t('overrideValue')}
                              value={overForm[s.service_id]?.value ?? ''}
                              onChange={(e) =>
                                setOverForm((cur) => ({ ...cur, [s.service_id]: { user_id: cur[s.service_id]?.user_id ?? '', value: e.target.value } }))
                              }`;
const overNew = `                            <MoneyInput
                              className="h-7 w-24 bg-muted text-right"
                              placeholder={t('overrideValue')}
                              value={overForm[s.service_id]?.value ?? 0}
                              onValueChange={(v) =>
                                setOverForm((cur) => ({ ...cur, [s.service_id]: { user_id: cur[s.service_id]?.user_id ?? '', value: v } }))
                              }`;
if (!s.includes(overOld)) throw new Error("override input no encontrado");
s = s.replace(overOld, overNew);

// 5. disabled del botón de excepción
s = s.replace(
  "disabled={!(Number(overForm[s.service_id]?.value) > 0) || !overForm[s.service_id]?.user_id}",
  "disabled={!(overForm[s.service_id]?.value > 0) || !overForm[s.service_id]?.user_id}"
);

writeFileSync(p, s);
console.log("rates-view actualizado");
