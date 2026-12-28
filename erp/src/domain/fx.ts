import { DomainError } from "./errors";
import { proportion, toBase } from "./money";

export interface RateCandidate {
  id: string;
  /** YYYY-MM-DD, Africa/Cairo */
  effectiveDate: string;
  /** HH:MM */
  effectiveTime: string;
  accountingRate: string;
  status: "pending" | "approved" | "rejected";
  kind: "accounting" | "commercial";
}

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Latest approved accounting rate on or before `date`. Never guesses: missing or stale rates block posting. */
export function selectRate<T extends RateCandidate>(rates: T[], date: string, maxAgeDays: number): T & { ageDays: number } {
  const best = rates
    .filter((r) => r.status === "approved" && r.kind === "accounting" && r.effectiveDate <= date)
    .sort((a, b) => `${b.effectiveDate} ${b.effectiveTime} ${b.id}`.localeCompare(`${a.effectiveDate} ${a.effectiveTime} ${a.id}`))[0];
  if (!best) throw new DomainError("RATE_MISSING", `There is no approved USD accounting rate for ${date}. Add and approve one first.`);
  const ageDays = daysBetween(best.effectiveDate, date);
  if (ageDays > maxAgeDays)
    throw new DomainError("RATE_STALE", `The latest approved rate (${best.effectiveDate}) is stale for ${date}. Add and approve a newer one.`);
  return { ...best, ageDays };
}

/** Settles part of an open item. `settlementBaseMinor` is the EGP value of the cash that moved. */
export function settle(input: {
  side: "receivable" | "payable";
  doc: { outstandingMinor: number; outstandingBaseMinor: number };
  amountMinor: number;
  settlementBaseMinor: number;
}): { carryingMinor: number; fxGainMinor: number } {
  const { side, doc, amountMinor, settlementBaseMinor } = input;
  if (amountMinor <= 0 || amountMinor > doc.outstandingMinor)
    throw new DomainError("OVER_SETTLEMENT", "The amount is more than the outstanding balance of the document");
  const carryingMinor = proportion(doc.outstandingBaseMinor, amountMinor, doc.outstandingMinor);
  const diff = settlementBaseMinor - carryingMinor;
  const fxGainMinor = side === "receivable" ? diff : -diff;
  return { carryingMinor, fxGainMinor: fxGainMinor === 0 ? 0 : fxGainMinor };
}

/** Signed EGP adjustment (positive = debit) that brings a USD monetary balance to the closing rate. */
export const revalue = (balance: { originalMinor: number; baseMinor: number }, closingRate: string): number =>
  toBase(balance.originalMinor, "USD", closingRate) - balance.baseMinor;
