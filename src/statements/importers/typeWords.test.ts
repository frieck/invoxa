import { expect, it } from 'vitest';
import { directionFromText } from './typeWords';

it.each([
  ['Deposit', 'credit'], ['Incoming Funds', 'credit'], ['Recebimento', 'credit'], ['PIX recebido', 'credit'],
  ['DEPÓSITO ACH', 'credit'], ['Withdrawals', 'debit'], ['Saque', 'debit'], ['Transferência enviada', 'debit'],
  ['Fee Payment', 'debit'], ['Saída', 'debit'],
])('reads "%s" as %s', (text, direction) => {
  expect(directionFromText(text)).toBe(direction);
});

it.each([
  'Transfer', 'Transferência', 'Payment', 'Pagamento', 'Conversão', 'Fee refund', 'Estorno de tarifa', 'Credit card',
  'Deposit fee', 'Returned deposit', 'Presented', '',
])('leaves "%s" to the user', (text) => {
  expect(directionFromText(text)).toBeNull();
});
