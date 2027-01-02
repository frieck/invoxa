import { decimal } from '../money';
import type { Direction, ParsedStatement, ParsedTransaction } from '../types';
import { CsvError, readCsv } from './csvTable';
import type { CsvDelimiter, CsvRow, CsvTable } from './csvTable';
import { parseAmount, parseDate } from './values';
import type { DateOrder, DecimalSeparator } from './values';

export type AmountMapping =
  // The sign gives the direction.
  | { kind: 'signed'; column: string }
  | { kind: 'split'; creditColumn: string; debitColumn: string }
  // Another column says the direction, in words the user sorted into the two lists.
  | { kind: 'typed'; column: string; typeColumn: string; creditValues: string[]; debitValues: string[] };

// Plain JSON, so it can be saved and applied to next month's file.
export interface CsvMapping {
  delimiter: CsvDelimiter;
  // Every header of the file the mapping was made for.
  headers: string[];
  dateColumn: string;
  dateOrder: DateOrder;
  descriptionColumn: string;
  decimalSeparator: DecimalSeparator;
  amount: AmountMapping;
  currency: { column: string } | { fixed: string };
  // `included`: the amount already contains the fee. Otherwise the fee becomes its own transaction.
  fee: { column: string; currencyColumn: string | null; included: boolean } | null;
  statusColumn: string | null;
  idColumn: string | null;
}

export type RowProblem =
  | 'wrong_cell_count'
  | 'invalid_date'
  | 'missing_amount'
  | 'invalid_amount'
  | 'two_amounts'
  | 'invalid_currency'
  | 'invalid_fee';

export interface RowIssue {
  line: number;
  problem: RowProblem;
  cells: string[];
}

export interface CsvImport {
  statement: ParsedStatement;
  // Rows left out of the statement because they could not be read. The user has to see them.
  issues: RowIssue[];
}

class RowError extends Error {
  constructor(readonly problem: RowProblem) {
    super(problem);
  }
}

export function headersChanged(mapping: CsvMapping, table: CsvTable): boolean {
  return JSON.stringify(mapping.headers) !== JSON.stringify(table.headers);
}

const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
const sameWord = (a: string, b: string) => normalize(a).toLowerCase() === normalize(b).toLowerCase();

function readCurrency(text: string): string {
  const currency = text.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{2,9}$/.test(currency)) throw new RowError('invalid_currency');
  return currency;
}

function readAmount(raw: Record<string, string>, mapping: CsvMapping): { amount: string; direction: Direction | null } {
  const read = (column: string) => {
    if (raw[column].trim() === '') return null;
    const value = parseAmount(raw[column], mapping.decimalSeparator);
    if (value === null) throw new RowError('invalid_amount');
    return value;
  };
  // A negative credit may be a reversal or just how the bank writes it: the user decides.
  const unsigned = (value: string, direction: Direction | null) => ({
    amount: value.replace('-', ''),
    direction: direction === 'credit' && value.startsWith('-') ? null : direction,
  });
  const { amount } = mapping;

  if (amount.kind === 'split') {
    const credit = read(amount.creditColumn);
    const debit = read(amount.debitColumn);
    const hasCredit = credit !== null && !decimal(credit).isZero();
    const hasDebit = debit !== null && !decimal(debit).isZero();
    if (hasCredit && hasDebit) throw new RowError('two_amounts');
    if (hasCredit) return unsigned(credit, 'credit');
    if (hasDebit) return unsigned(debit, 'debit');
    const zero = credit ?? debit;
    if (zero === null) throw new RowError('missing_amount');
    return { amount: zero, direction: null };
  }

  const value = read(amount.column);
  if (value === null) throw new RowError('missing_amount');
  if (amount.kind === 'typed') {
    const matches = (words: string[]) => words.some((word) => sameWord(word, raw[amount.typeColumn]));
    return unsigned(value, matches(amount.creditValues) ? 'credit' : matches(amount.debitValues) ? 'debit' : null);
  }
  if (decimal(value).isZero()) return { amount: value, direction: null };
  return { amount: value.replace('-', ''), direction: value.startsWith('-') ? 'debit' : 'credit' };
}

function readFee(raw: Record<string, string>, mapping: CsvMapping, currency: string) {
  if (!mapping.fee || raw[mapping.fee.column].trim() === '') return null;
  const value = parseAmount(raw[mapping.fee.column], mapping.decimalSeparator);
  if (value === null) throw new RowError('invalid_fee');
  if (decimal(value).isZero()) return null;
  const feeCurrency = mapping.fee.currencyColumn ? raw[mapping.fee.currencyColumn] : '';
  return {
    amount: value.replace('-', ''),
    currency: feeCurrency.trim() === '' ? currency : readCurrency(feeCurrency),
  };
}

function readRow(row: CsvRow, headers: string[], mapping: CsvMapping): ParsedTransaction[] {
  const extra = row.cells.slice(headers.length);
  if (row.cells.length < headers.length || extra.some((cell) => cell.trim() !== '')) {
    throw new RowError('wrong_cell_count');
  }
  const raw = Object.fromEntries(headers.map((header, index) => [header, row.cells[index]]));
  const optional = (column: string | null) => (column && raw[column].trim()) || null;

  const when = parseDate(raw[mapping.dateColumn], mapping.dateOrder);
  if (!when) throw new RowError('invalid_date');
  const { amount, direction } = readAmount(raw, mapping);
  const currency = 'fixed' in mapping.currency ? mapping.currency.fixed : readCurrency(raw[mapping.currency.column]);
  const fee = readFee(raw, mapping, currency);
  const description = normalize(raw[mapping.descriptionColumn]);

  const transaction: ParsedTransaction = {
    sourceRef: `line ${row.line}`,
    ...when,
    externalId: optional(mapping.idColumn),
    description,
    amount,
    currency,
    direction,
    suggestedNature: 'unidentified',
    suggestedDescription: description,
    counterAmount: null,
    counterCurrency: null,
    fee: fee && mapping.fee?.included ? fee.amount : null,
    feeCurrency: fee && mapping.fee?.included ? fee.currency : null,
    status: optional(mapping.statusColumn),
    raw,
  };
  if (!fee || !mapping.fee || mapping.fee.included) return [transaction];

  const feeDescription = [mapping.fee.column, description].filter(Boolean).join(' - ');
  return [transaction, {
    ...transaction,
    sourceRef: `line ${row.line}, fee`,
    description: feeDescription,
    amount: fee.amount,
    currency: fee.currency,
    direction: 'debit',
    suggestedNature: 'fee',
    suggestedDescription: feeDescription,
  }];
}

export function importMappedCsv(bytes: Uint8Array, mapping: CsvMapping): CsvImport {
  const table = readCsv(bytes, mapping.delimiter);
  if (headersChanged(mapping, table)) throw new CsvError('header_changed');
  if (table.rows.length === 0) throw new CsvError('no_transactions');

  const transactions: ParsedTransaction[] = [];
  const issues: RowIssue[] = [];
  for (const row of table.rows) {
    try {
      transactions.push(...readRow(row, table.headers, mapping));
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
      issues.push({ line: row.line, problem: error.problem, cells: row.cells });
    }
  }

  return {
    statement: {
      importerId: 'csv-mapped',
      importerVersion: 1,
      institution: null,
      accountNumber: null,
      periodStart: null,
      periodEnd: null,
      // Rows keep their own currency, so a file that mixes them is still caught by the conversion.
      currency: 'fixed' in mapping.currency ? mapping.currency.fixed : transactions[0]?.currency ?? '',
      openingBalance: null,
      closingBalance: null,
      transactions,
    },
    issues,
  };
}
