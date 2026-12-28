import "server-only";
import type { DocumentData, Query } from "firebase-admin/firestore";
import { DEBIT_NATURE, type Account, type AccountType } from "@/domain/accounts";
import { margin, simulateRate } from "@/domain/costing";
import { DomainError } from "@/domain/errors";
import { addDays, daysBetween } from "@/domain/fx";
import { fromBase, type CurrencyCode } from "@/domain/money";
import { cairoDate } from "./context";
import { db } from "./firebase";

type Row = DocumentData & { id: string };
export const col = (orgId: string, name: string) => db().collection(`organizations/${orgId}/${name}`);
export const rows = async (q: Query): Promise<Row[]> => (await q.get()).docs.map((d) => ({ ...d.data(), id: d.id }));
export const one = async (orgId: string, path: string): Promise<Row | null> => {
  const d = await db().doc(`organizations/${orgId}/${path}`).get();
  return d.exists ? { ...d.data(), id: d.id } : null;
};
export const today = () => cairoDate(new Date());

const PL: AccountType[] = ["revenue", "cogs", "expense", "other_income", "other_expense"];
const natural = (type: AccountType, debitMinusCredit: number) => (DEBIT_NATURE.includes(type) ? debitMinusCredit : -debitMinusCredit) || 0;

export interface AccountBalance {
  code: string;
  name: string;
  nameAr: string;
  type: AccountType;
  debitMinor: number;
  creditMinor: number;
  usdMinor: number;
  /** Positive on the account's normal side. */
  balanceMinor: number;
}

async function daily(orgId: string, from: string | null, to: string) {
  let q: Query = col(orgId, "accountBalances").where("date", "<=", to);
  if (from) q = q.where("date", ">=", from);
  return rows(q);
}

async function balances(orgId: string, from: string | null, to: string): Promise<AccountBalance[]> {
  const [accounts, days] = await Promise.all([rows(col(orgId, "chartOfAccounts")) as Promise<unknown> as Promise<Account[]>, daily(orgId, from, to)]);
  const by = new Map<string, { d: number; c: number; usd: number }>();
  for (const x of days) {
    const b = by.get(x.accountCode) ?? { d: 0, c: 0, usd: 0 };
    by.set(x.accountCode, { d: b.d + x.debitMinor, c: b.c + x.creditMinor, usd: b.usd + x.usdMinor });
  }
  return accounts.filter((a) => by.has(a.code)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => {
    const b = by.get(a.code)!;
    return { code: a.code, name: a.name, nameAr: a.nameAr, type: a.type, debitMinor: b.d, creditMinor: b.c, usdMinor: b.usd, balanceMinor: natural(a.type, b.d - b.c) };
  });
}
const total = (list: AccountBalance[], ...types: AccountType[]) => list.filter((a) => types.includes(a.type)).reduce((s, a) => s + a.balanceMinor, 0);

/** Net movement of each account in the period, shown on its debit or credit side. */
export async function trialBalance(orgId: string, from: string, to: string) {
  const [opening, movement, closing] = await Promise.all([balances(orgId, null, addDays(from, -1)), balances(orgId, from, to), balances(orgId, null, to)]);
  const net = (l: AccountBalance[], code: string) => {
    const a = l.find((x) => x.code === code);
    return a ? a.debitMinor - a.creditMinor : 0;
  };
  const accounts = closing.map((a) => {
    const m = movement.find((x) => x.code === a.code);
    const end = net(closing, a.code);
    return { ...a, openingMinor: net(opening, a.code), debitMinor: m?.debitMinor ?? 0, creditMinor: m?.creditMinor ?? 0, closingDebitMinor: Math.max(end, 0), closingCreditMinor: Math.max(-end, 0) };
  });
  const add = (f: (a: (typeof accounts)[number]) => number) => accounts.reduce((s, a) => s + f(a), 0);
  return { from, to, accounts, periodDebitMinor: add((a) => a.debitMinor), periodCreditMinor: add((a) => a.creditMinor), totalDebitMinor: add((a) => a.closingDebitMinor), totalCreditMinor: add((a) => a.closingCreditMinor) };
}

