import Link from "next/link";
import { CategoryBudgetList } from "@/components/CategoryBudgetList";
import { ExpenseList } from "@/components/ExpenseQuickEntry";
import { IntroTutorial } from "@/components/IntroTutorial";
import { LastUpdated } from "@/components/LastUpdated";
import { MonthlySnapshotRunner } from "@/components/MonthlySnapshotRunner";
import {
  getBudgetConsumption,
  getCategoryBudgetSuggestions,
  getMonthlyCategoryBudgetProgress,
  getMemberBurdenShares,
  getMonthlyCashOutflow,
  getMonthlyExpenseSummary,
  getMonthlyPayerBreakdown,
  getNextIncome,
  getMonthlySpendingInsight,
  getRemainingDays,
  getSharedCreditCardSummary,
  getTotals,
  getUpcomingPayments
} from "@/lib/budget";
import { getBudgetData } from "@/lib/data";
import { getCurrentMonthPeriodJST } from "@/lib/date";
import { yen } from "@/lib/format";

export default async function Home({ searchParams }: { searchParams?: { error?: string } }) {
  const data = await getBudgetData();
  const period = getCurrentMonthPeriodJST();
  const referenceDate = new Date();
  const totals = getTotals(data, referenceDate);
  const remainingDays = getRemainingDays(referenceDate);
  const budgetUsage = getMonthlyCategoryBudgetProgress(data, referenceDate).slice(0, 3);
  const budgetSuggestions = getCategoryBudgetSuggestions(data, referenceDate);
  const hasUnbudgetedSuggestions = data.categories.some((category) => category.kind === "expense" && !category.archived && !category.monthlyBudget && budgetSuggestions[category.id]);
  const upcomingPayments = getUpcomingPayments(data, referenceDate).slice(0, 3);
  const sharedCard = getSharedCreditCardSummary(data, referenceDate);
  const consumption = getBudgetConsumption(data, referenceDate);
  const monthlyExpense = getMonthlyExpenseSummary(data, referenceDate);
  const spendingInsight = getMonthlySpendingInsight(data, referenceDate);
  const cashOutflow = getMonthlyCashOutflow(data, referenceDate);
  const recentExpenses = spendingInsight.expenses.slice(0, 5).map((item) => item.expense);
  const payerBreakdown = getMonthlyPayerBreakdown(data, referenceDate).filter((row) => row.amount > 0);
  const nextIncome = getNextIncome(data, referenceDate);
  const burdenShares = getMemberBurdenShares(data);
  const burdenRows = data.members.map((member) => ({ id: member.id, name: member.name, share: burdenShares[member.id] ?? 0 }));
  const burdenRuleLabel = data.settings.burdenRule === "fifty_fifty" ? "均等割り" : data.settings.burdenRule === "income_ratio" ? "収入比" : "カスタム割合";
  const forecast = totals.forecast;
  const forecastBasisLabel = forecast.basis === "actual" ? "実績" : forecast.basis === "budget" ? "予算基準" : "ペース基準";
  const consumptionPercent = Math.round(consumption.rate * 100);
  const consumptionTone = consumption.rate >= 1 ? "bg-warn" : consumption.rate >= 0.8 ? "bg-amber-400" : "bg-leaf";
  const widgets = data.settings.homeWidgets;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <MonthlySnapshotRunner enabled={Boolean(data.householdGroupId)} />
      <IntroTutorial />
      {searchParams?.error ? <p className="rounded-2xl bg-red-50 p-3 text-sm font-bold text-warn">{searchParams.error}</p> : null}

      <section className="py-1">
        <div className="flex items-center justify-between gap-3">
          <p className="font-hand text-lg text-ink">{period.monthLabel}</p>
          <LastUpdated />
        </div>
        <p className="mt-1 text-xs font-bold text-pencil">期間: {period.startLabel}〜{period.endLabel}</p>
        <p className="mt-3 text-sm font-bold text-ink">今月あと使える金額</p>
        <p className={totals.remainingBudget < 0 ? "closing-line mt-1 inline-block font-hand text-[52px] leading-[1.15] text-warn" : "closing-line mt-1 inline-block font-hand text-[52px] leading-[1.15] text-leaf"}>{yen(totals.remainingBudget)}</p>

        <div className="mt-4 grid gap-3">
          <div className="rounded-2xl bg-cream/70 p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-ink/65">今月の支出</p>
                <p className="mt-1 font-hand text-3xl text-warn">{yen(monthlyExpense.total)}</p>
              </div>
              {monthlyExpense.previousDiffRate !== undefined ? (
                <p className={monthlyExpense.previousDiffRate <= 0 ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-black text-leaf" : "rounded-full bg-red-50 px-3 py-1 text-xs font-black text-warn"}>
                  先月比 {monthlyExpense.previousDiffRate <= 0 ? "▲" : "+"}
                  {Math.abs(Math.round(monthlyExpense.previousDiffRate * 100))}%
                </p>
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
              <p>変動費 {yen(monthlyExpense.variableExpenseTotal)}</p>
              <p>固定費 {yen(monthlyExpense.fixedCostTotal)}</p>
              <p>ローン {yen(monthlyExpense.loanTotal)}</p>
              <p>共通クレカ {yen(monthlyExpense.sharedCreditCardTotal)}</p>
              <p>{monthlyExpense.expenseCount}件</p>
            </div>
            <p className="mt-2 text-[11px] font-bold text-ink/40">変動費＋固定費＋ローン返済の合計です（貯金・投資の積立は含みません）。共通クレカは変動費の内訳です。</p>
            <Link href="/spending?basis=cash" prefetch className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-white/70 px-3 py-2 text-xs font-bold text-ink/65 transition active:scale-[0.98]">
              <span>今月の実支出（引き落とし基準）</span>
              <span className="flex items-center gap-1 font-black text-ink">
                {yen(cashOutflow.total)}
                <span className="text-leaf">›</span>
              </span>
            </Link>
            {spendingInsight.summary.variableExpenseTotal > 0 ? (
              <div className="mt-3 grid gap-3">
                <div className="rounded-2xl bg-white/70 p-3">
                  <p className="text-xs font-black text-ink/50">変動費TOP3</p>
                  <div className="mt-2 grid gap-2">
                    {spendingInsight.topCategories.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 text-xs font-bold">
                        <span className="min-w-0 truncate">
                          <span className="mr-1">{item.icon}</span>
                          {item.name}
                        </span>
                        <span className="shrink-0 text-ink">{yen(item.amount)}</span>
                      </div>
                    ))}
                    {spendingInsight.otherCategoryTotal > 0 ? (
                      <div className="flex items-center justify-between gap-3 text-xs font-bold text-ink/60">
                        <span>TOP3以外</span>
                        <span>{yen(spendingInsight.otherCategoryTotal)}</span>
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="rounded-2xl bg-white/70 p-3">
                  <p className="text-xs font-black text-ink/50">TOP店舗</p>
                  <div className="mt-2 grid gap-2">
                    {spendingInsight.locations.slice(0, 3).map((item) => (
                      <div key={item.location} className="flex items-center justify-between gap-3 text-xs font-bold">
                        <span className="min-w-0 truncate">{item.location}</span>
                        <span className="shrink-0 text-ink">{yen(item.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <Link href="/spending" prefetch className="flex min-h-11 items-center justify-center rounded-2xl border border-leaf/30 bg-white px-4 py-2 text-sm font-black text-leaf transition active:scale-[0.98]">
                  詳しく見る
                </Link>
              </div>
            ) : (
              <p className="mt-3 rounded-2xl bg-white/70 p-3 text-xs font-bold text-ink/55">まだ変動費の支出はありません。支出を入力すると、カテゴリ別・店舗別に表示されます。</p>
            )}
          </div>

          <div className="rounded-2xl bg-emerald-50 p-3">
            <p className="text-sm font-bold text-leaf">今日使える目安</p>
            <p className="mt-1 font-hand text-3xl text-leaf">{yen(totals.dailyGuide)}</p>
            <p className="mt-1 text-xs text-ink/55">残り{remainingDays}日で自動計算</p>
          </div>

          {widgets.monthEnd ? (
            <div className={forecast.expectedLanding < 0 ? "rounded-2xl bg-red-50 p-3 text-warn" : "rounded-2xl bg-cream/70 p-3 text-leaf"}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-bold">月末見込み</p>
                <p className="rounded-full bg-white/70 px-2 py-0.5 text-[11px] font-black text-ink/55">{forecastBasisLabel}</p>
              </div>
              <p className="mt-1 text-xl font-black">
                {forecast.expectedLanding >= 0 ? "+" : ""}
                {yen(forecast.expectedLanding)}
              </p>
              <div className="mt-1 grid gap-0.5 text-xs text-ink/55">
                <p>
                  今のペース {forecast.paceBasedLanding >= 0 ? "+" : ""}
                  {yen(forecast.paceBasedLanding)}
                  {forecast.remainingDays > 0 ? `（1日あたり ${yen(forecast.dailyPace)} × 残り${forecast.remainingDays}日）` : ""}
                </p>
                {forecast.hasCategoryBudget ? (
                  <p>
                    予算どおり {forecast.budgetBasedLanding >= 0 ? "+" : ""}
                    {yen(forecast.budgetBasedLanding)}
                  </p>
                ) : (
                  <p>カテゴリ予算を設定すると、予算どおりの見込みも表示されます。</p>
                )}
                {forecast.isEarlyMonth ? <p>月初のためペース予測はぶれやすい状態です。</p> : null}
              </div>
            </div>
          ) : null}

          <div className="rounded-2xl bg-cream/70 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-bold text-ink">今月予算消化率</p>
              <p className={consumption.rate >= 1 ? "marker font-hand text-2xl text-warn" : "marker font-hand text-2xl text-leaf"}>{consumptionPercent}%</p>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full border border-rule bg-white">
              <div className={`h-full rounded-full ${consumptionTone}`} style={{ width: `${Math.min(100, consumptionPercent)}%` }} />
            </div>
          </div>
        </div>

        <Link href="/expenses" prefetch className="mt-4 flex min-h-14 w-full items-center justify-center rounded-2xl bg-leaf px-4 py-3 text-base font-black text-white shadow-sm transition active:scale-[0.98]">
          支出を入力
        </Link>
      </section>

      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-hand text-xl text-ink">最近の支出</h2>
          {recentExpenses.length > 0 ? (
            <Link href="/spending?basis=accrual&tab=expenses" prefetch className="text-sm font-bold text-leaf">
              すべて見る（{spendingInsight.expenses.length}件）
            </Link>
          ) : null}
        </div>
        <ExpenseList data={data} expenses={recentExpenses} emptyMessage="今月の支出はまだありません。" />
      </section>

      {widgets.categoryBudget ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-hand text-xl text-ink">カテゴリ予算</h2>
            <Link href="/reports" prefetch className="text-sm font-bold text-leaf">詳しく見る</Link>
          </div>
          <CategoryBudgetList items={budgetUsage} compact />
          {hasUnbudgetedSuggestions ? (
            <Link href="/reports" prefetch className="mt-3 flex min-h-11 items-center justify-between rounded-2xl bg-emerald-50 px-3 text-xs font-bold text-leaf transition active:scale-[0.98]">
              <span>予算未設定のカテゴリに提案があります</span>
              <span>›</span>
            </Link>
          ) : null}
        </section>
      ) : null}

      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-hand text-xl text-ink">次の支払予定</h2>
          <Link href="/schedule" prefetch className="text-sm font-bold text-leaf">一覧</Link>
        </div>
        {upcomingPayments.length === 0 ? <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/60">直近の予定はありません</p> : null}
        <div className="grid gap-2">
          {upcomingPayments.map((item) => (
            <div key={`${item.type}-${item.date}-${item.label}`} className="flex items-center justify-between gap-3 rounded-2xl bg-cream/60 px-3 py-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-black text-ink">{item.label}</p>
                <p className="text-xs font-bold text-ink/50">{item.date.replaceAll("-", "/")}</p>
              </div>
              <strong className={item.tone === "income" ? "shrink-0 text-leaf" : "shrink-0 text-warn"}>
                {item.tone === "income" ? "+" : "-"}
                {yen(item.amount)}
              </strong>
            </div>
          ))}
        </div>
      </section>

      {widgets.sharedWallet ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-hand text-xl text-ink">共通クレカ利用額</h2>
            <Link href="/payments" prefetch className="text-sm font-bold text-leaf">詳細</Link>
          </div>
          <div className="rounded-2xl bg-emerald-50 p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-ink">{sharedCard.cardName}</span>
              <strong className="text-xl text-leaf">{yen(sharedCard.amount)}</strong>
            </div>
            <p className="mt-1 text-xs font-bold text-ink/55">
              次回引き落とし予定: {yen(sharedCard.nextWithdrawalAmount)} / {sharedCard.withdrawalDate}
            </p>
          </div>
        </section>
      ) : null}

      {widgets.payerBreakdown ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-hand text-xl text-ink">支払内訳</h2>
            <Link href="/schedule" prefetch className="text-sm font-bold text-leaf">詳しく見る</Link>
          </div>
          {payerBreakdown.length === 0 ? <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/60">今月の支出はまだありません</p> : null}
          <div className="grid gap-2">
            {payerBreakdown.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-3 rounded-2xl bg-cream/60 px-3 py-3 text-sm font-bold">
                <span className="min-w-0 truncate text-ink">{row.label}</span>
                <span className="shrink-0 text-ink">{yen(row.amount)}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {widgets.incomeSchedule ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-hand text-xl text-ink">収入予定</h2>
            <Link href="/incomes" prefetch className="text-sm font-bold text-leaf">管理</Link>
          </div>
          <div className="rounded-2xl bg-emerald-50 p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-ink">今月の収入予定</span>
              <strong className="text-xl text-leaf">{yen(totals.incomeTotal)}</strong>
            </div>
            <p className="mt-1 text-xs font-bold text-ink/55">入金済み {yen(totals.paidIncomeTotal)}</p>
            <p className="mt-1 text-xs font-bold text-ink/55">
              {nextIncome ? `次回 ${nextIncome.name} ${yen(nextIncome.amount)} / ${nextIncome.paidOn.replaceAll("-", "/")}` : "今月の入金予定はこれ以上ありません"}
            </p>
          </div>
        </section>
      ) : null}

      {widgets.burdenRatio && burdenRows.length > 0 ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-hand text-xl text-ink">負担割合</h2>
            <Link href="/settings" prefetch className="text-sm font-bold text-leaf">設定</Link>
          </div>
          <div className="grid gap-2">
            {burdenRows.map((row) => (
              <div key={row.id} className="rounded-2xl bg-cream/60 px-3 py-3">
                <div className="flex items-center justify-between gap-3 text-sm font-bold">
                  <span className="min-w-0 truncate text-ink">{row.name}</span>
                  <span className="shrink-0 text-ink">{Math.round(row.share * 100)}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full border border-rule bg-white">
                  <div className="h-full rounded-full bg-leaf" style={{ width: `${Math.min(100, Math.round(row.share * 100))}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] font-bold text-ink/40">{burdenRuleLabel}での按分です。</p>
        </section>
      ) : null}

      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <h2 className="font-hand text-xl text-ink">もっと見る</h2>
        <div className="mt-3 grid gap-2">
          <Shortcut href="/schedule" label="支払予定を見る" />
          <Shortcut href="/payments" label="共通支払い方法を見る" />
          <Shortcut href="/payments#credit-card-bills" label="クレカ請求を見る" />
          <Shortcut href="/goals" label="貯金目標を見る" />
          <Shortcut href="/schedule" label="支払内訳を見る" />
          <Shortcut href="/schedule#subscription-candidates" label="サブスク候補を見る" />
        </div>
        <p className="mt-3 text-[11px] font-bold text-ink/35">currentPeriod: {period.startDate} to {period.endDate}</p>
      </section>
    </div>
  );
}

function Shortcut({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} prefetch className="flex min-h-12 items-center justify-between rounded-2xl bg-cream/60 px-4 py-3 text-sm font-black text-ink transition active:scale-[0.98]">
      {label}
      <span className="text-leaf">›</span>
    </Link>
  );
}
