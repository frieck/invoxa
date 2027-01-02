export type CsvDelimiter = ',' | ';';

export type FileProblem =
  | 'not_utf8'
  | 'empty'
  | 'malformed_quotes'
  | 'unknown_format'
  | 'header_changed'
  | 'no_transactions'
  | 'pdf_password'
  | 'pdf_unreadable'
  | 'pdf_no_text'
  | 'unknown_pdf';

export class FileError extends Error {
  constructor(readonly problem: FileProblem) {
    super(problem);
  }
}

export interface TableRow {
  // Where the row starts in a CSV, or its position in the table of a PDF, counted from 1.
  line: number;
  cells: string[];
}

export interface StatementTable {
  // null when the table comes from a PDF.
  delimiter: CsvDelimiter | null;
  // Unique, so a mapping can point at a column by name.
  headers: string[];
  rows: TableRow[];
}
