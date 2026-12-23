import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const checks = [];

function check(name, condition, detail = "") {
  checks.push({ name, passed: Boolean(condition), detail });
}

function includes(file, text) {
  return read(file).includes(text);
}

function matches(file, pattern) {
  return pattern.test(read(file));
}

const actions = read("src/app/actions.ts");
const schema = read("supabase/schema.sql");
const budget = read("src/lib/budget.ts");
const expenseEntry = read("src/components/ExpenseQuickEntry.tsx");
const fixedTabs = read("src/components/FixedItemsTabs.tsx");
const exportTools = read("src/components/DataExportTools.tsx");
const setupPage = read("src/app/setup/page.tsx");
const formButton = read("src/components/FormSubmitButton.tsx");
const realtime = read("src/components/RealtimeRefresh.tsx");
const home = read("src/app/(mobile)/page.tsx");
const settings = read("src/app/(mobile)/settings/page.tsx");
const spendingPage = read("src/app/(mobile)/spending/page.tsx");
const securityHardening = read("supabase/migrations/015_security_advisor_hardening.sql");
const securityLimits = read("supabase/migrations/016_limit_internal_security_definer_rpc.sql");
const receiptImage = read("src/lib/receipt-image.ts");

[
  ["新規登録", "signUp"],
  ["家計グループ作成", "setupHousehold"],
  ["招待コード参加", "joinInvitation"],
  ["支出登録", "createExpense"],
  ["収入登録", "createIncome"],
  ["固定費登録", "createFixedCost"],
  ["ローン登録", "createLoan"],
  ["貯金目標登録", "saveSavingGoal"]
].forEach(([label, fn]) => check(`${label} action`, actions.includes(`function ${fn}`) || actions.includes(`async function ${fn}`)));

check("招待コードRPCを使用", actions.includes("join_household_by_invite_code") && schema.includes("join_household_by_invite_code"));
check("家計作成RPCを使用", actions.includes("create_household_group") && schema.includes("create_household_group"));
check("同じ家計グループのみ扱うRLS", schema.includes("is_household_member") && schema.includes("household_group_id"));
check("家計メンバー重複防止", schema.includes("unique (household_group_id, user_id)") || schema.includes("household_members_group_user_unique"));

check("共通クレカ支払いを保存", actions.includes("payment_method_type") && actions.includes("shared_credit_card"));
check("共通財布支払いを保存", actions.includes("shared_wallet") && actions.includes("paid_by_type"));
check("共通クレカ請求計算", budget.includes("getCreditCardBillingSummaries"));
check("今後の支払予定計算", budget.includes("getUpcomingPayments"));
check("サブスク候補検出", budget.includes("getSubscriptionCandidates"));

check("CSVエクスポート", exportTools.includes("downloadCsv") && exportTools.includes("text/csv"));
check("JSONバックアップ", exportTools.includes("downloadJson") && exportTools.includes("family-budget-backup"));

check("保存中表示の共通ボタン", formButton.includes("useFormStatus") && formButton.includes("aria-busy") && formButton.includes("disabled || pending"));
check("ログイン・セットアップの二重送信防止", includes("src/app/login/page.tsx", "FormSubmitButton") && setupPage.includes("FormSubmitButton"));
check("支出フォームの二重送信防止", expenseEntry.includes("FormSubmitButton") && expenseEntry.includes("pendingLabel"));
check("固定項目フォームの二重送信防止", fixedTabs.includes("FormSubmitButton") && fixedTabs.includes("pendingLabel"));

check("DBエラーを日本語化", actions.includes("toJapaneseError") && !actions.includes("encodeURIComponent(error.message)"));
check("英語Authエラーの日本語化", includes("src/lib/error-messages.ts", "Email not confirmed") || includes("src/lib/error-messages.ts", "確認待ち状態"));
check("空データの次アクション表示", fixedTabs.includes("登録フォームを開いて") && includes("src/components/CategoryBudgetList.tsx", "月予算を追加"));

