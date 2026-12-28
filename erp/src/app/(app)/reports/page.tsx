import Link from "next/link";
import { clsx } from "clsx";
import { PrintButton } from "@/components/print-button";
import { Card, Money, Note, PageHead, Table, TextLink } from "@/components/ui";
import { DomainError } from "@/domain/errors";
import { translateError } from "@/lib/i18n";
import { page } from "@/server/page";
import { buildReport, reportParams, REPORTS, type Cell, type ReportId, type ReportTable } from "@/server/report-tables";

const show = (c: Cell) => (c === null ? "" : typeof c === "string" ? c : <Money minor={c.minor} currency={c.currency} />);

export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { t, org, today, all, name, locale } = await page("reports.view");
  const p = reportParams(await searchParams, today);
  const accounts = p.r === "gl" ? (await all("chartOfAccounts")).filter((a) => a.postable) : [];
  let report: ReportTable | null = null;
  let problem = "";
  try {
    report = await buildReport(org, p, t, name);
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    problem = translateError(locale, e);
  }
  const query = new URLSearchParams({ from: p.from, to: p.to, account: p.account });
  const dated = !["ar", "ap", "stock", "check"].includes(p.r);
  return (
    <>
      <PageHead title={t("Reports")}>
        <PrintButton label={t("Print or save PDF")} />
        <a className="btn" href={`/api/export/${p.r}?${query}&format=xlsx`}>{t("Excel")}</a>
        <a className="btn" href={`/api/export/${p.r}?${query}&format=csv`}>{t("CSV")}</a>
      </PageHead>
      <nav aria-label={t("Reports")} className="no-print mb-4 flex flex-wrap gap-1">
        {(Object.keys(REPORTS) as ReportId[]).map((r) => <Link key={r} href={`/reports?r=${r}&${query}`} aria-current={r === p.r ? "page" : undefined} className={clsx("rounded-md px-2.5 py-1.5", r === p.r ? "bg-action font-medium text-on-action" : "hover:bg-tint")}>{t(REPORTS[r])}</Link>)}
      </nav>
      {dated && <form className="no-print mb-4 flex flex-wrap items-end gap-3">
        <input type="hidden" name="r" value={p.r} />
        {p.r === "gl" && <label className="grid gap-1">{t("Account")}<select name="account" defaultValue={p.account} className="field">{accounts.map((a) => <option key={a.code} value={a.code}>{a.code} {name(a)}</option>)}</select></label>}
        {p.r !== "bs" && <label className="grid gap-1">{t("From")}<input type="date" name="from" defaultValue={p.from} className="field" /></label>}
        <label className="grid gap-1">{t("To")}<input type="date" name="to" defaultValue={p.to} className="field" /></label>
        <button className="btn btn-primary">{t("Show")}</button>
      </form>}
      {problem && <Note tone="warn">{problem}</Note>}
      {report && <Card title={report.title}>
        {report.note && <p className="mb-3 max-w-prose text-muted">{report.note}</p>}
        {(report.rows.length > 0 || p.r !== "check") && <Table head={report.head} rows={report.rows.map((r) => r.cells.map((c, i) => {
          const body = i === 0 && r.href && typeof c === "string" ? <TextLink href={r.href}>{c}</TextLink> : show(c);
          return r.strong ? <strong className="font-semibold">{body}</strong> : body;
        }))} />}
      </Card>}
    </>
  );
}
