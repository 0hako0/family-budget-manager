"use client";

import { createClient } from "@/lib/supabase/client";

export type CompressedReceiptImage = {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  size: number;
};

export async function compressReceiptImage(file: File, maxLongEdge = 1280, quality = 0.75): Promise<CompressedReceiptImage> {
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(imageUrl);
    const scale = Math.min(1, maxLongEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("画像を圧縮できませんでした。");
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("画像を圧縮できませんでした。"))), "image/jpeg", quality);
    });
    return { blob, previewUrl: URL.createObjectURL(blob), width, height, size: blob.size };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

/**
 * 読み取り（OCR）用にレシート写真を整える。
 * 1. 長辺2000pxに縮める（向きはブラウザが写真の向き情報に合わせて描く）
 * 2. 白っぽい紙の部分だけを切り抜く（机などの背景の模様を文字と読み違えないため）
 * 3. 指定の幅（既定1400px）にそろえ、白黒（大津の二値化）にする
 *    大きな太字（「合計」など）は幅を小さめにした方が読みやすいので、読み直し用に別の幅でも作る。
 */
export async function prepareReceiptForOcr(file: File, targetWidth = 1400): Promise<Blob> {
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(imageUrl);
    const scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const source = document.createElement("canvas");
    source.width = width;
    source.height = height;
    const sourceContext = source.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) throw new Error("画像を読み取れませんでした。");
    sourceContext.drawImage(image, 0, 0, width, height);
    const pixels = sourceContext.getImageData(0, 0, width, height).data;

    const box = findPaperBox(pixels, width, height);
    const targetScale = Math.min(targetWidth / box.width, 8000 / box.height);
    const outWidth = Math.max(1, Math.round(box.width * targetScale));
    const outHeight = Math.max(1, Math.round(box.height * targetScale));
    const output = document.createElement("canvas");
    output.width = outWidth;
    output.height = outHeight;
    const outputContext = output.getContext("2d", { willReadFrequently: true });
    if (!outputContext) throw new Error("画像を読み取れませんでした。");
    outputContext.imageSmoothingQuality = "high";
    outputContext.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, outWidth, outHeight);

    const imageData = outputContext.getImageData(0, 0, outWidth, outHeight);
    binarize(imageData.data);
    outputContext.putImageData(imageData, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      output.toBlob((result) => (result ? resolve(result) : reject(new Error("画像を読み取れませんでした。"))), "image/png");
    });
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

/** 明るく色の薄い（＝白い紙の）画素が多い列と行から、レシートの範囲を求める。見つからなければ全体を使う。 */
function findPaperBox(pixels: Uint8ClampedArray, width: number, height: number) {
  const step = 4;
  const isPaper = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    const r = pixels[offset];
    const g = pixels[offset + 1];
    const b = pixels[offset + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max === 0 ? 0 : ((max - min) / max) * 255;
    return max > 150 && saturation < 60;
  };
  let left = -1;
  let right = -1;
  for (let x = 0; x < width; x += 1) {
    let count = 0;
    for (let y = 0; y < height; y += step) if (isPaper(x, y)) count += 1;
    if (count / (height / step) > 0.35) {
      if (left < 0) left = x;
      right = x;
    }
  }
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    let count = 0;
    for (let x = 0; x < width; x += step) if (isPaper(x, y)) count += 1;
    if (count / (width / step) > 0.25) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  if (left < 0 || top < 0) return { x: 0, y: 0, width, height };
  const x = Math.max(0, left - 10);
  const y = Math.max(0, top - 10);
  const boxWidth = Math.min(width, right + 10) - x;
  const boxHeight = Math.min(height, bottom + 10) - y;
  // 切り抜きが小さすぎるときは、紙の見つけ方を間違えたとみなして全体を使う。
  if (boxWidth < width * 0.2 || boxHeight < height * 0.2) return { x: 0, y: 0, width, height };
  return { x, y, width: boxWidth, height: boxHeight };
}

/** 灰色にしてから、大津の方法で決めたしきい値で白黒にする。 */
function binarize(data: Uint8ClampedArray) {
  const histogram = new Array<number>(256).fill(0);
  const grays = new Uint8Array(data.length / 4);
  for (let i = 0; i < grays.length; i += 1) {
    const gray = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
    grays[i] = gray;
    histogram[gray] += 1;
  }
  const total = grays.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t += 1) sumAll += t * histogram[t];
  let weightBack = 0;
  let sumBack = 0;
  let bestVariance = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t += 1) {
    weightBack += histogram[t];
    if (weightBack === 0) continue;
    const weightFore = total - weightBack;
    if (weightFore === 0) break;
    sumBack += t * histogram[t];
    const meanBack = sumBack / weightBack;
    const meanFore = (sumAll - sumBack) / weightFore;
    const variance = weightBack * weightFore * (meanBack - meanFore) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = t;
    }
  }
  for (let i = 0; i < grays.length; i += 1) {
    const value = grays[i] > threshold ? 255 : 0;
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
}

/** 圧縮済みレシート画像を家計グループ配下のパスにアップロードし、保存先パスを返す。 */
export async function uploadReceiptImage(compressed: CompressedReceiptImage, householdGroupId: string): Promise<string> {
  const path = `${householdGroupId}/${crypto.randomUUID()}.jpg`;
  const supabase = createClient();
  const { error } = await supabase.storage.from("receipts").upload(path, compressed.blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error("レシート画像のアップロードに失敗しました。");
  return path;
}

/** 保存に使われなかったレシート画像をストレージから消す（失敗しても保存の流れは止めない）。 */
export async function removeReceiptImages(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const supabase = createClient();
  await supabase.storage.from("receipts").remove(paths);
}

export function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("画像を読み込めませんでした。"));
    image.src = url;
  });
}
