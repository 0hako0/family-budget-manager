"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

const navItems: Array<{ href: string; label: string; matches?: string[] }> = [
  { href: "/", label: "ホーム" },
  { href: "/expenses", label: "入力" },
  { href: "/fixed-costs", label: "固定・収入", matches: ["/fixed-costs", "/incomes", "/savings", "/loans"] },
  { href: "/reports", label: "レポート" },
  { href: "/settings", label: "設定" }
];

export function BottomNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const [activeHref, setActiveHref] = useState(pathname || "/");
  const [, startTransition] = useTransition();

  useEffect(() => {
    setActiveHref(pathname || "/");
  }, [pathname]);

  useEffect(() => {
    navItems.forEach((item) => router.prefetch(item.href));
  }, [router]);

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-50 border-t-[1.5px] border-leaf bg-white px-2 pb-[calc(8px+env(safe-area-inset-bottom))]"
      aria-label="下部タブ"
    >
      <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
        {navItems.map((item) => {
          const isActive =
            activeHref === item.href || (item.href !== "/" && (item.matches ?? [item.href]).some((path) => activeHref.startsWith(path)));
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              onClick={() => {
                setActiveHref(item.href);
                startTransition(() => router.prefetch(item.href));
              }}
              className={
                isActive
                  ? "flex min-h-14 flex-col items-center justify-center rounded-b-lg bg-leaf px-0 py-1 text-[13px] max-[359px]:text-[11px] font-bold text-white transition active:scale-[0.98]"
                  : "flex min-h-14 flex-col items-center justify-center px-0 py-1 text-[13px] max-[359px]:text-[11px] font-bold text-pencil transition active:scale-[0.98] hover:text-leaf"
              }
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
