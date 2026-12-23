"use client";

import { useEffect, useRef, useState } from "react";
import { prepareReceiptCropPreview, type ReceiptCrop, type ReceiptCropRect } from "@/lib/receipt-image";

type Rotation = ReceiptCrop["rotation"];
type DragMode = "move" | "nw" | "ne" | "sw" | "se";

const MIN_SIZE = 0.08;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** 時計回りに90度回したときの、枠の位置（割合）の移り先。 */
function rotateRect(rect: ReceiptCropRect): ReceiptCropRect {
  return { x: 1 - rect.y - rect.height, y: rect.x, width: rect.height, height: rect.width };
}

/**
 * 撮ったレシート写真の上に縦長の枠を出し、レシートに合わせてもらう画面。
 * 枠の外を切り落としてから読み取るので、机や指などを文字と読み違えにくくなる。
 * （iPhoneのカメラ画面には枠を重ねられないので、撮った後に合わせてもらう）
 */
export function ReceiptCropSheet({ file, onConfirm, onCancel }: { file: File; onConfirm: (crop: ReceiptCrop) => void; onCancel: () => void }) {
  const [rotation, setRotation] = useState<Rotation>(0);
  const [previewUrl, setPreviewUrl] = useState("");
  const [rect, setRect] = useState<ReceiptCropRect>({ x: 0.1, y: 0.05, width: 0.8, height: 0.9 });
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ mode: DragMode; startX: number; startY: number; startRect: ReceiptCropRect } | null>(null);
  const isFirstLoadRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    let createdUrl = "";
    setIsLoading(true);
    prepareReceiptCropPreview(file, rotation)
      .then(({ previewUrl: url, autoRect }) => {
        createdUrl = url;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setPreviewUrl(url);
        // 最初は自動で見つけたレシートの範囲に枠を置く。回したときは、今の枠をそのまま一緒に回す。
        if (isFirstLoadRef.current) setRect(autoRect);
        isFirstLoadRef.current = false;
        setError("");
      })
      .catch(() => {
        if (!cancelled) setError("写真を表示できませんでした。撮り直してください。");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file, rotation]);

  function pointerPosition(event: React.PointerEvent) {
    const box = frameRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  }

  function startDrag(mode: DragMode, event: React.PointerEvent) {
    const position = pointerPosition(event);
    if (!position) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragRef.current = { mode, startX: position.x, startY: position.y, startRect: rect };
  }

  function moveDrag(event: React.PointerEvent) {
    const drag = dragRef.current;
    const position = pointerPosition(event);
    if (!drag || !position) return;
    event.preventDefault();
    const dx = position.x - drag.startX;
    const dy = position.y - drag.startY;
    const start = drag.startRect;
    if (drag.mode === "move") {
      setRect({ ...start, x: clamp(start.x + dx, 0, 1 - start.width), y: clamp(start.y + dy, 0, 1 - start.height) });
      return;
    }
    let left = start.x;
    let top = start.y;
    let right = start.x + start.width;
    let bottom = start.y + start.height;
    if (drag.mode === "nw" || drag.mode === "sw") left = clamp(left + dx, 0, right - MIN_SIZE);
    if (drag.mode === "ne" || drag.mode === "se") right = clamp(right + dx, left + MIN_SIZE, 1);
    if (drag.mode === "nw" || drag.mode === "ne") top = clamp(top + dy, 0, bottom - MIN_SIZE);
    if (drag.mode === "sw" || drag.mode === "se") bottom = clamp(bottom + dy, top + MIN_SIZE, 1);
    setRect({ x: left, y: top, width: right - left, height: bottom - top });
  }

  function endDrag() {
    dragRef.current = null;
  }

  const handles: { mode: DragMode; className: string }[] = [
    { mode: "nw", className: "-left-4 -top-4" },
    { mode: "ne", className: "-right-4 -top-4" },
    { mode: "sw", className: "-bottom-4 -left-4" },
    { mode: "se", className: "-bottom-4 -right-4" }
  ];

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/90 px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-[calc(16px+env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-label="レシートを枠に合わせる">
      <p className="text-center text-sm font-black text-white">レシートが枠にぴったり収まるように、四すみを動かしてください</p>
      <p className="mt-1 text-center text-xs font-bold text-white/70">枠の外は切り落としてから読み取ります。横向きなら「回す」で縦にします。</p>
      <div className="mt-3 flex min-h-0 flex-1 items-center justify-center">
        {error ? (
          <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-warn">{error}</p>
        ) : previewUrl ? (
          <div
            ref={frameRef}
            className="relative inline-block max-h-full touch-none select-none"
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- blob preview of the photo being cropped */}
            <img src={previewUrl} alt="撮ったレシート" className="block max-h-[calc(100dvh-220px)] w-auto max-w-full" draggable={false} />
            {/* 枠の外を暗くする（見た目だけ。写真の外にはみ出さないよう切り取る） */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              <div
                className="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
                style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }}
              />
            </div>
            <div
              className="absolute cursor-move border-2 border-white"
              style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }}
              onPointerDown={(event) => startDrag("move", event)}
            >
              {handles.map((handle) => (
                <span
                  key={handle.mode}
                  role="presentation"
                  className={`absolute h-8 w-8 rounded-full border-4 border-white bg-leaf ${handle.className}`}
                  onPointerDown={(event) => startDrag(handle.mode, event)}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm font-bold text-white/80">写真を準備中...</p>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <button type="button" className="min-h-12 rounded-2xl bg-white/15 px-3 text-sm font-black text-white transition active:scale-[0.98]" onClick={onCancel}>
          撮り直す
        </button>
        <button
          type="button"
          className="min-h-12 rounded-2xl bg-white/15 px-3 text-sm font-black text-white transition active:scale-[0.98] disabled:opacity-50"
          disabled={isLoading || Boolean(error)}
          onClick={() => {
            setRect((current) => rotateRect(current));
            setRotation((current) => (((current + 90) % 360) as Rotation));
          }}
        >
          回す
        </button>
        <button
          type="button"
          className="min-h-12 rounded-2xl bg-leaf px-3 text-sm font-black text-white transition active:scale-[0.98] disabled:opacity-50"
          disabled={isLoading || Boolean(error) || !previewUrl}
          onClick={() => onConfirm({ rect, rotation })}
        >
          この範囲で読み取る
        </button>
      </div>
    </div>
  );
}
