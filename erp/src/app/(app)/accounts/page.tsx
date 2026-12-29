import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, PageHead, Status, Table, TextLink } from "@/components/ui";
import { ACCOUNT_TYPES, choices, fieldsFor, VAT_LABELS } from "@/lib/fields";
import { formatBps } from "@/lib/i18n";
import { page } from "@/server/page";

export default async function Accounts() {
  const { t, can, all, name, today } = await page("ledger.view");
  const [accounts, periods, taxes] = await Promise.all([all("chartOfAccounts"), all("fiscalPeriods"), all("taxCodes")]);
  const f = fieldsFor(t);
  return (
    <>
      <PageHead title={t("Chart of accounts")} sub={t("Proposed chart. Your accountant should approve it before go-live.")}>
        {can("accounts.manage") && <CommandDialog command="account.create" label={t("New account")} submit={t("Save")} primary fields={[f.text("code", "Code", true), f.select("type", "Type", choices(t, ACCOUNT_TYPES)), f.text("name", "Name", true), f.text("nameAr", "Arabic name")]} />}
      </PageHead>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card><DataTable empty="" cols={[{ key: "c", label: t("Code") }, { key: "n", label: t("Name") }, { key: "ty", label: t("Type") }, { key: "cur", label: t("Currency") }]}
          rows={accounts.map((a) => ({ id: a.id, values: { c: a.code, n: `${a.name} ${a.nameAr}`, ty: t(ACCOUNT_TYPES[a.type as keyof typeof ACCOUNT_TYPES]), cur: a.currency ?? "" }, cells: { c: a.postable && can("reports.view") ? <TextLink href={`/reports?r=gl&account=${a.code}&from=${today.slice(0, 4)}-01-01&to=${today}`}>{a.code}</TextLink> : a.code, n: a.postable ? name(a) : <strong>{name(a)}</strong>, ty: t(ACCOUNT_TYPES[a.type as keyof typeof ACCOUNT_TYPES]), cur: a.currency ?? "–" } }))} /></Card>
        <div className="grid gap-4">
          <Card title={t("Fiscal periods")} action={can("periods.manage") && <CommandDialog command="period.open" label={t("Open a period")} submit={t("Open period")} fields={[f.text("period", "Period (YYYY-MM)", true)]} />}>
            <Table head={[[t("Period")], [t("Status")], [""]]} rows={periods.sort((a, b) => b.id.localeCompare(a.id)).map((p) => [<span className="num">{p.id}</span>, <Status value={p.status} t={t} />, p.status === "open" && can("periods.manage") && <CommandDialog command="period.close" hidden={{ period: p.id }} fields={[]} label={t("Close period")} title={t("Close {p}? No one can post to it afterwards.", { p: p.id })} submit={t("Close period")} />])} />
          </Card>
          <Card title={t("Tax codes")} action={can("settings.manage") && <CommandDialog command="taxCode.create" label={t("New tax code")} submit={t("Save")} note={t("Enter rates confirmed by your tax adviser. The system does not assume any.")} fields={[f.text("name", "Name", true), f.amount("rate", "Rate %")]} />}>
            {taxes.length ? <Table head={[[t("Name")], [t("Rate %"), true], [t("Tax Authority type")]]} rows={taxes.map((x) => [x.name, <span className="num">{formatBps(x.rateBps)}</span>, can("settings.manage") ? <CommandDialog command="taxCode.setEta" hidden={{ taxCodeId: x.id }} label={x.etaSubtype ?? t("Choose")} title={`${t("Tax Authority type")}: ${x.name}`} submit={t("Save")} note={t("Your tax adviser confirms which type applies.")} values={{ subtype: x.etaSubtype }} fields={[f.select("subtype", "Type", choices(t, VAT_LABELS))]} /> : x.etaSubtype ?? "–"])} /> : <p className="text-muted">{t("No tax codes. Documents post without tax until you add one.")}</p>}
          </Card>
        </div>
      </div>
    </>
  );
}
