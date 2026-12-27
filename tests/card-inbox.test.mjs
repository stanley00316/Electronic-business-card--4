import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 通訊錄頁「收到的名片」小區：只顯示自己收到的、可開公開卡、收存／移回／移除、失敗可重試、換帳號不殘留。
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const inboxJs = read('js/pages/directory/card-inbox.js');
const directoryHtml = read('directory.html');
const inboxCss = read('css/card-inbox.css');
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const r1 = '55555555-5555-4555-8555-555555555555';
const r2 = '66666666-6666-4666-8666-666666666666';
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };

function node(tag = 'div') {
  const listeners = {};
  return {
    tag, hidden: false, disabled: false, textContent: '', className: '', href: '', attrs: {}, children: [],
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] ?? null; },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type) { (listeners[type] || []).forEach(fn => fn({ target: this })); }
  };
}

const item = (returnId, senderUserId, nameZh, extra = {}) => ({ returnId, senderUserId, nameZh, nameEn: '', status: 'new', receivedAt: '2026-12-27T00:00:00Z', ...extra });

function page({ lists = {}, user = a, setResult = { ok: true, status: 'ok' }, confirmAnswer = true, hasCloud = true, english = false } = {}) {
  const calls = { get: [], set: [], confirms: [] };
  const state = { lists: { inbox: [item(r1, b, '測試乙')], saved: [], ...lists }, user, setResult, confirmAnswer, reason: null, pending: null, english };
  const elements = {
    cardInbox: node('section'), cardInboxTitle: node('h2'), cardInboxTabNew: node('button'), cardInboxTabSaved: node('button'),
    cardInboxStatus: node('p'), cardInboxRetry: node('button'), cardInboxList: node('ul'), note: node('p'),
    cardInboxPager: node('nav'), cardInboxPrev: node('button'), cardInboxNext: node('button'), cardInboxPage: node('span'), cardInboxJump: node('a')
  };
  const selectors = { '#cardInboxTitle': 'cardInboxTitle', '.card-inbox-note': 'note', '#cardInboxTabNew': 'cardInboxTabNew',
    '#cardInboxTabSaved': 'cardInboxTabSaved', '#cardInboxStatus': 'cardInboxStatus', '#cardInboxRetry': 'cardInboxRetry', '#cardInboxList': 'cardInboxList',
    '#cardInboxPager': 'cardInboxPager', '#cardInboxPrev': 'cardInboxPrev', '#cardInboxNext': 'cardInboxNext', '#cardInboxPage': 'cardInboxPage',
    '#cardInboxJump': 'cardInboxJump' };
  elements.cardInbox.querySelector = selector => elements[selectors[selector]];
  const docListeners = {};
  const winListeners = {};
  // 假資料庫：每頁 8 筆，和雲端模組一致；改狀態成功時真的把那筆從原清單移走。
  const UVACO_CLOUD = {
    getReceivedCards: async (box, pageNo = 0) => {
      calls.get.push(box);
      calls.pages = [...(calls.pages || []), pageNo];
      if (state.pending) return state.pending(box);
      if (state.reason) return { ok: false, reason: state.reason, items: [], userId: state.user };
      const all = state.lists[box];
      return { ok: true, items: all.slice(pageNo * 8, pageNo * 8 + 8), hasMore: all.length > pageNo * 8 + 8, page: pageNo, userId: state.user, box };
    },
    setReceivedCardStatus: async (id, status) => {
      calls.set.push([id, status]);
      const result = await (typeof state.setResult === 'function' ? state.setResult() : state.setResult);
      if (result && result.ok) for (const key of ['inbox', 'saved']) state.lists[key] = state.lists[key].filter(x => x.returnId !== id);
      return result;
    }
  };
  const document = {
    readyState: 'complete', visibilityState: 'visible',
    body: { classList: { contains: name => name === 'lang-en' && state.english === true } },
    getElementById: id => elements[id] || null,
    createElement: tag => node(tag),
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); }
  };
  const window = {
    UVACO_CLOUD: hasCloud ? UVACO_CLOUD : undefined,
    confirm: message => { calls.confirms.push(message); return state.confirmAnswer; },
    addEventListener: (type, fn) => { (winListeners[type] ||= []).push(fn); }
  };
  const sandbox = { window, document, MutationObserver: class { observe() {} }, Date, Number, String, encodeURIComponent };
  vm.createContext(sandbox);
  vm.runInContext(inboxJs.replace(/^const cardInbox =/m, 'var cardInbox ='), sandbox);
  const list = () => elements.cardInboxList.children;
  return {
    elements, calls, state, docListeners, winListeners, inbox: sandbox.cardInbox, list,
    names: () => list().map(li => li.children[0].children[0].textContent),
    links: () => list().map(li => li.children[1].children[0].href),
    action: (index, label) => list()[index].children[1].children.find(child => child.textContent === label)
  };
}

