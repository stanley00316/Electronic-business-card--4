import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildSync } from 'esbuild';

// 雲端模組 js/cloud/card-returns.js：經由既有 getAuthContext 同時支援 LINE 自訂登入（custom JWT）與一般登入。
// 用專案鎖定版本的 esbuild 把模組打包後放進隔離環境執行；資料庫換成記錄器，不連線。
const bundle = buildSync({
  entryPoints: [new URL('../js/cloud/card-returns.js', import.meta.url).pathname],
  bundle: true, format: 'iife', globalName: 'CardReturns', write: false, platform: 'browser'
}).outputFiles[0].text;
const indexJs = readFileSync(new URL('../js/cloud/index.js', import.meta.url), 'utf8');
const moduleJs = readFileSync(new URL('../js/cloud/card-returns.js', import.meta.url), 'utf8');
const cloudJs = readFileSync(new URL('../cloud.js', import.meta.url), 'utf8');
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';

function jwtFor(sub, expOffset = 3600) {
  const part = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return part({ alg: 'HS256' }) + '.' + part({ sub, exp: Math.floor(Date.now() / 1000) + expOffset }) + '.sig';
}

// mode：'custom'（LINE 自訂登入）、'supabase'（一般登入）、'none'（未登入）、'expired'（自訂登入憑證過期）。
function setup({ mode = 'custom', user = a, rpc = () => ({ data: 'sent', error: null }), select = () => ({ data: null, error: null }) } = {}) {
  const calls = { rpc: [], select: [], clients: [] };
  const storage = new Map();
  if (mode === 'custom') storage.set('UVACO_CUSTOM_JWT', jwtFor(user));
  if (mode === 'expired') storage.set('UVACO_CUSTOM_JWT', jwtFor(user, -3600));
  const client = kind => ({
    kind,
    rpc: async (name, args) => { calls.rpc.push({ name, args, kind }); return rpc(name, args); },
    from: table => ({
      select(columns) {
        const query = { table, columns, filters: [] };
        calls.select.push(query);
        return {
          eq(column, value) { query.filters.push([column, value]); return this; },
          maybeSingle: async () => select(query)
        };
      }
    }),
    auth: { getSession: async () => ({ data: { session: mode === 'supabase' ? { user: { id: user } } : null }, error: null }) }
  });
  const window = {
    location: { pathname: '/card.html', origin: 'https://example.test' },
    supabase: { createClient: (url, key, options) => {
      const kind = options?.global?.headers?.Authorization ? 'custom' : 'supabase';
      calls.clients.push(kind);
      return client(kind);
    } }
  };
  const sandbox = {
    window, console: { log() {}, warn() {}, error() {} }, atob: s => Buffer.from(s, 'base64').toString('binary'),
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) }
  };
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox);
  return { api: sandbox.CardReturns, calls, storage };
}

test('LINE 自訂登入與一般登入都能回傳：只送收件人與「確認當下的我」兩個編號，不送任何名片內容', async () => {
  for (const mode of ['custom', 'supabase']) {
    const { api, calls } = setup({ mode });
    const result = await api.returnMyCard(b.toUpperCase(), a);
    assert.equal(result.ok, true);
    assert.equal(result.status, 'sent');
    assert.equal(calls.rpc.length, 1);
    assert.equal(calls.rpc[0].name, 'return_my_card');
    assert.equal(calls.rpc[0].kind, mode, mode === 'custom' ? '自訂登入帶自己的憑證' : '一般登入用原本的連線');
    assert.equal(JSON.stringify(calls.rpc[0].args), JSON.stringify({ p_recipient: b, p_expected_sender: a }));
  }
});

test('防錯人：登入帳號與確認時不同、回傳給自己、編號不合格、未登入或憑證過期，都不呼叫資料庫', async () => {
  const changed = setup({ user: b });
  assert.equal((await changed.api.returnMyCard(a, '33333333-3333-4333-8333-333333333333')).status, 'account_changed');
  const self = setup();
  assert.equal((await self.api.returnMyCard(a, a)).status, 'self');
  const bad = setup();
  assert.equal((await bad.api.returnMyCard('not-a-uuid', a)).status, 'recipient_unavailable');
  assert.equal((await bad.api.returnMyCard(b, '')).status, 'account_changed');
  const none = setup({ mode: 'none' });
  assert.equal((await none.api.returnMyCard(b, a)).status, 'not_authenticated');
  const expired = setup({ mode: 'expired' });
  assert.equal((await expired.api.returnMyCard(b, a)).status, 'not_authenticated');
  assert.equal(expired.storage.has('UVACO_CUSTOM_JWT'), false, '過期憑證照原本規則清除');
  for (const s of [changed, self, bad, none, expired]) assert.equal(s.calls.rpc.length, 0);
});

