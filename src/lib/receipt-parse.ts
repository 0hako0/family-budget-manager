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
};

const MAX_AMOUNT = 10_000_000;

/** 全角英数字や記号を半角にそろえ、行ごとに分ける。 */
function normalizeLines(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 日本語の文字のあいだに入った余分な空白（OCRでよく入る）を消す。英単語どうしの空白は残す。 */
function collapseJapaneseSpaces(line: string) {
  const japanese = "\\u3000-\\u30ff\\u3400-\\u9fff\\uff66-\\uff9f";
  return line
    .replace(new RegExp(`([${japanese}])\\s+(?=[${japanese}0-9])`, "g"), "$1")
    .replace(new RegExp(`([0-9])\\s+(?=[${japanese}])`, "g"), "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function compact(line: string) {
  return line.replace(/\s+/g, "");
}

/** 行の中の金額らしい数字を、左から順に返す（3桁区切りのカンマ・ピリオドを含む）。 */
function extractNumbers(line: string) {
  const numbers: number[] = [];
  const pattern = /\d{1,3}(?:[,.]\d{3})+|\d+/g;
  // tsconfig の target が es5 なので、イテレータは Array.from で配列にしてから回す。
  for (const match of Array.from(compact(line).matchAll(pattern))) {
    const value = Number(match[0].replace(/[,.]/g, ""));
    if (Number.isFinite(value)) numbers.push(value);
  }
  return numbers;
}

const TOTAL_KEYWORDS = ["合計", "お買上", "お買い上げ", "御買上", "総額", "総計", "ご請求", "請求額", "お支払", "支払金額"];
const NOT_TOTAL_KEYWORDS = ["小計", "預", "釣", "消費税", "税額", "対象", "点数", "ポイント", "残高", "値引", "割引"];

function looksLikeTotalLine(line: string) {
  const text = compact(line);
  return TOTAL_KEYWORDS.some((keyword) => text.includes(keyword)) && !NOT_TOTAL_KEYWORDS.some((keyword) => text.includes(keyword));
}

function isPlausibleAmount(value: number) {
  return Number.isInteger(value) && value > 0 && value <= MAX_AMOUNT;
}

export function findTotalAmount(lines: string[]): number | undefined {
  for (let index = 0; index < lines.length; index += 1) {
    if (!looksLikeTotalLine(lines[index])) continue;
    const sameLine = extractNumbers(lines[index]).filter(isPlausibleAmount);
    if (sameLine.length > 0) return sameLine[sameLine.length - 1];
    // 「合計」と金額が別の行に分かれて読まれることがあるので、すぐ下の行も見る。
    const nextLine = lines[index + 1];
    if (nextLine) {
      const next = extractNumbers(nextLine).filter(isPlausibleAmount);
      if (next.length > 0) return next[next.length - 1];
    }
  }

  // 合計の行が読めなかったときは、「¥」付きの金額のうち一番大きいものを使う（預かり・お釣りの行は除く）。
  const yenAmounts = lines
    .filter((line) => !NOT_TOTAL_KEYWORDS.some((keyword) => compact(line).includes(keyword)))
    .flatMap((line) => Array.from(compact(line).matchAll(/[¥\\](\d{1,3}(?:[,.]\d{3})+|\d+)/g)).map((match) => Number(match[1].replace(/[,.]/g, ""))))
    .filter(isPlausibleAmount);
  return yenAmounts.length > 0 ? Math.max(...yenAmounts) : undefined;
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
  return undefined;
}

// 正規表現の u フラグ（\p{L}）は target es5 では使えないので、文字の範囲を直接書く。
const LETTER = "A-Za-z\\u3040-\\u30ff\\u3400-\\u9fff\\uff66-\\uff9f";
const EDGE_JUNK = new RegExp(`^[^${LETTER}0-9]+|[^${LETTER}0-9)）]+$`, "g");
const LETTER_CHAR = new RegExp(`[${LETTER}]`, "g");

const NOT_STORE_KEYWORDS = ["領収", "レシート", "明細", "TEL", "Tel", "tel", "電話", "℡", "〒", "登録番号", "ありがとう", "いらっしゃいませ", "毎度", "http", "www", "レジ", "担当", "No.", "NO."];

export function findStoreName(lines: string[]): string | undefined {
  // お店の名前はたいてい上の方にあるので、最初の数行だけを見る。
  for (const rawLine of lines.slice(0, 6)) {
    const line = collapseJapaneseSpaces(rawLine).replace(EDGE_JUNK, "");
    if (line.length < 2 || line.length > 30) continue;
    if (NOT_STORE_KEYWORDS.some((keyword) => line.includes(keyword))) continue;
    if (TOTAL_KEYWORDS.some((keyword) => compact(line).includes(keyword)) || /[¥\\]\s*\d/.test(line)) continue;
    if (/\d{2,4}[年/.\-]\d{1,2}/.test(line)) continue;
    const letters = line.match(LETTER_CHAR)?.length ?? 0;
    if (letters < 2 || letters < line.length * 0.5) continue;
    return line;
  }
  return undefined;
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
