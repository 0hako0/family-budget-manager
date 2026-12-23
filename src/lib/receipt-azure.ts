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
  /** 読み取った全文（content）の中での位置。 */
  spans?: { offset: number; length: number }[];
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
  /** 品目（値引きを含む）の金額の合計。金額の読めない品目が1つでもあれば undefined。 */
  itemsTotal?: number;
  /** 小計（税抜きの値段で書かれたレシートでは、品目の合計はこれと合う）。 */
  subtotal?: number;
  /**
   * 確かめ用: Azure が各品目の範囲として返した全文の位置と、その範囲の文字。
   * 値引きの行をどの品目の下に入れるかの確かめに使う。画面に出すだけで保存はしない。
   */
  itemSpans?: { name: string; start: number; end: number; text: string }[];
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

/** start: その品目が全文の中で始まる位置（値引きの行をどの品目の後ろに入れるかに使う）。 */
type PositionedItem = ReceiptItem & { start?: number };

function toItems(field: AzureField | undefined): PositionedItem[] {
  const items: PositionedItem[] = [];
  for (const entry of field?.valueArray ?? []) {
    const object = entry.valueObject ?? {};
    // 2022-06-30 以降は Description。古い名前（Name）も念のため見る。
    const name = toText(object.Description ?? object.Name);
    if (!name) continue;
    const totalPrice = toYen(object.TotalPrice);
    const start = entry.spans && entry.spans.length > 0 ? Math.min(...entry.spans.map((span) => span.offset)) : undefined;
    // Azure が値引きの行を品目として返したときは、金額をマイナスにそろえる。
    const isDiscount = DISCOUNT_WORD.test(name.normalize("NFKC"));
    items.push({
      name,
      quantity: isDiscount ? undefined : toQuantity(object.Quantity),
      unitPrice: isDiscount ? undefined : toYen(object.Price),
      totalPrice: isDiscount && totalPrice !== undefined ? -totalPrice : totalPrice,
      ...(isDiscount ? { discount: true } : {}),
      start
    });
  }
  return items.slice(0, 200);
}

const DISCOUNT_WORD = /値引|割引|値下|ネビキ|ﾈﾋﾞｷ|クーポン/;
// 「値引計」「割引合計」「割引対象」など、まとめや説明の行は1件ずつの値引きではないので拾わない。
const DISCOUNT_SUMMARY_WORD = /計|対象|率|額合|累計/;
const MINUS_AMOUNT = /(?:^|\s)[-−‐ー▲△]\s*[¥\\]?\s*([0-9][0-9,]*)\s*$|[¥\\]?\s*([0-9][0-9,]*)\s*[-−]\s*$/;

type DiscountLine = { name: string; amount: number; offset: number; grouped: boolean };

/**
 * 読み取った全文から「値引 -120」のような行を探す。金額は同じ行か、すぐ後の2行までにあるものを使う
 * （Azure の全文では、品名と金額が別の行に分かれることがあるため）。
 * 返す offset は、その行が全文のどこにあるか（すぐ上の品目につなげるのに使う）。
 */
