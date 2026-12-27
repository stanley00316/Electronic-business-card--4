import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 私人名片回傳 migration 的靜態安全檢查（不連任何資料庫）。實際行為由 npm run test:card-returns:db 在拋棄式資料庫驗證。
const sql = readFileSync(new URL('../supabase/migrations/20261227120000_card_returns.sql', import.meta.url), 'utf8');
const code = sql.replace(/--.*$/gm, '');
const functions = ['return_my_card(uuid, uuid)', 'list_my_received_cards(text, integer, integer)', 'set_received_card_status(uuid, text)'];
const escape = text => text.replace(/[()]/g, '\\$&');

function body(name) {
  const start = code.indexOf('create or replace function public.' + name);
  assert.notEqual(start, -1, name);
  return code.slice(start, code.indexOf('$$;', code.indexOf('$$', start) + 2) + 3);
}

test('資料表只存兩人編號、時間與收存狀態；開 RLS、撤銷 PUBLIC／anon／authenticated 直接權限，不建立任何政策', () => {
  const start = code.indexOf('create table if not exists public.card_returns');
  const table = code.slice(start, code.indexOf('\n);', start));
  const columns = [...table.matchAll(/^\s+([a-z_]+)\s+(?:uuid|text|timestamptz)/gm)].map(m => m[1]);
  assert.deepEqual(columns, ['id', 'sender_user_id', 'recipient_user_id', 'status', 'created_at', 'last_sent_at', 'status_changed_at']);
  assert.match(table, /check \(sender_user_id <> recipient_user_id\)/);
  assert.match(table, /unique \(sender_user_id, recipient_user_id\)/);
  assert.match(code, /alter table public\.card_returns enable row level security;/);
  for (const role of ['public', 'anon', 'authenticated']) assert.match(code, new RegExp('revoke all on table public\\.card_returns from ' + role + ';'));
  assert.doesNotMatch(code, /create policy|grant [a-z, ]+ on (?:table )?public\.card_returns/i);
});

test('三個函式：security definer、固定 search_path 空白、只授權 authenticated、撤銷 PUBLIC 與 anon', () => {
  for (const signature of functions) {
    const name = signature.slice(0, signature.indexOf('('));
    const fn = body(name);
    assert.match(fn, /security definer\s+set search_path = ''/, name);
    for (const role of ['public', 'anon']) {
      assert.match(code, new RegExp('revoke all on function public\\.' + escape(signature) + ' from ' + role + ';'), name + ' ' + role);
    }
    assert.match(code, new RegExp('grant execute on function public\\.' + escape(signature) + ' to authenticated;'));
    assert.match(fn, /auth\.uid\(\)/, name + ' 由資料庫決定登入者');
  }
  assert.equal((code.match(/grant execute/g) || []).length, 3, '沒有其他授權');
});

