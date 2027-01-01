import type { ParsedTransaction, ReviewedTransaction } from './types';

// Synthetic data only: this repository is public.
export function parsedTx(overrides: Partial<ParsedTransaction> = {}): ParsedTransaction {
  return {
    sourceRef: 'line 1', date: '2026-06-03', time: null, externalId: null,
    description: 'Incoming', amount: '100.00', currency: 'USD', direction: 'credit',
    suggestedNature: 'unidentified', suggestedDescription: 'Incoming',
    counterAmount: null, counterCurrency: null, fee: null, feeCurrency: null, status: null, raw: {},
    ...overrides,
  };
}

export function reviewedTx(
  original: Partial<ParsedTransaction> = {},
  overrides: Partial<ReviewedTransaction> = {},
): ReviewedTransaction {
  const parsed = parsedTx(original);
  return {
    fitId: 'tx-1', original: parsed, direction: parsed.direction, nature: 'unidentified',
    description: parsed.description, included: true, exclusionReason: '',
    ...overrides,
  };
}
