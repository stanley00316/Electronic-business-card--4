import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 收件者在公開名片上：加入 LINE 好友、存通訊錄、回傳我的名片（明確確認＋取消、防錯人、防連點、重試）。
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const publicJs = read('js/pages/card/share-public.js');
const returnJs = read('js/pages/card/card-return.js');
const owner = '11111111-1111-4111-8111-111111111111';
const visitor = '33333333-3333-4333-8333-333333333333';
const other = '44444444-4444-4444-8444-444444444444';
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };

function node(extra = {}) {
  const listeners = {};
  return {
    hidden: false, disabled: false, textContent: '', attrs: {}, children: [], focused: 0, value: '',
    style: { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(0, 0, 0)' },
    parentElement: null, closest: () => null, getClientRects: () => [{ width: 100, height: 20 }],
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return name === 'href' ? (this.href ?? null) : (this.attrs[name] ?? null); },
    removeAttribute(name) { delete this.attrs[name]; if (name === 'href') delete this.href; },
    replaceChildren(...nodes) { this.children = nodes; },
    append(...nodes) { this.children.push(...nodes); },
    querySelectorAll(selector) { return selector === 'button' ? this.children.filter(child => child.tag === 'button') : []; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, event = {}) { (listeners[type] || []).forEach(fn => fn({ target: this, preventDefault() { event.prevented = true; }, ...event })); return event; },
    focus() { this.focused++; },
    ...extra
  };
}

function page({ viewer = visitor, identity, returnResult = { ok: true, status: 'sent' }, lineHref, lead = '', confirmAnswer = true,
  hasCloud = true, en = false } = {}) {
  const calls = { identity: 0, returns: [], navigations: [], confirms: [], leads: 0, vcf: 0 };
  const state = { identity: identity ?? { ok: true, userId: viewer, hasCard: true, hasPublicCard: true, nameZh: '測試乙', nameEn: 'Tester B' },
    returnResult, confirmAnswer, en };
  const ids = ['cardExchangeVisitor', 'visitorTitle', 'visitorAddLine', 'visitorLineNote', 'visitorSaveContact', 'visitorReturnCard',
    'returnHeading', 'returnClose', 'returnBody', 'returnStatus', 'returnActions'];
  const elements = Object.fromEntries(ids.map(id => [id, node()]));
  elements.cardExchangeVisitor.hidden = true;
  const dialog = node({ open: false });
  dialog.showModal = function () { this.open = true; };
  dialog.close = function () { if (!this.open) return; this.open = false; this.fire('close'); };
  elements.cardReturn = dialog;
  elements.vCardDownloadLink = node({ click() { calls.vcf++; } });
  elements.leadName = node({ value: lead });
  const nameField = node({ innerText: '測試甲' });
  let lineLink = lineHref ? node({ href: lineHref }) : null;
  // 假計時器與文件事件：測試可手動「快轉」延遲重檢、觸發淡入結束。
  const timers = [];
  const docListeners = {};
  const context = { userId: owner, card: { user_id: owner, is_visible: true }, pj: {}, nameZh: '測試甲', nameEn: 'Tester A' };
  const location = { search: '?id=' + owner };
  const windowListeners = {};
  const UVACO_CLOUD = {
    getSession: async () => ({ session: viewer ? { user: { id: viewer } } : null }),
    getMyCardReturnIdentity: async () => { calls.identity++; return typeof state.identity === 'function' ? state.identity() : state.identity; },
    returnMyCard: async (recipient, expected) => {
      calls.returns.push([recipient, expected]);
      return typeof state.returnResult === 'function' ? state.returnResult() : state.returnResult;
    }
  };
  const window = {
    location: { set href(value) { calls.navigations.push(value); } },
    confirm: message => { calls.confirms.push(message); return state.confirmAnswer; },
    addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
    UVACO_CLOUD: hasCloud ? UVACO_CLOUD : undefined
  };
  const document = {
    activeElement: elements.visitorReturnCard,
    body: { classList: { contains: name => name === 'lang-en' && state.en } },
    getElementById: id => elements[id] || null,
    querySelector: selector => selector === '#previewCard > #viewerNameZh' || selector === '#previewCard > #viewerNameEn' ? nameField : null,
    querySelectorAll: selector => selector === '#viewerContacts a[data-contact-type="line"]' && lineLink ? [lineLink] : [],
    createElement: tag => node({ tag }),
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); }
  };
  const sandbox = {
    window, document, location, URL, URLSearchParams, Promise, getComputedStyle: n => n.style || {},
    setTimeout: (fn, ms) => timers.push({ fn, ms, done: false }),
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].done = true; },
    __uvacoPublicCardContext: context, UVACO_CLOUD: hasCloud ? UVACO_CLOUD : undefined,
    openLeadModal: () => { calls.leads++; }
  };
  vm.createContext(sandbox);
  vm.runInContext([publicJs, returnJs].join('\n').replace(/^const (cardSharePublic|cardReturnFlow) =/gm, 'var $1 ='), sandbox);
  const flow = sandbox.cardReturnFlow;
  const p = {
    flow, elements, dialog, calls, state, context, location, windowListeners, timers,
    setLine(href) { lineLink = href ? node({ href }) : null; },
    runTimers() { let n = 0; for (const t of timers) if (!t.done) { t.done = true; t.fn(); n++; } return n; },
    fireDoc(type) { (docListeners[type] || []).forEach(fn => fn({})); },
    texts: () => elements.returnBody.children.map(child => child.textContent).join('\n'),
    buttons: () => elements.returnActions.children,
    button: label => elements.returnActions.children.find(child => child.textContent === label),
    async openReturn() { elements.visitorReturnCard.fire('click'); await settle(); return p; }
  };
  return p;
}

