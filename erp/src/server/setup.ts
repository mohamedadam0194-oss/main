import "server-only";
import { CHART_OF_ACCOUNTS } from "@/domain/accounts";
import { db } from "./firebase";

/** Creates configuration only: proposed chart of accounts, open periods, settings. Safe to run again; never overwrites. No sample business data. */
export async function setupOrganization(orgId: string, opts: { fiscalYear: number; name?: string }) {
  const root = db().doc(`organizations/${orgId}`);
  const docs: [string, object][] = [
    ["settings/accounting", { rateMaxAgeDays: 3, maxSettlementRateDeviationBps: 500, minMarginBps: 0, valuationMethod: "weighted_average" }],
    ["currencies/EGP", { code: "EGP", name: "Egyptian Pound", nameAr: "جنيه مصري", symbol: "EGP", decimals: 2, base: true }],
    ["currencies/USD", { code: "USD", name: "US Dollar", nameAr: "دولار أمريكي", symbol: "$", decimals: 2, base: false }],
    ...CHART_OF_ACCOUNTS.map((a): [string, object] => [`chartOfAccounts/${a.code}`, a]),
    ...Array.from({ length: 12 }, (_, i): [string, object] => {
      const period = `${opts.fiscalYear}-${String(i + 1).padStart(2, "0")}`;
      return [`fiscalPeriods/${period}`, { period, status: "open" }];
    }),
  ];
  await db().runTransaction(async (tx) => {
    const refs = [root, ...docs.map(([p]) => root.collection(p.split("/")[0]!).doc(p.split("/")[1]!))];
    const found = await tx.getAll(...refs);
    if (!found[0]!.exists) tx.create(root, { name: opts.name ?? "RiwaQ Smart", baseCurrency: "EGP", timezone: "Africa/Cairo", createdAt: new Date().toISOString() });
    docs.forEach(([, data], i) => {
      if (!found[i + 1]!.exists) tx.create(refs[i + 1]!, data);
    });
  });
}
