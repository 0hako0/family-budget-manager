-- 新しく家計グループを作ると「保存に失敗しました」になる不具合を直す。
-- create_household_group は household_members への insert で on conflict (household_group_id, user_id) を使うが、
-- 古くからあるデータベースでは household_members にこの組み合わせの一意制約がなく、
-- 「there is no unique or exclusion constraint matching the ON CONFLICT specification」で失敗していた。
-- schema.sql の create table には unique (household_group_id, user_id) があるが、
-- create table if not exists のため、先に作られていた表には付いていなかった。
--
-- 同じ家計に同じユーザーが重複して入っている行があると制約を付けられないので、
-- その場合は何もせずに止める（重複を消すかは人が判断する）。

do $$
begin
  if exists (
    select 1
    from public.household_members
    where user_id is not null
    group by household_group_id, user_id
    having count(*) > 1
  ) then
    raise exception 'household_members に同じ家計・同じユーザーの重複行があるため、一意制約を付けられません。先に重複を確認してください。';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.household_members'::regclass
      and conname = 'household_members_group_user_unique'
  ) and not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.household_members'::regclass
      and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (household_group_id, user_id)'
  ) then
    alter table public.household_members
      add constraint household_members_group_user_unique unique (household_group_id, user_id);
  end if;
end;
$$;
