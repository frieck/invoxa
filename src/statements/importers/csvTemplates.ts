import type { CsvTable } from './csvTable';
import type { CsvMapping } from './mappedCsv';
import { possibleDateOrders, possibleDecimalSeparators } from './values';
import type { DateOrder } from './values';

// A ready-made mapping for the CSV of one institution, recognized by its exact headers.
// To support another one, add it to `csvTemplates` with a test that uses made-up rows.
export interface CsvTemplate {
  name: string;
  headers: string[];
  // The orders the institution may use. The file decides between them.
  dateOrders: DateOrder[];
  mapping: Omit<CsvMapping, 'delimiter' | 'headers' | 'dateOrder' | 'decimalSeparator'>;
}

const ruvo: CsvTemplate = {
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

export const csvTemplates: CsvTemplate[] = [ruvo];

export interface TemplateMatch {
  name: string;
  // Without the formats that the file leaves open, which the user then has to choose.
  mapping: Omit<CsvMapping, 'dateOrder' | 'decimalSeparator'> & Partial<CsvMapping>;
}

export function matchTemplate(table: CsvTable, templates = csvTemplates): TemplateMatch | null {
  const template = templates.find((t) => JSON.stringify(t.headers) === JSON.stringify(table.headers));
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

export function isComplete(mapping: TemplateMatch['mapping']): mapping is CsvMapping {
  return mapping.dateOrder !== undefined && mapping.decimalSeparator !== undefined;
}