test('資料庫錯誤分類：功能未啟用、未登入、網路或看不懂的回應，都不假裝成功', async () => {
  const cases = [
    [{ code: 'PGRST202', message: 'Could not find the function' }, 'not_enabled'],
    [{ code: '42883' }, 'not_enabled'], [{ status: 404 }, 'not_enabled'],
    // README 的停用方法（撤銷執行權）要顯示「尚未開放」，不能誤導成「請先登入」。
    [{ code: '42501', message: 'permission denied for function return_my_card' }, 'not_enabled'],
    [{ code: '42501' }, 'not_authenticated'], [{ status: 401 }, 'not_authenticated'],
    [{ message: 'Failed to fetch' }, 'network']
  ];
  for (const [error, expected] of cases) {
    const { api } = setup({ rpc: () => ({ data: null, error }) });
    const result = await api.returnMyCard(b, a);
    assert.deepEqual([result.ok, result.status], [false, expected], JSON.stringify(error));
  }
  const odd = setup({ rpc: () => ({ data: 'something_else', error: null }) });
  assert.deepEqual({ ...(await odd.api.returnMyCard(b, a)) }, { ok: false, status: 'network' });
  const thrown = setup({ rpc: () => { throw new Error('斷線'); } });
  assert.equal((await thrown.api.returnMyCard(b, a)).status, 'network');
  const again = setup({ rpc: () => ({ data: 'already_sent', error: null }) });
  assert.deepEqual({ ...(await again.api.returnMyCard(b, a)) }, { ok: true, status: 'already_sent' });
  for (const status of ['rate_limited', 'no_public_card', 'recipient_unavailable', 'account_changed']) {
    const no = setup({ rpc: () => ({ data: status, error: null }) });
    assert.deepEqual({ ...(await no.api.returnMyCard(b, a)) }, { ok: false, status });
  }
});

test('收件匣：只讀自己的清單，回傳登入者編號供畫面防殘留；過濾不合格資料；錯誤回報原因', async () => {
  const { api, calls } = setup({ rpc: () => ({ data: [
    { return_id: '55555555-5555-4555-8555-555555555555', sender_user_id: b, sender_name_zh: '測試乙', sender_name_en: '', status: 'new', received_at: '2026-12-27T00:00:00Z', phone: '0900' },
    { return_id: 'bad', sender_user_id: b }
  ], error: null }) });
  const result = await api.getReceivedCards('saved');
  assert.equal(result.ok, true);
  assert.equal(result.userId, a);
  assert.equal(JSON.stringify(calls.rpc[0].args), JSON.stringify({ p_box: 'saved', p_limit: 9, p_offset: 0 }));
  assert.deepEqual([result.page, result.hasMore], [0, false]);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].senderUserId, b);
  assert.equal(result.items[0].phone, undefined, '多出來的欄位不會被帶到畫面');
  const weird = setup({ rpc: () => ({ data: [], error: null }) });
  await weird.api.getReceivedCards('removed');
  assert.equal(weird.calls.rpc[0].args.p_box, 'inbox', '只允許新收到或已收存');
  const off = setup({ rpc: () => ({ data: null, error: { code: 'PGRST202' } }) });
  assert.equal((await off.api.getReceivedCards()).reason, 'not_enabled');
  const none = setup({ mode: 'none' });
  assert.equal((await none.api.getReceivedCards()).reason, 'not_authenticated');
});

test('收件匣分頁：每頁 8 筆、多取 1 筆判斷下一頁；頁碼不合格視為第 1 頁', async () => {
  const row = n => ({ return_id: '55555555-5555-4555-8555-' + String(n).padStart(12, '0'), sender_user_id: b, status: 'new' });
  const full = setup({ rpc: () => ({ data: Array.from({ length: 9 }, (_, n) => row(n)), error: null }) });
  const page2 = await full.api.getReceivedCards('inbox', 2);
  assert.equal(JSON.stringify(full.calls.rpc[0].args), JSON.stringify({ p_box: 'inbox', p_limit: 9, p_offset: 16 }));
  assert.deepEqual([page2.items.length, page2.hasMore, page2.page], [8, true, 2]);
  const last = setup({ rpc: () => ({ data: [row(1), row(2)], error: null }) });
  const tail = await last.api.getReceivedCards('inbox', -3);
  assert.equal(last.calls.rpc[0].args.p_offset, 0);
  assert.deepEqual([tail.items.length, tail.hasMore, tail.page], [2, false, 0]);
});

