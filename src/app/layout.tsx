import type { Metadata } from "next";
import { Cairo } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { THEME_SCRIPT } from "@/lib/theme";

// Brand guidelines (p.25-26): Acumin Variable Concept for English (a licensed Adobe font, used when installed), Arial as the documented fallback, and Cairo for Arabic.
// Cairo is served from this origin by next/font; the Latin stack above renders Latin text first, so Cairo only supplies Arabic glyphs.
const cairo = Cairo({ variable: "--font-cairo", subsets: ["arabic"], weight: ["400", "500", "600", "700"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "EELAF Sales Operations", template: "%s · EELAF Sales Operations" },
  description: "Sales operations management system",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${cairo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {/* Applies the saved light / dark / system choice before first paint, so there is no flash. */}
        <Script id="theme-init" strategy="beforeInteractive">{THEME_SCRIPT}</Script>
        {children}
      </body>
    </html>
  );
}
