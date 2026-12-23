import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { mapAzureReceipts, type AzureAnalyzeResult } from "@/lib/receipt-azure";

/**
 * レシート写真を Azure Document Intelligence のレシート用モデル（prebuilt-receipt）で読み取る。
 *
 * - キーとエンドポイントはサーバーの環境変数（AZURE_DI_ENDPOINT / AZURE_DI_KEY）からだけ読み、ブラウザには出さない。
 * - ログインしている人だけが使える（キーを他人に使われて無料枠を使い切られないように）。
 * - 読み取りが終わったら Delete Analyze Result で、送った写真と結果をすぐに Azure から消す
 *   （消さなくても Azure 側で24時間後に自動で消える、と公式資料にある）。
 * - 写真はこのサーバーにも保存しない。
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const API_VERSION = "2024-11-30";
const MODEL_ID = "prebuilt-receipt";
const MAX_IMAGES = 6;
// 無料プラン（F0）は1ファイル4MBまで。
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png"]);
const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 20_000;

function getAzureConfig() {
  const endpoint = process.env.AZURE_DI_ENDPOINT?.trim().replace(/\/+$/, "");
  const key = process.env.AZURE_DI_KEY?.trim();
  if (!endpoint || !key) return null;
  if (!/^https:\/\/[^/]+$/.test(endpoint)) return null;
  return { endpoint, key };
}

async function requireLogin() {
  const supabase = createServerSupabaseClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  return user;
}

/** Azure の読み取りが使えるか（キーが設定されているか）だけを返す。キーそのものは返さない。 */
export async function GET() {
  if (!(await requireLogin())) return NextResponse.json({ available: false }, { status: 401 });
  return NextResponse.json({ available: getAzureConfig() !== null });
}

export async function POST(request: Request) {
  if (!(await requireLogin())) return NextResponse.json({ error: "ログインしてください。" }, { status: 401 });
  const config = getAzureConfig();
  if (!config) return NextResponse.json({ error: "Azureの読み取りは設定されていません。", code: "not_configured" }, { status: 503 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "写真を受け取れませんでした。" }, { status: 400 });
  }
  const files = form.getAll("image").filter((entry): entry is File => entry instanceof File);
  if (files.length === 0 || files.length > MAX_IMAGES) {
    return NextResponse.json({ error: `写真は1〜${MAX_IMAGES}枚にしてください。` }, { status: 400 });
  }
  for (const file of files) {
    if (!ALLOWED_TYPES.has(file.type)) return NextResponse.json({ error: "JPEGかPNGの写真にしてください。" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "写真が大きすぎます（1枚4MBまで）。" }, { status: 400 });
  }

  const results: AzureAnalyzeResult[] = [];
  try {
    // 無料プランは同時に送れる数が少ないので、1枚ずつ順に読む。
    for (const file of files) {
      results.push(await analyzeOne(config, file));
    }
  } catch (error) {
    const status = error instanceof AzureError ? error.status : 502;
    const message =
      status === 429
        ? "Azureの無料枠の回数制限にかかりました。少し待ってからもう一度試してください。"
        : status === 401 || status === 403
          ? "Azureのキーかエンドポイントが正しくないようです。"
          : "Azureで読み取れませんでした。";
    return NextResponse.json({ error: message, code: "azure_failed" }, { status: 502 });
  }

  return NextResponse.json(mapAzureReceipts(results));
}

class AzureError extends Error {
  constructor(public status: number) {
    super(`Azure request failed: ${status}`);
  }
}

async function analyzeOne(config: { endpoint: string; key: string }, file: File): Promise<AzureAnalyzeResult> {
  const base64Source = Buffer.from(await file.arrayBuffer()).toString("base64");
  const analyzeUrl = `${config.endpoint}/documentintelligence/documentModels/${MODEL_ID}:analyze?_overload=analyzeDocument&api-version=${API_VERSION}`;
  const start = await fetch(analyzeUrl, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": config.key, "Content-Type": "application/json" },
    body: JSON.stringify({ base64Source }),
    cache: "no-store"
  });
  if (start.status !== 202) throw new AzureError(start.status);
  const operationLocation = start.headers.get("operation-location");
  // 結果の場所は自分のエンドポイントの下にあるはず。違うところは見に行かない。
  if (!operationLocation || !operationLocation.startsWith(`${config.endpoint}/`)) throw new AzureError(502);

  try {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      const poll = await fetch(operationLocation, { headers: { "Ocp-Apim-Subscription-Key": config.key }, cache: "no-store" });
      // 無料プランは1秒に1件までなので、結果の確認が回数制限にかかったら少し待って確かめ直す。
      if (poll.status === 429) {
        const retryAfter = Number(poll.headers.get("retry-after"));
        await new Promise((resolve) => setTimeout(resolve, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 5) * 1000 : 2000));
        continue;
      }
      if (!poll.ok) throw new AzureError(poll.status);
      const body = (await poll.json()) as { status?: string; analyzeResult?: AzureAnalyzeResult };
      if (body.status === "succeeded") return body.analyzeResult ?? {};
      if (body.status === "failed" || body.status === "canceled") throw new AzureError(502);
    }
    throw new AzureError(504);
  } finally {
    await deleteResult(config, operationLocation);
  }
}

/** 送った写真と読み取り結果を Azure から消す。失敗しても読み取り結果は返す（24時間後には自動で消える）。 */
async function deleteResult(config: { endpoint: string; key: string }, operationLocation: string) {
  try {
    const url = new URL(operationLocation);
    url.searchParams.set("api-version", API_VERSION);
    await fetch(url.toString(), { method: "DELETE", headers: { "Ocp-Apim-Subscription-Key": config.key }, cache: "no-store" });
  } catch {
    // 消せなかったときも、読み取りそのものは成功として扱う。
  }
}
