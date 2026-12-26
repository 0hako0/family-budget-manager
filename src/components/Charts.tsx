"use client";

import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const colors = ["#2f8f6b", "#2d7dd2", "#f0b85a", "#7e6bd8", "#e18a5a", "#79a97b", "#d94a45", "#5e9fa3", "#c06bcf", "#8b6f47", "#607d8b", "#d65f9f"];

function yen(value: unknown) {
  return `${Number(value).toLocaleString("ja-JP")}円`;
}

export function CategoryPieChart({ data }: { data: { name: string; value: number }[] }) {
  const total = data.reduce((sum, entry) => sum + entry.value, 0);
  return (
    <div className="w-full">
      <ResponsiveContainer width="100%" height={256}>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} paddingAngle={3}>
            {data.map((entry, index) => (
              <Cell key={entry.name} fill={colors[index % colors.length]} />
            ))}
          </Pie>
          <Tooltip formatter={yen} />
        </PieChart>
      </ResponsiveContainer>
      {/* 色だけでは何のカテゴリか分からないので、グラフの下に色の説明を出す。 */}
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5" aria-label="グラフの色の説明">
        {data.map((entry, index) => (
          <li key={`${entry.name}-${index}`} className="flex min-w-0 items-center gap-1.5 text-xs font-bold text-ink/70">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
            <span className="min-w-0 truncate">{entry.name}</span>
            <span className="ml-auto shrink-0 text-ink/50">{total > 0 ? Math.round((entry.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MonthlyTrendChart({
  data
}: {
  data: { month: string; income: number; spending: number; remaining: number; saving: number; fixedCost: number; variableExpense: number }[];
}) {
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e8dcc8" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} />
          <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(value) => `${Math.round(Number(value) / 10000)}万`} />
          <Tooltip formatter={yen} />
          <Legend />
          <Line type="monotone" dataKey="income" name="収入" stroke="#2f8f6b" strokeWidth={3} dot={{ r: 3 }} />
          <Line type="monotone" dataKey="spending" name="支出" stroke="#d94a45" strokeWidth={3} dot={{ r: 3 }} />
          <Line type="monotone" dataKey="remaining" name="残額" stroke="#2d7dd2" strokeWidth={3} dot={{ r: 3 }} />
          <Line type="monotone" dataKey="saving" name="貯金・投資" stroke="#7e6bd8" strokeWidth={2} dot={{ r: 2 }} />
          <Line type="monotone" dataKey="fixedCost" name="固定費" stroke="#f0b85a" strokeWidth={2} dot={{ r: 2 }} />
          <Line type="monotone" dataKey="variableExpense" name="変動費" stroke="#e18a5a" strokeWidth={2} dot={{ r: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CategoryTrendChart({
  rows,
  series
}: {
  rows: Array<Record<string, string | number>>;
  series: Array<{ key: string; name: string; color: string }>;
}) {
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e8dcc8" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} />
          <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(value) => `${Math.round(Number(value) / 10000)}万`} />
          <Tooltip formatter={yen} />
          <Legend />
          {series.map((item, index) => (
            <Bar
              key={item.key}
              dataKey={item.key}
              name={item.name}
              stackId="category"
              fill={item.color || colors[index % colors.length]}
              radius={index === series.length - 1 ? [6, 6, 0, 0] : undefined}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

