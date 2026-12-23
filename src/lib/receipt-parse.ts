/**
 * レシートの読み取り結果（OCRの文字列）から、支出の入力欄に下書きする値を取り出す。
 * OCRは誤読が多いので、自信のない値は返さない（入力欄を空のまま残す）方針。
 * 端末内の読み取りに依存しない純粋な関数だけを置き、単体で確かめられるようにしている。
 */

export type ReceiptDraft = {
  /** 合計金額（円）。見つからなければ undefined。 */
  amount?: number;
  /** 購入日（YYYY-MM-DD）。見つからなければ undefined。 */
  date?: string;
  /** お店の名前。見つからなければ undefined。 */
  storeName?: string;
  /** 品目（Azure の読み取りのときだけ入る。端末内の読み取りでは取らない）。 */
  items?: ReceiptItem[];
};

/** レシートの1行の品目。ZaikoCanvas（在庫アプリ）との連携を見据えて expenses.receipt_items（jsonb）に保存する形。 */
export type ReceiptItem = {
  /** 品名（レシートに印字されたままの文字）。 */
  name: string;
  /** 個数。読めなければ undefined。 */
  quantity?: number;
  /** 単価（円）。読めなければ undefined。 */
  unitPrice?: number;
  /** その行の金額（円）。値引きはマイナス。読めなければ undefined。 */
  totalPrice?: number;
  /** 値引き・割引の行なら true。 */
  discount?: boolean;
  /** 値引きのとき、どの品目への値引きか（レシートで直前にあった品目の名前）。分からなければ undefined。 */
  discountFor?: string;
};

const MAX_AMOUNT = 10_000_000;

/** 全角英数字や記号を半角にそろえ、行ごとに分ける。 */
function normalizeLines(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => fixDigitLookalikes(line.trim()))
    .filter(Boolean);
}

/** 数字と読み違えやすい文字と、その数字。日本語の辞書で読むと、大きな「5」を「己」、「0」を「〇」と読むことがある。 */
const DIGIT_LOOKALIKES: Record<string, string> = { O: "0", o: "0", "〇": "0", "己": "5", I: "1", l: "1", "|": "1" };

/**
 * 数字や「¥」のすぐ後ろ（空白をはさんでもよい）にある読み違えやすい文字を、数字に直す。
 * 「O」「〇」「己」は、すぐ後ろに数字が続く場合も直す（「TELO72」→「TEL072」）。
 * 「I」「l」は英単語の中にもよくあるので、数字の後ろのときだけ直す。
 * （iPhoneの古いSafariは正規表現の後読みが使えないので、置き換えを繰り返して直す）
 */
function fixDigitLookalikes(line: string) {
  let current = line;
  for (let i = 0; i < 8; i += 1) {
    const next = current
      .replace(/([0-9¥\\])\s?([Oo〇己Il|])/g, (_, before: string, char: string) => `${before}${DIGIT_LOOKALIKES[char]}`)
      .replace(/([O〇己])(?=\s?[0-9])/g, (char: string) => DIGIT_LOOKALIKES[char]);
    if (next === current) break;
    current = next;
  }
  return current;
}

