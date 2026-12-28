import { CHART_OF_ACCOUNTS } from "./accounts";

/** Configuration only: proposed chart of accounts, open periods, settings. No sample business data. */
export function setupDocuments(fiscalYear: number): { collection: string; id: string; data: object }[] {
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) throw new Error("Enter a valid fiscal year");
  return [
    { collection: "settings", id: "accounting", data: { rateMaxAgeDays: 3, maxSettlementRateDeviationBps: 500, minMarginBps: 0, valuationMethod: "weighted_average" } },
    { collection: "currencies", id: "EGP", data: { code: "EGP", name: "Egyptian Pound", nameAr: "جنيه مصري", symbol: "EGP", decimals: 2, base: true } },
    { collection: "currencies", id: "USD", data: { code: "USD", name: "US Dollar", nameAr: "دولار أمريكي", symbol: "$", decimals: 2, base: false } },
    ...CHART_OF_ACCOUNTS.map((a) => ({ collection: "chartOfAccounts", id: a.code, data: a })),
    ...Array.from({ length: 12 }, (_, i) => {
      const period = `${fiscalYear}-${String(i + 1).padStart(2, "0")}`;
      return { collection: "fiscalPeriods", id: period, data: { period, status: "open" } };
    }),
  ];
}
