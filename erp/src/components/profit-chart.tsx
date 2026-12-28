"use client";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@/domain/money";
import { useT } from "./i18n";

export function ProfitChart({ data }: { data: { month: string; revenue: number; profit: number }[] }) {
  const t = useT();
  return (
    <div dir="ltr" className="h-64" role="img" aria-label={t("Revenue and gross profit by month")}>
      <ResponsiveContainer>
        <BarChart data={data} barGap={2} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: "var(--line)" }} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <YAxis width={56} tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(v: number) => Intl.NumberFormat("en", { notation: "compact" }).format(v / 100)} />
          <Tooltip cursor={{ fill: "var(--tint)" }} formatter={(v) => formatMoney(Number(v), "EGP")} contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 6, color: "var(--ink)" }} itemStyle={{ color: "var(--ink)" }} />
          <Legend formatter={(v: string) => <span style={{ color: "var(--ink)" }}>{v}</span>} />
          <Bar dataKey="revenue" name={t("Revenue")} fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          <Bar dataKey="profit" name={t("Gross profit")} fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
