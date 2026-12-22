import ExcelJS from 'exceljs';
import { BUSINESS_TZ } from '../format';

export interface ExportColumn { key: string; header: string; type: 'text' | 'datetime' | 'number' | 'integer' | 'bool'; width?: number }
export type ExportRow = Record<string, unknown>;
export const MAX_EXPORT_ROWS = 50_000;

const wallFmt = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** UTC instant -> business wall-clock parts. Dates are always exported in business time (Africa/Cairo) so they re-import to the same instant. */
export function wallParts(iso: string) {
  const p = Object.fromEntries(wallFmt.formatToParts(new Date(iso)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}
export function wallText(iso: unknown): string {
  if (typeof iso !== 'string' || !iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  const { y, mo, d: dd, h, mi } = wallParts(iso); const z = (n: number) => String(n).padStart(2, '0');
  return `${y}-${z(mo)}-${z(dd)} ${z(h)}:${z(mi)}`;
}

/** CSV cells that a spreadsheet could execute are neutralised with a leading apostrophe (OWASP). A leading + or - is kept when the whole value is phone/number-like. */
export function csvSafe(s: string): string {
  if (/^[=@\t\r]/.test(s)) return "'" + s;
  if (/^[+-]/.test(s) && !/^[+-]?[\d\s().,-]+$/.test(s)) return "'" + s;
  return s;
}
function cellText(col: ExportColumn, v: unknown): string {
  if (v === null || v === undefined) return '';
  if (col.type === 'datetime') return wallText(v);
  if (col.type === 'bool') return v ? 'TRUE' : 'FALSE';
  if (col.type === 'number' || col.type === 'integer') { const n = Number(v); return Number.isFinite(n) ? String(n) : ''; }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
const quote = (s: string) => (/[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** UTF-8 with BOM (Excel reads it correctly), CRLF line ends, RFC 4180 quoting. */
export function toCsv(columns: ExportColumn[], rows: ExportRow[]): string {
  const lines = [columns.map((c) => quote(csvSafe(c.header))).join(',')];
  for (const r of rows) lines.push(columns.map((c) => { const t = cellText(c, r[c.key]); return quote(c.type === 'text' ? csvSafe(t) : t); }).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function fillSheet(wb: ExcelJS.Workbook, columns: ExportColumn[], rows: ExportRow[], sheetName: string) {
  const ws = wb.addWorksheet(sheetName.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? Math.max(14, c.header.length + 2) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const out: Record<string, ExcelJS.CellValue> = {};
    for (const c of columns) {
      const v = r[c.key];
      if (v === null || v === undefined || v === '') out[c.key] = null;
      else if (c.type === 'datetime') { const dt = typeof v === 'string' && !Number.isNaN(new Date(v).getTime()) ? wallParts(v) : null; out[c.key] = dt ? new Date(Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi)) : null; }
      else if (c.type === 'number' || c.type === 'integer') { const n = Number(v); out[c.key] = Number.isFinite(n) ? n : null; }
      else if (c.type === 'bool') out[c.key] = Boolean(v);
      else out[c.key] = typeof v === 'object' ? JSON.stringify(v) : String(v);                // strings are written as strings, never as formulas
    }
    ws.addRow(out);
  }
  columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === 'datetime') col.numFmt = 'yyyy-mm-dd hh:mm'; else if (c.type === 'number') col.numFmt = '#,##0.00'; else if (c.type === 'text') col.numFmt = '@';
  });
}
export async function toXlsx(columns: ExportColumn[], rows: ExportRow[], sheetName = 'Orders'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = 'Sales Operations'; wb.created = new Date(); fillSheet(wb, columns, rows, sheetName);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
/** Several tables in one workbook (one sheet each), with exactly the same cell rules as a single table. */
export async function toXlsxMulti(sheets: { name: string; columns: ExportColumn[]; rows: ExportRow[] }[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = 'Sales Operations'; wb.created = new Date(); for (const sh of sheets) fillSheet(wb, sh.columns, sh.rows, sh.name);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
export function buildExport(format: 'csv' | 'xlsx', columns: ExportColumn[], rows: ExportRow[], sheet?: string) {
  return format === 'csv' ? Promise.resolve(Buffer.from(toCsv(columns, rows), 'utf8')) : toXlsx(columns, rows, sheet);
}
export const CONTENT_TYPES = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as const;
