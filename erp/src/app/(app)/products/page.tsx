import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead } from "@/components/ui";
import { priceFor } from "@/domain/costing";
import { minorToDecimal, toBase } from "@/domain/money";
import { choices, fieldsFor, ITEM_TYPE_LABELS, PRICING, PRODUCT_TYPES, UNIT_LABELS } from "@/lib/fields";
import { page } from "@/server/page";

export default async function Products() {
  const { t, can, all, name, rate, v } = await page("products.view");
  const [products, values] = await Promise.all([all("products"), all("stockValuations")]);
  const f = fieldsFor(t);
  const costs = can("costs.view");
  return (
    <>
      <PageHead title={t("Products")} sub={rate ? t("Price list calculated at 1 USD = {rate} EGP. Issued quotations and invoices never change.", { rate: rate.accountingRate }) : undefined}>
        {can("products.manage") && <CommandDialog command="product.create" label={t("New product")} submit={t("Save")} primary values={{ type: "stock", unit: "pcs", weightGrams: "0", volumeCm3: "0", minStock: "0" }} fields={[
          f.text("sku", "SKU", true), f.select("type", "Type", choices(t, PRODUCT_TYPES)), f.text("nameEn", "English name", true), f.text("nameAr", "Arabic name"), f.text("brand", "Brand"), f.text("model", "Model"), f.text("category", "Category"), f.text("barcode", "Barcode"),
          f.text("unit", "Unit", true), { ...f.text("minStock", "Minimum stock"), type: "number" }, { ...f.text("weightGrams", "Weight (g)"), type: "number" }, { ...f.text("volumeCm3", "Volume (cm³)"), type: "number" }, f.amount("replacementCostUsd", "Replacement cost, USD", false),
        ]} />}
      </PageHead>
      <Card>
        <DataTable empty={t("No products yet.")} cols={[{ key: "sku", label: t("SKU") }, { key: "name", label: t("Name") }, { key: "brand", label: t("Brand") }, ...(costs ? [{ key: "last", label: t("Last purchase"), numeric: true }, { key: "avg", label: t("Average cost"), numeric: true }, { key: "rep", label: t("Replacement cost"), numeric: true }] : []), { key: "egp", label: t("Price, EGP"), numeric: true }, { key: "usd", label: t("Price, USD"), numeric: true }, { key: "act", label: "" }]}
          rows={products.map((p) => {
            const val = values.find((x) => x.id === p.id);
            const avg = val?.qtyMilli ? Math.round((val.valueMinor * 1000) / val.qtyMilli) : null;
            const rep = (p.replacementCostUsdMinor as number | undefined) ?? null;
            const landed = avg ?? (rep !== null && rate ? toBase(rep, "USD", rate.accountingRate) : null);
            const needsCost = p.pricing && (p.pricing.method === "cost_plus" || p.pricing.method === "target_margin");
            const price = p.pricing && rate && (!needsCost || landed !== null) ? priceFor(p.pricing, { landedCostMinor: landed ?? 0, replacementCostUsdMinor: rep ?? 0 }, rate.accountingRate) : null;
            return {
              id: p.id, values: { sku: p.sku, name: `${p.nameEn} ${p.nameAr ?? ""}`, brand: p.brand ?? "", last: p.lastPurchase?.unitPriceMinor ?? 0, avg, rep, egp: price?.egpMinor ?? 0, usd: price?.usdMinor ?? 0 },
              cells: {
                sku: <span dir="ltr">{p.sku}</span>, name: <>{name(p)}<span className="block text-muted">{t(PRODUCT_TYPES[p.type as keyof typeof PRODUCT_TYPES])}</span></>, brand: p.brand ?? "–",
                ...(costs && { last: p.lastPurchase ? <Money minor={p.lastPurchase.unitPriceMinor} currency={p.lastPurchase.currency} /> : "–", avg: avg === null ? "–" : <Money minor={avg} currency="EGP" />, rep: rep === null ? "–" : <><Money minor={rep} currency="USD" />{v.view !== "USD" && rate && <span className="block text-muted"><Money minor={toBase(rep, "USD", rate.accountingRate)} currency="EGP" /></span>}</> }),
                egp: price ? <Money minor={price.egpMinor} currency="EGP" /> : "–", usd: price ? <Money minor={price.usdMinor} currency="USD" /> : "–",
                act: can("products.manage") && <div className="flex justify-end gap-2"><CommandDialog command="product.setPricing" hidden={{ productId: p.id }} label={t("Set price")} title={`${t("Set price")}: ${name(p)}`} submit={t("Save price rule")} values={{ method: p.pricing?.method ?? "", price: p.pricing?.priceMinor ? minorToDecimal(p.pricing.priceMinor) : "", percent: p.pricing?.markupBps ?? p.pricing?.targetMarginBps ? minorToDecimal(p.pricing.markupBps ?? p.pricing.targetMarginBps) : "", replacementCostUsd: rep === null ? "" : minorToDecimal(rep) }} fields={[
                  f.select("method", "Pricing method", choices(t, PRICING)), f.amount("price", "Price in the method's currency", true, { showIf: { name: "method", in: ["fixed_egp", "fixed_usd", "usd_linked"] } }), f.amount("percent", "Percentage", true, { showIf: { name: "method", in: ["cost_plus", "target_margin"] } }), f.amount("replacementCostUsd", "Replacement cost, USD", false),
                ]} /><CommandDialog command="product.setEta" hidden={{ productId: p.id }} label={t("E-invoice code")} title={`${t("E-invoice code")}: ${name(p)}`} submit={t("Save")} note={t("Use the code registered for this item on the Tax Authority's portal.")} values={{ itemType: p.etaItemType, itemCode: p.etaItemCode, unit: p.etaUnit }} fields={[f.select("itemType", "Coding system", choices(t, ITEM_TYPE_LABELS)), f.text("itemCode", "Item code", true), f.select("unit", "Unit", choices(t, UNIT_LABELS))]} /></div>,
              },
            };
          })} />
      </Card>
    </>
  );
}