export async function profitAndLoss(orgId: string, from: string, to: string) {
  const accounts = (await balances(orgId, from, to)).filter((a) => PL.includes(a.type));
  const revenueMinor = total(accounts, "revenue");
  const cogsMinor = total(accounts, "cogs");
  const gross = margin(revenueMinor, cogsMinor);
  const operatingExpensesMinor = total(accounts, "expense");
  const otherNetMinor = total(accounts, "other_income") - total(accounts, "other_expense");
  const operatingProfitMinor = gross.profitMinor - operatingExpensesMinor;
  return { from, to, accounts, revenueMinor, cogsMinor, grossProfitMinor: gross.profitMinor, grossMarginBps: gross.marginBps, operatingExpensesMinor, operatingProfitMinor, otherNetMinor, netProfitMinor: operatingProfitMinor + otherNetMinor };
}

export async function balanceSheet(orgId: string, asOf: string) {
  const all = await balances(orgId, null, asOf);
  const currentEarningsMinor = total(all, "revenue", "other_income") - total(all, "cogs", "expense", "other_expense");
  return {
    asOf, accounts: all.filter((a) => !PL.includes(a.type)), assetsMinor: total(all, "asset"), liabilitiesMinor: total(all, "liability"),
    /** Results not yet closed to retained earnings; included in equity. */
    currentEarningsMinor, equityMinor: total(all, "equity") + currentEarningsMinor,
  };
}

const CASH_CLASS: Record<string, string> = {
  payment: "customersAndSuppliers", landed_cost: "importCosts", expense: "operatingExpenses", transfer: "transfersAndFees", manual: "manualEntries", revaluation: "fxTranslation",
};
/** Direct method, from the ledger lines of bank and cash accounts. */
export async function cashFlow(orgId: string, from: string, to: string) {
  const lines = (await Promise.all(["1110", "1120", "1130", "1140"].map((a) => rows(col(orgId, "journalLines").where("accountCode", "==", a).where("postingDate", "<=", to))))).flat();
  const groups: Record<string, { inMinor: number; outMinor: number }> = {};
  let openingMinor = 0;
  let closingMinor = 0;
  for (const l of lines) {
    const net = l.debitMinor - l.creditMinor;
    closingMinor += net;
    if (l.postingDate < from) openingMinor += net;
    else {
      const g = (groups[CASH_CLASS[l.sourceType] ?? "other"] ??= { inMinor: 0, outMinor: 0 });
      g.inMinor += l.debitMinor;
      g.outMinor += l.creditMinor;
    }
  }
  return { from, to, openingMinor, closingMinor, groups };
}

export async function generalLedger(orgId: string, accountCode: string, from: string, to: string) {
  const [before, lines] = await Promise.all([
    balances(orgId, null, addDays(from, -1)),
    rows(col(orgId, "journalLines").where("accountCode", "==", accountCode).where("postingDate", ">=", from).where("postingDate", "<=", to).orderBy("postingDate").limit(2000)),
  ]);
  const b = before.find((a) => a.code === accountCode);
  let running = b ? b.debitMinor - b.creditMinor : 0;
  const openingMinor = running;
  return { openingMinor, lines: lines.map((l) => ({ ...l, runningMinor: (running += l.debitMinor - l.creditMinor) })) as (Row & { runningMinor: number })[], closingMinor: running };
}

