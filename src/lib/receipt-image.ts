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

/** 写真の中のレシートの範囲。0〜1の割合で表す（写真を rotation だけ時計回りに回した後の向きで）。 */
export type ReceiptCropRect = { x: number; y: number; width: number; height: number };
export type ReceiptCrop = { rect: ReceiptCropRect; rotation: 0 | 90 | 180 | 270 };

export type ReceiptOcrImageSet = {
  primary: Blob;
  alternate: Blob;
  /** 切り抜いただけのカラー画像（JPEG、長辺1800pxまで）。Azure の読み取りに送る。白黒にしない方がAIの読み取りは正確なため。 */
  color: Blob;
};

/**
 * 写真を rotation だけ時計回りに回したキャンバスを返す（0なら回さずに画像をそのまま返す）。
 * 向き情報（EXIF）はブラウザが画像を描くときに反映するので、ここでは人が選んだ回転だけを足す。
 */
function orient(image: HTMLImageElement, rotation: ReceiptCrop["rotation"]): { source: CanvasImageSource; width: number; height: number; release: () => void } {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (rotation === 0) return { source: image, width, height, release: () => undefined };
  const swap = rotation === 90 || rotation === 270;
  const canvas = document.createElement("canvas");
  canvas.width = swap ? height : width;
  canvas.height = swap ? width : height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("画像を読み取れませんでした。");
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((rotation * Math.PI) / 180);
  context.drawImage(image, -width / 2, -height / 2);
  return { source: canvas, width: canvas.width, height: canvas.height, release: () => releaseCanvas(canvas) };
}

/** iPhoneのSafariはキャンバスのメモリの上限が小さいので、使い終わったら中身を捨てる。 */
function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * 画像の一部を指定の大きさに描き直す。大きく縮めるときは半分ずつ縮める。
 * （一度に大きく縮めると、iPhoneのSafariでは細い文字がつぶれたりギザギザになったりするため）
 */
function resampleRegion(
  source: CanvasImageSource,
  box: { x: number; y: number; width: number; height: number },
  outWidth: number,
  outHeight: number
): HTMLCanvasElement {
  let current: CanvasImageSource = source;
  let region = { ...box };
  const intermediates: HTMLCanvasElement[] = [];
  while (region.width > outWidth * 2) {
    const next = document.createElement("canvas");
    next.width = Math.max(1, Math.round(region.width / 2));
    next.height = Math.max(1, Math.round(region.height / 2));
    const context = next.getContext("2d");
    if (!context) throw new Error("画像を読み取れませんでした。");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(current, region.x, region.y, region.width, region.height, 0, 0, next.width, next.height);
    intermediates.push(next);
    current = next;
    region = { x: 0, y: 0, width: next.width, height: next.height };
  }
  const output = document.createElement("canvas");
  output.width = outWidth;
  output.height = outHeight;
  const context = output.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("画像を読み取れませんでした。");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(current, region.x, region.y, region.width, region.height, 0, 0, outWidth, outHeight);
  intermediates.forEach(releaseCanvas);
  return output;
}

/** 写真を小さく描いて、白い紙（レシート）がありそうな範囲を割合で返す。見つからなければ全体。 */
function detectPaperRect(source: CanvasImageSource, width: number, height: number): ReceiptCropRect {
  const scale = Math.min(1, 1000 / Math.max(width, height));
  const smallWidth = Math.max(1, Math.round(width * scale));
  const smallHeight = Math.max(1, Math.round(height * scale));
  const small = resampleRegion(source, { x: 0, y: 0, width, height }, smallWidth, smallHeight);
  const context = small.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("画像を読み取れませんでした。");
  const box = findPaperBox(context.getImageData(0, 0, smallWidth, smallHeight).data, smallWidth, smallHeight);
  releaseCanvas(small);
  return { x: box.x / smallWidth, y: box.y / smallHeight, width: box.width / smallWidth, height: box.height / smallHeight };
}

/**
 * 枠合わせの画面用に、回した後の小さめのプレビュー画像と、自動で見つけたレシートの範囲を作る。
 */
