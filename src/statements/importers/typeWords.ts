import type { Direction } from '../types';

const CREDIT = new Set([
  'deposit', 'deposits', 'received', 'incoming', 'credit', 'deposito', 'depositos', 'recebimento', 'recebimentos',
  'recebido', 'recebida', 'recebidos', 'recebidas', 'credito', 'entrada', 'rendimento', 'rendimentos',
]);
const DEBIT = new Set([
  'withdrawal', 'withdrawals', 'withdraw', 'sent', 'outgoing', 'debit', 'fee', 'fees', 'saque', 'saques', 'retirada',
  'retiradas', 'envio', 'envios', 'enviado', 'enviada', 'enviados', 'enviadas', 'debito', 'saida', 'tarifa', 'tarifas',
  'taxa', 'taxas',
]);
// "Fee refund" and "credit card" mean the opposite of the word that stands out.
const UNCLEAR = new Set([
  'refund', 'refunded', 'reversal', 'returned', 'cancelled', 'canceled', 'card', 'estorno', 'reembolso', 'devolucao',
  'devolvido', 'devolvida', 'cancelado', 'cancelada', 'cartao',
]);

// Only when the text leaves no doubt. "Transfer" or "Payment" can go either way.
export function directionFromText(text: string): Direction | null {
  const words = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/);
  const has = (list: Set<string>) => words.some((word) => list.has(word));
  if (has(UNCLEAR) || has(CREDIT) === has(DEBIT)) return null;
  return has(CREDIT) ? 'credit' : 'debit';
}