/** 日本語の文字の前後に入った余分な空白（OCRでよく入る）を消す。英単語どうしの空白は残す。 */
function collapseJapaneseSpaces(line: string) {
  const japanese = "\\u3000-\\u30ff\\u3400-\\u9fff\\uff66-\\uff9f";
  return line
    .replace(new RegExp(`([${japanese}])\\s+(?=[${japanese}A-Za-z0-9])`, "g"), "$1")
    .replace(new RegExp(`([A-Za-z0-9])\\s+(?=[${japanese}])`, "g"), "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function compact(line: string) {
  return line.replace(/\s+/g, "");
}

/** 3桁区切りの記号のゆれ（OCRは「、」「，」と読むことがある）をそろえる。 */
function normalizeSeparators(text: string) {
  // 大きな文字の金額は「¥2.,790」のように区切りが2つ続けて読まれることがあるので、1つにまとめる。
  return text.replace(/[、，]/g, ",").replace(/(\d)[,.]{2,}(?=\d)/g, "$1,");
}

/** 行の中の金額らしい数字を、左から順に返す（3桁区切りのカンマ・ピリオドを含む）。 */
function extractNumbers(line: string) {
  const numbers: number[] = [];
  const pattern = /\d{1,3}(?:[,.]\d{3})+|\d+/g;
  // tsconfig の target が es5 なので、イテレータは Array.from で配列にしてから回す。
  for (const match of Array.from(normalizeSeparators(compact(line)).matchAll(pattern))) {
    const value = Number(match[0].replace(/[,.]/g, ""));
    if (Number.isFinite(value)) numbers.push(value);
  }
  return numbers;
}

/** 「¥」（OCRでは「\」と読まれることもある）の付いた金額だけを返す。 */
function extractYenAmounts(line: string) {
  return Array.from(normalizeSeparators(compact(line)).matchAll(/[¥\\](\d{1,3}(?:[,.]\d{3})+|\d+)/g)).map((match) => Number(match[1].replace(/[,.]/g, "")));
}

const TOTAL_KEYWORDS = ["合計", "お買上", "お買い上げ", "御買上", "総額", "総計", "ご請求", "請求額", "お支払", "支払金額"];
/** 合計に見えても合計ではない行（小計、税の内訳、お預かり・お釣りなど）。 */
const NOT_TOTAL_KEYWORDS = ["小計", "預", "釣", "対象", "点数", "ポイント", "残高", "値引", "割引", "%"];
/** 支払い方法の行。合計の行が読めなかったとき、ここに書かれた金額が合計と同じことが多い。 */
const PAYMENT_KEYWORDS = ["電子マネー", "クレジット", "カード", "現金", "PayPay", "QUICPay", "iD", "交通系", "Suica", "nanaco", "WAON", "楽天", "d払い", "au PAY", "メルペイ", "QR"];

/** 税の内訳の行（「10%税合計」「内消費税等」など）。「税込合計」は合計として扱う。 */
function isTaxBreakdownLine(text: string) {
  return text.includes("税") && !text.includes("税込");
}

function isExcludedLine(line: string) {
  const text = compact(line);
  return NOT_TOTAL_KEYWORDS.some((keyword) => text.includes(keyword)) || isTaxBreakdownLine(text);
}

function isPlausibleAmount(value: number) {
  return Number.isInteger(value) && value > 0 && value <= MAX_AMOUNT;
}

/** 1行から金額を1つ選ぶ。「¥」付きの金額を優先し、なければ行の最後の数字（10円以上）を使う。
 *  「¥3.41了」のように読み崩れた一桁は合計とみなさない。 */
function pickAmount(line: string) {
  const yen = extractYenAmounts(line).filter((value) => isPlausibleAmount(value) && value >= 10);
  if (yen.length > 0) return yen[yen.length - 1];
  const numbers = extractNumbers(line).filter((value) => isPlausibleAmount(value) && value >= 10);
  return numbers.length > 0 ? numbers[numbers.length - 1] : undefined;
}

/** 合計金額と、その見つけ方（1: 合計の行、2: 支払い方法の行、3: ¥付きの一番大きい金額）。数字が小さいほど確か。 */
export function findTotalAmountDetailed(lines: string[]): { amount?: number; level?: 1 | 2 | 3 } {
  // 1. 「合計」などの行。行の先頭が合計のものを優先する（「10%税合計」のような内訳を避けるため）。
  const totalLines = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => TOTAL_KEYWORDS.some((keyword) => compact(line).includes(keyword)) && !isExcludedLine(line))
    .sort((a, b) => Number(TOTAL_KEYWORDS.some((k) => compact(b.line).startsWith(k))) - Number(TOTAL_KEYWORDS.some((k) => compact(a.line).startsWith(k))));
  for (const { line, index } of totalLines) {
    const amount = pickAmount(line);
    if (amount !== undefined) return { amount, level: 1 };
    // 「合計」と金額が別の行に分かれて読まれることがあるので、すぐ下の行も見る。
    const nextLine = lines[index + 1];
    if (nextLine && !isExcludedLine(nextLine)) {
      const next = pickAmount(nextLine);
      if (next !== undefined) return { amount: next, level: 1 };
    }
  }

  // 2. 合計の行が読めなかったとき（大きな文字の「合計」は読み違えやすい）は、支払い方法の行の金額を使う。
  for (const line of lines) {
    const text = compact(line);
    if (!PAYMENT_KEYWORDS.some((keyword) => text.includes(keyword.replace(/\s+/g, "")))) continue;
    if (isExcludedLine(line)) continue;
    const yen = extractYenAmounts(line).filter((value) => isPlausibleAmount(value) && value >= 10);
    if (yen.length > 0) return { amount: yen[yen.length - 1], level: 2 };
    // 「¥」が読めなくても、「3,417」のように3桁区切りがはっきりある金額なら使う。
    const separated = Array.from(normalizeSeparators(compact(line)).matchAll(/\d{1,3}(?:[,.]\d{3})+/g)).map((match) => Number(match[0].replace(/[,.]/g, "")));
    const plausible = separated.filter(isPlausibleAmount);
    if (plausible.length > 0) return { amount: plausible[plausible.length - 1], level: 2 };
  }

  // 3. それもなければ、「¥」付きの金額のうち一番大きいものを使う（預かり・お釣り・税の内訳の行は除く）。
  const yenAmounts = lines
    .filter((line) => !isExcludedLine(line))
    .flatMap((line) => extractYenAmounts(line))
    .filter((value) => isPlausibleAmount(value) && value >= 10);
  return yenAmounts.length > 0 ? { amount: Math.max(...yenAmounts), level: 3 } : {};
}

