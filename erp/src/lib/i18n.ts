import { AR, AR_ERRORS } from "./ar";

export type Locale = "en" | "ar";
/** English text is the key. A missing Arabic entry falls back to English and fails the i18n test. */
export type T = (text: string, vars?: Record<string, string | number>) => string;
export const translator = (locale: Locale): T => (text, vars) => {
  let s = locale === "ar" ? (AR[text] ?? text) : text;
  for (const [k, v] of Object.entries(vars ?? {})) s = s.replaceAll(`{${k}}`, locale === "ar" ? `\u2068${v}\u2069` : String(v));
  return s;
};
export const translateError = (locale: Locale, e: { code?: string; message?: string }): string =>
  (locale === "ar" && e.code ? AR_ERRORS[e.code] : undefined) ?? e.message ?? "Something went wrong";
export const formatBps = (bps: number | null) => (bps === null ? "–" : `${(bps / 100).toFixed(2)}%`);
