import Link from "next/link";
import { saveSavingGoal } from "@/app/actions";
import { FormSubmitButton } from "@/components/FormSubmitButton";
import { yen } from "@/lib/format";
import { getBudgetData } from "@/lib/data";

export default async function GoalsPage({ searchParams }: { searchParams?: { saved?: string; error?: string } }) {
  const data = await getBudgetData();
  const goals = data.savingGoals.filter((goal) => !goal.archived);

  return (
    <div className="grid gap-5">
      <section>
        <h1 className="font-hand text-2xl text-ink">貯金目標</h1>
        <p className="mt-1 text-sm text-ink/60">住宅購入、旅行、車費用などの進捗を確認します。</p>
      </section>

      {searchParams?.saved ? <p className="rounded-2xl bg-emerald-50 p-3 text-sm font-bold text-leaf">現在額を更新しました</p> : null}
      {searchParams?.error ? <p className="rounded-2xl bg-red-50 p-3 text-sm font-bold text-warn">{searchParams.error}</p> : null}

      <section className="rounded-lg border border-rule bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-hand text-xl text-ink">目標一覧</h2>
          <Link href="/settings?open=goals#saving-goals" prefetch className="text-sm font-bold text-leaf">追加・編集</Link>
        </div>
        {goals.length === 0 ? <p className="mt-3 rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/60">まだ貯金目標がありません。設定から追加できます。</p> : null}
        <div className="mt-3 grid gap-3">
          {goals.map((goal) => {
            const rate = goal.targetAmount === 0 ? 0 : goal.currentAmount / goal.targetAmount;
            return (
              <div key={goal.id} className="rounded-2xl bg-cream/60 p-3">
                <div className="flex items-center justify-between">
                  <p className="font-black text-ink">{goal.name}</p>
                  <p className="font-black text-leaf">{Math.round(rate * 100)}%</p>
                </div>
                <p className="mt-1 text-xs font-bold text-ink/55">現在 {yen(goal.currentAmount)} / 目標 {yen(goal.targetAmount)}</p>
                {goal.dueDate ? <p className="mt-1 text-xs font-bold text-ink/45">目標日 {goal.dueDate.replaceAll("-", "/")}</p> : null}
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-white">
                  <div className="h-full rounded-full bg-leaf" style={{ width: `${Math.min(100, Math.round(rate * 100))}%` }} />
                </div>
                {goal.memo ? <p className="mt-2 text-xs font-bold text-ink/55">{goal.memo}</p> : null}
                <form action={saveSavingGoal} className="mt-3 flex items-end gap-2">
                  <input type="hidden" name="returnTo" value="/goals" />
                  <input type="hidden" name="id" value={goal.id} />
                  <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
                  <input type="hidden" name="name" value={goal.name} />
                  <input type="hidden" name="targetAmount" value={goal.targetAmount} />
                  <input type="hidden" name="dueDate" value={goal.dueDate ?? ""} />
                  <input type="hidden" name="memo" value={goal.memo ?? ""} />
                  <label className="min-w-0 flex-1 text-xs font-bold text-ink/55">
                    現在額を更新
                    <input className="mobile-input mt-1" name="currentAmount" type="number" inputMode="numeric" min={0} defaultValue={goal.currentAmount} aria-label={`${goal.name}の現在額`} />
                  </label>
                  <FormSubmitButton idleLabel="更新" pendingLabel="保存中..." className="min-h-11 shrink-0 rounded-xl bg-leaf px-4 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50" />
                </form>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
