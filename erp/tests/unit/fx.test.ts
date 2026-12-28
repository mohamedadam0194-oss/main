import { describe, expect, test } from "vitest";
import { selectRate, settle, revalue, type RateCandidate } from "@/domain/fx";

const rate = (id: string, d: string, r: string, x: Partial<RateCandidate> = {}): RateCandidate => ({
  id, effectiveDate: d, effectiveTime: "00:00", accountingRate: r, status: "approved", kind: "accounting", ...x,
});

describe("selectRate", () => {
  test("uses the latest approved accounting rate on or before the date", () =>
    expect(selectRate([rate("a", "2026-01-01", "50"), rate("b", "2026-01-03", "51"), rate("c", "2026-01-09", "60")], "2026-01-04", 3)).toMatchObject({ id: "b", ageDays: 1 }));
  test("the later time wins on the same date", () =>
    expect(selectRate([rate("a", "2026-01-01", "50"), rate("b", "2026-01-01", "51", { effectiveTime: "14:00" })], "2026-01-01", 3).id).toBe("b"));
  test("ignores pending and rejected rates", () =>
    expect(() => selectRate([rate("a", "2026-01-01", "50", { status: "pending" }), rate("b", "2026-01-01", "50", { status: "rejected" })], "2026-01-01", 3)).toThrow(/no approved/i));
  test("ignores commercial rates", () =>
    expect(() => selectRate([rate("a", "2026-01-01", "50", { kind: "commercial" })], "2026-01-01", 3)).toThrow(/no approved/i));
  test("never uses a future rate", () => expect(() => selectRate([rate("a", "2026-01-02", "50")], "2026-01-01", 3)).toThrow(/no approved/i));
  test("blocks a stale rate", () => expect(() => selectRate([rate("a", "2026-01-01", "50")], "2026-01-05", 3)).toThrow(/stale/i));
});

describe("settle", () => {
  const doc = { outstandingMinor: 1_000_000, outstandingBaseMinor: 50_000_000 };
  test("supplier paid at a higher rate loses 20,000 EGP", () =>
    expect(settle({ side: "payable", doc, amountMinor: 1_000_000, settlementBaseMinor: 52_000_000 })).toEqual({ carryingMinor: 50_000_000, fxGainMinor: -2_000_000 }));
  test("customer collected at a higher rate gains", () =>
    expect(settle({ side: "receivable", doc: { outstandingMinor: 500_000, outstandingBaseMinor: 25_000_000 }, amountMinor: 500_000, settlementBaseMinor: 26_000_000 })).toEqual({ carryingMinor: 25_000_000, fxGainMinor: 1_000_000 }));
  test("partial settlements relieve the carrying amount exactly once in total", () => {
    let d = { outstandingMinor: 1000, outstandingBaseMinor: 50_001 };
    let total = 0;
    for (const a of [333, 333, 334]) {
      const r = settle({ side: "payable", doc: d, amountMinor: a, settlementBaseMinor: a * 50 });
      total += r.carryingMinor;
      d = { outstandingMinor: d.outstandingMinor - a, outstandingBaseMinor: d.outstandingBaseMinor - r.carryingMinor };
    }
    expect(total).toBe(50_001);
    expect(d).toEqual({ outstandingMinor: 0, outstandingBaseMinor: 0 });
  });
  test("refuses to settle more than is outstanding", () =>
    expect(() => settle({ side: "payable", doc, amountMinor: 1_000_001, settlementBaseMinor: 1 })).toThrow(/outstanding/i));
});

describe("revalue", () => {
  test("a USD asset gains when the rate rises", () => expect(revalue({ originalMinor: 100_000, baseMinor: 5_000_000 }, "52")).toBe(200_000));
  test("a USD liability (credit balance) loses when the rate rises", () => expect(revalue({ originalMinor: -100_000, baseMinor: -5_000_000 }, "52")).toBe(-200_000));
  test("clears an EGP residue left on a zero USD balance", () => expect(revalue({ originalMinor: 0, baseMinor: 700 }, "52")).toBe(-700));
});
