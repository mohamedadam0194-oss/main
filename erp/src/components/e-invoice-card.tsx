import { CommandDialog } from "@/components/command";
import { Card, Facts, Note, Status, Table } from "@/components/ui";
import type { Permission } from "@/domain/permissions";
import { missing } from "@/domain/einvoice";
import { CANCEL_REASONS, choices, EINVOICE_GAPS, fieldsFor } from "@/lib/fields";
import type { T } from "@/lib/i18n";
import { ACTIVE, sourceFor } from "@/server/commands/einvoicing";
import type { Row } from "@/server/db";
import { etaConfig } from "@/server/eta";
import { col, one, rows } from "@/server/reports";

/** Where this invoice stands with the Tax Authority, and the next step. */
export async function EInvoiceCard({ invoice, org, t, can }: { invoice: Row; org: string; t: T; can: (p: Permission) => boolean }) {
  const attempts = await rows(col(org, "eInvoices").where("invoiceId", "=", invoice.id).orderBy("createdAt", "desc"));
  const e = attempts.find((x) => ACTIVE.includes(x.status));
  const posted = invoice.documentStatus === "posted";
  const past = attempts.filter((x) => x !== e);
  if (!posted && !past.length) return null;
  const gaps = posted && !e ? missing(await sourceFor((path) => one(org, path), invoice)) : [];
  const f = fieldsFor(t);
  const eta = etaConfig();
  const unsignedTest = e?.status === "prepared" && e.documentVersion === "0.9";
  const at = (x?: string) => x && <span className="num">{x.slice(0, 16).replace("T", " ")} UTC</span>;
  const dialog = (action: string, label: string, note: string, primary = false) => <CommandDialog command="" endpoint={`/api/e-invoices/${e!.id}/${action}`} fields={[]} label={label} submit={label} note={note} primary={primary} />;
  return (
    <Card className="mb-4" title={<span className="flex items-center gap-2">{t("E-invoice")}{e && <Status value={e.status} t={t} />}</span>} action={<div className="flex flex-wrap gap-2">
      {posted && !e && !gaps.length && can("invoices.post") && <CommandDialog command="eInvoice.prepare" hidden={{ invoiceId: invoice.id }} fields={[]} label={t("Prepare e-invoice")} submit={t("Prepare e-invoice")} note={t("Builds the Tax Authority's document from this invoice. Nothing is sent yet.")} primary />}
      {e?.status === "prepared" && can("invoices.post") && <>
        <a className="btn" href={`/api/e-invoices/${e.id}/text`} download>{t("Download text to sign")}</a>
        <CommandDialog command="eInvoice.sign" hidden={{ eInvoiceId: e.id }} label={t("Add signature")} submit={t("Save signature")} primary={!unsignedTest} note={t("Sign the downloaded text with the company seal (CAdES-BES, SHA-256, detached), then paste the result in Base64.")} fields={[{ ...f.text("signature", "Signature", true), type: "textarea" }]} />
      </>}
      {e && (e.status === "signed" || unsignedTest) && can("einvoices.submit") && eta && dialog("submit", t("Send to the Tax Authority"), eta.environment === "production" ? t("This registers an official e-invoice with the Tax Authority.") : t("This goes to the Tax Authority's test system and is not official."), true)}
      {e && ["sending", "submitted", "valid"].includes(e.status) && can("einvoices.submit") && eta && dialog("refresh", t("Check status"), t("Asks the Tax Authority for the latest status."), e.status !== "valid")}
      {e && ["submitted", "valid"].includes(e.status) && !e.cancelRequestedAt && can("invoices.reverse") && eta && <CommandDialog command="" endpoint={`/api/e-invoices/${e.id}/cancel`} label={t("Cancel e-invoice")} submit={t("Ask to cancel")} danger note={t("Only possible for a limited time, and the buyer can object. Reverse the invoice once the status shows Cancelled.")} fields={[f.select("reason", "Reason", choices(t, CANCEL_REASONS))]} />}
      {e && ["prepared", "signed"].includes(e.status) && can("invoices.post") && <CommandDialog command="eInvoice.discard" hidden={{ eInvoiceId: e.id }} fields={[]} label={t("Discard")} submit={t("Discard")} note={t("Use this after correcting customer or product details, then prepare it again.")} />}
    </div>}>
      {gaps.length > 0 && <><p>{t("Before the e-invoice can be prepared, fill in:")}</p><ul className="mt-1 list-disc ps-5">{gaps.map((g, i) => <li key={i}>{t(EINVOICE_GAPS[g.what], g.subject ? { item: g.subject } : undefined)}</li>)}</ul></>}
      {posted && !e && !gaps.length && <p className="text-muted">{t("Ready to prepare.")}</p>}
      {e && !eta && e.status !== "prepared" && <Note tone="warn">{t("The ERP is not connected to the Tax Authority yet, so this cannot be sent.")}</Note>}
      {e?.status === "sending" && <Note tone="warn">{t("The Tax Authority's answer was not received. Check the status before doing anything else.")}</Note>}
      {e && <Facts items={[
        [t("Prepared"), at(e.createdAt)], [t("Signed"), at(e.signedAt)], [t("Sent"), at(e.sentAt)], [t("Last checked"), at(e.checkedAt)],
        ...(e.uuid ? [[t("Tax Authority number"), <span dir="ltr" className="break-all">{e.uuid}</span>] as [string, React.ReactNode]] : []),
        ...(e.environment ? [[t("System"), e.environment === "production" ? t("Live") : t("Test, not official")] as [string, React.ReactNode]] : []),
        ...(e.cancelRequestedAt ? [[t("Cancellation asked"), at(e.cancelRequestedAt)] as [string, React.ReactNode]] : []),
      ]} />}
      {past.length > 0 && <div className="mt-4"><Table head={[[t("Earlier attempts")], [t("Status")], [t("Reason")]]} rows={past.map((x) => [at(x.createdAt), <Status value={x.status} t={t} />, <span dir="auto">{x.problem ?? x.cancelReason ?? "–"}</span>])} /></div>}
    </Card>
  );
}
