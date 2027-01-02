import { expect, it } from 'vitest';
import { buildFitIds } from './fitId';
import { parsedTx } from './testing';

it('gives the same id to the same row, and different ids to identical rows', async () => {
  const rows = [parsedTx(), parsedTx(), parsedTx({ amount: '1.00' })];
  const ids = await buildFitIds('account', rows);
  expect(new Set(ids).size).toBe(3);
  expect(await buildFitIds('account', rows)).toEqual(ids);
  expect((await buildFitIds('other', rows))[0]).not.toBe(ids[0]);
  expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
});

it('does not depend on suggestions or on where the row is in the file', async () => {
  const [a] = await buildFitIds('account', [parsedTx()]);
  const [b] = await buildFitIds('account', [parsedTx({ suggestedNature: 'fee', sourceRef: 'line 9' })]);
  expect(a).toBe(b);
});
