import "server-only";
import { z } from "zod";
import { ACC, payableAccount, receivableAccount, treasuryAccountCode, type Account } from "@/domain/accounts";
import { DomainError } from "@/domain/errors";
import { settle } from "@/domain/fx";
import { signedLine, type JournalLineDraft } from "@/domain/journal";
import { allocate, impliedRate, rateDeviationBps, toBase, type CurrencyCode } from "@/domain/money";
import type { Command, Found } from "../context";
import { postJournal, rateFor, reverseEntry, settings, type TreasuryAccount, type UsedRate } from "../ledger";
import { opt, zCurrency, zDate, zId, zPositive, zText } from "../schemas";
import { define } from "./define";

const zPayment = z.object({
  direction: z.enum(["in", "out"]), treasuryAccountId: zId, date: zDate, amount: zPositive, fee: opt(zPositive), reference: opt(zText),
  allocations: z.array(z.object({ documentId: zId, amount: zPositive })).min(1, "Choose at least one document").max(100)
    .refine((a) => new Set(a.map((x) => x.documentId)).size === a.length, "Each document can appear only once"),
});
type PaymentInput = z.output<typeof zPayment>;

const account = (c: Command, id: string) => c.get<TreasuryAccount>(`treasuryAccounts/${id}`, "bank or cash account");
const fxLine = (gainMinor: number) => signedLine(gainMinor >= 0 ? ACC.fxGain : ACC.fxLoss, -gainMinor);

/** Checks the money that actually moved against the approved rate, to catch typing errors. */
async function checkDeviation(c: Command, egpMinor: number, usdMinor: number, approved: string) {
  const actual = impliedRate(egpMinor, usdMinor);
  const { maxSettlementRateDeviationBps: max } = await settings(c);
  if (rateDeviationBps(actual, approved) > max)
    throw new DomainError("RATE_DEVIATION", `These amounts mean 1 USD = ${actual} EGP, too far from the approved rate of ${approved}. Check the amounts.`);
  return actual;
}

/** Works out a payment completely without writing anything. */
async function plan(c: Command, p: PaymentInput) {
  const t = await account(c, p.treasuryAccountId);
  const collection = p.direction === "in" ? "invoices" : "vendorBills";
  const docs: Found<Record<string, any>>[] = [];
  for (const a of p.allocations) docs.push(await c.get(`${collection}/${a.documentId}`, "document"));
  const first = docs[0]!;
  for (const d of docs) {
    if (d.documentStatus !== "posted") throw new DomainError("STATUS", `${d.number} is not open`);
    if (d.partyId !== first.partyId) throw new DomainError("MIXED_PARTIES", "One payment can only settle documents of one customer or supplier");
    if (d.currency !== first.currency) throw new DomainError("MIXED_CURRENCIES", "Settle EGP and USD documents in separate payments");
    if (d.date > p.date) throw new DomainError("PAYMENT_DATE", `The payment is dated before ${d.number}`);
  }
  const currency = first.currency as CurrencyCode;
  const applied = p.allocations.reduce((s, a) => s + a.amount, 0);
  const rate: UsedRate = await rateFor(c, t.currency === "USD" || currency === "USD" ? "USD" : "EGP", p.date);
  const cashRate = t.currency === "USD" ? rate.exchangeRate : "1";
  let settlementRate = rate.exchangeRate;
  if (currency === t.currency) {
    if (applied !== p.amount) throw new DomainError("ALLOCATION_TOTAL", "The amounts applied to documents must add up to the payment. Advances are not supported yet.");
  } else {
    const [egp, usd] = t.currency === "EGP" ? [p.amount, applied] : [applied, p.amount];
    settlementRate = await checkDeviation(c, egp, usd, rate.exchangeRate);
  }
  const cashBase = toBase(p.amount, t.currency, cashRate);
  const shares = allocate(cashBase, p.allocations.map((a) => a.amount));
  const items = p.allocations.map((a, k) => {
    const doc = docs[k]!;
    const s = settle({ side: p.direction === "in" ? "receivable" : "payable", doc: doc as never, amountMinor: a.amount, settlementBaseMinor: shares[k]! });
    return { collection, doc, amountMinor: a.amount, settlementBaseMinor: shares[k]!, ...s };
  });
  return { t, currency, rate, cashRate, settlementRate, cashBase, items, partyId: first.partyId as string, partyName: first.partyName as string, fxGainMinor: items.reduce((s, x) => s + x.fxGainMinor, 0) };
}

const paymentStatus = (outstanding: number, total: number) => (outstanding === 0 ? "paid" : outstanding === total ? "unpaid" : "partially_paid");

async function applyTo(c: Command, collection: string, doc: Found<Record<string, any>>, amountMinor: number, baseMinor: number) {
  const outstandingMinor = doc.outstandingMinor - amountMinor;
  await c.set(`${collection}/${doc.id}`, { ...doc, outstandingMinor, outstandingBaseMinor: doc.outstandingBaseMinor - baseMinor, paymentStatus: paymentStatus(outstandingMinor, doc.totalMinor) });
}

