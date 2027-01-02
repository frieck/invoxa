import type { DecimalString, IsoDate } from '../types';

export type DecimalSeparator = '.' | ',';
export type DateOrder = 'YMD' | 'DMY' | 'MDY';

const DECIMAL_SEPARATORS: DecimalSeparator[] = ['.', ','];
const DATE_ORDERS: DateOrder[] = ['YMD', 'DMY', 'MDY'];

const NUMBER: Record<DecimalSeparator, RegExp> = {
  '.': /^(\d+|\d{1,3}(?:([,' ])\d{3})(?:\2\d{3})*)?(?:\.(\d+))?$/,
  ',': /^(\d+|\d{1,3}(?:([.' ])\d{3})(?:\2\d{3})*)?(?:,(\d+))?$/,
};

// Returns null rather than guess: "1,50" read with a decimal point is an error, not 150.
export function parseAmount(text: string, separator: DecimalSeparator): DecimalString | null {
  let value = text.replace(/\s/g, ' ').replace(/\u2019/g, "'").replace(/[\u2212\u2013]/g, '-').trim();
  let negative = false;

  const parentheses = /^\((.*)\)$/.exec(value);
  if (parentheses) {
    negative = true;
    value = parentheses[1].trim();
  }
  const withoutSymbol = value.replace(/(?:\b[A-Z]{1,2})?\p{Sc}/u, '').trim();
  const sign = /^([+-])?\s*(.*?)\s*(-)?$/.exec(withoutSymbol)!;
  if ([parentheses, sign[1], sign[3]].filter(Boolean).length > 1) return null;
  negative ||= sign[1] === '-' || sign[3] === '-';

  const match = NUMBER[separator].exec(sign[2]);
  if (!match || (match[1] === undefined && match[3] === undefined)) return null;
  const whole = (match[1] ?? '0').replace(/\D/g, '');
  const digits = match[3] === undefined ? whole : `${whole}.${match[3]}`;
  return negative && /[1-9]/.test(digits) ? `-${digits}` : digits;
}

const DATE_TIME = new RegExp(
  '^(\\d{1,4})([/.-])(\\d{1,2})\\2(\\d{1,4})'
  + '(?:(?:T|,?\\s+(?:-\\s+)?)(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:[.,]\\d+)?)?\\s*([AP]M)?'
  + '\\s*(?:Z|[A-Z]{3,4}|(?:UTC|GMT)?[+-]\\d{2}:?\\d{2})?)?$',
  'i',
);

// The date stays as the document shows it: a time zone is accepted and not converted.
export function parseDate(text: string, order: DateOrder): { date: IsoDate; time: string | null } | null {
  const match = DATE_TIME.exec(text.trim());
  if (!match) return null;
  const [, first, , second, third, hourText, minute, secondOfMinute = '00', meridiem] = match;

  const [yearText, month, day] = {
    YMD: [first, second, third],
    DMY: [third, second, first],
    MDY: [third, first, second],
  }[order];
  if (month.length > 2 || day.length > 2) return null;
  if (yearText.length !== 4 && (yearText.length !== 2 || order === 'YMD')) return null;
  const year = yearText.length === 2 ? `20${yearText}` : yearText;

  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  if (hourText === undefined) return { date, time: null };

  let hour = Number(hourText);
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem.toUpperCase() === 'PM' ? 12 : 0);
  }
  if (hour > 23 || Number(minute) > 59 || Number(secondOfMinute) > 59) return null;
  return { date, time: `${String(hour).padStart(2, '0')}:${minute}:${secondOfMinute}` };
}

// One result settles the format; several mean the file alone cannot tell and the user must choose.
// Text that no format reads, such as a "Total" footer, does not count.
function possibleFormats<T>(formats: T[], values: string[], reads: (value: string, format: T) => boolean): T[] {
  const readable = values.filter((value) => formats.some((format) => reads(value, format)));
  return readable.length === 0 ? [] : formats.filter((format) => readable.every((value) => reads(value, format)));
}

export function possibleDecimalSeparators(values: string[]): DecimalSeparator[] {
  return possibleFormats(DECIMAL_SEPARATORS, values, (value, separator) => parseAmount(value, separator) !== null);
}

export function possibleDateOrders(values: string[]): DateOrder[] {
  return possibleFormats(DATE_ORDERS, values, (value, order) => parseDate(value, order) !== null);
}
