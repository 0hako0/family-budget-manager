-- レシート写真の保存期間に「1年（レシートの日付から）」を足す。
-- 期限を過ぎた写真は、毎日1回動く /api/cron/receipt-cleanup がストレージから消し、支出の写真の参照だけを外す。
-- 支出そのもの・金額・品目（receipt_items）・読み取った文字は残す。

alter table public.household_groups drop constraint if exists household_groups_receipt_retention_policy_check;
alter table public.household_groups
  add constraint household_groups_receipt_retention_policy_check
  check (receipt_retention_policy in ('none', '30_days', '90_days', '1_year', 'forever'));