test('訪客看到「與名片主人交換」；名片主人看自己的名片不顯示；未公開名片不顯示', async () => {
  const guest = page();
  await guest.flow.ready();
  assert.equal(guest.elements.cardExchangeVisitor.hidden, false);
  assert.equal(guest.elements.visitorReturnCard.textContent, '回傳我的名片');
  const self = page({ viewer: owner });
  await self.flow.ready();
  assert.equal(self.elements.cardExchangeVisitor.hidden, true);
  const hidden = page();
  hidden.context.card.is_visible = false;
  await hidden.flow.ready();
  assert.equal(hidden.elements.cardExchangeVisitor.hidden, true);
});

test('加入 LINE 好友：只有合格的個人 LINE 連結才顯示，網址整理成乾淨的 line.me 加友網址；官方或假網域不顯示', async () => {
  const ok = page({ lineHref: 'https://line.me/R/ti/p/~owner_line' });
  await ok.flow.ready();
  assert.equal(ok.elements.visitorAddLine.hidden, false);
  assert.equal(ok.elements.visitorAddLine.href, 'https://line.me/ti/p/~owner_line');
  assert.match(ok.elements.visitorLineNote.textContent, /不代表雙方已互加/);
  for (const href of ['https://line.me/R/ti/p/@official', 'https://line.me.evil.test/ti/p/abc', 'http://line.me/ti/p/abc', 'javascript:alert(1)']) {
    const bad = page({ lineHref: href });
    await bad.flow.ready();
    assert.equal(bad.elements.visitorAddLine.hidden, true, href);
    assert.equal(bad.elements.visitorAddLine.href, undefined);
  }
  // 點擊時再核對：名片之後被隱藏就攔下，不交給 LINE。
  ok.context.card.is_visible = false;
  const event = ok.elements.visitorAddLine.fire('click');
  assert.equal(event.prevented, true);
  assert.equal(ok.elements.visitorAddLine.hidden, true);
});

test('初始載入時 LINE 連結尚未可見、淡入後才出現：有上限的延遲重檢或淡入結束會顯示，焦點不動、不重畫整組', async () => {
  const p = page();
  await p.flow.ready();
  assert.deepEqual([p.elements.visitorAddLine.hidden, p.elements.visitorAddLine.getAttribute('href')], [true, null], '一開始還沒有連結');
  assert.equal(p.timers.length, 5, '只排固定 5 次延遲重檢');
  const titleBefore = p.elements.visitorTitle.textContent;
  p.setLine('https://line.me/ti/p/QA_fakeOnly');
  p.fireDoc('animationend');
  assert.equal(p.elements.visitorAddLine.hidden, false, '淡入結束後顯示');
  assert.equal(p.elements.visitorAddLine.getAttribute('href'), 'https://line.me/ti/p/QA_fakeOnly');
  assert.equal(p.elements.visitorLineNote.hidden, false);
  assert.equal(p.elements.visitorAddLine.focused + p.elements.visitorReturnCard.focused, 0, '不搶焦點');
  assert.equal(p.elements.visitorTitle.textContent, titleBefore);
  // 只靠延遲重檢也會顯示；跑完就停，不再排新的計時。
  const q = page();
  await q.flow.ready();
  q.setLine('https://line.me/ti/p/QA_fakeOnly');
  assert.equal(q.runTimers(), 5);
  assert.equal(q.elements.visitorAddLine.hidden, false, '延遲重檢後顯示');
  assert.equal(q.runTimers(), 0, '沒有無限輪詢');
});

