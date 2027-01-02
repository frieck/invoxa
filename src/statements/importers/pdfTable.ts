import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileError } from './table';
import type { StatementTable } from './table';

// A PDF has no columns, only text at some position, so its table has to be described.
export interface PdfLayout {
  // Text found only in the documents of this institution.
  marker: string;
  // Titles of the columns, from left to right. With `currency`, the cells read "10.00 USD" and the
  // currency goes to a column of its own.
  columns: { title: string; currency?: string }[];
}

// Measured from the top left corner of the page.
interface Piece {
  text: string;
  left: number;
  right: number;
  y: number;
  height: number;
}
type Line = Piece[];

const ALIGNMENT = 2;

async function openPdf(bytes: Uint8Array) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    // @ts-expect-error The package has no types for this file.
    import('pdfjs-dist/legacy/build/pdf.worker.mjs'),
  ]);
  // Runs on the main thread: a statement is small, and there is no worker URL to get right in
  // each system's web view.
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  try {
    // pdf.js takes the buffer over, so it gets a copy.
    const document = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
    return { document, transform: pdfjs.Util.transform };
  } catch (error) {
    throw new FileError((error as Error).name === 'PasswordException' ? 'pdf_password' : 'pdf_unreadable');
  }
}

async function readLines(document: PDFDocumentProxy, transform: (a: number[], b: number[]) => number[]) {
  const pages: Line[][] = [];
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    const pieces = items.flatMap((item): Piece[] => {
      if (!('str' in item) || item.str.trim() === '') return [];
      const [, , , , left, y] = transform(viewport.transform, item.transform);
      return [{ text: item.str, left, right: left + item.width, y, height: item.height }];
    }).sort((a, b) => a.y - b.y);

    const lines: Line[] = [];
    for (const piece of pieces) {
      const line = lines[lines.length - 1];
      if (line && piece.y - line[0].y <= piece.height * 0.4) line.push(piece);
      else lines.push([piece]);
    }
    lines.forEach((line) => line.sort((a, b) => a.left - b.left));
    pages.push(lines);
  }
  return pages;
}

// One word can come in several pieces, and a space can be only a gap between them.
function join(pieces: Line): string {
  return pieces.map((piece, index) => {
    const gap = index === 0 ? 0 : piece.left - pieces[index - 1].right;
    return (gap > piece.height * 0.12 ? ' ' : '') + piece.text;
  }).join('').replace(/\s+/g, ' ').trim();
}

// Left edge of each column, when the line is the header of the layout.
function columnEdges(line: Line, { columns }: PdfLayout): number[] | null {
  const cells: Line[] = [];
  for (const piece of line) {
    const cell = cells[cells.length - 1];
    if (cell && piece.left - cell[cell.length - 1].right < piece.height) cell.push(piece);
    else cells.push([piece]);
  }
  const isHeader = cells.length === columns.length && cells.every((cell, i) => join(cell) === columns[i].title);
  return isHeader ? cells.map((cell) => cell[0].left) : null;
}

function splitCells(line: Line, edges: number[]): string[] {
  const cells: Line[] = edges.map(() => []);
  for (const piece of line) {
    const index = edges.filter((edge) => piece.left >= edge - ALIGNMENT).length - 1;
    cells[Math.max(index, 0)].push(piece);
  }
  return cells.map(join);
}

function readRows(pages: Line[][], layout: PdfLayout): string[][] | null {
  const rows: string[][] = [];
  let edges: number[] | null = null;

  for (const lines of pages) {
    const header = lines.findIndex((line) => columnEdges(line, layout));
    if (header !== -1) edges = columnEdges(lines[header], layout);
    if (!edges) continue;
    const columns = edges;
    const alignedTo = (edge: number) => (piece: Piece) => Math.abs(piece.left - edge) <= ALIGNMENT;
    const isRow = (line: Line) => {
      const filled = columns.filter((edge) => line.some(alignedTo(edge)));
      return filled.length >= 3 || (filled.length === 2 && filled[0] === columns[0]);
    };

    const body = lines.slice(header + 1);
    // The table may go on to a page that does not repeat its header.
    const first = header === -1 ? body.findIndex(isRow) : 0;
    const last = body.reduce((found, line, index) => (isRow(line) ? index : found), -1);
    let previous: Line | null = null;
    body.forEach((line, index) => {
      const continues = previous !== null
        && line[0].y - previous[0].y <= line[0].height * 1.6
        && line.every((piece) => columns.some((edge) => alignedTo(edge)(piece)));
      if (index >= first && isRow(line)) {
        rows.push(splitCells(line, columns));
      } else if (continues) {
        const row = rows[rows.length - 1];
        splitCells(line, columns).forEach((text, i) => { row[i] = `${row[i]} ${text}`.trim(); });
      } else if (index >= first && index < last) {
        // Not understood, and in the middle of the table: the user has to see it.
        rows.push(splitCells(line, columns));
      } else {
        previous = null;
        return;
      }
      previous = line;
    });
  }
  return edges && rows;
}

export const pdfHeaders = ({ columns }: PdfLayout) =>
  columns.flatMap(({ title, currency }) => (currency ? [title, currency] : [title]));

const withoutDash = (cell: string) => (/^[-\u2013\u2014]$/.test(cell) ? '' : cell);

function splitCurrency(cell: string): string[] {
  const match = /^(.*\d)\s*([A-Za-z][A-Za-z0-9]{2,9})$/.exec(cell);
  return match ? [match[1], match[2]] : [cell, ''];
}

export const isPdf = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-');

export async function readPdf(bytes: Uint8Array, layouts: PdfLayout[]): Promise<StatementTable> {
  const { document, transform } = await openPdf(bytes);
  const pages = await readLines(document, transform).finally(() => document.cleanup());
  const text = pages.flat().map(join).join('\n');
  if (text === '') throw new FileError('pdf_no_text');

  for (const layout of layouts.filter(({ marker }) => text.includes(marker))) {
    const rows = readRows(pages, layout);
    if (rows) {
      return {
        delimiter: null,
        headers: pdfHeaders(layout),
        rows: rows.map((cells, index) => ({
          line: index + 1,
          cells: cells.map(withoutDash).flatMap((cell, i) => (layout.columns[i].currency ? splitCurrency(cell) : [cell])),
        })),
      };
    }
  }
  throw new FileError('unknown_pdf');
}
