/**
 * ログインID（メールアドレスを持たないテスト用ユーザーなど）でログインするための変換。
 * Supabase のパスワード認証はメールアドレスか電話番号でしか使えないため、
 * 「test1」のようなIDを、実際には届かない内部用ドメインのメールアドレス（test1@kakeicanvas.invalid）に変えて使う。
 * 内部用ドメインのユーザーは Supabase の管理画面でだけ作り、アプリの新規登録からは作らせない。
 */

/** 内部用ドメイン。.invalid は実在しないことが決まっているドメインなので、メールがどこにも届かない。
 *  Supabase がこのドメインを受け付けない場合は、環境変数 LOGIN_ID_EMAIL_DOMAIN で別のドメインに変えられる。 */
export const LOGIN_ID_EMAIL_DOMAIN = (process.env.LOGIN_ID_EMAIL_DOMAIN || "kakeicanvas.invalid").trim().toLowerCase();

/** ログインIDに使える文字: 英小文字・数字・「.」「_」「-」、3〜32文字、先頭は英数字。 */
const LOGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export type LoginIdentifier = { email: string } | { error: string };

/** ログイン画面の入力（メールアドレスまたはログインID）を、Supabase に渡すメールアドレスに変える。 */
export function resolveLoginIdentifier(input: string, domain = LOGIN_ID_EMAIL_DOMAIN): LoginIdentifier {
  const value = input.trim();
  if (!value) return { error: "メールアドレスまたはログインIDを入力してください。" };
  if (value.includes("@")) return { email: value };
  const loginId = value.toLowerCase();
  if (!LOGIN_ID_PATTERN.test(loginId)) {
    return { error: "ログインIDは英数字と「.」「_」「-」の3〜32文字で入力してください。" };
  }
  return { email: `${loginId}@${domain}` };
}

/** 内部用ドメインのメールアドレスか（新規登録では使わせない）。 */
export function isLoginIdEmail(email: string, domain = LOGIN_ID_EMAIL_DOMAIN) {
  return email.trim().toLowerCase().endsWith(`@${domain}`);
}
