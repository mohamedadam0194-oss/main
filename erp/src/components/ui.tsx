import Link from "next/link";
import { clsx } from "clsx";
import { formatMoney, fromBase, type CurrencyCode } from "@/domain/money";
import type { CurrencyView } from "@/lib/prefs";
import type { T } from "@/lib/i18n";

export const Money = ({ minor, currency }: { minor: number; currency: CurrencyCode }) => <span className={clsx("num", minor < 0 && "text-bad")}>{formatMoney(minor, currency)}</span>;

export interface ViewRate { view: CurrencyView; rate: string | null }
/** An EGP ledger amount in the selected view. The USD figure is an indication at the current approved rate. */
export function Base({ minor, v }: { minor: number; v: ViewRate }) {
  const usd = v.rate ? <Money minor={fromBase(minor, "USD", v.rate)} currency="USD" /> : <span className="text-muted">USD –</span>;
  if (v.view === "USD") return usd;
  if (v.view === "EGP") return <Money minor={minor} currency="EGP" />;
  return <span className="inline-flex flex-col items-end [dd_&]:items-start"><Money minor={minor} currency="EGP" /><span className="text-[0.85em] text-muted">{usd}</span></span>;
}

export const Card = ({ title, action, children, className }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) => (
  <section className={clsx("rounded-lg border border-line bg-surface p-4 min-w-0", className)}>
    {(title || action) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2>{title}</h2>{action}</div>}
    {children}
  </section>
);
export const PageHead = ({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0"><h1>{title}</h1>{sub && <p className="mt-1 max-w-prose text-muted">{sub}</p>}</div>
    {children && <div className="no-print flex flex-wrap gap-2">{children}</div>}
  </div>
);
export const Note = ({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "good"; children: React.ReactNode }) => (
  <div role={tone === "bad" ? "alert" : "status"} className={clsx("mb-4 rounded-md border bg-surface px-3 py-2", { info: "border-line text-muted", warn: "border-warn text-warn", bad: "border-bad text-bad", good: "border-good text-good" }[tone])}>{children}</div>
);

const TONE: Record<string, string> = { approved: "good", posted: "good", paid: "good", open: "good", delivered: "good", received: "good", accepted: "good", confirmed: "good", active: "good", pending: "warn", pending_approval: "warn", partially_paid: "warn", partially_received: "warn", partial: "warn", unpaid: "warn", overdue: "bad", rejected: "bad", reversed: "bad", closed: "muted", inactive: "muted", valid: "good", signed: "warn", prepared: "warn", sending: "warn", submitted: "warn", invalid: "bad", refused: "bad", cancelled: "bad", discarded: "muted" };
const LABEL: Record<string, string> = { approved: "Approved", posted: "Posted", paid: "Paid", open: "Open", delivered: "Delivered", received: "Received", accepted: "Accepted", confirmed: "Confirmed", active: "Active", pending: "Pending", pending_approval: "Awaiting approval", partially_paid: "Partially paid", partially_received: "Partially received", partial: "Partial", unpaid: "Unpaid", overdue: "Overdue", rejected: "Rejected", reversed: "Reversed", closed: "Closed", inactive: "Inactive", draft: "Draft", valid: "Valid", signed: "Signed", prepared: "Prepared", sending: "Sending", submitted: "Being checked", invalid: "Invalid", refused: "Refused", cancelled: "Cancelled", discarded: "Discarded" };
export const statusLabel = (s: string) => LABEL[s] ?? s;
export const Status = ({ value, t }: { value: string; t: T }) => (
  <span className={clsx("inline-block rounded border border-current px-1.5 text-[0.85em] font-medium whitespace-nowrap", { good: "text-good", warn: "text-warn", bad: "text-bad" }[TONE[value] ?? ""] ?? "text-muted")}>{t(statusLabel(value))}</span>
);

export const Facts = ({ items }: { items: [string, React.ReactNode][] }) => (
  <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-3">
    {items.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-muted">{k}</dt><dd className="font-medium break-words">{v || "–"}</dd></div>)}
  </dl>
);
export const Table = ({ head, rows, foot }: { head: [label: string, numeric?: boolean][]; rows: React.ReactNode[][]; foot?: React.ReactNode[] }) => (
  <div className="overflow-x-auto">
    <table className="w-full border-collapse">
      <thead><tr>{head.map(([h, n], i) => <th key={i} scope="col" className={clsx("border-b border-line px-2 py-1.5 font-medium text-muted whitespace-nowrap", n ? "text-end" : "text-start")}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-line last:border-0">{r.map((c, k) => <td key={k} className={clsx("px-2 py-1.5 align-top", head[k]?.[1] && "text-end")}>{c}</td>)}</tr>)}</tbody>
      {foot && <tfoot><tr className="border-t-2 border-line font-semibold">{foot.map((c, k) => <td key={k} className={clsx("px-2 py-2", head[k]?.[1] && "text-end")}>{c}</td>)}</tr></tfoot>}
    </table>
  </div>
);
export const TextLink = ({ href, children }: { href: string; children: React.ReactNode }) => <Link href={href} className="font-medium text-action underline-offset-2 hover:underline [td_&]:whitespace-nowrap">{children}</Link>;
