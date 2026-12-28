import Image from "next/image";
import { Money } from "@/components/ui";
import { formatQty, fromBase, minorToDecimal, toBase, type CurrencyCode } from "@/domain/money";
import { AR } from "@/lib/ar";

const Both = ({ en }: { en: string }) => <>{en}<span dir="rtl" className="ms-2 text-muted">{AR[en]}</span></>;

/** Bilingual A4 document. Print it, or save it as PDF from the print window. */
export function DocumentSheet({ title, number, party, facts, lines, currency, netMinor, taxMinor, totalMinor, secondaryRate, notes }: {
  title: string; number: string; party: string; facts: [string, React.ReactNode][]; currency: CurrencyCode; netMinor: number; taxMinor?: number; totalMinor: number;
  lines: { description: string; descriptionAr?: string; qtyMilli: number; unitPriceMinor: number; discountBps: number; netMinor: number }[];
  secondaryRate?: { rate: string; date: string } | null; notes: [string, string | undefined][];
}) {
  const other = secondaryRate && (currency === "USD" ? { minor: toBase(totalMinor, "USD", secondaryRate.rate), currency: "EGP" as const } : { minor: fromBase(totalMinor, "USD", secondaryRate.rate), currency: "USD" as const });
  return (
    <article dir="ltr" className="mx-auto max-w-[210mm] rounded-lg border border-line bg-white p-8 text-[#2d0f4f] [--ink:#2d0f4f] [--line:#e4deec] [--muted:#6b5c80] print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-6 border-b-2 border-[#6633cc] pb-5">
        <div><Image src="/riwaq-wordmark.png" alt="RiwaQ" width={170} height={37} /><p className="mt-2 text-muted">From Imagination to Control</p></div>
        <div className="text-end"><p className="text-xl font-semibold"><Both en={title} /></p><p className="num mt-1">{number}</p></div>
      </header>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-2 py-5"><div><dt className="text-muted"><Both en="Customer" /></dt><dd className="font-semibold">{party}</dd></div>{facts.map(([k, v]) => <div key={k}><dt className="text-muted"><Both en={k} /></dt><dd className="font-medium">{v}</dd></div>)}</dl>
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-line text-muted"><th className="py-2 text-start font-medium"><Both en="Item" /></th><th className="py-2 text-end font-medium"><Both en="Quantity" /></th><th className="py-2 text-end font-medium"><Both en="Unit price" /></th><th className="py-2 text-end font-medium"><Both en="Discount %" /></th><th className="py-2 text-end font-medium"><Both en="Total" /></th></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i} className="border-b border-line align-top"><td className="py-2">{l.description}{l.descriptionAr && <span dir="rtl" className="block text-start text-muted">{l.descriptionAr}</span>}</td><td className="py-2 text-end"><span className="num">{formatQty(l.qtyMilli)}</span></td><td className="py-2 text-end"><Money minor={l.unitPriceMinor} currency={currency} /></td><td className="py-2 text-end"><span className="num">{l.discountBps ? minorToDecimal(l.discountBps) : "–"}</span></td><td className="py-2 text-end"><Money minor={l.netMinor} currency={currency} /></td></tr>)}</tbody>
      </table>
      <div className="ms-auto mt-4 grid w-80 gap-1">
        {taxMinor ? <><p className="flex justify-between"><span><Both en="Net" /></span><Money minor={netMinor} currency={currency} /></p><p className="flex justify-between"><span><Both en="Tax" /></span><Money minor={taxMinor} currency={currency} /></p></> : null}
        <p className="flex justify-between border-t-2 border-[#6633cc] pt-2 text-lg font-semibold"><span><Both en="Total" /></span><Money minor={totalMinor} currency={currency} /></p>
        {other && <p className="text-end text-muted">≈ <Money minor={other.minor} currency={other.currency} /><br />For information, at 1 USD = {secondaryRate!.rate} EGP ({secondaryRate!.date}). The contract currency is {currency}.</p>}
      </div>
      <dl className="mt-6 grid gap-3">{notes.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-muted"><Both en={k} /></dt><dd className="whitespace-pre-wrap">{v}</dd></div>)}</dl>
      <footer className="mt-8 border-t border-line pt-3 text-muted">riwaq-smart.com</footer>
    </article>
  );
}
