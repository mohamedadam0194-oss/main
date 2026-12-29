import { beforeAll, describe, expect, test } from "vitest";
import { masterData, newOrg, purchase, sell, type Master, type Org } from "./helpers";
import { balanceSheet, profitAndLoss, reconcile } from "@/server/reports";

/** The second reconciliation fixture in CONTEXT.md: partial receipt, then a rate change. */
describe("USD 5,000 invoice, partly collected in EGP, then revalued", () => {
  let o: Org, m: Master, invoice: string;
  const receipt = () => ({ direction: "in", treasuryAccountId: m.egpBank, date: "2026-01-20", amount: "104000", allocations: [{ documentId: invoice, amount: "2000" }] });
  const key = "partial-receipt-0001";
  const account = async (code: string) => (await profitAndLoss(o.orgId, "2026-01-01", "2026-01-31")).accounts.find((a) => a.code === code)?.balanceMinor ?? 0;
  beforeAll(async () => {
    o = await newOrg();
    m = await masterData(o);
    await o.approveRate("2026-01-10", "50");
    await purchase(o, m, { date: "2026-01-10", qty: "1", price: "100", billNo: "P-1", currency: "EGP" });
    ({ invoice } = await sell(o, m, { date: "2026-01-10", qty: "1", price: "5000", currency: "USD" }));
    await o.approveRate("2026-01-20", "52");
    await o.run(o.finance, "payment.create", receipt(), key);
  });

  test("receives EGP 104,000, realises EGP 4,000 and leaves USD 3,000 open at EGP 150,000", async () => {
    expect(await account("7110")).toBe(400_000);
    expect(await o.doc(`invoices/${invoice}`)).toMatchObject({ outstandingMinor: 300_000, outstandingBaseMinor: 15_000_000, paymentStatus: "partially_paid" });
    expect((await o.list("payments"))[0]).toMatchObject({ amount: 10_400_000, currency: "EGP", fxGainMinor: 400_000 });
  });
  test("replaying the receipt posts nothing more", async () => {
    const before = (await o.list("journalEntries")).length;
    await o.run(o.finance, "payment.create", receipt(), key);
    expect((await o.list("journalEntries")).length).toBe(before);
  });
  test("revalued at 51 it is carried at EGP 153,000 with EGP 3,000 unrealised gain, once", async () => {
    await o.approveRate("2026-01-31", "51");
    const run = await o.run(o.finance, "revaluation.prepare", { date: "2026-01-31" });
    await o.run(o.cfo, "revaluation.post", { revaluationId: run.id });
    await expect(o.run(o.cfo, "revaluation.post", { revaluationId: run.id })).rejects.toMatchObject({ code: "ALREADY_POSTED" });
    expect(await account("7120")).toBe(300_000);
    expect((await balanceSheet(o.orgId, "2026-01-31")).accounts.find((a) => a.code === "1160")).toMatchObject({ balanceMinor: 15_300_000 });
    expect((await reconcile(o.orgId)).differences).toEqual([]);
  });
});
