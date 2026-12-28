import "server-only";
import type { Account } from "@/domain/accounts";
import { DomainError } from "@/domain/errors";
import { selectRate, type RateCandidate } from "@/domain/fx";
import { reverseLines, validateJournal, type JournalLineDraft } from "@/domain/journal";
import { assertMinor, type CurrencyCode } from "@/domain/money";
import type { Command } from "./context";

export interface Settings {
  rateMaxAgeDays: number;
  maxSettlementRateDeviationBps: number;
  minMarginBps: number;
}
export const settings = (c: Command) => c.get<Settings>("settings/accounting", "accounting settings");

export interface UsedRate {
  exchangeRate: string;
  exchangeRateId: string;
  exchangeRateDate: string;
  exchangeRateSource: string;
}

/** The rate a posting must use. EGP is always 1; USD needs an approved, fresh accounting rate. */
export async function rateFor(c: Command, currency: CurrencyCode, date: string): Promise<UsedRate> {
  if (currency === "EGP") return { exchangeRate: "1", exchangeRateId: "base", exchangeRateDate: date, exchangeRateSource: "Base currency" };
  const [rates, s] = await Promise.all([
    c.query<RateCandidate & { source: string }>(
      c.col("exchangeRates").where("kind", "==", "accounting").where("status", "==", "approved").where("effectiveDate", "<=", date).orderBy("effectiveDate", "desc").limit(20),
    ),
    settings(c),
  ]);
  const r = selectRate(rates, date, s.rateMaxAgeDays);
  return { exchangeRate: r.accountingRate, exchangeRateId: r.id, exchangeRateDate: r.effectiveDate, exchangeRateSource: r.source };
}

export interface JournalInput {
  date: string;
  memo: string;
  sourceType: string;
  sourceId: string;
  lines: JournalLineDraft[];
  reversalOf?: string;
  /** Only the automatic next-day reversal of a revaluation may be dated ahead. */
  allowFuture?: boolean;
}

export async function assertPostingDate(c: Command, date: string, allowFuture = false) {
  if (!allowFuture && date > c.today) throw new DomainError("FUTURE_DATE", "The posting date cannot be in the future");
  const period = await c.find<{ status: string }>(`fiscalPeriods/${date.slice(0, 7)}`);
  if (!period) throw new DomainError("PERIOD_MISSING", `The fiscal period ${date.slice(0, 7)} has not been opened`);
  if (period.status !== "open") throw new DomainError("PERIOD_CLOSED", `The fiscal period ${date.slice(0, 7)} is closed`);
}

const accum = (a: number | undefined, b: number) => assertMinor((a ?? 0) + b);

