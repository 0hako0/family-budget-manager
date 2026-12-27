"use client";

import { useEffect, useMemo, useState } from "react";
import { closeCurrentMonth, saveCategory } from "@/app/actions";
import { CategoryBudgetList } from "@/components/CategoryBudgetList";
import { CategoryPieChart, CategoryTrendChart, MonthlyTrendChart } from "@/components/Charts";
import { ExpenseList } from "@/components/ExpenseQuickEntry";
import { FormSubmitButton } from "@/components/FormSubmitButton";
import {
  getCalendarDaySummaries,
  getCategory,
  getCategoryMonthlyTrend,
  getMonthScopedData,
  getMonthlyCategoryBudgetProgress,
  getMonthlyComparison,
  getMonthlyTrend,
  groupExpensesByCategory,
  sumBy
} from "@/lib/budget";
import { getCurrentMonthPeriodJST, getMonthBudgetPeriod, getReferenceDateFromMonthKey, shiftMonthKey } from "@/lib/date";
import { compactYen, yen } from "@/lib/format";
import type { BudgetData, CompareTarget } from "@/lib/types";

const tabs = ["カテゴリ別", "月別推移", "比較", "カレンダー"] as const;
const trendModes = ["合計", "カテゴリ別"] as const;
const compareTargets: Array<{ value: CompareTarget; label: string }> = [
  { value: "last_month", label: "先月" },
  { value: "two_months_ago", label: "先々月" },
  { value: "three_month_average", label: "3か月平均" },
  { value: "six_months_ago", label: "半年前" },
  { value: "same_month_last_year", label: "1年前同月" }
];

