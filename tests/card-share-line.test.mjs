import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 交換名片面板：分享名片 → 面板（藍金預覽、本機 QR、LINE 好友碼、手動選用的手機分享與複製）。
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const publicJs = read('js/pages/card/share-public.js');
const panelJs = read('js/pages/card/share.js');
const source = [publicJs, panelJs].join('\n');
const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
const PLATFORM = '平台由曜鼎科技提供';
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };

// 模擬名片上一行公開文字；style 可改成隱藏、透明等情況。text 可傳函式，跟著名片資料變。
function field(text, style = {}) {
  const node = {
    children: [], style: { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(255, 255, 255)', ...style },
    parentElement: null, closest: () => null, getAttribute: () => null,
    getClientRects: () => [{ width: 120, height: 24 }]
  };
  let value = text;
  Object.defineProperty(node, 'innerText', { get: () => typeof value === 'function' ? value() : value, set: v => { value = v; } });
  return node;
}

function element(extra = {}) {
  const listeners = {};
  return {
    hidden: false, disabled: false, textContent: '', value: '', attrs: {}, focused: 0, selected: 0, children: [],
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] ?? null; },
    removeAttribute(name) { delete this.attrs[name]; },
    focus() { this.focused++; }, select() { this.selected++; },
    replaceChildren(...nodes) { this.children = nodes; },
    querySelector() { return null; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, event = {}) { (listeners[type] || []).forEach(fn => fn({ target: this, preventDefault() {}, ...event })); },
    ...extra
  };
}

function dialogElement() {
  const dialog = element({ open: false });
  dialog.showModal = function () { this.open = true; };
  dialog.close = function () { if (!this.open) return; this.open = false; this.fire('close'); };
  return dialog;
}

