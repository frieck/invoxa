import type { IsoDate } from '../types';

export function tag(name: string, value: string): string {
  const escaped = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<${name}>${escaped}</${name}>`;
}

export function block(name: string, children: string[]): string {
  return [`<${name}>`, ...children, `</${name}>`].join('\r\n');
}

export const ofxDate = (date: IsoDate) => date.replace(/-/g, '');

// OFX reads a date-time without an offset as UTC.
const ofxDateTime = (date: Date) => date.toISOString().slice(0, 19).replace(/[-:T]/g, '');

const statusOk = block('STATUS', [tag('CODE', '0'), tag('SEVERITY', 'INFO')]);

export function ofxDocument(
  { encoding, charset, trnUid, generatedAt, statement }:
  { encoding: string; charset: string; trnUid: string; generatedAt: Date; statement: string[] },
): string {
  const header = [
    'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE',
    `ENCODING:${encoding}`, `CHARSET:${charset}`,
    'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE',
  ];
  const body = block('OFX', [
    block('SIGNONMSGSRSV1', [
      block('SONRS', [statusOk, tag('DTSERVER', ofxDateTime(generatedAt)), tag('LANGUAGE', 'POR')]),
    ]),
    block('BANKMSGSRSV1', [
      block('STMTTRNRS', [tag('TRNUID', trnUid), statusOk, block('STMTRS', statement)]),
    ]),
  ]);
  return `${header.join('\r\n')}\r\n\r\n${body}\r\n`;
}

// Characters outside Windows-1252's Latin-1 range lose their accent or become "?".
export function encodeWindows1252(text: string): Uint8Array {
  const fits = (code: number) => code <= 0x7e || (code >= 0xa0 && code <= 0xff);
  const safe = Array.from(text.normalize('NFC'), (char) => {
    if (fits(char.codePointAt(0)!)) return char;
    const plain = char.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    return plain && Array.from(plain).every((c) => fits(c.codePointAt(0)!)) ? plain : '?';
  }).join('');
  return Uint8Array.from(safe, (char) => char.charCodeAt(0));
}