export const BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "over90"] as const;
export async function aging(orgId: string, side: "receivable" | "payable") {
  const docs = await rows(col(orgId, side === "receivable" ? "invoices" : "vendorBills").where("outstandingMinor", ">", 0));
  const now = today();
  const map = new Map<string, { partyId: string; partyName: string; currency: CurrencyCode; totalMinor: number; baseMinor: number } & Record<(typeof BUCKETS)[number], number>>();
  for (const d of docs) {
    const late = daysBetween(d.dueDate, now);
    const bucket = late <= 0 ? "current" : late <= 30 ? "d1_30" : late <= 60 ? "d31_60" : late <= 90 ? "d61_90" : "over90";
    const key = `${d.partyId}|${d.currency}`;
    const r = map.get(key) ?? { partyId: d.partyId, partyName: d.partyName, currency: d.currency, totalMinor: 0, baseMinor: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over90: 0 };
    r[bucket] += d.outstandingMinor;
    r.totalMinor += d.outstandingMinor;
    r.baseMinor += d.outstandingBaseMinor;
    map.set(key, r);
  }
  return [...map.values()].sort((a, b) => b.baseMinor - a.baseMinor);
}

/** The newest approved accounting rate on or before a date, with no freshness limit. For display and translation only. */
async function approvedRates(orgId: string, to: string) {
  const list = await rows(col(orgId, "exchangeRates").where("kind", "==", "accounting").where("status", "==", "approved").where("effectiveDate", "<=", to).orderBy("effectiveDate", "desc"));
  return list.sort((a, b) => `${b.effectiveDate} ${b.effectiveTime} ${b.id}`.localeCompare(`${a.effectiveDate} ${a.effectiveTime} ${a.id}`));
}
export async function currentRate(orgId: string, date = today()) {
  const q = col(orgId, "exchangeRates").where("kind", "==", "accounting").where("status", "==", "approved").where("effectiveDate", "<=", date).orderBy("effectiveDate", "desc").limit(20);
  const r = (await rows(q)).sort((a, b) => `${b.effectiveDate} ${b.effectiveTime} ${b.id}`.localeCompare(`${a.effectiveDate} ${a.effectiveTime} ${a.id}`))[0];
  return r ? { id: r.id, accountingRate: r.accountingRate as string, effectiveDate: r.effectiveDate as string, source: r.source as string, ageDays: daysBetween(r.effectiveDate, date) } : null;
}

export async function treasurySummary(orgId: string) {
  const [accounts, bal] = await Promise.all([rows(col(orgId, "treasuryAccounts")), rows(col(orgId, "treasuryBalances"))]);
  return accounts.map((a) => {
    const b = bal.find((x) => x.id === a.id);
    return { id: a.id, name: a.name as string, kind: a.kind as "cash" | "bank", currency: a.currency as CurrencyCode, originalMinor: (b?.originalMinor ?? 0) as number, baseMinor: (b?.baseMinor ?? 0) as number };
  });
}

const partyTotal = (list: Row[], type: string, currency: CurrencyCode, field: "originalMinor" | "baseMinor") => list.filter((p) => p.partyType === type).reduce((s, p) => s + (p[currency]?.[field] ?? 0), 0);

export async function exposure(orgId: string) {
  const [treasury, parties, pos, sos] = await Promise.all([
    treasurySummary(orgId),
    rows(col(orgId, "partyBalances")),
    rows(col(orgId, "purchaseOrders").where("status", "in", ["approved", "partially_received", "received"])),
    rows(col(orgId, "salesOrders").where("status", "==", "confirmed")),
  ]);
  const open = (docs: Row[], done: string) => docs.filter((d) => d.currency === "USD").reduce((s, d) => s + d.lines.reduce((t: number, l: any) => t + (l.netMinor - Math.round((l.netMinor * l[done]) / l.qtyMilli)), 0), 0);
  const cashAndBankMinor = treasury.filter((t) => t.currency === "USD").reduce((s, t) => s + t.originalMinor, 0);
  const receivablesMinor = partyTotal(parties, "customer", "USD", "originalMinor");
  const payablesMinor = partyTotal(parties, "supplier", "USD", "originalMinor");
  return {
    cashAndBankMinor, receivablesMinor, payablesMinor, netMonetaryMinor: cashAndBankMinor + receivablesMinor - payablesMinor,
    /** Ordered but not billed, and sold but not invoiced. */
    purchaseCommitmentsMinor: open(pos, "billedMilli"), salesCommitmentsMinor: open(sos, "invoicedMilli"),
  };
}

