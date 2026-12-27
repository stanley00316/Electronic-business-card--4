-- 只供本機拋棄式測試資料庫使用：所有編號與資料都是假的，交易結束會全部回復。
-- 模擬 Supabase 的最小環境：auth.users、auth.uid()、anon／authenticated 角色與 public.cards。
create schema if not exists auth;
create table auth.users (id uuid primary key);

-- 與 Supabase 相同：從本次請求的 JWT 內容取出 sub 當作登入者編號；沒有登入時回傳 null。
create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::json->>'sub', '')::uuid
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
grant usage on schema public, auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  name text,
  phone text,
  is_visible boolean default true,
  admin_disabled boolean default false,
  directory_visible boolean not null default true,
  profile_json jsonb not null default '{}'::jsonb
);

-- 01＝A 公開、02＝B 公開、03＝C 隱藏、04＝D 已停用、05＝E 沒有名片、06＝F 公開（限頻用）、
-- 07＝G 公開但不在通訊錄（directory_visible=false），10～40＝限頻用的其他公開名片。
insert into auth.users(id)
select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
from generate_series(1, 40) n;

insert into public.cards(user_id, name, phone, is_visible, admin_disabled, directory_visible, profile_json)
values
  ('00000000-0000-4000-8000-000000000001', '測試甲', '0900000001', true, false, true, '{"nameZh":"測試甲","nameEn":"Tester A"}'),
  ('00000000-0000-4000-8000-000000000002', '測試乙', '0900000002', true, false, true, '{"nameZh":"測試乙"}'),
  ('00000000-0000-4000-8000-000000000003', '測試丙', '0900000003', false, false, true, '{}'),
  ('00000000-0000-4000-8000-000000000004', '測試丁', '0900000004', true, true, true, '{}'),
  ('00000000-0000-4000-8000-000000000006', '測試己', '0900000006', true, false, true, '{}'),
  ('00000000-0000-4000-8000-000000000007', '測試庚', '0900000007', true, false, false, '{}');

insert into public.cards(user_id, name, is_visible)
select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '測試' || n, true
from generate_series(10, 40) n;
