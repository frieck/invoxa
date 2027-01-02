import { describe, expect, it, vi } from 'vitest';
import { fetchPtax, formatRate, parsePtax, ptaxUrl, selectRate, todayInBrazil } from './ptax';
import type { PtaxTable } from './ptax';

// Made-up rates on a real calendar: 20/11 is a holiday and 21-22/11 a weekend.
const november: PtaxTable = {
  currency: 'USD', from: '2026-11-10', to: '2026-11-24',
  rates: [
    { date: '2026-11-18', buy: '5.1', sell: '5.1006' },
    { date: '2026-11-19', buy: '5.8883', sell: '5.8889' },
    { date: '2026-11-23', buy: '5.9', sell: '5.9006' },
  ],
};
const previous = { quote: 'buy', day: 'previous' } as const;
const same = { quote: 'buy', day: 'same' } as const;

const bulletin = (tipoBoletim: string, dataHoraCotacao: string, cotacaoCompra: number) =>
  ({ tipoBoletim, dataHoraCotacao, cotacaoCompra, cotacaoVenda: cotacaoCompra + 1 });

describe('selectRate', () => {
  it('uses the last closing strictly before the transaction, across holidays and weekends', () => {
    expect(selectRate(november, '2026-11-23', previous)).toEqual({
      source: 'ptax', currency: 'USD', date: '2026-11-19', value: '5.8883',
    });
  });

  it('can use the closing of the day itself, falling back to the one before', () => {
    expect(selectRate(november, '2026-11-23', same)?.date).toBe('2026-11-23');
    expect(selectRate(november, '2026-11-22', same)?.date).toBe('2026-11-19');
  });

  it('can use the selling rate', () => {
    expect(selectRate(november, '2026-11-20', { quote: 'sell', day: 'previous' })?.value).toBe('5.8889');
  });

  it('refuses days the table does not cover instead of reusing an old rate', () => {
    expect(selectRate(november, '2026-11-25', previous)?.date).toBe('2026-11-23');
    expect(selectRate(november, '2026-11-26', previous)).toBeNull();
    expect(selectRate(november, '2026-11-25', same)).toBeNull();
    expect(selectRate(november, '2026-11-10', previous)).toBeNull();
  });

  it('returns nothing when the covered days have no rate yet', () => {
    expect(selectRate(november, '2026-11-15', previous)).toBeNull();
  });
});

describe('fetchPtax', () => {
  const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('looks back across the turn of the year', async () => {
    const fetchFn = reply({ value: [bulletin('Fechamento', '2025-12-31 13:06:26.54', 5.5)] });
    const table = await fetchPtax('USD', '2026-01-02', '2026-01-05', { fetchFn, today: '2026-02-01' });
    expect(table).toMatchObject({ from: '2025-12-23', to: '2026-01-05' });
    expect(selectRate(table, '2026-01-02', previous)).toMatchObject({ date: '2025-12-31', value: '5.5000' });
  });

  it('never claims to know the closing of today', async () => {
    const fetchFn = reply({ value: [] });
    const table = await fetchPtax('USD', '2026-06-10', '2026-06-10', { fetchFn, today: '2026-06-10' });
    expect(table.to).toBe('2026-06-09');
  });

  it('reports an API failure', async () => {
    await expect(fetchPtax('USD', '2026-06-01', '2026-06-02', { fetchFn: reply({}, 503), today: '2026-07-01' }))
      .rejects.toThrow('503');
  });

  it('asks for the currency and period, with dates in MM-DD-YYYY', () => {
    const url = ptaxUrl('EUR', '2026-06-02', '2026-06-13');
    expect(url).toContain("@moeda='EUR'");
    expect(url).toContain("@dataInicial='06-02-2026'");
    expect(url).toContain("@dataFinalCotacao='06-13-2026'");
  });
});

it('keeps only closing bulletins, oldest first', () => {
  expect(parsePtax({
    value: [
      bulletin('Fechamento', '2026-06-03 13:06:26.54', 5.0409),
      bulletin('Abertura', '2026-06-02 10:09:27.291', 5.013),
      bulletin('Fechamento', '2026-06-02 13:10:30.711', 5.0154),
    ],
  }).map((r) => [r.date, r.buy])).toEqual([['2026-06-02', '5.0154'], ['2026-06-03', '5.0409']]);
});

it('shows rates with at least four decimal places', () => {
  expect(formatRate('5.67')).toBe('5.6700');
  expect(formatRate('0.036412')).toBe('0.036412');
});

it('takes the day from the Brazilian clock', () => {
  expect(todayInBrazil(new Date('2026-06-10T01:00:00Z'))).toBe('2026-06-09');
});
