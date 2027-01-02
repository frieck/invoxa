import { Decimal } from 'decimal.js';
import type { DecimalString } from './types';

const Money = Decimal.clone({ precision: 50 });

export function decimal(value: DecimalString): Decimal {
  return new Money(value);
}

// Ties go to the even cent, which is what the accounting files used as reference do.
export function roundMoney(value: Decimal): DecimalString {
  const rounded = value.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
  return (rounded.isZero() ? rounded.abs() : rounded).toFixed(2);
}
