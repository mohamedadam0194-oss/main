import "./globals.css";
import type { Metadata } from "next";
import { I18nProvider } from "@/components/i18n";
import { getPrefs } from "@/lib/prefs";

export const metadata: Metadata = { title: { default: "RiwaQ Smart ERP", template: "%s | RiwaQ Smart ERP" }, robots: { index: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { locale, theme } = await getPrefs();
  return (
    <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} data-theme={theme}>
      <body><I18nProvider locale={locale}>{children}</I18nProvider></body>
    </html>
  );
}
