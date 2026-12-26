export function yen(value: number) {
  return new Intl.NumberFormat("ja-JP", {
    style: "currency",
    currency: "JPY",
    maximumFractionDigits: 0
  }).format(Math.round(value));
}

export function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

/**
 * 狭い枠（カレンダーの1日分など）向けの短い金額表示。
 * 1万円未満は「9,268」、1万円以上は「1.1万」「12万」のように万単位にする。
 */
export function compactYen(value: number) {
  const rounded = Math.round(value);
  const abs = Math.abs(rounded);
  if (abs < 10000) return rounded.toLocaleString("ja-JP");
  const man = rounded / 10000;
  const text = abs >= 100000 ? String(Math.round(man)) : man.toFixed(1).replace(/\.0$/, "");
  return `${text}万`;
}
