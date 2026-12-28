import { notFound } from "next/navigation";
import { CommandDialog } from "@/components/command";
import { DocumentSheet } from "@/components/document";
import { PrintButton } from "@/components/print-button";
import { quoteFields } from "@/components/quote-fields";
import { Card, Money, PageHead, Status, Table, TextLink } from "@/components/ui";
import { formatQty, minorToDecimal } from "@/domain/money";
import { options, page } from "@/server/page";
import { col, one, rows } from "@/server/reports";

export default async function Quotation({ params }: { params: Promise<{ id: string }> }) {
  const { t, can, org, all, name } = await page("sales.view");
  const { id } = await params;
  const q = await one(org, `quotations/${id}`);
  if (!q) notFound();
  const [customers, products, versions] = await Promise.all([all("customers"), all("products"), rows(col(org, "quotationVersions").where("quotationId", "==", id))]);
  const open = q.status === "open" && can("sales.create");
  return (
    <>
      <div className="no-print"><PageHead title={`${t("Quotation")} ${q.number}`} sub={<span className="flex items-center gap-2"><Status value={q.status} t={t} />{t("Version {n}", { n: q.version })}{q.salesOrderId && <TextLink href={`/sales/${q.salesOrderId}`}>{t("Sales order")}</TextLink>}</span>}>
        <PrintButton label={t("Print or save PDF")} />
        {open && <CommandDialog command="quotation.revise" hidden={{ quotationId: id }} nest="content" label={t("Revise")} submit={t("Save new version")} fields={quoteFields(t, options(customers, (c) => `${c.name} (${c.currency})`), options(products, (p) => `${p.sku} · ${name(p)}`))}
          values={{ customerId: q.customerId, currency: q.currency, date: q.date, validUntil: q.validUntil, showSecondary: q.showSecondary, paymentTerms: q.paymentTerms ?? "", deliveryTerms: q.deliveryTerms ?? "", warranty: q.warranty ?? "", notes: q.notes ?? "", lines: q.lines.map((l: any) => ({ productId: l.productId, qty: formatQty(l.qtyMilli), unitPrice: minorToDecimal(l.unitPriceMinor), discount: l.discountBps ? minorToDecimal(l.discountBps) : "" })) }} />}
        {open && <CommandDialog command="quotation.accept" hidden={{ quotationId: id }} fields={[]} label={t("Customer accepted")} title={t("Turn this quotation into a sales order?")} submit={t("Create sales order")} primary goTo="/sales/:id" />}
      </PageHead></div>
      <DocumentSheet title="Quotation" number={`${q.number} v${q.version}`} party={q.customerName} currency={q.currency} netMinor={q.totalMinor} totalMinor={q.totalMinor}
        facts={[["Date", q.date], ["Valid until", q.validUntil], ["Contract currency", q.currency]]}
        lines={q.lines.map((l: any) => ({ ...l, descriptionAr: products.find((p) => p.id === l.productId)?.nameAr }))}
        secondaryRate={q.showSecondary && q.rate ? { rate: q.rate.exchangeRate, date: q.rate.exchangeRateDate } : null}
        notes={[["Payment terms", q.paymentTerms], ["Delivery terms", q.deliveryTerms], ["Warranty", q.warranty], ["Notes", q.notes]]} />
      {versions.length > 0 && <Card title={t("Earlier versions")} className="no-print mt-4"><Table head={[[t("Version")], [t("Date")], [t("Total"), true]]} rows={versions.sort((a, b) => b.version - a.version).map((x) => [x.version, <span className="num">{x.date}</span>, <Money minor={x.totalMinor} currency={x.currency} />])} /></Card>}
    </>
  );
}
