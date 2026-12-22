import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { createHash } from 'node:crypto';
import { LIMITS } from './fields';
import type { CellKind, ParsedFile, RawCell, RawRow } from './types';

export class ImportFileError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const empty: RawCell = { v: '', k: 'empty' };
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** An Excel date cell has no time zone. exceljs hands it over as a UTC Date, so the UTC fields ARE the wall-clock time the user typed (business time, Cairo). */
function wallClock(d: Date): string {
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return h === 0 && m === 0 && d.getUTCSeconds() === 0 ? date : `${date} ${pad(h)}:${pad(m)}`;
}

function xlsxCell(value: ExcelJS.CellValue): RawCell {
  if (value === null || value === undefined) return empty;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? { v: '', k: 'error' } : { v: wallClock(value), k: 'date' };
  if (typeof value === 'number') return { v: Number.isFinite(value) ? String(value) : '', k: Number.isFinite(value) ? 'number' : 'error' };
  if (typeof value === 'boolean') return { v: value ? 'TRUE' : 'FALSE', k: 'boolean' };
  if (typeof value === 'string') return value === '' ? empty : { v: value, k: 'text' };
  if (typeof value === 'object') {
    const o = value as unknown as Record<string, unknown>;
    if ('formula' in o || 'sharedFormula' in o) return { v: String(o.result ?? ''), k: 'formula' };            // formulas are never trusted (see validate.ts)
    if ('error' in o) return { v: String(o.error), k: 'error' };
    if (Array.isArray(o.richText)) { const t = (o.richText as { text: string }[]).map((x) => x.text).join(''); return t === '' ? empty : { v: t, k: 'text' }; }
    if (typeof o.text === 'string') return { v: o.text, k: 'text' };                                              // hyperlink cell: keep the visible text only
  }
  return { v: String(value), k: 'text' };
}

function finish(headersRaw: string[], rows: RawRow[], format: 'xlsx' | 'csv', warnings: string[], buf: Buffer, sheetName?: string): ParsedFile {
  const headers = headersRaw.map((h) => h.trim());
  let last = headers.length; while (last > 0 && headers[last - 1] === '') last--;
  if (last === 0) throw new ImportFileError('no_headers', 'The first row must contain column headers.');
  if (last > LIMITS.maxColumns) throw new ImportFileError('too_many_columns', `The file has more than ${LIMITS.maxColumns} columns.`);
  const hs = headers.slice(0, last);
  const seen = new Set<string>();
  for (const h of hs) { const n = h.toLowerCase(); if (h && seen.has(n)) throw new ImportFileError('duplicate_header', `The column header “${h}” appears more than once.`); seen.add(n); }
  const trimmed = rows.map((r) => ({ row: r.row, cells: Array.from({ length: last }, (_, i) => r.cells[i] ?? empty) }));
  const data = trimmed.filter((r) => r.cells.some((c) => c.k !== 'empty' && c.v.trim() !== ''));
  if (data.length === 0) throw new ImportFileError('no_rows', 'The file has headers but no data rows.');
  if (data.length > LIMITS.maxRows) throw new ImportFileError('too_many_rows', `The file has ${data.length} rows; the limit is ${LIMITS.maxRows} per import. Split the file.`);
  for (const r of data) for (const c of r.cells) if (c.v.length > LIMITS.maxCellChars) throw new ImportFileError('cell_too_long', `Row ${r.row} has a cell longer than ${LIMITS.maxCellChars} characters.`);
  hs.forEach((h, i) => { if (h === '' && data.some((r) => r.cells[i].k !== 'empty')) warnings.push(`Column ${i + 1} has data but no header and will be ignored.`); });
  return { format, table: { headers: hs, rows: data }, warnings, sha256: createHash('sha256').update(buf).digest('hex'), sheetName };
}

