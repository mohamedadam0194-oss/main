import { describe, expect, test } from "vitest";
import { allocate, formatMoney, parseMoney, proportion, toBase, fromBase, parseRate, parseQty, lineTotal, impliedRate } from "@/domain/money";

describe("parseMoney", () => {
  test("turns a decimal string into integer minor units", () => expect(parseMoney("1234.56")).toBe(123456));
  test("does not suffer from floating point error", () => expect(parseMoney("1.15")).toBe(115));
  test("rejects more than two decimals", () => expect(() => parseMoney("1.005")).toThrow(/decimal/i));
  test("rejects text", () => expect(() => parseMoney("abc")).toThrow(/amount/i));
  test("rejects amounts beyond the safe integer limit", () => expect(() => parseMoney("90071992547409.92")).toThrow(/range/i));
});

describe("currency conversion", () => {
  test("USD to EGP multiplies by the rate", () => expect(toBase(1_000_000, "USD", "50")).toBe(50_000_000));
  test("EGP converts at exactly 1", () => expect(toBase(12345, "EGP", "1")).toBe(12345));
  test("refuses an EGP amount with a rate other than 1", () => expect(() => toBase(100, "EGP", "50")).toThrow(/rate/i));
  test("EGP to USD divides by the rate", () => expect(fromBase(52_000_000, "USD", "52")).toBe(1_000_000));
  test("rounds half away from zero", () => {
    expect(toBase(1, "USD", "50.5")).toBe(51);
    expect(toBase(-1, "USD", "50.5")).toBe(-51);
  });
  test("uses all 8 decimals of the rate", () => expect(toBase(100_000_000, "USD", "50.12345678")).toBe(5_012_345_678));
  test("refuses results beyond the safe integer limit", () => expect(() => toBase(9_000_000_000_000_00, "USD", "50")).toThrow(/range/i));
});

describe("parseRate", () => {
  test.each(["0", "-1", "abc", "50.123456789", ""])("rejects %s", (r) => expect(() => parseRate(r)).toThrow(/rate/i));
  test("normalises trailing zeros", () => expect(parseRate("50.2500")).toBe("50.25"));
});

test("impliedRate is EGP per USD", () => expect(impliedRate(52_000_000, 1_000_000)).toBe("52"));

describe("quantities", () => {
  test("are stored in thousandths", () => expect(parseQty("2.5")).toBe(2500));
  test("reject a fourth decimal", () => expect(() => parseQty("1.0001")).toThrow(/quantity/i));
  test("reject zero", () => expect(() => parseQty("0")).toThrow(/quantity/i));
  test("lineTotal multiplies quantity by unit price", () => expect(lineTotal(2500, 1010)).toBe(2525));
});

describe("allocate", () => {
  test("always sums to the total", () => expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]));
  test("follows weights", () => expect(allocate(5_000_000, [3, 1])).toEqual([3_750_000, 1_250_000]));
  test("handles negatives", () => expect(allocate(-100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(-100));
  test("rejects weights that sum to zero", () => expect(() => allocate(100, [0, 0])).toThrow(/weight/i));
});

describe("proportion", () => {
  test("clears the remainder when the whole is taken", () => expect(proportion(100, 3, 3)).toBe(100));
  test("rounds a part", () => expect(proportion(100, 1, 3)).toBe(33));
});

test("formatMoney always names the currency", () => {
  expect(formatMoney(12_500_000, "EGP")).toBe("EGP 125,000.00");
  expect(formatMoney(-250_050, "USD")).toBe("USD -2,500.50");
});
