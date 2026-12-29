import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Note, PageHead, Status } from "@/components/ui";
import { choices, fieldsFor } from "@/lib/fields";
import { page } from "@/server/page";

export default async function Rates() {
  const { t, can, rate, today, recent, actor } = await page("rates.view");
  const f = fieldsFor(t);
  const list = await recent("exchangeRates");
  return (
    <>
      <PageHead title={t("Exchange rates")} sub={t("Quoted as 1 USD = X EGP. Postings use the latest approved accounting rate. Approved rates are never edited or deleted.")}>
        {can("rates.create") && <CommandDialog command="rate.create" label={t("New rate")} primary submit={t("Send for approval")} values={{ effectiveDate: today, effectiveTime: "00:00", kind: "accounting", scope: "general" }} fields={[
          f.date("effectiveDate", "Effective date"), { ...f.text("effectiveTime", "Effective time", true), type: "time" },
          f.select("kind", "Use", choices(t, { accounting: "Accounting (postings)", commercial: "Commercial (pricing only)" })),
          f.select("scope", "Applies to", choices(t, { general: "Whole company", bank: "One bank", supplier: "One supplier", customer: "One customer" }), true, { showIf: { name: "kind", in: ["commercial"] } }),
          f.text("scopeName", "Bank, supplier or customer", false, { showIf: { name: "kind", in: ["commercial"] } }),
          f.amount("accountingRate", "EGP for 1 USD"), f.amount("buyingRate", "Bank buying rate", false), f.amount("sellingRate", "Bank selling rate", false),
          f.text("source", "Source", true), f.text("bankReference", "Bank reference"), { ...f.text("notes", "Notes"), type: "textarea" },
        ]} />}
      </PageHead>
      {!rate && <Note tone="warn">{t("There is no approved USD rate yet, so USD documents cannot be posted.")}</Note>}
      <Card>
        <DataTable empty={t("No exchange rates yet. Add today's rate to start working in USD.")} cols={[{ key: "date", label: t("Effective") }, { key: "rate", label: t("EGP for 1 USD"), numeric: true }, { key: "buy", label: t("Buying"), numeric: true }, { key: "sell", label: t("Selling"), numeric: true }, { key: "kind", label: t("Use") }, { key: "source", label: t("Source") }, { key: "status", label: t("Status") }, { key: "by", label: t("Entered by") }, { key: "ok", label: t("Decided by") }, { key: "act", label: "" }]}
          rows={list.map((r) => ({
            id: r.id, values: { date: `${r.effectiveDate} ${r.effectiveTime}`, rate: Number(r.accountingRate), buy: Number(r.buyingRate ?? 0), sell: Number(r.sellingRate ?? 0), kind: r.kind, source: r.source, status: r.status, by: r.createdByName, ok: r.decidedByName ?? "" },
            cells: {
              date: <span className="num">{r.effectiveDate} {r.effectiveTime}</span>, rate: <strong className="num">{r.accountingRate}</strong>, buy: <span className="num">{r.buyingRate ?? "–"}</span>, sell: <span className="num">{r.sellingRate ?? "–"}</span>,
              kind: <>{t(r.kind === "accounting" ? "Accounting" : "Commercial")}{r.scopeName && ` · ${r.scopeName}`}</>, source: r.source, status: <Status value={r.status} t={t} />, by: r.createdByName, ok: r.decidedByName ?? "–",
              act: r.status === "pending" && can("rates.approve") && (r.createdBy !== actor.uid || can("approvals.self")) && <span className="flex justify-end gap-2"><CommandDialog command="rate.approve" hidden={{ rateId: r.id }} fields={[]} label={t("Approve")} title={t("Approve 1 USD = {rate} EGP for {date}?", { rate: r.accountingRate, date: r.effectiveDate })} submit={t("Approve rate")} primary /><CommandDialog command="rate.reject" hidden={{ rateId: r.id }} fields={[f.reason()]} label={t("Reject")} submit={t("Reject rate")} danger /></span>,
            },
          }))} />
      </Card>
    </>
  );
}
