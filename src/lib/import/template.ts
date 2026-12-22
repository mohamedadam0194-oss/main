import ExcelJS from 'exceljs';
import { TARGET_FIELDS } from './fields';

const NOTES: Record<string, string> = {
  external_source: 'Optional. Name of the system the order came from (e.g. erp). Needed whenever an external reference is given, unless you set a default source during import.',
  external_reference: 'Optional. The order’s id in the other system. An existing reference is a confirmed duplicate and is never imported twice.',
  customer_name: 'Required. Up to 200 characters.', customer_phone: 'Required. 7 to 15 digits; spaces, +, ( ) and - allowed. Keep the column formatted as Text so leading zeros survive.',
  sales_representative: 'Required. The representative’s code or exact name as shown in the system.',
  order_received_at: 'Required. 2026-06-01, 2026-06-01 14:30 or 01/06/2026 (day first). Business time (Cairo). Cannot be in the future.',
  expected_collection_at: 'Optional. Same formats. Must not be before the received date.', order_description: 'Required. What was ordered. Up to 4000 characters.',
  order_amount: 'Optional. Number with up to 2 decimals, no currency symbol. Leave empty if unknown (empty is not zero).', order_type: 'Optional.', notes: 'Optional.',
  additional_info: 'Optional. One “name: value” per line (or separated by ;).',
};

export function templateCsv(): string { return '\uFEFF' + TARGET_FIELDS.map((f) => f.key).join(',') + '\r\n'; }

export async function templateXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = 'Sales Operations';
  const ws = wb.addWorksheet('Orders', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = TARGET_FIELDS.map((f) => ({ header: f.key, key: f.key, width: Math.max(18, f.key.length + 4) }));
  ws.getRow(1).font = { bold: true };
  TARGET_FIELDS.forEach((f, i) => {
    const col = ws.getColumn(i + 1);
    col.numFmt = f.key === 'order_received_at' || f.key === 'expected_collection_at' ? 'yyyy-mm-dd hh:mm' : f.key === 'order_amount' ? '0.00' : '@';
    if (f.required) ws.getCell(1, i + 1).font = { bold: true, color: { argb: 'FFB00020' } };
  });
  const help = wb.addWorksheet('Instructions');
  help.columns = [{ header: 'Column', key: 'c', width: 26 }, { header: 'Required', key: 'r', width: 10 }, { header: 'What to enter', key: 'n', width: 110 }];
  help.getRow(1).font = { bold: true };
  for (const f of TARGET_FIELDS) help.addRow({ c: f.key, r: f.required ? 'yes' : 'no', n: NOTES[f.key] ?? '' });
  help.addRow({}); help.addRow({ c: 'Rules', n: 'Fill the “Orders” sheet only, one order per row, header row first. Formulas are not accepted. Up to 2000 rows per file.' });
  help.addRow({ c: '', n: 'Imports are checked row by row before anything is saved; you choose whether one problem rejects the whole file or only skips that row.' });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
