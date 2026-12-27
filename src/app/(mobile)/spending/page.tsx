import Link from "next/link";
import { ExpenseList } from "@/components/ExpenseQuickEntry";
import { getMonthlyCashOutflow, getMonthlyPaymentMethodBreakdown, getMonthlySpendingInsight } from "@/lib/budget";
import { getBudgetData } from "@/lib/data";
import { getCurrentMonthPeriodJST, getMonthBudgetPeriod, getReferenceDateFromMonthKey, shiftMonthKey } from "@/lib/date";
import { yen } from "@/lib/format";

type SpendingTab = "categories" | "locations" | "expenses" | "payments";
type SpendingBasis = "accrual" | "cash";

const tabs: { id: SpendingTab; label: string }[] = [
  { id: "categories", label: "カテゴリ" },
  { id: "locations", label: "店舗" },
  { id: "expenses", label: "支出一覧" },
  { id: "payments", label: "支払方法" }
];

const cashOutflowTypeLabel: Record<string, string> = {
  fixed_cost: "固定費",
  loan: "ローン",
  cash_expense: "現金支出",
  credit_card: "クレカ引き落とし"
};

/** 支出詳細ページのURLを組み立てる。月・集計基準・タブ・検索語を引き継ぐため、リンクはすべてここを通す。 */
function spendingHref({ basis, tab, q, month }: { basis: SpendingBasis; tab?: SpendingTab; q?: string; month?: string }) {
  const params = new URLSearchParams({ basis });
  if (basis === "accrual" && tab) params.set("tab", tab);
  if (basis === "accrual" && q) params.set("q", q);
  if (month) params.set("month", month);
  return `/spending?${params.toString()}`;
}

