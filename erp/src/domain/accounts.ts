import type { CurrencyCode } from "./money";

export type AccountType = "asset" | "liability" | "equity" | "revenue" | "cogs" | "expense" | "other_income" | "other_expense";
/** Control accounts are written only by their own module so that subledgers always agree. */
export type ControlKind = "receivable" | "payable" | "inventory" | "grni" | "treasury";

export interface Account {
  code: string;
  name: string;
  nameAr: string;
  type: AccountType;
  parent: string | null;
  postable: boolean;
  currency: CurrencyCode | null;
  control: ControlKind | null;
  active: boolean;
}

type Row = [code: string, name: string, nameAr: string, type: AccountType, currency?: CurrencyCode, control?: ControlKind];
const rows: Row[] = [
  ["1000", "Assets", "الأصول", "asset"],
  ["1110", "Cash on Hand (EGP)", "نقدية بالخزينة (جنيه)", "asset", "EGP", "treasury"],
  ["1120", "Cash on Hand (USD)", "نقدية بالخزينة (دولار)", "asset", "USD", "treasury"],
  ["1130", "Bank Accounts (EGP)", "حسابات بنكية (جنيه)", "asset", "EGP", "treasury"],
  ["1140", "Bank Accounts (USD)", "حسابات بنكية (دولار)", "asset", "USD", "treasury"],
  ["1150", "Accounts Receivable (EGP)", "عملاء (جنيه)", "asset", "EGP", "receivable"],
  ["1160", "Accounts Receivable (USD)", "عملاء (دولار)", "asset", "USD", "receivable"],
  ["1170", "Inventory", "المخزون", "asset", "EGP", "inventory"],
  ["1180", "Goods in Transit", "بضاعة بالطريق", "asset"],
  ["1190", "Supplier Advances", "دفعات مقدمة للموردين", "asset"],
  ["1200", "Employee Advances", "سلف العاملين", "asset"],
  ["1210", "Recoverable Taxes", "ضرائب قابلة للاسترداد", "asset"],
  ["1220", "Project Work in Progress", "مشروعات تحت التنفيذ", "asset"],
  ["1300", "Fixed Assets", "الأصول الثابتة", "asset"],
  ["1400", "Accumulated Depreciation", "مجمع الإهلاك", "asset"],
  ["2000", "Liabilities", "الالتزامات", "liability"],
  ["2110", "Accounts Payable (EGP)", "موردون (جنيه)", "liability", "EGP", "payable"],
  ["2120", "Accounts Payable (USD)", "موردون (دولار)", "liability", "USD", "payable"],
  ["2130", "Customer Advances", "دفعات مقدمة من العملاء", "liability"],
  ["2140", "VAT Payable", "ضريبة القيمة المضافة المستحقة", "liability"],
  ["2150", "Accrued Expenses", "مصروفات مستحقة", "liability"],
  ["2160", "Goods Received Not Invoiced", "بضاعة مستلمة غير مفوترة", "liability", "EGP", "grni"],
  ["3000", "Equity", "حقوق الملكية", "equity"],
  ["3100", "Share Capital", "رأس المال", "equity"],
  ["3200", "Retained Earnings", "الأرباح المحتجزة", "equity"],
  ["4000", "Revenue", "الإيرادات", "revenue"],
  ["4100", "Product Sales", "مبيعات المنتجات", "revenue"],
  ["4200", "Project Revenue", "إيرادات المشروعات", "revenue"],
  ["4300", "Installation Revenue", "إيرادات التركيبات", "revenue"],
  ["4400", "Maintenance Revenue", "إيرادات الصيانة", "revenue"],
  ["4500", "Engineering Revenue", "إيرادات هندسية", "revenue"],
  ["5000", "Cost of Goods Sold", "تكلفة المبيعات", "cogs"],
  ["5100", "Product Costs", "تكلفة المنتجات", "cogs"],
  ["5200", "Project Materials", "مواد المشروعات", "cogs"],
  ["5300", "Direct Labor", "أجور مباشرة", "cogs"],
  ["5400", "Subcontractor Costs", "مقاولو الباطن", "cogs"],
  ["5500", "Inventory Adjustments", "تسويات المخزون", "cogs"],
  ["6000", "Operating Expenses", "المصروفات التشغيلية", "expense"],
  ["6100", "Salaries", "الرواتب", "expense"],
  ["6200", "Marketing", "التسويق", "expense"],
  ["6300", "Rent and Utilities", "الإيجار والمرافق", "expense"],
  ["6400", "Transportation", "النقل", "expense"],
  ["6500", "Administrative Expenses", "مصروفات إدارية", "expense"],
  ["6600", "Depreciation", "الإهلاك", "expense"],
  ["7110", "Realized Exchange Gains", "أرباح فروق عملة محققة", "other_income"],
  ["7120", "Unrealized Exchange Gains", "أرباح فروق عملة غير محققة", "other_income"],
  ["7210", "Realized Exchange Losses", "خسائر فروق عملة محققة", "other_expense"],
  ["7220", "Unrealized Exchange Losses", "خسائر فروق عملة غير محققة", "other_expense"],
  ["7300", "Bank Charges", "مصروفات بنكية", "other_expense"],
  ["7400", "Currency Conversion Fees", "رسوم تحويل العملة", "other_expense"],
];

export const CHART_OF_ACCOUNTS: Account[] = rows.map(([code, name, nameAr, type, currency, control]) => {
  const header = code.endsWith("000");
  return { code, name, nameAr, type, parent: header || code.startsWith("7") ? null : `${code[0]}000`, postable: !header, currency: currency ?? null, control: control ?? null, active: true };
});

export const ACC = {
  inventory: "1170", recoverableTax: "1210", vatPayable: "2140", grni: "2160", productCost: "5100", stockAdjustment: "5500",
  fxGain: "7110", fxUnrealizedGain: "7120", fxLoss: "7210", fxUnrealizedLoss: "7220", bankCharges: "7300", conversionFees: "7400",
} as const;

export const receivableAccount = (c: CurrencyCode) => (c === "EGP" ? "1150" : "1160");
export const payableAccount = (c: CurrencyCode) => (c === "EGP" ? "2110" : "2120");
export const treasuryAccountCode = (kind: "cash" | "bank", c: CurrencyCode) => (kind === "cash" ? (c === "EGP" ? "1110" : "1120") : c === "EGP" ? "1130" : "1140");
export const REVENUE_ACCOUNT = { stock: "4100", installation: "4300", maintenance: "4400", engineering: "4500" } as const;
export type ProductType = keyof typeof REVENUE_ACCOUNT;
export const DEBIT_NATURE: AccountType[] = ["asset", "cogs", "expense", "other_expense"];
