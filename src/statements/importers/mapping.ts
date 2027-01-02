import { decimal } from '../money';
import type { Direction, ParsedStatement, ParsedTransaction } from '../types';
import { FileError } from './table';
import type { StatementTable, TableRow } from './table';
import { directionFromText } from './typeWords';
import { parseAmount, parseDate } from './values';
import type { DateOrder, DecimalSeparator } from './values';

export type AmountMapping =
  // The sign gives the direction.
  | { kind: 'signed'; column: string }
  | { kind: 'split'; creditColumn: string; debitColumn: string }
  // Another column says the direction. Words the user did not sort into the lists are read only
  // when their meaning is clear.
  | {
    kind: 'typed';
    column: string;
    typeColumn: string;
    creditValues: string[];
    debitValues: string[];
    received?: ReceivedSide;
  };

// For a file with both sides of each transfer, the one sent and the one received. The side in the
// account's currency is the account's own, which tells money in from money out.
export interface ReceivedSide {
  column: string;
  currencyColumn: string;
  accountCurrency: string;
}

// Plain JSON, so it can be saved and applied to next month's file.
export interface ColumnMapping {
  delimiter: StatementTable['delimiter'];
  // Every header of the file the mapping was made for.
  headers: string[];
  dateColumn: string;
  dateOrder: DateOrder;
  descriptionColumn: string;
  // For the OFX, when the document leaves the description empty.
  emptyDescription?: string;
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

export interface TableImport {
  statement: ParsedStatement;
  // Rows left out of the statement because they could not be read. The user has to see them.
  issues: RowIssue[];
}

class RowError extends Error {
  constructor(readonly problem: RowProblem) {
    super(problem);
  }
}

export function headersChanged(mapping: ColumnMapping, table: StatementTable): boolean {
  return JSON.stringify(mapping.headers) !== JSON.stringify(table.headers);
}

const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
const sameWord = (a: string, b: string) => normalize(a).toLowerCase() === normalize(b).toLowerCase();

function readCurrency(text: string): string {
  const currency = text.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{2,9}$/.test(currency)) throw new RowError('invalid_currency');
  return currency;
}

type TypedAmount = Extract<AmountMapping, { kind: 'typed' }>;

function directionFromType(type: string, amount: TypedAmount): Direction | null {
  const listed = (words: string[]) => words.some((word) => sameWord(word, type));
  if (listed(amount.creditValues)) return 'credit';
  return listed(amount.debitValues) ? 'debit' : directionFromText(type);
}

function directionFromSides(sent: string, received: string, accountCurrency: string): Direction | null {
  if (!sent || !received || (sent === accountCurrency) === (received === accountCurrency)) return null;
  return received === accountCurrency ? 'credit' : 'debit';
}

function readAmount(
  raw: Record<string, string>,
  mapping: ColumnMapping,
): { amount: string; currency: string; direction: Direction | null } {
  const { amount } = mapping;
  const currencyText = 'fixed' in mapping.currency ? mapping.currency.fixed : raw[mapping.currency.column];
  const read = (column: string) => {
    if (raw[column].trim() === '') return null;
    const value = parseAmount(raw[column], mapping.decimalSeparator);
    if (value === null) throw new RowError('invalid_amount');
    return value;
  };
  const required = (column: string) => {
    const value = read(column);
    if (value === null) throw new RowError('missing_amount');
    return value;
  };
  // A negative credit may be a reversal or just how the bank writes it: the user decides.
  const unsigned = (value: string, direction: Direction | null, currency = currencyText) => ({
    amount: value.replace('-', ''),
    currency: readCurrency(currency),
    direction: direction === 'credit' && value.startsWith('-') ? null : direction,
  });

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
    return unsigned(zero, null);
  }

  if (amount.kind === 'typed') {
    const byType = directionFromType(raw[amount.typeColumn], amount);
    if (!amount.received) return unsigned(required(amount.column), byType);
    const { column, currencyColumn, accountCurrency } = amount.received;
    const code = (text: string) => text.trim().toUpperCase();
    const bySides = directionFromSides(code(currencyText), code(raw[currencyColumn]), accountCurrency);
    const direction = byType && bySides && byType !== bySides ? null : bySides ?? byType;
    return direction === 'credit' && code(raw[currencyColumn]) === accountCurrency
      ? unsigned(required(column), direction, raw[currencyColumn])
      : unsigned(required(amount.column), direction);
  }

  const value = required(amount.column);
  if (decimal(value).isZero()) return unsigned(value, null);
  return unsigned(value.replace('-', ''), value.startsWith('-') ? 'debit' : 'credit');
}

function readFee(raw: Record<string, string>, mapping: ColumnMapping, currency: string) {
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

function readRow(row: TableRow, headers: string[], mapping: ColumnMapping): ParsedTransaction[] {
  const extra = row.cells.slice(headers.length);
  if (row.cells.length < headers.length || extra.some((cell) => cell.trim() !== '')) {
    throw new RowError('wrong_cell_count');
  }
  const raw = Object.fromEntries(headers.map((header, index) => [header, row.cells[index]]));
  const optional = (column: string | null) => (column && raw[column].trim()) || null;

  const when = parseDate(raw[mapping.dateColumn], mapping.dateOrder);
  if (!when) throw new RowError('invalid_date');
  const { amount, currency, direction } = readAmount(raw, mapping);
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
    suggestedDescription: description || (mapping.emptyDescription ?? ''),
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

export function importTable(table: StatementTable, mapping: ColumnMapping): TableImport {
  if (headersChanged(mapping, table)) throw new FileError('header_changed');
  if (table.rows.length === 0) throw new FileError('no_transactions');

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
      importerId: 'column-mapping',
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
