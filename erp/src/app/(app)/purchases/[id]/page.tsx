import { notFound } from "next/navigation";
import { CommandDialog } from "@/components/command";
import { Card, Facts, Money, PageHead, Status, Table, TextLink } from "@/components/ui";
import { formatQty, minorToDecimal } from "@/domain/money";
import { choices, fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";
import { col, one, rows } from "@/server/reports";

export default async function Purchase({ params }: { params: Promise<{ id: string }> }) {
  const { t, can, org, all, today, rate, actor } = await page("purchases.view");
  const { id } = await params;
  const po = await one(org, `purchaseOrders/${id}`);
  if (!po) notFound();
  const [receipts, bills, warehouses, taxes, treasury, suppliers, landed] = await Promise.all([rows(col(org, "goodsReceipts").where("purchaseOrderId", "==", id)), rows(col(org, "vendorBills").where("purchaseOrderId", "==", id)), all("warehouses"), all("taxCodes"), all("treasuryAccounts"), all("suppliers"), all("landedCosts")]);
  const f = fieldsFor(t);
  const costs = can("costs.view");
  const lines = po.lines.map((l: any, i: number) => ({ ...l, i }));
  const toReceive = lines.filter((l: any) => l.receivedMilli < l.qtyMilli), toBill = lines.filter((l: any) => l.billedMilli < l.receivedMilli);
  const open = ["approved", "partially_received"].includes(po.status);
  const usd = po.currency === "USD" && rate;
  return (
    <>
      <PageHead title={`${t("Purchase order")} ${po.number}`} sub={<span className="flex items-center gap-2"><Status value={po.status} t={t} />{po.supplierName}</span>}>
        {po.status === "draft" && can("purchases.approve") && (po.createdBy !== actor.uid || can("approvals.self")) && <CommandDialog command="po.approve" hidden={{ purchaseOrderId: id }} fields={[]} label={t("Approve")} title={t("Approve {n}?", { n: po.number })} submit={t("Approve order")} primary />}
        {open && toReceive.length > 0 && can("stock.receive") && <CommandDialog command="receipt.post" hidden={{ purchaseOrderId: id }} label={t("Receive goods")} submit={t("Post receipt")} primary note={usd ? t("Posts at the approved rate for the receipt date. Latest: 1 USD = {rate} EGP ({date}).", { rate: rate.accountingRate, date: rate.effectiveDate }) : undefined}
          values={{ date: today, lines: toReceive.map((l: any) => ({ lineIndex: l.i, item: l.description, qty: formatQty(l.qtyMilli - l.receivedMilli) })) }} fields={[f.select("warehouseId", "Warehouse", options(warehouses, (w) => w.name)), f.date(), f.lines("lines", "Items", [f.text("lineIndex", ""), f.text("item", "Item"), f.amount("qty", "Quantity received")], true)]} />}
        {toBill.length > 0 && can("bills.post") && <CommandDialog command="bill.post" hidden={{ purchaseOrderId: id }} label={t("Enter supplier bill")} submit={t("Post bill")} primary note={usd ? t("Posts at the approved rate for the bill date. Latest: 1 USD = {rate} EGP ({date}).", { rate: rate.accountingRate, date: rate.effectiveDate }) : undefined}
          values={{ date: today, lines: toBill.map((l: any) => ({ lineIndex: l.i, item: l.description, qty: formatQty(l.receivedMilli - l.billedMilli), unitPrice: minorToDecimal(l.unitPriceMinor) })) }} fields={[f.text("supplierInvoiceNo", "Supplier invoice number", true), f.date(), f.date("dueDate", "Due date", false), f.select("taxCodeId", "Recoverable tax", options(taxes, (x) => x.name), false), f.lines("lines", "Items", [f.text("lineIndex", ""), f.text("item", "Item"), f.amount("qty", "Quantity billed"), f.amount("unitPrice", `${t("Unit price")} ${po.currency}`)], true)]} />}
      </PageHead>
      <div className="grid gap-4">
        <Card><Facts items={[[t("Date"), <span className="num">{po.date}</span>], [t("Currency"), po.currency], ...(costs ? [[t("Total"), <Money minor={po.totalMinor} currency={po.currency} />] as [string, React.ReactNode]] : []), [t("Expected delivery"), po.expectedDate], [t("Payment terms"), po.paymentTerms], [t("Project reference"), po.projectReference], [t("Created by"), po.createdByName], [t("Approved by"), po.approvedByName]]} /></Card>
        <Card title={t("Items")}><Table head={[[t("Item")], [t("Ordered"), true], [t("Received"), true], [t("Billed"), true], ...(costs ? [[t("Unit price"), true], [t("Discount %"), true], [t("Net"), true]] as [string, boolean][] : [])]} rows={lines.map((l: any) => [l.description, <span className="num">{formatQty(l.qtyMilli)}</span>, <span className="num">{formatQty(l.receivedMilli)}</span>, <span className="num">{formatQty(l.billedMilli)}</span>, ...(costs ? [<Money minor={l.unitPriceMinor} currency={po.currency} />, <span className="num">{minorToDecimal(l.discountBps)}</span>, <Money minor={l.netMinor} currency={po.currency} />] : [])])} /></Card>
        {receipts.map((r) => (
          <Card key={r.id} title={`${t("Goods receipt")} ${r.number}`} action={can("bills.post") && <CommandDialog command="landedCost.post" hidden={{ receiptId: r.id }} label={t("Add landed cost")} submit={t("Post landed cost")} note={t("Freight, customs, clearance and transport. Leave out VAT you can recover. For each cost choose the account it was paid from, or the supplier to pay later.")} values={{ date: today, method: "value" }} fields={[
            f.date(), f.select("method", "Share between items by", choices(t, { value: "Purchase value", quantity: "Quantity", weight: "Weight", volume: "Volume" })),
            f.lines("components", "Costs", [f.text("description", "Description", true), f.currency(), f.amount("amount", "Amount"), f.select("treasuryAccountId", "Paid from", options(treasury, (a) => `${a.name} (${a.currency})`), false), f.select("supplierId", "Or owed to", options(suppliers, (s) => s.name), false), f.text("supplierInvoiceNo", "Their invoice number")]),
          ]} />}>
            <p className="text-muted"><span className="num">{r.date}</span> · {warehouses.find((w) => w.id === r.warehouseId)?.name}{r.currency === "USD" && <span className="num"> · 1 USD = {r.exchangeRate} EGP ({r.exchangeRateDate})</span>}</p>
            {costs && <Table head={[[t("Item")], [t("Quantity"), true], [t("Product cost"), true], [t("Landed cost added"), true], [t("Cost per unit"), true]]} rows={r.lines.map((l: any) => {
              const extra = landed.filter((x) => x.receiptId === r.id).flatMap((x) => x.allocations).filter((x: any) => x.productId === l.productId).reduce((s: number, x: any) => s + x.totalMinor, 0);
              return [l.description, <span className="num">{formatQty(l.qtyMilli)}</span>, <Money minor={l.baseMinor} currency="EGP" />, <Money minor={extra} currency="EGP" />, <Money minor={Math.round(((l.baseMinor + extra) * 1000) / l.qtyMilli)} currency="EGP" />];
            })} />}
          </Card>
        ))}
        {costs && bills.length > 0 && <Card title={t("Supplier bills")}><Table head={[[t("Number")], [t("Supplier invoice number")], [t("Date")], [t("Total"), true], [t("Outstanding"), true], [t("Status")]]} rows={bills.map((b) => [can("ledger.view") ? <TextLink href={`/journal/${b.entryId}`}>{b.number}</TextLink> : b.number, b.supplierInvoiceNo, <span className="num">{b.date}</span>, <Money minor={b.totalMinor} currency={b.currency} />, <Money minor={b.outstandingMinor} currency={b.currency} />, <Status value={b.paymentStatus} t={t} />])} /></Card>}
      </div>
    </>
  );
}
