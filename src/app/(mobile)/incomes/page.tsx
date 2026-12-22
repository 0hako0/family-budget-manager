import { FixedItemsTabs } from "@/components/FixedItemsTabs";
import { getBudgetData } from "@/lib/data";

export default async function IncomesPage({ searchParams }: { searchParams?: { error?: string; new?: string } }) {
  const data = await getBudgetData();
  // 入力画面の「収入」から来たときは、登録フォームを開いた状態で表示する。
  return <FixedItemsTabs data={data} initialTab="収入" errorMessage={searchParams?.error} openIncomeForm={searchParams?.new === "1"} />;
}
