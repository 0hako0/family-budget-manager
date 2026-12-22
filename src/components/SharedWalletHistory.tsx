"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { deleteSharedWalletTransaction, updateSharedWalletTransaction } from "@/app/actions";
import { FormSubmitButton } from "@/components/FormSubmitButton";
import { yen } from "@/lib/format";
import type { SharedWalletTransaction, SharedWalletTransactionType } from "@/lib/types";

const typeLabels: Record<SharedWalletTransactionType, string> = {
  deposit: "入金",
  withdrawal: "出金",
  adjustment: "調整"
};

const INITIAL_VISIBLE_COUNT = 5;

function DeleteButton() {
  const { pending } = useFormStatus();
  return (
    <button className="min-h-11 rounded-xl bg-red-50 px-4 text-sm font-bold text-warn transition active:scale-[0.98] disabled:opacity-50" type="submit" disabled={pending}>
      {pending ? "削除中..." : "削除"}
    </button>
  );
}

/** 共通財布の入金履歴。タップでその場で編集・削除でき、まちがえた入金で残高がずれたままにならないようにする。 */
export function SharedWalletHistory({ transactions, householdGroupId }: { transactions: SharedWalletTransaction[]; householdGroupId?: string }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const sorted = transactions.slice().sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
  const visible = showAll ? sorted : sorted.slice(0, INITIAL_VISIBLE_COUNT);

  if (sorted.length === 0) {
    return <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/55">まだ入金の記録はありません</p>;
  }

  return (
    <div className="grid gap-2">
      {visible.map((transaction) => {
        const isEditing = editingId === transaction.id;
        const isOut = transaction.type === "withdrawal";
        return (
          <div key={transaction.id} className="rounded-2xl bg-cream/60 p-3">
            <button
              className="flex w-full items-start justify-between gap-3 text-left transition active:scale-[0.99]"
              type="button"
              onClick={() => setEditingId(isEditing ? null : transaction.id)}
              aria-expanded={isEditing}
            >
              <span className="min-w-0">
                <span className="block text-sm font-black text-ink">
                  {typeLabels[transaction.type]}
                  <span className="ml-2 text-xs font-bold text-ink/50">{transaction.occurredOn.replaceAll("-", "/")}</span>
                </span>
                {transaction.memo ? <span className="mt-1 block truncate text-xs font-bold text-ink/50">{transaction.memo}</span> : null}
              </span>
              <strong className={isOut ? "shrink-0 text-base text-warn" : "shrink-0 text-base text-leaf"}>
                {isOut ? "-" : "+"}
                {yen(transaction.amount)}
              </strong>
            </button>

            {isEditing ? (
              <form
                className="mt-3 grid gap-3"
                action={async (formData) => {
                  const result = await updateSharedWalletTransaction(formData);
                  if (result?.error) {
                    setError({ id: transaction.id, message: result.error });
                    return;
                  }
                  setError(null);
                  setEditingId(null);
                }}
              >
                <input type="hidden" name="id" value={transaction.id} />
                <input type="hidden" name="householdGroupId" value={householdGroupId ?? ""} />
                <input className="mobile-input" name="amount" type="number" inputMode="numeric" defaultValue={transaction.amount} aria-label="金額" required />
                <input className="mobile-input" name="occurredOn" type="date" defaultValue={transaction.occurredOn} aria-label="日付" />
                <input className="mobile-input" name="memo" defaultValue={transaction.memo} placeholder="メモ" aria-label="メモ" />
                <div className="flex justify-end gap-2">
                  <button className="min-h-11 rounded-xl border border-emerald-900/10 bg-white px-4 text-sm font-bold text-ink transition active:scale-[0.98]" type="button" onClick={() => setEditingId(null)}>
                    やめる
                  </button>
                  <FormSubmitButton idleLabel="保存" pendingLabel="保存中..." className="min-h-11 rounded-xl bg-leaf px-4 text-sm font-black text-white transition active:scale-[0.98] disabled:opacity-50" />
                </div>
              </form>
            ) : (
              <div className="mt-2 flex items-center justify-end gap-2">
                <button className="min-h-11 rounded-xl border border-emerald-900/10 bg-white px-4 text-sm font-bold text-leaf transition active:scale-[0.98]" type="button" onClick={() => setEditingId(transaction.id)}>
                  編集
                </button>
                <form
                  action={async (formData) => {
                    const result = await deleteSharedWalletTransaction(formData);
                    setError(result?.error ? { id: transaction.id, message: result.error } : null);
                  }}
                  onSubmit={(event) => {
                    if (!window.confirm(`${yen(transaction.amount)}の${typeLabels[transaction.type]}を削除しますか？削除すると残高も変わります。`)) event.preventDefault();
                  }}
                >
                  <input type="hidden" name="id" value={transaction.id} />
                  <input type="hidden" name="householdGroupId" value={householdGroupId ?? ""} />
                  <DeleteButton />
                </form>
              </div>
            )}
            {error?.id === transaction.id ? <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-warn">{error.message}</p> : null}
          </div>
        );
      })}
      {sorted.length > INITIAL_VISIBLE_COUNT ? (
        <button className="min-h-11 rounded-2xl border border-leaf/25 px-4 text-sm font-black text-leaf transition active:scale-[0.98]" type="button" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "最近の5件だけ表示" : `すべて表示（${sorted.length}件）`}
        </button>
      ) : null}
    </div>
  );
}
