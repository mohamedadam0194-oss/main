import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, test } from "vitest";
import { insertRow, pool, transaction } from "@/server/db";
import { masterData, newOrg, purchase, sell, type Org } from "./helpers";

/** These go around the application on purpose: the database itself must refuse. */
let o: Org;
beforeAll(async () => {
  o = await newOrg();
  await o.approveRate("2026-06-01", "50");
  const m = await masterData(o);
  await purchase(o, m, { date: "2026-06-01", qty: "10", price: "100", billNo: "B1" });
  await sell(o, m, { date: "2026-06-02", qty: "1", price: "9000" });
});
const sql = (text: string) => pool().query(text, [o.orgId]);

test.each(["journal_lines", "journal_entries", "audit_logs", "stock_movements", "invoices", "vendor_bills", "goods_receipts", "delivery_orders", "exchange_rates", "account_balances"])("%s cannot be deleted", async (table) => {
  expect((await sql(`select 1 from erp.${table} where org_id = $1`)).rowCount).toBeGreaterThan(0);
  await expect(sql(`delete from erp.${table} where org_id = $1`)).rejects.toThrow("permanent");
});
test("every table except sign-in sessions is guarded against deleting and emptying", async () => {
  // Read from the catalogue: a real TRUNCATE would lock tables that other test files are using.
  const { rows } = await pool().query(`select c.relname from pg_class c where c.relnamespace = 'erp'::regnamespace and c.relkind = 'r'
    and (select count(*) from pg_trigger t where t.tgrelid = c.oid and t.tgname in ('no_delete', 'no_truncate') and t.tgenabled = 'O') <> 2`);
  expect(rows).toEqual([{ relname: "sessions" }]);
});
test.each([
  ["a ledger amount", "update erp.journal_lines set debit_minor = debit_minor + 1 where org_id = $1"],
  ["the date of a posted entry", "update erp.journal_entries set posting_date = '2026-07-01' where org_id = $1"],
  ["an approved exchange rate", "update erp.exchange_rates set accounting_rate = 60 where org_id = $1"],
  ["the decision on a rate", "update erp.exchange_rates set status = 'rejected' where org_id = $1"],
  ["the rate on an invoice", "update erp.invoices set exchange_rate = 2 where org_id = $1"],
  ["the total of a supplier bill", "update erp.vendor_bills set net_minor = net_minor + 1, total_minor = total_minor + 1 where org_id = $1"],
  ["the audit record", "update erp.audit_logs set actor_name = 'x' where org_id = $1"],
])("%s cannot be changed", async (_, text) => { await expect(sql(text)).rejects.toThrow("permanent"); });
test.each([
  ["stock below zero", "update erp.stock_balances set on_hand_milli = -1, reserved_milli = -1 where org_id = $1"],
  ["more reserved than on hand", "update erp.stock_balances set reserved_milli = on_hand_milli + 1 where org_id = $1"],
  ["a bank balance below zero", "update erp.treasury_balances set original_minor = -1 where org_id = $1"],
  ["more owed than the invoice total", "update erp.invoices set outstanding_minor = total_minor + 1 where org_id = $1"],
])("refuses %s", async (_, text) => { await expect(sql(text)).rejects.toThrow("check constraint"); });

describe("a journal entry", () => {
  const entry = (lines: [code: string, debit: number, credit: number][], x: object = {}) =>
    transaction(o.orgId, async (client) => {
      const id = randomUUID();
      const base = { memo: "direct", sourceType: "manual", sourceId: id, postingDate: "2026-06-03" };
      await insertRow(client, o.orgId, `journalEntries/${id}`, { ...base, number: id, totalMinor: 100, lineCount: 2, postedBy: "x", postedByName: "x", postedAt: new Date().toISOString(), ...x });
      for (const [i, [accountCode, debitMinor, creditMinor]] of lines.entries())
        await insertRow(client, o.orgId, `journalLines/${id}_${i}`, { ...base, entryId: id, entryNumber: id, lineIndex: i, accountCode, accountType: "asset", debitMinor, creditMinor, currency: "EGP", originalMinor: debitMinor - creditMinor, exchangeRate: "1" });
    });
  test("must balance", async () => { await expect(entry([["1110", 100, 0], ["3100", 0, 99]])).rejects.toThrow("does not balance"); });
  test("must have all its lines", async () => { await expect(entry([["1110", 100, 0]])).rejects.toThrow("does not balance"); });
  test("must be in an open period", async () => { await expect(entry([["1110", 100, 0], ["3100", 0, 100]], { postingDate: "2031-01-01" })).rejects.toThrow("not open"); });
  test("cannot use an account that does not exist", async () => { await expect(entry([["1110", 100, 0], ["9999", 0, 100]])).rejects.toThrow("foreign key"); });
  test("a posted entry cannot get another line later", async () => {
    const [line] = await o.list("journalLines");
    await expect(insertRow(pool(), o.orgId, `journalLines/${randomUUID()}`, { ...Object.fromEntries(Object.entries(line!).filter(([k]) => k !== "id")), lineIndex: 99 })).rejects.toThrow("does not balance");
  });
});

test("the roles behind Supabase's public API cannot reach any ERP table", async () => {
  const { rows } = await pool().query(`
    select r.rolname, has_schema_privilege(r.rolname, 'erp', 'usage') as schema, bool_or(has_table_privilege(r.rolname, c.oid, 'select, insert, update, delete')) as tables
    from pg_roles r cross join pg_class c where r.rolname in ('anon','authenticated','service_role') and c.relnamespace = 'erp'::regnamespace and c.relkind = 'r' group by 1`);
  expect(rows).toHaveLength(3);
  for (const r of rows) expect(r).toMatchObject({ schema: false, tables: false });
  const { rows: open } = await pool().query("select tablename from pg_tables where schemaname = 'erp' and not rowsecurity");
  expect(open).toEqual([]);
});
