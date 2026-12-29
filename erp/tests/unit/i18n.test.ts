import * as fields from "@/lib/fields";
import { translator } from "@/lib/i18n";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { AR, AR_ERRORS } from "@/lib/ar";

const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.endsWith("ar.ts")).map((f) => readFileSync(join("src", f), "utf8"));
const all = files.join("\n");

/** Every literal passed to t(), and every label passed to the field builders and lookup tables. */
export function keys(): string[] {
  const out = new Set<string>();
  const take = (re: RegExp, src = all) => { for (const m of src.matchAll(re)) out.add(m[1]!); };
  take(/\bt\(\s*"([^"]+)"/g);
  take(/\bt\([^()"]*\? "([^"]+)"/g);
  take(/\bt\([^()]*\? "[^"]+" : "([^"]+)"/g);
  take(/\bf\.(?:text|date|amount|select|lines|currency)\("\w+", "([^"]+)"/g);
  for (const m of all.matchAll(/(?:const [A-Z_]+(?:: [^=]+)? = |choices\(t, )\{([^{}]*)\}/g)) take(/\w+: "([A-Z][^"]*)"/g, m[1]!);
  const nav = all.match(/const NAV[\s\S]*?\n\];/)![0];
  take(/\["([A-Z][^"]+)", \[/g, nav);
  take(/\["\/[^"]*", "([^"]+)"/g, nav);
  take(/en="([^"]+)"/g);
  return [...out];
}
test("every interface text has an Arabic translation", () => expect(keys().filter((k) => !AR[k])).toEqual([]));
test("every business error has an Arabic translation", () => {
  const codes = new Set([...all.matchAll(/new DomainError\("(\w+)"/g)].map((m) => m[1]!));
  for (const c of ["INVALID", "INTERNAL", "NETWORK", "DUPLICATE_SKU", "DUPLICATE_BILL"]) codes.add(c);
  expect([...codes].filter((c) => !AR_ERRORS[c])).toEqual([]);
});
test("translations keep their placeholders", () => {
  for (const [en, ar] of Object.entries(AR)) expect(ar.match(/\{\w+\}/g)?.sort() ?? [], en).toEqual(en.match(/\{\w+\}/g)?.sort() ?? []);
});
test("values inside Arabic sentences are isolated so dates and numbers keep their order", () => {
  expect(translator("ar")("Results from {from} to {to}", { from: "2026-01-01", to: "2026-12-29" })).toContain("\u20682026-01-01\u2069");
  expect(translator("en")("Results from {from} to {to}", { from: "a", to: "b" })).toBe("Results from a to b");
});
test("e-invoice choices and missing-information hints are translated", () => {
  const texts = [...[fields.EINVOICE_GAPS, fields.DOCUMENT_VERSIONS, fields.CANCEL_REASONS, fields.VAT_LABELS, fields.UNIT_LABELS, fields.ITEM_TYPE_LABELS, fields.BUYER_TYPE_LABELS].flatMap((m) => Object.values(m)), "The tax registration number has 9 digits", "The national ID has 14 digits", "The activity code has 4 digits", "Use letters, digits and dashes only", "Use the two-letter country code, for example EG"];
  expect(texts.filter((k) => !AR[k])).toEqual([]);
});
