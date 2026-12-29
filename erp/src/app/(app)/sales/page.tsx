import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { saleLines } from "@/components/quote-fields";
import { Card, Money, PageHead, Status, TextLink } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";

export default async function Sales() {
  const { t, can, recent, all, name, today } = await page("sales.view");
  const [list, customers, products] = await Promise.all([recent("salesOrders"), all("customers"), all("products")]);
  const f = fieldsFor(t);
  return (
    <>
      <PageHead title={t("Sales orders")}>{can("sales.create") && <CommandDialog command="order.create" label={t("New sales order")} submit={t("Create order")} primary goTo="/sales/:id" values={{ date: today }} fields={[f.select("customerId", "Customer", options(customers, (c) => `${c.name} (${c.currency})`)), f.currency(), f.date(), saleLines(t, options(products, (p) => `${p.sku} · ${name(p)}`))]} />}</PageHead>
      <Card><DataTable empty={t("No sales orders yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "c", label: t("Customer") }, { key: "tot", label: t("Total"), numeric: true }, { key: "st", label: t("Status") }, { key: "del", label: t("Delivery") }]}
        rows={list.map((s) => ({ id: s.id, values: { no: s.number, d: s.date, c: s.customerName, tot: s.totalMinor, st: s.status, del: s.deliveryStatus }, cells: { no: <TextLink href={`/sales/${s.id}`}>{s.number}</TextLink>, d: <span className="num">{s.date}</span>, c: s.customerName, tot: <Money minor={s.totalMinor} currency={s.currency} />, st: <Status value={s.status} t={t} />, del: <Status value={s.deliveryStatus} t={t} /> } }))} /></Card>
    </>
  );
}
