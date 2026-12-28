import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, test } from "vitest";
import { actor, masterData, newOrg, payBill, purchase, sell, type Master, type Org } from "./helpers";
import { reconcile } from "@/server/reports";

let o: Org, m: Master;
beforeAll(async () => {
  o = await newOrg();
  m = await masterData(o);
});

const po = (date: string) => ({ supplierId: m.supplier, currency: "USD", date, lines: [{ productId: m.product, qty: "10", unitPrice: "100" }] });

describe("exchange rate governance", () => {
  test("USD posting is blocked while no approved rate exists", async () => {
    const p = await o.run(o.buyer, "po.create", po("2026-01-05"));
    await o.run(o.boss, "po.approve", { purchaseOrderId: p.id });
    const receive = () => o.run(o.store, "receipt.post", { purchaseOrderId: p.id, warehouseId: m.warehouse, date: "2026-01-05", lines: [{ lineIndex: 0, qty: "10" }] });
    await expect(receive()).rejects.toMatchObject({ code: "RATE_MISSING" });
    await o.run(o.finance, "rate.create", { effectiveDate: "2026-01-05", accountingRate: "50", source: "Test" });
    await expect(receive()).rejects.toMatchObject({ code: "RATE_MISSING" });
    expect(await o.list("stockMovements")).toHaveLength(0);
  });
  test("the person who entered a rate cannot approve it", async () => {
    const r = await o.run(o.cfo, "rate.create", { effectiveDate: "2026-01-05", accountingRate: "50", source: "Test" });
    await expect(o.run(o.cfo, "rate.approve", { rateId: r.id })).rejects.toMatchObject({ code: "SELF_APPROVAL" });
  });
  test("a user without permission cannot create or approve a rate", async () => {
    await expect(o.run(o.sales, "rate.create", { effectiveDate: "2026-01-05", accountingRate: "50", source: "x" })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    const r = await o.run(o.finance, "rate.create", { effectiveDate: "2026-01-06", accountingRate: "50", source: "Test" });
    await expect(o.run(o.store, "rate.approve", { rateId: r.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  test("an approved rate cannot be decided again", async () => {
    const id = await o.approveRate("2026-01-10", "50");
    await expect(o.run(o.cfo, "rate.reject", { rateId: id, reason: "changed my mind" })).rejects.toMatchObject({ code: "RATE_DECIDED" });
  });
  test("a later rate does not change a posted bill", async () => {
    const p = await purchase(o, m, { date: "2026-01-10", qty: "10", price: "100", billNo: "HIST-1" });
    const before = await o.doc(`vendorBills/${p.bill}`);
    await o.approveRate("2026-01-10", "61", { effectiveTime: "18:00" });
    expect(await o.doc(`vendorBills/${p.bill}`)).toEqual(before);
    expect(before).toMatchObject({ exchangeRate: "50", totalBaseMinor: 5_000_000 });
  });
});

describe("posting controls", () => {
  test("a retried command with the same key posts once", async () => {
    const key = randomUUID();
    const input = { date: "2026-01-12", memo: "Retry", lines: [{ accountCode: "6200", debit: "10", credit: "0" }, { accountCode: "2150", debit: "0", credit: "10" }] };
    const before = (await o.list("journalEntries")).length;
    const results = await Promise.all([o.run(o.finance, "journal.post", input, key), o.run(o.finance, "journal.post", input, key), o.run(o.finance, "journal.post", input, key)]);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await o.list("journalEntries")).toHaveLength(before + 1);
  });
  test("reusing a key for different content is refused", async () => {
    const key = randomUUID();
    await o.run(o.store, "warehouse.create", { name: "A", type: "showroom" }, key);
    await expect(o.run(o.store, "warehouse.create", { name: "B", type: "showroom" }, key)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  test("a closed period refuses postings", async () => {
    await o.run(o.cfo, "period.close", { period: "2026-11" });
    await expect(o.run(o.finance, "journal.post", { date: "2026-11-05", memo: "x", lines: [{ accountCode: "6200", debit: "10", credit: "0" }, { accountCode: "2150", debit: "0", credit: "10" }] })).rejects.toMatchObject({ code: "PERIOD_CLOSED" });
  });
  test("a closed period can be opened again", async () => {
    await o.run(o.cfo, "period.close", { period: "2026-10" });
    await o.run(o.cfo, "period.open", { period: "2026-10" });
    expect(await o.doc("fiscalPeriods/2026-10")).toMatchObject({ status: "open", changedBy: "cfo" });
  });
  test("revising a quotation clears what the new version leaves out and keeps the old version", async () => {
    const content = { customerId: m.customer, currency: "EGP", date: "2026-06-01", validUntil: "2026-12-31", lines: [{ productId: m.product, qty: "1", unitPrice: "100" }] };
    const q = await o.run(o.sales, "quotation.create", { ...content, notes: "Old promise" });
    await o.run(o.sales, "quotation.revise", { quotationId: q.id, content: { ...content, warranty: "2 years" } });
    const now = await o.doc(`quotations/${q.id}`);
    expect(now).toMatchObject({ version: 2, warranty: "2 years" });
    expect(now).not.toHaveProperty("notes");
    expect((await o.list("quotationVersions")).filter((v) => v.quotationId === q.id)).toEqual([expect.objectContaining({ version: 1, notes: "Old promise" })]);
  });
  test("a manual journal cannot touch customer, supplier or stock control accounts", async () => {
    for (const accountCode of ["1150", "2120", "1170"])
      await expect(o.run(o.finance, "journal.post", { date: "2026-01-12", memo: "x", lines: [{ accountCode, debit: "10", credit: "0" }, { accountCode: "2150", debit: "0", credit: "10" }] })).rejects.toMatchObject({ code: "CONTROL_ACCOUNT" });
  });
  test("a warehouse user cannot post journals", async () =>
    expect(o.run(o.store, "journal.post", { date: "2026-01-12", memo: "x", lines: [] })).rejects.toMatchObject({ code: "FORBIDDEN" }));
  test("the same supplier invoice number is refused twice", async () => {
    const p = await o.run(o.buyer, "po.create", po("2026-01-10"));
    await o.run(o.boss, "po.approve", { purchaseOrderId: p.id });
    await o.run(o.store, "receipt.post", { purchaseOrderId: p.id, warehouseId: m.warehouse, date: "2026-01-10", lines: [{ lineIndex: 0, qty: "10" }] });
    const bill = (supplierInvoiceNo: string, qty: string, unitPrice: string) =>
      o.run(o.finance, "bill.post", { purchaseOrderId: p.id, supplierInvoiceNo, date: "2026-01-10", lines: [{ lineIndex: 0, qty, unitPrice }] });
    await expect(bill(" hist-1 ", "10", "100")).rejects.toMatchObject({ code: "DUPLICATE_BILL" });
    await expect(bill("M-1", "11", "100")).rejects.toMatchObject({ code: "MATCH_QUANTITY" });
    await expect(bill("M-1", "10", "101")).rejects.toMatchObject({ code: "MATCH_PRICE" });
  });
  test("two deliveries racing for the last units cannot oversell", async () => {
    const [a, b] = await Promise.all([1, 2].map(() => o.run(o.sales, "order.create", { customerId: m.customer, currency: "EGP", date: "2026-01-13", lines: [{ productId: m.product, qty: "15", unitPrice: "9000" }] })));
    await o.run(o.sales, "order.confirm", { salesOrderId: a!.id, warehouseId: m.warehouse });
    await o.run(o.sales, "order.confirm", { salesOrderId: b!.id, warehouseId: m.warehouse });
    const deliver = (id: string) => o.run(o.store, "delivery.post", { salesOrderId: id, date: "2026-01-13", lines: [{ lineIndex: 0, qty: "15" }] });
    const r = await Promise.allSettled([deliver(a!.id), deliver(b!.id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "STOCK_INSUFFICIENT" });
    expect((await o.doc(`stockValuations/${m.product}`))!.qtyMilli).toBe(5_000);
  });
  test("stock reserved for one customer, or lying in another warehouse, cannot be delivered to someone else", async () => {
    // The last 5 units are reserved for the order that lost the race above.
    const attempt = async (warehouseId: string) => {
      const so = await o.run(o.sales, "order.create", { customerId: m.customer, currency: "EGP", date: "2026-01-13", lines: [{ productId: m.product, qty: "2", unitPrice: "9000" }] });
      await o.run(o.sales, "order.confirm", { salesOrderId: so.id, warehouseId });
      return o.run(o.store, "delivery.post", { salesOrderId: so.id, date: "2026-01-13", lines: [{ lineIndex: 0, qty: "2" }] });
    };
    const showroom = await o.run(o.store, "warehouse.create", { name: "Showroom", type: "showroom" });
    await expect(attempt(m.warehouse)).rejects.toMatchObject({ code: "STOCK_INSUFFICIENT" });
    await expect(attempt(showroom.id)).rejects.toMatchObject({ code: "STOCK_INSUFFICIENT" });
    await expect(o.run(o.store, "stock.transfer", { productId: m.product, fromWarehouseId: m.warehouse, toWarehouseId: showroom.id, date: "2026-01-13", qty: "2" })).rejects.toMatchObject({ code: "STOCK_INSUFFICIENT" });
  });
  test("an order below the minimum margin needs a manager's authority", async () => {
    const rep = actor(o.orgId, "rep", "sales_executive");
    const so = await o.run(rep, "order.create", { customerId: m.customer, currency: "EGP", date: "2026-01-13", lines: [{ productId: m.product, qty: "1", unitPrice: "5001" }] });
    await expect(o.run(rep, "order.confirm", { salesOrderId: so.id, warehouseId: m.warehouse })).rejects.toMatchObject({ code: "MARGIN_TOO_LOW" });
  });
  test("a bank account cannot be overdrawn", async () =>
    expect(o.run(o.finance, "treasury.expense", { treasuryAccountId: m.egpBank, date: "2026-01-14", expenseAccount: "6200", amount: "99999999", memo: "too much" })).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" }));
  test("the books still reconcile after all of this", async () => expect((await reconcile(o.orgId)).differences).toEqual([]));
});

describe("settlements across currencies", () => {
  let x: Org, n: Master;
  beforeAll(async () => {
    x = await newOrg();
    n = await masterData(x);
    await x.approveRate("2026-03-01", "50");
  });
  test("partial payments at several rates realise the right loss and clear the balance", async () => {
    const { bill } = await purchase(x, n, { date: "2026-03-01", qty: "3", price: "111.11", billNo: "P-1" }); // USD 333.33 = 16,666.50 EGP
    await x.approveRate("2026-03-10", "51");
    await payBill(x, { account: n.egpBank, date: "2026-03-10", amount: "5100", bill, applied: "100" });
    await x.approveRate("2026-03-20", "53");
    await payBill(x, { account: n.egpBank, date: "2026-03-20", amount: "12366.49", bill, applied: "233.33" });
    expect(await x.doc(`vendorBills/${bill}`)).toMatchObject({ outstandingMinor: 0, outstandingBaseMinor: 0, paymentStatus: "paid" });
    const fx = (await x.list("journalLines")).filter((l) => l.accountCode === "7210").reduce((s, l) => s + l.debitMinor - l.creditMinor, 0);
    expect(fx).toBe(510_000 + 1_236_649 - 1_666_650);
  });
  test("a USD invoice can be collected in EGP with a gain", async () => {
    await purchase(x, n, { date: "2026-03-01", qty: "10", price: "100", billNo: "P-2" });
    const { invoice } = await sell(x, n, { date: "2026-03-01", qty: "5", price: "1000", currency: "USD" });
    const pay = await x.run<{ fxGainMinor: number }>(x.finance, "payment.create", { direction: "in", treasuryAccountId: n.egpBank, date: "2026-03-20", amount: "265000", allocations: [{ documentId: invoice, amount: "5000" }] });
    expect(pay.fxGainMinor).toBe(1_500_000);
  });
  test("a settlement far from the approved rate is refused as a likely typing error", async () => {
    const { invoice } = await sell(x, n, { date: "2026-03-20", qty: "1", price: "1000", currency: "USD" });
    await expect(x.run(x.finance, "payment.create", { direction: "in", treasuryAccountId: n.egpBank, date: "2026-03-20", amount: "530", allocations: [{ documentId: invoice, amount: "1000" }] })).rejects.toMatchObject({ code: "RATE_DEVIATION" });
  });
  test("two payments racing for the same bill cannot overpay it", async () => {
    const { bill } = await purchase(x, n, { date: "2026-03-20", qty: "1", price: "100", billNo: "P-3" });
    const make = () => x.run(x.finance, "payment.create", { direction: "out", treasuryAccountId: n.egpBank, date: "2026-03-20", amount: "5300", allocations: [{ documentId: bill, amount: "100" }] });
    const [p, q] = [await make(), await make()];
    const r = await Promise.allSettled([p, q].map((y) => x.run(x.cfo, "payment.approve", { paymentId: y.id })));
    expect(r.filter((y) => y.status === "fulfilled")).toHaveLength(1);
    expect((r.find((y) => y.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "OVER_SETTLEMENT" });
  });
  test("reversing a payment restores the open balance", async () => {
    const { bill } = await purchase(x, n, { date: "2026-03-20", qty: "1", price: "100", billNo: "P-4" });
    const id = await payBill(x, { account: n.egpBank, date: "2026-03-20", amount: "5300", bill, applied: "100" });
    await x.run(x.cfo, "payment.reverse", { paymentId: id, date: "2026-03-21", reason: "Wrong bank" });
    expect(await x.doc(`vendorBills/${bill}`)).toMatchObject({ outstandingMinor: 10_000, outstandingBaseMinor: 530_000, paymentStatus: "unpaid" });
    await expect(x.run(x.cfo, "payment.reverse", { paymentId: id, date: "2026-03-21", reason: "again" })).rejects.toMatchObject({ code: "ALREADY_REVERSED" });
  });
  test("reversing an unpaid invoice clears the receivable and allows invoicing again", async () => {
    const s = await sell(x, n, { date: "2026-03-20", qty: "1", price: "1000", currency: "USD" });
    await x.run(x.cfo, "invoice.reverse", { invoiceId: s.invoice, date: "2026-03-21", reason: "Wrong price" });
    expect(await x.doc(`invoices/${s.invoice}`)).toMatchObject({ documentStatus: "reversed", outstandingMinor: 0 });
    await x.run(x.finance, "invoice.post", { salesOrderId: s.so, date: "2026-03-21", lines: [{ lineIndex: 0, qty: "1" }] });
  });
  test("buying USD records bank, fee and conversion difference", async () => {
    const t = await x.run<{ fxGainMinor: number }>(x.finance, "treasury.transfer", { fromAccountId: n.egpBank, toAccountId: n.usdBank, date: "2026-03-21", fromAmount: "53500", toAmount: "1000", fee: "100" });
    expect(t.fxGainMinor).toBe(-50_000);
    expect(await x.doc(`treasuryBalances/${n.usdBank}`)).toMatchObject({ originalMinor: 100_000, baseMinor: 5_300_000 });
  });
  test("the books reconcile", async () => expect((await reconcile(x.orgId)).differences).toEqual([]));
});