// 模擬整個名片頁：所有外部出口（手機分享、剪貼簿、LINE、QR 元件、跳窗、換頁）都換成記錄器，不真的連線。
function page({ id = a, search, en = false, context: patch = {}, share = 'success', canShare, clipboard = 'ok',
  execCommand = false, lineLinks = [], qr = 'ok', lead = '', confirmAnswer = true, omit = '' } = {}) {
  const calls = { shares: [], copied: [], exec: 0, qr: [], scripts: [], confirms: [], leaks: [], replaced: [] };
  const state = { en, share, clipboard, execCommand, qr, confirmAnswer };
  const ids = ['openCardShare', 'exchangeHeading', 'exchangeClose', 'exchangePlatform', 'exchangeName', 'exchangeTitle',
    'exchangeCompany', 'exchangeShowCard', 'exchangeShowLine', 'exchangeQr', 'exchangeQrCaption', 'exchangeQrRetry',
    'exchangeDownload', 'exchangeNative', 'exchangeStatus', 'cardShareFallback', 'copyCardLink', 'cardLinkText'];
  const elements = Object.fromEntries(ids.map(key => [key, element()]));
  elements.cardExchange = dialogElement();
  elements.openCardShare.disabled = true;
  elements.cardShareFallback.hidden = true;
  elements.leadName = element({ value: lead });
  const location = { pathname: '/card.html', search: search ?? '?id=' + id };
  const context = {
    userId: id, card: { user_id: id.toLowerCase(), is_visible: true }, pj: {},
    nameZh: '測試甲', titleZh: '業務經理', companyZh: '星河測試',
    nameEn: 'Tester A', titleEn: 'Sales Manager', companyEn: 'Wave Test', ...patch
  };
  const fields = {};
  for (const suffix of ['Zh', 'En']) {
    fields['#previewCard > #viewerName' + suffix] = field(() => context['name' + suffix] || '-');
    fields['#previewCard > #viewerTitle' + suffix] = field(() => context['title' + suffix] || '');
    fields['#previewCard #viewerCompanyStrong' + suffix] = field(() => context['company' + suffix] || '-');
  }
  const setLang = english => {
    state.en = english;
    for (const suffix of ['Zh', 'En']) {
      const shown = (suffix === 'En') === english;
      for (const key of ['#previewCard > #viewerName', '#previewCard > #viewerTitle', '#previewCard #viewerCompanyStrong']) {
        fields[key + suffix].style.display = shown ? 'block' : 'none';
      }
    }
  };
  setLang(en);
  const links = lineLinks.map(link => typeof link === 'string' ? { href: link } : link).map(link => ({
    ...field('LINE', link.style || {}), getAttribute: name => name === 'href' ? link.href : null
  }));
  const window = { confirm: message => { calls.confirms.push(message); return state.confirmAnswer; } };
  const navigator = {
    share(data) {
      calls.shares.push(data);
      const mode = typeof state.share === 'function' ? state.share(data) : state.share;
      if (mode === 'success') return Promise.resolve();
      if (mode instanceof Promise) return mode;
      if (mode === 'throw') throw new TypeError('同步錯誤');
      const error = new Error(mode);
      error.name = mode;
      return Promise.reject(error);
    },
    clipboard: { async writeText(text) { if (state.clipboard !== 'ok') throw new Error('拒絕'); calls.copied.push(text); } }
  };
  if (canShare !== undefined) navigator.canShare = () => { if (canShare === 'throw') throw new Error('x'); return canShare; };
  const leak = name => () => { calls.leaks.push(name); };
  const document = {
    activeElement: elements.openCardShare,
    body: { classList: { contains: name => name === 'lang-en' && state.en }, appendChild() {} },
    getElementById: key => elements[key] || null,
    querySelector: selector => fields[selector] || null,
    querySelectorAll: selector => selector === '#viewerContacts a[data-contact-type="line"]' ? links : [],
    createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() {}, click: leak('download-click') }),
    execCommand() { calls.exec++; return state.execCommand; },
    // 任何外部元件下載都只記錄、當作失敗，確認分享面板完全不會去載 LINE 元件。
    head: { appendChild(script) {
      calls.scripts.push(script.src);
      if (typeof script.onerror === 'function') script.onerror();
    } }
  };
  class QRCode {
    constructor(container, options) { calls.qr.push(options.text); container.replaceChildren({ kind: 'qr', text: options.text }); }
  }
  QRCode.CorrectLevel = { M: 0, H: 2 };
  const sandbox = {
    document, location, navigator, window, URLSearchParams, URL, Promise, setTimeout, clearTimeout,
    getComputedStyle: node => node.style || {}, QRCode,
    loadQRCodeScript: () => {
      const mode = typeof state.qr === 'function' ? state.qr() : state.qr;
      return mode === 'ok' ? Promise.resolve() : mode instanceof Promise ? mode : Promise.reject(new Error('QR'));
    },
    __uvacoPublicCardContext: context,
    alert: leak('alert'), prompt: leak('prompt'),
    history: { replaceState(_, unused, path) {
      calls.replaced.push(path);
      const index = path.indexOf('?');
      location.search = index >= 0 ? path.slice(index) : '';
    } }
  };
  vm.createContext(sandbox);
  // 測試環境裡把頂層 const 換成 var，才能從外面拿到兩個模組。
  // omit：模擬網路沒載到 share-public.js（'public'）。
  const loaded = omit === 'public' ? panelJs : source;
  vm.runInContext(loaded.replace(/^const (cardSharePublic|cardShareFlow) =/gm, 'var $1 ='), sandbox);
  const flow = sandbox.cardShareFlow;
  const p = {
    flow, sandbox, elements, context, calls, state, location, navigator, window, fields, setLang,
    ready() { flow.ready(); return p; },
    open() { elements.openCardShare.onclick(); return p; },
    native() { return elements.exchangeNative.onclick(); },
    copy() { return elements.copyCardLink.onclick(); },
    preview() {
      const e = elements;
      return { platform: e.exchangePlatform.textContent, name: e.exchangeName.textContent,
        title: e.exchangeTitle.hidden ? '' : e.exchangeTitle.textContent,
        company: e.exchangeCompany.hidden ? '' : e.exchangeCompany.textContent };
    }
  };
  return p;
}

