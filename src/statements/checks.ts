import type { ParsedTransaction } from './types';

// A bank that says what happened to each transaction and says nothing about one may have refused it.
export function withoutStatus<T extends Pick<ParsedTransaction, 'status'>>(transactions: T[]): T[] {
  return transactions.some((t) => t.status) ? transactions.filter((t) => !t.status) : [];
}

// Strays in a statement of a single month, which the statement of their own month may have too.
export function outsideMonth<T extends Pick<ParsedTransaction, 'date'>>(transactions: T[]): T[] {
  const month = (t: T) => t.date.slice(0, 7);
  const main = transactions.find((t) => transactions.filter((other) => month(other) === month(t)).length * 2 > transactions.length);
  return main ? transactions.filter((t) => month(t) !== month(main)) : [];
}
