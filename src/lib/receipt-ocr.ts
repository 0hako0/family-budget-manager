"use client";

import { checkAmountWithEnglishReading, mergeReadings, needsAnotherReading, parseReceiptTextDetailed, type ReceiptReading } from "@/lib/receipt-parse";
import type { AzureReceiptResponse } from "@/lib/receipt-azure";

/**
 * レシート写真の文字を読み取る。2つのやり方がある。
 * - Azure（サーバーに AZURE_DI_ENDPOINT / AZURE_DI_KEY が設定されているときだけ）:
 *   切り抜いたカラー写真を自分のサーバー経由で Microsoft Azure Document Intelligence に送り、品名・個数まで読む。
 *   Azure 側では読み取り後すぐ消す処理をしている（消さなくても24時間で自動削除、と公式資料にある）。
 * - 端末内（Tesseract.js）: 写真はどこにも送らない。読み取りの仕組みと日本語の辞書データは、
 *   初回だけ公開のCDN（jsDelivr）からダウンロードされ、ブラウザに保存されて次回から使い回される。
 */

/** 1枚の写真から作った、読み取り用の2種類の画像（receipt-image.ts の prepareReceiptForOcr）。 */
export type ReceiptOcrImages = {
  /** 幅1400pxの白黒画像。1回目に「1列の文章」として読む。 */
  primary: Blob;
  /** 幅1000pxの白黒画像。足りない項目があれば、2回目に「1つの文章のかたまり」として読む。
   *  （3回目は primary を英語の辞書だけで読み、金額を確かめる） */
  alternate: Blob;
  /** 切り抜いただけのカラー画像。Azure の読み取りに送る。 */
  color: Blob;
};

export type ReceiptOcrResult = ReceiptReading & {
  text: string;
  /** 0〜100。Tesseract が出す読み取りの確からしさの平均（Azure のときは合計金額の確からしさ）。 */
  confidence: number;
  /** どちらで読んだか。azure: Microsoft Azure に送って読んだ / device: この端末の中で読んだ。 */
  source: "azure" | "device";
  /** Azure で読めずに端末内の読み取りに切り替えたときの理由。 */
  fallbackReason?: string;
  /** Azure が返した合計金額の通貨（JPY 以外なら注意を出す）。 */
  currencyCode?: string;
  /** 品目（値引きを含む）の金額の合計。Azure で読んだときだけ入る。 */
  itemsTotal?: number;
  /** Azure が返した小計。 */
  subtotal?: number;
  /** 確かめ用: Azure が返した各品目の範囲の文字。 */
  itemSpans?: AzureReceiptResponse["itemSpans"];
};

let azureAvailable: Promise<boolean> | null = null;

/** サーバーに Azure のキーが設定されているか（1回だけ聞いて覚えておく）。 */
export function isAzureReceiptAvailable(): Promise<boolean> {
  azureAvailable ??= fetch("/api/receipt/analyze", { cache: "no-store" })
    .then(async (response) => (response.ok ? Boolean(((await response.json()) as { available?: boolean }).available) : false))
    .catch(() => false);
  return azureAvailable;
}

/**
 * Azure が使えるときは Azure で読み、使えないときや失敗したときは端末内の読み取り（readReceipt）に切り替える。
 */
export async function readReceiptAuto(images: ReceiptOcrImages[], today: string, onProgress?: (percent: number) => void): Promise<ReceiptOcrResult> {
  let fallbackReason: string | undefined;
  if (images.length > 0 && (await isAzureReceiptAvailable())) {
    try {
      onProgress?.(10);
      return await readReceiptWithAzure(images, today, onProgress);
    } catch (error) {
      fallbackReason = error instanceof Error ? error.message : "Azureで読み取れませんでした。";
    }
  }
  const result = await readReceipt(images, today, onProgress);
  return { ...result, fallbackReason };
}

