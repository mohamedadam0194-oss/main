import "server-only";
import { formatQty, type CurrencyCode } from "@/domain/money";
import { formatBps, type T } from "@/lib/i18n";
import { aging, balanceSheet, BUCKETS, cashFlow, col, generalLedger, profitAndLoss, reconcile, rows, trialBalance, usdManagementView } from "./reports";

export type Cell = string | { minor: number; currency: CurrencyCode } | null;
export interface ReportTable { title: string; head: [string, boolean?][]; rows: { cells: Cell[]; strong?: boolean; href?: string }[]; note?: string }

export const REPORTS = { pl: "Profit and loss", bs: "Balance sheet", tb: "Trial balance", cf: "Cash flow", gl: "General ledger", ar: "Receivables aging", ap: "Payables aging", fx: "Realized exchange results", stock: "Inventory valuation", usd: "USD management view", check: "Reconciliation check" } as const;
export type ReportId = keyof typeof REPORTS;
export interface ReportParams { r: ReportId; from: string; to: string; account: string }

const e = (minor: number): Cell => ({ minor, currency: "EGP" });
const u = (minor: number): Cell => ({ minor, currency: "USD" });

/** One definition per report, used by the screen and by the Excel and CSV exports. */
export async function buildReport(org: string, p: ReportParams, t: T, name: (x: any) => string): Promise<ReportTable> {
  const title = t(REPORTS[p.r]);
  const period = `${p.from} – ${p.to}`;
  const glLink = (code: string) => `/reports?r=gl&account=${code}&from=${p.from}&to=${p.to}`;
  switch (p.r) {
    case "pl": {
      const x = await profitAndLoss(org, p.from, p.to);
      const group = (type: string) => x.accounts.filter((a) => a.type === type).map((a) => ({ cells: [`${a.code} ${name(a)}`, e(a.balanceMinor)], href: glLink(a.code) }));
      const line = (l: string, n: number) => ({ cells: [t(l), e(n)], strong: true });
      return { title: `${title}, ${period}`, head: [[t("Account")], ["EGP", true]], rows: [...group("revenue"), line("Revenue", x.revenueMinor), ...group("cogs"), line("Cost of sales", x.cogsMinor), line("Gross profit", x.grossProfitMinor), { cells: [t("Gross margin"), formatBps(x.grossMarginBps)] }, ...group("expense"), line("Operating profit", x.operatingProfitMinor), ...group("other_income"), ...group("other_expense"), line("Net profit", x.netProfitMinor)] };
    }
    case "bs": {
      const x = await balanceSheet(org, p.to);
      const group = (type: string) => x.accounts.filter((a) => a.type === type).map((a) => ({ cells: [`${a.code} ${name(a)}`, e(a.balanceMinor)], href: glLink(a.code) }));
      return { title: `${title}, ${p.to}`, head: [[t("Account")], ["EGP", true]], rows: [...group("asset"), { cells: [t("Total assets"), e(x.assetsMinor)], strong: true }, ...group("liability"), { cells: [t("Total liabilities"), e(x.liabilitiesMinor)], strong: true }, ...group("equity"), { cells: [t("Results not yet closed"), e(x.currentEarningsMinor)] }, { cells: [t("Total equity"), e(x.equityMinor)], strong: true }, { cells: [t("Liabilities and equity"), e(x.liabilitiesMinor + x.equityMinor)], strong: true }] };
    }
    case "tb": {
      const x = await trialBalance(org, p.from, p.to);
      return { title: `${title}, ${period}`, head: [[t("Account")], [t("Opening balance"), true], [t("Debit"), true], [t("Credit"), true], [t("Closing debit"), true], [t("Closing credit"), true]], rows: [...x.accounts.map((a) => ({ cells: [`${a.code} ${name(a)}`, e(a.openingMinor), e(a.debitMinor), e(a.creditMinor), e(a.closingDebitMinor), e(a.closingCreditMinor)], href: glLink(a.code) })), { cells: [t("Total"), null, e(x.periodDebitMinor), e(x.periodCreditMinor), e(x.totalDebitMinor), e(x.totalCreditMinor)], strong: true }] };
    }
    case "cf": {
      const x = await cashFlow(org, p.from, p.to);
      const L: Record<string, string> = { customersAndSuppliers: "Customers and suppliers", importCosts: "Import costs paid directly", operatingExpenses: "Operating expenses", transfersAndFees: "Transfers between own accounts, and fees", manualEntries: "Capital and manual entries", fxTranslation: "Revaluation of USD cash", other: "Other" };
      return { title: `${title}, ${period}`, head: [[""], [t("Money in"), true], [t("Money out"), true], [t("Net"), true]], note: t("Direct method, from bank and cash postings. Classification into operating, investing and financing needs your accountant's rules."), rows: [{ cells: [t("Opening balance"), null, null, e(x.openingMinor)], strong: true }, ...Object.entries(x.groups).map(([k, g]) => ({ cells: [t(L[k]!), e(g.inMinor), e(g.outMinor), e(g.inMinor - g.outMinor)] })), { cells: [t("Closing balance"), null, null, e(x.closingMinor)], strong: true }] };
    }
    case "gl": {
      const x = await generalLedger(org, p.account, p.from, p.to);
      return { title: `${title} ${p.account}, ${period}`, head: [[t("Date")], [t("Number")], [t("Description")], [t("Original amount"), true], [t("Rate"), true], [t("Debit"), true], [t("Credit"), true], [t("Balance"), true]], note: x.lines.length === 2000 ? t("Only the first 2,000 lines are shown. Choose a shorter period.") : undefined, rows: [{ cells: [p.from, "", t("Opening balance"), null, "", null, null, e(x.openingMinor)], strong: true }, ...x.lines.map((l) => ({ cells: [l.postingDate, l.entryNumber, l.memo, { minor: l.originalMinor, currency: l.currency }, l.exchangeRate, e(l.debitMinor), e(l.creditMinor), e(l.runningMinor)], href: `/journal/${l.entryId}` })), { cells: [p.to, "", t("Closing balance"), null, "", null, null, e(x.closingMinor)], strong: true }] };
    }
    case "ar":
    case "ap": {
      const x = await aging(org, p.r === "ar" ? "receivable" : "payable");
      const B = { current: "Not due", d1_30: "1 to 30 days", d31_60: "31 to 60 days", d61_90: "61 to 90 days", over90: "Over 90 days" };
      return { title, head: [[t(p.r === "ar" ? "Customer" : "Supplier")], ...BUCKETS.map((b): [string, boolean] => [t(B[b]), true]), [t("Total"), true], [t("Book value, EGP"), true]], note: t("Open balances as of today, by days past the due date."), rows: [...x.map((r) => ({ cells: [r.partyName, ...BUCKETS.map((b) => ({ minor: r[b], currency: r.currency })), { minor: r.totalMinor, currency: r.currency }, e(r.baseMinor)] })), { cells: [t("Total"), null, null, null, null, null, null, e(x.reduce((s, r) => s + r.baseMinor, 0))], strong: true }] };
    }
    case "fx": {
      const x = (await rows(col(org, "paymentAllocations").where("date", ">=", p.from).where("date", "<=", p.to).orderBy("date"))).filter((a) => a.currency === "USD" && !a.reversed);
      return { title: `${title}, ${period}`, head: [[t("Date")], [t("Document")], [t("Settled"), true], [t("Document rate"), true], [t("Settlement rate"), true], [t("Book value"), true], [t("Settled value"), true], [t("Gain or loss"), true]], note: t("Settlements of USD documents. Differences from currency exchanges are on the banks and cash page."), rows: [...x.map((a) => ({ cells: [a.date, a.documentNumber, u(a.amountMinor), a.documentRate, a.settlementRate, e(a.carryingMinor), e(a.settlementBaseMinor), e(a.fxGainMinor)] })), { cells: [t("Total"), "", null, "", "", null, null, e(x.reduce((s, a) => s + a.fxGainMinor, 0))], strong: true }] };
    }
    case "stock": {
      const [products, values] = await Promise.all([rows(col(org, "products")), rows(col(org, "stockValuations"))]);
      const list = values.map((v) => ({ v, p: products.find((x) => x.id === v.id)! })).filter((x) => x.v.qtyMilli || x.v.valueMinor);
      return { title, head: [[t("SKU")], [t("Product")], [t("Brand")], [t("Quantity"), true], [t("Average cost"), true], [t("Book value"), true], [t("Last purchase"), true], [t("Purchase rate"), true]], note: t("Weighted average cost, as of now."), rows: [...list.map(({ v, p: x }) => ({ cells: [x.sku, name(x), x.brand ?? "", formatQty(v.qtyMilli), e(v.qtyMilli ? Math.round((v.valueMinor * 1000) / v.qtyMilli) : 0), e(v.valueMinor), x.lastPurchase ? { minor: x.lastPurchase.unitPriceMinor, currency: x.lastPurchase.currency } : null, x.lastPurchase?.exchangeRate ?? ""] })), { cells: [t("Total"), "", "", "", null, e(list.reduce((s, x) => s + x.v.valueMinor, 0)), null, ""], strong: true }] };
    }
    case "usd": {
      const x = await usdManagementView(org, p.from, p.to);
      const L: [string, number, boolean?][] = [["Revenue", x.revenueMinor], ["Cost of sales", x.cogsMinor], ["Gross profit", x.grossProfitMinor, true], ["Operating expenses", x.operatingExpensesMinor], ["Other income less other expenses", x.otherNetMinor], ["Net profit", x.netProfitMinor, true], ["Total assets", x.assetsMinor, true], ["Total liabilities", x.liabilitiesMinor], ["Equity before this period's profit", x.equityMinor], ["Net profit", x.netProfitMinor], ["Translation difference", x.translationDifferenceMinor], ["Liabilities and equity", x.liabilitiesMinor + x.equityMinor + x.netProfitMinor + x.translationDifferenceMinor, true]];
      return { title: `${title}, ${period}`, head: [[""], ["USD", true]], note: t("Income, expenses and equity use the approved rate of each posting day. Assets and liabilities use the closing rate, 1 USD = {rate} EGP on {date}. For management only; the official accounts are in EGP.", { rate: x.closingRate.accountingRate, date: x.closingRate.effectiveDate }), rows: L.map(([l, n, strong]) => ({ cells: [t(l), u(n)], strong })) };
    }
    case "check": {
      const x = await reconcile(org);
      return { title, head: [[t("Check")], [t("Record")], [t("From the ledger"), true], [t("Stored balance"), true]], note: x.differences.length ? t("{n} differences found. Stop posting and investigate.", { n: x.differences.length }) : t("No differences. {e} entries and {l} lines were checked against bank, customer, supplier and stock balances.", { e: x.checkedEntries, l: x.checkedLines }), rows: x.differences.map((d) => ({ cells: [d.check, d.key, String(d.expected), String(d.actual)] })) };
    }
  }
}

export function reportParams(q: Record<string, string | undefined>, today: string): ReportParams {
  const date = (s: string | undefined, d: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : d);
  const to = date(q.to, today);
  const from = date(q.from, `${to.slice(0, 4)}-01-01`);
  return { r: q.r && Object.hasOwn(REPORTS, q.r) ? (q.r as ReportId) : "pl", from: from > to ? to : from, to, account: /^\d{4}$/.test(q.account ?? "") ? q.account! : "1130" };
}
