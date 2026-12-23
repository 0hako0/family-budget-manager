import { findBranchName, joinStoreAndBranch, type ReceiptItem } from "@/lib/receipt-parse";

/**
 * Azure Document Intelligence（prebuilt-receipt, API 2024-11-30）の結果から、必要なところだけを取り出す。
 * サーバー（api/receipt/analyze）で使う純粋な関数。ブラウザへは、ここで作った小さな形だけを返す。
 *
 * 公式資料では金額欄は「Number (USD)・小数2桁」と書かれているが、日本円のレシートでどう返るかは確かめられていない。
 * そこで valueCurrency.amount と valueNumber のどちらでも受け取り、円として整数に丸める。
 */

type AzureField = {
  type?: string;
  content?: string;
  confidence?: number;
  valueString?: string;
  valueDate?: string;
  valueNumber?: number;
  valueCurrency?: { amount?: number; currencyCode?: string; currencySymbol?: string };
  valueArray?: AzureField[];
  valueObject?: Record<string, AzureField | undefined>;
};

export type AzureAnalyzeResult = {
  content?: string;
  documents?: { docType?: string; confidence?: number; fields?: Record<string, AzureField | undefined> }[];
};

export type AzureReceiptResponse = {
  amount?: number;
  date?: string;
  storeName?: string;
  items: ReceiptItem[];
  /** 読み取った全文（保存用、最大5000文字）。 */
  text: string;
  /** 0〜100。合計金額の確からしさ（なければ文書全体の確からしさ）。 */
  confidence: number;
  /** 合計金額の通貨（返ってきた場合のみ）。日本のレシートで JPY が返るかは未確認なので、表示して確かめられるようにする。 */
  currencyCode?: string;
};

const MAX_AMOUNT = 10_000_000;

function toYen(field: AzureField | undefined): number | undefined {
  if (!field) return undefined;
  const raw = field.valueCurrency?.amount ?? field.valueNumber;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const yen = Math.round(raw);
    return yen > 0 && yen < MAX_AMOUNT ? yen : undefined;
  }
  // 数値として返ってこなかったときは、印字された文字（¥1,650 など）から数字だけ拾う。
  const digits = field.content?.normalize("NFKC").replace(/[^\d.]/g, "");
  if (!digits) return undefined;
  const parsed = Math.round(Number(digits));
  return Number.isFinite(parsed) && parsed > 0 && parsed < MAX_AMOUNT ? parsed : undefined;
}

function toQuantity(field: AzureField | undefined): number | undefined {
  const raw = field?.valueNumber;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0 || raw > 9999) return undefined;
  return Math.round(raw * 100) / 100;
}

function toText(field: AzureField | undefined): string | undefined {
  const text = (field?.valueString ?? field?.content ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 120) : undefined;
}

function toDate(field: AzureField | undefined): string | undefined {
  const value = field?.valueDate;
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

function toItems(field: AzureField | undefined): ReceiptItem[] {
  const items: ReceiptItem[] = [];
  for (const entry of field?.valueArray ?? []) {
    const object = entry.valueObject ?? {};
    // 2022-06-30 以降は Description。古い名前（Name）も念のため見る。
    const name = toText(object.Description ?? object.Name);
    if (!name) continue;
    items.push({
      name,
      quantity: toQuantity(object.Quantity),
      unitPrice: toYen(object.Price),
      totalPrice: toYen(object.TotalPrice)
    });
  }
  return items.slice(0, 200);
}

/**
 * 1枚または複数枚（長いレシートの続き）の結果をまとめる。
 * お店と日付は最初に見つかったもの、合計は最後に見つかったもの（続きの写真の下の方にあるため）、品目はつなげる。
 */
export function mapAzureReceipts(results: AzureAnalyzeResult[]): AzureReceiptResponse {
  const response: AzureReceiptResponse = { items: [], text: "", confidence: 0 };
  const texts: string[] = [];
  for (const result of results) {
    if (result.content) texts.push(result.content);
    const document = result.documents?.[0];
    const fields = document?.fields ?? {};
    // お店の欄にはチェーン名だけ（「Seria」）が入ることがあるので、読み取った文字の上の方にある「〇〇店」の行を足す。
    response.storeName ??= joinStoreAndBranch(toText(fields.MerchantName), result.content ? findBranchName(result.content) : undefined);
    response.date ??= toDate(fields.TransactionDate);
    const total = toYen(fields.Total);
    if (total !== undefined) {
      response.amount = total;
      response.currencyCode = fields.Total?.valueCurrency?.currencyCode ?? response.currencyCode;
      const confidence = fields.Total?.confidence ?? document?.confidence;
      if (confidence !== undefined) response.confidence = Math.round(confidence * 100);
    } else if (response.amount === undefined && document?.confidence !== undefined) {
      response.confidence = Math.round(document.confidence * 100);
    }
    response.items.push(...toItems(fields.Items));
  }
  response.text = texts.join("\n").slice(0, 5000);
  return response;
}
