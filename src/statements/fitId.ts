import type { ParsedTransaction } from './types';

// Built only from what the document says, so reviewing a transaction or exporting it again keeps
// its id. The direction stays out because the user can teach it. Identical rows are told apart by their order in the document.
export async function buildFitIds(accountKey: string, transactions: ParsedTransaction[]): Promise<string[]> {
  const seen = new Map<string, number>();
  const keys = transactions.map((t) => {
    const key = JSON.stringify([
      accountKey, t.externalId, t.date, t.time, t.description, t.amount, t.currency,
    ]);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return `${key}#${occurrence}`;
  });
  return Promise.all(keys.map(async (key) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  }));
}
