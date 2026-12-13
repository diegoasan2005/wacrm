'use client';

import { forwardRef, type ComponentProps } from 'react';

import { Input } from '@/components/ui/input';

// ============================================================
// MoneyInput — caja de valor en COP con separador de miles
// mientras se digita ("80.000"). El usuario puede escribir con o
// sin puntos (todo lo no-numérico se ignora) y onValueChange
// entrega SIEMPRE el número limpio, nunca el texto formateado.
// ============================================================

export const MoneyInput = forwardRef<
  HTMLInputElement,
  ComponentProps<typeof Input> & {
    value: number;
    onValueChange: (value: number) => void;
  }
>(function MoneyInput({ value, onValueChange, ...props }, ref) {
  return (
    <Input
      ref={ref}
      inputMode="numeric"
      {...props}
      value={value > 0 ? value.toLocaleString('es-CO') : ''}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '');
        onValueChange(digits ? Number(digits) : 0);
      }}
    />
  );
});
