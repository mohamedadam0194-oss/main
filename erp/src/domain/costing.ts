import Decimal from "decimal.js";
import { DomainError } from "./errors";
import { applyBps, fromBase, proportion, scaleRate, toBase } from "./money";

/** Moving weighted average: value leaves in proportion to quantity; the last unit takes what is left. */
export function issueCost(stock: { qtyMilli: number; valueMinor: number }, qtyMilli: number): number {
  if (qtyMilli > stock.qtyMilli) throw new DomainError("STOCK_INSUFFICIENT", "There is not enough stock for this quantity");
  return proportion(stock.valueMinor, qtyMilli, stock.qtyMilli);
}

/** Landed cost that arrives after some units were already issued: their share goes to cost of sales. */
export function landedCostSplit(costMinor: number, receivedMilli: number, onHandMilli: number) {
  const inventoryMinor = proportion(costMinor, Math.min(onHandMilli, receivedMilli), receivedMilli);
  return { inventoryMinor, cogsMinor: costMinor - inventoryMinor };
}

export type PricingRule =
  | { method: "fixed_egp"; priceMinor: number }
  | { method: "fixed_usd"; priceMinor: number }
  | { method: "usd_linked"; priceMinor: number }
  | { method: "cost_plus"; markupBps: number }
  | { method: "target_margin"; targetMarginBps: number };

export function priceFor(
  rule: PricingRule,
  cost: { landedCostMinor: number; replacementCostUsdMinor: number },
  pricingRate: string,
): { egpMinor: number; usdMinor: number } {
  const fromEgp = (egpMinor: number) => ({ egpMinor, usdMinor: fromBase(egpMinor, "USD", pricingRate) });
  switch (rule.method) {
    case "fixed_egp":
      return fromEgp(rule.priceMinor);
    case "fixed_usd":
    case "usd_linked":
      return { egpMinor: toBase(rule.priceMinor, "USD", pricingRate), usdMinor: rule.priceMinor };
    case "cost_plus":
      return fromEgp(cost.landedCostMinor + applyBps(cost.landedCostMinor, rule.markupBps));
    case "target_margin": {
      if (rule.targetMarginBps < 0 || rule.targetMarginBps >= 10_000) throw new DomainError("MARGIN_INVALID", "The target margin must be below 100%");
      return fromEgp(new Decimal(cost.landedCostMinor).times(10_000).div(10_000 - rule.targetMarginBps).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
    }
  }
}

export function margin(revenueMinor: number, costMinor: number): { profitMinor: number; marginBps: number | null } {
  const profitMinor = revenueMinor - costMinor;
  return {
    profitMinor,
    marginBps: revenueMinor === 0 ? null : new Decimal(profitMinor).div(revenueMinor).times(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
  };
}

/** What-if only. Never posts. */
export function simulateRate(input: { rate: string; changeBps: number; netUsdMinor: number; commitmentsUsdMinor: number }) {
  const rate = scaleRate(input.rate, input.changeBps);
  const delta = (usd: number) => toBase(usd, "USD", rate) - toBase(usd, "USD", input.rate);
  return { rate, exposureImpactMinor: delta(input.netUsdMinor), commitmentImpactMinor: delta(input.commitmentsUsdMinor) };
}
