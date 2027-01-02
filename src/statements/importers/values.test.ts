import { describe, expect, it } from 'vitest';
import { parseAmount, parseDate, possibleDateOrders, possibleDecimalSeparators } from './values';

describe('parseAmount', () => {
  it.each([
    ['1,234.56', '.', '1234.56'],
    ['1.234,56', ',', '1234.56'],
    ['1 234 567,8', ',', '1234567.8'],
    ["1’234.50", '.', '1234.50'],
    ['.45', '.', '0.45'],
    ['12', ',', '12'],
    ['-50.00', '.', '-50.00'],
    ['−50.00', '.', '-50.00'],
    ['50.00-', '.', '-50.00'],
    ['(50.00)', '.', '-50.00'],
    ['+50.00', '.', '50.00'],
    ['-$1,000.00', '.', '-1000.00'],
    ['$-1,000.00', '.', '-1000.00'],
    ['R$ 1.000,00', ',', '1000.00'],
    ['€ 9,90', ',', '9.90'],
    ['-0.00', '.', '0.00'],
  ] as const)('reads %s with "%s" as %s', (text, separator, expected) => {
    expect(parseAmount(text, separator)).toBe(expected);
  });

  it.each([
    ['1,50', '.'], ['1.50', ','], ['1,234.56', ','], ['1,23,456', '.'], ['1,234 567', '.'],
    ['', '.'], ['-', '.'], ['abc', '.'], ['12 USD', '.'], ['(-50)', '.'], ['1.2.3', '.'], ['1e5', '.'],
  ] as const)('refuses %s with "%s" instead of guessing', (text, separator) => {
    expect(parseAmount(text, separator)).toBeNull();
  });
});

describe('parseDate', () => {
  it.each([
    ['2026-06-03', 'YMD', '2026-06-03', null],
    ['03/06/2026', 'DMY', '2026-06-03', null],
    ['6/3/2026', 'MDY', '2026-06-03', null],
    ['03.06.26', 'DMY', '2026-06-03', null],
    ['03/06/2026 - 14:05', 'DMY', '2026-06-03', '14:05:00'],
    ['06/03/2026, 2:05:09 PM', 'MDY', '2026-06-03', '14:05:09'],
    ['06/03/2026 12:30 am', 'MDY', '2026-06-03', '00:30:00'],
    ['03/06/2026 23:59 BRT', 'DMY', '2026-06-03', '23:59:00'],
    ['2026-06-03T23:30:00.000Z', 'YMD', '2026-06-03', '23:30:00'],
    ['2026-06-03 23:30:00-03:00', 'YMD', '2026-06-03', '23:30:00'],
  ] as const)('reads %s as %s without moving the day', (text, order, date, time) => {
    expect(parseDate(text, order)).toEqual({ date, time });
  });

  it.each([
    ['31/02/2026', 'DMY'], ['13/13/2026', 'DMY'], ['26-06-03', 'YMD'], ['2026-06-03', 'DMY'],
    ['03/06-2026', 'DMY'], ['03/06/2026 25:00', 'DMY'], ['03/06/2026 13:00 PM', 'DMY'], ['', 'DMY'], ['Total', 'DMY'],
  ] as const)('refuses %s as %s', (text, order) => {
    expect(parseDate(text, order)).toBeNull();
  });
});

describe('format suggestions', () => {
  it('settles the format when the values allow only one', () => {
    expect(possibleDateOrders(['03/06/2026', '', '25/06/2026'])).toEqual(['DMY']);
    expect(possibleDecimalSeparators(['1.234,56', '10'])).toEqual([',']);
  });

  it('keeps every option when the file alone cannot tell', () => {
    expect(possibleDateOrders(['03/06/2026'])).toEqual(['DMY', 'MDY']);
    expect(possibleDecimalSeparators(['1,234'])).toEqual(['.', ',']);
  });

  it('does not let a footer or an empty cell get in the way', () => {
    expect(possibleDateOrders(['25/06/2026', '', 'Total'])).toEqual(['DMY']);
  });

  it('offers nothing when the values disagree or none can be read', () => {
    expect(possibleDateOrders(['Total', ''])).toEqual([]);
    expect(possibleDateOrders(['25/06/2026', '06/25/2026'])).toEqual([]);
  });
});
