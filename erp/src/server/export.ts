import "server-only";
import ExcelJS from "exceljs";
import { minorToDecimal } from "@/domain/money";
import type { Cell, ReportTable } from "./report-tables";

/** A leading = + - @ would run as a formula when a spreadsheet opens the file. */
export const safeText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

/** Money becomes two columns, currency and number, so nothing in the file is ambiguous. */
const moneyColumns = (r: ReportTable) => r.head.map((_, i) => r.rows.some((x) => x.cells[i] !== null && typeof x.cells[i] === "object"));
const flatten = <V>(r: ReportTable, cells: Cell[], money: (c: { minor: number; currency: string } | null) => V[]) => {
  const is = moneyColumns(r);
  return cells.flatMap((c, i): (V | string)[] => (is[i] ? money(c !== null && typeof c === "object" ? c : null) : [safeText(typeof c === "string" ? c : "")]));
};
const heads = (r: ReportTable) => {
  const is = moneyColumns(r);
  return r.head.flatMap(([h], i) => (is[i] ? [`${h} (currency)`, h] : [h]));
};

export function toCsv(r: ReportTable): string {
  const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
  const rows = [heads(r), ...r.rows.map((x) => flatten(r, x.cells, (m) => (m ? [m.currency, minorToDecimal(m.minor)] : ["", ""])))];
  return `\uFEFF${rows.map((x) => x.map(q).join(",")).join("\r\n")}\r\n`;
}

export async function toXlsx(r: ReportTable, rtl: boolean): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Report", { views: [{ rightToLeft: rtl, state: "frozen", ySplit: 3 }] });
  sheet.addRow([safeText(r.title)]).font = { bold: true, size: 14 };
  sheet.addRow([safeText(r.note ?? "")]);
  sheet.addRow(heads(r)).font = { bold: true };
  for (const x of r.rows) {
    const row = sheet.addRow(flatten<string | number | null>(r, x.cells, (m) => (m ? [m.currency, m.minor / 100] : [null, null])));
    row.eachCell((c) => { if (typeof c.value === "number") c.numFmt = "#,##0.00;[Red]-#,##0.00"; });
    if (x.strong) row.font = { bold: true };
  }
  sheet.columns.forEach((c, i) => { c.width = i === 0 ? 38 : 17; });
  return Buffer.from(await book.xlsx.writeBuffer());
}
