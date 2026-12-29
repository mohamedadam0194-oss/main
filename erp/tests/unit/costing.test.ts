import { describe, expect, test } from "vitest";
import { issueCost, landedCostSplit, priceFor, margin, simulateRate } from "@/domain/costing";

describe("weighted average issue cost", () => {
  test("40 of 100 units at 550,000 EGP cost 220,000", () => expect(issueCost({ qtyMilli: 100_000, valueMinor: 55_000_000 }, 40_000)).toBe(22_000_000));
  test("the last unit takes the whole remaining value", () => expect(issueCost({ qtyMilli: 1000, valueMinor: 333 }, 1000)).toBe(333));
  test("refuses negative inventory", () => expect(() => issueCost({ qtyMilli: 1000, valueMinor: 100 }, 1001)).toThrow(/stock/i));
});

describe("late landed cost", () => {
  test("stays in inventory while everything is on hand", () => expect(landedCostSplit(5_000_000, 100_000, 100_000)).toEqual({ inventoryMinor: 5_000_000, cogsMinor: 0 }));
  test("goes to cost of sales for units already issued", () => expect(landedCostSplit(5_000_000, 100_000, 60_000)).toEqual({ inventoryMinor: 3_000_000, cogsMinor: 2_000_000 }));
});

describe("pricing", () => {
  const p = { landedCostMinor: 550_000, replacementCostUsdMinor: 10_000 };
  test("target margin divides cost by one minus margin", () =>
    expect(priceFor({ method: "target_margin", targetMarginBps: 3125 }, p, "50")).toEqual({ egpMinor: 800_000, usdMinor: 16_000 }));
  test("cost plus applies markup", () => expect(priceFor({ method: "cost_plus", markupBps: 2000 }, p, "50").egpMinor).toBe(660_000));
  test("fixed EGP ignores the rate for EGP", () => expect(priceFor({ method: "fixed_egp", priceMinor: 800_000 }, p, "60").egpMinor).toBe(800_000));
  test("USD-linked follows the rate", () => expect(priceFor({ method: "usd_linked", priceMinor: 16_000 }, p, "52")).toEqual({ egpMinor: 832_000, usdMinor: 16_000 }));
  test("margin is reported in basis points", () => expect(margin(32_000_000, 22_000_000)).toEqual({ profitMinor: 10_000_000, marginBps: 3125 }));
  test("a 100% target margin is refused", () => expect(() => priceFor({ method: "target_margin", targetMarginBps: 10000 }, p, "50")).toThrow(/margin/i));
});

describe("simulateRate", () => {
  test("a 10% rise raises EGP cost of USD commitments and the value of net USD exposure", () =>
    expect(simulateRate({ rate: "50", changeBps: 1000, netUsdMinor: -1_000_000, commitmentsUsdMinor: 200_000 })).toEqual({ rate: "55", exposureImpactMinor: -5_000_000, commitmentImpactMinor: 1_000_000 }));
});
