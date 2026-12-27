-- 私人名片回傳的資料庫檢查（只在拋棄式測試資料庫、同一個交易內執行，最後全部回復）。
-- A=01 B=02 C=03(隱藏) D=04(停用) E=05(無名片) F=06 G=07(不在通訊錄但公開)
create schema test_util;
grant usage on schema test_util to anon, authenticated;
create function test_util.expect(p_actual text, p_expected text, p_label text) returns void
language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL %: 預期 %，實際 %', p_label, p_expected, p_actual;
  end if;
end $$;
grant execute on function test_util.expect(text, text, text) to anon, authenticated;

-- 1) 權限設定本身：函式只給已登入者、固定 search_path、資料表無直接權限且開 RLS。
do $$
declare
  f text;
begin
  foreach f in array array['public.return_my_card(uuid,uuid)', 'public.list_my_received_cards(text,integer,integer)',
                           'public.set_received_card_status(uuid,text)'] loop
    perform test_util.expect(has_function_privilege('anon', f, 'execute')::text, 'false', f || ' anon 不可執行');
    perform test_util.expect(has_function_privilege('authenticated', f, 'execute')::text, 'true', f || ' authenticated 可執行');
    perform test_util.expect((select p.prosecdef::text from pg_proc p where p.oid = f::regprocedure), 'true', f || ' security definer');
    perform test_util.expect((select array_to_string(p.proconfig, ',') from pg_proc p where p.oid = f::regprocedure),
      'search_path=""', f || ' 固定空白 search_path');
    perform test_util.expect((select bool_or(a.grantee = 0)::text from pg_proc p, aclexplode(p.proacl) a
      where p.oid = f::regprocedure), 'false', f || ' PUBLIC 無執行權');
  end loop;
  perform test_util.expect((to_regprocedure('public.list_my_received_cards(text,integer)') is null)::text, 'true', '舊兩參數簽名不殘留');
  perform test_util.expect((select c.relrowsecurity::text from pg_class c where c.oid = 'public.card_returns'::regclass), 'true', 'RLS 已開');
  perform test_util.expect(has_table_privilege('authenticated', 'public.card_returns', 'select')::text, 'false', '已登入者不可直接讀表');
  perform test_util.expect(has_table_privilege('authenticated', 'public.card_returns', 'insert')::text, 'false', '已登入者不可直接寫表');
  perform test_util.expect(has_table_privilege('anon', 'public.card_returns', 'select')::text, 'false', '訪客不可直接讀表');
  -- 收件匣只回傳 6 個最少欄位，不含電話、Email、公司或名片內容。
  perform test_util.expect((select array_to_string(p.proargnames, ',') from pg_proc p
    where p.oid = 'public.list_my_received_cards(text,integer,integer)'::regprocedure),
    'p_box,p_limit,p_offset,return_id,sender_user_id,sender_name_zh,sender_name_en,status,received_at', '收件匣欄位最少化');
end $$;

-- 2) 未登入的訪客（anon）不能呼叫任何函式。
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
begin
  begin
    perform public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001');
    raise exception 'FAIL anon 竟可回傳名片';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.list_my_received_cards('inbox', 10);
    raise exception 'FAIL anon 竟可讀收件匣';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 3) 已登入角色但沒有有效登入身分（auth.uid() 為空）：一律拒絕。
set local role authenticated;
select set_config('request.jwt.claims', '', true);
do $$
begin
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'),
    'not_authenticated', '沒有登入身分不可回傳');
  perform test_util.expect(public.set_received_card_status(gen_random_uuid(), 'saved'), 'not_authenticated', '沒有登入身分不可改狀態');
  begin
    perform * from public.list_my_received_cards('inbox', 10);
    raise exception 'FAIL 沒有登入身分竟可讀收件匣';
  exception when insufficient_privilege then null;
  end;
  -- 已登入者也不能繞過函式直接讀寫資料表。
  begin
    perform 1 from public.card_returns;
    raise exception 'FAIL 已登入者竟可直接讀表';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 4) A 回傳給 B：成功、重送不重複、各種錯人／無權情境。
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $$
begin
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), 'sent', 'A→B 首次回傳');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), 'already_sent', 'A→B 重送合併');
  -- 畫面確認時的帳號與實際登入不同（例如中途換帳號）：拒絕，避免用錯帳號寄出。
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000006'), 'account_changed', '帳號已更換');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', null), 'account_changed', '缺少確認帳號');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'), 'self', '不能回傳給自己');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001'), 'recipient_unavailable', '對方名片隱藏');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001'), 'recipient_unavailable', '對方名片停用');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000001'), 'recipient_unavailable', '對方沒有名片');
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-0000000000ff', '00000000-0000-4000-8000-000000000001'), 'recipient_unavailable', '對方不存在');
  -- directory_visible=false 只代表不在通訊錄，直接打開公開名片仍可回傳。
  perform test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000001'), 'sent', '不在通訊錄的公開名片可回傳');