test('兩位主人、兩種語言：按分享名片打開交換面板，不自動叫出手機分享、不下載 LINE，QR 是各自乾淨網址', async () => {
  for (const [id, en, expected] of [
    [a, false, { name: '測試甲', title: '業務經理', company: '星河測試' }],
    [b, true, { name: 'Tester A', title: 'Sales Manager', company: 'Wave Test' }]
  ]) {
    const p = page({ id, en }).ready();
    assert.equal(p.elements.openCardShare.disabled, false);
    p.open();
    await settle();
    assert.equal(p.elements.cardExchange.open, true);
    assert.deepEqual(p.preview(), { platform: PLATFORM, ...expected });
    assert.equal(p.elements.exchangeHeading.textContent, en ? 'Exchange cards' : '交換名片');
    assert.deepEqual(p.calls.qr, [endpoint + '?id=' + id], '本機產生 QR，內容是乾淨的公開名片網址');
    assert.equal(p.calls.shares.length, 0, '打開面板不會自動叫出手機分享');
    assert.equal(p.calls.scripts.length, 0, '打開面板不下載 LINE 元件');
    assert.equal(p.elements.exchangeDownload.disabled, false, 'QR 好了才可下載');
    assert.deepEqual(p.calls.leaks, []);
  }
});

test('網址去掉所有額外參數、#、openExternalBrowser，大寫編號轉成小寫；QR 與手機分享網址一致', async () => {
  const lower = 'abcdef12-3456-4abc-9def-0123456789ab';
  const upper = lower.toUpperCase();
  const p = page({ id: upper, search: '?id=' + upper + '&openExternalBrowser=1&utm_source=line&nfc=x' }).ready();
  p.open();
  await settle();
  assert.deepEqual(p.calls.qr, [endpoint + '?id=' + lower]);
  await p.native();
  assert.deepEqual(p.calls.shares.map(data => data.url), [endpoint + '?id=' + lower]);
});

test('未公開、管理員停用、草稿、私人預覽、編號錯誤或網址不符：按鈕停用，按了也不開面板', () => {
  const cases = [
    { context: { card: { user_id: a, is_visible: false } } }, { context: { card: { user_id: a } } },
    { context: { card: { user_id: a, is_visible: true, admin_disabled: true } } },
    { context: { card: { user_id: a, is_visible: true, is_draft: true } } }, { context: { pj: { status: 'draft' } } },
    { context: { pj: { isDraft: true } } }, { context: { card: { user_id: b, is_visible: true } } }, { context: { card: null } },
    { context: { userId: 'abc' }, search: '?id=abc' }, { search: '?id=' + b }, { search: '?id=' + a + '&id=' + b },
    { search: '?id=' + a + '&contact=x' }, { search: '?id=' + a + '&draft=1' }, { search: '?id=' + a + '&preview=1' }, { search: '' }
  ];
  for (const options of cases) {
    const p = page(options).ready();
    assert.equal(p.elements.openCardShare.disabled, true, JSON.stringify(options));
    p.open();
    assert.equal(p.elements.cardExchange.open, false, JSON.stringify(options));
    assert.equal(p.calls.qr.length + p.calls.shares.length, 0);
  }
});

test('NFC 入口：換成名片編號後才可分享，QR 是同一張名片', async () => {
  const p = page({ search: '?nfc=card-001' }).ready();
  assert.equal(p.elements.openCardShare.disabled, true);
  p.location.search = '?id=' + a;
  p.ready().open();
  await settle();
  assert.deepEqual(p.calls.qr, [endpoint + '?id=' + a]);
});

