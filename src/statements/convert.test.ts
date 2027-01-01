import { describe, expect, it } from 'vitest';
import { convertTransactions } from './convert';
import { decimal, roundMoney } from './money';
import type { PtaxTable } from './ptax';
import { reviewedTx } from './testing';
import type { ConversionPolicy } from './types';

const usd: PtaxTable = {
  currency: 'USD', from: '2026-05-20', to: '2026-06-30',
  rates: [
    { date: '2026-06-02', buy: '5.0154', sell: '5.016' },
    { date: '2026-06-03', buy: '5.0409', sell: '5.0415' },
  ],
};
const eur: PtaxTable = {
  currency: 'EUR', from: '2026-05-20', to: '2026-06-30',
  rates: [{ date: '2026-06-02', buy: '5.8379', sell: '5.8396' }],
};
const policy: ConversionPolicy = { output: 'BRL', quote: 'buy', day: 'previous', parity: {} };
const convert = (tx: ReturnType<typeof reviewedTx>, p = policy, tables = [usd, eur]) =>
  convertTransactions([tx], tx.original.currency, p, tables);

describe('rounding', () => {
  it('sends ties to the even cent, in both signs', () => {
    expect(roundMoney(decimal('125.385'))).toBe('125.38');
    expect(roundMoney(decimal('125.375'))).toBe('125.38');
    expect(roundMoney(decimal('-125.385'))).toBe('-125.38');
    expect(roundMoney(decimal('125.3850001'))).toBe('125.39');
  });

  it('never writes a negative zero', () => {
    expect(roundMoney(decimal('-0.001'))).toBe('0.00');
  });

  it('rounds the exact product, which floating point gets wrong', () => {
    // 75 x 5.0154 = 376.155 exactly.
    expect(convert(reviewedTx({ amount: '75.00' })).entries[0]).toMatchObject({
      amount: '376.16', exactAmount: '376.155',
    });
    // 25 x 5.0154 = 125.385 exactly.
    expect(convert(reviewedTx({ amount: '25.00' })).entries[0].amount).toBe('125.38');
  });
});

describe('convertTransactions', () => {
  it('signs the amount by direction, whatever sign the document used', () => {
    expect(convert(reviewedTx({ direction: 'debit' })).entries[0].amount).toBe('-501.54');
    expect(convert(reviewedTx({ direction: 'debit', amount: '-100.00' })).entries[0].amount).toBe('-501.54');
  });

  it('uses the rate of each currency', () => {
    expect(convert(reviewedTx({ currency: 'EUR' })).entries[0]).toMatchObject({
      amount: '583.79', rate: { currency: 'EUR', value: '5.8379', date: '2026-06-02' },
    });
  });

  it('leaves amounts already in BRL alone', () => {
    expect(convert(reviewedTx({ currency: 'BRL' })).entries[0]).toMatchObject({ amount: '100.00', rate: null });
  });

  it('treats a stablecoin as a dollar only when the user accepted it', () => {
    const tx = reviewedTx({ currency: 'USDC' });
    expect(convert(tx).issues).toEqual([{ fitId: 'tx-1', problem: 'parity_not_accepted' }]);
    expect(convert(tx, { ...policy, parity: { USDC: 'USD' } }).entries[0].amount).toBe('501.54');
  });

  it('exports in the original currency without a rate', () => {
    const original = { ...policy, output: 'original' } as const;
    const result = convert(reviewedTx(), original, []);
    expect(result).toMatchObject({ currency: 'USD', issues: [], entries: [{ amount: '100.00', rate: null }] });
    expect(convertTransactions([reviewedTx({ currency: 'EUR' })], 'USD', original, []).issues[0].problem)
      .toBe('mixed_currencies');
    expect(convert(reviewedTx({ currency: 'USDC' }), original, []).issues[0].problem).toBe('parity_not_accepted');
  });

  it('reports what blocks the export instead of guessing', () => {
    expect(convert(reviewedTx({ direction: null })).issues[0].problem).toBe('missing_direction');
    expect(convert(reviewedTx({ date: '2026-07-10' })).issues[0].problem).toBe('missing_rate');
    expect(convert(reviewedTx({ currency: 'MXN' })).issues[0].problem).toBe('missing_rate');
  });

  it('accepts a manual rate, but not one from after the transaction or not above zero', () => {
    const tx = reviewedTx({ currency: 'MXN' });
    const withRate = (date: string, value: string) => convertTransactions([tx], 'MXN', policy, [], {
      'tx-1': { source: 'manual', currency: 'MXN', date, value },
    });
    expect(withRate('2026-06-02', '0.29').entries[0].amount).toBe('29.00');
    expect(withRate('2026-06-04', '0.29').issues[0].problem).toBe('invalid_manual_rate');
    expect(withRate('2026-06-02', '0').issues[0].problem).toBe('invalid_manual_rate');
  });

  it('skips excluded transactions', () => {
    const result = convert(reviewedTx({ direction: null }, { included: false }));
    expect(result).toMatchObject({ entries: [], issues: [] });
  });
});
