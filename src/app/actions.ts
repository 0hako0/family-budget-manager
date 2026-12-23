"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createCurrentMonthlySummary } from "@/lib/budget";
import { getBudgetData } from "@/lib/data";
import { getCurrentMonthPeriodJST, getLastDayOfMonth, getReferenceDateFromMonthKey, getTodayJSTDateString, shiftMonthKey } from "@/lib/date";
import { toJapaneseError } from "@/lib/error-messages";
import { normalizeInviteCode } from "@/lib/invite-code";
import { isLoginIdEmail, resolveLoginIdentifier } from "@/lib/login-id";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { CategoryKind } from "@/lib/types";

function value(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function numberValue(formData: FormData, key: string, fallback = 0) {
  const parsed = Number(value(formData, key));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function checked(formData: FormData, key: string) {
  return formData.get(key) === "on";
}

/** 月入力(YYYY-MM)を適用開始日・終了日に変換する。開始は月初、終了は月末。 */
function activePeriod(formData: FormData, fallbackStartMonth = getCurrentMonthPeriodJST().monthKey) {
  const startMonth = value(formData, "startsOn").slice(0, 7) || fallbackStartMonth;
  const endMonth = value(formData, "endsOn").slice(0, 7);
  const [endYear, endMonthNumber] = endMonth.split("-").map(Number);
  return {
    starts_on: `${startMonth}-01`,
    ends_on: endMonth ? `${endMonth}-${String(getLastDayOfMonth(endYear, endMonthNumber)).padStart(2, "0")}` : null
  };
}

async function requireUser() {
  const supabase = createServerSupabaseClient();
  // getUser() はトークンをAuthサーバーで検証するため、getSession() の併用は不要。
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) redirect(`/login?error=${encodeURIComponent(toJapaneseError("not authenticated"))}`);
  return { supabase, user };
}

function revalidateCore() {
  ["/", "/expenses", "/spending", "/fixed-costs", "/incomes", "/savings", "/loans", "/reports", "/settings", "/payments", "/schedule", "/goals"].forEach((path) => revalidatePath(path));
}

export async function signIn(formData: FormData) {
  const supabase = createServerSupabaseClient();
  // メールアドレスでもログインID（テスト用ユーザーなど）でも入れる。IDは内部用ドメインのメールアドレスに変えて渡す。
  const identifier = resolveLoginIdentifier(value(formData, "email"));
  if ("error" in identifier) redirect(`/login?error=${encodeURIComponent(identifier.error)}`);
  const { error } = await supabase.auth.signInWithPassword({ email: identifier.email, password: value(formData, "password") });
  if (error) redirect(`/login?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  redirect("/");
}

export async function signUp(formData: FormData) {
  const supabase = createServerSupabaseClient();
  const email = value(formData, "email");
  const password = value(formData, "password");
  const displayName = value(formData, "displayName") || email;
  // ログインID用の内部ドメインは、Supabase の管理画面で作るテスト用ユーザーだけに使う。
  if (isLoginIdEmail(email)) redirect(`/signup?error=${encodeURIComponent("このメールアドレスでは登録できません。別のメールアドレスを使ってください。")}`);
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: displayName } } });
  if (error) redirect(`/signup?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  if (!data.session) {
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) redirect(`/signup?error=${encodeURIComponent(toJapaneseError(signInError.message))}`);
  }
  redirect("/setup");
}

export async function signOut() {
  const supabase = createServerSupabaseClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export async function setupHousehold(formData: FormData) {
  const { supabase, user } = await requireUser();
  const { error } = await supabase.rpc("create_household_group", {
    group_name: value(formData, "groupName") || "わが家の家計",
    display_name: value(formData, "displayName") || user.email || "自分",
    burden_rule_value: value(formData, "burdenRule") || "fifty_fifty",
    share_ratio_value: Math.min(1, Math.max(0, numberValue(formData, "shareRatio", 50) / 100))
  });
  if (error) redirect(`/setup?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  redirect("/");
}

export async function createInvitation(formData: FormData) {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.from("household_groups").select("invite_code").eq("id", value(formData, "householdGroupId")).maybeSingle();
  if (error) redirect(`/settings?inviteError=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidatePath("/settings");
  redirect(`/settings?invite=${encodeURIComponent(String(data?.invite_code ?? ""))}`);
}

export async function joinInvitation(formData: FormData) {
  const { supabase, user } = await requireUser();
  const { error } = await supabase.rpc("join_household_by_invite_code", {
    code: normalizeInviteCode(value(formData, "code")),
    display_name: value(formData, "displayName") || user.email || "パートナー",
    share_ratio_value: Math.min(1, Math.max(0, numberValue(formData, "shareRatio", 50) / 100))
  });
  if (error) redirect(`/setup?joinError=${encodeURIComponent(toJapaneseError(error.message))}`);
  redirect("/");
}

export async function closeCurrentMonth(formData: FormData) {
  const { supabase } = await requireUser();
  const householdGroupId = value(formData, "householdGroupId");
  const data = await getBudgetData();
  // レポートで表示中の月を締める。未指定なら今月。
  const targetMonth = /^\d{4}-\d{2}$/.test(value(formData, "targetMonth")) ? value(formData, "targetMonth") : getCurrentMonthPeriodJST().monthKey;
  const summary = createCurrentMonthlySummary(data, getReferenceDateFromMonthKey(targetMonth));
  if (!householdGroupId) redirect("/reports?error=家計グループを確認できませんでした");

  const { error } = await supabase.from("monthly_summaries").upsert(
    {
      household_group_id: householdGroupId,
      target_month: summary.month,
      income_total: Math.round(summary.incomeTotal),
      fixed_cost_total: Math.round(summary.fixedCostTotal),
      loan_total: Math.round(summary.loanTotal),
      variable_expense_total: Math.round(summary.variableExpenseTotal),
      saving_total: Math.round(summary.savingTotal),
      remaining_budget: Math.round(summary.remainingBudget),
      landing_result: Math.round(summary.landingResult),
      category_expenses: summary.categoryExpenses,
      memo: value(formData, "memo"),
      closed_at: new Date().toISOString()
    },
    { onConflict: "household_group_id,target_month" }
  );
  if (error) redirect(`/reports?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function ensurePreviousMonthSnapshot() {
  const { supabase } = await requireUser();
  const data = await getBudgetData();
  if (!data.householdGroupId) return;
  const previousMonthKey = shiftMonthKey(getCurrentMonthPeriodJST().monthKey, -1);
  if (data.monthlySummaries.some((summary) => summary.month === previousMonthKey)) return;
  const summary = createCurrentMonthlySummary(data, getReferenceDateFromMonthKey(previousMonthKey));
  const { error } = await supabase.from("monthly_summaries").upsert(
    {
      household_group_id: data.householdGroupId,
      target_month: summary.month,
      income_total: Math.round(summary.incomeTotal),
      fixed_cost_total: Math.round(summary.fixedCostTotal),
      loan_total: Math.round(summary.loanTotal),
      variable_expense_total: Math.round(summary.variableExpenseTotal),
      saving_total: Math.round(summary.savingTotal),
      remaining_budget: Math.round(summary.remainingBudget),
      landing_result: Math.round(summary.landingResult),
      category_expenses: summary.categoryExpenses,
      memo: "月初に自動保存",
      closed_at: new Date().toISOString()
    },
    { onConflict: "household_group_id,target_month" }
  );
  if (!error) revalidateCore();
}

export async function updateHouseholdSettings(formData: FormData) {
  const { supabase } = await requireUser();
  const householdGroupId = value(formData, "householdGroupId");
  const groupName = value(formData, "groupName");
  const burdenRule = value(formData, "burdenRule") || "fifty_fifty";
  if (!householdGroupId || !groupName) redirect("/settings?settingsError=家計グループ名を入力してください");
  const retentionPolicy = RECEIPT_RETENTION_POLICIES.includes(value(formData, "receiptRetentionPolicy"))
    ? value(formData, "receiptRetentionPolicy")
    : "none";

  const { error } = await supabase
    .from("household_groups")
    .update({
      name: groupName,
      icon_url: value(formData, "iconUrl") || null,
      burden_rule: ["fifty_fifty", "custom", "income_ratio"].includes(burdenRule) ? burdenRule : "fifty_fifty",
      save_receipt_images: checked(formData, "saveReceiptImages"),
      receipt_retention_policy: retentionPolicy,
      improvement_notes: value(formData, "improvementNotes"),
      home_widgets: {
        monthEnd: checked(formData, "widgetMonthEnd"),
        payerBreakdown: checked(formData, "widgetPayerBreakdown"),
        categoryBudget: checked(formData, "widgetCategoryBudget"),
        sharedWallet: checked(formData, "widgetSharedWallet"),
        incomeSchedule: checked(formData, "widgetIncomeSchedule"),
        burdenRatio: checked(formData, "widgetBurdenRatio")
      }
    })
    .eq("id", householdGroupId);
  if (error) redirect(`/settings?settingsError=${encodeURIComponent(toJapaneseError(error.message))}`);
  await applyReceiptRetentionToExistingPhotos(supabase, householdGroupId, retentionPolicy);
  revalidateCore();
  redirect("/settings?saved=household");
}

export async function updateHouseholdMember(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const displayName = value(formData, "displayName");
  if (!id || !displayName) redirect("/settings?memberError=表示名を入力してください");
  const { error } = await supabase
    .from("household_members")
    .update({
      display_name: displayName,
      custom_share_ratio: Math.min(1, Math.max(0, numberValue(formData, "shareRatio", 50) / 100)),
      role: value(formData, "role") === "owner" ? "owner" : "member"
    })
    .eq("id", id);
  if (error) redirect(`/settings?memberError=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
  redirect("/settings?saved=member");
}

export async function saveCommonPaymentMethod(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name");
  if (!householdGroupId || !name) redirect("/settings?settingsError=支払い方法名を入力してください");
  const payload = {
    household_group_id: householdGroupId,
    type: value(formData, "type") || "shared_credit_card",
    name,
    closing_day: value(formData, "closingDay") ? numberValue(formData, "closingDay") : null,
    withdrawal_day: value(formData, "withdrawalDay") ? numberValue(formData, "withdrawalDay") : null,
    withdrawal_account: value(formData, "withdrawalAccount") || null,
    archived: checked(formData, "archived")
  };
  const { error } = id
    ? await supabase.from("common_payment_methods").update(payload).eq("id", id).eq("household_group_id", householdGroupId)
    : await supabase.from("common_payment_methods").insert(payload);
  if (error) redirect(`/settings?settingsError=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
  redirect("/settings?saved=household");
}

export async function saveSavingGoal(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name");
  const targetAmount = numberValue(formData, "targetAmount");
  // 貯金目標ページから現在額だけを更新したときは、設定画面ではなく目標ページに戻す。
  const fromGoalsPage = value(formData, "returnTo") === "/goals";

  if (!householdGroupId || !name || !targetAmount) {
    redirect(fromGoalsPage ? "/goals?error=貯金目標名と目標金額を確認してください" : "/settings?settingsError=貯金目標名と目標金額を入力してください&open=goals");
  }

  const payload = {
    household_group_id: householdGroupId,
    name,
    target_amount: targetAmount,
    current_amount: numberValue(formData, "currentAmount"),
    due_date: value(formData, "dueDate") || null,
    memo: value(formData, "memo"),
    archived: checked(formData, "archived")
  };

  const { error } = id
    ? await supabase.from("saving_goals").update(payload).eq("id", id).eq("household_group_id", householdGroupId)
    : await supabase.from("saving_goals").insert(payload);

  if (error) {
    const message = encodeURIComponent(toJapaneseError(error.message));
    redirect(fromGoalsPage ? `/goals?error=${message}` : `/settings?settingsError=${message}&open=goals`);
  }
  revalidateCore();
  redirect(fromGoalsPage ? "/goals?saved=1" : "/settings?saved=goal&open=goals");
}

export async function createSharedWalletTransaction(formData: FormData) {
  const { supabase } = await requireUser();
  const householdGroupId = value(formData, "householdGroupId");
  const amount = numberValue(formData, "amount");
  if (!householdGroupId || !amount) redirect("/?error=共通財布の金額を入力してください");
  const { error } = await supabase.from("shared_wallet_transactions").insert({
    household_group_id: householdGroupId,
    member_id: value(formData, "memberId") || null,
    type: value(formData, "type") || "deposit",
    amount,
    occurred_on: value(formData, "occurredOn") || getTodayJSTDateString(),
    memo: value(formData, "memo")
  });
  if (error) redirect(`/?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

/** 共通財布の入出金を更新する。入金履歴の画面でエラーを表示できるよう、失敗時は redirect せずに { error } を返す。 */
export async function updateSharedWalletTransaction(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const amount = numberValue(formData, "amount");
  if (!id || !householdGroupId) return { error: "更新する入金を確認できませんでした。画面を更新してください。" };
  if (!amount || amount <= 0) return { error: "金額を入力してください" };

  const { data: updated, error } = await supabase
    .from("shared_wallet_transactions")
    .update({
      amount,
      occurred_on: value(formData, "occurredOn") || getTodayJSTDateString(),
      memo: value(formData, "memo")
    })
    .eq("id", id)
    .eq("household_group_id", householdGroupId)
    .select("id");
  if (error) return { error: toJapaneseError(error.message) };
  if (!updated || updated.length === 0) return { error: "入金を更新できませんでした。すでに削除されているか、権限がありません。画面を更新してください。" };
  revalidateCore();
  return {};
}

/** 共通財布の入出金を削除する。RLSで0件になってもエラーにならないため、削除された行を受け取って確認する。 */
export async function deleteSharedWalletTransaction(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  if (!id || !householdGroupId) return { error: "削除する入金を確認できませんでした。画面を更新してください。" };

  const { data: deleted, error } = await supabase.from("shared_wallet_transactions").delete().eq("id", id).eq("household_group_id", householdGroupId).select("id");
  if (error) return { error: toJapaneseError(error.message) };
  if (!deleted || deleted.length === 0) return { error: "入金を削除できませんでした。すでに削除されているか、権限がありません。画面を更新してください。" };
  revalidateCore();
  return {};
}

/** レシート保存期間から失効日時を計算する。「保存しない」「期限なし」は自動失効させない。 */
const RECEIPT_RETENTION_POLICIES = ["none", "30_days", "90_days", "1_year", "forever"];

function computeReceiptExpiry(policy: string, from: Date, spentOn?: string) {
  if (policy === "30_days") return new Date(from.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  if (policy === "90_days") return new Date(from.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString();
  if (policy === "1_year" && spentOn) return oneYearAfterReceiptDate(spentOn);
  return null;
}

/** レシートの日付（YYYY-MM-DD、日本時間）のちょうど1年後の0時（日本時間）。2/29 は翌年の 3/1 にする。 */
function oneYearAfterReceiptDate(spentOn: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(spentOn);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]) + 1, Number(match[2]) - 1, Number(match[3])));
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return new Date(`${yyyy}-${mm}-${dd}T00:00:00+09:00`).toISOString();
}

/**
 * 保存期間を「1年」か「期限なし」に変えたとき、すでに保存されている写真の期限もそれに合わせる。
 * （30日・90日は今までどおり、保存したときに決めた期限のまま）
 */
async function applyReceiptRetentionToExistingPhotos(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  householdGroupId: string,
  policy: string
) {
  if (policy !== "1_year" && policy !== "forever") return;
  const { data } = await supabase
    .from("expenses")
    .select("id, spent_on")
    .eq("household_group_id", householdGroupId)
    // 続きの写真（2枚目以降）は1枚目があるときだけ保存されるので、1枚目の有無で見ればよい。
    .not("receipt_image_url", "is", null);
  for (const row of data ?? []) {
    const expiresAt = policy === "1_year" ? oneYearAfterReceiptDate(String(row.spent_on)) : null;
    await supabase.from("expenses").update({ receipt_expires_at: expiresAt }).eq("id", row.id).eq("household_group_id", householdGroupId);
  }
}

/** 長いレシートの続き写真など、レシート画像のストレージパスの配列（JSON文字列）を検証つきで解析する。 */
function parseReceiptExtraImageUrls(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((path) => String(path ?? "").trim()).filter(Boolean).slice(0, 5);
  } catch {
    return [];
  }
}

export async function createExpense(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const amount = numberValue(formData, "amount");
  const householdGroupId = value(formData, "householdGroupId");
  const categoryId = value(formData, "categoryId");
  if (!amount || !categoryId || !householdGroupId) redirect("/expenses?error=支出の金額とカテゴリを入力してください");

  const paymentMethodType = value(formData, "paymentMethodType") || value(formData, "paidByType") || "personal";
  const payerName = value(formData, "payer");
  const isCommonPayer = payerName === "共通";
  const isSharedWallet = paymentMethodType === "shared_wallet";
  const receiptImagePath = value(formData, "receiptImageUrl") || null;
  const receiptExtraImagePaths = parseReceiptExtraImageUrls(value(formData, "receiptExtraImageUrls"));

  let previousReceiptPaths: string[] = [];
  if (id) {
    const { data: existing } = await supabase
      .from("expenses")
      .select("receipt_image_url, receipt_extra_image_urls")
      .eq("id", id)
      .eq("household_group_id", householdGroupId)
      .maybeSingle();
    previousReceiptPaths = [
      ...(existing?.receipt_image_url ? [String(existing.receipt_image_url)] : []),
      ...((existing?.receipt_extra_image_urls as string[] | null) ?? []).map(String)
    ];
  }

  const payload = {
    household_group_id: householdGroupId,
    member_id: value(formData, "memberId") || null,
    amount,
    spent_on: value(formData, "date") || getTodayJSTDateString(),
    category: "other",
    category_id: categoryId,
    payer_name: payerName || (paymentMethodType === "personal" ? "" : "共通"),
    paid_by_type: isCommonPayer || isSharedWallet ? "shared_wallet" : "member",
    paid_by_user_id: isCommonPayer || isSharedWallet ? null : value(formData, "paidByUserId") || null,
    payment_method_type: paymentMethodType,
    payment_method_id: value(formData, "paymentMethodId") || null,
    target: value(formData, "target") || "shared",
    location: value(formData, "location") || null,
    memo: value(formData, "memo"),
    receipt_image_url: receiptImagePath,
    receipt_extra_image_urls: receiptExtraImagePaths,
    // 読み取った文字・読み取りの確かさは、レシートを読み取ったときだけ送られてくる。
    // 送られてこない編集（金額だけ直す、写真を外す など）では今の値を消さない（品目と同じ扱い）。
    ...(formData.has("receiptOcrText") ? { receipt_ocr_text: value(formData, "receiptOcrText") || null } : {}),
    ...(formData.has("receiptConfidence")
      ? { receipt_confidence: value(formData, "receiptConfidence") ? numberValue(formData, "receiptConfidence") : null }
      : {}),
    // 写真の大きさは、新しく写真を上げたときだけ値が来る。写真がなくなったときは消し、それ以外の編集では今の値を残す。
    ...(value(formData, "receiptCompressedSize")
      ? { receipt_compressed_size: numberValue(formData, "receiptCompressedSize") }
      : !receiptImagePath
        ? { receipt_compressed_size: null }
        : {}),
    receipt_expires_at: receiptImagePath
      ? computeReceiptExpiry(value(formData, "receiptRetentionPolicy") || "none", new Date(), value(formData, "date") || getTodayJSTDateString())
      : null,
    // 品目はレシートを読み取ったときだけ送られてくる。送られてこない編集では今の値を消さない。
    ...(formData.has("receiptItems") ? { receipt_items: parseReceiptItems(value(formData, "receiptItems")) } : {})
  };
  const { error } = id
    ? await supabase.from("expenses").update(payload).eq("id", id).eq("household_group_id", householdGroupId)
    : await supabase.from("expenses").insert(payload);
  if (error) redirect(`/expenses?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  const currentReceiptPaths = new Set([...(receiptImagePath ? [receiptImagePath] : []), ...receiptExtraImagePaths]);
  const removedReceiptPaths = previousReceiptPaths.filter((path) => !currentReceiptPaths.has(path));
  if (removedReceiptPaths.length > 0) {
    await supabase.storage.from("receipts").remove(removedReceiptPaths);
  }
  revalidateCore();
}

/** 読み取った品目（JSON）を、保存してよい形と量にそろえる。おかしな値は捨てる。 */
function parseReceiptItems(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const positive = (input: unknown, max: number) =>
      typeof input === "number" && Number.isFinite(input) && input > 0 && input < max ? input : undefined;
    return parsed
      .slice(0, 200)
      .map((entry) => {
        const item = (entry ?? {}) as Record<string, unknown>;
        const name = typeof item.name === "string" ? item.name.trim().slice(0, 120) : "";
        if (!name) return null;
        // 値引きの行は金額がマイナス。
        const isDiscount = item.discount === true;
        const totalPrice =
          isDiscount && typeof item.totalPrice === "number" && Number.isFinite(item.totalPrice) && item.totalPrice < 0 && item.totalPrice > -10_000_000
            ? item.totalPrice
            : positive(item.totalPrice, 10_000_000);
        return {
          name,
          quantity: isDiscount ? undefined : positive(item.quantity, 10_000),
          unitPrice: isDiscount ? undefined : positive(item.unitPrice, 10_000_000),
          totalPrice,
          ...(isDiscount ? { discount: true } : {}),
          ...(isDiscount && typeof item.discountFor === "string" && item.discountFor.trim() ? { discountFor: item.discountFor.trim().slice(0, 120) } : {})
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  } catch {
    return [];
  }
}

export async function getReceiptSignedUrl(path: string): Promise<{ url?: string; error?: string }> {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.storage.from("receipts").createSignedUrl(path, 60 * 10);
  if (error || !data?.signedUrl) return { error: "レシート画像を表示できませんでした。" };
  return { url: data.signedUrl };
}

export async function createIncome(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name");
  const amount = numberValue(formData, "amount");
  if (!householdGroupId || !name || !amount) redirect("/incomes?error=収入名と金額を入力してください");
  const payload = {
    household_group_id: householdGroupId,
    member_id: value(formData, "memberId") || null,
    name,
    amount,
    paid_on: value(formData, "paidOn") || getTodayJSTDateString(),
    earner_name: value(formData, "earner"),
    income_type: "other",
    category_id: value(formData, "categoryId") || null,
    recurring: value(formData, "recurring") !== "false",
    ...activePeriod(formData, (value(formData, "paidOn") || getTodayJSTDateString()).slice(0, 7))
  };
  const { error } = id ? await supabase.from("incomes").update(payload).eq("id", id).eq("household_group_id", householdGroupId) : await supabase.from("incomes").insert(payload);
  if (error) redirect(`/incomes?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function createSaving(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name");
  const amount = numberValue(formData, "amount");
  if (!householdGroupId || !name || !amount) redirect("/savings?error=名称と金額を入力してください");
  const payload = {
    household_group_id: householdGroupId,
    name,
    amount,
    paid_on: Math.min(31, Math.max(1, numberValue(formData, "paidOn", 1))),
    saving_type: "other",
    category_id: value(formData, "categoryId") || null,
    recurring: value(formData, "recurring") !== "false",
    ...activePeriod(formData)
  };
  const { error } = id ? await supabase.from("savings").update(payload).eq("id", id).eq("household_group_id", householdGroupId) : await supabase.from("savings").insert(payload);
  if (error) redirect(`/savings?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function createFixedCost(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name");
  const amount = numberValue(formData, "amount");
  if (!householdGroupId || !name || !amount) redirect("/fixed-costs?error=固定費名と金額を入力してください");
  const paymentMethodId = value(formData, "paymentMethodId");
  const payload = {
    household_group_id: householdGroupId,
    member_id: value(formData, "memberId") || null,
    name,
    amount,
    paid_on: numberValue(formData, "paidOn", 1),
    payer_name: value(formData, "payer"),
    category: "other",
    category_id: value(formData, "categoryId") || null,
    recurring: value(formData, "recurring") !== "false",
    review_target: checked(formData, "reviewTarget"),
    review_memo: value(formData, "reviewMemo"),
    payment_method_type: paymentMethodId ? "shared_credit_card" : null,
    payment_method_id: paymentMethodId || null,
    ...activePeriod(formData)
  };
  const { error } = id ? await supabase.from("fixed_costs").update(payload).eq("id", id).eq("household_group_id", householdGroupId) : await supabase.from("fixed_costs").insert(payload);
  if (error) redirect(`/fixed-costs?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function createLoan(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name");
  const monthlyPayment = numberValue(formData, "monthlyPayment");
  if (!householdGroupId || !name || !monthlyPayment) redirect("/loans?error=ローン名と毎月返済額を入力してください");
  const payload = {
    household_group_id: householdGroupId,
    name,
    monthly_payment: monthlyPayment,
    paid_on: numberValue(formData, "paidOn", 1),
    remaining_balance: numberValue(formData, "remainingBalance"),
    interest_rate: numberValue(formData, "interestRate"),
    payoff_date: value(formData, "payoffDate") || null,
    has_bonus_payment: value(formData, "hasBonusPayment") === "true",
    memo: value(formData, "memo"),
    ...activePeriod(formData)
  };
  const { error } = id ? await supabase.from("loans").update(payload).eq("id", id).eq("household_group_id", householdGroupId) : await supabase.from("loans").insert(payload);
  if (error) redirect(`/loans?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function saveCategory(formData: FormData) {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  const payload = {
    household_group_id: householdGroupId,
    kind: value(formData, "kind") as CategoryKind,
    name: value(formData, "name"),
    icon: value(formData, "icon") || "・",
    color: value(formData, "color") || "#2f8f6b",
    monthly_budget: value(formData, "monthlyBudget") ? numberValue(formData, "monthlyBudget") : null,
    hidden: checked(formData, "hidden"),
    favorite: checked(formData, "favorite"),
    sort_order: numberValue(formData, "sortOrder", 1)
  };
  if (!payload.name || !householdGroupId) redirect("/settings?categoryError=カテゴリ名を入力してください");
  const { error } = id ? await supabase.from("categories").update(payload).eq("id", id).eq("household_group_id", householdGroupId) : await supabase.from("categories").insert(payload);
  if (error) redirect(`/settings?categoryError=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function createExpenseCategoryFromInput(formData: FormData) {
  const { supabase } = await requireUser();
  const householdGroupId = value(formData, "householdGroupId");
  const name = value(formData, "name").replace(/\s+/g, " ");

  if (!householdGroupId) return { error: "家計グループを確認できませんでした。画面を更新してください。" };
  if (!name) return { error: "カテゴリ名を入力してください。" };
  if (name.length > 20) return { error: "カテゴリ名は20文字以内で入力してください。" };

  // 同名が複数あってもエラーにしないよう、単一行前提の maybeSingle() は使わない。
  const { data: existing, error: existingError } = await supabase
    .from("categories")
    .select("id")
    .eq("household_group_id", householdGroupId)
    .eq("kind", "expense")
    .eq("name", name)
    .limit(1);

  if (existingError) return { error: toJapaneseError(existingError.message) };
  if (existing && existing.length > 0) return { error: "同じ名前のカテゴリがすでにあります。" };

  const { data, error } = await supabase
    .from("categories")
    .insert({
      household_group_id: householdGroupId,
      kind: "expense",
      name,
      icon: value(formData, "icon") || "📦",
      color: value(formData, "color") || "#2f8f6b",
      monthly_budget: value(formData, "monthlyBudget") ? numberValue(formData, "monthlyBudget") : null,
      favorite: checked(formData, "favorite"),
      hidden: false,
      archived: false,
      sort_order: numberValue(formData, "sortOrder", 999)
    })
    .select("id, kind, name, color, icon, sort_order, hidden, archived, monthly_budget, favorite")
    .single();

  if (error) return { error: toJapaneseError(error.message) };
  revalidateCore();
  return {
    category: {
      id: String(data.id),
      kind: "expense" as CategoryKind,
      name: String(data.name ?? ""),
      color: String(data.color ?? "#2f8f6b"),
      icon: String(data.icon ?? "📦"),
      sortOrder: Number(data.sort_order ?? 999),
      hidden: Boolean(data.hidden),
      archived: Boolean(data.archived),
      monthlyBudget: data.monthly_budget == null ? undefined : Number(data.monthly_budget),
      favorite: Boolean(data.favorite)
    }
  };
}

export async function archiveCategory(formData: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("categories").update({ archived: true }).eq("id", value(formData, "id")).eq("household_group_id", value(formData, "householdGroupId"));
  if (error) redirect(`/settings?categoryError=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

/** 支出を削除する。呼び出し元の画面（ホーム・入力・支出一覧）でエラーを表示できるよう、
 *  失敗時は redirect せずに { error } を返す。 */
export async function deleteExpense(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const id = value(formData, "id");
  const householdGroupId = value(formData, "householdGroupId");
  if (!id || !householdGroupId) return { error: "削除する支出を確認できませんでした。画面を更新してください。" };

  const { data: existing } = await supabase.from("expenses").select("receipt_image_url, receipt_extra_image_urls").eq("id", id).eq("household_group_id", householdGroupId).maybeSingle();
  // RLSや条件の不一致で0件になってもSupabaseはエラーを返さないため、削除された行を受け取って確認する。
  const { data: deleted, error } = await supabase.from("expenses").delete().eq("id", id).eq("household_group_id", householdGroupId).select("id");
  if (error) return { error: toJapaneseError(error.message) };
  if (!deleted || deleted.length === 0) return { error: "支出を削除できませんでした。すでに削除されているか、権限がありません。画面を更新してください。" };

  const receiptPaths = [
    ...(existing?.receipt_image_url ? [String(existing.receipt_image_url)] : []),
    ...((existing?.receipt_extra_image_urls as string[] | null) ?? []).map(String)
  ];
  if (receiptPaths.length > 0) {
    await supabase.storage.from("receipts").remove(receiptPaths);
  }
  revalidateCore();
  return {};
}

export async function deleteIncome(formData: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("incomes").delete().eq("id", value(formData, "id")).eq("household_group_id", value(formData, "householdGroupId"));
  if (error) redirect(`/incomes?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function deleteSaving(formData: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("savings").delete().eq("id", value(formData, "id")).eq("household_group_id", value(formData, "householdGroupId"));
  if (error) redirect(`/savings?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function deleteFixedCost(formData: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("fixed_costs").delete().eq("id", value(formData, "id")).eq("household_group_id", value(formData, "householdGroupId"));
  if (error) redirect(`/fixed-costs?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}

export async function deleteLoan(formData: FormData) {
  const { supabase } = await requireUser();
  const { error } = await supabase.from("loans").delete().eq("id", value(formData, "id")).eq("household_group_id", value(formData, "householdGroupId"));
  if (error) redirect(`/loans?error=${encodeURIComponent(toJapaneseError(error.message))}`);
  revalidateCore();
}
