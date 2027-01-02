import type { ConvertedEntry } from '../convert';
import type { DecimalString, IsoDate, RatePolicy } from '../types';

export interface ExportInput {
  account: { bankId: string; accountId: string };
  periodStart: IsoDate;
  periodEnd: IsoDate;
  currency: string;
  // Only when it is known in the output currency. Never assume zero.
  closingBalance: { amount: DecimalString; date: IsoDate } | null;
  entries: ConvertedEntry[];
  generatedAt: Date;
}

export interface ExportProfile {
  id: string;
  version: number;
  name: string;
  suggestedPolicy: RatePolicy;
  generate: (input: ExportInput) => Uint8Array;
}