async function post(c: Command, id: string, number: string, p: PaymentInput) {
  const x = await plan(c, p);
  const sign = p.direction === "in" ? 1 : -1;
  const party = p.direction === "in" ? ({ partyType: "customer", code: receivableAccount(x.currency) } as const) : ({ partyType: "supplier", code: payableAccount(x.currency) } as const);
  const cash = { currency: x.t.currency, exchangeRate: x.cashRate, treasuryAccountId: x.t.id };
  const lines: JournalLineDraft[] = [
    signedLine(x.t.accountCode, sign * x.cashBase, { ...cash, originalMinor: sign * p.amount }),
    ...x.items.map((s) => signedLine(party.code, -sign * s.carryingMinor, { currency: x.currency, originalMinor: -sign * s.amountMinor, exchangeRate: s.doc.exchangeRate, partyType: party.partyType, partyId: x.partyId })),
    fxLine(x.fxGainMinor),
  ];
  if (p.fee) {
    const base = toBase(p.fee, x.t.currency, x.cashRate);
    lines.push(signedLine(ACC.bankCharges, base), signedLine(x.t.accountCode, -base, { ...cash, originalMinor: -p.fee }));
  }
  const entry = await postJournal(c, { date: p.date, memo: `${number} ${x.partyName}`, sourceType: "payment", sourceId: id, lines });
  for (const s of x.items) {
    await applyTo(c, s.collection, s.doc, s.amountMinor, s.carryingMinor);
    c.create(`paymentAllocations/${id}_${s.doc.id}`, { paymentId: id, collection: s.collection, documentId: s.doc.id, documentNumber: s.doc.number, currency: x.currency, amountMinor: s.amountMinor, carryingMinor: s.carryingMinor, settlementBaseMinor: s.settlementBaseMinor, fxGainMinor: s.fxGainMinor, date: p.date, documentRate: s.doc.exchangeRate, settlementRate: x.settlementRate });
  }
  return { status: "posted", entryId: entry.id, currency: x.t.currency, documentCurrency: x.currency, ...x.rate, settlementRate: x.settlementRate, baseMinor: x.cashBase, fxGainMinor: x.fxGainMinor, partyId: x.partyId, partyName: x.partyName, accountName: x.t.name, postedBy: c.actor.uid, postedAt: c.now };
}

