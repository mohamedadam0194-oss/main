import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead } from "@/components/ui";
import { choices, fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";
import { treasurySummary } from "@/server/reports";

export default async function Treasury() {
  const { t, can, org, all, recent, today, name } = await page("treasury.view");
  const [accounts, chart, transfers, expenses] = await Promise.all([treasurySummary(org), all("chartOfAccounts"), recent("currencyConversions"), recent("expenses")]);
  const f = fieldsFor(t);
  const mine = options(accounts, (a) => `${a.name} (${a.currency})`);
  return (
    <>
      <PageHead title={t("Banks and cash")} sub={t("Opening balances and capital are entered as a journal entry.")}>
        {can("treasury.disburse") && <CommandDialog command="treasury.expense" label={t("Record expense")} submit={t("Post expense")} values={{ date: today }} fields={[f.select("treasuryAccountId", "Paid from", mine), f.select("expenseAccount", "Expense account", options(chart.filter((a) => a.type === "expense" && a.postable), (a) => `${a.code} ${name(a)}`)), f.amount("amount", "Amount, in the account's currency"), f.date(), f.text("payee", "Paid to"), { ...f.text("memo", "Description", true), type: "textarea" }]} />}
        {can("treasury.convert") && <CommandDialog command="treasury.transfer" label={t("Transfer or exchange")} submit={t("Post transfer")} note={t("For a currency exchange, enter exactly what left one account and what arrived in the other.")} values={{ date: today }} fields={[f.select("fromAccountId", "From", mine), f.select("toAccountId", "To", mine), f.amount("fromAmount", "Amount sent"), f.amount("toAmount", "Amount received"), f.amount("fee", "Fee, in the sending account's currency", false), f.date(), f.text("reference", "Reference")]} />}
        {can("treasury.manage") && <CommandDialog command="treasury.createAccount" label={t("New account")} submit={t("Save")} primary fields={[f.text("name", "Name", true), f.select("kind", "Type", choices(t, { bank: "Bank account", cash: "Cashbox" })), f.currency(), f.text("reference", "Bank reference")]} />}
      </PageHead>
      <div className="grid gap-4">
        <Card title={t("Accounts")}><DataTable empty={t("No bank or cash accounts yet.")} cols={[{ key: "n", label: t("Name") }, { key: "k", label: t("Type") }, { key: "b", label: t("Balance"), numeric: true }, { key: "e", label: t("Book value, EGP"), numeric: true }]}
          rows={accounts.map((a) => ({ id: a.id, values: { n: a.name, k: a.kind, b: a.originalMinor, e: a.baseMinor }, cells: { n: a.name, k: t(a.kind === "bank" ? "Bank account" : "Cashbox"), b: <strong><Money minor={a.originalMinor} currency={a.currency} /></strong>, e: <Money minor={a.baseMinor} currency="EGP" /> } }))} /></Card>
        <Card title={t("Transfers and currency exchange")}><DataTable empty={t("No transfers yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "f", label: t("From") }, { key: "to", label: t("To") }, { key: "s", label: t("Sent"), numeric: true }, { key: "r", label: t("Received"), numeric: true }, { key: "ar", label: t("Actual rate"), numeric: true }, { key: "rr", label: t("Approved rate"), numeric: true }, { key: "fx", label: t("Exchange gain or loss"), numeric: true }]}
          rows={transfers.map((x) => ({ id: x.id, values: { no: x.number, d: x.date, f: x.fromName, to: x.toName, s: x.fromAmount, r: x.toAmount, ar: Number(x.actualRate), rr: Number(x.exchangeRate), fx: x.fxGainMinor }, cells: { no: x.number, d: <span className="num">{x.date}</span>, f: x.fromName, to: x.toName, s: <Money minor={x.fromAmount} currency={x.fromCurrency} />, r: <Money minor={x.toAmount} currency={x.toCurrency} />, ar: <span className="num">{x.actualRate}</span>, rr: <span className="num">{x.exchangeRate}</span>, fx: <Money minor={x.fxGainMinor} currency="EGP" /> } }))} /></Card>
        <Card title={t("Expenses")}><DataTable empty={t("No expenses yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "a", label: t("Expense account") }, { key: "m", label: t("Description") }, { key: "amt", label: t("Amount"), numeric: true }, { key: "e", label: t("Book value, EGP"), numeric: true }]}
          rows={expenses.map((x) => ({ id: x.id, values: { no: x.number, d: x.date, a: x.accountName, m: x.memo, amt: x.amount, e: x.baseMinor }, cells: { no: x.number, d: <span className="num">{x.date}</span>, a: name(chart.find((c) => c.id === x.expenseAccount) ?? { name: x.accountName }), m: x.memo, amt: <Money minor={x.amount} currency={x.currency} />, e: <Money minor={x.baseMinor} currency="EGP" /> } }))} /></Card>
      </div>
    </>
  );
}