test('只有合格的本人個人 LINE 加友連結才出現「LINE 好友碼」；切換後 QR 是整理過的 LINE 網址', async () => {
  const ok = page({ lineLinks: ['https://line.me/R/ti/p/~tester_a?from=x#y'] }).ready().open();
  await settle();
  assert.equal(ok.elements.exchangeShowLine.hidden, false);
  ok.elements.exchangeShowLine.onclick();
  await settle();
  assert.deepEqual(ok.calls.qr, [endpoint + '?id=' + a, 'https://line.me/ti/p/~tester_a']);
  assert.equal(ok.elements.exchangeShowLine.attrs['aria-pressed'], 'true');
  ok.elements.exchangeShowCard.onclick();
  await settle();
  assert.equal(ok.calls.qr.at(-1), endpoint + '?id=' + a, '切回名片 QR');

  const bad = ['https://line.me/R/ti/p/@official', 'https://line.me/R/ti/p/%40official', 'http://line.me/ti/p/abcd',
    'https://line.me.evil.test/ti/p/abcd', 'https://evil.test/line.me/ti/p/abcd', 'javascript:alert(1)',
    'https://user:pw@line.me/ti/p/abcd', 'https://line.me:8443/ti/p/abcd', 'https://line.me/ti/g/abcd',
    'https://line.me/ti/p/ab%3Cscript%3E', 'data:text/html,x', 'https://LINE.ME.evil/ti/p/abcd',
    { href: 'https://line.me/ti/p/hidden_one', style: { display: 'none' } },
    { href: 'https://line.me/ti/p/clear_one', style: { opacity: '0' } }];
  for (const link of bad) {
    const p = page({ lineLinks: [link] }).ready().open();
    await settle();
    assert.equal(p.elements.exchangeShowLine.hidden, true, JSON.stringify(link));
    p.elements.exchangeShowLine.onclick();
    await settle();
    assert.deepEqual(p.calls.qr, [endpoint + '?id=' + a], '不合格就不產生 LINE QR');
  }
});

test('QR 元件載入失敗：顯示可重試說明與按鈕，其他功能照常；重試成功才可下載', async () => {
  const p = page({ qr: 'fail' }).ready().open();
  await settle();
  assert.equal(p.elements.exchangeQrRetry.hidden, false);
  assert.match(p.elements.exchangeStatus.textContent, /QR Code 載入失敗/);
  assert.equal(p.elements.exchangeDownload.disabled, true);
  assert.equal(p.elements.exchangeNative.disabled, false, '手機分享仍可用');
  p.state.qr = 'ok';
  p.elements.exchangeQrRetry.onclick();
  await settle();
  assert.deepEqual(p.calls.qr, [endpoint + '?id=' + a]);
  assert.equal(p.elements.exchangeQrRetry.hidden, true);
  assert.equal(p.elements.exchangeDownload.disabled, false);
});

test('防舊畫面殘留：QR 還在載入時關閉面板，晚到的結果不畫上去；重新打開才畫最新的', async () => {
  let release;
  const p = page({ qr: () => new Promise(resolve => { release = resolve; }) }).ready().open();
  p.elements.exchangeClose.onclick();
  release();
  await settle();
  assert.deepEqual(p.calls.qr, [], '關閉後不畫');
  p.state.qr = 'ok';
  p.open();
  await settle();
  assert.deepEqual(p.calls.qr, [endpoint + '?id=' + a]);
});

test('關閉面板（× 或鍵盤 Esc 觸發的 close）會把焦點還給「分享名片」按鈕並清空 QR', async () => {
  const p = page().ready().open();
  await settle();
  p.elements.cardExchange.close();
  assert.equal(p.elements.openCardShare.focused, 1);
  assert.deepEqual(p.elements.exchangeQr.children, []);
  p.open();
  await settle();
  p.elements.exchangeClose.onclick();
  assert.equal(p.elements.openCardShare.focused, 2);
});

test('「用其他 App 分享連結」是手動選用：按下當下只帶一個乾淨網址叫出手機分享；防連點', async () => {
  let finish;
  const p = page({ share: () => new Promise(resolve => { finish = resolve; }) }).ready().open();
  await settle();
  p.native();
  p.native();
  assert.equal(p.calls.shares.length, 1);
  assert.deepEqual(Object.keys(p.calls.shares[0]), ['url']);
  assert.equal(p.calls.shares[0].url, endpoint + '?id=' + a);
  assert.equal(p.elements.exchangeNative.attrs['aria-busy'], 'true');
  finish();
  await settle();
  assert.equal(p.elements.exchangeNative.disabled, false);
  assert.deepEqual(p.calls.copied, [], '不自動複製');
});