export async function prepareReceiptCropPreview(file: File, rotation: ReceiptCrop["rotation"]): Promise<{ previewUrl: string; autoRect: ReceiptCropRect }> {
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(imageUrl);
    const oriented = orient(image, rotation);
    try {
      const autoRect = detectPaperRect(oriented.source, oriented.width, oriented.height);
      const scale = Math.min(1, 1200 / Math.max(oriented.width, oriented.height));
      const preview = resampleRegion(
        oriented.source,
        { x: 0, y: 0, width: oriented.width, height: oriented.height },
        Math.max(1, Math.round(oriented.width * scale)),
        Math.max(1, Math.round(oriented.height * scale))
      );
      const blob = await new Promise<Blob>((resolve, reject) => {
        preview.toBlob((result) => (result ? resolve(result) : reject(new Error("画像を読み込めませんでした。"))), "image/jpeg", 0.85);
      });
      releaseCanvas(preview);
      return { previewUrl: URL.createObjectURL(blob), autoRect };
    } finally {
      oriented.release();
    }
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

/**
 * 読み取り（OCR）用にレシート写真を整える。
 * 1. 人が選んだ向きに回し、枠で選んだ範囲（なければ自動で見つけた白い紙の範囲）を、元の写真の解像度のまま切り抜く
 *    （先に全体を縮めてから切り抜くと、レシートが小さく写った写真で文字がつぶれるため）
 * 2. 幅1400px（1回目用）と幅1000px（読み直し用。大きな太字の「合計」などはこちらの方が読みやすい）に、半分ずつ縮めてそろえる
 * 3. 白黒（大津の二値化）にする
 */
export async function prepareReceiptOcrImages(file: File, crop?: ReceiptCrop): Promise<ReceiptOcrImageSet> {
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(imageUrl);
    const oriented = orient(image, crop?.rotation ?? 0);
    try {
      const rect = crop?.rect ?? detectPaperRect(oriented.source, oriented.width, oriented.height);
      const x = Math.max(0, Math.round(rect.x * oriented.width));
      const y = Math.max(0, Math.round(rect.y * oriented.height));
      const box = {
        x,
        y,
        width: Math.max(1, Math.min(oriented.width - x, Math.round(rect.width * oriented.width))),
        height: Math.max(1, Math.min(oriented.height - y, Math.round(rect.height * oriented.height)))
      };
      const primary = await renderForOcr(oriented.source, box, 1400);
      const alternate = await renderForOcr(oriented.source, box, 1000);
      const color = await renderColor(oriented.source, box, 1800);
      return { primary, alternate, color };
    } finally {
      oriented.release();
    }
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

/** 切り抜いた範囲を、色はそのままで長辺 maxLongEdge px までに縮めた JPEG にする（Azure の無料プランは1枚4MBまで）。 */
async function renderColor(source: CanvasImageSource, box: { x: number; y: number; width: number; height: number }, maxLongEdge: number): Promise<Blob> {
  const scale = Math.min(1, maxLongEdge / Math.max(box.width, box.height));
  const outWidth = Math.max(1, Math.round(box.width * scale));
  const outHeight = Math.max(1, Math.round(box.height * scale));
  const output = resampleRegion(source, box, outWidth, outHeight);
  const blob = await new Promise<Blob>((resolve, reject) => {
    output.toBlob((result) => (result ? resolve(result) : reject(new Error("画像を読み取れませんでした。"))), "image/jpeg", 0.85);
  });
  releaseCanvas(output);
  return blob;
}

async function renderForOcr(source: CanvasImageSource, box: { x: number; y: number; width: number; height: number }, targetWidth: number): Promise<Blob> {
  // 縦に長いレシートでもキャンバスの上限（iPhoneは約1670万画素）を超えないよう、高さは8000pxまでにする。
  const scale = Math.min(targetWidth / box.width, 8000 / box.height);
  const outWidth = Math.max(1, Math.round(box.width * scale));
  const outHeight = Math.max(1, Math.round(box.height * scale));
  const output = resampleRegion(source, box, outWidth, outHeight);
  const context = output.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("画像を読み取れませんでした。");
  const imageData = context.getImageData(0, 0, outWidth, outHeight);
  binarize(imageData.data);
  context.putImageData(imageData, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    output.toBlob((result) => (result ? resolve(result) : reject(new Error("画像を読み取れませんでした。"))), "image/png");
  });
  releaseCanvas(output);
  return blob;
}

/** 明るく色の薄い（＝白い紙の）画素が多い列と行から、レシートの範囲を求める。見つからなければ全体を使う。 */
function findPaperBox(pixels: Uint8ClampedArray, width: number, height: number) {
  const step = 2;
  const margin = Math.max(2, Math.round(Math.max(width, height) * 0.005));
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
  const x = Math.max(0, left - margin);
  const y = Math.max(0, top - margin);
  const boxWidth = Math.min(width, right + margin) - x;
  const boxHeight = Math.min(height, bottom + margin) - y;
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
