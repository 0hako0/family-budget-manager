"use client";

import { checkAmountWithEnglishReading, mergeReadings, needsAnotherReading, parseReceiptTextDetailed, type ReceiptReading } from "@/lib/receipt-parse";

/**
 * レシート写真の文字を端末内（ブラウザ）で読み取る。
 * 写真はどこにも送らない。読み取りの仕組み（Tesseract.js）と日本語の辞書データは、
 * 初回だけ公開のCDN（jsDelivr）からダウンロードされ、ブラウザに保存されて次回から使い回される。
 * 有料のサービスやAPIキーは使わない。
 */

/** 1枚の写真から作った、読み取り用の2種類の画像（receipt-image.ts の prepareReceiptForOcr）。 */
export type ReceiptOcrImages = {
  /** 幅1400pxの白黒画像。1回目に「1列の文章」として読む。 */
  primary: Blob;
  /** 幅1000pxの白黒画像。足りない項目があれば、2回目に「1つの文章のかたまり」として読む。
   *  （3回目は primary を英語の辞書だけで読み、金額を確かめる） */
  alternate: Blob;
};

export type ReceiptOcrResult = ReceiptReading & {
  text: string;
  /** 0〜100。Tesseract が出す読み取りの確からしさの平均。 */
  confidence: number;
};

export async function readReceipt(images: ReceiptOcrImages[], today: string, onProgress?: (percent: number) => void): Promise<ReceiptOcrResult> {
  if (images.length === 0) return { draft: {}, text: "", confidence: 0 };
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
    return { ...reading, text, confidence: Math.round(confidence) };
  } finally {
    await worker.terminate();
  }
}
