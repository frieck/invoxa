import { describe, expect, it } from 'vitest';
import { readCsv } from './csvTable';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('readCsv', () => {
  it('finds the delimiter and ignores the BOM and blank lines', () => {
    expect(readCsv(bytes('\uFEFFDate;Amount, USD;Note\r\n01/06;1,50;a\r\n\r\n;;\r\n02/06;2,50;b\r\n'))).toEqual({
      delimiter: ';',
      headers: ['Date', 'Amount, USD', 'Note'],
      rows: [{ line: 2, cells: ['01/06', '1,50', 'a'] }, { line: 5, cells: ['02/06', '2,50', 'b'] }],
    });
  });

  it('reads delimiters, quotes and line breaks inside quoted fields', () => {
    const table = readCsv(bytes('"Date","Note"\n"01/06","a, ""b""\nc"\n"02/06",""\n'));
    expect(table.rows).toEqual([
      { line: 2, cells: ['01/06', 'a, "b"\nc'] },
      { line: 4, cells: ['02/06', ''] },
    ]);
  });

  it('keeps an empty last column', () => {
    expect(readCsv(bytes('a,b\n1,')).rows[0].cells).toEqual(['1', '']);
  });

  it('names repeated and empty headers apart', () => {
    expect(readCsv(bytes('Amount,Currency,Amount,,Currency\n')).headers)
      .toEqual(['Amount', 'Currency', 'Amount (2)', '#4', 'Currency (2)']);
  });

  it('uses the delimiter of the mapping over its own guess', () => {
    expect(readCsv(bytes('a;b,c;d\n'), ',').headers).toEqual(['a;b', 'c;d']);
  });

  it.each([
    ['not_utf8', new Uint8Array([0x44, 0x61, 0xe7, 0x2c, 0x62])],
    ['empty', bytes('\uFEFF \n')],
    ['unknown_format', bytes('%PDF-1.7\nsomething\n')],
    ['malformed_quotes', bytes('a,b\n"1,2\n')],
    ['malformed_quotes', bytes('a,b\n"1"x,2\n')],
  ])('fails with %s', (problem, file) => {
    expect(() => readCsv(file)).toThrow(expect.objectContaining({ problem }));
  });
});