function findDiscountLines(content: string): DiscountLine[] {
  const found: DiscountLine[] = [];
  const lines: { text: string; offset: number }[] = [];
  let offset = 0;
  for (const raw of content.split("\n")) {
    lines.push({ text: raw.normalize("NFKC").trim(), offset });
    offset += raw.length + 1;
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!DISCOUNT_WORD.test(line.text) || DISCOUNT_SUMMARY_WORD.test(line.text)) continue;
    // 「**** まとめ値引き ****」の見出しの下に「A豚2P980円 ( 2個) -16」のような行が続き、Azure の全文では
    // 細かい行に分かれることがあるので、次の値引きや小計・合計の行が出てくるまで（最大10行先まで）金額を探す。
    const details: string[] = [];
    for (let look = index; look <= Math.min(index + 10, lines.length - 1); look += 1) {
      // 次の行がまた別の値引きや小計・合計なら、そこから先の金額は使わない。
      if (look > index && (DISCOUNT_WORD.test(lines[look].text) || /小計|合計|税/.test(lines[look].text))) break;
      if (look > index) {
        const detail = lines[look].text.replace(MINUS_AMOUNT, "").replace(/[*＊◆◇=＝]+/g, " ").trim();
        if (detail) details.push(detail);
      }
      const match = lines[look].text.match(MINUS_AMOUNT);
      const digits = match?.[1] ?? match?.[2];
      if (!digits) continue;
      const amount = Number(digits.replace(/,/g, ""));
      if (Number.isFinite(amount) && amount > 0 && amount < MAX_AMOUNT) {
        const heading = line.text.replace(MINUS_AMOUNT, "").replace(/[*＊◆◇=＝]+/g, " ");
        const label = [heading, ...details].join(" ").replace(/\(\s+/g, "(").replace(/\s+/g, " ").trim();
        // 「**** まとめ値引き ****」の見出しの下の値引きは、どの商品のものか並び順だけでは決めない（商品にはつなげない）。
        const grouped = /まとめ|[*＊]{2,}/.test(line.text);
        found.push({ name: (label || "値引").slice(0, 60), amount, offset: line.offset, grouped });
      }
      break;
    }
  }
  return found.slice(0, 50);
}

/** 値引きの行を、全文の中での並び順どおりに品目の間に入れる。位置が分からなければ最後に足す。 */
function addDiscounts(items: PositionedItem[], content: string | undefined): ReceiptItem[] {
  const hasDiscountItem = items.some((item) => item.discount);
  const discounts = content && !hasDiscountItem ? findDiscountLines(content) : [];
  const result: ReceiptItem[] = [];
  const positioned = items.every((item) => item.start !== undefined);
  let next = 0;
  for (const item of items) {
    while (positioned && next < discounts.length && discounts[next].offset < (item.start as number)) {
      result.push(toDiscountItem(discounts[next], result[result.length - 1]));
      next += 1;
    }
    const { start: _start, ...rest } = item;
    result.push(rest);
  }
  for (; next < discounts.length; next += 1) result.push(toDiscountItem(discounts[next], positioned ? result[result.length - 1] : undefined));
  return result;
}

/** 値引きの品目を作る。商品のすぐ下の普通の値引きだけ、その商品の名前を discountFor に入れる。 */
function toDiscountItem(discount: DiscountLine, previous: ReceiptItem | undefined): ReceiptItem {
  return {
    name: discount.name,
    totalPrice: -discount.amount,
    discount: true,
    ...(previous && !previous.discount && !discount.grouped ? { discountFor: previous.name } : {})
  };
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
    response.subtotal = toYen(fields.Subtotal) ?? response.subtotal;
    const total = toYen(fields.Total);
    if (total !== undefined) {
      response.amount = total;
      response.currencyCode = fields.Total?.valueCurrency?.currencyCode ?? response.currencyCode;
      const confidence = fields.Total?.confidence ?? document?.confidence;
      if (confidence !== undefined) response.confidence = Math.round(confidence * 100);
    } else if (response.amount === undefined && document?.confidence !== undefined) {
      response.confidence = Math.round(document.confidence * 100);
    }
    response.items.push(...addDiscounts(toItems(fields.Items), result.content));
    if (result.content) {
      const content = result.content;
      for (const entry of fields.Items?.valueArray ?? []) {
        const spans = entry.spans ?? [];
        if (spans.length === 0) continue;
        const start = Math.min(...spans.map((span) => span.offset));
        const end = Math.max(...spans.map((span) => span.offset + span.length));
        const name = toText(entry.valueObject?.Description ?? entry.valueObject?.Name) ?? "";
        (response.itemSpans ??= []).push({ name, start, end, text: content.slice(start, end).replace(/\n/g, " / ").slice(0, 200) });
      }
    }
  }
  response.text = texts.join("\n").slice(0, 5000);
  if (response.items.length > 0 && response.items.every((item) => item.totalPrice !== undefined)) {
    response.itemsTotal = response.items.reduce((sum, item) => sum + (item.totalPrice as number), 0);
  }
  return response;
}
