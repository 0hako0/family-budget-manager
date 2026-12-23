"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type ReceiptViewerPhoto = { url: string; label: string };

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_DISTANCE = 60;

type Point = { x: number; y: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * レシート写真を全画面で見る。
 * アプリは画面の拡大を止めている（viewport の maximumScale: 1）ので、写真だけ自前で拡大する。
 * 2本指で拡大・縮小、拡大中は1本指で動かす、ダブルタップで拡大/元に戻す。
 * 写真が2枚以上なら、拡大していないときの左右スワイプか左右のボタンで切り替える。
 */
export function ReceiptPhotoViewer({ photos, startIndex, onClose }: { photos: ReceiptViewerPhoto[]; startIndex: number; onClose: () => void }) {
  const [index, setIndex] = useState(() => clamp(startIndex, 0, Math.max(0, photos.length - 1)));
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [mounted, setMounted] = useState(false);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    startScale: number;
    startOffset: Point;
    startDistance: number;
    startMiddle: Point;
    startPoint: Point;
    moved: boolean;
  } | null>(null);
  const lastTap = useRef(0);

  const photo = photos[index];
  const hasMany = photos.length > 1;

  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const go = (next: number) => {
    if (!hasMany) return;
    setIndex((next + photos.length) % photos.length);
    reset();
  };

  useEffect(() => {
    setMounted(true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") go(index + 1);
      if (event.key === "ArrowLeft") go(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- go と onClose は表示中の index だけ見ればよい
  }, [index]);

  const startGesture = () => {
    const points = Array.from(pointers.current.values());
    gesture.current = {
      startScale: scale,
      startOffset: offset,
      startDistance: points.length >= 2 ? distance(points[0], points[1]) : 0,
      startMiddle: points.length >= 2 ? middle(points[0], points[1]) : points[0],
      startPoint: points[0],
      moved: false
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    startGesture();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || !gesture.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = Array.from(pointers.current.values());
    const g = gesture.current;
    if (points.length >= 2 && g.startDistance > 0) {
      const nextScale = clamp((g.startScale * distance(points[0], points[1])) / g.startDistance, MIN_SCALE, MAX_SCALE);
      const mid = middle(points[0], points[1]);
      setScale(nextScale);
      setOffset(nextScale === 1 ? { x: 0, y: 0 } : { x: g.startOffset.x + mid.x - g.startMiddle.x, y: g.startOffset.y + mid.y - g.startMiddle.y });
      g.moved = true;
      return;
    }
    const dx = points[0].x - g.startPoint.x;
    const dy = points[0].y - g.startPoint.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) g.moved = true;
    if (scale > 1) setOffset({ x: g.startOffset.x + dx, y: g.startOffset.y + dy });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const point = pointers.current.get(event.pointerId);
    pointers.current.delete(event.pointerId);
    if (pointers.current.size > 0) {
      startGesture();
      return;
    }
    gesture.current = null;
    if (!g || !point) return;
    const dx = point.x - g.startPoint.x;
    const dy = point.y - g.startPoint.y;
    if (scale === 1 && hasMany && Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) {
      go(dx < 0 ? index + 1 : index - 1);
      return;
    }
    if (!g.moved) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        if (scale > 1) reset();
        else setScale(DOUBLE_TAP_SCALE);
      } else {
        lastTap.current = now;
      }
    }
  };

  if (!mounted || !photo) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-black" role="dialog" aria-modal="true" aria-label="レシート写真を大きく見る">
      <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-[calc(12px+env(safe-area-inset-top))] text-white">
        <p className="min-w-0 truncate text-sm font-bold">
          {photo.label}
          {hasMany ? `（${index + 1}/${photos.length}）` : ""}
        </p>
        <button
          type="button"
          className="min-h-11 shrink-0 rounded-full bg-white/15 px-4 text-sm font-black text-white transition active:scale-[0.98]"
          onClick={onClose}
        >
          閉じる
        </button>
      </div>
      <div
        className="relative flex min-h-0 flex-1 touch-none select-none items-center justify-center overflow-hidden"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- blob preview or signed storage URL */}
        <img
          src={photo.url}
          alt={photo.label}
          draggable={false}
          className="max-h-full max-w-full object-contain"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transformOrigin: "center center" }}
        />
      </div>
      <div className="flex items-center justify-between gap-3 px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2 text-white">
        {hasMany ? (
          <button type="button" className="min-h-11 rounded-full bg-white/15 px-4 text-sm font-black transition active:scale-[0.98]" onClick={() => go(index - 1)}>
            ‹ 前の写真
          </button>
        ) : (
          <span />
        )}
        <p className="min-w-0 text-center text-[11px] font-bold text-white/60">2本指で拡大・ダブルタップで拡大/戻す</p>
        {hasMany ? (
          <button type="button" className="min-h-11 rounded-full bg-white/15 px-4 text-sm font-black transition active:scale-[0.98]" onClick={() => go(index + 1)}>
            次の写真 ›
          </button>
        ) : (
          <span />
        )}
      </div>
    </div>,
    document.body
  );
}