check("支出カテゴリ未選択を防止", expenseEntry.includes("カテゴリを選択してください") && expenseEntry.includes("event.preventDefault()"));
check("金額入力は数字キーボード", expenseEntry.includes('inputMode="numeric"') || expenseEntry.includes("inputMode=\"numeric\""));
check("iPhone向け固定ボタン", expenseEntry.includes("safe-area-inset-bottom") || expenseEntry.includes("bottom-[calc(72px+env(safe-area-inset-bottom))]"));
check("Realtimeはhousehold単位で購読", realtime.includes("household_group_id=eq.") && realtime.includes("shared_wallet_transactions") && realtime.includes("saving_goals"));
check("Realtimeはdebounce更新", realtime.includes("setTimeout") && realtime.includes("700"));
check("手動更新ボタン", includes("src/components/ManualRefreshButton.tsx", "↻ 更新"));
check("Pull To Refresh", includes("src/components/PullToRefresh.tsx", "離して更新"));
check("最終更新時刻", home.includes("LastUpdated"));
check("支出入力の前回値記憶", expenseEntry.includes("family-budget:expense-quick-entry"));
check("レシート画像圧縮", includes("src/lib/receipt-image.ts", "image/jpeg") && includes("src/lib/receipt-image.ts", "1280"));
check(
  "長いレシートは複数枚に分けて撮影できる",
  expenseEntry.includes("receiptExtraImageUrls") &&
    expenseEntry.includes("続きの写真") &&
    actions.includes("function parseReceiptExtraImageUrls") &&
    schema.includes("receipt_extra_image_urls")
);
check("レシート保存期間設定", settings.includes("receiptRetentionPolicy") && schema.includes("receipt_retention_policy"));
check("改善要望メモ", settings.includes("improvementNotes") && schema.includes("improvement_notes"));
check("Realtime publication SQL", includes("supabase/migrations/014_realtime_publication.sql", "supabase_realtime"));
check("共通クレカ固定選択肢を出さない", !expenseEntry.includes('<option value="shared_credit_card:">共通クレジットカード</option>'));
check("ホームから詳細画面へ導線", home.includes('href="/payments"') && home.includes('href="/goals"') && home.includes('href="/schedule"'));
check("支払い詳細画面", includes("src/app/(mobile)/payments/page.tsx", "クレカ請求管理"));
check("貯金目標詳細画面", includes("src/app/(mobile)/goals/page.tsx", "貯金目標"));
check("支払予定詳細画面", includes("src/app/(mobile)/schedule/page.tsx", "サブスク候補"));
check("共通支払者は個人IDを保存しない", actions.includes("isCommonPayer") && actions.includes('paid_by_user_id: isCommonPayer || isSharedWallet ? null'));
check("共有支出の負担割合を正規化", budget.includes("normalizeShares") && budget.includes("expense.target !== \"shared\""));
check("共通支払者表示の共通関数", budget.includes("getExpensePayerLabel") && expenseEntry.includes("getExpensePayerLabel"));
check("設定の詳細管理リンクを削除", !settings.includes("詳細管理") && !settings.includes('href="/incomes"') && !settings.includes('href="/savings"') && !settings.includes('href="/loans"'));
check("貯金目標金額欄はスマホ縦並び", settings.includes("grid gap-3 sm:grid-cols-2") && settings.includes("目標金額") && settings.includes("現在額"));
check("カテゴリ設定は家計グループ直後", settings.indexOf("家計グループ設定") < settings.indexOf("カテゴリ設定") && settings.indexOf("カテゴリ設定") < settings.indexOf("共通クレジットカード"));
check("支出入力でカテゴリ追加", expenseEntry.includes("＋ 新しいカテゴリを追加") && expenseEntry.includes("NewExpenseCategorySheet"));
check("カテゴリ追加後に自動選択", expenseEntry.includes("onCreated") && expenseEntry.includes("setCategoryId(category.id)"));
check("カテゴリ重複作成を防止", actions.includes("createExpenseCategoryFromInput") && actions.includes("同じ名前のカテゴリがすでにあります"));

