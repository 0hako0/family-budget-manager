"use client";

import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { createExpense, createExpenseCategoryFromInput, deleteExpense, getReceiptSignedUrl } from "@/app/actions";
import { FormSubmitButton } from "@/components/FormSubmitButton";
import { getCategoriesByKind, getCategory, getExpensePayerLabel, getExpensePaymentMethodType, getMonthScopedData, getPaymentMethodLabel } from "@/lib/budget";
import { getTodayJSTDateString } from "@/lib/date";
import { yen } from "@/lib/format";
import { compressReceiptImage, uploadReceiptImage, type CompressedReceiptImage } from "@/lib/receipt-image";
import type { BudgetData, Category, Expense, ExpenseTarget, PaymentMethodType } from "@/lib/types";
import { ListSection } from "./ListSection";
import { MetricCard } from "./MetricCard";

const targetLabels: Record<ExpenseTarget, string> = {
  shared: "共有",
  self_only: "自分のみ",
  partner_only: "パートナーのみ"
};
const quickEntryStorageKey = "family-budget:expense-quick-entry";
const newCategoryValue = "__new_expense_category__";

function DeleteExpenseButton() {
  const { pending } = useFormStatus();
  return (
    <button className="min-h-11 rounded-xl bg-red-50 px-4 text-sm font-bold text-warn transition active:scale-[0.98] disabled:opacity-50" type="submit" disabled={pending}>
      {pending ? "削除中..." : "削除"}
    </button>
  );
}

