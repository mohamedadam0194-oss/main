import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Base, Card, Money, PageHead } from "@/components/ui";
import { formatQty, toBase } from "@/domain/money";
import { choices, fieldsFor, WAREHOUSE_TYPES } from "@/lib/fields";
import { options, page } from "@/server/page";

export default async function Inventory() {
  const { t, can, all, recent, name, today, v, rate } = await page("stock.view");
  const [products, warehouses, balances, values, moves] = await Promise.all([all("products"), all("warehouses"), all("stockBalances"), all("stockValuations"), recent("stockMovements")]);
  const f = fieldsFor(t);
  const costs = can("costs.view");
  const stock = products.filter((p) => p.type === "stock");
  const po = options(stock, (p) => `${p.sku} · ${name(p)}`), wo = options(warehouses, (w) => w.name);
  const productName = (id: string) => name(products.find((p) => p.id === id) ?? {});
  const TYPES: Record<string, string> = { receipt: "Goods receipt", delivery: "Delivery", adjustment: "Adjustment", transfer: "Transfer", landed_cost: "Landed cost" };
  return (
    <>
      <PageHead title={t("Inventory")} sub={t("Book value is weighted average cost in EGP. It does not move with the exchange rate.")}>
        {can("stock.adjust") && <><CommandDialog command="stock.transfer" label={t("Transfer stock")} submit={t("Transfer stock")} values={{ date: today }} fields={[f.select("productId", "Product", po, true, { wide: true }), f.select("fromWarehouseId", "From", wo), f.select("toWarehouseId", "To", wo), f.amount("qty", "Quantity"), f.date()]} />
          <CommandDialog command="stock.adjust" label={t("Adjust stock")} submit={t("Post adjustment")} values={{ date: today }} fields={[f.select("productId", "Product", po, true, { wide: true }), f.select("warehouseId", "Warehouse", wo), f.select("direction", "Direction", choices(t, { increase: "Add", decrease: "Remove" })), f.amount("qty", "Quantity"), f.amount("unitCost", "Unit cost, EGP", true, { showIf: { name: "direction", in: ["increase"] } }), f.date(), f.reason()]} /></>}
        {can("warehouses.manage") && <CommandDialog command="warehouse.create" label={t("New warehouse")} submit={t("Save")} primary={!warehouses.length} fields={[f.text("name", "Name", true), f.select("type", "Type", choices(t, WAREHOUSE_TYPES))]} />}
      </PageHead>
      <div className="grid gap-4">
        <Card title={t("Stock and value")}>
          <DataTable empty={t("No stock items yet. Add products first.")} cols={[{ key: "p", label: t("Product") }, { key: "on", label: t("On hand"), numeric: true }, { key: "res", label: t("Reserved"), numeric: true }, { key: "av", label: t("Available"), numeric: true }, ...(costs ? [{ key: "val", label: t("Book value"), numeric: true }, { key: "rep", label: t("Replacement value"), numeric: true }, { key: "var", label: t("Difference"), numeric: true }] : [])]}
            rows={stock.map((p) => {
              const b = balances.filter((x) => x.productId === p.id);
              const on = b.reduce((s, x) => s + x.onHandMilli, 0), res = b.reduce((s, x) => s + x.reservedMilli, 0);
              const val = values.find((x) => x.id === p.id)?.valueMinor ?? 0;
              const rep = p.replacementCostUsdMinor != null && rate ? Math.round((toBase(p.replacementCostUsdMinor, "USD", rate.accountingRate) * on) / 1000) : null;
              return { id: p.id, values: { p: `${p.sku} ${p.nameEn} ${p.nameAr ?? ""}`, on, res, av: on - res, val, rep, var: rep === null ? null : rep - val }, cells: {
                p: <><span dir="ltr">{p.sku}</span> · {name(p)}{on / 1000 < p.minStock && <span className="ms-2 text-warn">{t("Below minimum")}</span>}<span className="block text-muted">{b.filter((x) => x.onHandMilli).map((x) => `${warehouses.find((w) => w.id === x.warehouseId)?.name}: ${formatQty(x.onHandMilli)}`).join(" · ")}</span></>,
                on: <span className="num">{formatQty(on)}</span>, res: <span className="num">{formatQty(res)}</span>, av: <strong className="num">{formatQty(on - res)}</strong>,
                ...(costs && { val: <Base minor={val} v={v} />, rep: rep === null ? "–" : <Money minor={rep} currency="EGP" />, var: rep === null ? "–" : <Money minor={rep - val} currency="EGP" /> }),
              } };
            })} />
        </Card>
        <Card title={t("Latest movements")}>
          <DataTable empty={t("No movements yet.")} cols={[{ key: "d", label: t("Date") }, { key: "ty", label: t("Type") }, { key: "p", label: t("Product") }, { key: "w", label: t("Warehouse") }, { key: "q", label: t("Quantity"), numeric: true }, ...(costs ? [{ key: "v", label: t("Value"), numeric: true }] : []), { key: "by", label: t("By") }]}
            rows={moves.map((m) => { const w = warehouses.find((x) => x.id === m.warehouseId)?.name ?? ""; return { id: m.id, values: { d: m.date, ty: t(TYPES[m.type] ?? m.type), p: productName(m.productId), w, q: m.qtyMilli, v: m.valueMinor, by: m.createdByName }, cells: { d: <span className="num">{m.date}</span>, ty: t(TYPES[m.type] ?? m.type), p: productName(m.productId), w, q: <span className="num">{formatQty(m.qtyMilli)}</span>, ...(costs && { v: <Money minor={m.valueMinor} currency="EGP" /> }), by: m.createdByName } }; })} />
        </Card>
      </div>
    </>
  );
}
