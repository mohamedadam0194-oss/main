import { DomainError } from "./errors";
import { assertMinor, BASE_CURRENCY, type CurrencyCode } from "./money";

export interface JournalLineDraft {
  accountCode: string;
  /** EGP */
  debitMinor: number;
  /** EGP */
  creditMinor: number;
  currency: CurrencyCode;
  /** Signed amount in `currency`: debit positive, credit negative. Zero for base-only FX adjustments. */
  originalMinor: number;
  exchangeRate: string;
  treasuryAccountId?: string;
  partyType?: "customer" | "supplier";
  partyId?: string;
  productId?: string;
  memo?: string;
}

type LineExtra = Partial<Omit<JournalLineDraft, "accountCode" | "debitMinor" | "creditMinor">>;

/** Builds a line from a signed EGP amount: positive debits, negative credits. */
export function signedLine(accountCode: string, baseMinor: number, extra: LineExtra = {}): JournalLineDraft {
  return {
    accountCode,
    debitMinor: Math.max(baseMinor, 0),
    creditMinor: Math.max(-baseMinor, 0),
    currency: BASE_CURRENCY,
    originalMinor: baseMinor,
    exchangeRate: "1",
    ...extra,
  };
}

export function validateJournal(lines: JournalLineDraft[]): { totalMinor: number } {
  if (lines.length < 2) throw new DomainError("JOURNAL_LINES", "A journal entry needs at least two lines");
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    assertMinor(l.debitMinor);
    assertMinor(l.creditMinor);
    assertMinor(l.originalMinor);
    if (l.debitMinor < 0 || l.creditMinor < 0) throw new DomainError("JOURNAL_NEGATIVE", "Debits and credits cannot be negative");
    if (l.debitMinor > 0 && l.creditMinor > 0) throw new DomainError("JOURNAL_SIDE", "A line can only have one side");
    const base = l.debitMinor - l.creditMinor;
    if (l.currency === BASE_CURRENCY && l.originalMinor !== base)
      throw new DomainError("JOURNAL_ORIGINAL", "The original amount of an EGP line must equal its EGP amount");
    if (l.originalMinor !== 0 && base !== 0 && Math.sign(l.originalMinor) !== Math.sign(base))
      throw new DomainError("JOURNAL_SIGN", "The original amount must have the same sign as the EGP amount");
    debit = assertMinor(debit + l.debitMinor);
    credit = assertMinor(credit + l.creditMinor);
  }
  if (debit !== credit) throw new DomainError("JOURNAL_UNBALANCED", "The journal entry does not balance in EGP");
  if (debit === 0) throw new DomainError("JOURNAL_LINES", "The journal entry has no amounts");
  return { totalMinor: debit };
}

export const reverseLines = (lines: JournalLineDraft[]): JournalLineDraft[] =>
  lines.map((l) => ({ ...l, debitMinor: l.creditMinor, creditMinor: l.debitMinor, originalMinor: l.originalMinor === 0 ? 0 : -l.originalMinor }));