export function ReportsTabs({ data, budgetSuggestions = {} }: { data: BudgetData; budgetSuggestions?: Record<string, number> }) {
  const currentPeriod = getCurrentMonthPeriodJST();
  const [tab, setTab] = useState<(typeof tabs)[number]>("カテゴリ別");
  const [target, setTarget] = useState<CompareTarget>("last_month");
  const [monthKey, setMonthKey] = useState(currentPeriod.monthKey);
  const [trendMode, setTrendMode] = useState<(typeof trendModes)[number]>("合計");
  const referenceDate = useMemo(() => getReferenceDateFromMonthKey(monthKey), [monthKey]);
  const period = useMemo(() => (currentPeriod.monthKey === monthKey ? currentPeriod : getMonthBudgetPeriod(referenceDate)), [currentPeriod, monthKey, referenceDate]);
  const scopedData = useMemo(() => getMonthScopedData(data, referenceDate), [data, referenceDate]);
  const comparison = useMemo(() => getMonthlyComparison(data, target, referenceDate), [data, target, referenceDate]);
  const categoryBudgetItems = useMemo(() => getMonthlyCategoryBudgetProgress(data, referenceDate), [data, referenceDate]);
  const categoryTrend = useMemo(() => getCategoryMonthlyTrend(data, referenceDate), [data, referenceDate]);
  const categoryData = useMemo(
    () => groupExpensesByCategory(scopedData.expenses).map((item) => ({ name: getCategory(data, item.categoryId)?.name ?? "未分類", value: item.value })),
    [data, scopedData.expenses]
  );
  const visibleCategoryRows = useMemo(() => comparison.categoryRows.filter((row) => row.currentValue > 0 || row.comparedValue > 0), [comparison.categoryRows]);
  const fixedCostByCategory = useMemo(() => {
    const map = new Map<string, number>();
    scopedData.fixedCosts.forEach((cost) => map.set(cost.categoryId, (map.get(cost.categoryId) ?? 0) + cost.amount));
    return Array.from(map.entries())
      .map(([categoryId, amount]) => ({ category: getCategory(data, categoryId), amount }))
      .sort((a, b) => b.amount - a.amount);
  }, [data, scopedData.fixedCosts]);
  const budgetEditableCategories = useMemo(
    () => data.categories.filter((category) => category.kind === "expense" && !category.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [data.categories]
  );
  const unbudgetedSuggestions = useMemo(
    () => data.categories.filter((category) => category.kind === "expense" && !category.archived && !category.monthlyBudget && budgetSuggestions[category.id]),
    [data.categories, budgetSuggestions]
  );

  const isCurrentMonth = monthKey === currentPeriod.monthKey;

  return (
    <div className="grid gap-4">
      <section>
        <h1 className="font-hand text-2xl text-ink">レポート</h1>
        <p className="mt-1 text-sm text-ink/60">家計の予算消化、月次比較、支払い方法別の内訳を確認します。</p>
      </section>

      <section className="flex items-center gap-2 rounded-lg border border-rule bg-white p-2 shadow-sm">
        <button className="flex min-h-11 min-w-11 items-center justify-center rounded-2xl bg-cream text-lg font-black text-ink transition active:scale-[0.98]" type="button" onClick={() => setMonthKey((value) => shiftMonthKey(value, -1))} aria-label="前月">‹</button>
        <div className="flex-1 text-center">
          <p className="text-base font-black text-ink">{period.monthLabel}</p>
          <p className="text-[11px] font-bold text-ink/45">{period.startLabel}〜{period.endLabel}</p>
        </div>
        <button className="flex min-h-11 min-w-11 items-center justify-center rounded-2xl bg-cream text-lg font-black text-ink transition active:scale-[0.98]" type="button" onClick={() => setMonthKey((value) => shiftMonthKey(value, 1))} aria-label="次月">›</button>
        {!isCurrentMonth ? (
          <button className="min-h-11 shrink-0 rounded-2xl border border-leaf/25 px-3 text-xs font-black text-leaf transition active:scale-[0.98]" type="button" onClick={() => setMonthKey(currentPeriod.monthKey)}>今月</button>
        ) : null}
      </section>

      {/* スマホ幅でも4つのタブが1行に収まるように、横スクロールではなく4等分にする。 */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-white p-1 shadow-sm">
        {tabs.map((item) => (
          <button
            key={item}
            className={
              tab === item
                ? "min-h-11 min-w-0 rounded-xl bg-leaf px-1 text-[13px] font-black text-white transition active:scale-[0.98] sm:text-sm"
                : "min-h-11 min-w-0 rounded-xl px-1 text-[13px] font-bold text-ink/60 transition active:scale-[0.98] sm:text-sm"
            }
            type="button"
            aria-pressed={tab === item}
            onClick={() => setTab(item)}
          >
            {item}
          </button>
        ))}
      </div>

      {tab === "カテゴリ別" ? (
        <>
          <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
            <h2 className="font-hand text-xl text-ink">カテゴリ予算</h2>
            <div className="mt-3"><CategoryBudgetList items={categoryBudgetItems} /></div>
            <details className="mt-3 rounded-2xl bg-cream/55 p-3">
              <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-black text-leaf">カテゴリ予算を変更する</summary>
              <p className="text-xs font-bold text-ink/50">金額を空にして保存すると、そのカテゴリの予算を外します。</p>
              <div className="mt-3 grid gap-2">
                {budgetEditableCategories.map((category) => (
                  <form key={category.id} action={saveCategory} className="flex items-center gap-2 rounded-2xl bg-white p-3">
                    <input type="hidden" name="id" value={category.id} />
                    <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
                    <input type="hidden" name="kind" value={category.kind} />
                    <input type="hidden" name="name" value={category.name} />
                    <input type="hidden" name="icon" value={category.icon} />
                    <input type="hidden" name="color" value={category.color} />
                    <input type="hidden" name="sortOrder" value={category.sortOrder} />
                    {category.favorite ? <input type="hidden" name="favorite" value="on" /> : null}
                    {category.hidden ? <input type="hidden" name="hidden" value="on" /> : null}
                    <label className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-black text-ink">{category.icon} {category.name}</span>
                      <input
                        className="mobile-input mt-1"
                        name="monthlyBudget"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        defaultValue={category.monthlyBudget ?? ""}
                        placeholder={budgetSuggestions[category.id] ? `提案 ${budgetSuggestions[category.id]}` : "月予算"}
                        aria-label={`${category.name}の月予算`}
                      />
                    </label>
                    <FormSubmitButton idleLabel="保存" pendingLabel="保存中..." className="min-h-11 shrink-0 self-end rounded-xl bg-leaf px-4 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50" />
                  </form>
                ))}
              </div>
            </details>
            {categoryData.length > 0 ? <CategoryPieChart data={categoryData} /> : <p className="mt-4 rounded-2xl bg-cream/60 p-4 text-sm font-bold text-ink/60">この月の支出はまだありません</p>}
          </section>

          {fixedCostByCategory.length > 0 ? (
            <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-hand text-xl text-ink">固定費（カテゴリ別）</h2>
                <p className="text-sm font-bold text-ink/55">{yen(sumBy(fixedCostByCategory, (row) => row.amount))}</p>
              </div>
              <div className="mt-3 grid gap-2">
                {fixedCostByCategory.map((row) => (
                  <div key={row.category?.id ?? "uncategorized"} className="flex items-center justify-between gap-3 rounded-2xl bg-cream/60 px-3 py-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2 font-bold text-ink">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base" style={{ backgroundColor: `${row.category?.color ?? "#94a3b8"}22` }}>
                        {row.category?.icon ?? "・"}
                      </span>
                      <span className="truncate">{row.category?.name ?? "未分類"}</span>
                    </span>
                    <strong className="shrink-0 text-ink">{yen(row.amount)}</strong>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {unbudgetedSuggestions.length > 0 ? (
            <section className="rounded-lg border-2 border-dashed border-leaf/25 bg-emerald-50/40 p-4">
              <h2 className="font-hand text-xl text-ink">予算未設定カテゴリの提案</h2>
              <p className="mt-1 text-xs font-bold text-ink/50">直近3か月の実績平均です。設定すると、この画面上部のカテゴリ予算にも反映されます。</p>
              <div className="mt-3 grid gap-2">
                {unbudgetedSuggestions.map((category) => (
                  <form key={category.id} action={saveCategory} className="flex items-center justify-between gap-3 rounded-2xl bg-white p-3">
                    <input type="hidden" name="id" value={category.id} />
                    <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
                    <input type="hidden" name="kind" value={category.kind} />
                    <input type="hidden" name="name" value={category.name} />
                    <input type="hidden" name="icon" value={category.icon} />
                    <input type="hidden" name="color" value={category.color} />
                    <input type="hidden" name="sortOrder" value={category.sortOrder} />
                    <input type="hidden" name="monthlyBudget" value={budgetSuggestions[category.id]} />
                    {category.favorite ? <input type="hidden" name="favorite" value="on" /> : null}
                    {category.hidden ? <input type="hidden" name="hidden" value="on" /> : null}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-ink">{category.icon} {category.name}</p>
                      <p className="text-xs font-bold text-ink/55">月予算を{yen(budgetSuggestions[category.id])}にする</p>
                    </div>
                    <FormSubmitButton idleLabel="設定する" pendingLabel="設定中..." className="min-h-10 shrink-0 rounded-xl bg-leaf px-4 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50" />
                  </form>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {tab === "月別推移" ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-hand text-xl text-ink">月別推移</h2>
            <div className="grid grid-cols-2 gap-1 rounded-2xl bg-cream/60 p-1">
              {trendModes.map((mode) => (
                <button key={mode} type="button" onClick={() => setTrendMode(mode)} className={trendMode === mode ? "min-h-9 rounded-xl bg-leaf px-3 text-[11px] font-black text-white" : "min-h-9 rounded-xl px-3 text-[11px] font-bold text-ink/60"}>
                  {mode}
                </button>
              ))}
            </div>
          </div>
          {data.monthlySummaries.length === 0 && scopedData.expenses.length === 0 ? <p className="mt-3 text-sm font-bold text-ink/60">まだ月次履歴がありません</p> : null}
          {data.monthlySummaries.length > 0 || scopedData.expenses.length > 0 ? (
            trendMode === "合計" ? (
              <MonthlyTrendChart data={getMonthlyTrend(data, referenceDate)} />
            ) : categoryTrend.isEmpty ? (
              <p className="mt-3 text-sm font-bold text-ink/60">まだ変動費の支出がありません</p>
            ) : (
              <>
                <p className="mt-2 text-xs font-bold text-ink/50">変動費のカテゴリ別。直近12か月、上位6カテゴリ以外は「その他」にまとめています。</p>
                <CategoryTrendChart rows={categoryTrend.rows} series={categoryTrend.series} />
                <div className="mt-3 grid gap-2">
                  {categoryTrend.series.map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-3 rounded-2xl bg-cream/60 px-3 py-2 text-sm font-bold">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="shrink-0 text-ink">12か月計 {yen(item.total)}</span>
                    </div>
                  ))}
                </div>
              </>
            )
          ) : null}
        </section>
      ) : null}

      {tab === "比較" ? (
        <section className="grid gap-4">
          {/* 比較対象は横に隠さず、入りきらない分は次の行に折り返す。 */}
          <div>
            <div className="flex flex-wrap gap-2">
              {compareTargets.map((item) => (
                <button
                  key={item.value}
                  className={
                    target === item.value
                      ? "min-h-11 shrink-0 rounded-2xl bg-leaf px-4 text-sm font-black text-white transition active:scale-[0.98]"
                      : "min-h-11 shrink-0 rounded-2xl bg-white px-4 text-sm font-bold text-ink shadow-sm transition active:scale-[0.98]"
                  }
                  type="button"
                  onClick={() => setTarget(item.value)}
                >
                  {item.label}と比較
                </button>
              ))}
            </div>
          </div>
          <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
            <h2 className="font-hand text-xl text-ink">合計の比較</h2>
            <div className="mt-3 grid gap-2">{comparison.rows.map((row) => <ComparisonRow key={row.label} label={row.label} higherIsBetter={higherIsBetterRows.has(row.label)} current={row.currentValue} compared={row.comparedValue} diff={row.diff} target={compareTargets.find((item) => item.value === target)?.label ?? ""} />)}</div>
          </section>
          <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
            <h2 className="font-hand text-xl text-ink">カテゴリ別支出</h2>
            {visibleCategoryRows.length === 0 ? <p className="mt-3 text-sm font-bold text-ink/60">まだカテゴリ別支出がありません</p> : null}
            <div className="mt-3 grid gap-2">{visibleCategoryRows.map((row) => <ComparisonRow key={row.category.id} label={`${row.category.icon} ${row.category.name}`} current={row.currentValue} compared={row.comparedValue} diff={row.diff} target={compareTargets.find((item) => item.value === target)?.label ?? ""} />)}</div>
          </section>
          <section className="rounded-lg border-2 border-dashed border-leaf/25 bg-emerald-50/40 p-4">
            <p className="text-xs font-black uppercase tracking-wide text-leaf">月末の操作</p>
            <p className="mt-2 text-2xl font-black text-ink">{period.monthLabel}</p>
            <p className="mt-1 text-sm text-ink/60">残額 {yen(comparison.current.remainingBudget)} / 着地 {yen(comparison.current.landingResult)}</p>
            {comparison.current.closedAt ? <p className="mt-1 text-xs font-bold text-ink/45">締め済み: {comparison.current.closedAt.slice(0, 10).replaceAll("-", "/")}</p> : null}
            <form action={closeCurrentMonth} className="mt-3 grid gap-3">
              <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
              <input type="hidden" name="targetMonth" value={monthKey} />
              <textarea className="min-h-20 rounded-2xl border border-emerald-900/10 bg-white px-4 py-3 text-base outline-none transition focus:border-leaf" name="memo" placeholder="今月のメモ" />
              <FormSubmitButton idleLabel={comparison.current.closedAt ? "この月を締め直す" : "この月を締める"} pendingLabel="保存中..." />
            </form>
          </section>
        </section>
      ) : null}

      {tab === "カレンダー" ? <ExpenseCalendar data={data} referenceDate={referenceDate} /> : null}
    </div>
  );
}

function ExpenseCalendar({ data, referenceDate }: { data: BudgetData; referenceDate: Date }) {
  const { period, cells } = useMemo(() => getCalendarDaySummaries(data, referenceDate), [data, referenceDate]);
  const [selectedDate, setSelectedDate] = useState(period.startDate);
  useEffect(() => setSelectedDate(period.startDate), [period.startDate]);
  const selectedCell = cells.find((cell) => cell.date === selectedDate);
  const selectedItems = selectedCell?.items ?? [];
  // 支出は共通の一覧で表示し、過去の月でもその場で編集・削除できるようにする。固定費は固定費タブで編集する。
  const selectedExpenses = selectedItems.flatMap((item) => (item.kind !== "fixed_cost" && item.expense ? [item.expense] : []));
  const selectedFixedCosts = selectedItems.filter((item) => item.kind === "fixed_cost");
  const maxDailyTotal = Math.max(1, ...cells.map((cell) => cell.total));
  const monthTotal = sumBy(cells.filter((cell) => cell.inMonth), (cell) => cell.total);

  return (
    <section className="grid gap-4">
      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-hand text-xl text-ink">支出カレンダー</h2>
          <p className="text-sm font-bold text-ink/55">月合計 <strong className="ml-1 text-base font-black text-ink">{yen(monthTotal)}</strong></p>
        </div>
        <div className="mt-3 grid grid-cols-7 gap-0.5 text-center text-[11px] font-black text-ink/45">{["日", "月", "火", "水", "木", "金", "土"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="mt-2 grid grid-cols-7 gap-0.5">
          {cells.map((cell, index) => cell.inMonth ? (
            <button key={cell.date} type="button" onClick={() => setSelectedDate(cell.date)} className={selectedDate === cell.date ? "min-h-[62px] min-w-0 overflow-hidden rounded-xl border-2 border-leaf bg-emerald-50 px-0.5 py-1 text-left transition active:scale-[0.98]" : cell.total / maxDailyTotal > 0.7 ? "min-h-[62px] min-w-0 overflow-hidden rounded-xl border border-warn/30 bg-red-50 px-0.5 py-1 text-left transition active:scale-[0.98]" : cell.total > 0 ? "min-h-[62px] min-w-0 overflow-hidden rounded-xl border border-emerald-900/10 bg-white px-0.5 py-1 text-left transition active:scale-[0.98]" : "min-h-[62px] min-w-0 overflow-hidden rounded-xl bg-cream/45 px-0.5 py-1 text-left transition active:scale-[0.98]"}>
              <span className="block text-xs font-black text-ink">{cell.day}</span>
              {cell.total > 0 ? <span className={cell.total / maxDailyTotal > 0.7 ? "mt-1 block truncate text-[11px] font-black text-warn" : "mt-1 block truncate text-[11px] font-black text-leaf"} aria-label={yen(cell.total)}>{compactYen(cell.total)}</span> : null}
            </button>
          ) : <div key={`blank-${index}`} />)}
        </div>
      </section>
      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between"><h3 className="text-base font-black text-ink">{selectedDate.replaceAll("-", "/")}</h3><p className="text-sm font-black text-leaf">合計 {yen(selectedCell?.total ?? 0)}</p></div>
        {selectedItems.length === 0 ? <p className="mt-3 rounded-2xl bg-cream/60 p-4 text-sm font-bold text-ink/60">この日の支出・固定費はありません</p> : null}
        {selectedExpenses.length > 0 ? (
          <div className="mt-3">
            <p className="mb-2 text-[11px] font-bold text-ink/45">支出はタップすると、その場で編集・削除できます。</p>
            <ExpenseList data={data} expenses={selectedExpenses} />
          </div>
        ) : null}
        <div className="mt-3 grid gap-3">
          {selectedFixedCosts.map((item) => {
            const category = getCategory(data, item.categoryId);
            return (
              <article key={`${item.kind}-${item.id}`} className="rounded-2xl bg-cream/60 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-ink">{category?.icon} {category?.name ?? "未分類"}</p>
                    <p className="mt-1 text-xs font-bold text-ink/55">{item.label} / 固定費（毎月）</p>
                  </div>
                  <p className="shrink-0 text-sm font-black text-ink">{yen(item.amount)}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </section>
  );
}

/** 増えると良い項目（それ以外の支出系は、増えると赤・減ると緑）。 */
const higherIsBetterRows = new Set<string>(["収入", "貯金・投資", "残額"]);

function ComparisonRow({ label, current, compared, diff, target, higherIsBetter = false }: { label: string; current: number; compared: number; diff: number; target: string; higherIsBetter?: boolean }) {
  const rounded = Math.round(diff);
  const isGood = higherIsBetter ? rounded > 0 : rounded < 0;
  const tone = rounded === 0 ? "font-black text-ink/45" : isGood ? "font-black text-leaf" : "font-black text-warn";
  return (
    <div className="rounded-2xl bg-cream/60 p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 font-bold text-ink">{label}</p>
        <p className={`shrink-0 ${tone}`}>{rounded === 0 ? "±" : rounded > 0 ? "+" : ""}{yen(rounded)}</p>
      </div>
      <p className="mt-1 text-sm text-ink/60">対象月 {yen(current)} / {target} {yen(compared)}</p>
    </div>
  );
}
