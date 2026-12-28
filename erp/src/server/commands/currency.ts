import "server-only";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { DomainError } from "@/domain/errors";
import { revalue } from "@/domain/fx";
import { signedLine, type JournalLineDraft } from "@/domain/journal";
import { ACC } from "@/domain/accounts";
import { addDays } from "@/domain/fx";
import type { Command } from "../context";
import { postJournal, rateFor, reverseEntry } from "../ledger";
import { opt, zDate, zId, zRate, zText } from "../schemas";
import { define } from "./define";

async function decide(c: Command, rateId: string, status: "approved" | "rejected", reason?: string) {
  const r = await c.get(`exchangeRates/${rateId}`, "exchange rate");
  if (r.status !== "pending") throw new DomainError("RATE_DECIDED", `This rate was already ${r.status}. Rates are never edited; enter a new one.`);
  if (status === "approved") c.assertNotSelf(r.createdBy);
  await c.set(`exchangeRates/${rateId}`, { ...r, status, decidedBy: c.actor.uid, decidedByName: c.actor.name, decidedAt: c.now, reason: reason ?? null });
  return { id: rateId, status };
}

export interface Adjustment {
  accountCode: string;
  treasuryAccountId: string | null;
  partyType: "customer" | "supplier" | null;
  partyId: string | null;
  originalMinor: number;
  baseMinor: number;
  adjustmentMinor: number;
}

const MONETARY_USD = ["1120", "1140", "1160", "2120"];

/** USD monetary balances as of a date, straight from the ledger. */
async function revaluationLines(c: Command, date: string, rate: string): Promise<Adjustment[]> {
  const lines = await c.query(c.table("journalLines").where("currency", "=", "USD").where("postingDate", "<=", date));
  const groups = new Map<string, Adjustment>();
  for (const l of lines) {
    if (!MONETARY_USD.includes(l.accountCode)) continue;
    const key = [l.accountCode, l.treasuryAccountId ?? "", l.partyId ?? ""].join("|");
    const g = groups.get(key) ?? { accountCode: l.accountCode, treasuryAccountId: l.treasuryAccountId ?? null, partyType: l.partyType ?? null, partyId: l.partyId ?? null, originalMinor: 0, baseMinor: 0, adjustmentMinor: 0 };
    g.originalMinor += l.originalMinor;
    g.baseMinor += l.debitMinor - l.creditMinor;
    groups.set(key, g);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, g]) => ({ ...g, adjustmentMinor: revalue(g, rate) }))
    .filter((g) => g.adjustmentMinor !== 0);
}

export const currency = {
  "rate.create": define(
    "rates.create",
    z.object({
      effectiveDate: zDate,
      effectiveTime: z.preprocess((v) => v || "00:00", z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM")),
      kind: z.enum(["accounting", "commercial"]).default("accounting"),
      scope: z.enum(["general", "bank", "supplier", "customer"]).default("general"),
      scopeName: opt(zText),
      accountingRate: zRate,
      buyingRate: opt(zRate),
      sellingRate: opt(zRate),
      bankReference: opt(zText),
      source: zText,
      notes: opt(zText),
    }).refine((r) => r.kind === "commercial" || r.scope === "general", { path: ["scope"], message: "Accounting rates are company-wide; use a commercial rate for a bank, supplier or customer" }),
    async (c, i) => {
      if (i.effectiveDate > c.today) throw new DomainError("FUTURE_DATE", "The effective date cannot be in the future");
      const id = c.newId();
      c.create(`exchangeRates/${id}`, { ...i, baseCurrency: "EGP", foreignCurrency: "USD", status: "pending", ...c.stamp() });
      return { id, status: "pending" };
    },
  ),
  "rate.approve": define("rates.approve", z.object({ rateId: zId }), (c, i) => decide(c, i.rateId, "approved")),
  "rate.reject": define("rates.approve", z.object({ rateId: zId, reason: zText }), (c, i) => decide(c, i.rateId, "rejected", i.reason)),

  "revaluation.prepare": define("revaluation.prepare", z.object({ date: zDate }), async (c, { date }) => {
    if (date > c.today) throw new DomainError("FUTURE_DATE", "The revaluation date cannot be in the future");
    const existing = await c.find(`fxRevaluations/${date}`);
    if (existing?.status === "posted") throw new DomainError("ALREADY_POSTED", "This date was already revalued");
    const rate = await rateFor(c, "USD", date);
    const adjustments = await revaluationLines(c, date, rate.exchangeRate);
    await c.set(`fxRevaluations/${date}`, { date, status: "pending", ...rate, adjustments, ...c.stamp() });
    return { id: date, ...rate, adjustments };
  }),
  "revaluation.post": define("revaluation.post", z.object({ revaluationId: zId }), async (c, { revaluationId }) => {
    const run = await c.get(`fxRevaluations/${revaluationId}`, "revaluation");
    if (run.status === "posted") throw new DomainError("ALREADY_POSTED", "This revaluation was already posted");
    c.assertNotSelf(run.createdBy);
    const fresh = await revaluationLines(c, run.date, run.exchangeRate);
    const rate = await rateFor(c, "USD", run.date);
    if (!isDeepStrictEqual(fresh, run.adjustments) || rate.exchangeRateId !== run.exchangeRateId)
      throw new DomainError("REVALUATION_CHANGED", "Balances or rates changed since the preview. Prepare it again.");
    if (!fresh.length) throw new DomainError("NOTHING_TO_POST", "There are no differences to post");
    const lines: JournalLineDraft[] = fresh.flatMap((a) => [
      signedLine(a.accountCode, a.adjustmentMinor, {
        currency: "USD", originalMinor: 0, exchangeRate: run.exchangeRate,
        treasuryAccountId: a.treasuryAccountId ?? undefined, partyType: a.partyType ?? undefined, partyId: a.partyId ?? undefined,
      }),
      signedLine(a.adjustmentMinor > 0 ? ACC.fxUnrealizedGain : ACC.fxUnrealizedLoss, -a.adjustmentMinor),
    ]);
    const entry = await postJournal(c, { date: run.date, memo: `USD revaluation at ${run.exchangeRate}`, sourceType: "revaluation", sourceId: run.id, lines });
    const reversal = await reverseEntry(c, entry.id, addDays(run.date, 1), `Reversal of USD revaluation ${run.date}`, true);
    await c.set(`fxRevaluations/${revaluationId}`, { ...run, status: "posted", entryId: entry.id, reversalEntryId: reversal.id, postedBy: c.actor.uid, postedAt: c.now });
    return { id: run.id, entryId: entry.id, reversalEntryId: reversal.id };
  }),
};
