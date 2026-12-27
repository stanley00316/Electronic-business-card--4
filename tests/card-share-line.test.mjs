import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 交換名片面板：分享名片 → 面板（藍金預覽、本機 QR、LINE 好友碼、LINE 傳送、手動選用的手機分享與複製）。
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const publicJs = read('js/pages/card/share-public.js');
const lineJs = read('js/pages/card/share-line.js');
const panelJs = read('js/pages/card/share.js');
const source = [publicJs, lineJs, panelJs].join('\n');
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
  execCommand = false, lineLinks = [], qr = 'ok', sdk = {}, failLoad = false, lead = '', confirmAnswer = true, omit = '' } = {}) {
  const calls = { shares: [], copied: [], exec: 0, qr: [], scripts: [], sent: [], login: [], confirms: [], leaks: [], replaced: [] };
  const state = { en, share, clipboard, execCommand, qr, failLoad, confirmAnswer };
  const ids = ['openCardShare', 'exchangeHeading', 'exchangeClose', 'exchangePlatform', 'exchangeName', 'exchangeTitle',
    'exchangeCompany', 'exchangeShowCard', 'exchangeShowLine', 'exchangeQr', 'exchangeQrCaption', 'exchangeQrRetry',
    'exchangeLine', 'exchangeDownload', 'exchangeNative', 'exchangeStatus', 'cardShareFallback', 'copyCardLink', 'cardLinkText'];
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
    head: { appendChild(script) {
      calls.scripts.push(script.src);
      if (state.failLoad) return script.onerror();
      window.liff = {
        init({ liffId }) { assert.equal(liffId, '2008810712-g2yI0a0o'); },
        isLoggedIn: () => true, isInClient: () => false,
        login(options) { calls.login.push(options.redirectUri); },
        isApiAvailable: name => name === 'shareTargetPicker',
        shareTargetPicker(messages) { calls.sent.push(messages); return { status: 'success' }; },
        ...sdk
      };
      script.onload();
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
  // 測試環境裡把頂層 const 換成 var，才能從外面拿到三個模組。
  // omit：模擬網路沒載到某個模組（'public'＝share-public.js、'line'＝share-line.js）。
  const loaded = omit === 'public' ? [lineJs, panelJs].join('\n') : omit === 'line' ? [publicJs, panelJs].join('\n') : source;
  vm.runInContext(loaded.replace(/^const (cardSharePublic|cardShareLine|cardShareFlow|CARD_SHARE_LIFF_ID) =/gm, 'var $1 ='), sandbox);
  const flow = sandbox.cardShareFlow;
  const p = {
    flow, sandbox, elements, context, calls, state, location, navigator, window, fields, setLang,
    ready(notice) { flow.ready(notice); return p; },
    open() { elements.openCardShare.onclick(); return p; },
    line() { return elements.exchangeLine.onclick(); },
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

// 只允許 LINE Flex 文件列出的元件與屬性，避免送出被 LINE 拒收的卡片。
const allowed = {
  flex: ['type', 'altText', 'contents'], bubble: ['type', 'body'],
  box: ['type', 'layout', 'contents', 'position', 'offsetTop', 'offsetStart', 'width', 'height', 'cornerRadius',
    'borderWidth', 'borderColor', 'paddingAll', 'paddingEnd', 'backgroundColor', 'background', 'margin'],
  text: ['type', 'text', 'color', 'size', 'weight', 'wrap', 'margin', 'flex', 'align', 'gravity'],
  button: ['type', 'style', 'color', 'margin', 'height', 'action'],
  linearGradient: ['type', 'angle', 'startColor', 'endColor'], uri: ['type', 'label', 'uri']
};
const keywords = {
  size: ['xxs', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl', '3xl', '4xl', '5xl'], margin: ['none', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl'],
  align: ['start', 'end', 'center'], gravity: ['top', 'bottom', 'center'], weight: ['regular', 'bold'],
  style: ['primary', 'secondary', 'link'], layout: ['vertical', 'horizontal']
};
function checkFlex(node, actions = []) {
  assert.ok(allowed[node.type], '不支援的類型 ' + node.type);
  for (const [key, value] of Object.entries(node)) {
    assert.ok(allowed[node.type].includes(key), node.type + ' 不支援 ' + key);
    if (keywords[key]) assert.ok(keywords[key].includes(value), key + '=' + value);
    if (node.type === 'button' && key === 'height') assert.ok(['sm', 'md'].includes(value), 'button height=' + value);
    if (/color$/i.test(key)) assert.match(value, /^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/i, key);
  }
  if (node.type === 'flex') checkFlex(node.contents, actions);
  if (node.type === 'bubble') checkFlex(node.body, actions);
  if (node.type === 'box') {
    if (node.background) checkFlex(node.background, actions);
    node.contents.forEach(child => checkFlex(child, actions));
  }
  if (node.type === 'text') assert.ok(typeof node.text === 'string' && node.text.length > 0, '文字不可空白');
  if (node.type === 'button') { actions.push({ ...node.action }); checkFlex(node.action, actions); }
  return actions;
}

// 拆開送出的卡片：金弧、頂列（星芒＋平台小字）、文字區、按鈕。
function sentOf(p, index = -1) {
  const messages = p.calls.sent.at(index);
  assert.equal(messages.length, 1, '一次只送一張');
  const [arc, top, textBox, button, ...extra] = messages[0].contents.body.contents;
  assert.equal(extra.length, 0, '沒有額外的文字或網址');
  assert.equal(arc.position, 'absolute');
  const [star, platform] = top.contents;
  const [name, ...rest] = textBox.contents;
  const title = rest.find(part => part.color === '#FFDC91');
  const company = rest.find(part => part.color === '#FFFFFF');
  assert.equal(rest.length, Number(!!title) + Number(!!company));
  return { star, platform, name, title, company, button, message: messages[0] };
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
    assert.equal(p.calls.scripts.length, 0, '沒按 LINE 不下載 LINE 元件');
    assert.equal(p.elements.exchangeDownload.disabled, false, 'QR 好了才可下載');
    assert.deepEqual(p.calls.leaks, []);
  }
});

test('網址去掉所有額外參數、#、openExternalBrowser，大寫編號轉成小寫；QR 與 LINE 按鈕網址一致', async () => {
  const lower = 'abcdef12-3456-4abc-9def-0123456789ab';
  const upper = lower.toUpperCase();
  const p = page({ id: upper, search: '?id=' + upper + '&openExternalBrowser=1&utm_source=line&nfc=x' }).ready();
  p.open();
  await settle();
  assert.deepEqual(p.calls.qr, [endpoint + '?id=' + lower]);
  await p.line();
  const { button } = sentOf(p);
  assert.equal(button.action.uri, endpoint + '?id=' + lower);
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
  assert.equal(p.elements.exchangeLine.disabled, false, 'LINE 傳送仍可用');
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

test('面板開著時名片被隱藏或停用：分享、複製、LINE 都不執行，面板關閉並停用按鈕', async () => {
  for (const action of ['native', 'copy', 'line']) {
    const p = page().ready().open();
    await settle();
    p.context.card.is_visible = false;
    await p[action]();
    await settle();
    assert.equal(p.calls.shares.length + p.calls.copied.length + p.calls.sent.length + p.calls.scripts.length, 0, action);
    assert.equal(p.elements.cardExchange.open, false);
    assert.equal(p.elements.openCardShare.disabled, true);
  }
});

test('LINE 傳送：只送一張藍金卡片，右上淡色 xxs 平台字，只有「查看電子名片」按鈕帶乾淨網址；預覽與訊息一致；重按只送一次', async () => {
  for (const en of [false, true]) {
    const p = page({ en }).ready().open();
    await settle();
    await Promise.all([p.line(), p.line()]);
    assert.deepEqual(p.calls.scripts, ['https://static.line-scdn.net/liff/edge/2/sdk.js']);
    assert.equal(p.calls.sent.length, 1, '重按只送一次');
    const { star, platform, name, title, company, button, message } = sentOf(p);
    assert.equal(star.text, '✦');
    assert.equal(platform.text, PLATFORM);
    assert.equal(platform.size, 'xxs');
    assert.equal(platform.color, '#9FB0CF');
    assert.equal(platform.align, 'end');
    assert.notEqual(platform.weight, 'bold');
    const preview = p.preview();
    assert.equal(name.text, preview.name);
    assert.equal(title.text, preview.title);
    assert.equal(company.text, preview.company);
    assert.notEqual(company.text, PLATFORM, '平台字絕不當公司');
    assert.equal(name.size, 'xl', '姓名醒目');
    const actions = checkFlex(message);
    assert.deepEqual(actions, [{ type: 'uri', label: en ? 'View digital card' : '查看電子名片', uri: endpoint + '?id=' + a }]);
    assert.equal(button.action.uri, endpoint + '?id=' + a);
    const json = JSON.stringify(message);
    assert.equal(json.match(/https?:\/\//g).length, 1, '網址只在按鈕裡');
    assert.doesNotMatch(message.altText, /https?:|www\.|\.html|id=/);
    assert.equal(message.contents.body.background.type, 'linearGradient');
    assert.match(p.elements.exchangeStatus.textContent, en ? /sent via LINE/ : /已用 LINE 傳送/);
    assert.equal(p.calls.shares.length, 0, 'LINE 成功或失敗都不改用手機分享');
  }
});

test('沒有職稱或公司就整行省略；公開資料被隱藏、透明、含網址或佔位字時不帶入；姓名隱藏改顯示「電子名片」', async () => {
  const empty = page({ context: { titleZh: '', companyZh: '' } }).ready().open();
  await settle();
  assert.deepEqual(empty.preview(), { platform: PLATFORM, name: '測試甲', title: '', company: '' });
  await empty.line();
  const sent = sentOf(empty);
  assert.equal(sent.title, undefined);
  assert.equal(sent.company, undefined);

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

test('LINE 尚未登入：先問草稿再前往登入，回程網址是本名片乾淨網址加 shareLine=1，不打開選人', async () => {
  const p = page({ sdk: { isLoggedIn: () => false } }).ready().open();
  await settle();
  await p.line();
  assert.deepEqual(p.calls.login, [endpoint + '?id=' + a + '&shareLine=1']);
  assert.equal(p.calls.sent.length, 0);
  assert.deepEqual(p.calls.confirms, [], '沒有未送出的資料就不打擾');

  const draft = page({ sdk: { isLoggedIn: () => false }, lead: '測試乙', confirmAnswer: false }).ready().open();
  await settle();
  await draft.line();
  assert.equal(draft.calls.confirms.length, 1, '「留下資料」有未送出內容時先詢問');
  assert.deepEqual(draft.calls.login, [], '使用者不同意就不離開本頁');
  assert.match(draft.elements.exchangeStatus.textContent, /已取消前往 LINE 登入/);

  const inClient = page({ sdk: { isLoggedIn: () => false, isInClient: () => true } }).ready().open();
  await settle();
  await inClient.line();
  assert.deepEqual(inClient.calls.login, []);
  assert.match(inClient.elements.exchangeStatus.textContent, /LINE 尚未登入/);
});

test('登入返回：LINE 元件先讀完登入資料再清成乾淨網址；重新打開面板只提示，必須再按一次才選人', async () => {
  const p = page({ search: '?id=' + a + '&shareLine=1&code=fake&state=x' });
  const notice = await p.sandbox.cardShareLine.resume();
  assert.equal(notice, 'choose');
  assert.deepEqual(p.calls.replaced, ['/card.html?id=' + a]);
  assert.equal(p.calls.sent.length, 0, '返回時不自動選人');
  p.ready(notice);
  await settle();
  assert.equal(p.elements.cardExchange.open, true);
  assert.match(p.elements.exchangeStatus.textContent, /再按一次/);
  assert.equal(p.calls.sent.length, 0);
  await p.line();
  assert.equal(p.calls.sent.length, 1, '手動按了才送');

  const failed = page({ search: '?id=' + a + '&shareLine=1', failLoad: true });
  assert.equal(await failed.sandbox.cardShareLine.resume(), 'retry');
  assert.deepEqual(failed.calls.replaced, ['/card.html?id=' + a]);
  const bad = page({ search: '?id=abc&shareLine=1' });
  assert.equal(await bad.sandbox.cardShareLine.resume(), '');
  assert.deepEqual(bad.calls.replaced, ['/card.html'], '編號不合格時清掉參數也不提示');
  const normal = page();
  assert.equal(await normal.sandbox.cardShareLine.resume(), '');
  assert.deepEqual(normal.calls.replaced, [], '一般網址不動');
});

test('LINE 取消、下載失敗、不支援、錯誤：顯示可重試說明、不誤發、不改用其他出口；之後重試可成功', async () => {
  const cancel = page({ sdk: { shareTargetPicker() { return false; } } }).ready().open();
  await settle();
  await cancel.line();
  assert.match(cancel.elements.exchangeStatus.textContent, /沒有送出（已取消）/);
  assert.equal(cancel.elements.exchangeLine.disabled, false);

  const fail = page({ failLoad: true }).ready().open();
  await settle();
  await fail.line();
  assert.match(fail.elements.exchangeStatus.textContent, /無法下載 LINE 傳送元件/);
  assert.equal(fail.calls.sent.length, 0);
  fail.state.failLoad = false;
  await fail.line();
  assert.equal(fail.calls.sent.length, 1, '重試成功');

  const old = page({ sdk: { isApiAvailable: () => false } }).ready().open();
  await settle();
  await old.line();
  assert.match(old.elements.exchangeStatus.textContent, /無法選擇好友/);
  const boom = page({ sdk: { shareTargetPicker() { throw new Error('x'); } } }).ready().open();
  await settle();
  await boom.line();
  assert.match(boom.elements.exchangeStatus.textContent, /LINE 傳送沒有完成/);
  for (const p of [cancel, fail, old, boom]) {
    assert.equal(p.calls.shares.length + p.calls.copied.length, 0);
    assert.deepEqual(p.calls.leaks, []);
  }
});

test('LINE 處理中換成別張名片：不打開選人、不誤發，面板關閉', async () => {
  let release;
  const p = page().ready().open();
  await settle();
  p.window.liff = {
    init: () => new Promise(resolve => { release = resolve; }), isLoggedIn: () => true, isInClient: () => false,
    isApiAvailable: () => true, shareTargetPicker(messages) { p.calls.sent.push(messages); return { status: 'success' }; }
  };
  const pending = p.line();
  p.context.userId = b;
  p.context.card = { user_id: b, is_visible: true };
  p.location.search = '?id=' + b;
  release();
  await pending;
  assert.equal(p.calls.sent.length, 0);
  assert.equal(p.elements.cardExchange.open, false);
});

test('原始碼守則：不用 innerHTML 插入資料、不送內容給外部 QR 網站、平台字不當公司、LIFF 只在 LINE 傳送或登入返回時載入', () => {
  for (const code of [publicJs, lineJs, panelJs]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    assert.doesNotMatch(code, /api\.qrserver|chart\.googleapis|quickchart|goqr|qr-code-generator/i);
  }
  assert.match(panelJs, /navigator\.share\(\{ url \}\)/, '手機分享只帶網址');
  assert.match(lineJs, /CARD_SHARE_LIFF_ID = '2008810712-g2yI0a0o'/, '沿用既有分享專用 LIFF ID');
  assert.doesNotMatch(source, /company\s*[:=]\s*PLATFORM/);
  // initialize() 只出現在定義、resume() 與 send() 三處；打開面板不會載入 LINE。
  assert.equal((lineJs.match(/initialize\(\)/g) || []).length, 3);
});

test('缺檔保護：只缺 share-line.js 時停用 LINE 鈕並說明，QR 與手機分享照常；缺 share-public.js 時乾淨回 null', async () => {
  const noLine = page({ omit: 'line' }).ready().open();
  await settle();
  assert.equal(noLine.elements.exchangeLine.disabled, true);
  assert.match(noLine.elements.exchangeStatus.textContent, /LINE 傳送元件沒有載入/);
  assert.equal(noLine.calls.qr.length, 1, 'QR 仍會產生');
  noLine.native();
  await settle();
  assert.equal(noLine.calls.shares.length, 1, '手機分享仍可用');
  await noLine.line();
  assert.equal(noLine.calls.sent.length, 0, '缺 LINE 模組不會送出');
  assert.equal(page({ omit: 'public' }).flow, null);
});

test('QR 說明文字不讓轉分享的人被誤認為名片主人', async () => {
  const p = page({ lineLinks: ['https://line.me/ti/p/~owner_line'] }).ready().open();
  await settle();
  assert.equal(p.elements.exchangeQrCaption.textContent, '掃描後開啟這張電子名片');
  p.elements.exchangeShowLine.onclick();
  await settle();
  assert.equal(p.elements.exchangeQrCaption.textContent, '用 LINE 掃描後，確認加入名片主人為好友');
});