check("ホームに今月の支出合計カード", home.includes("今月の支出") && home.includes("getMonthlyExpenseSummary"));
check("今月の支出合計は共通ロジックで計算", budget.includes("function getMonthlyExpenseSummary") && budget.includes("sharedCreditCardTotal") && budget.includes("previousDiffRate"));
check("今月の支出合計にローン返済を含む", budget.includes("const total = variableExpenseTotal + fixedCostTotal + loanTotal;") && home.includes("ローン {yen(monthlyExpense.loanTotal)}"));
check("ホームの支出カードにカテゴリ・店舗TOPを表示", home.includes("変動費TOP3") && home.includes("TOP店舗") && home.includes('href="/spending"'));
check("支出詳細画面", spendingPage.includes("カテゴリ別内訳") && spendingPage.includes("店舗別内訳") && spendingPage.includes("の支出一覧") && spendingPage.includes("支払い方法別"));
check("支出詳細は月を切り替えて過去の支出も編集できる", spendingPage.includes("shiftMonthKey(monthKey, -1)") && spendingPage.includes("<ExpenseList"));
check("支出詳細のカテゴリ・店舗はタップで支出一覧に絞り込む", spendingPage.includes('tab: "expenses", q: item.name') && spendingPage.includes('tab: "expenses", q: item.location'));
check("支出カレンダーから支出を編集・削除できる", read("src/components/ReportsTabs.tsx").includes("<ExpenseList data={data} expenses={selectedExpenses} />"));
check("共通財布の入金履歴を編集・削除できる", actions.includes("function updateSharedWalletTransaction") && actions.includes("function deleteSharedWalletTransaction") && read("src/app/(mobile)/payments/page.tsx").includes("<SharedWalletHistory"));
check("ホームの支払内訳・サブスク候補は支払予定ページへ", home.includes('href="/schedule" label="支払内訳を見る"') && home.includes('href="/schedule#subscription-candidates"'));
check("入力画面から収入登録へ移れる", expenseEntry.includes('href="/incomes?new=1"'));
check("ログアウトは確認してから", read("src/components/LogoutButton.tsx").includes("window.confirm"));
check("支出詳細はタブと検索で全件確認", spendingPage.includes("spending-search") && spendingPage.includes("filteredExpenses.map") && spendingPage.includes("filteredLocations.map"));
check(
  "支出の削除は家計グループIDを送り、削除件数を確認する",
  expenseEntry.includes('<input type="hidden" name="householdGroupId" value={householdGroupId ?? ""} />') &&
    !spendingPage.includes("deleteExpense") &&
    actions.includes('.delete().eq("id", id).eq("household_group_id", householdGroupId).select("id")')
);
check("ホーム・入力・支出一覧から登録済みの支出を編集・削除できる", ["export function ExpenseList", "ExpenseEditForm", "ExpenseDeleteForm"].every((text) => expenseEntry.includes(text)) && home.includes("<ExpenseList") && spendingPage.includes("<ExpenseList") && home.includes('href="/spending?basis=accrual&tab=expenses"'));
check("支出詳細は店舗と支出一覧を共通集計", budget.includes("function getMonthlySpendingInsight") && budget.includes("locationMap") && budget.includes("expenses,"));
check("月末見込みは実績を下回らない", budget.includes("Math.max(category.monthlyBudget ?? 0, categorySpending.get(category.id) ?? 0)") && budget.includes("unbudgetedSpent"));
check("月末見込みのペース計算は残り日数ベース", budget.includes("variableExpenseTotal + dailyPace * remainingDays") && budget.includes("getElapsedBudgetDays"));
check("月締めの着地は実績ベース", budget.includes("landingResult: totals.actualLanding"));
check("ホームの月末見込みは基準を表示", home.includes("forecastBasisLabel") && home.includes("今のペース") && home.includes("予算どおり"));

check("固定項目の適用期間を月ごとに判定", budget.includes("function isItemActiveInMonth") && budget.includes("getActiveFixedCosts") && budget.includes("getActiveLoans") && budget.includes("getActiveSavings"));
check("適用期間を保存・編集できる", actions.includes("function activePeriod") && fixedTabs.includes("適用開始月") && fixedTabs.includes("適用終了月"));
check("適用期間のマイグレーション", read("supabase/migrations/017_item_active_period.sql").includes("starts_on") && schema.includes("alter table public.fixed_costs add column if not exists starts_on date;"));

check("月別推移はカテゴリ別に切替できる", budget.includes("function getCategoryMonthlyTrend") && read("src/components/ReportsTabs.tsx").includes("trendModes") && read("src/components/Charts.tsx").includes("CategoryTrendChart"));
check("締め済みの月は保存済みサマリーを使う", budget.includes("function getMonthlySummary") && actions.includes("targetMonth"));
check("明細取得はページング", read("src/lib/data.ts").includes("function fetchAllRows") && read("src/lib/data.ts").includes("detailStartDate"));

