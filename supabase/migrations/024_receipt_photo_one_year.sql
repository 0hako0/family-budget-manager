-- レシート写真の保存期間に「1年（レシートの日付から）」を足す。
-- 期限を過ぎた写真は、毎日1回動く /api/cron/receipt-cleanup がストレージから消し、支出の写真の参照だけを外す。
-- 支出そのもの・金額・品目（receipt_items）・読み取った文字は残す。

alter table public.household_groups drop constraint if exists household_groups_receipt_retention_policy_check;
alter table public.household_groups
  add constraint household_groups_receipt_retention_policy_check
  check (receipt_retention_policy in ('none', '30_days', '90_days', '1_year', 'forever'));

-- 以前からある手動用の掃除関数は、写真の参照と一緒に品目や読み取った文字まで消していた。
-- 「品目と金額は残す」に合わせて、写真の参照だけを外すように直す（この関数はアプリからは呼んでいない）。
-- なお、この関数はストレージのファイルそのものは消さない（SQL では消せないため）。
create or replace function public.cleanup_expired_receipt_refs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  affected_count integer;
begin
  update public.expenses
  set
    receipt_image_url = null,
    receipt_extra_image_urls = '{}'::text[],
    receipt_expires_at = null,
    receipt_compressed_size = null
  where receipt_expires_at is not null
    and receipt_expires_at < now();

  get diagnostics affected_count = row_count;
  return affected_count;
end;
$$;

revoke execute on function public.cleanup_expired_receipt_refs() from public, anon, authenticated;
