import { createClient } from "@supabase/supabase-js";

/**
 * 保存期間「1年」の家計グループで、期限（レシートの日付から1年）を過ぎたレシート写真を消す。
 * Vercel の Cron Job（vercel.json）が毎日1回呼ぶ。
 *
 * - 消すのはストレージ（receipts）の写真ファイルと、支出の写真の参照だけ。支出・金額・品目・読み取った文字は残す。
 * - 対象は保存期間が「1年」の家計グループだけ（30日・90日はこの処理では消さない）。
 * - さらに、レシートの日付が今日から365日より前のものだけに絞る（期限の値が何かの理由でずれていても1年未満は消さない）。
 * - RECEIPT_CLEANUP_MODE が "delete" のときだけ本当に消す。それ以外（未設定を含む）は消す対象を数えて返すだけ。
 *
 * 必要な環境変数（サーバーだけ。NEXT_PUBLIC_ を付けない）:
 * - CRON_SECRET: Vercel が Authorization: Bearer <CRON_SECRET> を付けて呼ぶ。合わないときは 401。
 * - SUPABASE_SERVICE_ROLE_KEY: 全家計グループの写真を消すために使う。
 */
export const dynamic = "force-dynamic";

const BATCH_LIMIT = 200;

type Row = {
  id: string;
  household_group_id: string;
  spent_on: string;
  receipt_image_url: string | null;
  receipt_extra_image_urls: string[] | null;
};

function todayJst() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 今日（日本時間）から365日前の日付。これより前（未満）のレシートだけを対象にする。 */
function oneYearAgoJst() {
  const [y, m, d] = todayJst().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    return Response.json({ ok: false, error: "SUPABASE_SERVICE_ROLE_KEY が設定されていません" }, { status: 500 });
  }

  const mode = process.env.RECEIPT_CLEANUP_MODE === "delete" ? "delete" : "dry-run";
  const supabase = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: groups, error: groupError } = await supabase.from("household_groups").select("id").eq("receipt_retention_policy", "1_year");
  if (groupError) return Response.json({ ok: false, error: "家計グループを読めませんでした" }, { status: 500 });
  const groupIds = (groups ?? []).map((group) => String(group.id));
  if (groupIds.length === 0) return Response.json({ ok: true, mode, expenses: 0, files: 0 });

  const cutoffDate = oneYearAgoJst();
  const { data, error } = await supabase
    .from("expenses")
    .select("id, household_group_id, spent_on, receipt_image_url, receipt_extra_image_urls")
    .in("household_group_id", groupIds)
    .not("receipt_image_url", "is", null)
    .lt("receipt_expires_at", new Date().toISOString())
    .lt("spent_on", cutoffDate)
    .order("spent_on", { ascending: true })
    .limit(BATCH_LIMIT);
  if (error) return Response.json({ ok: false, error: "支出を読めませんでした" }, { status: 500 });

  const rows = (data ?? []) as Row[];
  const targets = rows.map((row) => ({
    id: row.id,
    householdGroupId: row.household_group_id,
    // 念のため、その家計グループのフォルダ（<家計グループID>/...）にある写真だけを消す。
    paths: [row.receipt_image_url, ...(row.receipt_extra_image_urls ?? [])]
      .filter((path): path is string => Boolean(path))
      .filter((path) => path.startsWith(`${row.household_group_id}/`))
  }));
  const fileCount = targets.reduce((sum, target) => sum + target.paths.length, 0);

  if (mode !== "delete") {
    console.log(`[receipt-cleanup] dry-run: cutoff=${cutoffDate} expenses=${targets.length} files=${fileCount}`);
    return Response.json({ ok: true, mode, cutoffDate, expenses: targets.length, files: fileCount });
  }

  let deletedExpenses = 0;
  let deletedFiles = 0;
  let failed = 0;
  for (const target of targets) {
    if (target.paths.length > 0) {
      const { error: removeError } = await supabase.storage.from("receipts").remove(target.paths);
      if (removeError) {
        failed += 1;
        continue;
      }
    }
    const { error: updateError } = await supabase
      .from("expenses")
      .update({ receipt_image_url: null, receipt_extra_image_urls: [], receipt_expires_at: null, receipt_compressed_size: null })
      .eq("id", target.id)
      .eq("household_group_id", target.householdGroupId);
    if (updateError) {
      failed += 1;
      continue;
    }
    deletedExpenses += 1;
    deletedFiles += target.paths.length;
  }

  console.log(`[receipt-cleanup] delete: cutoff=${cutoffDate} expenses=${deletedExpenses} files=${deletedFiles} failed=${failed}`);
  return Response.json({ ok: failed === 0, mode, cutoffDate, expenses: deletedExpenses, files: deletedFiles, failed });
}