end $$;

-- 寄件人自己沒有公開名片（無名片／隱藏／停用）：不能回傳。
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000005"}', true);
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000005'), 'no_public_card', '無名片不可回傳');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000003"}', true);
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'), 'no_public_card', '名片隱藏不可回傳');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000004"}', true);
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000004'), 'no_public_card', '名片停用不可回傳');
reset role;

-- 只存兩人編號、時間與狀態；寄件人一定是登入者本人。
do $$
begin
  perform test_util.expect((select count(*)::text from public.card_returns), '2', '只有兩筆成功回傳');
  perform test_util.expect((select count(*)::text from public.card_returns
    where sender_user_id = '00000000-0000-4000-8000-000000000001'), '2', '寄件人皆為 A');
  perform test_util.expect((select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
    where table_schema = 'public' and table_name = 'card_returns'),
    'id,sender_user_id,recipient_user_id,status,created_at,last_sent_at,status_changed_at', '資料表不含名片內容欄位');
  -- 同一對人不能有兩筆（併發時靠唯一鍵合併）。
  begin
    insert into public.card_returns(sender_user_id, recipient_user_id)
    values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
    raise exception 'FAIL 同一對人竟可重複兩筆';
  exception when unique_violation then null;
  end;
  begin
    insert into public.card_returns(sender_user_id, recipient_user_id)
    values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002');
    raise exception 'FAIL 竟可自己回傳給自己';
  exception when check_violation then null;
  end;
end $$;

-- 5) 收件匣：只有收件本人看得到；其他人看不到也改不了。
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002"}', true);
do $$
declare
  v_id uuid;
begin
  perform test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 10)), '1', 'B 收件匣一筆');
  select return_id into v_id from public.list_my_received_cards('inbox', 10);
  perform test_util.expect((select sender_name_zh || '/' || sender_name_en from public.list_my_received_cards('inbox', 10)),
    '測試甲/Tester A', '只顯示公開姓名');
  perform test_util.expect((select count(*)::text from public.list_my_received_cards('saved', 10)), '0', 'B 已收存為空');
  begin
    perform * from public.list_my_received_cards('removed', 10);
    raise exception 'FAIL 竟可讀取已移除清單';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('test.return_id', v_id::text, true);
end $$;

-- A（寄件人）與 F（無關者）都看不到、改不了 B 收到的那筆。
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001"}', true);
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 10)), '0', 'A 看不到 B 的收件匣');
select test_util.expect(public.set_received_card_status(current_setting('test.return_id')::uuid, 'removed'), 'not_found', '寄件人不能改收件人狀態');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000006"}', true);
select test_util.expect(public.set_received_card_status(current_setting('test.return_id')::uuid, 'saved'), 'not_found', '無關者不能改狀態');

-- B 收存、移回、非法狀態。
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002"}', true);
select test_util.expect(public.set_received_card_status(current_setting('test.return_id')::uuid, 'bogus'), 'invalid_status', '非法狀態');
select test_util.expect(public.set_received_card_status(current_setting('test.return_id')::uuid, 'saved'), 'ok', 'B 收存');
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 10)), '0', '收存後收件匣為空');
select test_util.expect((select count(*)::text from public.list_my_received_cards('saved', 10)), '1', '收存後已收存一筆');
reset role;

