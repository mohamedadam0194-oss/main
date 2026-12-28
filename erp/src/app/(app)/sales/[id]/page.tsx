import { notFound } from "next/navigation";
import { CommandDialog } from "@/components/command";
import { Card, Facts, Money, PageHead, Status, Table, TextLink } from "@/components/ui";
import { formatQty, minorToDecimal } from "@/domain/money";
import { fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";
import { col, one, rows } from "@/server/reports";

export default async function SalesOrder({ params }: { params: Promise<{ id: string }> }) {
  const { t, can, org, all, today, rate } = await page("sales.view");
  const { id } = await params;
  const so = await one(org, `salesOrders/${id}`);
  if (!so) notFound();
  const [deliveries, invoices, warehouses, taxes] = await Promise.all([rows(col(org, "deliveryOrders").where("salesOrderId", "==", id)), rows(col(org, "invoices").where("salesOrderId", "==", id)), all("warehouses"), all("taxCodes")]);
  const f = fieldsFor(t);
  const lines = so.lines.map((l: any, i: number) => ({ ...l, i }));
  const toDeliver = lines.filter((l: any) => l.type === "stock" && l.deliveredMilli < l.qtyMilli);
  const ready = (l: any) => (l.type === "stock" ? l.deliveredMilli : l.qtyMilli) - l.invoicedMilli;
  const toInvoice = lines.filter((l: any) => ready(l) > 0);
  const confirmed = so.status === "confirmed";
  const costs = can("costs.view");
  return (
    <>
      <PageHead title={`${t("Sales order")} ${so.number}`} sub={<span className="flex items-center gap-2"><Status value={so.status} t={t} />{so.customerName}</span>}>
        {so.status === "draft" && can("sales.confirm") && <CommandDialog command="order.confirm" hidden={{ salesOrderId: id }} label={t("Confirm and reserve")} submit={t("Confirm order")} primary note={t("Reserves the stock that is available now. The rest can be delivered once it arrives.")} fields={[f.select("warehouseId", "Deliver from", options(warehouses, (w) => w.name))]} />}
        {confirmed && toDeliver.length > 0 && can("stock.deliver") && <CommandDialog command="delivery.post" hidden={{ salesOrderId: id }} label={t("Deliver")} submit={t("Post delivery")} primary values={{ date: today, lines: toDeliver.map((l: any) => ({ lineIndex: l.i, item: l.description, qty: formatQty(l.qtyMilli - l.deliveredMilli) })) }} fields={[f.date(), f.lines("lines", "Items", [f.text("lineIndex", ""), f.text("item", "Item"), f.amount("qty", "Quantity delivered")], true)]} />}
        {confirmed && toInvoice.length > 0 && can("invoices.post") && <CommandDialog command="invoice.post" hidden={{ salesOrderId: id }} label={t("Invoice")} submit={t("Post invoice")} primary note={so.currency === "USD" && rate ? t("Posts at the approved rate for the invoice date. Latest: 1 USD = {rate} EGP ({date}).", { rate: rate.accountingRate, date: rate.effectiveDate }) : undefined} values={{ date: today, lines: toInvoice.map((l: any) => ({ lineIndex: l.i, item: l.description, qty: formatQty(ready(l)) })) }} fields={[f.date(), f.date("dueDate", "Due date", false), f.select("taxCodeId", "Tax", options(taxes, (x) => x.name), false), f.lines("lines", "Items", [f.text("lineIndex", ""), f.text("item", "Item"), f.amount("qty", "Quantity invoiced")], true)]} />}
      </PageHead>
      <div className="grid gap-4">
        <Card><Facts items={[[t("Date"), <span className="num">{so.date}</span>], [t("Currency"), so.currency], [t("Total"), <Money minor={so.totalMinor} currency={so.currency} />], [t("Warehouse"), warehouses.find((w) => w.id === so.warehouseId)?.name], [t("Delivery"), <Status value={so.deliveryStatus} t={t} />], [t("Created by"), so.createdByName], [t("Quotation"), so.quotationId && <TextLink href={`/quotations/${so.quotationId}`}>{t("Open")}</TextLink>]]} /></Card>
        <Card title={t("Items")}><Table head={[[t("Item")], [t("Ordered"), true], [t("Reserved"), true], [t("Delivered"), true], [t("Invoiced"), true], [t("Unit price"), true], [t("Discount %"), true], [t("Net"), true]]} rows={lines.map((l: any) => [l.description, <span className="num">{formatQty(l.qtyMilli)}</span>, <span className="num">{l.type === "stock" ? formatQty(l.reservedMilli) : "–"}</span>, <span className="num">{l.type === "stock" ? formatQty(l.deliveredMilli) : "–"}</span>, <span className="num">{formatQty(l.invoicedMilli)}</span>, <Money minor={l.unitPriceMinor} currency={so.currency} />, <span className="num">{minorToDecimal(l.discountBps)}</span>, <Money minor={l.netMinor} currency={so.currency} />])} /></Card>
        {deliveries.length > 0 && <Card title={t("Deliveries")}><Table head={[[t("Number")], [t("Date")], [t("Items")], ...(costs ? [[t("Cost of sales"), true] as [string, boolean]] : [])]} rows={deliveries.map((d) => [d.number, <span className="num">{d.date}</span>, d.lines.map((l: any) => `${l.description} × ${formatQty(l.qtyMilli)}`).join(", "), ...(costs ? [<Money minor={d.costMinor} currency="EGP" />] : [])])} /></Card>}
        {invoices.length > 0 && <Card title={t("Invoices")}><Table head={[[t("Number")], [t("Date")], [t("Total"), true], [t("Outstanding"), true], [t("Status")]]} rows={invoices.map((x) => [can("invoices.view") ? <TextLink href={`/invoices/${x.id}`}>{x.number}</TextLink> : x.number, <span className="num">{x.date}</span>, <Money minor={x.totalMinor} currency={x.currency} />, <Money minor={x.outstandingMinor} currency={x.currency} />, <Status value={x.documentStatus === "reversed" ? "reversed" : x.paymentStatus} t={t} />])} /></Card>}
      </div>
    </>
  );
}
