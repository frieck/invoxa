import type { AppliedRate } from '../types';
import { block, ofxDate, ofxDocument, tag } from './ofx';
import type { ExportProfile } from './types';

function memo(description: string, rate: AppliedRate | null): string {
  if (!rate) return description;
  const label = rate.source === 'ptax' ? 'PTAX UTILIZADA' : 'COTACAO UTILIZADA';
  return `${description} - ${label}: ${rate.value}`;
}

// Mirrors the files Contabilizei itself produced: placeholder bank ids, and no FITID, NAME,
// date range or balance.
export const contabilizeiOfx: ExportProfile = {
  id: 'contabilizei',
  version: 1,
  name: 'Contabilizei',
  suggestedPolicy: { quote: 'buy', day: 'previous' },
  generate: ({ currency, entries, generatedAt }) => {
    if (currency !== 'BRL') throw new Error('The Contabilizei profile only exports BRL');
    return new TextEncoder().encode(ofxDocument({
      encoding: 'UTF-8', charset: 'UTF-8', trnUid: '0', generatedAt,
      statement: [
        tag('CURDEF', 'BRL'),
        block('BANKACCTFROM', [tag('BANKID', '000'), tag('ACCTID', '00000'), tag('ACCTTYPE', 'CHECKING')]),
        block('BANKTRANLIST', entries.map((e) => block('STMTTRN', [
          tag('TRNTYPE', e.amount.startsWith('-') ? 'DEBIT' : 'CREDIT'),
          tag('DTPOSTED', ofxDate(e.date)),
          tag('TRNAMT', e.amount),
          tag('MEMO', memo(e.description, e.rate)),
        ]))),
      ],
    }));
  },
};
