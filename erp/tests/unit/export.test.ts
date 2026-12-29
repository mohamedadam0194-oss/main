import { expect, test } from "vitest";
import ExcelJS from "exceljs";
import { toCsv, toXlsx } from "@/server/export";

const report = { title: "T", head: [["Name"], ["Amount", true]] as [string, boolean?][], rows: [{ cells: ["=HYPERLINK(\"x\")", { minor: 123456, currency: "USD" as const }] }] };
test("CSV neutralises formulas and names the currency", () => expect(toCsv(report)).toBe('\uFEFF"Name","Amount (currency)","Amount"\r\n"\'=HYPERLINK(""x"")","USD","1234.56"\r\n'));
test("Excel keeps amounts as numbers", async () => {
  const b = new ExcelJS.Workbook();
  await b.xlsx.load((await toXlsx(report, false)) as never);
  expect(b.getWorksheet("Report")!.getRow(4).getCell(3).value).toBe(1234.56);
});