test('收存／移除：狀態只限三種、編號要合格，否則不呼叫資料庫；資料庫回 ok 才算成功', async () => {
  const { api, calls } = setup({ rpc: () => ({ data: 'ok', error: null }) });
  assert.deepEqual({ ...(await api.setReceivedCardStatus('55555555-5555-4555-8555-555555555555', 'saved')) }, { ok: true, status: 'ok' });
  assert.equal((await api.setReceivedCardStatus('55555555-5555-4555-8555-555555555555', 'deleted')).status, 'invalid');
  assert.equal((await api.setReceivedCardStatus('x', 'saved')).status, 'invalid');
  assert.equal(calls.rpc.length, 1);
  const notMine = setup({ rpc: () => ({ data: 'not_found', error: null }) });
  assert.deepEqual({ ...(await notMine.api.setReceivedCardStatus('55555555-5555-4555-8555-555555555555', 'removed')) }, { ok: false, status: 'not_found' });
});

test('確認身分：只讀自己的名片，不讀電話、Email；只帶確定公開的姓名職稱公司；停用、隱藏或草稿視為沒有公開名片', async () => {
  const pj = { nameZh: '測試甲', nameEn: 'Tester A', titleZh: '經理', companyZh: '甲公司', companyEn: 'https://x.test', phone: '0900' };
  const { api, calls } = setup({ select: () => ({ data: { user_id: a, name: '舊名', is_visible: true, admin_disabled: false, profile_json: pj }, error: null }) });
  const me = await api.getMyCardReturnIdentity();
  assert.deepEqual({ ...me }, { ok: true, userId: a, hasCard: true, hasPublicCard: true, nameZh: '測試甲', nameEn: 'Tester A',
    titleZh: '經理', titleEn: '', companyZh: '甲公司', companyEn: '' });
  assert.equal(calls.select[0].table, 'cards');
  assert.deepEqual(calls.select[0].filters.map(f => [...f]), [['user_id', a]]);
  assert.doesNotMatch(calls.select[0].columns, /phone|email|\*/);
  const run = async (profile, name = '舊名') => {
    const s = setup({ select: () => ({ data: { user_id: a, name, is_visible: true, profile_json: profile }, error: null }) });
    return s.api.getMyCardReturnIdentity();
  };
  // 語言欄明確空白：不回填舊姓名、不借另一語言。
  const blank = await run({ nameZh: '', nameEn: null });
  assert.deepEqual([blank.nameZh, blank.nameEn], ['', '']);
  assert.deepEqual([(await run({ nameEn: 'Only' })).nameZh, (await run({})).nameZh], ['', '舊名']);
  // 名字或職稱設成透明：不顯示；有自訂標語時公司不顯示。
  const hidden = await run({ nameZh: '甲', titleZh: '經理', companyZh: '甲公司', slogansZhHtml: '<p>標語</p>',
    fontStyles: { name: { color: 'rgba(0,0,0,0)' }, titleZh: { color: 'transparent' } } });
  assert.deepEqual([hidden.nameZh, hidden.titleZh, hidden.companyZh], ['', '', '']);
  assert.equal((await run({ nameZh: '甲', titleZh: { bad: 1 } })).titleZh, '', '非文字不顯示');
  for (const draft of [{ status: 'draft' }, { isDraft: true }, { is_draft: 'true' }, { draft: true }]) {
    const d = await run({ nameZh: '甲', ...draft });
    assert.deepEqual([d.hasPublicCard, d.nameZh], [false, ''], JSON.stringify(draft));
  }
  for (const card of [{ is_visible: false }, { is_visible: true, admin_disabled: true }]) {
    const hidden = setup({ select: () => ({ data: { user_id: a, name: '測試甲', ...card }, error: null }) });
    const result = await hidden.api.getMyCardReturnIdentity();
    assert.equal(result.hasPublicCard, false);
    assert.equal(result.nameZh, '', '沒有公開就不帶名字');
  }
  const none = setup({ mode: 'none' });
  assert.equal((await none.api.getMyCardReturnIdentity()).reason, 'not_authenticated');
});

test('匯出與打包：四個方法已掛到 UVACO_CLOUD，根目錄 cloud.js 已重新打包；模組不送寄件人或姓名參數', () => {
  for (const name of ['getMyCardReturnIdentity', 'returnMyCard', 'getReceivedCards', 'setReceivedCardStatus']) {
    assert.match(indexJs, new RegExp('\\n  ' + name + ',?\\n'), name + ' 已匯出');
  }
  for (const rpc of ['return_my_card', 'list_my_received_cards', 'set_received_card_status']) assert.ok(cloudJs.includes(rpc), rpc + ' 已打包');
  assert.doesNotMatch(moduleJs, /p_sender\b|p_name|p_phone|p_email/);
});