test('讀取自己的「新收到」：姓名用文字顯示、開啟名片是乾淨的 card.html?id=寄件人；不合格資料不顯示', async () => {
  const p = page({ lists: { inbox: [item(r1, b, '<img src=x onerror=1>'), item('bad', b, '壞資料'), item(r2, 'x', '壞資料')] } });
  await settle();
  assert.deepEqual(p.calls.get, ['inbox']);
  assert.deepEqual(p.names(), ['<img src=x onerror=1>'], '用 textContent 原樣顯示');
  assert.deepEqual(p.links(), ['card.html?id=' + b]);
  assert.equal(p.elements.cardInboxTitle.textContent, '收到的名片');
  assert.equal(p.elements.cardInboxRetry.hidden, true);
  assert.doesNotMatch(inboxJs, /innerHTML|outerHTML|insertAdjacentHTML/);
});

test('姓名只用目前語言：該語言空白就顯示「未提供姓名」，絕不借另一語言的姓名', async () => {
  const list = () => [item(r1, a, '測試甲', { nameEn: '' }), item(r2, b, '', { nameEn: 'Tester B' })];
  const zh = page({ lists: { inbox: list() } });
  await settle();
  assert.deepEqual(zh.names(), ['測試甲', '未提供姓名'], '中文頁不借英文姓名');
  const en = page({ english: true, lists: { inbox: list() } });
  await settle();
  assert.deepEqual(en.names(), ['No name provided', 'Tester B'], '英文頁不借中文姓名');
  const none = page({ lists: { inbox: [item(r1, a, '', { nameEn: '' })] } });
  await settle();
  assert.deepEqual(none.names(), ['未提供姓名']);
  assert.doesNotMatch(inboxJs, /nameEn \|\| item\.nameZh|nameZh \|\| item\.nameEn/, '程式不可互相回填');
});

test('收存：移出「新收到」並提示；切到「已收存」才讀已收存清單，可移回收件匣', async () => {
  const p = page();
  await settle();
  p.action(0, '收存').fire('click');
  await settle();
  assert.deepEqual(p.calls.set, [[r1, 'saved']]);
  assert.equal(p.list().length, 0);
  assert.match(p.elements.cardInboxStatus.textContent, /已收存/);
  p.state.lists.saved = [item(r1, b, '測試乙', { status: 'saved' })];
  p.elements.cardInboxTabSaved.fire('click');
  await settle();
  assert.deepEqual(p.calls.get, ['inbox', 'inbox', 'saved'], '收存後重讀目前頁，再切已收存');
  assert.equal(p.elements.cardInboxTabSaved.attrs['aria-pressed'], 'true');
  p.action(0, '移回收件匣').fire('click');
  await settle();
  assert.deepEqual(p.calls.set.at(-1), [r1, 'new']);
});

test('移除前先確認；按取消就不呼叫資料庫；處理中同一筆不能重複按', async () => {
  const no = page({ confirmAnswer: false });
  await settle();
  no.action(0, '移除').fire('click');
  await settle();
  assert.deepEqual(no.calls.set, []);
  assert.equal(no.list().length, 1);

  let finish;
  const busy = page({ setResult: () => new Promise(resolve => { finish = resolve; }) });
  await settle();
  busy.action(0, '收存').fire('click');
  assert.equal(busy.action(0, '收存').disabled, true);
  busy.action(0, '收存').fire('click');
  finish({ ok: true, status: 'ok' });
  await settle();
  assert.equal(busy.calls.set.length, 1);
});

