import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead, Status, TextLink } from "@/components/ui";
import { page } from "@/server/page";

export default async function Bills() {
  const { t, can, recent, today } = await page("purchases.view");
  if (!can("costs.view")) return <PageHead title={t("Supplier bills")} sub={t("Your role does not include purchase costs.")} />;
  const list = await recent("vendorBills");
  return (
    <>
      <PageHead title={t("Supplier bills")} sub={t("Bills are entered from their purchase order, so quantity and price are matched to the order and the receipt.")} />
      <Card><DataTable empty={t("No supplier bills yet. Open a received purchase order to enter one.")} cols={[{ key: "no", label: t("Number") }, { key: "s", label: t("Supplier") }, { key: "inv", label: t("Supplier invoice number") }, { key: "due", label: t("Due date") }, { key: "tot", label: t("Total"), numeric: true }, { key: "out", label: t("Outstanding"), numeric: true }, { key: "rate", label: t("Rate"), numeric: true }, { key: "book", label: t("Book value"), numeric: true }, { key: "st", label: t("Status") }]}
        rows={list.map((b) => {
          const st = b.outstandingMinor > 0 && b.dueDate < today ? "overdue" : b.paymentStatus;
          return { id: b.id, values: { no: b.number, s: b.partyName, inv: b.supplierInvoiceNo, due: b.dueDate, tot: b.totalMinor, out: b.outstandingMinor, rate: Number(b.exchangeRate), book: b.outstandingBaseMinor, st }, cells: { no: can("ledger.view") ? <TextLink href={`/journal/${b.entryId}`}>{b.number}</TextLink> : b.number, s: b.partyName, inv: b.supplierInvoiceNo, due: <span className="num">{b.dueDate}</span>, tot: <Money minor={b.totalMinor} currency={b.currency} />, out: <Money minor={b.outstandingMinor} currency={b.currency} />, rate: <span className="num">{b.exchangeRate}</span>, book: <Money minor={b.outstandingBaseMinor} currency="EGP" />, st: <Status value={st} t={t} /> } };
        })} /></Card>
    </>
  );
}
