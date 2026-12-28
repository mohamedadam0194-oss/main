import { notFound } from "next/navigation";
import { CommandDialog } from "@/components/command";
import { Card, Facts, Money, PageHead, Table, TextLink } from "@/components/ui";
import { fieldsFor } from "@/lib/fields";
import { page } from "@/server/page";
import { col, one, rows } from "@/server/reports";

export default async function Entry({ params }: { params: Promise<{ id: string }> }) {
  const { t, can, org, all, today, name } = await page("ledger.view");
  const { id } = await params;
  const e = await one(org, `journalEntries/${id}`);
  if (!e) notFound();
  const [lines, accounts] = await Promise.all([rows(col(org, "journalLines").where("entryId", "==", id)), all("chartOfAccounts")]);
  lines.sort((a, b) => a.lineIndex - b.lineIndex);
  const f = fieldsFor(t);
  const some = (n: number) => (n ? <Money minor={n} currency="EGP" /> : "");
  return (
    <>
      <PageHead title={`${t("Journal entry")} ${e.number}`} sub={e.memo}>
        {e.sourceType === "manual" && !e.reversedBy && !e.reversalOf && can("journal.reverse") && <CommandDialog command="journal.reverse" hidden={{ entryId: id }} values={{ date: today }} fields={[f.date(), f.reason()]} label={t("Reverse")} submit={t("Reverse entry")} danger />}
      </PageHead>
      <Card className="mb-4"><Facts items={[[t("Date"), <span className="num">{e.postingDate}</span>], [t("Posted by"), e.postedByName], [t("Posted at"), <span className="num">{e.postedAt.slice(0, 16).replace("T", " ")} UTC</span>], ...(e.reversalOf ? [[t("Reverses"), <TextLink href={`/journal/${e.reversalOf}`}>{t("Open")}</TextLink>] as [string, React.ReactNode]] : []), ...(e.reversedBy ? [[t("Reversed by"), <TextLink href={`/journal/${e.reversedBy}`}>{t("Open")}</TextLink>] as [string, React.ReactNode]] : [])]} /></Card>
      <Card><Table head={[[t("Account")], [t("Original amount"), true], [t("Rate"), true], [t("Debit"), true], [t("Credit"), true]]} rows={lines.map((l) => [`${l.accountCode} ${name(accounts.find((a) => a.id === l.accountCode) ?? {})}`, <Money minor={l.originalMinor} currency={l.currency} />, <span className="num">{l.exchangeRate}</span>, some(l.debitMinor), some(l.creditMinor)])} foot={[t("Total"), "", "", <Money minor={e.totalMinor} currency="EGP" />, <Money minor={e.totalMinor} currency="EGP" />]} /></Card>
    </>
  );
}