export const SCENARIOS_BPS = [500, 1000, 2000, -500, -1000];
export async function sensitivity(orgId: string, extraBps: number[] = []) {
  const [e, rate] = await Promise.all([exposure(orgId), currentRate(orgId)]);
  if (!rate) return { exposure: e, rate: null, scenarios: [] };
  return { exposure: e, rate, scenarios: [...SCENARIOS_BPS, ...extraBps].map((changeBps) => ({ changeBps, ...simulateRate({ rate: rate.accountingRate, changeBps, netUsdMinor: e.netMonetaryMinor, commitmentsUsdMinor: e.purchaseCommitmentsMinor }) })) };
}

/**
 * Management view in USD. Income, expenses and equity are translated day by day at the approved rate of that day;
 * assets and liabilities at the closing rate. What remains is shown as translation difference. Not an official statement.
 */
export async function usdManagementView(orgId: string, from: string, to: string) {
  const [days, rates] = await Promise.all([daily(orgId, null, to), approvedRates(orgId, to)]);
  const closing = rates[0];
  if (!closing) throw new DomainError("RATE_MISSING", "The USD view needs at least one approved accounting rate");
  const rateOn = (date: string): string => {
    const r = rates.find((x) => x.effectiveDate <= date);
    if (!r) throw new DomainError("RATE_MISSING", `The USD view needs an approved rate on or before ${date}`);
    return r.accountingRate;
  };
  const t = { revenue: 0, cogs: 0, expense: 0, other_income: 0, other_expense: 0, equity: 0, prior: 0 };
  let assetsBase = 0;
  let liabilitiesBase = 0;
  for (const d of days) {
    const type = d.accountType as AccountType;
    const base = natural(type, d.debitMinor - d.creditMinor);
    if (type === "asset") assetsBase += base;
    else if (type === "liability") liabilitiesBase += base;
    else {
      const usd = fromBase(base, "USD", rateOn(d.date));
      if (type === "equity") t.equity += usd;
      else if (d.date < from) t.prior += type === "revenue" || type === "other_income" ? usd : -usd;
      else t[type] += usd;
    }
  }
  const assetsMinor = fromBase(assetsBase, "USD", closing.accountingRate);
  const liabilitiesMinor = fromBase(liabilitiesBase, "USD", closing.accountingRate);
  const gross = margin(t.revenue, t.cogs);
  const netProfitMinor = gross.profitMinor - t.expense + t.other_income - t.other_expense;
  const equityMinor = t.equity + t.prior;
  return {
    from, to, closingRate: { accountingRate: closing.accountingRate as string, effectiveDate: closing.effectiveDate as string },
    revenueMinor: t.revenue, cogsMinor: t.cogs, grossProfitMinor: gross.profitMinor, grossMarginBps: gross.marginBps, operatingExpensesMinor: t.expense, otherNetMinor: t.other_income - t.other_expense, netProfitMinor,
    assetsMinor, liabilitiesMinor, equityMinor, translationDifferenceMinor: assetsMinor - liabilitiesMinor - equityMinor - netProfitMinor,
  };
}