-- 6) 寄件人名片之後被隱藏或停用：收件人清單立刻看不到（不殘留舊資料），恢復後再出現。
update public.cards set is_visible = false where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select count(*)::text from public.list_my_received_cards('saved', 10)), '0', '寄件人隱藏後不顯示');
reset role;
update public.cards set is_visible = true, admin_disabled = true where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select count(*)::text from public.list_my_received_cards('saved', 10)), '0', '寄件人停用後不顯示');
reset role;
update public.cards set admin_disabled = false where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select count(*)::text from public.list_my_received_cards('saved', 10)), '1', '寄件人恢復公開後再出現');

-- 7) 移除後重送：30 天內尊重收件人不再出現；超過 30 天才回到收件匣。
select test_util.expect(public.set_received_card_status(current_setting('test.return_id')::uuid, 'removed'), 'ok', 'B 移除');
select test_util.expect((select count(*)::text from public.list_my_received_cards('saved', 10)), '0', '移除後不在已收存');
reset role;
update public.card_returns set last_sent_at = now() - interval '2 days' where id = current_setting('test.return_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001"}', true);
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), 'sent', '移除後重送仍回 sent');
reset role;
select test_util.expect((select status from public.card_returns where id = current_setting('test.return_id')::uuid), 'removed', '30 天內維持移除');
update public.card_returns set last_sent_at = now() - interval '2 days', status_changed_at = now() - interval '31 days'
where id = current_setting('test.return_id')::uuid;
set local role authenticated;
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), 'sent', '超過 30 天重送');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002"}', true);
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 10)), '1', '超過 30 天回到收件匣');
reset role;

-- 7b) 姓名不回填：任一語言欄有設定（空白／null／非文字）就只用對應欄；兩欄都缺才用舊 cards.name。
update public.cards set name = '舊姓名', profile_json = '{"nameZh":"","nameEn":null}'
where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select sender_name_zh || '/' || sender_name_en from public.list_my_received_cards('inbox', 10)), '/', '語言欄明確空白不回填舊姓名');
reset role;
update public.cards set profile_json = '{"nameZh":{"x":"藏"},"nameEn":"Only En"}' where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select sender_name_zh || '/' || sender_name_en from public.list_my_received_cards('inbox', 10)), '/Only En', '非文字視為空白、不借另一語言');
reset role;
update public.cards set profile_json = '{}' where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select sender_name_zh || '/' || sender_name_en from public.list_my_received_cards('inbox', 10)), '舊姓名/舊姓名', '兩欄都缺的舊資料才用 name');
reset role;

-- 7b-2) 姓名字色完全透明：兩欄都空白、不回填舊姓名；一般色碼（含紅色尾碼 0）與預設色照常顯示。
do $$
declare
  v_color text;
  v_got text;
begin
  foreach v_color in array array['transparent', 'TRANSPARENT', '#0000', '#FFFFFF00', 'rgba(0,0,0,0)', 'rgb(0 0 0 / 0%)', 'hsla(0,0%,0%,0.5)'] loop
    update public.cards set profile_json = jsonb_build_object('nameZh', '不可見', 'nameEn', 'Hidden', 'fontStyles', jsonb_build_object('name', jsonb_build_object('color', v_color)))
    where user_id = '00000000-0000-4000-8000-000000000001';
    set local role authenticated;
    select sender_name_zh || '|' || sender_name_en into v_got from public.list_my_received_cards('inbox', 10);
    reset role;
    perform test_util.expect(v_got, '|', '透明姓名不顯示：' || v_color);
  end loop;
  update public.cards set profile_json = '{"fontStyles":{"name":{"color":"transparent"}}}' where user_id = '00000000-0000-4000-8000-000000000001';
  set local role authenticated;
  select sender_name_zh || '|' || sender_name_en into v_got from public.list_my_received_cards('inbox', 10);
  reset role;
  perform test_util.expect(v_got, '|', '透明舊資料也不回填舊姓名');
  foreach v_color in array array['#FF0000', '#ff0000', '#F00', '#000000', '#FFFFFF', '#1765dc', '#FFFFFFFF', 'red', 'rgb(255, 0, 0)', 'rgba(0,0,0,1)', '', ' '] loop
    update public.cards set profile_json = jsonb_build_object('nameZh', '可見', 'nameEn', 'Shown', 'fontStyles', jsonb_build_object('name', jsonb_build_object('color', v_color)))
    where user_id = '00000000-0000-4000-8000-000000000001';
    set local role authenticated;
    select sender_name_zh || '|' || sender_name_en into v_got from public.list_my_received_cards('inbox', 10);
    reset role;
    perform test_util.expect(v_got, '可見|Shown', '一般色碼照常顯示：[' || v_color || ']');
  end loop;
  update public.cards set profile_json = '{"nameZh":"可見","fontStyles":{"name":{"color":null}}}' where user_id = '00000000-0000-4000-8000-000000000001';
  set local role authenticated;
  select sender_name_zh || '|' || sender_name_en into v_got from public.list_my_received_cards('inbox', 10);
  reset role;
  perform test_util.expect(v_got, '可見|', '未設定字色用預設色');
