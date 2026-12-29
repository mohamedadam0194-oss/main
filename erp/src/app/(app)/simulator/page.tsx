import { Card, Money, Note, PageHead, Table } from "@/components/ui";
import { margin, priceFor } from "@/domain/costing";
import { rateDeviationBps, scaleRate, toBase } from "@/domain/money";
import { formatBps } from "@/lib/i18n";
import { page } from "@/server/page";
import { sensitivity } from "@/server/reports";

export default async function Simulator({ searchParams }: { searchParams: Promise<{ change?: string }> }) {
  const { t, org, rate, all, name, can } = await page("reports.view");
  const typed = Number((await searchParams).change ?? "10");
  const change = Number.isFinite(typed) && typed > -90 && typed <= 500 ? typed : 10;
  if (!rate) return <><PageHead title={t("Rate simulator")} /><Note tone="warn">{t("Approve an exchange rate first.")}</Note></>;
  const bps = Math.round(change * 100);
  const [s, products, values] = await Promise.all([sensitivity(org, [bps]), all("products"), all("stockValuations")]);
  const newRate = scaleRate(rate.accountingRate, bps);
  // A price built on cost needs a cost: without one there is nothing to simulate.
  const hasPrice = (p: (typeof products)[number]) => !["cost_plus", "target_margin"].includes(p.pricing.method) || p.replacementCostUsdMinor != null || !!values.find((x) => x.id === p.id)?.qtyMilli;
  const priced = products.filter((p) => p.type === "stock" && p.pricing && hasPrice(p)).map((p) => {
    const v = values.find((x) => x.id === p.id);
    const unitCost = v?.qtyMilli ? Math.round((v.valueMinor * 1000) / v.qtyMilli) : null;
    const replacement = (p.replacementCostUsdMinor as number | undefined) ?? null;
    const cost = { landedCostMinor: unitCost ?? toBase(replacement ?? 0, "USD", rate.accountingRate), replacementCostUsdMinor: replacement ?? 0 };
    const now = priceFor(p.pricing, cost, rate.accountingRate);
    // Tomorrow's cost: only replacement cost moves with the rate. Without one the current cost stays.
    const next = priceFor(p.pricing, { ...cost, landedCostMinor: replacement ? toBase(replacement, "USD", newRate) : cost.landedCostMinor }, newRate);
    const replaceNow = replacement === null ? null : toBase(replacement, "USD", newRate);
    return { p, unitCost, now, next, replaceNow, marginAfter: replaceNow === null ? null : margin(now.egpMinor, replaceNow).marginBps };
  });
  return (
    <>
      <PageHead title={t("Rate simulator")} sub={t("What-if figures only. Nothing here changes prices, balances or journals.")}>
        <form className="flex items-end gap-2"><label className="grid gap-1">{t("Change in USD price (%)")}<input className="field num w-28" name="change" inputMode="decimal" defaultValue={change} /></label><button className="btn btn-primary">{t("Calculate")}</button></form>
      </PageHead>
      <div className="grid gap-4">
        <Card title={t("Effect on balances and orders")}>
          <Table head={[[t("USD price change")], [t("EGP for 1 USD"), true], [t("Gain or loss on net USD balances"), true], [t("Extra cost of orders not billed yet"), true]]}
            rows={[[t("Current approved rate"), <span key="r" className="num">{rate.accountingRate}</span>, "–", "–"], ...s.scenarios.map((x) => [<span key="c" className="num">{x.changeBps > 0 ? "+" : ""}{formatBps(x.changeBps)}</span>, <span key="r" className="num">{x.rate}</span>, <Money key="e" minor={x.exposureImpactMinor} currency="EGP" />, <Money key="p" minor={x.commitmentImpactMinor} currency="EGP" />])]} />
          <p className="mt-2 text-muted">{t("Net USD balances:")} <Money minor={s.exposure.netMonetaryMinor} currency="USD" /></p>
        </Card>
        {can("costs.view") && <Card title={t("Effect on prices at 1 USD = {rate} EGP", { rate: newRate })}>
          {priced.length ? <Table head={[[t("Product")], [t("Average cost now"), true], [t("Replacement cost then"), true], [t("Price now"), true], [t("Price then"), true], [t("Margin if price stays"), true]]}
            rows={priced.map((x) => [<span key="n"><span dir="ltr">{x.p.sku}</span> {name(x.p)}</span>, x.unitCost === null ? "–" : <Money key="c" minor={x.unitCost} currency="EGP" />, x.replaceNow === null ? "–" : <Money key="r" minor={x.replaceNow} currency="EGP" />, <Money key="p" minor={x.now.egpMinor} currency="EGP" />, <Money key="q" minor={x.next.egpMinor} currency="EGP" />, <span key="m" className="num">{formatBps(x.marginAfter)}</span>])} /> : <p className="text-muted">{t("Set a price rule and a USD replacement cost on products to see them here.")}</p>}
        </Card>}
        {rateDeviationBps(newRate, rate.accountingRate) > 2000 && <Note>{t("Changes above 20% are outside the standard scenarios.")}</Note>}
      </div>
    </>
  );
}
