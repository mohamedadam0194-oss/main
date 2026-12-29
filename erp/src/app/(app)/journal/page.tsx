import { CommandDialog } from "@/components/command";
import { DataTable } from "@/components/data-table";
import { Card, Money, PageHead, TextLink } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { options, page } from "@/server/page";
import { col, rows } from "@/server/reports";

export default async function Journal() {
  const { t, can, org, all, today, name } = await page("ledger.view");
  const [entries, accounts, treasury] = await Promise.all([rows(col(org, "journalEntries").orderBy("number", "desc").limit(300)), all("chartOfAccounts"), all("treasuryAccounts")]);
  const f = fieldsFor(t);
  const usable = accounts.filter((a) => a.postable && a.active && (!a.control || a.control === "treasury"));
  return (
    <>
      <PageHead title={t("Journal")} sub={t("Every posting in the system. Entries are never edited; mistakes are corrected with a reversal.")}>
        {can("journal.post") && <CommandDialog command="journal.post" label={t("New journal entry")} submit={t("Post entry")} primary note={t("For capital, opening balances and accruals. Customer, supplier and stock accounts are posted by their own documents.")} values={{ date: today, currency: "EGP", lines: [{ accountCode: "", treasuryAccountId: "", debit: "0", credit: "0" }, { accountCode: "", treasuryAccountId: "", debit: "0", credit: "0" }] }} fields={[
          f.date(), f.currency(), { ...f.text("memo", "Description", true), wide: true },
          f.lines("lines", "Lines", [f.select("accountCode", "Account", options(usable, (a) => `${a.code} ${name(a)}`)), f.select("treasuryAccountId", "Bank or cash account", options(treasury, (a) => `${a.name} (${a.currency})`), false), f.amount("debit", "Debit"), f.amount("credit", "Credit")]),
        ]} />}
      </PageHead>
      <Card><DataTable empty={t("Nothing has been posted yet.")} cols={[{ key: "no", label: t("Number") }, { key: "d", label: t("Date") }, { key: "m", label: t("Description") }, { key: "tot", label: t("Total"), numeric: true }, { key: "by", label: t("Posted by") }]}
        rows={entries.map((e) => ({ id: e.id, values: { no: e.number, d: e.postingDate, m: e.memo, tot: e.totalMinor, by: e.postedByName }, cells: { no: <TextLink href={`/journal/${e.id}`}>{e.number}</TextLink>, d: <span className="num">{e.postingDate}</span>, m: e.memo, tot: <Money minor={e.totalMinor} currency="EGP" />, by: e.postedByName } }))} /></Card>
    </>
  );
}
