import { block, encodeWindows1252, ofxDate, ofxDocument, tag } from './ofx';
import type { ExportProfile } from './types';

const truncate = (text: string, max: number) => Array.from(text).slice(0, max).join('');

export const standardOfx: ExportProfile = {
  id: 'ofx-standard',
  version: 1,
  name: 'OFX 1.02',
  suggestedPolicy: { quote: 'buy', day: 'previous' },
  generate: ({ account, periodStart, periodEnd, currency, closingBalance, entries, generatedAt }) => {
    // A statement can list rows from outside its period, and the range has to contain them.
    const dates = [periodStart, periodEnd, ...entries.map((e) => e.date)].sort();
    const statement = [
      tag('CURDEF', currency),
      block('BANKACCTFROM', [
        tag('BANKID', account.bankId),
        tag('ACCTID', account.accountId),
        tag('ACCTTYPE', 'CHECKING'),
      ]),
      block('BANKTRANLIST', [
        tag('DTSTART', ofxDate(dates[0])),
        tag('DTEND', ofxDate(dates[dates.length - 1])),
        ...entries.map((e) => block('STMTTRN', [
          tag('TRNTYPE', e.amount.startsWith('-') ? 'DEBIT' : 'CREDIT'),
          tag('DTPOSTED', ofxDate(e.date)),
          tag('TRNAMT', e.amount),
          tag('FITID', e.fitId),
          tag('NAME', truncate(e.description, 32)),
          tag('MEMO', truncate(e.description, 255)),
        ])),
      ]),
    ];
    // The OFX DTD requires LEDGERBAL, but an invented balance would be worse than a missing one.
    if (closingBalance) {
      statement.push(block('LEDGERBAL', [
        tag('BALAMT', closingBalance.amount),
        tag('DTASOF', ofxDate(closingBalance.date)),
      ]));
    }
    return encodeWindows1252(ofxDocument({
      encoding: 'USASCII', charset: '1252', trnUid: '0', generatedAt, statement,
    }));
  },
};
