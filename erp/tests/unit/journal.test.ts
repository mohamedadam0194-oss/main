import { describe, expect, test } from "vitest";
import { validateJournal, reverseLines, type JournalLineDraft } from "@/domain/journal";

const line = (accountCode: string, debit: number, credit: number, extra: Partial<JournalLineDraft> = {}): JournalLineDraft => ({
  accountCode, debitMinor: debit, creditMinor: credit, currency: "EGP", originalMinor: debit - credit, exchangeRate: "1", ...extra,
});

describe("validateJournal", () => {
  test("accepts a balanced entry", () => expect(validateJournal([line("1130", 100, 0), line("3100", 0, 100)])).toEqual({ totalMinor: 100 }));
  test("rejects an entry that does not balance in EGP", () =>
    expect(() => validateJournal([line("1130", 100, 0), line("3100", 0, 99)])).toThrow(/balance/i));
  test("rejects a single line", () => expect(() => validateJournal([line("1130", 0, 0)])).toThrow());
  test("rejects a line with both sides", () => expect(() => validateJournal([line("1130", 5, 5), line("3100", 0, 0)])).toThrow(/side/i));
  test("rejects negative sides", () => expect(() => validateJournal([line("1130", -5, 0), line("3100", 0, -5)])).toThrow(/negative/i));
  test("rejects unsafe integers", () => expect(() => validateJournal([line("1130", 1.5, 0), line("3100", 0, 1.5)])).toThrow(/integer/i));
  test("rejects an EGP line whose original amount differs from its base amount", () =>
    expect(() => validateJournal([line("1130", 100, 0, { originalMinor: 90 }), line("3100", 0, 100)])).toThrow(/original/i));
  test("rejects a foreign original with the opposite sign to its base", () =>
    expect(() => validateJournal([line("1140", 100, 0, { currency: "USD", originalMinor: -2, exchangeRate: "50" }), line("3100", 0, 100)])).toThrow(/sign/i));
  test("allows a base-only adjustment on a USD line", () =>
    expect(validateJournal([line("1140", 100, 0, { currency: "USD", originalMinor: 0, exchangeRate: "52" }), line("7120", 0, 100)]).totalMinor).toBe(100));
});

test("reverseLines swaps sides and negates the original amount", () => {
  const [r] = reverseLines([line("1140", 5000, 0, { currency: "USD", originalMinor: 100, exchangeRate: "50" })]);
  expect(r).toMatchObject({ debitMinor: 0, creditMinor: 5000, originalMinor: -100, exchangeRate: "50" });
});
