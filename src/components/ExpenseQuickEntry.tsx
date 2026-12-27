"use client";

import type React from "react";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { createExpense, createExpenseCategoryFromInput, deleteExpense, getReceiptSignedUrl } from "@/app/actions";
import { FormSubmitButton } from "@/components/FormSubmitButton";
import { getCategoriesByKind, getCategory, getExpensePayerLabel, getExpensePaymentMethodType, getMonthScopedData, getPaymentMethodLabel } from "@/lib/budget";
import { getTodayJSTDateString } from "@/lib/date";
import { yen } from "@/lib/format";
import { compressReceiptImage, prepareReceiptOcrImages, removeReceiptImages, uploadReceiptImage, type CompressedReceiptImage, type ReceiptCrop } from "@/lib/receipt-image";
import { ReceiptCropSheet } from "@/components/ReceiptCropSheet";
import { isAzureReceiptAvailable, readReceiptAuto, type ReceiptOcrImages } from "@/lib/receipt-ocr";
import type { ReceiptDraft, ReceiptItem } from "@/lib/receipt-parse";
import { guessReceiptCategory } from "@/lib/receipt-category";
import type { BudgetData, Category, Expense, ExpenseTarget, PaymentMethodType } from "@/lib/types";
import { ListSection } from "./ListSection";
import { MetricCard } from "./MetricCard";
import { ReceiptPhotoViewer } from "./ReceiptPhotoViewer";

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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {expenses.map((expense) => {
        const category = getCategory(data, expense.categoryId);
        const isEditing = editingExpenseId === expense.id;
        return (
          <div key={expense.id} className="min-w-0 rounded-2xl bg-cream/60 p-3">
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
                {expense.receiptItems?.length ? <span className="mt-1 block text-xs font-bold text-leaf">品目{expense.receiptItems.length}件（タップで見られます）</span> : null}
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

/** 撮影から保存までの一連の状態。新しい写真は「保存する」を押すまでアップロードしない
 *  （途中でやめたときに、どの支出にも付いていない画像がストレージに残らないようにするため）。 */
type ReceiptPhoto = {
  id: string;
  /** 保存済みの写真のストレージパス。新しい写真は空。 */
  path: string;
  previewUrl: string;
  existingUrl: string;
  isExisting: boolean;
  /** ストレージに保存する用に縮めた画像（保存がオンのときだけ）。 */
  compressed?: CompressedReceiptImage;
  /** 読み取り用の画像（紙の部分を切り抜いて白黒にしたもの。幅の違う2種類）。 */
  ocrSource?: ReceiptOcrImages;
};

/** フォームの送信直前に呼ぶ。新しい写真をアップロードし、保存先パスをフォームに入れる。 */
export type ReceiptFieldHandle = {
  prepareSubmit: (formData: FormData) => Promise<void>;
};

type ReceiptFieldProps = {
  householdGroupId?: string;
  saveReceiptImages: boolean;
  existingPath?: string;
  existingExtraPaths?: string[];
  /** 渡すと、撮った写真を枠に合わせて読み取り、読み取った値を親の入力欄に下書きできる。
   *  入れた項目・手入力のまま残した項目・読み取れなかった項目の名前を返す。 */
  onReceiptRead?: (draft: ReceiptDraft, options: { overwrite: boolean }) => { filled: string[]; kept: string[]; missing: string[] };
};

const ReceiptField = forwardRef<ReceiptFieldHandle, ReceiptFieldProps>(function ReceiptField(
  { householdGroupId, saveReceiptImages, existingPath, existingExtraPaths, onReceiptRead },
  ref
) {
  const initialPaths = useMemo(() => [...(existingPath ? [existingPath] : []), ...(existingExtraPaths ?? [])], [existingPath, existingExtraPaths]);
  const [photos, setPhotos] = useState<ReceiptPhoto[]>(
    initialPaths.map((path) => ({ id: path, path, previewUrl: "", existingUrl: "", isExisting: true }))
  );
  const [status, setStatus] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [readProgress, setReadProgress] = useState<number | null>(null);
  const [ocrText, setOcrText] = useState("");
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [ocrItems, setOcrItems] = useState<ReceiptItem[]>([]);
  /** 確かめ用: Azure が返した各品目の範囲の文字（「読み取った文字を見る」に出すだけ。保存しない）。 */
  const [itemSpans, setItemSpans] = useState<{ name: string; start: number; end: number; text: string }[]>([]);
  const [itemsCheck, setItemsCheck] = useState<{ itemsTotal: number; amount?: number; subtotal?: number } | null>(null);
  const [readSource, setReadSource] = useState<"azure" | "device" | null>(null);
  const [azureReady, setAzureReady] = useState(false);
  /** 全画面で見ている写真（なければ null）。 */
  const [viewerPhotoId, setViewerPhotoId] = useState<string | null>(null);
  useEffect(() => {
    if (!onReceiptRead) return;
    let active = true;
    isAzureReceiptAvailable().then((available) => {
      if (active) setAzureReady(available);
    });
    return () => {
      active = false;
    };
  }, [onReceiptRead]);
  /** 読み取りに使った白黒画像（1枚目）。読み違えの原因を調べられるように「読み取った文字を見る」に出す。 */
  const [ocrImageUrl, setOcrImageUrl] = useState("");
  /** 枠合わせの画面に出している、撮ったばかりの写真。 */
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  useImperativeHandle(ref, () => ({
    async prepareSubmit(formData: FormData) {
      const current = photosRef.current;
      if (saveReceiptImages) {
        const pending = current.filter((photo) => !photo.isExisting && photo.compressed);
        if (pending.length > 0 && !householdGroupId) throw new Error("家計グループを確認できませんでした。");
        const uploaded = new Map<string, string>();
        try {
          for (const photo of pending) {
            uploaded.set(photo.id, await uploadReceiptImage(photo.compressed as CompressedReceiptImage, householdGroupId as string));
          }
        } catch (uploadError) {
          // 一部だけ上がった画像は、どの支出にも付かないので消しておく。
          await removeReceiptImages(Array.from(uploaded.values())).catch(() => undefined);
          throw uploadError instanceof Error ? uploadError : new Error("レシート画像のアップロードに失敗しました。");
        }
        const paths = current.map((photo) => (photo.isExisting ? photo.path : uploaded.get(photo.id) ?? "")).filter(Boolean);
        const compressedSize = pending.reduce((sum, photo) => sum + (photo.compressed?.size ?? 0), 0);
        formData.set("receiptImageUrl", paths[0] ?? "");
        formData.set("receiptExtraImageUrls", JSON.stringify(paths.slice(1)));
        formData.set("receiptCompressedSize", compressedSize > 0 ? String(compressedSize) : "");
      }
    }
  }), [householdGroupId, saveReceiptImages]);

  const existingPaths = photos.filter((photo) => photo.isExisting).map((photo) => photo.path);
  const newPhotos = photos.filter((photo) => !photo.isExisting && photo.ocrSource);

  function removePhoto(id: string) {
    setPhotos((current) => current.filter((photo) => photo.id !== id));
    setStatus(saveReceiptImages ? "この写真を外します（保存時に反映されます）。" : "この写真を外しました。");
  }

  function handleFileSelected(file: File | undefined) {
    setStatus("");
    if (!file) return;
    // 読み取る画面では、まず枠に合わせてもらう（枠の外を切り落としてから読むため）。
    if (onReceiptRead) setPendingFile(file);
    else void addPhoto(file);
  }

  async function addPhoto(file: File, crop?: ReceiptCrop) {
    const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `photo-${Date.now()}`;
    setIsBusy(true);
    try {
      // プレビュー（と保存）用の縮小画像と、読み取り用に切り抜き・白黒化した画像を別々に作る。
      const compressed = await compressReceiptImage(file);
      const ocrSource = onReceiptRead ? await prepareReceiptOcrImages(file, crop) : undefined;
      const sourcesToRead = [
        ...photosRef.current.filter((photo) => !photo.isExisting && photo.ocrSource).map((photo) => photo.ocrSource as ReceiptOcrImages),
        ...(ocrSource ? [ocrSource] : [])
      ];
      setPhotos((current) => [
        ...current,
        { id, path: "", previewUrl: compressed.previewUrl, existingUrl: "", isExisting: false, compressed: saveReceiptImages ? compressed : undefined, ocrSource }
      ]);
      if (saveReceiptImages) {
        setStatus(`写真を追加しました（約${Math.round(compressed.size / 1024)}KB）。「保存する」を押したときに保存されます。`);
      }
      setIsBusy(false);
      // 撮ったらそのまま読み取る。手で入れた欄は上書きしない。
      if (onReceiptRead && sourcesToRead.length > 0) await readPhotos(sourcesToRead, false);
    } catch (compressError) {
      setStatus(compressError instanceof Error ? compressError.message : "画像の圧縮に失敗しました。");
    } finally {
      setIsBusy(false);
    }
  }

  /** 写真を読み取って入力欄に下書きする。overwrite が false のときは、手で入れた欄をそのまま残す。 */
  async function readPhotos(sources: ReceiptOcrImages[], overwrite: boolean) {
    if (!onReceiptRead || sources.length === 0) return;
    setStatus("");
    setReadProgress(0);
    try {
      const result = await readReceiptAuto(sources, getTodayJSTDateString(), (percent) => setReadProgress(percent));
      setOcrText(result.text.slice(0, 5000));
      setOcrImageUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        // Azure にはカラーの切り抜き画像を、端末内の読み取りには白黒の画像を使うので、実際に使った方を見せる。
        return URL.createObjectURL(result.source === "azure" ? sources[0].color : sources[0].primary);
      });
      setOcrConfidence(result.confidence);
      setOcrItems(result.draft.items ?? []);
      setItemSpans(result.itemSpans ?? []);
      setItemsCheck(result.itemsTotal !== undefined ? { itemsTotal: result.itemsTotal, amount: result.draft.amount, subtotal: result.subtotal } : null);
      setReadSource(result.source);
      const draft = result.draft;
      const { filled, kept, missing } = onReceiptRead(draft, { overwrite });
      const keptNote = kept.length > 0 ? `${kept.join("・")}は手で入れた内容のままにしました（読み取った値で直すには「もう一度読み取る」を押します）。` : "";
      const missingNote =
        missing.length > 0
          ? `${missing.join("・")}は読み取れませんでした${missing.includes("日付") ? "（日付は今日のままです）" : ""}。手で直してください。`
          : "";
      const sourceNote =
        result.source === "azure"
          ? `Azureで読み取りました${result.currencyCode && result.currencyCode !== "JPY" ? `（通貨が${result.currencyCode}として返ってきたので、金額を確かめてください）` : ""}。`
          : result.fallbackReason
            ? `${result.fallbackReason}この端末の中で読み取りました。`
            : "";
      setStatus(
        sourceNote +
        (filled.length > 0
          ? `${filled.join("・")}を入れました。読み間違いがあるかもしれないので、確かめてから保存してください。${missingNote}${keptNote}`
          : kept.length > 0
            ? `${missingNote}${keptNote}`
            : "金額や日付を読み取れませんでした。明るい場所で、レシートを枠いっぱいにまっすぐ撮り直すと読みやすくなります。")
      );
    } catch {
      setStatus("読み取りに失敗しました。通信できる場所でもう一度試してください（初回は読み取り用のデータをダウンロードします）。");
    } finally {
      setReadProgress(null);
    }
  }

  const canAddPhoto = photos.length < MAX_RECEIPT_PHOTOS;
  const inputDisabled = isBusy || readProgress !== null || pendingFile !== null;
  const fileInput = canAddPhoto && !onReceiptRead ? (
    <label className="grid gap-1 text-xs font-bold text-ink/65">
      {photos.length === 0 ? "レシート写真" : "＋ 続きの写真を追加（長いレシートで全体が収まらない場合）"}
      <input
        className="mobile-input"
        type="file"
        accept="image/*"
        capture="environment"
        value=""
        disabled={inputDisabled}
        onChange={(event) => handleFileSelected(event.target.files?.[0])}
      />
    </label>
  ) : null;

  // 読み取る画面では、撮るボタンを大きく出す。アルバムの写真も選べるようにする。
  const captureButtons = canAddPhoto && onReceiptRead ? (
    <div className="grid gap-2">
      <label
        className={`flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-leaf px-4 text-base font-black text-white shadow-soft transition active:scale-[0.98] ${inputDisabled ? "pointer-events-none opacity-50" : ""}`}
      >
        <span aria-hidden="true">📷</span>
        {photos.length === 0 ? "レシートを撮って読み取る" : "続きを撮る（長いレシート）"}
        <input
          className="sr-only"
          type="file"
          accept="image/*"
          capture="environment"
          value=""
          disabled={inputDisabled}
          onChange={(event) => handleFileSelected(event.target.files?.[0])}
        />
      </label>
      <label className={`flex min-h-10 cursor-pointer items-center justify-center rounded-2xl text-xs font-black text-leaf underline-offset-2 active:underline ${inputDisabled ? "pointer-events-none opacity-50" : ""}`}>
        保存してある写真から選ぶ
        <input
          className="sr-only"
          type="file"
          accept="image/*"
          value=""
          disabled={inputDisabled}
          onChange={(event) => handleFileSelected(event.target.files?.[0])}
        />
      </label>
    </div>
  ) : null;

  const cropSheet = pendingFile ? (
    <ReceiptCropSheet
      file={pendingFile}
      onCancel={() => setPendingFile(null)}
      onConfirm={(crop) => {
        const file = pendingFile;
        setPendingFile(null);
        void addPhoto(file, crop);
      }}
    />
  ) : null;

  // 保存もしない・読み取りもしない画面では、設定の案内だけ出す。
  if (!saveReceiptImages && !onReceiptRead) {
    return (
      <details className="mt-3 rounded-2xl bg-cream/55 p-3">
        <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-bold text-ink">レシート写真</summary>
        <p className="pt-2 text-xs font-bold text-ink/55">レシート画像の保存は設定でオフになっています。設定画面の「レシート画像を保存する」をオンにすると添付できるようになります。</p>
      </details>
    );
  }

  const body = (
      <div className="grid gap-3 pt-2">
        {saveReceiptImages ? (
          <>
            <input type="hidden" name="receiptImageUrl" value={existingPaths[0] ?? ""} />
            <input type="hidden" name="receiptExtraImageUrls" value={JSON.stringify(existingPaths.slice(1))} />
            <input type="hidden" name="receiptCompressedSize" value="" />
          </>
        ) : null}
        {ocrText ? <input type="hidden" name="receiptOcrText" value={ocrText} /> : null}
        {ocrConfidence !== null ? <input type="hidden" name="receiptConfidence" value={ocrConfidence} /> : null}
        {readSource !== null ? <input type="hidden" name="receiptItems" value={JSON.stringify(ocrItems)} /> : null}
        {photos.length > 1 ? (
          <p className="text-xs font-bold text-ink/50">
            {photos.length}枚の写真{saveReceiptImages ? "をこの支出に添付します" : "を読み取ります"}（長いレシートの続きなど）。
          </p>
        ) : null}
        {photos.map((photo, index) => (
          <div key={photo.id} className="grid gap-2 rounded-2xl bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink/60">{index === 0 ? "1枚目" : `${index + 1}枚目（続き）`}</p>
              <button
                type="button"
                className="min-h-9 rounded-xl border border-warn/30 bg-red-50 px-3 text-xs font-bold text-warn transition active:scale-[0.98]"
                onClick={() => removePhoto(photo.id)}
                disabled={readProgress !== null}
              >
                この写真を外す
              </button>
            </div>
            {photo.previewUrl || photo.existingUrl ? (
              <button
                type="button"
                className="relative block w-full overflow-hidden rounded-2xl transition active:scale-[0.99]"
                onClick={() => setViewerPhotoId(photo.id)}
                aria-label={`${index === 0 ? "1枚目" : `${index + 1}枚目`}のレシート写真を大きく見る`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- blob preview or signed storage URL, not an optimizable static asset */}
                <img
                  src={photo.previewUrl || photo.existingUrl}
                  alt={photo.previewUrl ? "レシートのプレビュー" : "保存済みのレシート"}
                  className="max-h-56 w-full object-cover"
                />
                <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-3 py-1 text-[11px] font-bold text-white">タップで大きく見る</span>
              </button>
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
        {fileInput}
        {viewerPhotoId ? (() => {
          const viewable = photos
            .map((photo, index) => ({ id: photo.id, url: photo.previewUrl || photo.existingUrl, label: index === 0 ? "1枚目" : `${index + 1}枚目（続き）` }))
            .filter((photo) => photo.url);
          const startIndex = viewable.findIndex((photo) => photo.id === viewerPhotoId);
          return startIndex < 0 ? null : (
            <ReceiptPhotoViewer photos={viewable} startIndex={startIndex} onClose={() => setViewerPhotoId(null)} />
          );
        })() : null}
        {captureButtons}
        {onReceiptRead && newPhotos.length > 0 ? (
          <button
            type="button"
            className="min-h-12 rounded-2xl border border-leaf/30 bg-emerald-50 px-4 text-sm font-black text-leaf transition active:scale-[0.98] disabled:opacity-50"
            onClick={() => readPhotos(newPhotos.map((photo) => photo.ocrSource as ReceiptOcrImages), true)}
            disabled={isBusy || readProgress !== null}
          >
            {readProgress !== null ? `読み取り中…${readProgress}%` : "もう一度読み取る（読み取った値で入れ直す）"}
          </button>
        ) : null}
        {onReceiptRead && readProgress !== null ? (
          <p className="text-xs font-bold text-ink/50">
            {azureReady
              ? "Azureで読み取っています（写真を読み取りのためにMicrosoft Azureへ送り、読み取り後すぐ消します）。"
              : "この端末の中で読み取っています。初回だけ読み取り用のデータ（数MB）をダウンロードするので、少し時間がかかります。"}
          </p>
        ) : null}
        {onReceiptRead && readProgress === null && ocrItems.length > 0 ? (
          <div className="rounded-2xl bg-white px-4 py-3">
            <p className="text-xs font-black text-ink/60">読み取った品目（{ocrItems.length}件・保存時に一緒に記録します）</p>
            <ul className="mt-2 space-y-1">
              {ocrItems.map((item, index) => (
                <li
                  key={`${index}-${item.name}`}
                  className={`flex items-baseline justify-between gap-3 text-xs font-bold ${item.discount ? "pl-3 text-rose-700/80" : "text-ink/75"}`}
                >
                  <span className="min-w-0 flex-1 break-words">
                    {item.name}
                    {item.quantity !== undefined && item.quantity !== 1 ? ` ×${item.quantity}` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums">{item.totalPrice !== undefined ? `${item.totalPrice.toLocaleString("ja-JP")}円` : ""}</span>
                </li>
              ))}
            </ul>
            {itemsCheck ? (
              <p className="mt-2 border-t border-ink/10 pt-2 text-xs font-bold text-ink/60">
                品目の合計（値引きを含む）は{itemsCheck.itemsTotal.toLocaleString("ja-JP")}円
                {itemsCheck.amount === undefined
                  ? "です。"
                  : itemsCheck.itemsTotal === itemsCheck.amount
                    ? "で、レシートの合計と一致しました。"
                    : itemsCheck.itemsTotal === itemsCheck.subtotal
                      ? `で、税抜きの小計と一致しました（合計${itemsCheck.amount.toLocaleString("ja-JP")}円との差は税です）。`
                      : `で、レシートの合計（${itemsCheck.amount.toLocaleString("ja-JP")}円）と${Math.abs(itemsCheck.amount - itemsCheck.itemsTotal).toLocaleString("ja-JP")}円違います（税抜きの値段で書かれたレシートや、読み落とした行があると違いが出ます）。`}
              </p>
            ) : null}
          </div>
        ) : null}
        {onReceiptRead && photos.length === 0 ? (
          <p className="text-xs font-bold text-ink/50">
            撮った後、レシートに枠を合わせると、金額・日付・お店{azureReady ? "・品目" : ""}を読み取って下の欄に入れます。
            {azureReady ? "読み取りのため、写真をMicrosoft Azureに送ります（読み取り後すぐ消します）。" : ""}
            {saveReceiptImages ? "" : "写真は保存されません（保存するには設定の「レシート画像を保存する」をオンにします）。"}
          </p>
        ) : null}
        {isBusy ? <p className="text-xs font-bold text-ink/50">写真を準備中...</p> : null}
        {status ? <p className="rounded-2xl bg-white px-4 py-3 text-xs font-bold text-ink/70">{status}</p> : null}
        {onReceiptRead && ocrText ? (
          // 読み違えの原因を調べられるように、読み取った文字をそのまま見られるようにする。
          <details className="rounded-2xl bg-white px-4 py-2">
            <summary className="min-h-9 cursor-pointer py-2 text-xs font-bold text-ink/60">読み取った文字を見る</summary>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all pb-2 text-[11px] leading-relaxed text-ink/70">{ocrText}</pre>
            {itemSpans.length > 0 ? (
              <>
                <p className="pt-1 text-xs font-bold text-ink/60">確かめ用：Azureが返した品目ごとの範囲（位置・その範囲の文字）</p>
                <ul className="max-h-64 overflow-auto pb-2 text-[11px] leading-relaxed text-ink/70">
                  {itemSpans.map((span, index) => (
                    <li key={`${index}-${span.start}`} className="border-b border-ink/5 py-1">
                      <span className="font-bold">{span.name}</span>（{span.start}〜{span.end}）: {span.text}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {ocrImageUrl ? (
              <>
                <p className="pt-1 text-xs font-bold text-ink/60">
                  読み取りに使った画像（1枚目・{readSource === "azure" ? "Azureに送ったカラーの画像" : "この端末で読んだ白黒の画像"}）
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element -- blob of the image given to the reader */}
                <img src={ocrImageUrl} alt="読み取りに使った画像" className="mb-2 mt-1 w-full rounded-xl border border-ink/10" />
              </>
            ) : null}
          </details>
        ) : null}
      </div>
  );

  // 支出入力では、レシートから入れるのを基本にするので、たたまずに一番上に大きく出す。
  if (onReceiptRead) {
    return (
      <section className="mt-3 rounded-2xl border border-leaf/20 bg-emerald-50/70 p-3" aria-label="レシートから入力">
        <p className="text-sm font-black text-leaf">レシートから入力</p>
        {body}
        {cropSheet}
      </section>
    );
  }

  return (
    <details className="mt-3 rounded-2xl bg-cream/55 p-3" open={Boolean(existingPath)}>
      <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-bold text-ink">レシート写真</summary>
      {body}
    </details>
  );
});

function ExpenseEditForm({ data, expense, categories, onCancel }: { data: BudgetData; expense: Expense; categories: ReturnType<typeof getCategoriesByKind>; onCancel: () => void }) {
  const initialPaymentType = getExpensePaymentMethodType(expense);
  const [categoryId, setCategoryId] = useState(expense.categoryId);
  const [payer, setPayer] = useState(getExpensePayerLabel(expense));
  const [paymentMethodValue, setPaymentMethodValue] = useState(`${initialPaymentType}:${expense.paymentMethodId ?? ""}`);
  const [error, setError] = useState("");
  const receiptFieldRef = useRef<ReceiptFieldHandle>(null);

  return (
    <form
      action={async (formData) => {
        try {
          await receiptFieldRef.current?.prepareSubmit(formData);
        } catch (uploadError) {
          setError(uploadError instanceof Error ? uploadError.message : "レシート画像のアップロードに失敗しました。");
          return;
        }
        await createExpense(formData);
        onCancel();
      }}
      onSubmit={(event) => {
        if (!categoryId) {
          event.preventDefault();
          setError("カテゴリを選択してください");
        }
      }}
      className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl bg-white p-3"
    >
      <input type="hidden" name="id" value={expense.id} />
      {expense.receiptItems?.length ? <SavedReceiptItems items={expense.receiptItems} /> : null}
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
        ref={receiptFieldRef}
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
  const receiptFieldRef = useRef<ReceiptFieldHandle>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isDateFromReceipt, setIsDateFromReceipt] = useState(false);
  /** 直前のレシート読み取りで読めなかった欄（金額・日付・お店）。欄の下に「手で直してください」と出す。 */
  const [receiptMissing, setReceiptMissing] = useState<string[]>([]);
  // 自動読み取りで手入力を上書きしないよう、各欄が手で入れられたものか、レシートから入れたものかを覚えておく。
  // 読み取りは時間がかかるので、終わった時点の最新の値を見るために ref で持つ。
  const entryStateRef = useRef({ amount: "", location: "", isAmountFromReceipt: false, isLocationFromReceipt: false, isDateManual: false, isCategoryManual: false });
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
    entryStateRef.current.isCategoryManual = true;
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

  /** レシートの読み取り結果を入力欄に下書きする。overwrite が false なら手で入れた欄は残す。入れた項目と残した項目の名前を返す。 */
  function applyReceiptDraft(draft: ReceiptDraft, { overwrite }: { overwrite: boolean }) {
    const state = entryStateRef.current;
    const filled: string[] = [];
    const kept: string[] = [];
    const missing: string[] = [];
    if (!draft.amount) missing.push("金額");
    if (!draft.date) missing.push("日付");
    if (!draft.storeName) missing.push("お店");
    if (draft.amount) {
      if (overwrite || !state.amount || state.isAmountFromReceipt) {
        setAmount(String(draft.amount));
        state.amount = String(draft.amount);
        state.isAmountFromReceipt = true;
        filled.push(`金額（${yen(draft.amount)}）`);
        setError("");
      } else kept.push("金額");
    }
    if (draft.date) {
      if (overwrite || !state.isDateManual) {
        setDate(draft.date);
        setIsDateFromReceipt(true);
        state.isDateManual = false;
        filled.push(`日付（${draft.date.replaceAll("-", "/")}）`);
      } else kept.push("日付");
    }
    if (draft.storeName) {
      if (overwrite || !state.location || state.isLocationFromReceipt) {
        setLocation(draft.storeName);
        state.location = draft.storeName;
        state.isLocationFromReceipt = true;
        filled.push(`お店（${draft.storeName}）`);
      } else kept.push("お店");
    }
    // カテゴリ: 手で選んだものは変えない。前に同じお店で選んだカテゴリか、お店・品名の言葉から推測する。
    if (!state.isCategoryManual) {
      const guess = guessReceiptCategory({ storeName: draft.storeName, items: draft.items, categories, pastExpenses: data.expenses });
      const guessed = guess ? categories.find((category) => category.id === guess.categoryId) : undefined;
      if (guess && guessed) {
        setCategoryId(guess.categoryId);
        filled.push(`カテゴリ（${guessed.name}${guess.reason === "same_store" ? "：前に同じお店で選んだもの" : "：お店や品名から推測"}）`);
      }
    }
    setReceiptMissing(missing);
    if (filled.some((label) => label.startsWith("日付") || label.startsWith("お店")) || missing.includes("日付") || missing.includes("お店")) setIsDetailsOpen(true);
    return { filled, kept, missing };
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
      <nav className="grid grid-cols-2 gap-1 rounded-lg border border-rule bg-white p-1 shadow-sm" aria-label="入力の種類">
        <span className="flex min-h-11 items-center justify-center rounded-2xl bg-leaf text-sm font-black text-white" aria-current="page">支出</span>
        <Link href="/incomes?new=1" prefetch className="flex min-h-11 items-center justify-center rounded-2xl text-sm font-black text-ink/60 transition active:scale-[0.98]">
          収入
        </Link>
      </nav>
      <form
        id="expense-entry-form"
        action={async (formData) => {
          rememberQuickEntryDefaults();
          try {
            await receiptFieldRef.current?.prepareSubmit(formData);
          } catch (uploadError) {
            setError(uploadError instanceof Error ? uploadError.message : "レシート画像のアップロードに失敗しました。");
            return;
          }
          await createExpense(formData);
          setAmount("");
          setLocation("");
          setMemo("");
          entryStateRef.current = { ...entryStateRef.current, amount: "", location: "", isAmountFromReceipt: false, isLocationFromReceipt: false, isCategoryManual: false };
          // レシートから入れた日付だけは次の入力に持ち越さない（手で選んだ日付はこれまでどおり残す）。
          if (isDateFromReceipt) setDate(getTodayJSTDateString());
          setIsDateFromReceipt(false);
          setReceiptMissing([]);
          setReceiptFieldKey((value) => value + 1);
        }}
        onSubmit={(event) => {
          if (!validateForm()) event.preventDefault();
        }}
        className="rounded-lg border border-rule bg-white p-5 shadow-soft"
      >
        <input type="hidden" name="householdGroupId" value={data.householdGroupId ?? ""} />
        <input type="hidden" name="memberId" value={data.currentMemberId ?? ""} />
        <p className="text-sm font-bold text-leaf">支出入力</p>
        {/* レシートから入れるのを基本にするので、読み取りを金額より上に置く。 */}
        <ReceiptField
          key={receiptFieldKey}
          ref={receiptFieldRef}
          householdGroupId={data.householdGroupId}
          saveReceiptImages={Boolean(data.settings.saveReceiptImages)}
          onReceiptRead={applyReceiptDraft}
        />
        <label className="mt-4 grid gap-2">
          <span className="text-sm font-bold text-ink/65">金額{receiptMissing.includes("金額") ? <MissingNote /> : null}</span>
          <input
            className="min-h-16 w-full rounded-2xl border border-emerald-900/10 bg-cream/70 px-4 text-4xl font-black text-ink outline-none transition focus:border-leaf focus:bg-white focus:ring-2 focus:ring-leaf/15"
            name="amount"
            type="number"
            inputMode="numeric"
            placeholder="0"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              entryStateRef.current.amount = event.target.value;
              entryStateRef.current.isAmountFromReceipt = false;
              setReceiptMissing((current) => current.filter((label) => label !== "金額"));
            }}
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
                      entryStateRef.current.isCategoryManual = true;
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
              entryStateRef.current.isCategoryManual = true;
            }}
          >
            <option value="">選択してください</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.icon} {category.name}</option>)}
            <option value={newCategoryValue}>＋ 新しいカテゴリを追加</option>
          </select>
        </Field>

        <details className="mt-3 rounded-2xl bg-cream/55 p-3" open={isDetailsOpen} onToggle={(event) => setIsDetailsOpen(event.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-bold text-ink">日付・支払者・支払い方法・メモ</summary>
          <div className="grid gap-3 pt-2">
            <Field label="日付" note={receiptMissing.includes("日付") ? "レシートから読めず、今日の日付のままです" : undefined}>
              <input
                className="mobile-input"
                name="date"
                type="date"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setIsDateFromReceipt(false);
                  entryStateRef.current.isDateManual = true;
                  setReceiptMissing((current) => current.filter((label) => label !== "日付"));
                }}
              />
            </Field>
            <Field label="支払者"><PayerSelect data={data} value={payer} onChange={setPayer} /></Field>
            <PaymentMethodFields data={data} value={paymentMethodValue} onChange={setPaymentMethodValue} />
            <Field label="対象">
              <select className="mobile-input" name="target" value={target} onChange={(event) => setTarget(event.target.value as ExpenseTarget)}>
                {Object.entries(targetLabels).map(([targetValue, label]) => <option key={targetValue} value={targetValue}>{label}</option>)}
              </select>
            </Field>
            <Field label="お店・場所" note={receiptMissing.includes("お店") ? "レシートから読めませんでした" : undefined}>
              <input
                className="mobile-input"
                name="location"
                value={location}
                onChange={(event) => {
                  setLocation(event.target.value);
                  entryStateRef.current.location = event.target.value;
                  entryStateRef.current.isLocationFromReceipt = false;
                  setReceiptMissing((current) => current.filter((label) => label !== "お店"));
                }}
                placeholder="イオン、Amazon など"
              />
            </Field>
            <Field label="メモ"><input className="mobile-input" name="memo" value={memo} onChange={(event) => setMemo(event.target.value)} placeholder="週末まとめ買い など" /></Field>
          </div>
        </details>

        <input type="hidden" name="receiptRetentionPolicy" value={data.settings.receiptRetentionPolicy} />

        {displayError ? <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-warn">{displayError}</p> : null}
        {categories.length === 0 ? <p className="mt-3 rounded-2xl bg-cream/60 px-4 py-3 text-sm font-bold text-ink/60">支出カテゴリがまだありません。この画面で新しいカテゴリを追加できます。</p> : null}
        <div className="mt-5 hidden sm:block"><FormSubmitButton className="min-h-14 w-full rounded-2xl bg-leaf px-4 py-3 text-base font-black text-white shadow-soft transition active:scale-[0.98] disabled:bg-ink/20" /></div>
        {/* スマホでは入力欄を見ている間だけ画面下に貼りつき、フォームを過ぎたら一緒に流れる（下の一覧のボタンに重ならない）。 */}
        <div className="sticky bottom-[calc(80px+env(safe-area-inset-bottom))] z-20 mt-5 sm:hidden">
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

/** 保存されたレシートの品目を見るだけの一覧（編集はしない）。値引きは字下げして赤字にする。 */
function SavedReceiptItems({ items }: { items: ReceiptItem[] }) {
  const total = items.every((item) => item.totalPrice !== undefined) ? items.reduce((sum, item) => sum + (item.totalPrice as number), 0) : undefined;
  return (
    <details className="min-w-0 rounded-2xl bg-cream/60 px-3 py-2" open>
      <summary className="min-h-9 cursor-pointer py-2 text-xs font-black text-ink/60">レシートの品目（{items.length}件）</summary>
      <ul className="space-y-1 pb-2">
        {items.map((item, index) => (
          <li
            key={`${index}-${item.name}`}
            className={`flex items-baseline justify-between gap-3 text-xs font-bold ${item.discount ? "pl-3 text-rose-700/80" : "text-ink/75"}`}
          >
            <span className="min-w-0 flex-1 break-words">
              {item.name}
              {item.quantity !== undefined && item.quantity !== 1 ? ` ×${item.quantity}` : ""}
              {item.unitPrice !== undefined && item.quantity !== undefined && item.quantity !== 1 ? `（単価${item.unitPrice.toLocaleString("ja-JP")}円）` : ""}
            </span>
            <span className="shrink-0 tabular-nums">{item.totalPrice !== undefined ? `${item.totalPrice.toLocaleString("ja-JP")}円` : ""}</span>
          </li>
        ))}
      </ul>
      {total !== undefined ? <p className="border-t border-ink/10 pb-1 pt-2 text-xs font-bold text-ink/60">品目の合計（値引きを含む）: {total.toLocaleString("ja-JP")}円</p> : null}
    </details>
  );
}

function Field({ label, children, className = "", note }: { label: string; children: React.ReactNode; className?: string; note?: string }) {
  return (
    <label className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 text-sm font-bold text-ink/65 ${className}`}>
      {label}
      {children}
      {note ? <span className="text-xs font-black text-amber-700">{note}。確かめて直してください。</span> : null}
    </label>
  );
}

/** レシートから読めなかった欄の見出しに付ける印。 */
function MissingNote() {
  return <span className="ml-2 text-xs font-black text-amber-700">レシートから読めませんでした。手で入れてください。</span>;
}
