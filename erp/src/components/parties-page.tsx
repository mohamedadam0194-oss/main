import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { page } from "@/server/page";

export async function PartiesPage({ kind }: { kind: "customer" | "supplier" }) {
  const { t, can, all, name } = await page("parties.view");
  const customer = kind === "customer";
  const [list, balances] = await Promise.all([all(customer ? "customers" : "suppliers"), all("partyBalances")]);
  const f = fieldsFor(t);
  const showMoney = can(customer ? "invoices.view" : "treasury.view");
  return (
    <>
      <PageHead title={t(customer ? "Customers" : "Suppliers")}>
        {can("parties.manage") && <CommandDialog command="party.create" hidden={{ kind }} label={t(customer ? "New customer" : "New supplier")} submit={t("Save")} primary values={{ paymentTermsDays: "0" }} fields={[
          f.text("name", "Name", true), f.text("nameAr", "Arabic name"), f.currency("currency", "Default currency"), { ...f.text("paymentTermsDays", "Payment terms (days)"), type: "number" },
          ...(customer ? [f.text("segment", "Segment"), f.amount("creditLimitEgp", "EGP credit limit", false), f.amount("creditLimitUsd", "USD credit limit", false)] : []),
          f.text("taxNumber", "Tax number"), f.text("phone", "Phone"), { ...f.text("email", "Email"), type: "email" }, { ...f.text("address", "Address"), type: "textarea" },
        ]} />}
      </PageHead>
      <Card>
        <DataTable empty={t(customer ? "No customers yet." : "No suppliers yet.")} cols={[{ key: "no", label: t("Number") }, { key: "name", label: t("Name") }, { key: "cur", label: t("Currency") }, { key: "terms", label: t("Payment terms (days)"), numeric: true }, ...(showMoney ? [{ key: "egp", label: t(customer ? "Owes us, EGP" : "We owe, EGP"), numeric: true }, { key: "usd", label: t(customer ? "Owes us, USD" : "We owe, USD"), numeric: true }] : [])]}
          rows={list.map((p) => {
            const owed = (currency: string): number => balances.find((x) => x.id === `${kind}_${p.id}_${currency}`)?.originalMinor ?? 0;
            const egp = owed("EGP"), usd = owed("USD");
            return { id: p.id, values: { no: p.number, name: `${p.name} ${p.nameAr ?? ""}`, cur: p.currency, terms: p.paymentTermsDays, egp, usd }, cells: { no: <span className="num">{p.number}</span>, name: name(p), cur: p.currency, terms: p.paymentTermsDays, egp: <Money minor={egp} currency="EGP" />, usd: <Money minor={usd} currency="USD" /> } };
          })} />
      </Card>
    </>
  );
}
