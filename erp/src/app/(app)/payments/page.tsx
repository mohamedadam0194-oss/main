import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead, Status } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";
import { col, rows } from "@/server/reports";

export default async function Payments() {
  const { t, can, org, recent, all, today, actor } = await page("treasury.view");
  const [list, accounts, invoices, bills] = await Promise.all([recent("payments"), all("treasuryAccounts"), rows(col(org, "invoices").where("outstandingMinor", ">", 0)), rows(col(org, "vendorBills").where("outstandingMinor", ">", 0))]);
  const f = fieldsFor(t);
  const form = (docs: any[]) => [
    f.select("treasuryAccountId", "Bank or cash account", options(accounts, (a) => `${a.name} (${a.currency})`)), f.date(), f.amount("amount", "Amount, in the account's currency"), f.amount("fee", "Bank charge", false), f.text("reference", "Reference"),
    f.lines("allocations", "Applied to", [f.select("documentId", "Document", options(docs, (d) => `${d.number} · ${d.partyName} · ${formatMoney(d.outstandingMinor, d.currency)}`)), f.amount("amount", "Amount, in the document's currency")]),
  ];
  const note = t("To settle a USD document from an EGP account, enter the EGP that moved and the USD it settles. The exchange gain or loss is calculated.");
  return (
    <>
      <PageHead title={t("Payments")} sub={t("Money received posts at once. Money paid out posts after someone else approves it.")}>
        {can("payments.create") && <><CommandDialog command="payment.create" hidden={{ direction: "in" }} label={t("Receive from customer")} submit={t("Post receipt of money")} note={note} values={{ date: today }} fields={form(invoices)} primary /><CommandDialog command="payment.create" hidden={{ direction: "out" }} label={t("Pay supplier")} submit={t("Send for approval")} note={note} values={{ date: today }} fields={form(bills)} primary /></>}
      </PageHead>
      <Card><DataTable empty={t("No payments yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "p", label: t("Customer or supplier") }, { key: "a", label: t("Account") }, { key: "amt", label: t("Amount"), numeric: true }, { key: "set", label: t("Settled"), numeric: true }, { key: "rate", label: t("Rate"), numeric: true }, { key: "fx", label: t("Exchange gain or loss"), numeric: true }, { key: "st", label: t("Status") }, { key: "act", label: "" }]}
        rows={list.map((p) => {
          const settled = p.allocations.reduce((s: number, a: any) => s + a.amount, 0), fx = p.fxGainMinor ?? p.expectedFxGainMinor ?? 0;
          return { id: p.id, values: { no: p.number, d: p.date, p: p.partyName, a: p.accountName, amt: p.amount, set: settled, rate: Number(p.settlementRate), fx, st: p.status }, cells: {
            no: p.number, d: <span className="num">{p.date}</span>, p: p.partyName, a: p.accountName, amt: <Money minor={p.direction === "in" ? p.amount : -p.amount} currency={p.currency} />, set: <Money minor={settled} currency={p.documentCurrency} />, rate: <span className="num">{p.settlementRate}</span>, fx: <Money minor={fx} currency="EGP" />, st: <Status value={p.status} t={t} />,
            act: <span className="flex justify-end gap-2">
              {p.status === "pending_approval" && can("payments.approve") && <>{(p.createdBy !== actor.uid || can("approvals.self")) && <CommandDialog command="payment.approve" hidden={{ paymentId: p.id }} fields={[]} label={t("Approve")} title={t("Pay {amount} to {name}?", { amount: formatMoney(p.amount, p.currency), name: p.partyName })} submit={t("Approve and post")} primary />}<CommandDialog command="payment.reject" hidden={{ paymentId: p.id }} fields={[f.reason()]} label={t("Reject")} submit={t("Reject payment")} danger /></>}
              {p.status === "posted" && can("payments.reverse") && <CommandDialog command="payment.reverse" hidden={{ paymentId: p.id }} values={{ date: today }} fields={[f.date(), f.reason()]} label={t("Reverse")} submit={t("Reverse payment")} danger />}
            </span>,
          } };
        })} /></Card>
    </>
  );
}
