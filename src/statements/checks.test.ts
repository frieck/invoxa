import { expect, it } from 'vitest';
import { outsideMonth, withoutStatus } from './checks';

it('finds the rows with no status only when the others have one', () => {
  const rows = (...statuses: (string | null)[]) => statuses.map((status) => ({ status }));
  expect(withoutStatus(rows('Confirmed', null, 'Confirmed'))).toEqual([{ status: null }]);
  expect(withoutStatus(rows(null, null))).toEqual([]);
});

it('finds the rows outside the month of the statement', () => {
  const rows = (...dates: string[]) => dates.map((date) => ({ date }));
  expect(outsideMonth(rows('2026-02-28', '2026-03-02', '2026-03-09'))).toEqual([{ date: '2026-02-28' }]);
  expect(outsideMonth(rows('2026-03-02', '2026-03-09'))).toEqual([]);
  expect(outsideMonth(rows('2026-01-02', '2026-02-02', '2026-03-02'))).toEqual([]);
  expect(outsideMonth([])).toEqual([]);
});
