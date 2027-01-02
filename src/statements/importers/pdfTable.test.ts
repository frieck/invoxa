import { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import { importTable } from './mapping';
import { readPdf } from './pdfTable';
import { isComplete, matchTemplate, pdfLayouts } from './templates';

// Synthetic data only: this repository is public. The PDFs are drawn here, never stored.
type Text = [left: number, y: number, text: string];

function pdf(pages: Text[][], password?: string): Uint8Array {
  const doc = new jsPDF({
    unit: 'pt', format: 'a4', orientation: 'landscape',
    ...(password && { encryption: { userPassword: password, ownerPassword: password } }),
  });
  doc.setFontSize(9);
  pages.forEach((texts, index) => {
    if (index > 0) doc.addPage();
    texts.forEach(([left, y, text]) => doc.text(text, left, y));
  });
  return new Uint8Array(doc.output('arraybuffer'));
}

const row = (lefts: number[], y: number, cells: string[]): Text[] =>
  cells.flatMap((text, i): Text[] => (text ? [[lefts[i], y, text]] : []));

const higlobe = [40, 163, 261, 408, 482];
const higlobeHeader = row(higlobe, 200, ['Date', 'Type', 'Description', 'Amount', 'Currency']);
const higlobeTop: Text[] = [[500, 40, 'higlobe.com'], [40, 90, 'Monthly Statement'], [335, 90, 'Acct: 000'], ...higlobeHeader];
const ruvo = [65, 188, 288, 388, 488, 587, 687];
const ruvoTop: Text[] = [
  [683, 60, 'ruvo.com'], [60, 150, 'Nome:'], [86, 150, 'Pessoa Fictícia'],
  ...row(ruvo, 250, [
    'Data da transação', 'Tipo de transação', 'Método', 'Valor enviado', 'Valor convertido', 'Taxa de câmbio', 'Tarifas',
  ]),
];

async function read(...pages: Text[][]) {
  const table = await readPdf(pdf(pages), pdfLayouts);
  const match = matchTemplate(table)!;
  if (!isComplete(match.mapping)) throw new Error('incomplete');
  return { name: match.name, ...importTable(table, match.mapping) };
}

describe('readPdf', () => {
  it('reads a Higlobe statement', async () => {
    const { name, statement, issues } = await read([
      ...higlobeTop,
      ...row(higlobe, 230, ['20/03/2026 - 22:30', 'Confirmed', '', '$ 0.10', 'usd']),
      ...row(higlobe, 260, ['10/03/2026 - 10:00', 'Confirmed', 'Withdrawals', '$ 1,000.00', 'usd']),
      ...row(higlobe, 290, ['09/03/2026 - 09:00', 'Confirmed', 'Fee Payment', '$ 5.00', 'usd']),
      ...row(higlobe, 320, ['08/03/2026 - 08:00', '', 'Incoming Funds', '$ 2,000.00', 'usd']),
    ]);
    expect(name).toBe('Higlobe');
    expect(issues).toEqual([]);
    expect(statement.transactions).toMatchObject([
      { date: '2026-03-20', time: '22:30:00', description: '', suggestedDescription: 'Rendimento/ajuste', amount: '0.10', currency: 'USD', direction: null, status: 'Confirmed' },
      { description: 'Withdrawals', suggestedDescription: 'Withdrawals', amount: '1000.00', direction: 'debit' },
      { description: 'Fee Payment', amount: '5.00', direction: 'debit' },
      { description: 'Incoming Funds', amount: '2000.00', direction: 'credit', status: null },
    ]);
  });

  it('reads a Ruvo statement', async () => {
    const { name, statement, issues } = await read([
      ...ruvoTop,
      ...row(ruvo, 272, ['05/03/2026 10:00 BRT', 'Crédito', 'ACH', '1.100,50 USD', '1.100,50 USDC', '1 USD = 1 USDC', '—']),
      ...row(ruvo, 294, ['06/03/2026 11:00 BRT', 'Débito', 'Cripto', '30,00 USDC', '30,00 USDC', '—', '—']),
      ...row(ruvo, 316, ['06/03/2026 12:00 BRT', 'Débito', 'Pix (Transferência)', '60,50 USDC', '300,00 BRL', '1 USDC = 5,00 BRL', '1,25 USDC']),
      [60, 535, 'Documento gerado em 07/03/2026'], [771, 556, '1/1'],
    ]);
    expect(name).toBe('Ruvo');
    expect(issues).toEqual([]);
    expect(statement.transactions).toMatchObject([
      { date: '2026-03-05', time: '10:00:00', description: 'ACH', amount: '1100.50', currency: 'USDC', direction: 'credit', fee: null },
      { description: 'Cripto', amount: '30.00', currency: 'USDC', direction: 'debit', fee: null },
      { description: 'Pix (Transferência)', amount: '60.50', currency: 'USDC', direction: 'debit', fee: '1.25', feeCurrency: 'USDC' },
    ]);
  });

  const line = (y: number, day: string) => row(higlobe, y, [`${day}/03/2026 - 10:00`, 'Confirmed', 'Withdrawals', '$ 1.00', 'usd']);

  it('goes on to the next pages, with or without the header', async () => {
    const { statement, issues } = await read(
      [...higlobeTop, ...line(230, '05')],
      [...higlobeHeader, ...line(230, '04')],
      [[500, 40, 'higlobe.com'], ...line(70, '03'), ...line(100, '02')],
    );
    expect(issues).toEqual([]);
    expect(statement.transactions.map((t) => t.date.slice(8))).toEqual(['05', '04', '03', '02']);
  });

  it('joins a description that takes two lines', async () => {
    const { statement } = await read([...higlobeTop, ...line(230, '05'), [261, 241, 'to savings'], ...line(270, '04')]);
    expect(statement.transactions.map((t) => t.description)).toEqual(['Withdrawals to savings', 'Withdrawals']);
  });

  it('reports what it does not understand in the table instead of dropping it', async () => {
    const { statement, issues } = await read([
      ...higlobeTop, ...line(230, '05'), [300, 260, 'Something else'],
      ...row(higlobe, 290, ['soon', 'Pending', 'Withdrawals', '$ 9.00', 'usd']), ...line(320, '04'),
    ]);
    expect(statement.transactions).toHaveLength(2);
    expect(issues.map((i) => [i.line, i.problem])).toEqual([[2, 'invalid_date'], [3, 'invalid_date']]);
    expect(issues[0].cells.join('')).toBe('Something else');
  });

  it.each([
    ['unknown_pdf', pdf([[[40, 40, 'Another bank'], ...higlobeHeader]])],
    ['unknown_pdf', pdf([[[40, 40, 'higlobe.com'], [40, 90, 'Receipt']]])],
    ['pdf_no_text', pdf([[]])],
    ['pdf_password', pdf([higlobeTop], 'secret')],
    ['pdf_unreadable', new TextEncoder().encode('%PDF-1.7 broken')],
  ])('explains a file it cannot use: %s', async (problem, bytes) => {
    await expect(readPdf(bytes, pdfLayouts)).rejects.toMatchObject({ problem });
  });
});
