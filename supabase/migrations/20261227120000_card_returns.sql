-- 私人名片回傳與「收到的名片」收件匣（2026-12-27）
--
-- 白話說明：
--   A 在 B 的公開名片按「回傳我的名片」，資料庫只記下「誰（A）回傳給誰（B）、什麼時候、B 收存了沒」。
--   不複製 A 的姓名、電話或任何名片內容；B 打開收件匣時，才即時讀 A「目前仍公開」的名片顯示名字。
--   A 之後把名片隱藏、被停用或刪除帳號，B 的收件匣就看不到這筆（也不會留下 A 的舊資料）。
--
-- 安全設計：
--   1. 寄件人一律由資料庫的 auth.uid() 決定，客戶端無法自填或冒用別人。
--   2. 資料表開啟 RLS 並撤銷所有直接權限，只能透過下方三個函式操作；
--      函式固定 search_path = ''、所有物件寫完整 schema，禁止 PUBLIC／anon 執行，只授權 authenticated。
--   3. directory_visible（是否出現在平台通訊錄）與這裡無關，絕不拿來批次列出名片。
--   4. 不寫入 leads（留下資料）、directory_contacts（手動好友）或任何群組。
--   5. 同一對人重送會合併成一筆（不重複），並有每小時／每天的回傳上限，避免灌爆別人的收件匣。
--
-- 停用方式：撤銷 authenticated 對三個函式的執行權即可（見 README「名片交換與私人回傳」）。

create table if not exists public.card_returns (
  id uuid primary key default gen_random_uuid(),
  -- 回傳者（寄件人）：只能由 public.return_my_card() 依登入身分寫入。
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  -- 收件人：被回傳的公開名片主人。
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  -- new＝新收到、saved＝已收存、removed＝收件人已移除。
  status text not null default 'new' check (status in ('new', 'saved', 'removed')),
  created_at timestamptz not null default now(),
  -- 最近一次回傳時間（重送時更新，用於排序與限頻）。
  last_sent_at timestamptz not null default now(),
  -- 收件人最近一次改變收存狀態的時間。
  status_changed_at timestamptz not null default now(),
  constraint card_returns_not_self check (sender_user_id <> recipient_user_id),
  constraint card_returns_pair_unique unique (sender_user_id, recipient_user_id)
);

comment on table public.card_returns is
  '私人名片回傳：只存寄件人／收件人編號、時間與收存狀態，不複製任何名片內容。只能經由 return_my_card／list_my_received_cards／set_received_card_status 操作。';

create index if not exists card_returns_recipient_box_idx
  on public.card_returns (recipient_user_id, status, last_sent_at desc);
create index if not exists card_returns_sender_recent_idx
  on public.card_returns (sender_user_id, last_sent_at desc);

-- 開 RLS 且不建立任何政策：一般帳號（anon／authenticated）即使有人誤加權限也讀寫不到。
alter table public.card_returns enable row level security;
revoke all on table public.card_returns from public;
revoke all on table public.card_returns from anon;
revoke all on table public.card_returns from authenticated;

