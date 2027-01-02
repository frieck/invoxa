import { describe, expect, it } from 'vitest';
import type { ConvertedEntry } from '../convert';
import { contabilizeiOfx } from './contabilizei';
import { exportProfiles } from './index';
import { standardOfx } from './standard';
import type { ExportInput } from './types';

const entry = (overrides: Partial<ConvertedEntry> = {}): ConvertedEntry => ({
  fitId: 'abc', date: '2026-06-03', time: null, description: 'FUNDOS RECEBIDOS',
  amount: '501.54', exactAmount: '501.54',
  rate: { source: 'ptax', currency: 'USD', date: '2026-06-02', value: '5.0154' },
  ...overrides,
});
const input = (overrides: Partial<ExportInput> = {}): ExportInput => ({
  account: { bankId: '012345678', accountId: '000987' },
  periodStart: '2026-06-01', periodEnd: '2026-06-30', currency: 'BRL', closingBalance: null,
  entries: [entry(), entry({ fitId: 'def', amount: '-20.00', description: 'TAXA', rate: null })],
  generatedAt: new Date('2026-07-01T12:00:00Z'),
  ...overrides,
});
const values = (ofx: string, name: string) =>
  [...ofx.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map((m) => m[1]);
const standard = (i = input()) => new TextDecoder('windows-1252').decode(standardOfx.generate(i));
const contabilizei = (i = input()) => new TextDecoder().decode(contabilizeiOfx.generate(i));

describe.each(exportProfiles)('$id', (profile) => {
  const ofx = new TextDecoder().decode(profile.generate(input()));

  it('writes one transaction per entry, signed, with a dot and two places', () => {
    expect(values(ofx, 'TRNAMT')).toEqual(['501.54', '-20.00']);
    expect(values(ofx, 'TRNTYPE')).toEqual(['CREDIT', 'DEBIT']);
    expect(values(ofx, 'DTPOSTED')).toEqual(['20260603', '20260603']);
  });

  it('opens and closes every tag in order', () => {
    const open: string[] = [];
    for (const [, slash, name] of ofx.matchAll(/<(\/?)([A-Z0-9]+)>/g)) {
      if (slash) expect(open.pop()).toBe(name);
      else open.push(name);
    }
    expect(open).toEqual([]);
    expect(ofx.startsWith('OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\n')).toBe(true);
  });

  it('escapes markup and drops line breaks', () => {
    const text = new TextDecoder().decode(profile.generate(input({
      entries: [entry({ description: 'A & B <x>\nC', rate: null })],
    })));
    expect(values(text, 'MEMO')).toEqual(['A &amp; B &lt;x&gt; C']);
  });

  it('writes no balance when it is not known', () => {
    expect(ofx).not.toContain('LEDGERBAL');
  });
});

describe('standard profile', () => {
  it('identifies the account, keeping leading zeros, and each transaction', () => {
    expect(values(standard(), 'BANKID')).toEqual(['012345678']);
    expect(values(standard(), 'ACCTID')).toEqual(['000987']);
    expect(values(standard(), 'FITID')).toEqual(['abc', 'def']);
  });

  it('covers the period, stretched to rows outside it', () => {
    expect([...values(standard(), 'DTSTART'), ...values(standard(), 'DTEND')]).toEqual(['20260601', '20260630']);
    expect(values(standard(input({ entries: [entry({ date: '2026-05-31' })] })), 'DTSTART')).toEqual(['20260531']);
  });

  it('writes the balance when it is known, in the output currency', () => {
    const ofx = standard(input({ currency: 'EUR', closingBalance: { amount: '10.00', date: '2026-06-30' } }));
    expect([...values(ofx, 'CURDEF'), ...values(ofx, 'BALAMT'), ...values(ofx, 'DTASOF')])
      .toEqual(['EUR', '10.00', '20260630']);
  });

  it('writes bytes that match the declared charset', () => {
    const ofx = standard(input({ entries: [entry({ description: 'Pró-labore – ação ő 漢' })] }));
    expect(ofx).toContain('ENCODING:USASCII\r\nCHARSET:1252');
    expect(values(ofx, 'MEMO')).toEqual(['Pró-labore ? ação o ?']);
  });

  it('limits NAME to 32 characters and keeps the text in MEMO', () => {
    const description = 'x'.repeat(40);
    const ofx = standard(input({ entries: [entry({ description })] }));
    expect(values(ofx, 'NAME')[0]).toHaveLength(32);
    expect(values(ofx, 'MEMO')).toEqual([description]);
  });
});

describe('Contabilizei profile', () => {
  it('matches the file layout Contabilizei produces', () => {
    expect(contabilizei(input({ entries: [entry()] })).split('\r\n')).toEqual([
      'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:UTF-8',
      'CHARSET:UTF-8', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
      '<OFX>', '<SIGNONMSGSRSV1>', '<SONRS>',
      '<STATUS>', '<CODE>0</CODE>', '<SEVERITY>INFO</SEVERITY>', '</STATUS>',
      '<DTSERVER>20260701120000</DTSERVER>', '<LANGUAGE>POR</LANGUAGE>',
      '</SONRS>', '</SIGNONMSGSRSV1>', '<BANKMSGSRSV1>', '<STMTTRNRS>', '<TRNUID>0</TRNUID>',
      '<STATUS>', '<CODE>0</CODE>', '<SEVERITY>INFO</SEVERITY>', '</STATUS>',
      '<STMTRS>', '<CURDEF>BRL</CURDEF>',
      '<BANKACCTFROM>', '<BANKID>000</BANKID>', '<ACCTID>00000</ACCTID>',
      '<ACCTTYPE>CHECKING</ACCTTYPE>', '</BANKACCTFROM>',
      '<BANKTRANLIST>', '<STMTTRN>', '<TRNTYPE>CREDIT</TRNTYPE>', '<DTPOSTED>20260603</DTPOSTED>',
      '<TRNAMT>501.54</TRNAMT>', '<MEMO>FUNDOS RECEBIDOS - PTAX UTILIZADA: 5.0154</MEMO>',
      '</STMTTRN>', '</BANKTRANLIST>', '</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>', '</OFX>', '',
    ]);
  });

  it('does not call a manual rate PTAX', () => {
    const rate = { source: 'manual', currency: 'MXN', date: '2026-06-02', value: '0.29' } as const;
    expect(contabilizei(input({ entries: [entry({ rate })] }))).toContain('COTACAO UTILIZADA: 0.29');
  });

  it('refuses other currencies', () => {
    expect(() => contabilizei(input({ currency: 'USD' }))).toThrow('BRL');
  });
});