test('手機分享取消：安靜結束不顯示訊息、不出現複製；錯誤或不支援才提供「複製名片連結」，不自動複製', async () => {
  const cancel = page({ share: 'AbortError' }).ready().open();
  await settle();
  cancel.native();
  await settle();
  assert.equal(cancel.elements.exchangeStatus.textContent, '');
  assert.equal(cancel.elements.cardShareFallback.hidden, true);
  for (const share of ['NotAllowedError', 'DataError', 'throw']) {
    for (const en of [false, true]) {
      const p = page({ share, en }).ready().open();
      await settle();
      p.native();
      await settle();
      assert.equal(p.elements.cardShareFallback.hidden, false, share);
      assert.match(p.elements.exchangeStatus.textContent, en ? /Sharing did not finish/ : /分享沒有完成/);
      assert.deepEqual(p.calls.copied, []);
      assert.deepEqual(p.calls.leaks, []);
    }
  }
  const none = page().ready().open();
  delete none.navigator.share;
  await settle();
  none.native();
  assert.equal(none.calls.shares.length, 0);
  assert.match(none.elements.exchangeStatus.textContent, /無法直接分享/);
  for (const canShare of [false, 'throw']) {
    const q = page({ canShare }).ready().open();
    await settle();
    q.native();
    assert.equal(q.calls.shares.length, 0);
    assert.equal(q.elements.cardShareFallback.hidden, false);
  }
});

test('複製：按了才複製乾淨網址；剪貼簿被拒改用舊方法，再不行就顯示連結手動複製；防連點', async () => {
  const p = page({ share: 'NotAllowedError' }).ready().open();
  await settle();
  p.native();
  await settle();
  await p.copy();
  assert.deepEqual(p.calls.copied, [endpoint + '?id=' + a]);
  assert.equal(p.elements.exchangeStatus.textContent, '已複製名片連結。');

  const backup = page({ clipboard: 'deny', execCommand: true, en: true }).ready().open();
  await settle();
  await backup.copy();
  assert.equal(backup.calls.exec, 1);
  assert.equal(backup.elements.exchangeStatus.textContent, 'Card link copied.');

  const manual = page({ clipboard: 'deny' }).ready().open();
  await settle();
  await manual.copy();
  assert.equal(manual.elements.cardLinkText.hidden, false);
  assert.equal(manual.elements.cardLinkText.value, endpoint + '?id=' + a);
  assert.match(manual.elements.exchangeStatus.textContent, /長按下方連結/);

  let release;
  const slow = page().ready().open();
  await settle();
  slow.navigator.clipboard.writeText = text => new Promise(resolve => { release = () => { slow.calls.copied.push(text); resolve(); }; });
  const first = slow.copy();
  await slow.copy();
  release();
  await first;
  assert.equal(slow.calls.copied.length, 1);
});

test('面板開著時名片被隱藏或停用：分享、複製都不執行，面板關閉並停用按鈕', async () => {
  for (const action of ['native', 'copy']) {
    const p = page().ready().open();
    await settle();
    p.context.card.is_visible = false;
    await p[action]();
    await settle();
    assert.equal(p.calls.shares.length + p.calls.copied.length + p.calls.scripts.length, 0, action);
    assert.equal(p.elements.cardExchange.open, false);
    assert.equal(p.elements.openCardShare.disabled, true);
  }
});

test('藍金預覽：右上只放平台小字，平台字絕不當公司', async () => {
  for (const en of [false, true]) {
    const p = page({ en }).ready().open();
    await settle();
    const preview = p.preview();
    assert.equal(preview.platform, PLATFORM);
    assert.notEqual(preview.company, PLATFORM, '平台字絕不當公司');
  }
});