-- ─────────────────────────────────────────────
-- 1) 回傳我的名片給目前這張公開名片的主人
--    p_recipient：對方名片主人編號（來自 card.html?id=...）
--    p_expected_sender：按下確認當時畫面認定的「我」。若登入帳號中途換了，就拒絕，避免用錯帳號寄出。
--    回傳單一狀態碼（不丟例外，方便畫面顯示對應提示）：
--      sent / already_sent / not_authenticated / account_changed / no_public_card /
--      recipient_unavailable / self / rate_limited
-- ─────────────────────────────────────────────
create or replace function public.return_my_card(p_recipient uuid, p_expected_sender uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_existing public.card_returns%rowtype;
  v_has_existing boolean;
  v_hour_count integer;
  v_day_count integer;
begin
  if v_me is null then
    return 'not_authenticated';
  end if;
  if p_expected_sender is null or p_expected_sender <> v_me then
    return 'account_changed';
  end if;
  if p_recipient is null then
    return 'recipient_unavailable';
  end if;
  if p_recipient = v_me then
    return 'self';
  end if;

  -- 我自己必須有一張「仍公開且未被停用」的名片，才有東西可以回傳。
  if not exists (
    select 1 from public.cards c
    where c.user_id = v_me
      and c.is_visible is true
      and coalesce(c.admin_disabled, false) = false
      -- 名片內容明確標成草稿（status=draft 或 draft/isDraft/is_draft=true）時視同沒有公開名片。
      and not (coalesce(c.profile_json->>'status', '') = 'draft'
               or pg_catalog.lower(coalesce(c.profile_json->>'draft', '')) = 'true'
               or pg_catalog.lower(coalesce(c.profile_json->>'isDraft', '')) = 'true'
               or pg_catalog.lower(coalesce(c.profile_json->>'is_draft', '')) = 'true')
  ) then
    return 'no_public_card';
  end if;

  -- 對方名片也必須仍公開且未停用；找不到與隱藏回同一個狀態碼，不透露對方實際狀態。
  if not exists (
    select 1 from public.cards c
    where c.user_id = p_recipient
      and c.is_visible is true
      and coalesce(c.admin_disabled, false) = false
      and not (coalesce(c.profile_json->>'status', '') = 'draft'
               or pg_catalog.lower(coalesce(c.profile_json->>'draft', '')) = 'true'
               or pg_catalog.lower(coalesce(c.profile_json->>'isDraft', '')) = 'true'
               or pg_catalog.lower(coalesce(c.profile_json->>'is_draft', '')) = 'true')
  ) then
    return 'recipient_unavailable';
  end if;

  -- 同一位寄件人同時按很多次（或開多個分頁）時排隊處理，讓限頻計數與重送判斷不會互相踩到。
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('card_returns:' || v_me::text, 0));

  select * into v_existing
  from public.card_returns r
  where r.sender_user_id = v_me and r.recipient_user_id = p_recipient
  for update;
  v_has_existing := found;

  -- 一天內重送同一人：不重複通知，直接回報「已回傳過」。
  if v_has_existing and v_existing.last_sent_at > now() - interval '1 day' then
    return 'already_sent';
  end if;

  -- 限頻：每小時最多回傳給 20 位、每天最多 60 位不同的人。
  select count(*) filter (where r.last_sent_at > now() - interval '1 hour'),
         count(*)
    into v_hour_count, v_day_count
  from public.card_returns r
  where r.sender_user_id = v_me
    and r.last_sent_at > now() - interval '1 day';
  if v_hour_count >= 20 or v_day_count >= 60 then
    return 'rate_limited';
  end if;

  if v_has_existing then
    -- 超過一天再送：更新時間排到最上面。收件人已收存就維持收存；
    -- 收件人移除未滿 30 天則尊重對方意願不再出現（對寄件人仍回 sent，不透露對方是否移除）。
    update public.card_returns r
    set last_sent_at = now(),
        status = case
          when r.status = 'removed' and r.status_changed_at <= now() - interval '30 days' then 'new'
          else r.status end,
        status_changed_at = case
          when r.status = 'removed' and r.status_changed_at <= now() - interval '30 days' then now()
          else r.status_changed_at end
    where r.id = v_existing.id;
    return 'sent';
  end if;

  -- 第一次回傳。萬一極少數情況兩筆同時寫入，靠唯一鍵合併成一筆。
  insert into public.card_returns (sender_user_id, recipient_user_id)
  values (v_me, p_recipient)
  on conflict (sender_user_id, recipient_user_id) do nothing;
  if not found then
    return 'already_sent';
  end if;
  return 'sent';
end;
$$;

-- ─────────────────────────────────────────────
-- 2) 列出「我收到的名片」
--    p_box：'inbox'＝新收到、'saved'＝已收存；p_limit 最多 100 筆。
--    只回傳收件人本人的資料，且寄件人名片目前必須仍公開、未停用。
--    回傳最少欄位：回傳編號、寄件人編號（用來開公開名片）、顯示名稱、狀態、時間。
-- ─────────────────────────────────────────────
-- 舊版兩參數簽名（正式從未套用）先移除，避免新舊兩種寫法同時存在。
drop function if exists public.list_my_received_cards(text, integer);

