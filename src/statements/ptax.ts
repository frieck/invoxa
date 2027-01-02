import dayjs from 'dayjs';
import { decimal } from './money';
import type { AppliedRate, DecimalString, IsoDate, RatePolicy } from './types';

const BASE_URL = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata';

export const PTAX_CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'DKK', 'NOK', 'SEK'];

// Long enough to cross any run of Brazilian holidays and weekends.
const LOOKBACK_DAYS = 10;

export interface PtaxRate {
  date: IsoDate;
  buy: DecimalString;
  sell: DecimalString;
}

// Every closing between `from` and `to`. A day inside the range with no rate is a holiday or a
// weekend; a day outside it is unknown, and no rate may be picked for it.
export interface PtaxTable {
  currency: string;
  from: IsoDate;
  to: IsoDate;
  rates: PtaxRate[];
}

interface PtaxBulletin {
  cotacaoCompra: number;
  cotacaoVenda: number;
  dataHoraCotacao: string;
  tipoBoletim: string;
}

function addDays(date: IsoDate, days: number): IsoDate {
  return dayjs(date).add(days, 'day').format('YYYY-MM-DD');
}

export function todayInBrazil(now = new Date()): IsoDate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function ptaxUrl(currency: string, from: IsoDate, to: IsoDate): string {
  const day = (d: IsoDate) => dayjs(d).format('MM-DD-YYYY');
  return `${BASE_URL}/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)`
    + `?@moeda='${currency}'&@dataInicial='${day(from)}'&@dataFinalCotacao='${day(to)}'`
    + `&$filter=tipoBoletim%20eq%20'Fechamento'&$format=json`;
}

export function parsePtax(body: { value: PtaxBulletin[] }): PtaxRate[] {
  return body.value
    .filter((b) => b.tipoBoletim === 'Fechamento')
    .map((b) => ({
      date: b.dataHoraCotacao.slice(0, 10),
      buy: String(b.cotacaoCompra),
      sell: String(b.cotacaoVenda),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// Loads what is needed to convert transactions dated from `first` to `last`. Today's closing may
// not be out yet, so the table never claims to know it.
export async function fetchPtax(
  currency: string,
  first: IsoDate,
  last: IsoDate,
  { fetchFn = fetch, today = todayInBrazil() }: { fetchFn?: typeof fetch; today?: IsoDate } = {},
): Promise<PtaxTable> {
  const yesterday = addDays(today, -1);
  const to = last < yesterday ? last : yesterday;
  const from = addDays(first < to ? first : to, -LOOKBACK_DAYS);
  const response = await fetchFn(ptaxUrl(currency, from, to));
  if (!response.ok) throw new Error(`PTAX: HTTP ${response.status}`);
  return { currency, from, to, rates: parsePtax(await response.json()) };
}

export function selectRate(table: PtaxTable, date: IsoDate, policy: RatePolicy): AppliedRate | null {
  const limit = policy.day === 'previous' ? addDays(date, -1) : date;
  if (limit < table.from || limit > table.to) return null;
  const rate = table.rates.filter((r) => r.date <= limit).pop();
  if (!rate) return null;
  return { source: 'ptax', currency: table.currency, date: rate.date, value: formatRate(rate[policy.quote]) };
}

// PTAX has at least four decimal places; JSON drops the trailing zeros (5.67 -> 5.6700).
export function formatRate(value: DecimalString): DecimalString {
  const rate = decimal(value);
  return rate.toFixed(Math.max(4, rate.decimalPlaces()));
}
