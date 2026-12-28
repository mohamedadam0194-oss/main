import { DataTable } from "@/components/data-table";
import { Card, PageHead } from "@/components/ui";
import { page } from "@/server/page";
import { col, rows } from "@/server/reports";

export default async function Audit() {
  const { t, org } = await page("audit.view");
  const list = await rows(col(org, "auditLogs").orderBy("at", "desc").limit(500));
  return (
    <>
      <PageHead title={t("Audit log")} sub={t("The latest 500 changes. Records are written with the change itself and cannot be edited here.")} />
      <Card><DataTable empty={t("No changes yet.")} cols={[{ key: "at", label: t("Time (UTC)") }, { key: "who", label: t("Person") }, { key: "what", label: t("Action") }, { key: "in", label: t("Details") }]}
        rows={list.map((l) => ({ id: l.id, values: { at: l.at, who: l.actorName, what: l.command, in: l.input }, cells: { at: <span className="num">{l.at.slice(0, 19).replace("T", " ")}</span>, who: l.actorName, what: <span dir="ltr">{l.command}</span>, in: <details><summary className="text-muted">{t("Show")}</summary><pre dir="ltr" className="max-w-xl overflow-x-auto whitespace-pre-wrap break-all">{l.input}</pre></details> } }))} /></Card>
    </>
  );
}
