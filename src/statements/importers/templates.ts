import type { ColumnMapping } from './mapping';
import { pdfHeaders } from './pdfTable';
import type { PdfLayout } from './pdfTable';
import type { StatementTable } from './table';
import { possibleDateOrders, possibleDecimalSeparators } from './values';
import type { DateOrder } from './values';

// A ready-made mapping for the file of one institution, recognized by its exact headers.
// To support another one, add it to `templates` with a test that uses made-up rows.
export interface StatementTemplate {
  name: string;
  headers: string[];
  // Only for a PDF: how to find the table in it.
  pdf?: PdfLayout;
  // The orders the institution may use. The file decides between them.
  dateOrders: DateOrder[];
  mapping: Omit<ColumnMapping, 'delimiter' | 'headers' | 'dateOrder' | 'decimalSeparator'>;
}

const ruvoCsv: StatementTemplate = {
  name: 'Ruvo',
  headers: [
    'Data da transação', 'Tipo de transação', 'Método', 'Valor enviado', 'Valor enviado - Moeda',
    'Valor convertido', 'Valor convertido - Moeda', 'Taxa de câmbio', 'Moeda base', 'Moeda de cotação',
    'Tarifas', 'Tarifas - Moeda', 'Status',
  ],
  dateOrders: ['DMY', 'YMD'],
  mapping: {
    dateColumn: 'Data da transação',
    descriptionColumn: 'Método',
    // The account holds USDC: a deposit goes from USD to USDC, and a PIX from USDC to BRL. That
    // confirms the type, and stands in for it if it ever says something else.
    amount: {
      kind: 'typed', column: 'Valor enviado', typeColumn: 'Tipo de transação',
      creditValues: ['Crédito'], debitValues: ['Débito'],
      received: { column: 'Valor convertido', currencyColumn: 'Valor convertido - Moeda', accountCurrency: 'USDC' },
    },
    currency: { column: 'Valor enviado - Moeda' },
    fee: { column: 'Tarifas', currencyColumn: 'Tarifas - Moeda', included: true },
    statusColumn: 'Status',
    idColumn: null,
  },
};

const ruvoPdfLayout: PdfLayout = {
  marker: 'ruvo.com',
  columns: [
    { title: 'Data da transação' }, { title: 'Tipo de transação' }, { title: 'Método' },
    { title: 'Valor enviado', currency: 'Valor enviado - Moeda' },
    { title: 'Valor convertido', currency: 'Valor convertido - Moeda' },
    { title: 'Taxa de câmbio' },
    { title: 'Tarifas', currency: 'Tarifas - Moeda' },
  ],
};

const ruvoPdf: StatementTemplate = {
  name: 'Ruvo',
  headers: pdfHeaders(ruvoPdfLayout),
  pdf: ruvoPdfLayout,
  dateOrders: ['DMY'],
  mapping: { ...ruvoCsv.mapping, statusColumn: null },
};

const higlobePdfLayout: PdfLayout = {
  marker: 'higlobe.com',
  columns: ['Date', 'Type', 'Description', 'Amount', 'Currency'].map((title) => ({ title })),
};

const higlobePdf: StatementTemplate = {
  name: 'Higlobe',
  headers: pdfHeaders(higlobePdfLayout),
  pdf: higlobePdfLayout,
  dateOrders: ['DMY'],
  mapping: {
    dateColumn: 'Date',
    descriptionColumn: 'Description',
    emptyDescription: 'Rendimento/ajuste',
    amount: {
      kind: 'typed', column: 'Amount', typeColumn: 'Description',
      creditValues: ['Incoming Funds'], debitValues: ['Withdrawals', 'Fee Payment'],
    },
    currency: { column: 'Currency' },
    fee: null,
    // Says "Confirmed", and nothing for a transfer that was refused.
    statusColumn: 'Type',
    idColumn: null,
  },
};

export const templates: StatementTemplate[] = [higlobePdf, ruvoCsv, ruvoPdf];

export const pdfLayouts = templates.flatMap(({ pdf }) => pdf ?? []);

export interface TemplateMatch {
  name: string;
  // Without the formats that the file leaves open, which the user then has to choose.
  mapping: Omit<ColumnMapping, 'dateOrder' | 'decimalSeparator'> & Partial<ColumnMapping>;
}

export function matchTemplate(table: StatementTable): TemplateMatch | null {
  const template = templates.find((t) =>
    Boolean(t.pdf) === (table.delimiter === null) && JSON.stringify(t.headers) === JSON.stringify(table.headers));
  if (!template) return null;

  const values = (column: string) => table.rows.map((row) => row.cells[table.headers.indexOf(column)] ?? '');
  const { amount, dateColumn } = template.mapping;
  const amountColumns = amount.kind === 'split' ? [amount.creditColumn, amount.debitColumn] : [amount.column];
  const only = <T,>(options: T[]) => (options.length === 1 ? options[0] : undefined);
  return {
    name: template.name,
    mapping: {
      ...template.mapping,
      delimiter: table.delimiter,
      headers: table.headers,
      dateOrder: only(possibleDateOrders(values(dateColumn)).filter((order) => template.dateOrders.includes(order))),
      decimalSeparator: only(possibleDecimalSeparators(amountColumns.flatMap(values))),
    },
  };
}

export function isComplete(mapping: TemplateMatch['mapping']): mapping is ColumnMapping {
  return mapping.dateOrder !== undefined && mapping.decimalSeparator !== undefined;
}
