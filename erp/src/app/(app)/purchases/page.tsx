import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead, Status, TextLink } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";

export default async function Purchases() {
  const { t, can, recent, all, name, today } = await page("purchases.view");
  const [list, suppliers, products] = await Promise.all([recent("purchaseOrders"), all("suppliers"), all("products")]);
  const f = fieldsFor(t);
  return (
    <>
      <PageHead title={t("Purchase orders")} sub={t("An order posts nothing to the accounts. The goods receipt and the supplier bill do.")}>
        {can("purchases.create") && <CommandDialog command="po.create" label={t("New purchase order")} submit={t("Create order")} primary goTo="/purchases/:id" values={{ date: today }} fields={[
          f.select("supplierId", "Supplier", options(suppliers, (s) => `${s.name} (${s.currency})`)), f.currency(), f.date(), f.date("expectedDate", "Expected delivery", false), f.text("paymentTerms", "Payment terms"), f.text("projectReference", "Project reference"),
          f.lines("lines", "Items", [f.select("productId", "Product", options(products.filter((p) => p.type === "stock"), (p) => `${p.sku} · ${name(p)}`)), f.amount("qty", "Quantity"), f.amount("unitPrice", "Unit price"), f.amount("discount", "Discount %", false)]),
        ]} />}
      </PageHead>
      <Card><DataTable empty={t("No purchase orders yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "s", label: t("Supplier") }, ...(can("costs.view") ? [{ key: "tot", label: t("Total"), numeric: true }] : []), { key: "st", label: t("Status") }]}
        rows={list.map((p) => ({ id: p.id, values: { no: p.number, d: p.date, s: p.supplierName, tot: p.totalMinor, st: p.status }, cells: { no: <TextLink href={`/purchases/${p.id}`}>{p.number}</TextLink>, d: <span className="num">{p.date}</span>, s: p.supplierName, ...(can("costs.view") && { tot: <Money minor={p.totalMinor} currency={p.currency} /> }), st: <Status value={p.status} t={t} /> } }))} /></Card>
    </>
  );
}
