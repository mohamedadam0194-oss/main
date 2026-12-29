"use client";
import { ArrowLeftRight, Languages, LogOut, Menu, Moon, Sun, X } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { formatMoney, fromBase, parseMoney, toBase, type CurrencyCode } from "@/domain/money";
import type { CurrencyView } from "@/lib/prefs";
import { useLocale, useT } from "./i18n";

const remember = (k: string, v: string) => { document.cookie = `${k}=${v};path=/;max-age=31536000;samesite=lax`; };
export interface NavGroup { label: string; items: { href: string; label: string }[] }

export function Shell({ nav, user, view, theme, rate, children }: { nav: NavGroup[]; user: string; view: CurrencyView; theme: "light" | "dark"; rate: { accountingRate: string; effectiveDate: string; ageDays: number } | null; children: React.ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  const pick = (k: string, v: string) => { remember(k, v); router.refresh(); };
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className={clsx("no-print border-e border-line bg-surface lg:sticky lg:top-0 lg:block lg:h-dvh lg:overflow-y-auto", menu ? "fixed inset-y-0 start-0 z-30 w-64 overflow-y-auto shadow-xl" : "hidden")}>
        <div className="flex items-center justify-between px-4 pt-5 pb-3">
          <Link href="/"><Image src="/riwaq-wordmark.png" alt="RiwaQ" width={120} height={26} priority className="dark:brightness-0 dark:invert" /></Link>
          <button className="btn px-2 lg:hidden" aria-label={t("Close menu")} onClick={() => setMenu(false)}><X size={16} /></button>
        </div>
        <nav aria-label={t("Main menu")} className="px-2 pb-6">
          {nav.map((g) => (
            <div key={g.label} className="mt-3">
              <p className="px-2 pb-1 text-muted">{g.label}</p>
              {g.items.map((i) => {
                const on = i.href === "/" ? path === "/" : path.startsWith(i.href);
                return <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined} className={clsx("flex min-h-8 items-center rounded-md px-2", on ? "bg-action font-medium text-on-action" : "hover:bg-tint")}>{i.label}</Link>;
              })}
            </div>
          ))}
        </nav>
      </aside>
      {menu && <button aria-label={t("Close menu")} className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={() => setMenu(false)} />}
      <div className="min-w-0">
        <header className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2">
          <button className="btn px-2 lg:hidden" aria-label={t("Open menu")} onClick={() => setMenu(true)}><Menu size={18} /></button>
          <div role="group" aria-label={t("Display currency")} className="flex rounded-md border border-line p-0.5">
            {(["EGP", "USD", "DUAL"] as const).map((v) => <button key={v} aria-pressed={view === v} onClick={() => pick("view", v)} className={clsx("min-h-8 rounded px-2.5 font-medium", view === v ? "bg-action text-on-action" : "hover:bg-tint")}>{v === "DUAL" ? t("Both") : v}</button>)}
          </div>
          <Link href="/rates" className={clsx("num hidden rounded px-1 sm:inline", !rate || rate.ageDays > 3 ? "text-warn" : "text-muted")}>{rate ? `1 USD = ${rate.accountingRate} EGP · ${rate.effectiveDate}` : t("No approved USD rate")}</Link>
          <div className="ms-auto flex items-center gap-1">
            {rate && <Calculator rate={rate.accountingRate} />}
            <button className="btn px-2" onClick={() => pick("locale", locale === "ar" ? "en" : "ar")}><Languages size={16} aria-hidden />{locale === "ar" ? "English" : "العربية"}</button>
            <button className="btn px-2" aria-label={theme === "dark" ? t("Light mode") : t("Dark mode")} onClick={() => pick("theme", theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
            <button className="btn px-2" title={user} aria-label={t("Sign out")} onClick={async () => { await fetch("/api/session", { method: "DELETE" }); location.href = "/login"; }}><LogOut size={16} /></button>
          </div>
        </header>
        <main className="mx-auto max-w-[1360px] p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

function Calculator({ rate }: { rate: string }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("1000");
  const [from, setFrom] = useState<CurrencyCode>("USD");
  let out = "–";
  try {
    const m = parseMoney(text);
    out = from === "USD" ? formatMoney(toBase(m, "USD", rate), "EGP") : formatMoney(fromBase(m, "USD", rate), "USD");
  } catch { /* incomplete input */ }
  return (
    <>
      <button className="btn px-2" aria-label={t("Currency calculator")} onClick={() => ref.current?.showModal()}><ArrowLeftRight size={16} /></button>
      <dialog ref={ref} className="w-80 rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50">
        <h2 className="mb-3">{t("Currency calculator")}</h2>
        <div className="flex gap-2"><input className="field num" dir="ltr" inputMode="decimal" aria-label={t("Amount")} value={text} onChange={(e) => setText(e.target.value)} /><select className="field w-24" aria-label={t("Currency")} value={from} onChange={(e) => setFrom(e.target.value as CurrencyCode)}><option>USD</option><option>EGP</option></select></div>
        <p className="num my-4 text-xl font-semibold">{out}</p>
        <p className="mb-4 text-muted">{t("At the current approved rate. For information only.")}</p>
        <button className="btn" onClick={() => ref.current?.close()}>{t("Close")}</button>
      </dialog>
    </>
  );
}