function ExpenseDeleteForm({ id, householdGroupId, onError }: { id: string; householdGroupId?: string; onError: (message: string) => void }) {
  return (
    <form
      action={async (formData) => {
        const result = await deleteExpense(formData);
        onError(result?.error ?? "");
      }}
      onSubmit={(event) => {
        if (!window.confirm("この支出を削除しますか？")) event.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="householdGroupId" value={householdGroupId ?? ""} />
      <DeleteExpenseButton />
    </form>
  );
}

/** 登録済みの支出を並べ、その場で編集・削除できる一覧。ホーム・入力・支出一覧で共通で使う。 */
export function ExpenseList({ data, expenses, emptyMessage = "まだ支出がありません" }: { data: BudgetData; expenses: Expense[]; emptyMessage?: string }) {
  const categories = useMemo(() => getCategoriesByKind(data, "expense"), [data]);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);

  if (expenses.length === 0) {
    return <p className="rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/55">{emptyMessage}</p>;
  }

  return (
    <div className="grid gap-2">
      {expenses.map((expense) => {
        const category = getCategory(data, expense.categoryId);
        const isEditing = editingExpenseId === expense.id;
        return (
          <div key={expense.id} className="rounded-2xl bg-cream/60 p-3">
            <button
              className="flex w-full items-start justify-between gap-3 text-left transition active:scale-[0.99]"
              type="button"
              onClick={() => setEditingExpenseId(isEditing ? null : expense.id)}
              aria-expanded={isEditing}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-black text-ink">
                  {category?.icon ?? ""} {category?.name ?? "未分類"}
                  {expense.location ? <span className="font-bold text-ink/55"> / {expense.location}</span> : null}
                </span>
                <span className="mt-1 block text-xs font-bold text-ink/50">
                  {expense.date.replaceAll("-", "/")} / {getExpensePayerLabel(expense)} / {getPaymentMethodLabel(data, expense)}
                  {expense.target !== "shared" ? ` / ${targetLabels[expense.target]}` : ""}
                </span>
                {expense.memo ? <span className="mt-1 block truncate text-xs font-bold text-ink/50">{expense.memo}</span> : null}
              </span>
              <strong className="shrink-0 text-base text-ink">{yen(expense.amount)}</strong>
            </button>
            {isEditing ? (
              <ExpenseEditForm data={data} expense={expense} categories={categories} onCancel={() => setEditingExpenseId(null)} />
            ) : (
              <div className="mt-2 flex items-center justify-end gap-2">
                <button className="min-h-11 rounded-xl border border-emerald-900/10 bg-white px-4 text-sm font-bold text-leaf transition active:scale-[0.98]" type="button" onClick={() => setEditingExpenseId(expense.id)}>編集</button>
                <ExpenseDeleteForm
                  id={expense.id}
                  householdGroupId={data.householdGroupId}
                  onError={(message) => setDeleteError(message ? { id: expense.id, message } : null)}
                />
              </div>
            )}
            {deleteError?.id === expense.id ? <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-warn">{deleteError.message}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

const MAX_RECEIPT_PHOTOS = 6;

/** 撮影から保存までの一連の状態を、ストレージへのアップロード結果とは切り離して管理するための単位。
 *  アップロードが失敗しても、写真のプレビューは見えるままにするため（保存だけがやり直しになる）。 */
type ReceiptPhoto = {
  id: string;
  path: string;
  previewUrl: string;
  existingUrl: string;
  isExisting: boolean;
};

function ReceiptField({
  householdGroupId,
  saveReceiptImages,
  existingPath,
  existingExtraPaths
}: {
  householdGroupId?: string;
  saveReceiptImages: boolean;
  existingPath?: string;
  existingExtraPaths?: string[];
}) {
  const initialPaths = useMemo(() => [...(existingPath ? [existingPath] : []), ...(existingExtraPaths ?? [])], [existingPath, existingExtraPaths]);
  const [photos, setPhotos] = useState<ReceiptPhoto[]>(
    initialPaths.map((path) => ({ id: path, path, previewUrl: "", existingUrl: "", isExisting: true }))
  );
  const [status, setStatus] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [compressedSize, setCompressedSize] = useState<number | null>(null);

  if (!saveReceiptImages) {
    return (
      <details className="mt-3 rounded-2xl bg-cream/55 p-3">
        <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-bold text-ink">レシート写真</summary>
        <p className="pt-2 text-xs font-bold text-ink/55">レシート画像の保存は設定でオフになっています。設定画面の「レシート画像を保存する」をオンにすると添付できるようになります。</p>
      </details>
    );
  }

  const uploadedPaths = photos.map((photo) => photo.path).filter(Boolean);

  function removePhoto(id: string) {
    setPhotos((current) => current.filter((photo) => photo.id !== id));
    setStatus("この写真を外します（保存時に反映されます）。");
  }

  async function handleFileSelected(file: File | undefined) {
    setStatus("");
    if (!file) return;
    if (!householdGroupId) {
      setStatus("家計グループを確認できませんでした。");
      return;
    }

    const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `photo-${Date.now()}`;
    setIsBusy(true);
    let compressed: CompressedReceiptImage;
    try {
      compressed = await compressReceiptImage(file);
      setPhotos((current) => [...current, { id, path: "", previewUrl: compressed.previewUrl, existingUrl: "", isExisting: false }]);
    } catch (compressError) {
      setStatus(compressError instanceof Error ? compressError.message : "画像の圧縮に失敗しました。");
      setIsBusy(false);
      return;
    }

    try {
      const uploadedPath = await uploadReceiptImage(compressed, householdGroupId);
      setPhotos((current) => current.map((photo) => (photo.id === id ? { ...photo, path: uploadedPath } : photo)));
      setCompressedSize(compressed.size);
      setStatus(`アップロードしました（約${Math.round(compressed.size / 1024)}KB）。保存するには下のボタンを押してください。`);
    } catch (uploadError) {
      setStatus(uploadError instanceof Error ? uploadError.message : "画像のアップロードに失敗しました。");
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <details className="mt-3 rounded-2xl bg-cream/55 p-3" open={Boolean(existingPath)}>
      <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-bold text-ink">レシート写真</summary>
      <div className="grid gap-3 pt-2">
        <input type="hidden" name="receiptImageUrl" value={uploadedPaths[0] ?? ""} />
        <input type="hidden" name="receiptExtraImageUrls" value={JSON.stringify(uploadedPaths.slice(1))} />
        <input type="hidden" name="receiptCompressedSize" value={compressedSize ?? ""} />
        {photos.length > 1 ? <p className="text-xs font-bold text-ink/50">{photos.length}枚の写真をこの支出に添付します（長いレシートの続きなど）。</p> : null}
        {photos.map((photo, index) => (
          <div key={photo.id} className="grid gap-2 rounded-2xl bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink/60">{index === 0 ? "1枚目" : `${index + 1}枚目（続き）`}</p>
              <button
                type="button"
                className="min-h-9 rounded-xl border border-warn/30 bg-red-50 px-3 text-xs font-bold text-warn transition active:scale-[0.98]"
                onClick={() => removePhoto(photo.id)}
              >
                この写真を外す
              </button>
            </div>
            {photo.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- blob preview for a freshly selected receipt image
              <img src={photo.previewUrl} alt="レシートのプレビュー" className="max-h-56 w-full rounded-2xl object-cover" />
            ) : photo.existingUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed storage URL, not an optimizable static asset
              <img src={photo.existingUrl} alt="保存済みのレシート" className="max-h-56 w-full rounded-2xl object-cover" />
            ) : photo.isExisting ? (
              <button
                type="button"
                className="min-h-11 rounded-2xl border border-leaf/30 bg-white px-4 text-sm font-black text-leaf transition active:scale-[0.98]"
                onClick={async () => {
                  setStatus("");
                  const result = await getReceiptSignedUrl(photo.path);
                  if (result.url) setPhotos((current) => current.map((p) => (p.id === photo.id ? { ...p, existingUrl: result.url as string } : p)));
                  else setStatus(result.error ?? "レシート画像を表示できませんでした。");
                }}
              >
                保存済みのレシートを表示
              </button>
            ) : null}
          </div>
        ))}
        {photos.length < MAX_RECEIPT_PHOTOS ? (
          <label className="grid gap-1 text-xs font-bold text-ink/65">
            {photos.length === 0 ? "レシート写真" : "＋ 続きの写真を追加（長いレシートで全体が収まらない場合）"}
            <input
              className="mobile-input"
              type="file"
              accept="image/*"
              capture="environment"
              value=""
              onChange={(event) => handleFileSelected(event.target.files?.[0])}
            />
          </label>
        ) : null}
        {isBusy ? <p className="text-xs font-bold text-ink/50">アップロード中...</p> : null}
        {status ? <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-xs font-bold text-ink/70">{status}</p> : null}
      </div>
    </details>
  );
}

function ExpenseEditForm({ data, expense, categories, onCancel }: { data: BudgetData; expense: Expense; categories: ReturnType<typeof getCategoriesByKind>; onCancel: () => void }) {
  const initialPaymentType = getExpensePaymentMethodType(expense);
  const [categoryId, setCategoryId] = useState(expense.categoryId);
  const [payer, setPayer] = useState(getExpensePayerLabel(expense));
  const [paymentMethodValue, setPaymentMethodValue] = useState(`${initialPaymentType}:${expense.paymentMethodId ?? ""}`);
  const [error, setError] = useState("");

  return (
    <form
      action={async (formData) => {
        await createExpense(formData);
        onCancel();
      }}
      onSubmit={(event) => {
        if (!categoryId) {
          event.preventDefault();
          setError("カテゴリを選択してください");
        }
      }}
      className="mt-3 grid gap-3 rounded-2xl bg-white p-3"
    >
      <input type="hidden" name="id" value={expense.id} />
      <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
      <input type="hidden" name="memberId" value={data.currentMemberId ?? ""} />
      <Field label="金額"><input name="amount" type="number" inputMode="numeric" defaultValue={expense.amount} className="mobile-input" /></Field>
      <Field label="カテゴリ">
        <select name="categoryId" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className="mobile-input">
          <option value="">選択してください</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.icon} {category.name}</option>)}
        </select>
      </Field>
      <Field label="日付"><input name="date" type="date" defaultValue={expense.date || getTodayJSTDateString()} className="mobile-input" /></Field>
      <Field label="支払者"><PayerSelect data={data} value={payer} onChange={setPayer} /></Field>
      <PaymentMethodFields data={data} value={paymentMethodValue} onChange={setPaymentMethodValue} />
      <Field label="対象">
        <select name="target" defaultValue={expense.target} className="mobile-input">
          {Object.entries(targetLabels).map(([targetValue, label]) => <option key={targetValue} value={targetValue}>{label}</option>)}
        </select>
      </Field>
      <Field label="お店・場所"><input name="location" defaultValue={expense.location ?? ""} className="mobile-input" placeholder="スーパー、Amazon など" /></Field>
      <Field label="メモ"><input name="memo" defaultValue={expense.memo} className="mobile-input" placeholder="週末まとめ買い など" /></Field>
      <input type="hidden" name="receiptRetentionPolicy" value={data.settings.receiptRetentionPolicy} />
      <ReceiptField
        householdGroupId={data.householdGroupId}
        saveReceiptImages={Boolean(data.settings.saveReceiptImages)}
        existingPath={expense.receiptImageUrl}
        existingExtraPaths={expense.receiptExtraImageUrls}
      />
      {error ? <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-warn">{error}</p> : null}
      <div className="grid grid-cols-2 gap-2">
        <button className="min-h-12 rounded-2xl border border-emerald-900/10 bg-white px-4 py-3 text-base font-black text-ink transition active:scale-[0.98]" type="button" onClick={onCancel}>
          キャンセル
        </button>
        <FormSubmitButton idleLabel="保存する" pendingLabel="保存中..." />
      </div>
    </form>
  );
}

export function ExpenseQuickEntry({ data, errorMessage }: { data: BudgetData; errorMessage?: string }) {
  const router = useRouter();
  const baseCategories = useMemo(() => getCategoriesByKind(data, "expense"), [data]);
  const [createdCategories, setCreatedCategories] = useState<Category[]>([]);
  const categories = useMemo(() => [...baseCategories, ...createdCategories].sort((a, b) => a.sortOrder - b.sortOrder), [baseCategories, createdCategories]);
  const favoriteCategories = useMemo(() => categories.filter((category) => category.favorite).slice(0, 6), [categories]);
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [date, setDate] = useState(getTodayJSTDateString());
  const [payer, setPayer] = useState(data.members[0]?.name ?? "共通");
  const [paymentMethodValue, setPaymentMethodValue] = useState("personal:");
  const [target, setTarget] = useState<ExpenseTarget>("shared");
  const [location, setLocation] = useState("");
  const [memo, setMemo] = useState("");
  const [error, setError] = useState("");
  const [receiptFieldKey, setReceiptFieldKey] = useState(0);
  const [isCategorySheetOpen, setIsCategorySheetOpen] = useState(false);

  const currentMonthExpenses = useMemo(() => getMonthScopedData(data).expenses, [data]);
  const recentExpenses = useMemo(() => currentMonthExpenses.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5), [currentMonthExpenses]);
  const total = useMemo(() => currentMonthExpenses.reduce((sum, expense) => sum + expense.amount, 0), [currentMonthExpenses]);
  const displayError = error || errorMessage;

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(quickEntryStorageKey) ?? "{}") as Partial<{
        categoryId: string;
        payer: string;
        paymentMethodValue: string;
        target: ExpenseTarget;
      }>;
      if (saved.categoryId && baseCategories.some((category) => category.id === saved.categoryId)) setCategoryId(saved.categoryId);
      if (saved.payer) setPayer(saved.payer);
      if (saved.paymentMethodValue) setPaymentMethodValue(saved.paymentMethodValue);
      if (saved.target) setTarget(saved.target);
    } catch {
      window.localStorage.removeItem(quickEntryStorageKey);
    }
  }, [baseCategories]);

  function selectCategory(category: Category) {
    setCreatedCategories((current) => (current.some((item) => item.id === category.id) ? current : [...current, category]));
    setCategoryId(category.id);
    setError("");
    window.localStorage.setItem(
      quickEntryStorageKey,
      JSON.stringify({
        categoryId: category.id,
        payer,
        paymentMethodValue,
        target
      })
    );
    router.refresh();
  }

  function rememberQuickEntryDefaults() {
    window.localStorage.setItem(
      quickEntryStorageKey,
      JSON.stringify({
        categoryId,
        payer,
        paymentMethodValue,
        target
      })
    );
  }

  function validateForm() {
    if (!categoryId) {
      setError("カテゴリを選択してください");
      return false;
    }
    if (!amount || Number(amount) <= 0) {
      setError("金額を入力してください");
      return false;
    }
    setError("");
    return true;
  }

  return (
    <div className="grid gap-5">
      <nav className="grid grid-cols-2 gap-1 rounded-[18px] bg-white p-1 shadow-sm" aria-label="入力の種類">
        <span className="flex min-h-11 items-center justify-center rounded-2xl bg-leaf text-sm font-black text-white" aria-current="page">支出</span>
        <Link href="/incomes?new=1" prefetch className="flex min-h-11 items-center justify-center rounded-2xl text-sm font-black text-ink/60 transition active:scale-[0.98]">
          収入
        </Link>
      </nav>
      <form
        id="expense-entry-form"
        action={async (formData) => {
          rememberQuickEntryDefaults();
          await createExpense(formData);
          setAmount("");
          setLocation("");
          setMemo("");
          setReceiptFieldKey((value) => value + 1);
        }}
        onSubmit={(event) => {
          if (!validateForm()) event.preventDefault();
        }}
        className="rounded-[18px] border border-leaf/15 bg-white p-5 shadow-soft"
      >
        <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
        <input type="hidden" name="memberId" value={data.currentMemberId ?? ""} />
        <p className="text-sm font-bold text-leaf">支出入力</p>
        <label className="mt-3 grid gap-2">
          <span className="text-sm font-bold text-ink/65">金額</span>
          <input
            className="min-h-16 w-full rounded-2xl border border-emerald-900/10 bg-cream/70 px-4 text-4xl font-black text-ink outline-none transition focus:border-leaf focus:bg-white focus:ring-2 focus:ring-leaf/15"
            name="amount"
            type="number"
            inputMode="numeric"
            placeholder="0"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-label="金額"
          />
        </label>

        <div className="mt-5">
          <p className="text-sm font-bold text-ink/65">よく使うカテゴリ</p>
          {favoriteCategories.length === 0 ? (
            <p className="mt-2 rounded-2xl bg-cream/60 p-3 text-sm font-bold text-ink/60">よく使うカテゴリはまだありません</p>
          ) : (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {favoriteCategories.map((category) => {
                const selected = category.id === categoryId;
                return (
                  <button
                    key={category.id}
                    className={selected ? "min-h-16 rounded-2xl border-2 border-leaf bg-emerald-50 px-2 py-2 text-center text-xs font-black text-leaf transition active:scale-[0.98]" : "min-h-16 rounded-2xl border border-emerald-900/10 bg-cream/60 px-2 py-2 text-center text-xs font-bold text-ink transition active:scale-[0.98]"}
                    type="button"
                    onClick={() => {
                      setCategoryId(category.id);
                      setError("");
                    }}
                  >
                    <span className="block text-2xl">{category.icon}</span>
                    {category.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <Field label="カテゴリ" className="mt-4">
          <select
            className="mobile-input"
            name="categoryId"
            value={categoryId}
            onChange={(event) => {
              if (event.target.value === newCategoryValue) {
                setIsCategorySheetOpen(true);
                return;
              }
              setCategoryId(event.target.value);
            }}
          >
            <option value="">選択してください</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.icon} {category.name}</option>)}
            <option value={newCategoryValue}>＋ 新しいカテゴリを追加</option>
          </select>
        </Field>

        <details className="mt-3 rounded-2xl bg-cream/55 p-3">
          <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-bold text-ink">日付・支払者・支払い方法・メモ</summary>
          <div className="grid gap-3 pt-2">
            <Field label="日付"><input className="mobile-input" name="date" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></Field>
            <Field label="支払者"><PayerSelect data={data} value={payer} onChange={setPayer} /></Field>
            <PaymentMethodFields data={data} value={paymentMethodValue} onChange={setPaymentMethodValue} />
            <Field label="対象">
              <select className="mobile-input" name="target" value={target} onChange={(event) => setTarget(event.target.value as ExpenseTarget)}>
                {Object.entries(targetLabels).map(([targetValue, label]) => <option key={targetValue} value={targetValue}>{label}</option>)}
              </select>
            </Field>
            <Field label="お店・場所"><input className="mobile-input" name="location" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="イオン、Amazon など" /></Field>
            <Field label="メモ"><input className="mobile-input" name="memo" value={memo} onChange={(event) => setMemo(event.target.value)} placeholder="週末まとめ買い など" /></Field>
          </div>
        </details>

        <input type="hidden" name="receiptRetentionPolicy" value={data.settings.receiptRetentionPolicy} />
        <ReceiptField
          key={receiptFieldKey}
          householdGroupId={data.householdGroupId}
          saveReceiptImages={Boolean(data.settings.saveReceiptImages)}
        />

        {displayError ? <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-warn">{displayError}</p> : null}
        {categories.length === 0 ? <p className="mt-3 rounded-2xl bg-cream/60 px-4 py-3 text-sm font-bold text-ink/60">支出カテゴリがまだありません。この画面で新しいカテゴリを追加できます。</p> : null}
        <div className="mt-5 hidden sm:block"><FormSubmitButton className="min-h-14 w-full rounded-2xl bg-leaf px-4 py-3 text-base font-black text-white shadow-soft transition active:scale-[0.98] disabled:bg-ink/20" /></div>
        <div className="fixed inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md px-4 sm:hidden">
          <FormSubmitButton className="min-h-14 w-full rounded-2xl bg-leaf px-4 py-3 text-base font-black text-white shadow-soft transition active:scale-[0.98] disabled:bg-ink/20" />
        </div>
      </form>

      {isCategorySheetOpen ? (
        <NewExpenseCategorySheet
          householdGroupId={data.householdGroupId ?? ""}
          existingNames={categories.map((category) => category.name)}
          onClose={() => setIsCategorySheetOpen(false)}
          onCreated={(category) => {
            selectCategory(category);
            setIsCategorySheetOpen(false);
          }}
        />
      ) : null}

      <MetricCard label="今月の変動費" value={yen(total)} tone="accent" />

      <ListSection title="直近の支出">
        <ExpenseList data={data} expenses={recentExpenses} emptyMessage="まだ支出がありません。まずは支出を入力してみましょう" />
        {currentMonthExpenses.length > 0 ? (
          <Link href="/spending?basis=accrual&tab=expenses" prefetch className="mt-3 flex min-h-11 items-center justify-center rounded-2xl border border-leaf/30 bg-white px-4 py-2 text-sm font-black text-leaf transition active:scale-[0.98]">
            今月の支出をすべて見る（{currentMonthExpenses.length}件）
          </Link>
        ) : null}
      </ListSection>
    </div>
  );
}

function PayerSelect({ data, value, onChange }: { data: BudgetData; value: string; onChange: (value: string) => void }) {
  return (
    <select className="mobile-input" name="payer" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="共通">共通</option>
      {data.members.map((member) => <option key={member.id}>{member.name}</option>)}
    </select>
  );
}

function NewExpenseCategorySheet({
  householdGroupId,
  existingNames,
  onClose,
  onCreated
}: {
  householdGroupId: string;
  existingNames: string[];
  onClose: () => void;
  onCreated: (category: Category) => void;
}) {
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("📦");
  const [color, setColor] = useState("#2f8f6b");
  const [monthlyBudget, setMonthlyBudget] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim().replace(/\s+/g, " ");
    if (!trimmedName) {
      setError("カテゴリ名を入力してください。");
      return;
    }
    if (trimmedName.length > 20) {
      setError("カテゴリ名は20文字以内で入力してください。");
      return;
    }
    if (existingNames.some((existingName) => existingName.trim() === trimmedName)) {
      setError("同じ名前のカテゴリがすでにあります。");
      return;
    }

    setIsSubmitting(true);
    setError("");
    const result = await createExpenseCategoryFromInput(new FormData(event.currentTarget));
    setIsSubmitting(false);

    if ("error" in result && result.error) {
      setError(result.error);
      return;
    }
    if ("category" in result && result.category) onCreated(result.category);
  }

  return (
    <div className="fixed inset-0 z-50 bg-ink/30 px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-20 backdrop-blur-sm" role="dialog" aria-modal="true">
      <div className="mx-auto grid max-h-[calc(100dvh-6rem)] max-w-md gap-4 overflow-y-auto rounded-t-[28px] bg-white p-5 shadow-soft">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-black text-leaf">支出カテゴリ</p>
            <h2 className="mt-1 text-xl font-black text-ink">新しいカテゴリを追加</h2>
          </div>
          <button className="min-h-10 rounded-full bg-cream px-4 text-sm font-black text-ink/60 transition active:scale-[0.98]" type="button" onClick={onClose}>
            閉じる
          </button>
        </div>

        <form className="grid gap-3" onSubmit={submit}>
          <input type="hidden" name="householdGroupId" value={householdGroupId} />
          <input type="hidden" name="sortOrder" value="999" />
          <Field label="カテゴリ名">
            <input className="mobile-input" name="name" value={name} maxLength={20} placeholder="猫用品" required onChange={(event) => setName(event.target.value)} />
          </Field>
          <div className="grid grid-cols-[96px_1fr] gap-3">
            <Field label="アイコン">
              <input className="mobile-input text-center text-xl" name="icon" value={icon} maxLength={4} onChange={(event) => setIcon(event.target.value)} />
            </Field>
            <Field label="色">
              <div className="flex min-h-12 items-center gap-3 rounded-2xl border border-emerald-900/10 bg-white px-4 py-2">
                <input className="h-9 w-12 rounded-lg" name="color" type="color" value={color} onChange={(event) => setColor(event.target.value)} />
                <span className="text-sm font-bold text-ink/60">{color}</span>
              </div>
            </Field>
          </div>
          <Field label="月予算">
            <input className="mobile-input" name="monthlyBudget" type="number" inputMode="numeric" min={0} value={monthlyBudget} placeholder="10000" onChange={(event) => setMonthlyBudget(event.target.value)} />
          </Field>
          <label className="flex min-h-12 items-center gap-3 rounded-2xl bg-cream/60 px-4 py-3 text-sm font-bold text-ink">
            <input name="favorite" type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} />
            よく使うカテゴリに表示する
          </label>
          {error ? <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-warn">{error}</p> : null}
          <button className="min-h-14 rounded-2xl bg-leaf px-4 py-3 text-base font-black text-white shadow-sm transition active:scale-[0.98] disabled:bg-ink/20" type="submit" disabled={isSubmitting}>
            {isSubmitting ? "追加中..." : "追加する"}
          </button>
        </form>
      </div>
    </div>
  );
}

function PaymentMethodFields({ data, value, onChange }: { data: BudgetData; value: string; onChange: (value: string) => void }) {
  const [type, methodId = ""] = value.split(":") as [PaymentMethodType, string?];
  const creditCards = data.commonPaymentMethods.filter((method) => method.type === "shared_credit_card" && !method.archived);
  const hasSelectedCard = type === "shared_credit_card" && creditCards.some((method) => method.id === methodId);
  const normalizedValue = type === "shared_credit_card" && !hasSelectedCard ? "personal:" : value;
  const [normalizedType, normalizedMethodId = ""] = normalizedValue.split(":") as [PaymentMethodType, string?];
  return (
    <Field label="支払い方法">
      <select className="mobile-input" value={normalizedValue} onChange={(event) => onChange(event.target.value)}>
        <option value="personal:">個人支払い</option>
        <option value="shared_wallet:">共通財布</option>
        <option value="household_account:">家計口座</option>
        {creditCards.map((method) => (
          <option key={method.id} value={`shared_credit_card:${method.id}`}>{method.name}</option>
        ))}
        {creditCards.length === 0 ? <option value="personal:" disabled>共通クレジットカードを設定してください</option> : null}
      </select>
      <input type="hidden" name="paymentMethodType" value={normalizedType || "personal"} />
      <input type="hidden" name="paymentMethodId" value={normalizedMethodId ?? ""} />
      <input type="hidden" name="paidByType" value={normalizedType === "shared_wallet" ? "shared_wallet" : "member"} />
    </Field>
  );
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`grid gap-1 text-sm font-bold text-ink/65 ${className}`}>
      {label}
      {children}
    </label>
  );
}