/** The only place that writes the ledger. Balances of banks, customers and suppliers are updated from the same lines. */
export async function postJournal(c: Command, input: JournalInput): Promise<{ id: string; number: string }> {
  const lines = input.lines.filter((l) => l.debitMinor !== 0 || l.creditMinor !== 0 || l.originalMinor !== 0);
  const { totalMinor } = validateJournal(lines);
  await assertPostingDate(c, input.date, input.allowFuture);

  const id = c.newId();
  const number = await c.nextNumber("JE");
  for (const [i, l] of lines.entries()) {
    const account = await c.get<Account>(`chartOfAccounts/${l.accountCode}`, `account ${l.accountCode}`);
    if (!account.postable || !account.active) throw new DomainError("ACCOUNT_NOT_POSTABLE", `Account ${account.code} does not accept postings`);
    if (account.currency && account.currency !== l.currency) throw new DomainError("ACCOUNT_CURRENCY", `Account ${account.code} only accepts ${account.currency}`);
    if (account.control === "treasury" && !l.treasuryAccountId) throw new DomainError("TREASURY_REQUIRED", `Choose the bank or cash account for ${account.code}`);
    if ((account.control === "receivable" || account.control === "payable") && !l.partyId) throw new DomainError("PARTY_REQUIRED", `Account ${account.code} needs a customer or supplier`);

    const base = l.debitMinor - l.creditMinor;
    c.create(`journalLines/${id}_${String(i).padStart(3, "0")}`, {
      ...l, entryId: id, entryNumber: number, lineIndex: i, postingDate: input.date, accountType: account.type,
      memo: l.memo ?? input.memo, sourceType: input.sourceType, sourceId: input.sourceId,
    });

    const daily = `accountBalances/${input.date}_${l.accountCode}`;
    const d = await c.find(daily);
    c.set(daily, {
      date: input.date, accountCode: l.accountCode, accountType: account.type,
      debitMinor: accum(d?.debitMinor, l.debitMinor), creditMinor: accum(d?.creditMinor, l.creditMinor),
      usdMinor: accum(d?.usdMinor, l.currency === "USD" ? l.originalMinor : 0),
    });

    if (l.treasuryAccountId) {
      const t = await c.get<TreasuryAccount>(`treasuryAccounts/${l.treasuryAccountId}`, "bank or cash account");
      if (t.accountCode !== l.accountCode || t.currency !== l.currency) throw new DomainError("TREASURY_MISMATCH", `${t.name} does not belong to account ${l.accountCode}`);
      const p = `treasuryBalances/${l.treasuryAccountId}`;
      const b = await c.find(p);
      const originalMinor = accum(b?.originalMinor, l.originalMinor);
      if (l.originalMinor < 0 && originalMinor < 0) throw new DomainError("INSUFFICIENT_FUNDS", `${t.name} does not have enough balance`);
      c.set(p, { currency: l.currency, originalMinor, baseMinor: accum(b?.baseMinor, base) });
    }
    if (l.partyId && l.partyType) {
      const p = `partyBalances/${l.partyType}_${l.partyId}`;
      const b: Record<string, any> = (await c.find(p)) ?? { partyId: l.partyId, partyType: l.partyType };
      const cur = b[l.currency] as { originalMinor: number; baseMinor: number } | undefined;
      // Stored in the party's natural direction: what the customer owes us, what we owe the supplier.
      const sign = l.partyType === "customer" ? 1 : -1;
      c.set(p, { ...b, [l.currency]: { originalMinor: accum(cur?.originalMinor, sign * l.originalMinor), baseMinor: accum(cur?.baseMinor, sign * base) } });
    }
  }
  c.create(`journalEntries/${id}`, {
    number, postingDate: input.date, memo: input.memo, sourceType: input.sourceType, sourceId: input.sourceId, reversalOf: input.reversalOf ?? null,
    reversedBy: null, totalMinor, lineCount: lines.length, postedBy: c.actor.uid, postedByName: c.actor.name, postedAt: c.now,
  });
  return { id, number };
}

export async function reverseEntry(c: Command, entryId: string, date: string, memo: string, allowFuture = false) {
  const entry = await c.get(`journalEntries/${entryId}`, "journal entry");
  if (entry.reversedBy || entry.reversalOf) throw new DomainError("ALREADY_REVERSED", "This entry was already reversed");
  if (date < entry.postingDate) throw new DomainError("REVERSAL_DATE", "A reversal cannot be dated before the original entry");
  const lines: JournalLineDraft[] = [];
  for (let i = 0; i < entry.lineCount; i++) {
    const l = await c.get(`journalLines/${entryId}_${String(i).padStart(3, "0")}`, "journal line");
    lines.push({
      accountCode: l.accountCode, debitMinor: l.debitMinor, creditMinor: l.creditMinor, currency: l.currency, originalMinor: l.originalMinor, exchangeRate: l.exchangeRate,
      treasuryAccountId: l.treasuryAccountId, partyType: l.partyType, partyId: l.partyId, productId: l.productId,
    });
  }
  const r = await postJournal(c, { date, memo, sourceType: entry.sourceType, sourceId: entry.sourceId, lines: reverseLines(lines), reversalOf: entryId, allowFuture });
  c.set(`journalEntries/${entryId}`, { ...entry, reversedBy: r.id });
  return r;
}

export interface TreasuryAccount {
  name: string;
  kind: "cash" | "bank";
  currency: CurrencyCode;
  accountCode: string;
  active: boolean;
}
