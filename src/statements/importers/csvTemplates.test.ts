import { describe, expect, it } from 'vitest';
import { readCsv } from './csvTable';
import { csvTemplates, isComplete, matchTemplate } from './csvTemplates';
import type { CsvTemplate } from './csvTemplates';
import { importMappedCsv } from './mappedCsv';

// Synthetic data only: this repository is public.
const file = (...rows: string[][]) => new TextEncoder().encode(
  `\uFEFF${rows.map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\r\n')}`,
);
const template = (name: string) => csvTemplates.find((t) => t.name === name) as CsvTemplate;

describe.each(csvTemplates)('$name template', ({ headers, mapping }) => {
  it('only points at columns the file has', () => {
    const { amount, currency, fee } = mapping;
    const columns = [
      mapping.dateColumn, mapping.descriptionColumn, mapping.statusColumn, mapping.idColumn,
      fee?.column, fee?.currencyColumn,
      'column' in currency ? currency.column : null,
      ...(amount.kind === 'split' ? [amount.creditColumn, amount.debitColumn] : [amount.column]),
      ...(amount.kind === 'typed' ? [amount.typeColumn, amount.received?.column, amount.received?.currencyColumn] : []),
    ].filter(Boolean);
    expect(headers).toEqual(expect.arrayContaining(columns));
  });
});

describe('matchTemplate', () => {
  const ruvo = template('Ruvo');
  const row = (date: string, type: string, [sent, from]: string[], [received, to]: string[], fee = '') =>
    [date, type, 'PIX', sent, from, received, to, '', '', '', fee, fee && 'USDC', 'Sucesso'];
  const read = (...rows: string[][]) => {
    const bytes = file(ruvo.headers, ...rows);
    const { mapping } = matchTemplate(readCsv(bytes))!;
    if (!isComplete(mapping)) throw new Error('incomplete');
    return importMappedCsv(bytes, mapping);
  };
  const day = '05/03/2026 10:00 BRT';

  it('reads the Ruvo CSV by its type column', () => {
    const { statement, issues } = read(
      row(day, 'Crédito', ['100.00', 'USD'], ['99.50', 'USDC']),
      row(day, 'Débito', ['60.50', 'USDC'], ['300.00', 'BRL'], '1.25'),
      row(day, 'Débito', ['30.00', 'USDC'], ['30.00', 'USDC']),
    );
    expect(issues).toEqual([]);
    expect(statement.transactions).toMatchObject([
      { date: '2026-03-05', time: '10:00:00', description: 'PIX', amount: '99.50', currency: 'USDC', direction: 'credit' },
      { amount: '60.50', currency: 'USDC', fee: '1.25', feeCurrency: 'USDC', direction: 'debit', status: 'Sucesso' },
      { amount: '30.00', currency: 'USDC', direction: 'debit' },
    ]);
  });

  it('goes by the currencies when the type says something else', () => {
    const { statement } = read(
      row(day, 'Tipo A', ['100.00', 'USD'], ['100.00', 'USDC']),
      row(day, 'Tipo B', ['60.50', 'USDC'], ['300.00', 'BRL']),
    );
    expect(statement.transactions.map((t) => t.direction)).toEqual(['credit', 'debit']);
  });

  it('asks when neither is clear or they disagree', () => {
    const both = [['50.00', 'USDC'], ['49.00', 'USDC']] as const;
    const { statement } = read(
      row(day, 'Envio', [...both[0]], [...both[1]]),
      row(day, 'Recebimento', [...both[0]], [...both[1]]),
      row(day, 'Transferência', [...both[0]], [...both[1]]),
      row(day, 'Recebimento', ['60.50', 'USDC'], ['300.00', 'BRL']),
      row(day, 'Tipo A', ['60.50', 'USDC'], ['', '']),
    );
    expect(statement.transactions.map((t) => [t.direction, t.amount])).toEqual([
      ['debit', '50.00'], ['credit', '49.00'], [null, '50.00'], [null, '60.50'], [null, '60.50'],
    ]);
  });

  it('follows the formats of the file', () => {
    const { mapping } = matchTemplate(readCsv(file(ruvo.headers, row('2026-03-05 10:00', 'Tipo A', ['1.100,00', 'USDC'], ['', '']))))!;
    expect(mapping).toMatchObject({ dateOrder: 'YMD', decimalSeparator: ',' });
  });

  it('is not complete while the file leaves a format open', () => {
    const { mapping } = matchTemplate(readCsv(file(ruvo.headers, row('05/03/2026', 'Tipo A', ['1,100', 'USDC'], ['', '']))))!;
    expect(mapping).toMatchObject({ dateOrder: 'DMY', decimalSeparator: undefined });
    expect(isComplete(mapping)).toBe(false);
  });

  it('ignores a file with other headers', () => {
    expect(matchTemplate(readCsv(file([...ruvo.headers, 'Nova'], [...row('05/03/2026', 'Tipo A', ['1.00', 'USDC'], ['', '']), ''])))).toBeNull();
  });
});