check("積立に引き落とし日がある", budget.includes("dateFromMonthDay(monthKey, saving.paidOn)") && fixedTabs.includes("引き落とし日") && read("supabase/migrations/018_saving_paid_on.sql").includes("paid_on") && schema.includes("alter table public.savings add column if not exists paid_on integer not null default 1;"));

check("共通クレカ未指定分は先頭カードにだけ計上", budget.includes("card.id === primaryCardId"));
check("支払予定は翌月分も出す", budget.includes("[0, 1, 2].forEach"));
check("ホームウィジェットは6種すべて反映", ["widgets.monthEnd", "widgets.payerBreakdown", "widgets.categoryBudget", "widgets.sharedWallet", "widgets.incomeSchedule", "widgets.burdenRatio"].every((key) => home.includes(key)));
check(
  "レシート画像の保存・表示・削除が実装済み",
  settings.includes("レシート画像を保存する") &&
    receiptImage.includes("async function uploadReceiptImage") &&
    actions.includes("async function getReceiptSignedUrl") &&
    expenseEntry.includes("function ReceiptField")
);
check(
  "レシートは端末内で読み取り、入力欄に下書きする",
  includes("src/lib/receipt-ocr.ts", 'import("tesseract.js")') &&
    includes("src/lib/receipt-parse.ts", "export function parseReceiptText") &&
    expenseEntry.includes("onReceiptRead={applyReceiptDraft}")
);
check(
  "レシート写真は保存するときだけアップロードする",
  expenseEntry.includes("prepareSubmit") && !/handleFileSelected[\s\S]*?uploadReceiptImage[\s\S]*?async function readPhotos/.test(expenseEntry)
);
check(
  "レシートは枠に合わせて切り抜いてから読み取り、入力画面の金額より上に置く",
  includes("src/components/ReceiptCropSheet.tsx", "prepareReceiptCropPreview") &&
    includes("src/lib/receipt-image.ts", "export async function prepareReceiptOcrImages") &&
    expenseEntry.indexOf("onReceiptRead={applyReceiptDraft}") < expenseEntry.indexOf('aria-label="金額"')
);
check("共通財布は全期間の支出を読む", read("src/lib/data.ts").includes("oldSharedWalletExpenseRows"));
check("削除は家計グループで絞る", !/from("(expenses|incomes|savings|fixed_costs|loans)").delete().eq("id", value(formData, "id"));/.test(actions));

check("Security Advisor: no always-true policies in schema", !/using\s*\(\s*true\s*\)|with check\s*\(\s*true\s*\)/i.test(schema));
check("Security Advisor: set_updated_at has fixed search_path", /create or replace function public\.set_updated_at\(\)[\s\S]*set search_path = public/i.test(schema));
check(
  "Security Advisor: security definer execute is revoked from public",
  securityHardening.includes("revoke execute on function public.create_household_group(text, text, text, numeric) from public, anon") &&
    securityHardening.includes("revoke execute on function public.join_household_by_invite_code(text, text, numeric) from public, anon") &&
    securityHardening.includes("revoke execute on function public.cleanup_expired_receipt_refs() from public, anon")
);
check(
  "Security Advisor: user-facing RPC execute is limited to authenticated",
  securityHardening.includes("grant execute on function public.create_household_group(text, text, text, numeric) to authenticated") &&
    securityHardening.includes("grant execute on function public.join_household_by_invite_code(text, text, numeric) to authenticated")
);
check(
  "Security Advisor: internal RPC execute is disabled for authenticated",
  schema.includes("revoke execute on function public.ensure_default_categories(uuid) from authenticated") &&
    schema.includes("revoke execute on function public.cleanup_expired_receipt_refs() from authenticated") &&
    securityLimits.includes("revoke execute on function public.ensure_default_categories(uuid) from authenticated") &&
    securityLimits.includes("revoke execute on function public.cleanup_expired_receipt_refs() from authenticated")
);