test('持續沒有合格連結、名片主人、換成別張名片時：延遲重檢與淡入事件都不會顯示 LINE 鈕', async () => {
  const p = page();
  await p.flow.ready();
  p.runTimers();
  for (let i = 0; i < 20; i++) p.fireDoc('transitionend');
  assert.deepEqual([p.elements.visitorAddLine.hidden, p.elements.visitorAddLine.getAttribute('href')], [true, null], '一直沒有就維持隱藏');
  const bad = page();
  await bad.flow.ready();
  bad.setLine('https://line.me/R/ti/p/@official');
  bad.runTimers();
  assert.equal(bad.elements.visitorAddLine.hidden, true, '官方帳號仍不顯示（條件不放寬）');
  const self = page({ viewer: owner });
  await self.flow.ready();
  assert.equal(self.timers.length, 0, '名片主人不排重檢');
  self.setLine('https://line.me/ti/p/QA_fakeOnly');
  self.fireDoc('animationend');
  assert.equal(self.elements.visitorAddLine.hidden, true);
  const moved = page();
  await moved.flow.ready();
  moved.location.search = '?id=' + other;
  moved.setLine('https://line.me/ti/p/QA_fakeOnly');
  moved.runTimers();
  moved.fireDoc('animationend');
  assert.equal(moved.elements.visitorAddLine.hidden, true, '舊名片的重檢不作用在別張');
});

test('存至手機通訊錄沿用原本的「加入通訊錄」流程', async () => {
  const p = page();
  await p.flow.ready();
  p.elements.visitorSaveContact.fire('click');
  assert.equal(p.calls.vcf, 1);
});

test('回傳前一定先顯示「將誰的公開名片回傳給誰」，按取消就關閉、完全不送出', async () => {
  const p = await page().openReturn();
  assert.equal(p.dialog.open, true);
  assert.match(p.texts(), /將「測試乙」的公開名片回傳給「測試甲」？/);
  assert.match(p.texts(), /不會加入群組/);
  assert.ok(p.button('確認回傳'));
  p.button('取消').fire('click');
  assert.equal(p.dialog.open, false);
  assert.deepEqual(p.calls.returns, []);
  assert.equal(p.elements.visitorReturnCard.focused, 1, '關閉後焦點回到原按鈕');
});

test('確認回傳：收件人是這張名片主人、寄件人核對是確認當下的帳號；連點只送一次；成功顯示完成', async () => {
  let finish;
  const p = await page({ returnResult: () => new Promise(resolve => { finish = resolve; }) }).openReturn();
  const confirm = p.button('確認回傳');
  confirm.fire('click');
  confirm.fire('click');
  assert.deepEqual(p.calls.returns, [[owner, visitor]]);
  assert.ok(p.buttons().every(button => button.disabled), '送出中按鈕都停用');
  finish({ ok: true, status: 'sent' });
  await settle();
  assert.match(p.texts(), /已把你的名片回傳給對方/);
  assert.equal(p.calls.returns.length, 1);
});