export default async function SpendingPage({ searchParams }: { searchParams?: { basis?: string; tab?: string; q?: string; month?: string } }) {
  const data = await getBudgetData();
  const currentMonthKey = getCurrentMonthPeriodJST().monthKey;
  // 先月以前の支出もここから編集・削除できるよう、month=YYYY-MM で表示する月を切り替える。
  const requestedMonth = /^\d{4}-\d{2}$/.test(searchParams?.month ?? "") && (searchParams?.month ?? "") <= currentMonthKey ? searchParams?.month : undefined;
  const monthKey = requestedMonth ?? currentMonthKey;
  const isCurrentMonth = monthKey === currentMonthKey;
  const monthParam = isCurrentMonth ? undefined : monthKey;
  const referenceDate = isCurrentMonth ? new Date() : getReferenceDateFromMonthKey(monthKey);
  const period = getMonthBudgetPeriod(referenceDate);
  const monthWord = isCurrentMonth ? "今月" : period.monthLabel;
  const insight = getMonthlySpendingInsight(data, referenceDate);
  const paymentMethods = getMonthlyPaymentMethodBreakdown(data, referenceDate);
  const cashOutflow = getMonthlyCashOutflow(data, referenceDate);
  const basis: SpendingBasis = searchParams?.basis === "cash" ? "cash" : "accrual";
  const activeTab = tabs.some((tab) => tab.id === searchParams?.tab) ? (searchParams?.tab as SpendingTab) : "categories";
  const rawQuery = (searchParams?.q ?? "").trim();
  const query = rawQuery.toLowerCase();
  const filteredCategories = insight.categories.filter((item) => item.name.toLowerCase().includes(query));
  const filteredLocations = insight.locations.filter((item) => `${item.location} ${item.categoryName}`.toLowerCase().includes(query));
  const filteredExpenses = insight.expenses.filter((item) => `${item.location} ${item.categoryName} ${item.expense.memo}`.toLowerCase().includes(query));

  return (
    <div className="grid gap-4">
      <div>
        <Link href="/" prefetch className="text-sm font-black text-leaf transition active:scale-[0.98]">← ホーム</Link>
        <h1 className="mt-3 font-hand text-2xl tracking-normal text-ink">{monthWord}の支出詳細</h1>
      </div>

      <nav className="flex items-center gap-2 rounded-lg border border-rule bg-white p-2 shadow-sm" aria-label="表示する月">
        <Link
          href={spendingHref({ basis, tab: activeTab, q: rawQuery, month: shiftMonthKey(monthKey, -1) })}
          prefetch
          className="flex min-h-11 min-w-11 items-center justify-center rounded-2xl bg-cream text-lg font-black text-ink transition active:scale-[0.98]"
          aria-label="前月"
        >
          ‹
        </Link>
        <div className="flex-1 text-center">
          <p className="text-base font-black text-ink">{period.monthLabel}</p>
          <p className="text-[11px] font-bold text-ink/45">{period.startLabel}〜{period.endLabel}</p>
        </div>
        {isCurrentMonth ? (
          <span className="flex min-h-11 min-w-11 items-center justify-center rounded-2xl bg-cream/40 text-lg font-black text-ink/20" aria-hidden="true">›</span>
        ) : (
          <>
            <Link
              href={spendingHref({ basis, tab: activeTab, q: rawQuery, month: shiftMonthKey(monthKey, 1) === currentMonthKey ? undefined : shiftMonthKey(monthKey, 1) })}
              prefetch
              className="flex min-h-11 min-w-11 items-center justify-center rounded-2xl bg-cream text-lg font-black text-ink transition active:scale-[0.98]"
              aria-label="次月"
            >
              ›
            </Link>
            <Link
              href={spendingHref({ basis, tab: activeTab, q: rawQuery })}
              prefetch
              className="flex min-h-11 shrink-0 items-center rounded-2xl border border-leaf/25 px-3 text-xs font-black text-leaf transition active:scale-[0.98]"
            >
              今月
            </Link>
          </>
        )}
      </nav>

      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <p className="text-sm font-bold text-ink/55">変動費合計</p>
        <p className="mt-1 text-4xl font-black text-ink">{yen(insight.summary.variableExpenseTotal)}</p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
          <p>固定費 {yen(insight.summary.fixedCostTotal)}</p>
          <p>ローン {yen(insight.summary.loanTotal)}</p>
          <p>共通クレカ {yen(insight.summary.sharedCreditCardTotal)}</p>
          <p>支出件数 {insight.summary.expenseCount}件</p>
          <p>
            先月比（合計）{" "}
            {insight.summary.previousDiffRate === undefined
              ? "-"
              : `${insight.summary.previousDiffRate <= 0 ? "▲" : "+"}${Math.abs(Math.round(insight.summary.previousDiffRate * 100))}%`}
          </p>
        </div>
      </section>

      {insight.summary.variableExpenseTotal === 0 ? (
        <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
          <p className="text-base font-black text-ink">{isCurrentMonth ? "まだ変動費の支出はありません" : `${period.monthLabel}の変動費の支出はありません`}</p>
          <p className="mt-2 text-sm font-bold leading-6 text-ink/55">支出を入力すると、カテゴリ別・店舗別・支払い方法別に表示されます。</p>
          <Link href="/expenses" prefetch className="mt-4 flex min-h-12 items-center justify-center rounded-2xl bg-leaf px-4 py-3 text-sm font-black text-white transition active:scale-[0.98]">
            支出を入力
          </Link>
        </section>
      ) : (
        <>
          <nav className="grid grid-cols-2 gap-1 rounded-lg border border-rule bg-white p-1 shadow-sm" aria-label="集計基準">
            <Link
              href={spendingHref({ basis: "accrual", tab: activeTab, q: rawQuery, month: monthParam })}
              prefetch
              className={
                basis === "accrual"
                  ? "flex min-h-12 flex-col items-center justify-center rounded-2xl bg-leaf px-2 py-1 text-white transition active:scale-[0.98]"
                  : "flex min-h-12 flex-col items-center justify-center rounded-2xl px-2 py-1 text-ink/60 transition active:scale-[0.98]"
              }
            >
              <span className="text-sm font-black">使った日基準</span>
              <span className="text-[10px] font-bold opacity-75">カテゴリ・店舗など</span>
            </Link>
            <Link
              href={spendingHref({ basis: "cash", month: monthParam })}
              prefetch
              className={
                basis === "cash"
                  ? "flex min-h-12 flex-col items-center justify-center rounded-2xl bg-leaf px-2 py-1 text-white transition active:scale-[0.98]"
                  : "flex min-h-12 flex-col items-center justify-center rounded-2xl px-2 py-1 text-ink/60 transition active:scale-[0.98]"
              }
            >
              <span className="text-sm font-black">引き落とし基準</span>
              <span className="text-[10px] font-bold opacity-75">{monthWord}の実支出</span>
            </Link>
          </nav>

          {basis === "accrual" ? (
            <>
              <form className="rounded-lg border border-rule bg-white p-3 shadow-sm" action="/spending">
                <input type="hidden" name="basis" value="accrual" />
                <input type="hidden" name="tab" value={activeTab} />
                {monthParam ? <input type="hidden" name="month" value={monthParam} /> : null}
                <label className="text-xs font-black text-ink/50" htmlFor="spending-search">検索</label>
                <input
                  id="spending-search"
                  className="mobile-input mt-2"
                  name="q"
                  placeholder="店舗名・カテゴリ・メモ"
                  defaultValue={searchParams?.q ?? ""}
                />
              </form>

              <nav className="grid grid-cols-4 gap-1 rounded-lg border border-rule bg-white p-1 shadow-sm" aria-label="支出詳細タブ">
                {tabs.map((tab) => (
                  <Link
                    key={tab.id}
                    href={spendingHref({ basis: "accrual", tab: tab.id, q: rawQuery, month: monthParam })}
                    prefetch
                    className={
                      activeTab === tab.id
                        ? "flex min-h-11 items-center justify-center rounded-2xl bg-leaf px-2 text-xs font-black text-white transition active:scale-[0.98]"
                        : "flex min-h-11 items-center justify-center rounded-2xl px-2 text-xs font-black text-ink/60 transition active:scale-[0.98]"
                    }
                  >
                    {tab.label}
                  </Link>
                ))}
              </nav>
            </>
          ) : null}

          {basis === "accrual" && activeTab === "categories" ? (
            <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
              <h2 className="font-hand text-xl text-ink">カテゴリ別内訳</h2>
              <p className="mt-1 text-[11px] font-bold text-ink/40">タップすると、そのカテゴリの支出一覧を開きます。</p>
              <div className="mt-3 grid gap-2">
                {filteredCategories.length === 0 ? <EmptyFiltered /> : null}
                {filteredCategories.map((item) => (
                  <Link
                    key={item.id}
                    href={spendingHref({ basis: "accrual", tab: "expenses", q: item.name, month: monthParam })}
                    prefetch
                    className="block rounded-2xl bg-cream/60 p-3 transition active:scale-[0.99]"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base" style={{ backgroundColor: `${item.color}22` }}>
                          {item.icon}
                        </span>
                        <span className="truncate text-sm font-black text-ink">{item.name}</span>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 text-sm font-black text-ink">
                        {yen(item.amount)}
                        <span className="text-leaf">›</span>
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {basis === "accrual" && activeTab === "locations" ? (
            <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
              <h2 className="font-hand text-xl text-ink">店舗別内訳</h2>
              <div className="mt-3 grid gap-2">
                {filteredLocations.length === 0 ? <EmptyFiltered /> : null}
                {filteredLocations.map((item) => (
                  <Link
                    key={item.location}
                    href={spendingHref({ basis: "accrual", tab: "expenses", q: item.location, month: monthParam })}
                    prefetch
                    className="block rounded-2xl bg-cream/60 p-3 transition active:scale-[0.99]"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-black text-ink">{item.location}</p>
                        <p className="mt-1 flex items-center gap-1 text-xs font-bold text-ink/50">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.categoryColor }} />
                          {item.categoryName}
                        </p>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 text-sm font-black text-ink">
                        {yen(item.amount)}
                        <span className="text-leaf">›</span>
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
              <p className="mt-2 text-[11px] font-bold text-ink/40">タップすると、その店舗の支出一覧を開きます。</p>
            </section>
          ) : null}

          {basis === "accrual" && activeTab === "expenses" ? (
            <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-hand text-xl text-ink">{monthWord}の支出一覧</h2>
                {rawQuery ? (
                  <Link href={spendingHref({ basis: "accrual", tab: "expenses", month: monthParam })} prefetch className="shrink-0 text-xs font-black text-leaf">
                    絞り込みを解除
                  </Link>
                ) : null}
              </div>
              {rawQuery ? <p className="mt-1 text-xs font-bold text-ink/55">「{rawQuery}」で絞り込み中</p> : null}
              <p className="mt-1 text-xs font-bold text-ink/45">タップすると、その場で編集・削除できます。</p>
              <div className="mt-3">
                <ExpenseList data={data} expenses={filteredExpenses.map((item) => item.expense)} emptyMessage="条件に合う支出はありません" />
              </div>
            </section>
          ) : null}

          {basis === "accrual" && activeTab === "payments" ? (
            <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
              <h2 className="font-hand text-xl text-ink">支払い方法別</h2>
              <div className="mt-3 grid gap-2">
                {paymentMethods.length === 0 ? <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/55">まだ支払い方法別の支出はありません</p> : null}
                {paymentMethods.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl bg-cream/60 p-3 text-sm font-bold">
                    <span className="min-w-0 truncate text-ink">{item.label}</span>
                    <strong className="shrink-0 text-ink">{yen(item.amount)}</strong>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {basis === "cash" ? (
            <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
              <h2 className="font-hand text-xl text-ink">{monthWord}の実際の支出（現金ベース）</h2>
              <p className="mt-1 text-xs font-bold text-ink/45">クレカは前月分の利用額がその月に引き落とされる前提で計算しています。「使った日基準」の支出とは別の金額になります。</p>
              <p className="mt-3 text-3xl font-black text-ink">{yen(cashOutflow.total)}</p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
                <p>固定費 {yen(cashOutflow.fixedCostTotal)}</p>
                <p>ローン {yen(cashOutflow.loanTotal)}</p>
                <p>現金支出 {yen(cashOutflow.cashExpenseTotal)}</p>
                <p>クレカ引き落とし {yen(cashOutflow.creditCardTotal)}</p>
              </div>
              <div className="mt-4 grid gap-2">
                {cashOutflow.rows.length === 0 ? <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/55">{monthWord}の支出はまだありません</p> : null}
                {cashOutflow.rows.map((row) => (
                  <div key={row.id} className="flex items-center justify-between gap-3 rounded-2xl bg-cream/60 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-ink">{row.label}</p>
                      <p className="mt-1 text-xs font-bold text-ink/50">{row.date.replaceAll("-", "/")} / {cashOutflowTypeLabel[row.type]}</p>
                    </div>
                    <strong className="shrink-0 text-sm text-ink">{yen(row.amount)}</strong>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function EmptyFiltered() {
  return <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/55">条件に合う支出はありません</p>;
}