test('功能尚未啟用或網路失敗：只在這一區顯示可重試的提示，不假裝成功；重試成功後顯示清單', async () => {
  const p = page();
  await settle();
  p.state.reason = 'not_enabled';
  p.inbox.reload();
  await settle();
  assert.match(p.elements.cardInboxStatus.textContent, /還沒有開放/);
  assert.equal(p.elements.cardInboxRetry.hidden, false);
  assert.equal(p.list().length, 0);
  p.state.reason = 'network';
  p.elements.cardInboxRetry.fire('click');
  await settle();
  assert.match(p.elements.cardInboxStatus.textContent, /暫時讀不到/);
  p.state.reason = null;
  p.elements.cardInboxRetry.fire('click');
  await settle();
  assert.equal(p.list().length, 1);
  assert.equal(p.elements.cardInboxRetry.hidden, true);

  const missing = page({ hasCloud: false });
  await settle();
  assert.match(missing.elements.cardInboxStatus.textContent, /還沒有開放/);
  const signedOut = page();
  await settle();
  signedOut.state.reason = 'not_authenticated';
  signedOut.inbox.reload();
  await settle();
  assert.match(signedOut.elements.cardInboxStatus.textContent, /請先登入/);
  assert.equal(signedOut.elements.cardInboxRetry.hidden, true);
});

test('改狀態失敗：顯示可重試說明且不移除項目；這筆已不屬於自己（not_found）就重新讀取', async () => {
  const fail = page({ setResult: { ok: false, status: 'network' } });
  await settle();
  fail.action(0, '收存').fire('click');
  await settle();
  assert.equal(fail.list().length, 1);
  assert.match(fail.elements.cardInboxStatus.textContent, /沒有完成/);
  const gone = page({ setResult: { ok: false, status: 'not_found' } });
  await settle();
  gone.state.lists.inbox = [];
  gone.action(0, '收存').fire('click');
  await settle();
  assert.deepEqual(gone.calls.get, ['inbox', 'inbox']);
  assert.equal(gone.list().length, 0);
});

test('換帳號不殘留：其他分頁登入／登出立刻清空並重讀；晚到的舊回應不會蓋到新帳號的畫面', async () => {
  const p = page();
  await settle();
  assert.equal(p.list().length, 1);
  let releaseOld;
  p.state.pending = () => new Promise(resolve => { releaseOld = resolve; });
  p.winListeners.storage.forEach(fn => fn({}));
  assert.equal(p.list().length, 0, '一換帳號就先清空');
  p.state.pending = null;
  p.state.user = '77777777-7777-4777-8777-777777777777';
  p.state.lists.inbox = [];
  p.inbox.reload();
  await settle();
  releaseOld({ ok: true, items: [item(r1, b, '舊帳號的名片')], userId: a });
  await settle();
  assert.equal(p.list().length, 0, '舊回應被丟掉');
  assert.match(p.elements.cardInboxStatus.textContent, /目前沒有新收到的名片/);
  // 回到分頁時重新讀取最新狀態。
  p.docListeners.visibilitychange.forEach(fn => fn());
  await settle();
  assert.equal(p.calls.get.length, 4);
});