async function readReceiptWithAzure(images: ReceiptOcrImages[], today: string, onProgress?: (percent: number) => void): Promise<ReceiptOcrResult> {
  const form = new FormData();
  images.forEach((image, index) => form.append("image", image.color, `receipt-${index + 1}.jpg`));
  const response = await fetch("/api/receipt/analyze", { method: "POST", body: form, cache: "no-store" });
  const body = (await response.json().catch(() => ({}))) as Partial<AzureReceiptResponse> & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Azureで読み取れませんでした。");
  onProgress?.(100);
  // 未来の日付は読み違いとみなして使わない。
  const date = body.date && body.date <= today ? body.date : undefined;
  return {
    draft: { amount: body.amount, date, storeName: body.storeName, items: body.items ?? [] },
    text: body.text ?? "",
    confidence: body.confidence ?? 0,
    source: "azure",
    currencyCode: body.currencyCode,
    itemsTotal: body.itemsTotal,
    subtotal: body.subtotal,
    itemSpans: body.itemSpans
  };
}

/** この端末の中（Tesseract.js）だけで読む。 */
export async function readReceipt(images: ReceiptOcrImages[], today: string, onProgress?: (percent: number) => void): Promise<ReceiptOcrResult> {
  if (images.length === 0) return { draft: {}, text: "", confidence: 0, source: "device" };
  // 読み取りを使うときだけ読み込む（ふだんの画面表示を重くしないため）。
  const { createWorker, PSM } = await import("tesseract.js");
  // 進み具合: 3回の読み取り（日本語1回目、日本語2回目、英語で金額の確かめ）を、それぞれ3分の1として数える。
  const PASS_COUNT = 3;
  let pass = 0;
  let currentIndex = 0;
  const worker = await createWorker(["jpn", "eng"], 1, {
    logger: (message: { status: string; progress: number }) => {
      if (!onProgress || message.status !== "recognizing text") return;
      onProgress(Math.min(99, Math.round(((pass + (currentIndex + message.progress) / images.length) / PASS_COUNT) * 100)));
    }
  });

  const recognizeAll = async (blobs: Blob[]) => {
    const texts: string[] = [];
    const confidences: number[] = [];
    currentIndex = 0;
    for (const blob of blobs) {
      const { data } = await worker.recognize(blob);
      texts.push(data.text);
      confidences.push(data.confidence);
      currentIndex += 1;
    }
    return { text: texts.join("\n"), confidence: confidences.reduce((sum, value) => sum + value, 0) / confidences.length };
  };

  try {
    // 1回目: レシートは1列に行が並ぶので、「1列の文章」として読む（自動の段組み判定だと下の方を読み落とすことがある）。
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN });
    const first = await recognizeAll(images.map((image) => image.primary));
    let reading = parseReceiptTextDetailed(first.text, today);
    let text = first.text;
    let confidence = first.confidence;

    // 2回目: 金額・日付・お店のどれかが取れないか、金額が「合計」の行から取れなかったときだけ、
    // 小さめの画像を「1つの文章のかたまり」として読み直し、結果をまとめる。
    if (needsAnotherReading(reading)) {
      pass = 1;
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      const second = await recognizeAll(images.map((image) => image.alternate));
      reading = mergeReadings(reading, parseReceiptTextDetailed(second.text, today));
      text = `${first.text}\n${second.text}`;
      confidence = (first.confidence + second.confidence) / 2;
    }

    // 3回目: 英語の辞書だけで読み直し、金額を確かめる。日本語の辞書は大きな太字の数字を
    // 漢字と読み違えることがある（例: 「¥550」を「¥856」や「己己〇」と読む）が、英語の辞書は数字をはっきり読める。
    // 日本語で「合計」の行から金額が取れたときは読まない。失敗しても、それまでの結果は使う。
    if (reading.amountLevel !== 1) {
      pass = 2;
      try {
        await worker.reinitialize("eng");
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
        const english = await recognizeAll(images.map((image) => image.primary));
        reading = checkAmountWithEnglishReading(reading, english.text);
        text = `${text}\n${english.text}`;
      } catch {
        // 英語での確かめは、できなくても読み取り全体は失敗にしない。
      }
    }
    onProgress?.(100);
    return { ...reading, text, confidence: Math.round(confidence), source: "device" };
  } finally {
    await worker.terminate();
  }
}
