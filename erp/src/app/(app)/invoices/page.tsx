import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead, Status, TextLink } from "@/components/ui";
import { page } from "@/server/page";

export default async function Invoices() {
  const { t, recent, today } = await page("invoices.view");
  const [list, sent] = await Promise.all([recent("invoices"), recent("eInvoices")]);
  const eta = new Map(sent.toReversed().map((e) => [e.invoiceId as string, e.status as string]));
  return (
    <>
      <PageHead title={t("Invoices")} sub={t("Invoices are raised from a confirmed sales order, for what was delivered or performed.")} />
      <Card><DataTable empty={t("No invoices yet.")} cols={[{ key: "no", label: t("Number") }, { key: "c", label: t("Customer") }, { key: "d", label: t("Date") }, { key: "due", label: t("Due date") }, { key: "tot", label: t("Total"), numeric: true }, { key: "out", label: t("Outstanding"), numeric: true }, { key: "rate", label: t("Rate"), numeric: true }, { key: "base", label: t("Total in EGP books"), numeric: true }, { key: "st", label: t("Status") }, { key: "eta", label: t("E-invoice") }]}
        rows={list.map((x) => {
          const st = x.documentStatus === "reversed" ? "reversed" : x.outstandingMinor > 0 && x.dueDate < today ? "overdue" : x.paymentStatus;
          return { id: x.id, values: { no: x.number, c: x.partyName, d: x.date, due: x.dueDate, tot: x.totalMinor, out: x.outstandingMinor, rate: Number(x.exchangeRate), base: x.totalBaseMinor, st, eta: eta.get(x.id) ?? "" }, cells: { no: <TextLink href={`/invoices/${x.id}`}>{x.number}</TextLink>, c: x.partyName, d: <span className="num">{x.date}</span>, due: <span className="num">{x.dueDate}</span>, tot: <Money minor={x.totalMinor} currency={x.currency} />, out: <Money minor={x.outstandingMinor} currency={x.currency} />, rate: <span className="num">{x.exchangeRate}</span>, base: <Money minor={x.totalBaseMinor} currency="EGP" />, st: <Status value={st} t={t} />, eta: eta.has(x.id) ? <Status value={eta.get(x.id)!} t={t} /> : "–" } };
        })} /></Card>
    </>
  );
}
