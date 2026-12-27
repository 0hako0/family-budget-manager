import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNavigation } from "@/components/BottomNavigation";
import { LogoutButton } from "@/components/LogoutButton";
import { ManualRefreshButton } from "@/components/ManualRefreshButton";
import { PullToRefresh } from "@/components/PullToRefresh";
import { RealtimeRefresh } from "@/components/RealtimeRefresh";
import { getCurrentSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MobileLayout({ children }: { children: React.ReactNode }) {
  const { user, membership, group } = await getCurrentSession();

  if (!user) redirect("/login");
  if (!membership) redirect("/setup");

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col pl-[26px] pr-4 pb-[calc(96px+env(safe-area-inset-bottom))] pt-[calc(10px+env(safe-area-inset-top))] sm:px-6">
      <RealtimeRefresh householdGroupId={String(membership.household_group_id)} />
      <PullToRefresh />
      <header className="sticky top-0 z-40 -ml-[26px] -mr-4 bg-paper/95 py-2 pl-[26px] pr-4 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex min-h-10 items-center justify-between gap-3">
          <Link href="/" prefetch className="min-w-0 font-hand text-lg tracking-normal text-ink transition active:scale-[0.98]">
            <span className="block truncate">{group?.name ?? "KakeiCanvas"}</span>
          </Link>
          <div className="flex shrink-0 items-center gap-1.5">
            <ManualRefreshButton />
            <Link href="/expenses" prefetch className="min-h-10 rounded-md bg-leaf px-3.5 py-2 text-sm font-bold text-white transition active:scale-[0.98]">
              入力
            </Link>
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="flex-1 py-4">{children}</main>
      <BottomNavigation />
    </div>
  );
}