test('未登入：提供登入（回到本名片）與自願的「留下資料」說明，不送出；有未送出的留下資料先詢問', async () => {
  const p = await page({ identity: { ok: false, reason: 'not_authenticated' } }).openReturn();
  assert.match(p.texts(), /請先登入並建立自己的公開名片/);
  assert.match(p.texts(), /不會自動送出任何資料/);
  assert.equal(p.button('確認回傳'), undefined);
  p.button('登入').fire('click');
  assert.deepEqual(p.calls.navigations, ['auth.html?next=' + encodeURIComponent('card.html?id=' + owner)]);
  assert.deepEqual(p.calls.returns, []);

  const draft = await page({ identity: { ok: false, reason: 'not_authenticated' }, lead: '測試資料', confirmAnswer: false }).openReturn();
  draft.button('登入').fire('click');
  assert.equal(draft.calls.confirms.length, 1);
  assert.deepEqual(draft.calls.navigations, [], '使用者不同意就不離開，草稿保留');

  const lead = await page({ identity: { ok: false, reason: 'not_authenticated' } }).openReturn();
  lead.button('改用「留下資料」').fire('click');
  assert.equal(lead.calls.leads, 1);
  assert.equal(lead.dialog.open, false);
});

test('沒有名片或名片未公開：提供建立／編輯名片，不能回傳；看自己的名片時說明不能回傳給自己', async () => {
  const none = await page({ identity: { ok: true, userId: visitor, hasCard: false, hasPublicCard: false } }).openReturn();
  assert.match(none.texts(), /你還沒有自己的名片/);
  none.button('建立我的名片').fire('click');
  assert.deepEqual(none.calls.navigations, ['edit.html?mode=onboarding&next=' + encodeURIComponent('card.html?id=' + owner)]);
  const hidden = await page({ identity: { ok: true, userId: visitor, hasCard: true, hasPublicCard: false } }).openReturn();
  assert.match(hidden.texts(), /你的名片目前沒有公開/);
  assert.ok(hidden.button('前往編輯名片'));
  const self = await page({ identity: { ok: true, userId: owner, hasCard: true, hasPublicCard: true, nameZh: '測試甲' } }).openReturn();
  assert.match(self.texts(), /不能回傳給自己/);
  assert.equal(self.button('確認回傳'), undefined);
  for (const p of [none, hidden, self]) assert.deepEqual(p.calls.returns, []);
});

test('確認期間換了帳號：資料庫回 account_changed 時重新確認身分並提示，不會用新帳號直接送出', async () => {
  let who = visitor;
  const p = await page({
    identity: () => ({ ok: true, userId: who, hasCard: true, hasPublicCard: true, nameZh: who === visitor ? '測試乙' : '測試丙' }),
    returnResult: { ok: false, status: 'account_changed' }
  }).openReturn();
  who = other;
  p.button('確認回傳').fire('click');
  await settle(6);
  assert.equal(p.calls.returns.length, 1);
  assert.equal(p.calls.identity, 2, '重新確認身分');
  assert.match(p.texts(), /將「測試丙」的公開名片回傳給「測試甲」？/, '換成新帳號的名字，需再按一次確認');
  assert.match(p.elements.returnStatus.textContent, /登入帳號已變更/);
});

test('其他分頁登入或登出：確認視窗開著就重新確認身分', async () => {
  const p = await page().openReturn();
  p.windowListeners.storage.forEach(fn => fn({}));
  await settle();
  assert.equal(p.calls.identity, 2);
});

test('網路失敗、功能尚未啟用、限頻：顯示原因與重試，不假裝成功；重試成功才顯示完成', async () => {
  const p = await page({ returnResult: { ok: false, status: 'network' } }).openReturn();
  p.button('確認回傳').fire('click');
  await settle();
  assert.match(p.texts(), /沒有完成回傳/);
  assert.doesNotMatch(p.texts(), /已把你的名片回傳/);
  p.state.returnResult = { ok: true, status: 'already_sent' };
  p.button('重試').fire('click');
  await settle();
  assert.match(p.texts(), /你今天已回傳過/);
  assert.equal(p.calls.returns.length, 2);

  for (const status of ['not_enabled', 'rate_limited']) {
    const q = await page({ returnResult: { ok: false, status } }).openReturn();
    q.button('確認回傳').fire('click');
    await settle();
    assert.ok(q.button('重試'), status);
  }
  const unavailable = await page({ returnResult: { ok: false, status: 'recipient_unavailable' } }).openReturn();
  unavailable.button('確認回傳').fire('click');
  await settle();
  assert.match(unavailable.texts(), /無法接收回傳/);
  assert.equal(unavailable.button('重試'), undefined);

  const offline = await page({ hasCloud: false }).openReturn();
  assert.match(offline.texts(), /還沒有開放/);
  assert.ok(offline.button('重試'));
  const failing = await page({ identity: { ok: false, reason: 'network' } }).openReturn();
  assert.match(failing.texts(), /暫時無法確認/);
});

