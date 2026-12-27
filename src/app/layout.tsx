import type { Metadata, Viewport } from "next";
import { Klee_One, Zen_Kaku_Gothic_New } from "next/font/google";
import "./globals.css";

// 本文: Zen Kaku Gothic New（読みやすいゴシック）。金額と見出し: Klee One（ペンで書いたような字）。
// どちらも Google Fonts のフォントで、ビルド時に取り込んでこのサイトから配信する。
const bodyFont = Zen_Kaku_Gothic_New({ weight: ["400", "500", "700"], subsets: ["latin"], display: "swap", preload: false, variable: "--font-body" });
const handFont = Klee_One({ weight: ["600"], subsets: ["latin"], display: "swap", preload: false, variable: "--font-hand" });

export const metadata: Metadata = {
  title: "KakeiCanvas",
  description: "夫婦で共有できる家計管理アプリ",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "KakeiCanvas"
  },
  icons: {
    icon: "/icon.png",
    apple: "/apple-touch-icon.png"
  }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#FAFBFD"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja" className={`${bodyFont.variable} ${handFont.variable}`}>
      <body className="min-h-screen bg-paper font-sans font-medium antialiased">{children}</body>
    </html>
  );
}
