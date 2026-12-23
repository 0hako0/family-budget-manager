"use client";

/**
 * レシート写真の文字を端末内（ブラウザ）で読み取る。
 * 写真はどこにも送らない。読み取りの仕組み（Tesseract.js）と日本語の辞書データは、
 * 初回だけ公開のCDN（jsDelivr）からダウンロードされ、ブラウザに保存されて次回から使い回される。
 * 有料のサービスやAPIキーは使わない。
 */

export type ReceiptOcrResult = {
  text: string;
  /** 0〜100。Tesseract が出す読み取りの確からしさの平均。 */
  confidence: number;
};

export async function readReceiptText(images: Blob[], onProgress?: (percent: number) => void): Promise<ReceiptOcrResult> {
  if (images.length === 0) return { text: "", confidence: 0 };
  // 読み取りを使うときだけ読み込む（ふだんの画面表示を重くしないため）。
  const { createWorker, PSM } = await import("tesseract.js");
  let currentIndex = 0;
  const worker = await createWorker(["jpn", "eng"], 1, {
    logger: (message: { status: string; progress: number }) => {
      if (!onProgress) return;
      if (message.status === "recognizing text") {
        onProgress(Math.round(((currentIndex + message.progress) / images.length) * 100));
      }
    }
  });

  try {
    // レシートは1列に行が並ぶので、「1列の文章」として読ませる（自動の段組み判定だと下の方を読み落とすことがある）。
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN });
    const texts: string[] = [];
    const confidences: number[] = [];
    for (const image of images) {
      const { data } = await worker.recognize(image);
      texts.push(data.text);
      confidences.push(data.confidence);
      currentIndex += 1;
    }
    const confidence = confidences.reduce((sum, value) => sum + value, 0) / confidences.length;
    return { text: texts.join("\n"), confidence: Math.round(confidence) };
  } finally {
    await worker.terminate();
  }
}
