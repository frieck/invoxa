import { describe, expect, it } from 'vitest';
import type { ConvertedEntry } from './convert';
import { generateOfx } from './ofx';

const entry = (overrides: Partial<ConvertedEntry> = {}): ConvertedEntry => ({
  fitId: 'abc', date: '2026-06-03', time: null, description: 'FUNDOS RECEBIDOS',
  amount: '501.54', exactAmount: '501.54',
  rate: { source: 'ptax', currency: 'USD', date: '2026-06-02', value: '5.0154' },
  ...overrides,
});
const ofx = (...entries: ConvertedEntry[]) => new TextDecoder('utf-8', { fatal: true })
  .decode(generateOfx({ currency: 'BRL', entries, generatedAt: new Date('2026-07-01T12:00:00Z') }));
const values = (text: string, name: string) =>
  [...text.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map((m) => m[1]);

describe('generateOfx', () => {
  it('writes the whole file', () => {
    expect(ofx(entry()).split('\r\n')).toEqual([
      'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII',
      'CHARSET:1252', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
      '<OFX>', '<SIGNONMSGSRSV1>', '<SONRS>',
      '<STATUS>', '<CODE>0</CODE>', '<SEVERITY>INFO</SEVERITY>', '</STATUS>',
      '<DTSERVER>20260701120000</DTSERVER>', '<LANGUAGE>POR</LANGUAGE>',
      '</SONRS>', '</SIGNONMSGSRSV1>', '<BANKMSGSRSV1>', '<STMTTRNRS>', '<TRNUID>0</TRNUID>',
      '<STATUS>', '<CODE>0</CODE>', '<SEVERITY>INFO</SEVERITY>', '</STATUS>',
      '<STMTRS>', '<CURDEF>BRL</CURDEF>',
      '<BANKACCTFROM>', '<BANKID>000</BANKID>', '<ACCTID>00000</ACCTID>',
      '<ACCTTYPE>CHECKING</ACCTTYPE>', '</BANKACCTFROM>',
      '<BANKTRANLIST>', '<DTSTART>20260603</DTSTART>', '<DTEND>20260603</DTEND>',
      '<STMTTRN>', '<TRNTYPE>CREDIT</TRNTYPE>', '<DTPOSTED>20260603</DTPOSTED>',
      '<TRNAMT>501.54</TRNAMT>', '<FITID>abc</FITID>',
      '<MEMO>FUNDOS RECEBIDOS - PTAX UTILIZADA: 5.0154</MEMO>',
      '</STMTTRN>', '</BANKTRANLIST>', '</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>', '</OFX>', '',
    ]);
  });

  it('signs debits and covers the dates of every entry', () => {
    const text = ofx(entry({ date: '2026-06-20' }), entry({ date: '2026-06-01', amount: '-20.00' }));
    expect(values(text, 'TRNAMT')).toEqual(['501.54', '-20.00']);
    expect(values(text, 'TRNTYPE')).toEqual(['CREDIT', 'DEBIT']);
    expect([...values(text, 'DTSTART'), ...values(text, 'DTEND')]).toEqual(['20260601', '20260620']);
  });

  it('says where the rate came from, if there was one', () => {
    const manual = { source: 'manual', currency: 'MXN', date: '2026-06-02', value: '0.29' } as const;
    expect(values(ofx(entry({ rate: manual }), entry({ rate: null }), entry({ description: '' })), 'MEMO')).toEqual([
      'FUNDOS RECEBIDOS - COTACAO UTILIZADA: 0.29', 'FUNDOS RECEBIDOS', 'PTAX UTILIZADA: 5.0154',
    ]);
  });

  it('writes plain ASCII, with markup escaped and line breaks dropped', () => {
    const text = ofx(entry({ description: 'Pró-labore – “ação” & <x>\nő 漢', rate: null }));
    expect(text).toMatch(/^[\x00-\x7f]*$/);
    expect(values(text, 'MEMO')).toEqual(['Pro-labore - "acao" &amp; &lt;x&gt; o ?']);
  });

  it('shortens a long description but never the rate', () => {
    const [text] = values(ofx(entry({ description: 'x'.repeat(400) })), 'MEMO');
    expect(text).toHaveLength(255);
    expect(text).toMatch(/x - PTAX UTILIZADA: 5\.0154$/);
  });
});