test('沒有職稱或公司就整行省略；公開資料被隱藏、透明、含網址或佔位字時不帶入；姓名隱藏改顯示「電子名片」', async () => {
  const empty = page({ context: { titleZh: '', companyZh: '' } }).ready().open();
  await settle();
  assert.deepEqual(empty.preview(), { platform: PLATFORM, name: '測試甲', title: '', company: '' });
  assert.equal(empty.elements.exchangeTitle.hidden, true);
  assert.equal(empty.elements.exchangeCompany.hidden, true);

  const hidden = page().ready();
  hidden.fields['#previewCard > #viewerTitleZh'].style.display = 'none';
  hidden.fields['#previewCard #viewerCompanyStrongZh'].style.color = 'rgba(255, 0, 0, 0)';
  hidden.fields['#previewCard > #viewerNameZh'].style.visibility = 'hidden';
  hidden.open();
  await settle();
  assert.deepEqual(hidden.preview(), { platform: PLATFORM, name: '電子名片', title: '', company: '' });

  for (const companyZh of ['www.evil.test', '公司.tw', '192.0.2.1/path', '（未設定）', '-']) {
    const p = page({ context: { companyZh } }).ready().open();
    await settle();
    assert.equal(p.preview().company, '', companyZh);
  }
});

test('舊格式公司欄：只接受同語言「公司名稱」標籤後與正式名稱完全相同的可見文字，正式名稱不直接帶入', async () => {
  const p = page({ context: { companyZh: '', pj: { companyCanonical: '星河測試股份有限公司' } } }).ready();
  p.fields['#companyInfoSection'] = field('公司名稱：星河測試股份有限公司\n地址：測試路 1 號');
  p.open();
  await settle();
  assert.equal(p.preview().company, '星河測試股份有限公司');
  const mismatch = page({ context: { companyZh: '', pj: { companyCanonical: '星河測試股份有限公司' } } }).ready();
  mismatch.fields['#companyInfoSection'] = field('公司名稱：別家公司');
  mismatch.open();
  await settle();
  assert.equal(mismatch.preview().company, '');
});

test('原始碼守則：不用 innerHTML 插入資料、不送內容給外部 QR 網站、平台字不當公司、完全不載入或呼叫 LINE 的 LIFF', () => {
  for (const code of [publicJs, panelJs]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    assert.doesNotMatch(code, /api\.qrserver|chart\.googleapis|quickchart|goqr|qr-code-generator/i);
  }
  assert.match(panelJs, /navigator\.share\(\{ url \}\)/, '手機分享只帶網址');
  assert.doesNotMatch(source, /company\s*[:=]\s*PLATFORM/);
  // 「LINE 傳送名片」已移除：分享面板不再碰 LIFF 元件、傳送模組或登入返回重開。
  assert.doesNotMatch(panelJs, /liff|cardShareLine|shareTargetPicker|exchangeLine|line-scdn/i);
});

test('防回歸：已移除的「LINE 傳送名片」不會出現在面板；打開面板與各按鈕都不下載任何外部元件', async () => {
  for (const en of [false, true]) {
    const p = page({ en, lineLinks: ['https://line.me/ti/p/~owner_line'] }).ready().open();
    await settle();
    const labels = Object.values(p.elements).map(node => node.textContent).join('\n');
    assert.doesNotMatch(labels, /LINE 傳送名片|Send card via LINE/);
    assert.equal(p.elements.exchangeStatus.textContent, '', '打開時沒有多餘提示');
    p.elements.exchangeShowLine.onclick();
    await settle();
    p.native();
    await settle();
    assert.deepEqual(p.calls.scripts, [], '不下載 LINE 或其他外部元件');
    assert.deepEqual(p.calls.leaks, []);
  }
});

test('缺檔保護：缺 share-public.js 時乾淨回 null；ready() 不會自動打開面板', async () => {
  assert.equal(page({ omit: 'public' }).flow, null);
  const p = page().ready();
  await settle();
  assert.equal(p.elements.cardExchange.open, false, '名片載入後只開放按鈕，不自動打開面板');
  assert.equal(p.elements.openCardShare.disabled, false);
});

test('QR 說明文字不讓轉分享的人被誤認為名片主人', async () => {
  const p = page({ lineLinks: ['https://line.me/ti/p/~owner_line'] }).ready().open();
  await settle();
  assert.equal(p.elements.exchangeQrCaption.textContent, '掃描後開啟這張電子名片');
  p.elements.exchangeShowLine.onclick();
  await settle();
  assert.equal(p.elements.exchangeQrCaption.textContent, '用 LINE 掃描後，確認加入名片主人為好友');
});