end $$;

-- 7c) 草稿：寄件人、收件人或清單中的寄件人名片明確為草稿都拒絕；directory_visible=false 不算停用。
update public.cards set profile_json = '{"status":"draft"}' where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 10)), '0', '寄件人草稿不列出');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001"}', true);
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000001'), 'no_public_card', '寄件人草稿不可回傳');
reset role;
update public.cards set profile_json = '{"isDraft":true}' where user_id = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000001'), 'no_public_card', 'isDraft 不可回傳');
reset role;
update public.cards set profile_json = '{"nameZh":"測試甲"}' where user_id = '00000000-0000-4000-8000-000000000001';
update public.cards set profile_json = '{"is_draft":"true"}' where user_id = '00000000-0000-4000-8000-000000000002';
set local role authenticated;
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), 'recipient_unavailable', '收件人草稿不可收');
reset role;
update public.cards set profile_json = '{"draft":true}' where user_id = '00000000-0000-4000-8000-000000000002';
set local role authenticated;
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), 'recipient_unavailable', 'draft=true 不可收');
reset role;
update public.cards set profile_json = '{"nameZh":"測試乙"}' where user_id = '00000000-0000-4000-8000-000000000002';

-- 7d) 分頁：B 再收到 11 筆（共 12 筆），每頁多取 1 筆判斷是否有下一頁；負數起點視為 0。
insert into public.card_returns(sender_user_id, recipient_user_id)
select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-4000-8000-000000000002'
from generate_series(10, 20) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002"}', true);
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 9, 0)), '9', '第一頁多取一筆');
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 9, 8)), '4', '第二頁剩 4 筆');
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 9, -5)), '9', '負數起點視為 0');
select test_util.expect((select count(*)::text from public.list_my_received_cards('inbox', 9, 100)), '0', '超過總數回空');
select test_util.expect((select count(*)::text from (
  select return_id from public.list_my_received_cards('inbox', 8, 0)
  intersect select return_id from public.list_my_received_cards('inbox', 8, 8)) x), '0', '前後頁不重複');
reset role;

-- 8) 限頻：一小時內已回傳 20 位，第 21 位被擋；時間過了一小時才放行。
insert into public.card_returns(sender_user_id, recipient_user_id, last_sent_at)
select '00000000-0000-4000-8000-000000000006', ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, now() - interval '5 minutes'
from generate_series(10, 29) n;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000006"}', true);
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000006'), 'rate_limited', '每小時上限');
reset role;
update public.card_returns set last_sent_at = now() - interval '2 hours' where sender_user_id = '00000000-0000-4000-8000-000000000006';
set local role authenticated;
select test_util.expect(public.return_my_card('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000006'), 'sent', '一小時後放行');
reset role;

-- 9) 帳號刪除時一併清除相關回傳（不殘留）。
delete from public.cards where user_id = '00000000-0000-4000-8000-000000000001';
delete from auth.users where id = '00000000-0000-4000-8000-000000000001';
select test_util.expect((select count(*)::text from public.card_returns
  where sender_user_id = '00000000-0000-4000-8000-000000000001'), '0', '刪除帳號後回傳一併清除');

select 'CARD_RETURNS_ASSERTIONS_PASSED' as result;
