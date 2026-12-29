import "server-only";
import type { Permission } from "@/domain/permissions";
import type { Option } from "@/components/command";
import type { ViewRate } from "@/components/ui";
import { translator } from "@/lib/i18n";
import { getPrefs } from "@/lib/prefs";
import { col, currentRate, rows, today } from "./reports";
import { requirePage } from "./session";

/** Lists show the newest records only; reports read everything. */
export const LIST_LIMIT = 300;

export async function page(permission?: Permission) {
  const [actor, prefs] = await Promise.all([requirePage(permission), getPrefs()]);
  const org = actor.orgId;
  const rate = await currentRate(org);
  const v: ViewRate = { view: prefs.view, rate: rate?.accountingRate ?? null };
  return {
    actor, org, rate, v, locale: prefs.locale, t: translator(prefs.locale), today: today(),
    can: (p: Permission) => actor.permissions.includes(p),
    recent: (name: string) => rows(col(org, name).orderBy("createdAt", "desc").limit(LIST_LIMIT)),
    all: (name: string) => rows(col(org, name)),
    name: (x: Record<string, any>): string => (prefs.locale === "ar" && x.nameAr) || x.nameEn || x.name || "",
  };
}
export const options = <R extends { id: string }>(list: R[], label: (r: R) => string): Option[] => list.map((r) => ({ value: r.id, label: label(r) })).sort((a, b) => a.label.localeCompare(b.label));
