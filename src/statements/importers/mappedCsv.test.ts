import { describe, expect, it } from 'vitest';
import { convertTransactions } from '../convert';
import { standardOfx } from '../exporters/standard';
import { buildFitIds } from '../fitId';
import { importMappedCsv } from './mappedCsv';
import type { CsvMapping } from './mappedCsv';

// Synthetic data only: this repository is public.
const bytes = (...lines: string[]) => new TextEncoder().encode(lines.join('\n'));
const header = 'Date,Details,Amount,Fee,State,Ref';
const mapping: CsvMapping = {
  delimiter: ',',
  headers: header.split(','),
  dateColumn: 'Date',
  dateOrder: 'YMD',
  descriptionColumn: 'Details',
  decimalSeparator: '.',
  amount: { kind: 'signed', column: 'Amount' },
  currency: { fixed: 'USD' },
  fee: null,
  statusColumn: 'State',
  idColumn: 'Ref',
};
const importRows = (overrides: Partial<CsvMapping>, ...rows: string[]) =>
  importMappedCsv(bytes(header, ...rows), { ...mapping, ...overrides });

describe('importMappedCsv', () => {
  it('reads a row into the common model and keeps the original columns', () => {
    const { statement, issues } = importRows({}, '2026-06-03 10:15,  Client   payment ,"1,250.50",,Completed,A1');
    expect(issues).toEqual([]);
    expect(statement).toMatchObject({ currency: 'USD', openingBalance: null, closingBalance: null, periodStart: null });
    expect(statement.transactions).toEqual([{
      sourceRef: 'line 2', date: '2026-06-03', time: '10:15:00', externalId: 'A1',
      description: 'Client payment', amount: '1250.50', currency: 'USD', direction: 'credit',
      suggestedNature: 'unidentified', suggestedDescription: 'Client payment',
      counterAmount: null, counterCurrency: null, fee: null, feeCurrency: null, status: 'Completed',
      raw: {
        Date: '2026-06-03 10:15', Details: '  Client   payment ', Amount: '1,250.50', Fee: '', State: 'Completed', Ref: 'A1',
      },
    }]);
  });

  it('takes the direction from the sign', () => {
    const { statement } = importRows({}, '2026-06-03,a,-10.00,,,', '2026-06-03,b,10.00,,,', '2026-06-03,c,0.00,,,');
    expect(statement.transactions.map((t) => [t.amount, t.direction]))
      .toEqual([['10.00', 'debit'], ['10.00', 'credit'], ['0.00', null]]);
  });

  it('takes the direction from separate credit and debit columns', () => {
    const { statement, issues } = importMappedCsv(bytes(
      'Date,Details,In,Out',
      '2026-06-03,a,10.00,',
      '2026-06-03,b,0.00,20.00',
      '2026-06-03,c,,-30.00',
      '2026-06-03,d,-40.00,',
      '2026-06-03,e,1.00,2.00',
      '2026-06-03,f,,',
    ), {
      ...mapping, headers: ['Date', 'Details', 'In', 'Out'], statusColumn: null, idColumn: null,
      amount: { kind: 'split', creditColumn: 'In', debitColumn: 'Out' },
    });
    expect(statement.transactions.map((t) => [t.amount, t.direction]))
      .toEqual([['10.00', 'credit'], ['20.00', 'debit'], ['30.00', 'debit'], ['40.00', null]]);
    expect(issues.map((i) => [i.line, i.problem])).toEqual([[6, 'two_amounts'], [7, 'missing_amount']]);
  });

  it('takes the direction from a type column and leaves unknown types to the user', () => {
    const { statement } = importRows({
      amount: {
        kind: 'typed', column: 'Amount', typeColumn: 'State',
        creditValues: ['Deposit'], debitValues: ['Withdrawal', 'Card payment'],
      },
    }, '2026-06-03,a,1.00,,deposit,', '2026-06-03,b,2.00,,CARD  PAYMENT,', '2026-06-03,c,3.00,,Other,', '2026-06-03,d,4.00,,,');
    expect(statement.transactions.map((t) => t.direction)).toEqual(['credit', 'debit', null, null]);
  });

  it('keeps an included fee as information and turns a separate one into a transaction', () => {
    const row = '2026-06-03,Transfer,-100.00,-2.50,,';
    const fee = { column: 'Fee', currencyColumn: null };
    expect(importRows({ fee: { ...fee, included: true } }, row).statement.transactions).toMatchObject([
      { amount: '100.00', fee: '2.50', feeCurrency: 'USD' },
    ]);
    expect(importRows({ fee: { ...fee, included: false } }, row).statement.transactions).toMatchObject([
      { amount: '100.00', fee: null, feeCurrency: null },
      {
        sourceRef: 'line 2, fee', amount: '2.50', currency: 'USD', direction: 'debit',
        suggestedNature: 'fee', description: 'Fee - Transfer', fee: null,
      },
    ]);
    expect(importRows({ fee: { ...fee, included: false } }, '2026-06-03,a,1.00,0.00,,').statement.transactions)
      .toHaveLength(1);
  });

  it('reads the currency of each row', () => {
    const { statement, issues } = importRows(
      { currency: { column: 'State' } },
      '2026-06-03,a,1.00,,eur,', '2026-06-03,b,1.00,,USDC,', '2026-06-03,c,1.00,,,',
    );
    expect(statement.currency).toBe('EUR');
    expect(statement.transactions.map((t) => t.currency)).toEqual(['EUR', 'USDC']);
    expect(issues).toMatchObject([{ line: 4, problem: 'invalid_currency' }]);
  });

  it('reports each row it cannot read', () => {
    const { statement, issues } = importRows(
      { fee: { column: 'Fee', currencyColumn: null, included: true } },
      '2026-06-03,ok,1.00,,,',
      '2026-06-03,trailing delimiter,1.00,,,,',
      '03/06/2026,a,1.00,,,',
      '2026-06-03,a,"1,50",,,',
      '2026-06-03,a,,,,',
      '2026-06-03,a,1.00,x,,',
      '2026-06-03,a,1.00',
      '2026-06-03,a,1.00,,,,extra',
    );
    expect(statement.transactions.map((t) => t.description)).toEqual(['ok', 'trailing delimiter']);
    expect(issues.map((i) => i.problem)).toEqual([
      'invalid_date', 'invalid_amount', 'missing_amount', 'invalid_fee', 'wrong_cell_count', 'wrong_cell_count',
    ]);
    expect(issues[0]).toEqual({ line: 4, problem: 'invalid_date', cells: ['03/06/2026', 'a', '1.00', '', '', ''] });
  });

  it('applies a saved mapping to another file and asks for a review when the header changes', () => {
    const saved: CsvMapping = JSON.parse(JSON.stringify(mapping));
    expect(importMappedCsv(bytes(header, '2026-07-01,a,1.00,,,'), saved).statement.transactions).toHaveLength(1);
    for (const changed of ['Date,Details,Amount,State,Fee,Ref', `${header},New`, 'Date,Details,Value,Fee,State,Ref']) {
      expect(() => importMappedCsv(bytes(changed, '2026-07-01,a,1.00,,,'), saved))
        .toThrow(expect.objectContaining({ problem: 'header_changed' }));
    }
  });

  it('refuses a file with only the header', () => {
    expect(() => importRows({})).toThrow(expect.objectContaining({ problem: 'no_transactions' }));
  });

  it('goes from a euro CSV of an unknown bank to a standard OFX in BRL', async () => {
    const { statement, issues } = importMappedCsv(bytes(
      'Buchung;Text;Betrag',
      '03.06.2026;Zahlung Kunde;1.000,00',
      '05.06.2026;Miete;-250,50',
    ), {
      ...mapping, delimiter: ';', headers: ['Buchung', 'Text', 'Betrag'], dateColumn: 'Buchung', dateOrder: 'DMY',
      descriptionColumn: 'Text', decimalSeparator: ',', amount: { kind: 'signed', column: 'Betrag' },
      currency: { fixed: 'EUR' }, statusColumn: null, idColumn: null,
    });
    expect(issues).toEqual([]);

    const fitIds = await buildFitIds('account', statement.transactions);
    const reviewed = statement.transactions.map((original, index) => ({
      fitId: fitIds[index], original, direction: original.direction, nature: original.suggestedNature,
      description: original.suggestedDescription, included: true, exclusionReason: '',
    }));
    const converted = convertTransactions(
      reviewed,
      statement.currency,
      { output: 'BRL', quote: 'buy', day: 'previous', parity: {} },
      [{
        currency: 'EUR', from: '2026-05-20', to: '2026-06-30',
        rates: [{ date: '2026-06-02', buy: '5.8000', sell: '5.8010' }, { date: '2026-06-04', buy: '5.9000', sell: '5.9010' }],
      }],
    );
    expect(converted.issues).toEqual([]);

    const ofx = new TextDecoder().decode(standardOfx.generate({
      account: { bankId: '1', accountId: '2' }, periodStart: '2026-06-01', periodEnd: '2026-06-30',
      currency: converted.currency, closingBalance: null, entries: converted.entries,
      generatedAt: new Date('2026-07-01T12:00:00Z'),
    }));
    expect(ofx).toContain('<CURDEF>BRL');
    expect(ofx.match(/<TRNAMT>[-\d.]+/g)).toEqual(['<TRNAMT>5800.00', '<TRNAMT>-1477.95']);
  });
});