test('確認前名片已換成別張或被隱藏：直接關閉，不送出', async () => {
  const p = await page().openReturn();
  p.context.card.is_visible = false;
  p.button('確認回傳').fire('click');
  await settle();
  assert.equal(p.dialog.open, false);
  assert.deepEqual(p.calls.returns, []);
});

test('關閉後才回來的結果不會蓋到畫面；名字含 HTML 也只當文字；原始碼不使用 innerHTML、不寫留下資料或通訊錄', async () => {
  let finish;
  const p = page({ identity: () => new Promise(resolve => { finish = resolve; }) });
  await p.openReturn();
  p.dialog.close();
  finish({ ok: true, userId: visitor, hasCard: true, hasPublicCard: true, nameZh: '<img src=x onerror=alert(1)>' });
  await settle();
  assert.doesNotMatch(p.texts(), /將「/);
  const html = await page({ identity: { ok: true, userId: visitor, hasCard: true, hasPublicCard: true, nameZh: '<b>測試</b>' } }).openReturn();
  assert.match(html.texts(), /將「<b>測試<\/b>」/, '用 textContent 原樣顯示，不會變成 HTML');
  assert.doesNotMatch(returnJs, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.doesNotMatch(returnJs, /submitLeadInquiry|directory_contacts|addMyContact/, '不寫留下資料或他人通訊錄');
});

test('確認回傳：上方畫本人藍金小卡（只放本人已公開資料、平台小字），附「查看自己的公開名片」與留下資料差異說明', async () => {
  const p = await page({ identity: { ok: true, userId: visitor, hasCard: true, hasPublicCard: true,
    nameZh: '測試乙', titleZh: '', companyZh: '乙公司' } }).openReturn();
  const [art, link] = p.elements.returnBody.children;
  assert.equal(art.className, 'exchange-art return-art');
  const parts = art.children.map(child => child.className + '=' + child.textContent);
  assert.deepEqual(parts, ['exchange-star=✦', 'exchange-platform=平台由曜鼎科技提供', 'exchange-name=測試乙', 'exchange-company=乙公司'],
    '沒有職稱就省略；不含名片主人（收件人）的資料');
  assert.equal(link.href, 'card.html?id=' + visitor);
  assert.equal(link.target, '_blank');
  assert.equal(link.textContent, '查看自己的公開名片');
  assert.match(p.texts(), /只會出現在對方自己的「收到的名片」收件匣/);
  assert.match(p.texts(), /「留下資料」是另一個功能：你填寫的內容會送到名片主人的管理後台/);
});

test('本人姓名空白或被隱藏時保守顯示「電子名片」，不顯示內部舊姓名', async () => {
  const p = await page({ identity: { ok: true, userId: visitor, hasCard: true, hasPublicCard: true, nameZh: '', nameEn: 'Tester B' } }).openReturn();
  assert.equal(p.elements.returnBody.children[0].children[2].textContent, '電子名片', '不借英文名');
  assert.match(p.texts(), /將你的電子名片回傳給/);
  assert.doesNotMatch(p.texts(), /Tester B/);
});

test('訪客三鈕出現時只隱藏舊版重複的「加入通訊錄」，仍沿用它的點擊；名片主人看自己時恢復原樣', async () => {
  const guest = page();
  guest.elements.vCardDownloadLink.style.display = 'inline-flex';
  await guest.flow.ready();
  assert.equal(guest.elements.vCardDownloadLink.style.display, 'none');
  guest.elements.visitorSaveContact.fire('click');
  assert.equal(guest.calls.vcf, 1);
  const self = page({ viewer: owner });
  await self.flow.ready();
  assert.equal(self.elements.vCardDownloadLink.style.display, 'block', '名片主人不受影響');
});

test('缺 share-public.js 時乾淨回 null，不丟出錯誤', () => {
  const sandbox = { document: { getElementById: () => null }, window: {} };
  vm.createContext(sandbox);
  vm.runInContext(returnJs.replace(/^const cardReturnFlow =/m, 'var cardReturnFlow ='), sandbox);
  assert.equal(sandbox.cardReturnFlow, null);
});
