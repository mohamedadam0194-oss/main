import { ProfitChart } from "@/components/profit-chart";
import { Base, Card, Facts, Money, Note, PageHead, Table, TextLink } from "@/components/ui";
import { formatBps } from "@/lib/i18n";
import { balanceSheet, col, exposure, monthlyResults, profitAndLoss, rows, treasurySummary, usdManagementView } from "@/server/reports";
import { page } from "@/server/page";

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const { t, org, v, rate, today, can, actor } = await page();
  const denied = (await searchParams).denied;
  const waiting = await Promise.all([
    can("rates.approve") ? rows(col(org, "exchangeRates").where("status", "==", "pending")) : [],
    can("purchases.approve") ? rows(col(org, "purchaseOrders").where("status", "==", "draft")) : [],
    can("payments.approve") ? rows(col(org, "payments").where("status", "==", "pending_approval")) : [],
  ]);
  const queue: [string, string, number][] = [[t("Exchange rates"), "/rates", waiting[0].length], [t("Purchase orders"), "/purchases", waiting[1].length], [t("Payments"), "/payments", waiting[2].length]];
  const approvals = queue.filter(([, , n]) => n > 0);
  const head = (
    <>
      <PageHead title={t("Dashboard")} sub={t("Signed in as {name}", { name: actor.name })} />
      {denied && <Note tone="warn">{t("Your role does not include that page.")}</Note>}
      {!rate && <Note tone="warn">{t("There is no approved USD rate yet, so USD documents cannot be posted.")} <TextLink href="/rates">{t("Exchange rates")}</TextLink></Note>}
      {rate && rate.ageDays > 0 && <Note tone="warn">{t("The latest approved rate is {n} days old.", { n: rate.ageDays })} <TextLink href="/rates">{t("Exchange rates")}</TextLink></Note>}
      {approvals.length > 0 && <Card title={t("Waiting for your approval")} className="mb-4"><ul className="flex flex-wrap gap-x-8 gap-y-2">{approvals.map(([l, h, n]) => <li key={h}><TextLink href={h}>{l}: {n}</TextLink></li>)}</ul></Card>}
    </>
  );
  if (!can("reports.view")) return head;

  const from = `${today.slice(0, 4)}-01-01`;
  const [pl, bs, usd, x, treasury, months] = await Promise.all([
    profitAndLoss(org, from, today), balanceSheet(org, today), v.view === "EGP" ? null : usdManagementView(org, from, today).catch(() => null), exposure(org), treasurySummary(org), monthlyResults(org, today),
  ]);
  const acc = (code: string) => pl.accounts.find((a) => a.code === code)?.balanceMinor ?? 0;
  const inventory = bs.accounts.find((a) => a.code === "1170")?.balanceMinor ?? 0;
  const pair = (egp: number, u?: number) => (
    <>{v.view !== "USD" && <Money minor={egp} currency="EGP" />}{v.view !== "EGP" && <span className={v.view === "DUAL" ? "block text-muted" : ""}>{u === undefined ? "USD –" : <Money minor={u} currency="USD" />}</span>}</>
  );
  const side = (code: string, currency: "EGP" | "USD") => {
    const a = bs.accounts.find((b) => b.code === code);
    return { original: currency === "USD" ? Math.abs(a?.usdMinor ?? 0) : (a?.balanceMinor ?? 0), base: a?.balanceMinor ?? 0 };
  };
  const pool = (kind: "cash" | "bank") => ["EGP", "USD"].map((c) => treasury.filter((a) => a.kind === kind && a.currency === c).reduce((s, a) => ({ original: s.original + a.originalMinor, base: s.base + a.baseMinor }), { original: 0, base: 0 }));
  const cash = pool("cash"), bank = pool("bank");
  const ar = [side("1150", "EGP"), side("1160", "USD")], ap = [side("2110", "EGP"), side("2120", "USD")];
  const row = (label: string, [e, u]: { original: number; base: number }[]) => [label, <Money key="e" minor={e!.original} currency="EGP" />, <Money key="u" minor={u!.original} currency="USD" />, <Money key="b" minor={e!.base + u!.base} currency="EGP" />];
  const liquid = [0, 1].map((i) => ({ original: cash[i]!.original + bank[i]!.original, base: cash[i]!.base + bank[i]!.base }));

  return (
    <>
      {head}
      <Card title={t("Results from {from} to {to}", { from, to: today })} className="mb-4">
        <Facts items={[
          [t("Revenue"), pair(pl.revenueMinor, usd?.revenueMinor)],
          [t("Gross profit"), pair(pl.grossProfitMinor, usd?.grossProfitMinor)],
          [t("Gross margin"), <span key="m" className="num">{formatBps(pl.grossMarginBps)}</span>],
          [t("Operating expenses"), pair(pl.operatingExpensesMinor, usd?.operatingExpensesMinor)],
          [t("Net profit"), pair(pl.netProfitMinor, usd?.netProfitMinor)],
          [t("Inventory at cost"), <Base key="i" minor={inventory} v={v} />],
          [t("Realized exchange result"), <Base key="r" minor={acc("7110") - acc("7210")} v={v} />],
          [t("Unrealized exchange result"), <Base key="n" minor={acc("7120") - acc("7220")} v={v} />],
        ]} />
        {v.view !== "EGP" && <p className="mt-3 text-muted">{t("USD results use the approved rate of each posting day. Balances use the current approved rate. Management information, not official statements.")}</p>}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Liquidity")}>
          <Table head={[["", false], ["EGP", true], ["USD", true], [t("Total in EGP books"), true]]} rows={[row(t("Cash"), cash), row(t("Bank"), bank), row(t("Receivables"), ar), row(t("Payables"), ap)]} foot={row(t("Available liquidity"), liquid)} />
          <p className="mt-2 text-muted">{t("USD balances are carried at the rates of their own transactions until revaluation.")}</p>
        </Card>
        <Card title={t("USD exposure")} action={<TextLink href="/simulator">{t("Rate simulator")}</TextLink>}>
          <Table head={[["", false], ["USD", true]]} rows={([["Cash and bank", x.cashAndBankMinor], ["Receivables", x.receivablesMinor], ["Payables", -x.payablesMinor], ["Ordered, not billed yet", -x.purchaseCommitmentsMinor], ["Sold, not invoiced yet", x.salesCommitmentsMinor]] as const).map(([l, n]) => [t(l), <Money key="m" minor={n || 0} currency="USD" />])} foot={[t("Net monetary exposure"), <Money key="m" minor={x.netMonetaryMinor} currency="USD" />]} />
        </Card>
        <Card title={t("Revenue and gross profit by month")} className="lg:col-span-2">
          {months.length ? <><ProfitChart data={months} /><details className="mt-3"><summary className="text-muted">{t("Show as table")}</summary><Table head={[[t("Month")], [t("Revenue"), true], [t("Gross profit"), true]]} rows={months.map((m) => [m.month, <Money key="r" minor={m.revenue} currency="EGP" />, <Money key="p" minor={m.profit} currency="EGP" />])} /></details></> : <p className="text-muted">{t("Nothing has been invoiced yet.")}</p>}
        </Card>
      </div>
    </>
  );
}