test('分頁：105 筆每頁 8 筆，上下頁頁碼一致；收存後重讀同頁補位，清空最後一頁自動退回；切換分類、換帳號、未登入都回第 1 頁', async () => {
  const many = Array.from({ length: 105 }, (_, n) => item('55555555-5555-4555-8555-' + String(n).padStart(12, '0'), b, '人' + n));
  const p = page({ lists: { inbox: many } });
  await settle();
  assert.equal(p.list().length, 8);
  assert.equal(p.elements.cardInboxPager.hidden, false);
  assert.equal(p.elements.cardInboxPrev.disabled, true);
  p.elements.cardInboxNext.fire('click');
  await settle();
  assert.equal(p.elements.cardInboxPage.textContent, '第 2 頁');
  assert.equal(p.names()[0], '人8');
  // 收存後重讀第 2 頁：後面的人補上來，仍停在第 2 頁並保留提示。
  p.action(0, '收存').fire('click');
  await settle(8);
  assert.deepEqual([p.elements.cardInboxPage.textContent, p.names()[0], p.list().length], ['第 2 頁', '人9', 8]);
  assert.match(p.elements.cardInboxStatus.textContent, /已收存/);
  // 跳到最後一頁（第 14 頁只剩 0 筆 → 實際 104 筆，最後一頁是第 13 頁 8 筆）。
  for (let i = 0; i < 20; i++) { p.elements.cardInboxNext.fire('click'); await settle(); }
  assert.equal(p.elements.cardInboxPage.textContent, '第 13 頁');
  assert.equal(p.elements.cardInboxNext.disabled, true);
  // 最後一頁全部被別處清掉：重試時自動退回上一頁。
  p.state.lists.inbox = p.state.lists.inbox.slice(0, 96);
  p.elements.cardInboxRetry.fire('click');
  await settle(8);
  assert.equal(p.elements.cardInboxPage.textContent, '第 12 頁');
  // 網路失敗後重試保留頁碼。
  p.state.reason = 'network';
  p.inbox.reload();
  await settle();
  assert.equal(p.list().length, 0);
  assert.equal(p.elements.cardInboxPager.hidden, true);
  p.state.reason = null;
  p.elements.cardInboxRetry.fire('click');
  await settle();
  assert.equal(p.elements.cardInboxPage.textContent, '第 12 頁');
  // 切到已收存回第 1 頁。
  p.elements.cardInboxTabSaved.fire('click');
  await settle();
  assert.equal(p.calls.pages.at(-1), 0);
  p.elements.cardInboxTabNew.fire('click');
  await settle();
  p.elements.cardInboxNext.fire('click');
  await settle();
  // 換帳號：讀回來是別人就回第 1 頁重讀。
  p.state.user = '77777777-7777-4777-8777-777777777777';
  p.inbox.reload();
  await settle(8);
  assert.equal(p.calls.pages.at(-1), 0);
  assert.equal(p.elements.cardInboxPage.textContent, '第 1 頁');
  // 未登入：不顯示舊清單、分頁列隱藏。
  p.state.reason = 'not_authenticated';
  p.inbox.reload();
  await settle();
  assert.deepEqual([p.list().length, p.elements.cardInboxPager.hidden], [0, true]);
});

test('少量資料不顯示分頁列；清單限制高度可捲動、空清單不佔空間；有前往通訊錄名單的連結', async () => {
  const p = page();
  await settle();
  assert.equal(p.elements.cardInboxPager.hidden, true);
  assert.match(inboxCss, /#cardInbox ul \{[^}]*max-height: 40vh;[^}]*overflow-y: auto;/);
  assert.match(inboxCss, /#cardInbox ul:empty \{ display: none; \}/);
  assert.match(directoryHtml, /<a class="card-inbox-jump" id="cardInboxJump" href="#directoryResults">/);
  assert.match(directoryHtml, /id="directoryResults"/);
});

test('通訊錄頁：收件匣是獨立小區，放在搜尋結果前；樣式只限 #cardInbox；原本的通訊錄腳本不變', () => {
  const section = directoryHtml.indexOf('<section id="cardInbox"');
  assert.ok(section > directoryHtml.indexOf('<div class="directory-content">'));
  assert.ok(section < directoryHtml.indexOf('<div class="directory-results-header">'));
  assert.match(directoryHtml, /<button type="button" id="cardInboxRetry" class="card-inbox-retry" hidden>/);
  const scripts = [...directoryHtml.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.deepEqual(scripts.slice(-3), ['js/pages/directory/directory-a.js?v=20260922a', 'js/pages/directory/directory-b.js?v=20260922a',
    'js/pages/directory/card-inbox.js?v=20261227c'], '原本的通訊錄腳本不變，收件匣最後載入');
  assert.match(directoryHtml, /cloud\.js\?v=20261227c/);
  for (const rule of inboxCss.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map(r => r.trim()).filter(Boolean)) {
    const selector = rule.slice(0, rule.indexOf('{'));
    assert.match(selector, /#cardInbox/, '樣式只限收件匣：' + selector.trim());
  }
});
