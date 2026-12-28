import { Shell, type NavGroup } from "@/components/header";
import type { Permission } from "@/domain/permissions";
import { translator } from "@/lib/i18n";
import { getPrefs } from "@/lib/prefs";
import { currentRate } from "@/server/reports";
import { requirePage } from "@/server/session";

const NAV: [string, [string, string, Permission?][]][] = [
  ["Overview", [["/", "Dashboard"]]],
  ["Sales", [["/quotations", "Quotations", "sales.view"], ["/sales", "Sales orders", "sales.view"], ["/invoices", "Invoices", "invoices.view"], ["/customers", "Customers", "parties.view"]]],
  ["Purchasing", [["/purchases", "Purchase orders", "purchases.view"], ["/bills", "Supplier bills", "purchases.view"], ["/suppliers", "Suppliers", "parties.view"]]],
  ["Stock", [["/inventory", "Inventory", "stock.view"], ["/products", "Products", "products.view"]]],
  ["Currency", [["/rates", "Exchange rates", "rates.view"], ["/revaluation", "Revaluation", "ledger.view"], ["/simulator", "Rate simulator", "reports.view"]]],
  ["Finance", [["/payments", "Payments", "treasury.view"], ["/treasury", "Banks and cash", "treasury.view"], ["/journal", "Journal", "ledger.view"], ["/accounts", "Chart of accounts", "ledger.view"], ["/reports", "Reports", "reports.view"]]],
  ["Control", [["/audit", "Audit log", "audit.view"], ["/settings", "Settings", "settings.manage"]]],
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [actor, prefs] = await Promise.all([requirePage(), getPrefs()]);
  const t = translator(prefs.locale);
  const nav: NavGroup[] = NAV.map(([label, items]) => ({ label: t(label), items: items.filter(([, , p]) => !p || actor.permissions.includes(p)).map(([href, l]) => ({ href, label: t(l) })) })).filter((g) => g.items.length);
  return <Shell nav={nav} user={actor.name} view={prefs.view} theme={prefs.theme} rate={await currentRate(actor.orgId)}>{children}</Shell>;
}