export async function parseXlsx(buf: Buffer): Promise<ParsedFile> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw new ImportFileError('bad_xlsx', 'The file could not be read as an Excel workbook (.xlsx). It may be damaged or password-protected.'); }
  const sheets = wb.worksheets.filter((s) => s.state !== 'hidden' && s.state !== 'veryHidden');
  const ws = sheets.find((s) => s.name.trim().toLowerCase() === 'orders') ?? sheets[0];
  if (!ws) throw new ImportFileError('no_sheet', 'The workbook has no visible worksheet.');
  const warnings: string[] = [];
  if (sheets.length > 1 && ws !== sheets.find((s) => s.name.trim().toLowerCase() === 'orders')) warnings.push(`The workbook has ${sheets.length} sheets; the first one (“${ws.name}”) was read. Name the sheet “Orders” to choose it explicitly.`);
  if (ws.rowCount > LIMITS.maxRows + 50) throw new ImportFileError('too_many_rows', `The sheet has about ${ws.rowCount} rows; the limit is ${LIMITS.maxRows} per import. Split the file.`);
  let headerRow = 0; const all: RawRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    const cells: RawCell[] = []; row.eachCell({ includeEmpty: true }, (cell, col) => { cells[col - 1] = xlsxCell(cell.value); });
    for (let i = 0; i < cells.length; i++) if (!cells[i]) cells[i] = empty;
    if (!headerRow && n <= 20 && cells.some((c) => c.k !== 'empty' && c.v.trim() !== '')) headerRow = n; else if (headerRow) all.push({ row: n, cells });
  });
  if (!headerRow) throw new ImportFileError('no_headers', 'The first rows of the sheet are empty: no column headers found.');
  const hdr = ws.getRow(headerRow); const headersRaw: string[] = [];
  hdr.eachCell({ includeEmpty: true }, (cell, col) => { headersRaw[col - 1] = xlsxCell(cell.value).v; });
  for (let i = 0; i < headersRaw.length; i++) if (headersRaw[i] === undefined) headersRaw[i] = '';
  return finish(headersRaw, all, 'xlsx', warnings, buf, ws.name);
}

export function parseCsv(buf: Buffer): ParsedFile {
  if (buf.includes(0)) throw new ImportFileError('bad_csv', 'The file contains binary data; it does not look like a CSV text file.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw new ImportFileError('bad_encoding', 'The CSV is not valid UTF-8. In Excel choose “Save as → CSV UTF-8 (comma delimited)”.'); }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const res = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy', delimitersToGuess: [',', ';', '\t', '|'] });
  const fatal = res.errors.find((e) => e.type === 'Quotes' || e.type === 'Delimiter');
  if (fatal && fatal.type === 'Quotes') throw new ImportFileError('bad_csv', `The CSV has a quoting problem near record ${(fatal.row ?? 0) + 1}: ${fatal.message}`);
  const recs = res.data;
  if (recs.length === 0) throw new ImportFileError('no_headers', 'The file is empty.');
  const warnings: string[] = [];
  const widths = new Set(recs.slice(1).map((r) => r.length));
  if ([...widths].some((w) => w !== recs[0].length)) warnings.push('Some rows have a different number of columns than the header; missing cells are treated as empty and extra cells are ignored.');
  const rows: RawRow[] = recs.slice(1).map((r, i) => ({ row: i + 2, cells: r.map((v) => (v === '' ? empty : ({ v, k: 'text' as CellKind }))) }));
  return finish(recs[0], rows, 'csv', warnings, buf);
}

/** Detects the real format from the content, not the file name, then parses. */
export async function parseUpload(buf: Buffer, fileName: string): Promise<ParsedFile> {
  if (buf.length === 0) throw new ImportFileError('empty_file', 'The file is empty.');
  if (buf.length > LIMITS.maxBytes) throw new ImportFileError('too_large', `The file is larger than ${LIMITS.maxBytes / 1024 / 1024} MB.`);
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const lower = fileName.toLowerCase();
  if (isZip) {
    if (!lower.endsWith('.xlsx')) throw new ImportFileError('wrong_extension', 'This is an Excel workbook; name it with the .xlsx extension.');
    return parseXlsx(buf);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) throw new ImportFileError('bad_xlsx', 'The file is not a valid .xlsx workbook (older .xls files are not supported; save as .xlsx or CSV).');
  if (!lower.endsWith('.csv')) throw new ImportFileError('wrong_extension', 'Only .xlsx and .csv files can be imported.');
  return parseCsv(buf);
}
