import type { ReceiptItem } from "@/lib/receipt-parse";

/**
 * レシートから読んだお店と品目から、支出のカテゴリを推測する。
 * 1. この家計で前に同じお店を登録したときのカテゴリ（いちばん新しいもの）
 * 2. なければ、お店の名前や品名の言葉から（家計にあるカテゴリの名前に当てる）
 * どちらでも決められなければ undefined（今の選択のまま）。
 * 画面に依存しない純粋な関数だけを置く。
 */

export type CategoryOption = { id: string; name: string };
export type PastExpense = { date: string; location?: string; categoryId: string };
export type CategoryGuess = { categoryId: string; reason: "same_store" | "keyword" };

/** 比べるための形にそろえる（全角半角・大文字小文字・空白・記号・「株式会社」などを無視）。 */
function storeKey(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/株式会社|\(株\)|有限会社/g, "")
    .replace(/[\s・･.,，、。\-‐ー_()（）「」★☆*＊]/g, "");
}

/** 同じお店か。支店名まで同じか、片方がもう片方を含めば同じとみなす（「万代」と「株式会社 万代 郡津店」）。 */
function isSameStore(a: string, b: string) {
  const x = storeKey(a);
  const y = storeKey(b);
  if (x.length < 2 || y.length < 2) return false;
  return x === y || x.includes(y) || y.includes(x);
}

/** 推測で選ぶカテゴリと、そのカテゴリとみなす家計のカテゴリ名、手がかりになる言葉。上から順に見る。 */
const KEYWORD_RULES: { names: string[]; stores: string[]; items: string[] }[] = [
  {
    names: ["日用品", "生活用品", "消耗品"],
    stores: ["seria", "セリア", "daiso", "ダイソー", "cando", "キャンドゥ", "ドラッグ", "マツモトキヨシ", "マツキヨ", "スギ薬局", "ウエルシア", "ココカラ", "サンドラッグ", "コスモス", "ツルハ", "ニトリ", "カインズ", "コーナン", "ホームセンター"],
    items: ["洗剤", "ティッシュ", "トイレット", "スポンジ", "ゴミ袋", "シャンプー", "歯ブラシ", "ラップ", "ふきん", "掃除"]
  },
  {
    names: ["コンビニ"],
    stores: ["セブンイレブン", "seveneleven", "7eleven", "ファミリーマート", "ファミマ", "familymart", "ローソン", "lawson", "ミニストップ", "デイリーヤマザキ"],
    items: []
  },
  {
    names: ["カフェ"],
    stores: ["スターバックス", "starbucks", "スタバ", "ドトール", "doutor", "タリーズ", "tullys", "コメダ", "cafe", "カフェ"],
    items: []
  },
  {
    names: ["食費", "食料品", "食品", "食料"],
    stores: ["万代", "mandai", "イオン", "aeon", "ライフ", "life", "コープ", "生協", "業務スーパー", "マルハチ", "サンディ", "イズミヤ", "阪急オアシス", "関西スーパー", "フレスコ", "スーパー", "マート", "もより市", "市場", "トライアル", "西友", "オーケー"],
    items: ["肉", "野菜", "豚", "鶏", "牛", "魚", "卵", "米", "パン", "牛乳", "豆腐", "納豆", "トマト", "キャベツ", "人参", "玉ねぎ", "りんご", "リンゴ", "みかん", "いちご", "ヨーグルト", "弁当", "惣菜"]
  }
];

function findCategoryByNames(categories: CategoryOption[], names: string[]) {
  for (const name of names) {
    const found = categories.find((category) => category.name.normalize("NFKC") === name);
    if (found) return found;
  }
  return undefined;
}

export function guessReceiptCategory(input: {
  storeName?: string;
  items?: ReceiptItem[];
  categories: CategoryOption[];
  pastExpenses: PastExpense[];
}): CategoryGuess | undefined {
  const { storeName, items = [], categories, pastExpenses } = input;
  const available = new Set(categories.map((category) => category.id));

  // 1. 前に同じお店で登録したカテゴリ（新しい順に見て、今も使えるもの）。
  if (storeName) {
    const past = pastExpenses
      .filter((expense) => expense.location && available.has(expense.categoryId) && isSameStore(expense.location, storeName))
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (past) return { categoryId: past.categoryId, reason: "same_store" };
  }

  // 2. お店の名前の言葉。
  const store = storeName ? storeKey(storeName) : "";
  if (store) {
    for (const rule of KEYWORD_RULES) {
      if (!rule.stores.some((word) => store.includes(storeKey(word)))) continue;
      // 当てはまったお店の種類のカテゴリが家計になければ、ほかの種類には当てない（「ファミリーマート」を「マート」で食費にしない）。
      const category = findCategoryByNames(categories, rule.names);
      if (category) return { categoryId: category.id, reason: "keyword" };
      break;
    }
  }

  // 3. 品名の言葉。いちばん多くの品目が当てはまったカテゴリにする（同じ数なら決めない）。
  const names = items.filter((item) => !item.discount).map((item) => item.name.normalize("NFKC"));
  if (names.length > 0) {
    const scores = KEYWORD_RULES.map((rule) => ({
      rule,
      count: names.filter((name) => rule.items.some((word) => name.includes(word))).length
    })).filter((score) => score.count > 0 && findCategoryByNames(categories, score.rule.names));
    scores.sort((a, b) => b.count - a.count);
    if (scores.length > 0 && (scores.length === 1 || scores[0].count > scores[1].count)) {
      const category = findCategoryByNames(categories, scores[0].rule.names);
      if (category) return { categoryId: category.id, reason: "keyword" };
    }
  }
  return undefined;
}
