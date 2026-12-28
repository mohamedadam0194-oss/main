import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { quoteFields } from "@/components/quote-fields";
import { Card, Money, PageHead, Status, TextLink } from "@/components/ui";
import { addDays } from "@/domain/fx";
import { options, page } from "@/server/page";

export default async function Quotations() {
  const { t, can, recent, all, name, today } = await page("sales.view");
  const [list, customers, products] = await Promise.all([recent("quotations"), all("customers"), all("products")]);
  return (
    <>
      <PageHead title={t("Quotations")}>{can("sales.create") && <CommandDialog command="quotation.create" label={t("New quotation")} submit={t("Create quotation")} primary goTo="/quotations/:id" values={{ date: today, validUntil: addDays(today, 7) }} fields={quoteFields(t, options(customers, (c) => `${c.name} (${c.currency})`), options(products, (p) => `${p.sku} · ${name(p)}`))} />}</PageHead>
      <Card><DataTable empty={t("No quotations yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "c", label: t("Customer") }, { key: "tot", label: t("Total"), numeric: true }, { key: "v", label: t("Valid until") }, { key: "st", label: t("Status") }]}
        rows={list.map((q) => ({ id: q.id, values: { no: q.number, d: q.date, c: q.customerName, tot: q.totalMinor, v: q.validUntil, st: q.status }, cells: { no: <TextLink href={`/quotations/${q.id}`}>{q.number} v{q.version}</TextLink>, d: <span className="num">{q.date}</span>, c: q.customerName, tot: <Money minor={q.totalMinor} currency={q.currency} />, v: <span className="num">{q.validUntil}</span>, st: <Status value={q.status} t={t} /> } }))} /></Card>
    </>
  );
}