test('所有資料表與函式都寫明 schema；寄件人只來自 auth.uid()，沒有客戶端可填的寄件人參數', () => {
  for (const name of ['return_my_card', 'list_my_received_cards', 'set_received_card_status']) {
    const fn = body(name);
    for (const [, target] of fn.matchAll(/\b(?:from|join|update|insert into)\s+(?!lateral\s*\()([a-z_."]+)/gi)) {
      assert.match(target, /^(?:public|auth|pg_catalog)\./, name + ' 未寫明 schema：' + target);
    }
    assert.doesNotMatch(fn.slice(0, fn.indexOf(')')), /p_sender\b/, '沒有寄件人參數');
  }
  const send = body('return_my_card');
  assert.match(send, /insert into public\.card_returns \(sender_user_id, recipient_user_id\)\s+values \(v_me, p_recipient\)/);
  assert.match(send, /p_expected_sender <> v_me/, '畫面確認的帳號與實際登入不同就拒絕');
  assert.match(send, /if p_recipient = v_me then\s+return 'self';/);
  assert.match(send, /pg_catalog\.pg_advisory_xact_lock/, '同一寄件人的併發請求排隊處理');
  assert.match(send, /on conflict \(sender_user_id, recipient_user_id\) do nothing/);
  assert.match(send, /v_hour_count >= 20 or v_day_count >= 60/);
});

test('不靠通訊錄批次列出名片、不寫留下資料或手動好友；收件匣只回傳最少欄位且只限收件本人', () => {
  assert.doesNotMatch(code, /directory_visible/, '目錄權限與回傳無關');
  assert.doesNotMatch(code, /lead_inquiries|leads\b|directory_contacts/);
  const list = body('list_my_received_cards');
  assert.match(list, /where r\.recipient_user_id = v_me/);
  assert.match(list, /c\.is_visible is true\s+and coalesce\(c\.admin_disabled, false\) = false/);
  assert.match(list, /least\(greatest\(coalesce\(p_limit, 9\), 1\), 100\)/);
  assert.match(list, /greatest\(coalesce\(p_offset, 0\), 0\)/);
  assert.match(list, /limit v_limit offset v_offset;/);
  assert.doesNotMatch(list, /\bc\.(?:phone|email|company|title)\b/);
  const reads = new Set([...list.matchAll(/profile_json->>?'(\w+)'/g)].map(m => m[1]));
  assert.deepEqual([...reads].sort(), ['draft', 'fontStyles', 'isDraft', 'is_draft', 'nameEn', 'nameZh', 'status'], '只讀姓名、姓名字色與草稿欄');
  assert.match(list, /profile_json->'fontStyles'->'name'->>'color'/, '只讀姓名字色');
  assert.match(code, /drop function if exists public\.list_my_received_cards\(text, integer\);/, '移除舊簽名');
  assert.doesNotMatch(code, /(?:revoke|grant)[^;]*list_my_received_cards\(text, integer\)/, '舊簽名不再授權');
  const set = body('set_received_card_status');
  assert.match(set, /and r\.recipient_user_id = v_me/);
});

test('姓名依語言欄嚴格取值，不回填另一語言或舊姓名；寄件、收件與清單都拒絕草稿', () => {
  const list = body('list_my_received_cards');
  assert.match(list, /when c\.profile_json \? 'nameZh' or c\.profile_json \? 'nameEn' then/);
  assert.match(list, /jsonb_typeof\(c\.profile_json->'nameZh'\) = 'string'/);
  assert.match(list, /jsonb_typeof\(c\.profile_json->'nameEn'\) = 'string'/);
  assert.doesNotMatch(list, /coalesce\(nullif\(pg_catalog\.btrim\(c\.profile_json/, '不可用 coalesce 回填');
  const draft = /coalesce\(c\.profile_json->>'status', ''\) = 'draft'[\s\S]*?'isDraft'[\s\S]*?'is_draft'/g;
  assert.equal((body('return_my_card').match(draft) || []).length, 2, '寄件人與收件人都檢查草稿');
  assert.equal((list.match(draft) || []).length, 1, '清單寄件人檢查草稿');
});

test('收件匣姓名字色完全透明時兩欄都空白；一般色碼（含紅色尾碼 0）照常顯示', () => {
  const list = body('list_my_received_cards');
  assert.equal((list.match(/when not nv\.visible then ''/g) || []).length, 2, '兩個姓名欄都套用');
  // 把 SQL 的可見規則照搬成 JS，逐一驗證代表色碼不誤判。
  const rules = [...list.matchAll(/when col\.v ~ '([^']+)' then (true|false)/g)].map(m => [new RegExp(m[1].replace(/\\s/g, '\\s')), m[2] === 'true']);
  const visible = v => {
    v = v.trim().toLowerCase();
    if (v === '') return true;
    for (const [re, ok] of rules.slice(0, 3)) if (re.test(v)) return ok;
    if (v === 'transparent') return false;
    for (const [re, ok] of rules.slice(3)) if (re.test(v)) return ok;
    return false;
  };
  for (const c of ['', '#FF0000', '#ff0000', '#F00', '#000000', '#FFFFFF', '#00FF00', '#1765dc', '#FFFFFFFF', '#000F', 'red', 'black', 'rgb(255, 0, 0)', 'rgba(0,0,0,1)', 'rgb(0 0 0 / 100%)'])
    assert.equal(visible(c), true, `${c} 應可見`);
  for (const c of ['transparent', 'TRANSPARENT', '#0000', '#FFFFFF00', '#ff000080', '#fff0', 'rgba(0,0,0,0)', 'rgba(255, 0, 0, 0)', 'rgb(0 0 0 / 0%)', 'hsla(0,0%,0%,0.5)', 'url(x)'])
    assert.equal(visible(c), false, `${c} 應不可見`);
});
