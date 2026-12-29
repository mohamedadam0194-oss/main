import { notFound } from "next/navigation";
import { CommandDialog } from "@/components/command";
import { EInvoiceCard } from "@/components/e-invoice-card";
import { DocumentSheet } from "@/components/document";
import { PrintButton } from "@/components/print-button";
import { Card, Facts, Money, PageHead, Status, Table, TextLink } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { page } from "@/server/page";
import { col, one, rows } from "@/server/reports";

export default async function Invoice({ params }: { params: Promise<{ id: string }> }) {
  const { t, can, org, all, today } = await page("invoices.view");
  const { id } = await params;
  const x = await one(org, `invoices/${id}`);
  if (!x) notFound();
  const [products, payments] = await Promise.all([all("products"), rows(col(org, "paymentAllocations").where("documentId", "=", id))]);
  const f = fieldsFor(t);
  const reversed = x.documentStatus === "reversed";
  return (
    <>
      <div className="no-print">
        <PageHead title={`${t("Invoice")} ${x.number}`} sub={<span className="flex items-center gap-2"><Status value={reversed ? "reversed" : x.paymentStatus} t={t} />{x.partyName}</span>}>
          <PrintButton label={t("Print or save PDF")} />
          {!reversed && x.outstandingMinor === x.totalMinor && can("invoices.reverse") && <CommandDialog command="invoice.reverse" hidden={{ invoiceId: id }} label={t("Reverse")} submit={t("Reverse invoice")} danger values={{ date: today }} note={t("Posts an opposite entry and lets you invoice the order again.")} fields={[f.date(), f.reason()]} />}
        </PageHead>
        <Card className="mb-4"><Facts items={[[t("Outstanding"), <Money minor={x.outstandingMinor} currency={x.currency} />], [t("Total in EGP books"), <Money minor={x.totalBaseMinor} currency="EGP" />], [t("Rate"), <span className="num">{x.exchangeRate} ({x.exchangeRateDate}, {x.exchangeRateSource})</span>], [t("Sales order"), can("sales.view") ? <TextLink href={`/sales/${x.salesOrderId}`}>{x.salesOrderNumber}</TextLink> : x.salesOrderNumber], [t("Journal entry"), can("ledger.view") && <TextLink href={`/journal/${x.entryId}`}>{t("Open")}</TextLink>]]} /></Card>
        {payments.length > 0 && <Card title={t("Payments")} className="mb-4"><Table head={[[t("Date")], [t("Applied"), true], [t("Rate"), true], [t("Value received, EGP"), true], [t("Exchange gain or loss"), true], [""]]} rows={payments.map((p) => [<span className="num">{p.date}</span>, <Money minor={p.amountMinor} currency={p.currency} />, <span className="num">{p.settlementRate}</span>, <Money minor={p.settlementBaseMinor} currency="EGP" />, <Money minor={p.fxGainMinor} currency="EGP" />, p.reversed ? <Status value="reversed" t={t} /> : ""])} /></Card>}
        <EInvoiceCard invoice={x} org={org} t={t} can={can} />
      </div>
      <DocumentSheet title="Invoice" number={x.number} party={x.partyName} currency={x.currency} netMinor={x.netMinor} taxMinor={x.taxMinor} totalMinor={x.totalMinor}
        facts={[["Date", x.date], ["Due date", x.dueDate], ["Currency", x.currency], ...(reversed ? [["Status", "REVERSED"] as [string, string]] : [])]} lines={x.lines.map((l: any) => ({ ...l, descriptionAr: products.find((p) => p.id === l.productId)?.nameAr }))} notes={[]} />
    </>
  );
}
