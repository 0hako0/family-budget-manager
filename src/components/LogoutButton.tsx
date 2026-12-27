"use client";

import { signOut } from "@/app/actions";

/** ヘッダーのログアウト。いつも見える場所にあるので、まちがえて押してもすぐログアウトしないよう確認を出す。 */
export function LogoutButton() {
  return (
    <form
      action={signOut}
      onSubmit={(event) => {
        if (!window.confirm("ログアウトしますか？")) event.preventDefault();
      }}
    >
      <button className="min-h-10 rounded-md border border-rule bg-white px-2.5 py-2 text-xs font-bold text-pencil transition active:scale-[0.98]" type="submit">
        ログアウト
      </button>
    </form>
  );
}
