// Decimal values travel as strings ("1234.5"), never as JS numbers.
export type DecimalString = string;
export type IsoDate = string;

export type Direction = 'credit' | 'debit';

export type Nature =
  | 'client_receipt'
  | 'own_transfer'
  | 'owner_transfer'
  | 'profit_distribution'
  | 'owner_salary'
  | 'yield'
  | 'fee'
  | 'refund'
  | 'adjustment'
  | 'expense'
  | 'unidentified';

export interface ParsedTransaction {
  sourceRef: string;
  date: IsoDate;
  time: string | null;
  externalId: string | null;
  description: string;
  // Total effect on the account balance, unsigned. A fee already inside it goes in `fee`;
  // a fee charged on top of it must be its own transaction.
  amount: DecimalString;
  currency: string;
  // null when the document does not say: the user decides.
  direction: Direction | null;
  suggestedNature: Nature;
  suggestedDescription: string;
  counterAmount: DecimalString | null;
  counterCurrency: string | null;
  fee: DecimalString | null;
  feeCurrency: string | null;
  // As the document words it ("Completed", "Refused"). The importer never drops a row because of it.
  status: string | null;
  // Columns exactly as the document shows them.
  raw: Record<string, string>;
}

export interface ParsedStatement {
  importerId: string;
  importerVersion: number;
  institution: string | null;
  accountNumber: string | null;
  periodStart: IsoDate | null;
  periodEnd: IsoDate | null;
  currency: string;
  openingBalance: DecimalString | null;
  closingBalance: DecimalString | null;
  transactions: ParsedTransaction[];
}

export interface ReviewedTransaction {
  fitId: string;
  original: ParsedTransaction;
  direction: Direction | null;
  nature: Nature;
  description: string;
  included: boolean;
  exclusionReason: string;
}

export interface RatePolicy {
  quote: 'buy' | 'sell';
  // 'previous': last closing strictly before the transaction. 'same': closing of the day itself,
  // or the last one before it when the day has none.
  day: 'previous' | 'same';
}

export interface ConversionPolicy extends RatePolicy {
  output: 'BRL' | 'original';
  // Currencies the user accepted to treat 1:1 as another, e.g. { USDC: 'USD' }.
  parity: Record<string, string>;
}

export interface AppliedRate {
  source: 'ptax' | 'manual';
  currency: string;
  date: IsoDate;
  value: DecimalString;
}
