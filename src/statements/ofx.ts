import type { ConvertedEntry } from './convert';
import type { AppliedRate, IsoDate } from './types';

// Letters lose their accents, so the bytes read the same whatever charset a program assumes.
function toAscii(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\u0000-\u007f]/gu, '?');
}

function tag(name: string, value: string): string {
  const escaped = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<${name}>${escaped}</${name}>`;
}

function block(name: string, children: string[]): string {
  return [`<${name}>`, ...children, `</${name}>`].join('\r\n');
}

const ofxDate = (date: IsoDate) => date.replace(/-/g, '');

// OFX reads a date-time without an offset as UTC.
const ofxDateTime = (date: Date) => date.toISOString().slice(0, 19).replace(/[-:T]/g, '');

const MEMO_LIMIT = 255;

// The rate goes with the description, so whoever does the books can check the amount.
function memo(description: string, rate: AppliedRate | null): string {
  const label = rate?.source === 'ptax' ? 'PTAX UTILIZADA' : 'COTACAO UTILIZADA';
  const suffix = rate ? `${label}: ${rate.value}` : '';
  const separator = description && suffix ? ' - ' : '';
  return toAscii(description).slice(0, MEMO_LIMIT - separator.length - suffix.length) + separator + suffix;
}

export function generateOfx(
  { currency, entries, generatedAt }: { currency: string; entries: ConvertedEntry[]; generatedAt: Date },
): Uint8Array {
  const dates = entries.map((e) => e.date).sort();
  const statusOk = block('STATUS', [tag('CODE', '0'), tag('SEVERITY', 'INFO')]);
  const header = [
    'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252',
    'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE',
  ];
  const body = block('OFX', [
    block('SIGNONMSGSRSV1', [
      block('SONRS', [statusOk, tag('DTSERVER', ofxDateTime(generatedAt)), tag('LANGUAGE', 'POR')]),
    ]),
    block('BANKMSGSRSV1', [
      block('STMTTRNRS', [
        tag('TRNUID', '0'),
        statusOk,
        // OFX also asks for LEDGERBAL. The balance in the output currency is not known, and an
        // invented one would be worse than none.
        block('STMTRS', [
          tag('CURDEF', currency),
          // Placeholders: a bank abroad has no code that a Brazilian program would know.
          block('BANKACCTFROM', [tag('BANKID', '000'), tag('ACCTID', '00000'), tag('ACCTTYPE', 'CHECKING')]),
          block('BANKTRANLIST', [
            tag('DTSTART', ofxDate(dates[0])),
            tag('DTEND', ofxDate(dates[dates.length - 1])),
            ...entries.map((e) => block('STMTTRN', [
              tag('TRNTYPE', e.amount.startsWith('-') ? 'DEBIT' : 'CREDIT'),
              tag('DTPOSTED', ofxDate(e.date)),
              tag('TRNAMT', e.amount),
              tag('FITID', e.fitId),
              tag('MEMO', memo(e.description, e.rate)),
            ])),
          ]),
        ]),
      ]),
    ]),
  ]);
  return new TextEncoder().encode(`${header.join('\r\n')}\r\n\r\n${body}\r\n`);
}
