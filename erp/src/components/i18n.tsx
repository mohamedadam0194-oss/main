"use client";
import { createContext, useContext, useMemo } from "react";
import { translator, type Locale, type T } from "@/lib/i18n";

const Ctx = createContext<Locale>("en");
export const I18nProvider = ({ locale, children }: { locale: Locale; children: React.ReactNode }) => <Ctx value={locale}>{children}</Ctx>;
export const useLocale = () => useContext(Ctx);
export function useT(): T {
  const l = useLocale();
  return useMemo(() => translator(l), [l]);
}