/** Rebuilds every derived balance from the immutable records and lists what does not match. */
export async function reconcile(orgId: string) {
  const names = ["journalEntries", "journalLines", "accountBalances", "treasuryBalances", "partyBalances", "stockValuations", "stockBalances", "stockMovements", "invoices", "vendorBills", "purchaseOrders"] as const;
  const data = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await rows(col(orgId, n))]))) as unknown as Record<(typeof names)[number], Row[]>;
  const differences: { check: string; key: string; expected: number; actual: number }[] = [];
  const compare = (check: string, expected: Map<string, number>, actual: Map<string, number>) => {
    for (const key of new Set([...expected.keys(), ...actual.keys()])) {
      const e = expected.get(key) ?? 0;
      const a = actual.get(key) ?? 0;
      if (e !== a) differences.push({ check, key, expected: e, actual: a });
    }
  };
  const group = (list: Row[], key: (r: Row) => string | null, value: (r: Row) => number) => {
    const m = new Map<string, number>();
    for (const r of list) {
      const k = key(r);
      if (k !== null) m.set(k, (m.get(k) ?? 0) + value(r));
    }
    return m;
  };
  const L = data.journalLines;
  const net = (l: Row) => l.debitMinor - l.creditMinor;
  compare("entryBalance", new Map(), group(L, (l) => l.entryId, net));
  compare("entryTotal", group(data.journalEntries, (e) => e.id, (e) => e.totalMinor), group(L, (l) => l.entryId, (l) => l.debitMinor));
  compare("dailyBalance", group(L, (l) => `${l.postingDate}_${l.accountCode}`, net), group(data.accountBalances, (b) => b.id, net));
  compare("treasuryBase", group(L, (l) => l.treasuryAccountId ?? null, net), group(data.treasuryBalances, (b) => b.id, (b) => b.baseMinor));
  compare("treasuryOriginal", group(L, (l) => l.treasuryAccountId ?? null, (l) => l.originalMinor), group(data.treasuryBalances, (b) => b.id, (b) => b.originalMinor));
  const sign = (l: Row) => (l.partyType === "customer" ? 1 : -1);
  for (const [f, lv] of [["baseMinor", net], ["originalMinor", (l: Row) => l.originalMinor]] as const) {
    const stored = new Map<string, number>();
    for (const p of data.partyBalances) for (const cur of ["EGP", "USD"]) if (p[cur]) stored.set(`${p.id}_${cur}`, p[cur][f]);
    compare(`party.${f}`, group(L, (l) => (l.partyId ? `${l.partyType}_${l.partyId}_${l.currency}` : null), (l) => sign(l) * lv(l)), stored);
    const docField = f === "baseMinor" ? "outstandingBaseMinor" : "outstandingMinor";
    compare(`openDocuments.${f}`, group([...data.invoices, ...data.vendorBills], (d) => `${d.partyType}_${d.partyId}_${d.currency}`, (d) => d[docField]), stored);
  }
  const one = (n: number) => new Map([["total", n]]);
  const ledger = (code: string) => L.filter((l) => l.accountCode === code).reduce((s, l) => s + net(l), 0);
  compare("inventoryValue", one(ledger("1170")), one(data.stockValuations.reduce((s, v) => s + v.valueMinor, 0)));
  compare("grni", one(-ledger("2160")), one(data.purchaseOrders.reduce((s, p) => s + p.lines.reduce((t: number, l: any) => t + l.grniMinor, 0), 0)));
  compare("stockValueByProduct", group(data.stockMovements, (m) => m.productId, (m) => m.valueMinor), group(data.stockValuations, (v) => v.id, (v) => v.valueMinor));
  compare("stockQtyByProduct", group(data.stockMovements, (m) => m.productId, (m) => m.qtyMilli), group(data.stockValuations, (v) => v.id, (v) => v.qtyMilli));
  compare("stockQtyByWarehouse", group(data.stockMovements, (m) => `${m.warehouseId}_${m.productId}`, (m) => m.qtyMilli), group(data.stockBalances, (b) => b.id, (b) => b.onHandMilli));
  return { checkedLines: L.length, checkedEntries: data.journalEntries.length, differences };
}

export async function monthlyResults(orgId: string, to: string) {
  const first = `${Number(to.slice(0, 4)) - (to.slice(5, 7) === "12" ? 0 : 1)}-${String((Number(to.slice(5, 7)) % 12) + 1).padStart(2, "0")}-01`;
  const months = new Map<string, { month: string; revenue: number; profit: number }>();
  for (const d of await daily(orgId, first, to)) {
    if (d.accountType !== "revenue" && d.accountType !== "cogs") continue;
    const month = d.date.slice(0, 7);
    const m = months.get(month) ?? { month, revenue: 0, profit: 0 };
    const credit = d.creditMinor - d.debitMinor;
    if (d.accountType === "revenue") m.revenue += credit;
    m.profit += credit;
    months.set(month, m);
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}