create or replace function public.list_my_received_cards(p_box text default 'inbox', p_limit integer default 9, p_offset integer default 0)
returns table (
  return_id uuid,
  sender_user_id uuid,
  sender_name_zh text,
  sender_name_en text,
  status text,
  received_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_status text;
  v_limit integer := least(greatest(coalesce(p_limit, 9), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  v_status := case p_box when 'saved' then 'saved' when 'inbox' then 'new' else null end;
  if v_status is null then
    raise exception 'invalid_box' using errcode = '22023';
  end if;

  return query
  select r.id,
         r.sender_user_id,
         -- 名字只取公開名片上的姓名欄，最多 80 字；不帶電話、Email、公司或其他欄位。
         -- 只要 nameZh 或 nameEn 任一欄有設定（即使空白或 null），各語言只用自己那欄的文字值，
         -- 不是文字就當空白；兩欄都沒有的舊資料才用 cards.name。絕不拿另一語言或舊姓名回填。
         -- 姓名字色若被設成完全透明（看不見），兩欄都回空白，也不改用舊姓名。
         pg_catalog.left(case
           when not nv.visible then ''
           when c.profile_json ? 'nameZh' or c.profile_json ? 'nameEn' then
             case when pg_catalog.jsonb_typeof(c.profile_json->'nameZh') = 'string'
                  then pg_catalog.btrim(c.profile_json->>'nameZh') else '' end
           else coalesce(pg_catalog.btrim(c.name), '')
         end, 80),
         pg_catalog.left(case
           when not nv.visible then ''
           when c.profile_json ? 'nameZh' or c.profile_json ? 'nameEn' then
             case when pg_catalog.jsonb_typeof(c.profile_json->'nameEn') = 'string'
                  then pg_catalog.btrim(c.profile_json->>'nameEn') else '' end
           else coalesce(pg_catalog.btrim(c.name), '')
         end, 80),
         r.status,
         r.last_sent_at
  from public.card_returns r
  join public.cards c on c.user_id = r.sender_user_id
  -- 判斷姓名字色是否「確定看得見」：未設定、空白、非文字視為預設色（看得見）；
  -- #RGB／#RRGGBB（任何尾碼，含紅色 #FF0000）與一般色名可見；
  -- 帶透明度的 #RGBA／#RRGGBBAA 只有完全不透明（F／FF）才算可見；
  -- rgb()/hsl() 三個值可見，第四個透明度只有 1 或 100% 才可見；transparent 與其他寫法一律當看不見。
  cross join lateral (
    select case
      when pg_catalog.jsonb_typeof(c.profile_json->'fontStyles'->'name'->'color') is distinct from 'string' then true
      when col.v = '' then true
      when col.v ~ '^#([0-9a-f]{3}|[0-9a-f]{6})$' then true
      when col.v ~ '^#[0-9a-f]{3}f$' then true
      when col.v ~ '^#[0-9a-f]{6}ff$' then true
      when col.v ~ '^#' then false
      when col.v = 'transparent' then false
      when col.v ~ '^[a-z]+$' then true
      when col.v ~ '^(rgb|hsl)a?\(\s*[^,/()]+(,[^,/()]+){2}\)$' then true
      when col.v ~ '^(rgb|hsl)a?\(\s*[^,/()]+((,[^,/()]+){2}|(\s+[^,/()\s]+){2}\s*)[,/]\s*(1(\.0*)?|100(\.0*)?%)\s*\)$' then true
      else false
    end as visible
    from (select pg_catalog.lower(pg_catalog.btrim(coalesce(c.profile_json->'fontStyles'->'name'->>'color', ''))) as v) col
  ) nv
  where r.recipient_user_id = v_me
    and r.status = v_status
    and c.is_visible is true
    and coalesce(c.admin_disabled, false) = false
    and not (coalesce(c.profile_json->>'status', '') = 'draft'
             or pg_catalog.lower(coalesce(c.profile_json->>'draft', '')) = 'true'
             or pg_catalog.lower(coalesce(c.profile_json->>'isDraft', '')) = 'true'
             or pg_catalog.lower(coalesce(c.profile_json->>'is_draft', '')) = 'true')
  order by r.last_sent_at desc, r.id
  limit v_limit offset v_offset;
end;
$$;

-- ─────────────────────────────────────────────
-- 3) 收件人收存或移除一筆收到的名片
--    p_status：'saved'＝收存、'removed'＝移除、'new'＝從已收存移回收件匣。
--    只能改「寄給自己」的那筆；改別人的或不存在的一律回 not_found。
-- ─────────────────────────────────────────────
create or replace function public.set_received_card_status(p_return_id uuid, p_status text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    return 'not_authenticated';
  end if;
  if p_status is null or p_status not in ('new', 'saved', 'removed') then
    return 'invalid_status';
  end if;

  update public.card_returns r
  set status = p_status,
      status_changed_at = now()
  where r.id = p_return_id
    and r.recipient_user_id = v_me;
  if not found then
    return 'not_found';
  end if;
  return 'ok';
end;
$$;

-- 執行權限：預設 PUBLIC 可執行新函式，這裡先全部撤銷，再只開放給已登入的帳號。
revoke all on function public.return_my_card(uuid, uuid) from public;
revoke all on function public.return_my_card(uuid, uuid) from anon;
grant execute on function public.return_my_card(uuid, uuid) to authenticated;

revoke all on function public.list_my_received_cards(text, integer, integer) from public;
revoke all on function public.list_my_received_cards(text, integer, integer) from anon;
grant execute on function public.list_my_received_cards(text, integer, integer) to authenticated;

revoke all on function public.set_received_card_status(uuid, text) from public;
revoke all on function public.set_received_card_status(uuid, text) from anon;
grant execute on function public.set_received_card_status(uuid, text) to authenticated;