export const treasury = {
  "treasury.createAccount": define("treasury.manage", z.object({ name: zText, kind: z.enum(["cash", "bank"]), currency: zCurrency, reference: opt(zText) }), async (c, i) => {
    const id = c.newId();
    c.create(`treasuryAccounts/${id}`, { ...i, accountCode: treasuryAccountCode(i.kind, i.currency), active: true, ...c.stamp() });
    c.create(`treasuryBalances/${id}`, { currency: i.currency, originalMinor: 0, baseMinor: 0 });
    return { id };
  }),
  "treasury.transfer": define(
    "treasury.convert",
    z.object({ fromAccountId: zId, toAccountId: zId, date: zDate, fromAmount: zPositive, toAmount: zPositive, fee: opt(zPositive), reference: opt(zText) }),
    async (c, i) => {
      if (i.fromAccountId === i.toAccountId) throw new DomainError("SAME_ACCOUNT", "Choose two different accounts");
      const from = await account(c, i.fromAccountId);
      const to = await account(c, i.toAccountId);
      const cross = from.currency !== to.currency;
      if (!cross && i.fromAmount !== i.toAmount) throw new DomainError("TRANSFER_AMOUNT", "Transfers in one currency must send and receive the same amount. Enter charges as a fee.");
      const rate = await rateFor(c, from.currency === "USD" || cross ? "USD" : "EGP", i.date);
      const rateOf = (x: CurrencyCode) => (x === "USD" ? rate.exchangeRate : "1");
      const actualRate = cross ? await checkDeviation(c, from.currency === "EGP" ? i.fromAmount : i.toAmount, from.currency === "EGP" ? i.toAmount : i.fromAmount, rate.exchangeRate) : rate.exchangeRate;
      const out = toBase(i.fromAmount, from.currency, rateOf(from.currency));
      const into = toBase(i.toAmount, to.currency, rateOf(to.currency));
      const fromLine = (orig: number, base: number) => signedLine(from.accountCode, -base, { currency: from.currency, originalMinor: -orig, exchangeRate: rateOf(from.currency), treasuryAccountId: from.id });
      const lines = [signedLine(to.accountCode, into, { currency: to.currency, originalMinor: i.toAmount, exchangeRate: rateOf(to.currency), treasuryAccountId: to.id }), fromLine(i.fromAmount, out), fxLine(into - out)];
      if (i.fee) {
        const base = toBase(i.fee, from.currency, rateOf(from.currency));
        lines.push(signedLine(cross ? ACC.conversionFees : ACC.bankCharges, base), fromLine(i.fee, base));
      }
      const id = c.newId();
      const number = await c.nextNumber("TRF");
      const entry = await postJournal(c, { date: i.date, memo: `${number} ${from.name} to ${to.name}`, sourceType: "transfer", sourceId: id, lines });
      c.create(`currencyConversions/${id}`, { ...i, number, fromName: from.name, toName: to.name, fromCurrency: from.currency, toCurrency: to.currency, actualRate, ...rate, fxGainMinor: into - out, entryId: entry.id, ...c.stamp() });
      return { id, number, actualRate, fxGainMinor: into - out };
    },
  ),
  "treasury.expense": define(
    "treasury.disburse",
    z.object({ treasuryAccountId: zId, date: zDate, expenseAccount: zId, amount: zPositive, payee: opt(zText), memo: zText }),
    async (c, i) => {
      const t = await account(c, i.treasuryAccountId);
      const a = await c.get<Account>(`chartOfAccounts/${i.expenseAccount}`, "expense account");
      if (a.type !== "expense" && a.code !== ACC.bankCharges) throw new DomainError("NOT_EXPENSE", "Choose an operating expense account");
      const rate = await rateFor(c, t.currency, i.date);
      const base = toBase(i.amount, t.currency, rate.exchangeRate);
      const id = c.newId();
      const number = await c.nextNumber("EXP");
      const money = { currency: t.currency, exchangeRate: rate.exchangeRate };
      const entry = await postJournal(c, {
        date: i.date, memo: `${number} ${i.memo}`, sourceType: "expense", sourceId: id,
        lines: [signedLine(a.code, base, { ...money, originalMinor: i.amount }), signedLine(t.accountCode, -base, { ...money, originalMinor: -i.amount, treasuryAccountId: t.id })],
      });
      c.create(`expenses/${id}`, { ...i, number, currency: t.currency, ...rate, accountName: a.name, treasuryName: t.name, baseMinor: base, entryId: entry.id, ...c.stamp() });
      return { id, number, baseMinor: base };
    },
  ),
  /** Money in posts at once. Money out waits for a second person. */
  "payment.create": define("payments.create", zPayment, async (c, p) => {
    const id = c.newId();
    const number = await c.nextNumber(p.direction === "in" ? "RCT" : "PAY");
    if (p.direction === "in") {
      const posted = await post(c, id, number, p);
      c.create(`payments/${id}`, { ...p, number, ...posted, ...c.stamp() });
      return { id, number, status: "posted", fxGainMinor: posted.fxGainMinor };
    }
    const x = await plan(c, p);
    c.create(`payments/${id}`, { ...p, number, status: "pending_approval", currency: x.t.currency, documentCurrency: x.currency, settlementRate: x.settlementRate, partyId: x.partyId, partyName: x.partyName, accountName: x.t.name, expectedFxGainMinor: x.fxGainMinor, ...c.stamp() });
    return { id, number, status: "pending_approval", expectedFxGainMinor: x.fxGainMinor };
  }),
  "payment.approve": define("payments.approve", z.object({ paymentId: zId }), async (c, i) => {
    const p = await c.get(`payments/${i.paymentId}`, "payment");
    if (p.status !== "pending_approval") throw new DomainError("STATUS", "This payment is not waiting for approval");
    c.assertNotSelf(p.createdBy);
    const posted = await post(c, p.id, p.number, p as unknown as PaymentInput);
    await c.set(`payments/${p.id}`, { ...p, ...posted, approvedBy: c.actor.uid, approvedByName: c.actor.name, approvedAt: c.now });
    return { id: p.id, status: "posted", fxGainMinor: posted.fxGainMinor };
  }),
  "payment.reject": define("payments.approve", z.object({ paymentId: zId, reason: zText }), async (c, i) => {
    const p = await c.get(`payments/${i.paymentId}`, "payment");
    if (p.status !== "pending_approval") throw new DomainError("STATUS", "This payment is not waiting for approval");
    await c.set(`payments/${p.id}`, { ...p, status: "rejected", rejectedBy: c.actor.uid, rejectedAt: c.now, rejectionReason: i.reason });
    return { id: p.id, status: "rejected" };
  }),
  "payment.reverse": define("payments.reverse", z.object({ paymentId: zId, date: zDate, reason: zText }), async (c, i) => {
    const p = await c.get(`payments/${i.paymentId}`, "payment");
    if (p.status === "reversed") throw new DomainError("ALREADY_REVERSED", "This payment was already reversed");
    if (p.status !== "posted") throw new DomainError("STATUS", "Only a posted payment can be reversed");
    const r = await reverseEntry(c, p.entryId, i.date, `Reversal of ${p.number}: ${i.reason}`);
    for (const a of p.allocations as { documentId: string }[]) {
      const x = await c.get(`paymentAllocations/${p.id}_${a.documentId}`, "payment allocation");
      await applyTo(c, x.collection, await c.get(`${x.collection}/${x.documentId}`, "document"), -x.amountMinor, -x.carryingMinor);
      await c.set(`paymentAllocations/${x.id}`, { ...x, reversed: true });
    }
    await c.set(`payments/${p.id}`, { ...p, status: "reversed", reversalEntryId: r.id, reversedBy: c.actor.uid, reversedAt: c.now, reversalReason: i.reason });
    return { id: p.id, status: "reversed" };
  }),
};
