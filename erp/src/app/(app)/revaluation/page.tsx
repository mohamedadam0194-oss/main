import { CommandDialog } from "@/components/command";
import { Card, Money, PageHead, Status, Table, TextLink } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { page } from "@/server/page";

export default async function Revaluation() {
  const { t, can, today, recent, all, actor, name } = await page("ledger.view");
  const [runs, accounts, treasury, customers, suppliers] = await Promise.all([recent("fxRevaluations"), all("chartOfAccounts"), all("treasuryAccounts"), all("customers"), all("suppliers")]);
  const label = (a: any) => {
    const who = a.treasuryAccountId ? treasury.find((x) => x.id === a.treasuryAccountId) : a.partyType === "customer" ? customers.find((x) => x.id === a.partyId) : suppliers.find((x) => x.id === a.partyId);
    return `${a.accountCode} ${name(accounts.find((x) => x.id === a.accountCode) ?? {})}${who ? ` · ${who.name}` : ""}`;
  };
  return (
    <>
      <PageHead title={t("Revaluation")} sub={t("Brings USD cash, bank, customer and supplier balances to the closing rate. Stock stays at its historical cost. The entry reverses automatically the next day.")}>
        {can("revaluation.prepare") && <CommandDialog command="revaluation.prepare" label={t("Prepare preview")} primary submit={t("Prepare preview")} note={t("The preview posts nothing. Someone else must post it.")} values={{ date: today }} fields={[fieldsFor(t).date()]} />}
      </PageHead>
      {!runs.length && <Card><p className="text-muted">{t("No revaluations yet. Prepare one at month end.")}</p></Card>}
      <div className="grid gap-4">{runs.map((r) => (
        <Card key={r.id} title={<span className="flex items-center gap-3"><span className="num">{r.date}</span><Status value={r.status} t={t} /><span className="num font-normal text-muted">1 USD = {r.exchangeRate} EGP · {r.exchangeRateDate}</span></span>}
          action={r.status === "pending" ? can("revaluation.post") && (r.createdBy !== actor.uid || can("approvals.self")) && r.adjustments.length > 0 && <CommandDialog command="revaluation.post" hidden={{ revaluationId: r.id }} fields={[]} label={t("Post")} title={t("Post this revaluation?")} submit={t("Post revaluation")} primary /> : <TextLink href={`/journal/${r.entryId}`}>{t("Journal entry")}</TextLink>}>
          {r.adjustments.length ? <Table head={[[t("Balance")], ["USD", true], [t("Book value"), true], [t("Gain or loss"), true]]} rows={r.adjustments.map((a: any) => [label(a), <Money key="u" minor={a.originalMinor} currency="USD" />, <Money key="b" minor={a.baseMinor} currency="EGP" />, <Money key="a" minor={a.adjustmentMinor} currency="EGP" />])} foot={[t("Total"), "", "", <Money key="t" minor={r.adjustments.reduce((s: number, a: any) => s + a.adjustmentMinor, 0)} currency="EGP" />]} /> : <p className="text-muted">{t("No differences on this date.")}</p>}
        </Card>
      ))}</div>
    </>
  );
}
