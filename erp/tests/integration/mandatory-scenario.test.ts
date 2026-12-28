import { beforeAll, describe, expect, test } from "vitest";
import { masterData, newOrg, payBill, purchase, sell, type Master, type Org } from "./helpers";
import { balanceSheet, profitAndLoss, reconcile, trialBalance } from "@/server/reports";

/** Section 30 of the master prompt: import 100 locks in USD, sell 40 in EGP, settle the supplier at a higher rate. */
describe("import in USD and sell in EGP", () => {
  let o: Org, m: Master, bill: string, invoice: string;
  const YEAR = ["2026-01-01", "2026-12-31"] as const;

  beforeAll(async () => {
    o = await newOrg();
    m = await masterData(o);
    await o.approveRate("2026-02-01", "50");
    const p = await purchase(o, m, { date: "2026-02-01", qty: "100", price: "100", billNo: "INV-1" });
    bill = p.bill;
    await o.run(o.finance, "landedCost.post", {
      receiptId: p.receipt, date: "2026-02-02", method: "quantity",
      components: [{ description: "Customs and freight", currency: "EGP", amount: "50000", treasuryAccountId: m.egpBank }],
    });
    invoice = (await sell(o, m, { date: "2026-02-10", qty: "40", price: "8000" })).invoice;
    await o.approveRate("2026-02-20", "52");
    await payBill(o, { account: m.egpBank, date: "2026-02-20", amount: "520000", bill, applied: "10000" });
    await o.run(o.finance, "payment.create", { direction: "in", treasuryAccountId: m.egpBank, date: "2026-02-21", amount: "200000", allocations: [{ documentId: invoice, amount: "200000" }] });
  });

  test("the supplier bill is USD 10,000 carried at 500,000 EGP", async () =>
    expect(await o.doc(`vendorBills/${bill}`)).toMatchObject({ currency: "USD", totalMinor: 1_000_000, totalBaseMinor: 50_000_000, exchangeRate: "50" }));
  test("inventory holds 60 units worth 330,000 EGP, 5,500 each", async () => {
    const v = (await o.doc(`stockValuations/${m.product}`))!;
    expect(v).toMatchObject({ qtyMilli: 60_000, valueMinor: 33_000_000 });
    expect(v.valueMinor / (v.qtyMilli / 1000)).toBe(550_000);
  });
  test("profit and loss matches the expected results", async () => {
    const pl = await profitAndLoss(o.orgId, ...YEAR);
    expect(pl).toMatchObject({ revenueMinor: 32_000_000, cogsMinor: 22_000_000, grossProfitMinor: 10_000_000, grossMarginBps: 3125, netProfitMinor: 8_000_000 });
    expect(pl.accounts.find((a) => a.code === "7210")).toMatchObject({ balanceMinor: 2_000_000 });
  });
  test("the supplier owes nothing in either currency", async () => {
    expect(await o.doc(`vendorBills/${bill}`)).toMatchObject({ outstandingMinor: 0, outstandingBaseMinor: 0, paymentStatus: "paid" });
    expect(await o.doc(`partyBalances/supplier_${m.supplier}`)).toMatchObject({ USD: { originalMinor: 0, baseMinor: 0 } });
  });
  test("the customer owes 120,000 EGP", async () => {
    expect(await o.doc(`invoices/${invoice}`)).toMatchObject({ outstandingMinor: 12_000_000, paymentStatus: "partially_paid" });
    expect(await o.doc(`partyBalances/customer_${m.customer}`)).toMatchObject({ EGP: { originalMinor: 12_000_000, baseMinor: 12_000_000 } });
  });
  test("the settlement journal is Dr payables 500,000, Dr FX loss 20,000, Cr bank 520,000", async () => {
    const entry = (await o.list("journalEntries")).find((e) => e.sourceType === "payment" && e.totalMinor === 52_000_000)!;
    const lines = (await o.list("journalLines")).filter((l) => l.entryId === entry.id).map((l) => [l.accountCode, l.debitMinor, l.creditMinor]);
    expect(lines.sort()).toEqual([["1130", 0, 52_000_000], ["2120", 50_000_000, 0], ["7210", 2_000_000, 0]]);
  });
  test("every entry balances and the trial balance is zero", async () => {
    const lines = await o.list("journalLines");
    for (const e of await o.list("journalEntries"))
      expect(lines.filter((l) => l.entryId === e.id).reduce((s, l) => s + l.debitMinor - l.creditMinor, 0)).toBe(0);
    const tb = await trialBalance(o.orgId, ...YEAR);
    expect(tb.totalDebitMinor).toBe(tb.totalCreditMinor);
  });
  test("the balance sheet balances", async () => {
    const bs = await balanceSheet(o.orgId, "2026-12-31");
    expect(bs.assetsMinor).toBe(bs.liabilitiesMinor + bs.equityMinor);
    expect(bs.currentEarningsMinor).toBe(8_000_000);
  });
  test("subledgers, stock and daily balances reconcile to the ledger", async () => expect((await reconcile(o.orgId)).differences).toEqual([]));
  test("every command left an audit record with actor and time", async () => {
    const logs = await o.list("auditLogs");
    for (const c of ["bill.post", "landedCost.post", "delivery.post", "invoice.post", "payment.create", "payment.approve"])
      expect(logs.find((l) => l.command === c)).toMatchObject({ actorId: expect.any(String), at: expect.any(String) });
  });
});
