import "server-only";
import { z } from "zod";
import type { Account } from "@/domain/accounts";
import { DomainError } from "@/domain/errors";
import { signedLine } from "@/domain/journal";
import { allocate, toBase } from "@/domain/money";
import { postJournal, rateFor, reverseEntry } from "../ledger";
import { opt, zCurrency, zDate, zId, zNonNegative, zPercent, zText } from "../schemas";
import { define } from "./define";

const zPeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use the format YYYY-MM");

export const accounting = {
  "journal.post": define(
    "journal.post",
    z.object({
      date: zDate, memo: zText, currency: zCurrency.default("EGP"),
      lines: z.array(z.object({ accountCode: zId, debit: zNonNegative, credit: zNonNegative, treasuryAccountId: opt(zId), memo: opt(zText) })).min(2).max(200),
    }),
    async (c, i) => {
      for (const l of i.lines) {
        const a = await c.get<Account>(`chartOfAccounts/${l.accountCode}`, `account ${l.accountCode}`);
        if (a.control && a.control !== "treasury") throw new DomainError("CONTROL_ACCOUNT", `Account ${a.code} is maintained by its own module and cannot be used in a manual journal`);
      }
      const debit = i.lines.reduce((s, l) => s + l.debit, 0);
      const credit = i.lines.reduce((s, l) => s + l.credit, 0);
      if (debit !== credit || debit === 0) throw new DomainError("JOURNAL_UNBALANCED", "Total debits must equal total credits");
      const rate = await rateFor(c, i.currency, i.date);
      const total = toBase(debit, i.currency, rate.exchangeRate);
      // Converting each side as a whole keeps the entry balanced in EGP after rounding.
      const debits = allocate(total, i.lines.map((l) => l.debit));
      const credits = allocate(total, i.lines.map((l) => l.credit));
      const id = c.newId();
      const entry = await postJournal(c, {
        date: i.date, memo: i.memo, sourceType: "manual", sourceId: id,
        lines: i.lines.map((l, k) => {
          if (l.debit && l.credit) throw new DomainError("JOURNAL_SIDE", "A line can only have one side");
          return signedLine(l.accountCode, debits[k]! - credits[k]!, { currency: i.currency, originalMinor: l.debit - l.credit, exchangeRate: rate.exchangeRate, treasuryAccountId: l.treasuryAccountId, memo: l.memo });
        }),
      });
      return entry;
    },
  ),
  "journal.reverse": define("journal.reverse", z.object({ entryId: zId, date: zDate, reason: zText }), async (c, i) => {
    const e = await c.get(`journalEntries/${i.entryId}`, "journal entry");
    if (e.sourceType !== "manual") throw new DomainError("REVERSE_AT_SOURCE", "Reverse the original document instead of its journal entry");
    return reverseEntry(c, i.entryId, i.date, `Reversal of ${e.number}: ${i.reason}`);
  }),
  "period.open": define("periods.manage", z.object({ period: zPeriod }), async (c, { period }) => {
    await c.set(`fiscalPeriods/${period}`, { period, status: "open", changedBy: c.actor.uid, changedAt: c.now });
    return { id: period };
  }),
  "period.close": define("periods.manage", z.object({ period: zPeriod }), async (c, { period }) => {
    await c.get(`fiscalPeriods/${period}`, "fiscal period");
    await c.set(`fiscalPeriods/${period}`, { period, status: "closed", changedBy: c.actor.uid, changedAt: c.now });
    return { id: period };
  }),
  "account.create": define(
    "accounts.manage",
    z.object({ code: z.string().regex(/^[1-7]\d{3}$/, "Use a four-digit code from 1000 to 7999"), name: zText, nameAr: opt(zText), type: z.enum(["asset", "liability", "equity", "revenue", "cogs", "expense", "other_income", "other_expense"]) }),
    async (c, i) => {
      if (await c.find(`chartOfAccounts/${i.code}`)) throw new DomainError("DUPLICATE_ACCOUNT", `Account ${i.code} already exists`);
      c.create(`chartOfAccounts/${i.code}`, { ...i, nameAr: i.nameAr ?? i.name, parent: i.code[0] === "7" ? null : `${i.code[0]}000`, postable: true, currency: null, control: null, active: true });
      return { id: i.code };
    },
  ),
  "taxCode.create": define("settings.manage", z.object({ name: zText, rate: zPercent }), async (c, i) => {
    const id = c.newId();
    c.create(`taxCodes/${id}`, { name: i.name, rateBps: i.rate, active: true, ...c.stamp() });
    return { id };
  }),
};