export function findTotalAmount(lines: string[]): number | undefined {
  return findTotalAmountDetailed(lines).amount;
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function toDateKey(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** 今日より後の日付や、2年以上前の日付は読み間違いとみなす。 */
function isWithinRange(dateKey: string, today: string) {
  if (dateKey > today) return false;
  const [year, month, day] = today.split("-").map(Number);
  const oldest = `${year - 2}-${pad2(month)}-${pad2(day)}`;
  return dateKey >= oldest;
}

export function findPurchaseDate(lines: string[], today: string): string | undefined {
  const patterns: Array<{ pattern: RegExp; toYear: (match: RegExpMatchArray) => number }> = [
    { pattern: /(20\d{2})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/, toYear: (match) => Number(match[1]) },
    { pattern: /令和\s*(\d{1,2}|元)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})/, toYear: (match) => 2018 + (match[1] === "元" ? 1 : Number(match[1])) },
    { pattern: /(?:^|\D)(\d{2})\s*[/.]\s*(\d{1,2})\s*[/.]\s*(\d{1,2})(?!\d)/, toYear: (match) => 2000 + Number(match[1]) }
  ];

  for (const { pattern, toYear } of patterns) {
    for (const line of lines) {
      // 日付と時刻がつながらないよう、空白は詰めずに照合する。
      const match = line.match(pattern);
      if (!match) continue;
      const dateKey = toDateKey(toYear(match), Number(match[2]), Number(match[3]));
      if (dateKey && isWithinRange(dateKey, today)) return dateKey;
    }
  }
  // 年が読み崩れた「□6年12月01日」は、月日だけを使い、今日より後にならない一番近い年を当てる。
  const [todayYear] = today.split("-").map(Number);
  for (const line of lines) {
    const match = line.match(/年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    if (!match) continue;
    for (const year of [todayYear, todayYear - 1]) {
      const dateKey = toDateKey(year, Number(match[1]), Number(match[2]));
      if (dateKey && isWithinRange(dateKey, today)) return dateKey;
    }
  }
  // 「年」「月」「日」が数字や記号に読み違えられた「2026410 5108(4)13:00」「20265108101」のような行。
  // 時刻（13:00 など）と同じ行で、20xx の後に「1文字・月・1文字・日」と並んでいるとみなして読む。
  for (const line of lines) {
    if (!/\d{1,2}\s*:\s*\d{2}/.test(line)) continue;
    const beforeTime = line.split(/\d{1,2}\s*:\s*\d{2}/)[0];
    const match = compact(beforeTime).match(/(20\d{2})(.+)/);
    if (!match) continue;
    const dateKey = readGarbledMonthDay(Number(match[1]), match[2], today);
    if (dateKey) return dateKey;
  }
  return undefined;
}

/** 年の後ろの「?月?日」が崩れた文字列から、1文字・月（1〜2桁）・1文字・日（1〜2桁）の順に読んで、あり得る日付を返す。 */
function readGarbledMonthDay(year: number, rest: string, today: string): string | undefined {
  const tail = rest.slice(1);
  for (const monthLength of [2, 1]) {
    const monthText = tail.slice(0, monthLength);
    if (!/^\d+$/.test(monthText)) continue;
    const afterMonth = tail.slice(monthLength + 1);
    for (const dayLength of [2, 1]) {
      const dayText = afterMonth.slice(0, dayLength);
      if (!/^\d+$/.test(dayText)) continue;
      const dateKey = toDateKey(year, Number(monthText), Number(dayText));
      if (dateKey && isWithinRange(dateKey, today)) return dateKey;
    }
  }
  return undefined;
}

// 正規表現の u フラグ（\p{L}）は target es5 では使えないので、文字の範囲を直接書く。
const LETTER = "A-Za-z\\u3040-\\u30ff\\u3400-\\u9fff\\uff66-\\uff9f";
// 行頭の記号や数字（「88 cate soto」の「88」など）と、行末の記号を取り除く。
const EDGE_JUNK = new RegExp(`^[^${LETTER}]+|[^${LETTER}0-9)）]+$`, "g");
const LETTER_CHAR = new RegExp(`[${LETTER}]`, "g");
const JAPANESE_CHAR = /[\u3040-\u30ff\u3400-\u9fff]/g;

const NOT_STORE_KEYWORDS = ["領収", "レシート", "明細", "TEL", "Tel", "tel", "電話", "℡", "〒", "登録番号", "ありがとう", "いらっしゃいませ", "毎度", "http", "www", "レジ", "担当", "No.", "NO.", "事業者"];

/** よく使われるお店（チェーン）の名前と、レシートでの書かれ方。ロゴは読めなくても、文字で店名が書かれていることが多い。 */
const KNOWN_STORES: Array<{ name: string; aliases: string[] }> = [
  { name: "キャンドゥ", aliases: ["キャンドゥ", "CanDo"] },
  { name: "ダイソー", aliases: ["ダイソー", "DAISO", "大創産業"] },
  { name: "セリア", aliases: ["セリア", "Seria"] },
  { name: "ワッツ", aliases: ["ワッツ", "Watts"] },
  { name: "セブン-イレブン", aliases: ["セブン-イレブン", "セブンイレブン", "7-ELEVEN"] },
  { name: "ローソン", aliases: ["ローソン", "LAWSON"] },
  { name: "ファミリーマート", aliases: ["ファミリーマート", "FamilyMart"] },
  { name: "ミニストップ", aliases: ["ミニストップ", "MINISTOP"] },
  { name: "デイリーヤマザキ", aliases: ["デイリーヤマザキ"] },
  { name: "イオン", aliases: ["イオンリテール", "イオン", "AEON"] },
  { name: "イトーヨーカドー", aliases: ["イトーヨーカドー", "イトーヨーカ堂"] },
  { name: "西友", aliases: ["西友", "SEIYU"] },
  { name: "ライフ", aliases: ["ライフコーポレーション"] },
  { name: "マルエツ", aliases: ["マルエツ"] },
  { name: "サミット", aliases: ["サミットストア"] },
  { name: "ヤオコー", aliases: ["ヤオコー"] },
  { name: "オーケー", aliases: ["オーケーストア", "オーケー株式会社"] },
  { name: "業務スーパー", aliases: ["業務スーパー"] },
  { name: "コープ", aliases: ["生活協同組合", "コープこうべ", "コープ"] },
  { name: "ロピア", aliases: ["ロピア"] },
  { name: "成城石井", aliases: ["成城石井"] },
  { name: "万代", aliases: ["万代"] },
  { name: "平和堂", aliases: ["平和堂"] },
  { name: "ドン・キホーテ", aliases: ["ドン・キホーテ", "ドンキホーテ", "MEGAドン"] },
  { name: "ニトリ", aliases: ["ニトリ"] },
  { name: "無印良品", aliases: ["無印良品", "良品計画", "MUJI"] },
  { name: "ユニクロ", aliases: ["ユニクロ", "UNIQLO"] },
  { name: "ツルハドラッグ", aliases: ["ツルハ"] },
  { name: "ウエルシア", aliases: ["ウエルシア"] },
  { name: "マツモトキヨシ", aliases: ["マツモトキヨシ", "マツキヨ"] },
  { name: "スギ薬局", aliases: ["スギ薬局"] },
  { name: "ココカラファイン", aliases: ["ココカラファイン"] },
  { name: "サンドラッグ", aliases: ["サンドラッグ"] },
  { name: "ドラッグストアコスモス", aliases: ["コスモス薬品", "ドラッグストアコスモス"] },
  { name: "カインズ", aliases: ["カインズ", "CAINZ"] },
  { name: "コーナン", aliases: ["コーナン"] },
  { name: "ビックカメラ", aliases: ["ビックカメラ"] },
  { name: "ヨドバシカメラ", aliases: ["ヨドバシ"] },
  { name: "スターバックス", aliases: ["スターバックス", "STARBUCKS"] },
  { name: "マクドナルド", aliases: ["マクドナルド", "McDonald"] },
  { name: "すき家", aliases: ["すき家"] },
  { name: "吉野家", aliases: ["吉野家"] },
  { name: "松屋", aliases: ["松屋フーズ"] },
  { name: "サイゼリヤ", aliases: ["サイゼリヤ"] },
  { name: "ガスト", aliases: ["ガスト", "すかいらーく"] }
];

/** 照合用に表記ゆれをそろえる（空白・長音・中黒・ハイフンを除き、小さいカナを大きくし、英字を小文字にする）。 */
function toMatchKey(text: string) {
  return text
    .normalize("NFKC")
    .replace(/[\s\-‐‑–—ー―・･]/g, "")
    .replace(/[ァィゥェォッャュョヮ]/g, (char) => "アイウエオツヤユヨワ"["ァィゥェォッャュョヮ".indexOf(char)])
    .toLowerCase();
}

function findKnownStore(lines: string[]) {
  const keys = lines.map(toMatchKey);
  for (const store of KNOWN_STORES) {
    if (store.aliases.some((alias) => keys.some((key) => key.includes(toMatchKey(alias))))) return store.name;
  }
  return undefined;
}

function cleanLine(rawLine: string) {
  return collapseJapaneseSpaces(rawLine).replace(EDGE_JUNK, "");
}

function looksLikeStoreText(line: string) {
  if (line.length < 2 || line.length > 30) return false;
  if (NOT_STORE_KEYWORDS.some((keyword) => line.includes(keyword))) return false;
  if (TOTAL_KEYWORDS.some((keyword) => compact(line).includes(keyword)) || /[¥\\]\s*\d/.test(line)) return false;
  if (/\d{2,4}[年/.\-]\d{1,2}/.test(line)) return false;
  const letters = line.match(LETTER_CHAR)?.length ?? 0;
  // 2文字だけの英字（「ER」など）はロゴの読み崩れが多いので、日本語を含まない限り3文字以上を求める。
  const hasJapanese = (line.match(JAPANESE_CHAR) ?? []).length > 0;
  return letters >= (hasJapanese ? 2 : 3) && letters >= line.length * 0.5;
}

/** 上の方にある「〇〇店」の行（支店名）を探す。 */
function findBranchLine(lines: string[], maxLines = 10) {
  for (const rawLine of lines.slice(0, maxLines)) {
    // 「高槻阪急スクエア店 2689」のように、後ろに店番号が付くことがある。
    const line = cleanLine(rawLine).replace(/(店)\s*[0-9]{1,6}$/, "$1");
    if (/店$/.test(line) && looksLikeStoreText(line) && isMostlyJapanese(line)) return line;
  }
  return undefined;
}

/** 空白を除いた文字の6割以上が日本語か（「BIRR J = ア店」のように読み崩れた支店名は使わず、チェーン名だけにするため）。 */
function isMostlyJapanese(line: string) {
  const text = compact(line);
  if (text.length === 0) return false;
  return (text.match(JAPANESE_CHAR) ?? []).length / text.length >= 0.6;
}

/**
 * レシートの文字全体から、上の方の「〇〇店」の行（支店名）を探す。見つからなければ undefined。
 * Azure はお店の欄（MerchantName）にチェーン名だけ（「Seria」）を返すことがあるので、支店名を足すのに使う。
 */
export function findBranchName(text: string, maxLines = 15): string | undefined {
  return findBranchLine(normalizeLines(text), maxLines);
}

/** チェーン名と支店名をつなげる。支店名にチェーン名が含まれていれば支店名だけにする（「イオン品川店」）。 */
export function joinStoreAndBranch(store: string | undefined, branch: string | undefined): string | undefined {
  if (!store) return branch;
  if (!branch) return store;
  if (toMatchKey(branch).includes(toMatchKey(store))) return branch;
  // 「CanDo」と「キャンドゥ ○○店」のように、書き方の違う同じチェーン名が支店名に入っていれば支店名だけにする。
  const chain = findKnownStore([store]);
  if (chain && findKnownStore([branch]) === chain) return branch;
  return `${store} ${branch}`;
}

export function findStoreName(lines: string[]): string | undefined {
  const knownStore = findKnownStore(lines);
  const branch = findBranchLine(lines);
  if (knownStore) {
    // 支店名にチェーン名が含まれていればそのまま（「イオン品川店」）、なければ「キャンドゥ ○○店」のように並べる。
    return joinStoreAndBranch(knownStore, branch);
  }
  if (branch) return branch;
  // お店の名前はたいてい上の方にあるので、最初の数行だけを見る。
  for (const rawLine of lines.slice(0, 6)) {
    const line = cleanLine(rawLine);
    if (looksLikeStoreText(line)) return line;
  }
  return undefined;
}

export type ReceiptReading = { draft: ReceiptDraft; amountLevel?: 1 | 2 | 3 };

/** ¥の付いた金額ごとに、何回出てきたかを数える（合計の行と支払いの行で、同じ金額が2回出ることが多い）。 */
function countYenAmounts(lines: string[]) {
  const counts: Record<string, number> = {};
  for (const line of lines) {
    if (isExcludedLine(line)) continue;
    for (const value of extractYenAmounts(line)) {
      if (!isPlausibleAmount(value) || value < 10) continue;
      counts[String(value)] = (counts[String(value)] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * 英語の辞書だけで読んだ文字で、金額を確かめ直す。
 * 日本語の辞書は大きな太字の数字を漢字と読み違えることがあり（「¥550」→「己己〇」など）、
 * 英語の辞書は日本語を読めない代わりに、「¥550」のような数字は読めることがある。
 * 品物の値段も同じ金額が何回も出るので、日本語の結果を置き換えるのは控えめにする。
 * 1. 日本語で「合計」の行から金額が取れていれば、そのまま使う。
 * 2. 英語で読んだ文字の¥付きの金額のうち一番大きいものが2回以上出てくれば（合計と支払いの行）、それを使う。
 * 3. 日本語で金額が取れなかったときだけ、英語で読んだ¥付きの一番大きい金額を使う。
 */
export function checkAmountWithEnglishReading(reading: ReceiptReading, englishText: string): ReceiptReading {
  if (reading.draft.amount !== undefined && reading.amountLevel === 1) return reading;
  const lines = normalizeLines(englishText);
  const counts = countYenAmounts(lines);
  const values = Object.keys(counts).map(Number);
  if (values.length === 0) return reading;
  const largest = Math.max(...values);
  if (counts[String(largest)] >= 2) return { draft: { ...reading.draft, amount: largest }, amountLevel: 2 };
  if (reading.draft.amount !== undefined) return reading;
  return { draft: { ...reading.draft, amount: largest }, amountLevel: 3 };
}

/** parseReceiptText と同じだが、合計金額をどう見つけたか（確かさ）も返す。 */
export function parseReceiptTextDetailed(text: string, today: string): ReceiptReading {
  const lines = normalizeLines(text);
  const total = findTotalAmountDetailed(lines);
  return {
    draft: { amount: total.amount, date: findPurchaseDate(lines, today), storeName: findStoreName(lines) },
    amountLevel: total.level
  };
}

/** 1回目の読み取りで、足りない項目や不確かな金額があれば、別の条件でもう一度読む価値がある。 */
export function needsAnotherReading(reading: ReceiptReading) {
  const { draft, amountLevel } = reading;
  return !draft.amount || !draft.date || !draft.storeName || (amountLevel ?? 3) > 1;
}

/** 2回の読み取り結果をまとめる。金額はより確かな見つけ方のもの、日付とお店は1回目を優先して足りなければ2回目から。 */
export function mergeReadings(first: ReceiptReading, second: ReceiptReading): ReceiptReading {
  const useSecondAmount = second.draft.amount !== undefined && (first.draft.amount === undefined || (second.amountLevel ?? 3) < (first.amountLevel ?? 3));
  const pickStore = () => {
    const a = first.draft.storeName;
    const b = second.draft.storeName;
    if (!a) return b;
    if (!b) return a;
    // 日本語の文字が多い方を使う（読み違えた支店名は、英字や記号が混じって日本語が少なくなりやすい）。
    const score = (name: string) => (name.match(JAPANESE_CHAR) ?? []).length + (name.match(/[A-Za-z]/g) ?? []).length * 0.3;
    return score(b) > score(a) ? b : a;
  };
  return {
    draft: {
      amount: useSecondAmount ? second.draft.amount : first.draft.amount,
      date: first.draft.date ?? second.draft.date,
      storeName: pickStore()
    },
    amountLevel: useSecondAmount ? second.amountLevel : first.amountLevel
  };
}

/** OCRの文字列から、合計金額・日付・お店の名前を取り出す。today は YYYY-MM-DD（日本時間）。 */
export function parseReceiptText(text: string, today: string): ReceiptDraft {
  const lines = normalizeLines(text);
  return {
    amount: findTotalAmount(lines),
    date: findPurchaseDate(lines, today),
    storeName: findStoreName(lines)
  };
}
