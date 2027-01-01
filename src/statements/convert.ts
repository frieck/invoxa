import { decimal, roundMoney } from './money';
import { selectRate } from './ptax';
import type { PtaxTable } from './ptax';
import type {
  AppliedRate, ConversionPolicy, DecimalString, IsoDate, ReviewedTransaction,
} from './types';

export interface ConvertedEntry {
  fitId: string;
  date: IsoDate;
  time: string | null;
  description: string;
  // Signed, in the output currency, with two decimal places.
  amount: DecimalString;
  exactAmount: DecimalString;
  rate: AppliedRate | null;
}

export type ConversionProblem =
  | 'missing_direction'
  | 'parity_not_accepted'
  | 'missing_rate'
  | 'invalid_manual_rate'
  | 'mixed_currencies';

export interface ConversionIssue {
  fitId: string;
  problem: ConversionProblem;
}

export interface ConversionResult {
  currency: string;
  entries: ConvertedEntry[];
  // Anything here blocks the export.
  issues: ConversionIssue[];
}

const isFiatCode = (currency: string) => /^[A-Z]{3}$/.test(currency);

export function convertTransactions(
  transactions: ReviewedTransaction[],
  statementCurrency: string,
  policy: ConversionPolicy,
  tables: PtaxTable[],
  manualRates: Record<string, AppliedRate> = {},
): ConversionResult {
  const resolve = (currency: string) => policy.parity[currency] ?? currency;
  const output = policy.output === 'BRL' ? 'BRL' : resolve(statementCurrency);
  const entries: ConvertedEntry[] = [];
  const issues: ConversionIssue[] = [];

  for (const tx of transactions) {
    if (!tx.included) continue;
    const { fitId, original } = tx;
    const fail = (problem: ConversionProblem) => issues.push({ fitId, problem });

    if (!tx.direction) {
      fail('missing_direction');
      continue;
    }

    const currency = resolve(original.currency);
    const manual = manualRates[fitId];
    let rate: AppliedRate | null = null;

    if (currency !== output) {
      if (policy.output === 'original') {
        fail('mixed_currencies');
        continue;
      }
      if (manual) {
        if (manual.date > original.date || !decimal(manual.value).isPositive() || decimal(manual.value).isZero()) {
          fail('invalid_manual_rate');
          continue;
        }
        rate = manual;
      } else if (!isFiatCode(currency)) {
        fail('parity_not_accepted');
        continue;
      } else {
        const table = tables.find((t) => t.currency === currency);
        rate = table ? selectRate(table, original.date, policy) : null;
        if (!rate) {
          fail('missing_rate');
          continue;
        }
      }
    } else if (!isFiatCode(output)) {
      fail('parity_not_accepted');
      continue;
    }

    const unsigned = decimal(original.amount).abs().times(rate ? rate.value : 1);
    const exact = tx.direction === 'debit' ? unsigned.negated() : unsigned;
    entries.push({
      fitId,
      date: original.date,
      time: original.time,
      description: tx.description,
      amount: roundMoney(exact),
      exactAmount: exact.toFixed(),
      rate,
    });
  }

  return { currency: output, entries, issues };
}
