import type { Metadata } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Arabic } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { THEME_SCRIPT } from "@/lib/theme";

// Customer names arrive in both scripts, so the Latin and Arabic faces are loaded together (served from this origin by next/font).
const plex = IBM_Plex_Sans({ variable: "--font-plex", subsets: ["latin"], weight: ["400", "500", "600"], display: "swap" });
const plexAr = IBM_Plex_Sans_Arabic({ variable: "--font-plex-ar", subsets: ["arabic"], weight: ["400", "500", "600"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "Sales Operations", template: "%s · Sales Operations" },
  description: "Sales operations management system",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${plex.variable} ${plexAr.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {/* Applies the saved light / dark / system choice before first paint, so there is no flash. */}
        <Script id="theme-init" strategy="beforeInteractive">{THEME_SCRIPT}</Script>
        {children}
      </body>
    </html>
  );
}
