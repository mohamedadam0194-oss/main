import Decimal from "decimal.js";
import { DomainError } from "./errors";

/**
 * Money is an integer number of minor units (piastres / cents).
 * Rates are decimal strings quoted as "1 USD = X EGP", at most 8 decimals.
 * Quantities are integer thousandths. Rounding is half away from zero, once per document line.
 */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const CURRENCIES = ["EGP", "USD"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];
export const BASE_CURRENCY: CurrencyCode = "EGP";

function toSafeInteger(value: Decimal): number {
  const n = value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  if (!Number.isSafeInteger(n)) throw new DomainError("AMOUNT_RANGE", "Amount is outside the supported range");
  return n === 0 ? 0 : n;
}

export function assertMinor(n: number): number {
  if (!Number.isSafeInteger(n)) throw new DomainError("AMOUNT_INTEGER", "Amounts must be safe integer minor units");
  return n;
}

function parseScaled(input: string, decimals: number, code: string, label: string): Decimal {
  const s = input.trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new DomainError(code, `Enter a valid ${label}`);
  const d = new D(s);
  if (d.decimalPlaces() > decimals) throw new DomainError(code, `The ${label} allows at most ${decimals} decimal places`);
  return d;
}

export const parseMoney = (input: string): number => toSafeInteger(parseScaled(input, 2, "AMOUNT_INVALID", "amount").times(100));

export function parseQty(input: string): number {
  const q = toSafeInteger(parseScaled(input, 3, "QTY_INVALID", "quantity").times(1000));
  if (q <= 0) throw new DomainError("QTY_INVALID", "The quantity must be greater than zero");
  return q;
}

export function parseRate(input: string): string {
  const d = parseScaled(input, 8, "RATE_INVALID", "exchange rate");
  if (d.lte(0)) throw new DomainError("RATE_INVALID", "The exchange rate must be greater than zero");
  return d.toFixed();
}

function rateFor(currency: CurrencyCode, rate: string): Decimal {
  const r = new D(parseRate(rate));
  if (currency === BASE_CURRENCY && !r.eq(1)) throw new DomainError("RATE_INVALID", "EGP amounts must use an exchange rate of 1");
  return r;
}

export const toBase = (minor: number, currency: CurrencyCode, rate: string): number =>
  toSafeInteger(new D(assertMinor(minor)).times(rateFor(currency, rate)));

export const fromBase = (baseMinor: number, currency: CurrencyCode, rate: string): number =>
  toSafeInteger(new D(assertMinor(baseMinor)).div(rateFor(currency, rate)));

/** EGP per USD actually obtained, rounded to 8 decimals. */
export const impliedRate = (egpMinor: number, usdMinor: number): string => {
  if (usdMinor === 0) throw new DomainError("RATE_INVALID", "Cannot derive a rate from a zero USD amount");
  return new D(egpMinor).div(usdMinor).toDecimalPlaces(8).toFixed();
};

/** Difference between two rates in basis points of the reference rate. */
export const rateDeviationBps = (rate: string, reference: string): number =>
  new D(rate).minus(reference).abs().div(reference).times(10_000).toNumber();

export const scaleRate = (rate: string, changeBps: number): string =>
  new D(rate).times(new D(10_000 + changeBps)).div(10_000).toDecimalPlaces(8).toFixed();

export const lineTotal = (qtyMilli: number, unitMinor: number): number =>
  toSafeInteger(new D(assertMinor(qtyMilli)).times(assertMinor(unitMinor)).div(1000));

export const applyBps = (minor: number, bps: number): number => toSafeInteger(new D(assertMinor(minor)).times(bps).div(10_000));

/** total × part / whole; taking the whole always returns the exact total. */
export function proportion(total: number, part: number, whole: number): number {
  if (part === whole) return total;
  return toSafeInteger(new D(assertMinor(total)).times(part).div(whole));
}

/** Largest-remainder split: the shares always add up to `total`. */
export function allocate(total: number, weights: number[]): number[] {
  assertMinor(total);
  const sum = weights.reduce((a, w) => a.plus(w), new D(0));
  if (sum.lte(0) || weights.some((w) => w < 0)) throw new DomainError("ALLOCATION_WEIGHTS", "Allocation weights must be positive");
  const sign = total < 0 ? -1 : 1;
  const exact = weights.map((w) => new D(Math.abs(total)).times(w).div(sum));
  const shares = exact.map((e) => e.floor().toNumber());
  let left = Math.abs(total) - shares.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e.minus(e.floor()) })).sort((a, b) => b.r.cmp(a.r) || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) shares[order[k]!.i]! += 1;
  return shares.map((s) => (s === 0 ? 0 : s * sign));
}

export function formatMoney(minor: number, currency: CurrencyCode): string {
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${minor < 0 ? "-" : ""}${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/** Plain decimal text for input fields and exports. */
export const minorToDecimal = (minor: number): string => new D(minor).div(100).toFixed(2);
export const formatQty = (milli: number): string => new D(milli).div(1000).toFixed();
