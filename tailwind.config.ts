import type { Config } from "tailwindcss";

/*
 * 見た目: 家計簿ノート（罫線のノートに青ボールペンと赤ペンで書いた家計簿）
 * - paper: ノートの紙。罫線は globals.css で引く。
 * - cream: 紙の上の囲み（メモ欄）に使う、うすい青。名前は前の配色のまま残している。
 * - leaf: 青ボールペン。ボタン・リンクなど主な操作の色。
 * - warn: 赤ペン。支出・予算オーバー・エラー。
 * - emerald: 囲みや枠の色として使われていた所を、青系に置き換える。
 */
const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        paper: "#FAFBFD",
        rule: "#DCE6F2",
        margin: "#F2B8B8",
        pencil: "#5F6673",
        highlight: "#FFF07A",
        cream: "#EEF2F9",
        ink: "#202634",
        leaf: "#1F3A93",
        sky: "#2d7dd2",
        warn: "#C8323A",
        emerald: {
          50: "#EEF2FB",
          100: "#DDE5F6",
          900: "#1B2A55"
        }
      },
      fontFamily: {
        sans: ["var(--font-body)", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Meiryo", "sans-serif"],
        hand: ["var(--font-hand)", "var(--font-body)", "serif"]
      },
      fontWeight: {
        // 前の配色は極太（900）を多用していた。ノートの見た目では太字（700）までにする。
        black: "700"
      },
      borderRadius: {
        "2xl": "0.5rem",
        "3xl": "0.75rem"
      },
      boxShadow: {
        soft: "none",
        sm: "none"
      }
    }
  },
  plugins: []
};

export default config;