check(
  "ログインIDでもログインでき、内部用ドメインでは新規登録できない",
  actions.includes("resolveLoginIdentifier(value(formData, \"email\"))") &&
    actions.includes("isLoginIdEmail(email)") &&
    includes("src/lib/login-id.ts", "kakeicanvas.invalid") &&
    includes("src/app/login/page.tsx", "メールアドレスまたはログインID")
);

// スマホ幅（375〜390px）で横にはみ出さないかの目安チェック（コードを読むだけで、実際の表示は見ていない）
const listTsx = (dir) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTsx(rel);
    return rel.endsWith(".tsx") ? [rel] : [];
  });
const tsxFiles = listTsx("src");
const globalsCss = read("src/app/globals.css");
const findLines = (pattern, keep = () => true) =>
  tsxFiles.flatMap((file) =>
    read(file)
      .split("\n")
      .map((line, index, lines) => ({ file, line, index, lines }))
      .filter((item) => pattern.test(item.line) && keep(item))
      .map((item) => `${item.file}:${item.index + 1}`)
  );

check(
  "スマホ幅: 列を指定していない grid が中身の幅で画面より広がらない",
  /\.grid\s*\{[^}]*grid-auto-columns:\s*minmax\(0,\s*1fr\)/.test(globalsCss) && /\.mobile-input\s*\{[^}]*min-w-0/.test(globalsCss)
);

const wideFixed = findLines(/\b(?:min-)?w-\[(\d+)px\]/, ({ line }) => Number(line.match(/\b(?:min-)?w-\[(\d+)px\]/)[1]) > 340);
check("スマホ幅: 画面より広い固定幅（340pxより広い w-[...px]）を使わない", wideFixed.length === 0, wideFixed.join(", "));

const nowrap = findLines(/whitespace-nowrap/, ({ file }) => !file.endsWith("ListSection.tsx"));
check("スマホ幅: 折り返さない文字（whitespace-nowrap）を使わない（PC用の表は除く）", nowrap.length === 0, nowrap.join(", "));

const unboundedTruncate = findLines(/\btruncate\b/, ({ lines, index }) => !lines.slice(Math.max(0, index - 10), index + 1).some((text) => text.includes("min-w-0")));
check("スマホ幅: 1行で切る文字（truncate）の外側に min-w-0 がある", unboundedTruncate.length === 0, unboundedTruncate.join(", "));

const wideContent = findLines(/\bw-(?:max|screen)\b|\bmin-w-max\b/, ({ lines, index }) => !lines.slice(Math.max(0, index - 2), index).some((text) => text.includes("overflow-x-auto")));
check("スマホ幅: 中身の幅のまま広がる要素（w-max など）は横スクロールの枠の中だけ", wideContent.length === 0, wideContent.join(", "));

const receiptCleanup = read("src/app/api/cron/receipt-cleanup/route.ts");
check(
  "レシート写真の自動削除: CRON_SECRET必須・初期は数えるだけ・保存期間1年の家計で1年より前のレシートだけ・写真以外は消さない",
  receiptCleanup.includes("`Bearer ${cronSecret}`") &&
    receiptCleanup.includes('process.env.RECEIPT_CLEANUP_MODE === "delete" ? "delete" : "dry-run"') &&
    receiptCleanup.includes('.eq("receipt_retention_policy", "1_year")') &&
    receiptCleanup.includes('.lt("spent_on", cutoffDate)') &&
    !/receipt_items|receipt_ocr_text|\.delete\(\)/.test(receiptCleanup) &&
    includes("vercel.json", "/api/cron/receipt-cleanup")
);

check(
  "支出の編集で、読み取った文字・品目を送られてこないときは消さない",
  actions.includes('...(formData.has("receiptOcrText") ? { receipt_ocr_text:') &&
    actions.includes('...(formData.has("receiptItems") ? { receipt_items:') &&
    !actions.includes('receipt_ocr_text: value(formData, "receiptOcrText") || null,\n')
);

const failed = checks.filter((item) => !item.passed);

for (const item of checks) {
  console.log(`${item.passed ? "✓" : "✗"} ${item.name}${item.detail ? `: ${item.detail}` : ""}`);
}

if (failed.length > 0) {
  console.error(`\n${failed.length} quality checks failed.`);
  process.exit(1);
}

console.log(`\n${checks.length} quality checks passed.`);
