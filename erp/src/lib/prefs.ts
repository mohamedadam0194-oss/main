import "server-only";
import { cookies } from "next/headers";
import type { Locale } from "./i18n";

export type CurrencyView = "EGP" | "USD" | "DUAL";
export async function getPrefs(): Promise<{ locale: Locale; theme: "light" | "dark"; view: CurrencyView }> {
  const c = await cookies();
  const view = c.get("view")?.value;
  return { locale: c.get("locale")?.value === "ar" ? "ar" : "en", theme: c.get("theme")?.value === "dark" ? "dark" : "light", view: view === "USD" || view === "DUAL" ? view : "EGP" };
}
