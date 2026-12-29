import { beforeAll, describe, expect, test } from "vitest";
import { masterData, newOrg, payBill, purchase, type Master, type Org } from "./helpers";
import { balanceSheet, exposure, profitAndLoss, reconcile, usdManagementView } from "@/server/reports";

describe("month-end revaluation", () => {
  let o: Org, m: Master, bill: string, run: { id: string; adjustments: { accountCode: string; adjustmentMinor: number }[] };
  beforeAll(async () => {
    o = await newOrg();
    m = await masterData(o);
    await o.approveRate("2026-01-01", "50");
    ({ bill } = await purchase(o, m, { date: "2026-01-01", qty: "100", price: "100", billNo: "R-1" }));
    await o.run(o.finance, "treasury.transfer", { fromAccountId: m.egpBank, toAccountId: m.usdBank, date: "2026-01-01", fromAmount: "100000", toAmount: "2000" });
    await o.approveRate("2026-01-31", "52");
    run = await o.run(o.finance, "revaluation.prepare", { date: "2026-01-31" });
  });

  test("the preview posts nothing", async () => {
    expect(run.adjustments).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountCode: "2120", adjustmentMinor: -2_000_000 }),
      expect.objectContaining({ accountCode: "1140", adjustmentMinor: 400_000 }),
    ]));
    expect((await o.list("journalLines")).some((l) => l.accountCode === "7220")).toBe(false);
  });
  test("the preparer cannot post it", async () => {
    await expect(o.run({ ...o.cfo, uid: o.finance.uid }, "revaluation.post", { revaluationId: run.id })).rejects.toMatchObject({ code: "SELF_APPROVAL" });
  });
  test("posting recognises unrealised differences at month end and leaves stock at cost", async () => {
    await o.run(o.cfo, "revaluation.post", { revaluationId: run.id });
    const jan = await profitAndLoss(o.orgId, "2026-01-01", "2026-01-31");
    expect(jan.accounts.find((a) => a.code === "7220")).toMatchObject({ balanceMinor: 2_000_000 });
    expect(jan.accounts.find((a) => a.code === "7120")).toMatchObject({ balanceMinor: 400_000 });
    expect(await o.doc(`stockValuations/${m.product}`)).toMatchObject({ valueMinor: 50_000_000 });
    const bs = await balanceSheet(o.orgId, "2026-01-31");
    expect(bs.accounts.find((a) => a.code === "2120")).toMatchObject({ balanceMinor: 52_000_000 });
  });
  test("it cannot be posted twice", async () =>
    expect(o.run(o.cfo, "revaluation.post", { revaluationId: run.id })).rejects.toMatchObject({ code: "ALREADY_POSTED" }));
  test("the next-day reversal means settlement realises the full difference once", async () => {
    await o.approveRate("2026-02-05", "53");
    await payBill(o, { account: m.egpBank, date: "2026-02-05", amount: "530000", bill, applied: "10000" });
    const all = await profitAndLoss(o.orgId, "2026-01-01", "2026-02-28");
    expect(all.accounts.find((a) => a.code === "7210")).toMatchObject({ balanceMinor: 3_000_000 });
    expect(all.accounts.find((a) => a.code === "7220")?.balanceMinor ?? 0).toBe(0);
  });
  test("exposure nets USD cash, receivables and payables", async () =>
    expect(await exposure(o.orgId)).toMatchObject({ cashAndBankMinor: 200_000, receivablesMinor: 0, payablesMinor: 0, netMonetaryMinor: 200_000 }));
  test("the USD view translates at dated rates, balances, and shows the translation difference", async () => {
    const v = await usdManagementView(o.orgId, "2026-01-01", "2026-02-05");
    expect(v.closingRate).toMatchObject({ accountingRate: "53" });
    expect(v.assetsMinor).toBe(v.liabilitiesMinor + v.equityMinor + v.netProfitMinor + v.translationDifferenceMinor);
    expect(v.translationDifferenceMinor).not.toBe(0);
  });
  test("the books reconcile", async () => expect((await reconcile(o.orgId)).differences).toEqual([]));
});
