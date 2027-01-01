export type CsvDelimiter = ',' | ';';

export type CsvProblem =
  | 'not_utf8'
  | 'empty'
  | 'malformed_quotes'
  | 'unknown_format'
  | 'header_changed'
  | 'no_transactions';

export class CsvError extends Error {
  constructor(readonly problem: CsvProblem) {
    super(problem);
  }
}

export interface CsvRow {
  // Where the row starts in the file, counted from 1.
  line: number;
  cells: string[];
}

export interface CsvTable {
  delimiter: CsvDelimiter;
  // Unique, so a mapping can point at a column by name.
  headers: string[];
  rows: CsvRow[];
}

function splitRows(text: string, delimiter: CsvDelimiter): CsvRow[] {
  const rows: CsvRow[] = [];
  let position = 0;
  let line = 1;

  while (position < text.length) {
    const row: CsvRow = { line, cells: [] };
    for (;;) {
      let cell = '';
      if (text[position] === '"') {
        position++;
        for (;;) {
          const quote = text.indexOf('"', position);
          if (quote === -1) throw new CsvError('malformed_quotes');
          cell += text.slice(position, quote);
          position = quote + 1;
          if (text[position] !== '"') break;
          cell += '"';
          position++;
        }
        line += cell.split('\n').length - 1;
        if (position < text.length && text[position] !== delimiter && text[position] !== '\n') {
          throw new CsvError('malformed_quotes');
        }
      } else {
        const start = position;
        while (position < text.length && text[position] !== delimiter && text[position] !== '\n') position++;
        cell = text.slice(start, position);
      }
      row.cells.push(cell);
      if (text[position] !== delimiter) break;
      position++;
    }
    position++;
    line++;
    if (row.cells.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  return rows;
}

function uniqueHeaders(cells: string[]): string[] {
  const used = new Set<string>();
  return cells.map((cell, index) => {
    const name = cell.trim() || `#${index + 1}`;
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name} (${n})`;
    used.add(unique);
    return unique;
  });
}

// With the wrong delimiter a quoted field can look malformed, which only rules that delimiter out.
function headerWidth(text: string, delimiter: CsvDelimiter): number {
  try {
    return splitRows(text, delimiter)[0].cells.length;
  } catch {
    return 0;
  }
}

export function readCsv(bytes: Uint8Array, delimiter?: CsvDelimiter): CsvTable {
  let text: string;
  try {
    // TextDecoder also drops the BOM.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  } catch {
    throw new CsvError('not_utf8');
  }
  if (text.trim() === '') throw new CsvError('empty');

  const chosen = delimiter ?? (headerWidth(text, ';') > headerWidth(text, ',') ? ';' : ',');
  const [header, ...rows] = splitRows(text, chosen);
  if (!header || header.cells.length < 2) throw new CsvError('unknown_format');
  return { delimiter: chosen, headers: uniqueHeaders(header.cells), rows };
}
