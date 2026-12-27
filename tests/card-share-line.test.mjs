import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/pages/card/share.js', import.meta.url), 'utf8');
const shareCss = readFileSync(new URL('../css/card-share.css', import.meta.url), 'utf8');
const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const BRAND = '曜鼎科技';
const STARS = '✦　·　✧';
const GOLD = '#FFDC91';

// 模擬名片上一行公開文字。預覽開啟後背景不能操作，再讀就拿不到，用來確認內容是在開窗前固定的。
// text 可傳函式，讓欄位內容跟著名片資料變（和真實畫面一樣）。
function visibleField(p, text) {
  const field = {
    children: [], textContent: '不可見的資料',
    style: { visibility: 'visible' }, parentElement: { style: { visibility: 'visible' } },
    closest: () => p.elements.cardShare.open ? {} : null,
    getClientRects: () => [{ width: 120, height: 24 }]
  };
  let value = text;
  Object.defineProperty(field, 'innerText', {
    get: () => typeof value === 'function' ? value() : value,
    set: next => { value = next; }, enumerable: true
  });
  return field;
}

// 所有網路與選人操作都換成記錄器，不連線也不傳訊息；手機分享、複製網址等出口一律記為外洩。
function page({ id = a, en = false, configured = true, extra = '', sdk = {}, failLoad = false } = {}) {
  const elements = {};
  const sent = [], scripts = [], login = [], leaks = [];
  const state = { en, failLoad, loadEmpty: false };
  const location = { pathname: '/card.html', search: '?id=' + id + extra };
  const context = {
    card: { user_id: id, is_visible: true }, userId: id, pj: {},
    nameZh: '王小明', titleZh: '業務經理', companyZh: '星河',
    nameEn: 'Alex Lee', titleEn: 'Sales Manager', companyEn: 'Wave'
  };
  const window = {};
  const leak = name => () => { leaks.push(name); };
  const document = {
    body: { classList: { contains: name => name === 'lang-en' && state.en } },
    getElementById(key) {
      return elements[key] ??= { setAttribute() {}, showModal() { this.open = true; }, close() { this.open = false; } };
    },
    querySelector(selector) { return elements[selector] || null; },
    createElement() { return { remove() {} }; },
    head: { appendChild(script) {
      scripts.push(script.src);
      if (state.failLoad) return script.onerror();
      if (state.loadEmpty) return script.onload();
      window.liff = {
        init({ liffId }) { assert.equal(liffId, '2008810712-g2yI0a0o'); },
        isLoggedIn: () => true, isInClient: () => false,
        login(options) { login.push(options.redirectUri); },
        isApiAvailable: name => name === 'shareTargetPicker',
        shareTargetPicker(messages) { sent.push(messages); return { status: 'success' }; },
        ...sdk
      };
      script.onload();
    } }
  };
  const code = configured ? source : source.replace("CARD_SHARE_LIFF_ID = '2008810712-g2yI0a0o'", "CARD_SHARE_LIFF_ID = ''");
  assert.equal(code === source, configured);
  const flow = vm.runInNewContext(code + '\ncardShareFlow', {
    getComputedStyle: node => node.style,
    window, document, URL, URLSearchParams, location, setTimeout, clearTimeout, __uvacoPublicCardContext: context,
    navigator: { share: leak('navigator.share'), canShare: leak('navigator.canShare'), clipboard: { writeText: leak('clipboard') } },
    shareOtherWays: leak('shareOtherWays'), copyUrlToClipboard: leak('copyUrlToClipboard'),
    copyTextFallback: leak('copyTextFallback'), prompt: leak('prompt'), alert: leak('alert'),
    history: { replaceState(_, unused, path) { location.search = new URL(path, endpoint).search; } }
  });
  const p = { flow, elements, context, sent, login, scripts, location, leaks, state, window,
    open() { flow.ready(); elements.openCardShare.onclick(); },
    line() { return elements.shareLine.onclick(); },
    close() { elements.shareClose.onclick(); },
    // 切換語言時，名片上兩種語言的職稱也跟著顯示或隱藏（和實際 CSS 一樣）。
    setLang(english) {
      state.en = english;
      for (const group of [p.titles, p.names, p.strongs]) {
        group.Zh.style.display = english ? 'none' : 'block';
        group.En.style.display = english ? 'block' : 'none';
      }
    }
  };
  // 和真實名片一樣：姓名、職稱、預設標語裡的公司粗體字依目前資料顯示，空白時公司顯示「-」。
  p.titles = { Zh: visibleField(p, () => context.titleZh), En: visibleField(p, () => context.titleEn) };
  p.names = { Zh: visibleField(p, () => context.nameZh || '-'), En: visibleField(p, () => context.nameEn || '-') };
  p.strongs = { Zh: visibleField(p, () => context.companyZh || '-'), En: visibleField(p, () => context.companyEn || '-') };
  for (const suffix of ['Zh', 'En']) {
    elements['#previewCard > #viewerTitle' + suffix] = p.titles[suffix];
    elements['#previewCard > #viewerName' + suffix] = p.names[suffix];
    elements['#previewCard #viewerCompanyStrong' + suffix] = p.strongs[suffix];
  }
  p.setLang(en);
  return p;
}

// 讀出預覽畫面上的每一段文字；被隱藏的行視為空白。
function previewOf(p) {
  const e = p.elements;
  return {
    stars: e.shareStars.textContent, brand: e.shareBrand.textContent, name: e.shareName.textContent,
    title: e.shareTitle.hidden ? '' : e.shareTitle.textContent,
    company: e.shareCompany.hidden ? '' : e.shareCompany.textContent, cta: e.shareCta.textContent
  };
}

// 拆開實際送出的 LINE 卡片：兩條金弧、頂列、姓名、（職稱）、（公司）、按鈕，並確認沒有空行。
function sentOf(p, index = -1) {
  const messages = p.sent.at(index);
  assert.equal(messages.length, 1, '一次只送一張');
  const [arc1, arc2, top, textBox, button, ...extra] = messages[0].contents.body.contents;
  assert.equal(extra.length, 0);
  const [name, ...rest] = textBox.contents;
  for (const arc of [arc1, arc2]) assert.equal(arc.position, 'absolute');
  assert.equal(top.layout, 'horizontal');
  assert.equal(textBox.paddingEnd, '20%', '文字區右側留白給金弧');
  assert.equal(button.type, 'button');
  const title = rest.find(part => part.color === GOLD);
  const company = rest.find(part => part.color === '#FFFFFF');
  assert.equal(rest.length, Number(!!title) + Number(!!company), '中間只放有內容的職稱與公司');
  if (title && company) assert.equal(rest[0], title, '職稱在公司上方');
  for (const part of rest) assert.ok(part.text.trim(), '不留空行');
  return {
    stars: top.contents[0].text, brand: top.contents[1].text, name: name.text,
    title: title?.text || '', company: company?.text || '', cta: button.action.label
  };
}

// 只允許 LINE Flex 文件列出的元件與屬性，避免送出被 LINE 拒收的卡片。
const allowed = {
  flex: ['type', 'altText', 'contents'],
  bubble: ['type', 'body'],
  box: ['type', 'layout', 'contents', 'position', 'offsetTop', 'offsetStart', 'width', 'height', 'cornerRadius',
    'borderWidth', 'borderColor', 'paddingAll', 'paddingEnd', 'backgroundColor', 'background', 'margin'],
  text: ['type', 'text', 'color', 'size', 'weight', 'wrap', 'margin', 'flex', 'align', 'gravity'],
  button: ['type', 'style', 'color', 'margin', 'action'],
  linearGradient: ['type', 'angle', 'startColor', 'endColor'],
  uri: ['type', 'label', 'uri']
};
const keywords = {
  size: ['xxs', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl', '3xl', '4xl', '5xl'],
  margin: ['none', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl'],
  align: ['start', 'end', 'center'], gravity: ['top', 'bottom', 'center'],
  weight: ['regular', 'bold'], style: ['primary', 'secondary', 'link'], layout: ['vertical', 'horizontal']
};
function checkFlex(node, actions = []) {
  assert.ok(allowed[node.type], '不支援的類型 ' + node.type);
  for (const [key, value] of Object.entries(node)) {
    assert.ok(allowed[node.type].includes(key), node.type + ' 不支援 ' + key);
    if (keywords[key]) assert.ok(keywords[key].includes(value), key + '=' + value);
    if (/color$/i.test(key)) assert.match(value, /^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/i, key);
  }
  if (node.type === 'flex') checkFlex(node.contents, actions);
  if (node.type === 'bubble') checkFlex(node.body, actions);
  if (node.type === 'box') {
    if (node.background) checkFlex(node.background, actions);
    node.contents.forEach(child => checkFlex(child, actions));
  }
  if (node.type === 'text') assert.ok(typeof node.text === 'string' && node.text.length > 0, '文字不可空白');
  if (node.type === 'button') {
    actions.push({ ...node.action });
    checkFlex(node.action, actions);
  }
  return actions;
}

test('兩位主人、兩種語言：預覽與送出的單張藍金卡片逐欄一致，只有按鈕帶乾淨網址', async () => {
  for (const [id, en, expected, other] of [
    [a, false, { name: '王小明', title: '業務經理', company: '星河', cta: '查看電子名片' }, /Alex|Sales|Wave/],
    [b, true, { name: 'Alex Lee', title: 'Sales Manager', company: 'Wave', cta: 'View digital card' }, /王小明|業務經理|星河/]
  ]) {
    const p = page({ id, en, extra: '&utm=test&nfc=extra&openExternalBrowser=0' });
    p.open();
    assert.deepEqual(previewOf(p), { stars: STARS, brand: BRAND, ...expected });
    assert.equal(p.elements.shareLine.textContent, en ? 'Choose LINE recipients' : '選擇 LINE 分享對象');
    assert.equal(p.scripts.length, 0, '一般訪客開預覽不下載 LINE');
    await Promise.all([p.line(), p.line()]);
    assert.deepEqual(p.scripts, ['https://static.line-scdn.net/liff/edge/2/sdk.js']);
    assert.equal(p.sent.length, 1, '重按只送一次');
    assert.deepEqual(sentOf(p), previewOf(p));
    const msg = p.sent[0][0];
    assert.equal(msg.type, 'flex');
    assert.equal(msg.contents.type, 'bubble');
    const actions = checkFlex(msg);
    assert.deepEqual(actions, [{ type: 'uri', label: expected.cta, uri: endpoint + '?id=' + id + '&openExternalBrowser=1' }]);
    const json = JSON.stringify(msg);
    assert.equal(json.match(/https?:\/\//g).length, 1, '網址只在按鈕裡');
    assert.equal(json.match(/"action"/g).length, 1);
    assert.equal(msg.altText, expected.name + ' · ' + expected.cta);
    assert.doesNotMatch(msg.altText, /https?:|www\.|\.html|id=/);
    assert.equal(json.split(BRAND).length - 1, 1, '品牌只出現在右上角');
    assert.doesNotMatch(json, other, '不混入另一位或另一種語言');
    const [arc1, arc2, top, textBox] = msg.contents.body.contents;
    assert.equal(msg.contents.body.background.type, 'linearGradient');
    assert.deepEqual([arc1.offsetTop, arc2.offsetTop], ['64px', '64px'], '金弧下移避開品牌');
    assert.deepEqual({ ...top.contents[1] }, { type: 'text', text: BRAND, color: GOLD, size: 'xs', flex: 0, align: 'end', gravity: 'center' });
    const [name, title, company] = textBox.contents;
    assert.deepEqual([name.color, name.size, name.weight, name.wrap], ['#FFFFFF', 'xxl', 'bold', true]);
    assert.deepEqual([title.color, title.weight, title.wrap], [GOLD, 'bold', true]);
    assert.deepEqual([company.color, company.wrap], ['#FFFFFF', true]);
    assert.deepEqual(p.leaks, []);
  }
});

test('預覽樣式和 LINE 卡片用同一組位置與顏色，窄螢幕頂列不重疊', () => {
  // 只比對整行開頭的選擇器，避免抓到合併選擇器裡的同名片段。
  const rule = selector => {
    const start = shareCss.indexOf('\n' + selector + ' {');
    assert.notEqual(start, -1, '找不到樣式 ' + selector);
    return shareCss.slice(start, shareCss.indexOf('}', start));
  };
  assert.match(rule('#cardShare .share-art::before, #cardShare .share-art::after'), /top: 64px; left: 78%; width: 216px; height: 216px/);
  assert.match(rule('#cardShare .share-art::after'), /left: 81%/);
  assert.match(rule('#cardShare .share-art'), /linear-gradient\(135deg,#061939,#174edc\)/);
  assert.match(rule('#cardShare .share-top'), /display: flex;.*justify-content: space-between;.*gap: 12px/s);
  assert.match(rule('#cardShare .share-brand'), /flex: 0 0 auto;.*white-space: nowrap/s);
  assert.match(rule('#cardShare .share-stars'), /min-width: 0;.*white-space: nowrap/s);
  assert.match(rule('#cardShare #shareTitle'), new RegExp('font-weight: bold; color: ' + GOLD.toLowerCase()));
  assert.match(rule('#cardShare #shareCta'), /background: #ffda8e/);
  assert.match(rule('#cardShare #shareLine'), /background: #087945/);
  assert.match(shareCss, /#cardShare \[hidden\] \{ display: none !important; \}/);
});

test('右上角品牌中英文都是四個繁中字，公司空白時絕不拿品牌補上', async () => {
  for (const en of [false, true]) {
    const p = page({ en });
    p.context.companyZh = p.context.companyEn = '';
    p.context.card.is_enterprise = true;
    p.open();
    assert.equal(p.elements.shareBrand.textContent, BRAND);
    assert.equal(Array.from(p.elements.shareBrand.textContent).length, 4);
    assert.ok(p.elements.shareCompany.hidden);
    await p.line();
    const sent = sentOf(p);
    assert.equal(sent.brand, BRAND);
    assert.equal(sent.company, '');
    assert.equal(JSON.stringify(p.sent).split(BRAND).length - 1, 1);
  }
});

test('職稱：未填、隱藏、透明、不在名片上、含網址或只有另一種語言時整行省略，不留空行', async () => {
  for (const [label, setup] of [
    ['未填', p => { p.context.titleZh = ''; }],
    ['只有英文', p => { p.context.titleZh = '  '; }],
    ['佔位符', p => { p.context.titleZh = '-'; }],
    ['隱藏', p => { p.titles.Zh.style.display = 'none'; }],
    ['外層隱藏', p => { p.titles.Zh.parentElement.style.visibility = 'hidden'; }],
    ['透明字', p => { p.titles.Zh.style.color = 'rgba(0, 0, 0, 0)'; }],
    ['沒有空間', p => { p.titles.Zh.getClientRects = () => []; }],
    ['標記隱藏', p => { p.titles.Zh.closest = () => ({}); }],
    ['不在名片上', p => { delete p.elements['#previewCard > #viewerTitleZh']; }],
    ['含網址', p => { p.context.titleZh = '業務 https://evil.test'; }],
    ['含網域', p => { p.context.titleZh = '業務 evil.tw'; }]
  ]) {
    const p = page();
    setup(p);
    p.open();
    assert.ok(p.elements.shareTitle.hidden, label);
    assert.equal(p.elements.shareTitle.textContent, '', label);
    await p.line();
    const sent = sentOf(p);
    assert.equal(sent.title, '', label);
    assert.equal(sent.company, '星河', label);
    assert.doesNotMatch(JSON.stringify(p.sent), /Sales Manager|evil|業務/, label);
  }
});

test('職稱與公司都沒有時，姓名下方直接接按鈕，不取另一種語言', async () => {
  const p = page({ en: true });
  p.context.titleEn = p.context.companyEn = '';
  p.open();
  assert.ok(p.elements.shareTitle.hidden && p.elements.shareCompany.hidden);
  await p.line();
  const parts = p.sent[0][0].contents.body.contents;
  assert.equal(parts.length, 5);
  assert.equal(parts[3].contents.length, 1);
  assert.equal(parts[3].contents[0].text, 'Alex Lee');
  assert.equal(parts[4].type, 'button');
  assert.doesNotMatch(JSON.stringify(p.sent), /業務經理|星河|王小明/);
});

test('完整公司名在合理長度內不截短，預覽與 LINE 都會換行；過長才截短', async () => {
  for (const [en, company] of [[true, 'Yaoding Technology International Holdings Co., Ltd.'],
    [false, '曜鼎國際科技股份有限公司台北市信義區第一分公司營業部']]) {
    const p = page({ en });
    p.context['company' + (en ? 'En' : 'Zh')] = company;
    p.open();
    assert.equal(p.elements.shareCompany.textContent, company);
    await p.line();
    assert.equal(sentOf(p).company, company);
    assert.equal(p.sent[0][0].contents.body.contents[3].contents.find(part => part.text === company).wrap, true);
  }
  const p = page();
  p.context.companyZh = '甲'.repeat(80);
  p.open();
  assert.equal(p.elements.shareCompany.textContent, '甲'.repeat(59) + '…');
});

test('未設定時明確停用，只有一個 LINE 按鈕，不改用其他方式', async () => {
  const p = page({ configured: false, extra: '&tracking=test' });
  p.open();
  assert.ok(p.elements.shareLine.disabled);
  assert.match(p.elements.shareStatus.textContent, /尚未設定/);
  assert.doesNotMatch(p.elements.shareStatus.textContent, /其他方式/);
  await p.line();
  assert.equal(p.scripts.length + p.sent.length, 0);
  assert.equal(p.elements.shareOther, undefined, '不再有「其他方式」按鈕');
  assert.deepEqual(p.leaks, []);
});

test('錯誤編號、私人資料、停用、未公開及草稿不啟用', () => {
  for (const options of [{ id: 'draft' }, { extra: '&draft=1' }, { extra: '&contact=x' }, { extra: '&id=' + b },
    { extra: '&preview=1' }, { card: { user_id: b } }, { card: { admin_disabled: true } },
    { card: { is_visible: false } }, { card: { is_draft: true } }, { pj: { status: 'draft' } }]) {
    const p = page(options);
    Object.assign(p.context.card, options.card);
    Object.assign(p.context.pj, options.pj);
    p.open();
    assert.ok(p.elements.openCardShare.disabled);
    assert.ok(!p.elements.cardShare.open);
  }
});

test('NFC 入口換成名片編號後才可分享，送出的是同一張名片', async () => {
  const p = page();
  p.location.search = '?nfc=card-001';
  p.open();
  assert.ok(p.elements.openCardShare.disabled);
  assert.ok(!p.elements.cardShare.open);
  p.location.search = '?id=' + a;
  p.open();
  assert.ok(p.elements.cardShare.open);
  await p.line();
  assert.equal(p.sent[0][0].contents.body.contents.at(-1).action.uri, endpoint + '?id=' + a + '&openExternalBrowser=1');
});

test('空白、長字、網址及標籤不帶入隱藏語言或原始內容', async () => {
  const p = page({ en: true });
  p.context.nameEn = ' <img src=x>' + '瑩'.repeat(300);
  p.context.companyEn = 'https://example.org';
  p.context.titleEn = '<b>Lead</b>';
  p.open();
  assert.equal(p.elements.shareName.textContent, '瑩'.repeat(17) + '…');
  assert.equal(p.elements.shareTitle.textContent, 'Lead');
  assert.ok(p.elements.shareCompany.hidden);
  await p.line();
  assert.doesNotMatch(JSON.stringify(p.sent), /example|img|<b>|星河|王小明|業務經理/);
  p.close();
  p.context.nameEn = '';
  p.open();
  assert.equal(p.elements.shareName.textContent, 'Digital Card');
});

test('外部登入返回同張，清除登入參數，第二次點選才開選人，重按只送一次', async () => {
  const p = page({ id: b, sdk: { isLoggedIn: () => false } });
  p.open();
  await p.line();
  assert.deepEqual(p.login, [endpoint + '?id=' + b + '&shareLine=1']);
  assert.match(p.elements.shareStatus.textContent, /登入/);
  assert.equal(p.sent.length, 0);
  const back = page({ id: b, extra: '&shareLine=1&code=fake&state=test' });
  back.flow.ready(await back.flow.resume());
  assert.equal(back.location.search, '?id=' + b);
  assert.ok(back.elements.cardShare.open);
  assert.equal(back.elements.shareLine.textContent, '選擇 LINE 分享對象');
  assert.match(back.elements.shareStatus.textContent, /已登入/);
  assert.equal(back.sent.length, 0, '返回時不自動送出');
  await Promise.all([back.line(), back.line()]);
  assert.equal(back.sent.length, 1);
  assert.deepEqual(sentOf(back), previewOf(back));
  assert.deepEqual([...p.leaks, ...back.leaks], []);
});

test('登入取消、未完成或返回時元件下載失敗：預覽提示重試，再按才重新登入，不自動送出', async () => {
  for (const options of [
    { extra: '&shareLine=1&error=access_denied', sdk: { isLoggedIn: () => false } },
    { extra: '&shareLine=1&code=fake&state=test', failLoad: true }
  ]) {
    const back = page(options);
    back.flow.ready(await back.flow.resume());
    assert.equal(back.location.search, '?id=' + a, '登入資料已從網址移除');
    assert.ok(back.elements.cardShare.open);
    assert.match(back.elements.shareStatus.textContent, /登入未完成.*重試/);
    assert.equal(back.sent.length, 0);
    back.state.failLoad = false;
    await back.line();
    assert.equal(back.login.length + back.sent.length, 1, '再按一次才會登入或選人');
    assert.deepEqual(back.leaks, []);
  }
  const inApp = page({ sdk: { isLoggedIn: () => false, isInClient: () => true } });
  inApp.open();
  await inApp.line();
  assert.match(inApp.elements.shareStatus.textContent, /未完成.*重試/);
  assert.equal(inApp.login.length + inApp.sent.length, 0);
  assert.equal(inApp.elements.shareLine.disabled, false);
});

test('取消、拒絕、未開放、下載失敗與初始化失敗：說明原因、可重試或關閉，均不複製或呼叫系統分享', async () => {
  const picker = p => { p.window.liff.shareTargetPicker = messages => { p.sent.push(messages); return { status: 'success' }; }; };
  for (const [options, hint, fix, loadEmpty] of [
    [{ sdk: { shareTargetPicker: () => undefined } }, /取消/, picker],
    [{ sdk: { shareTargetPicker: async () => { throw Error(); } } }, /未完成/, picker],
    [{ sdk: { isApiAvailable: () => false } }, /無法選擇/, p => { p.window.liff.isApiAvailable = () => true; }],
    [{ sdk: { init: () => { throw Error(); } } }, /未完成/, p => { p.window.liff.init = () => {}; }],
    [{ failLoad: true }, /無法下載/, p => { p.state.failLoad = false; }],
    [{}, /無法下載/, p => { p.state.loadEmpty = false; }, true]
  ]) {
    const p = page(options);
    p.state.loadEmpty = !!loadEmpty;
    p.open();
    await p.line();
    const text = p.elements.shareStatus.textContent;
    assert.match(text, hint);
    assert.match(text, /再按一次/);
    assert.match(text, /×/);
    assert.equal(p.elements.shareLine.disabled, false);
    assert.ok(p.elements.cardShare.open, '失敗後預覽仍開著');
    assert.equal(p.sent.length, 0);
    fix(p);
    await p.line();
    assert.equal(p.sent.length, 1, '重試後才送出一張');
    assert.deepEqual(sentOf(p), previewOf(p));
    p.close();
    assert.ok(!p.elements.cardShare.open);
    assert.deepEqual(p.leaks, []);
  }
});

test('載入時關閉、名片資料、主人或語言變更都不開選人，也不送出過時內容', async () => {
  for (const change of [
    p => p.close(),
    p => { p.context.nameZh = '另一位'; },
    p => { p.context.titleZh = '新職稱'; },
    p => { p.context.companyZh = '新公司'; },
    p => p.setLang(true),
    p => { p.context.userId = b; p.context.card.user_id = b; },
    p => { p.context.card.is_visible = false; }
  ]) {
    const p = page();
    p.open();
    const task = p.line();
    change(p);
    await task;
    assert.equal(p.sent.length, 0);
    assert.deepEqual(p.leaks, []);
  }
});

test('預覽開著時切換語言，再按會關閉舊預覽；重新開啟後送出新語言內容', async () => {
  const p = page();
  p.open();
  assert.equal(previewOf(p).name, '王小明');
  p.setLang(true);
  await p.line();
  assert.ok(!p.elements.cardShare.open);
  assert.equal(p.sent.length, 0);
  p.open();
  assert.deepEqual(previewOf(p), { stars: STARS, brand: BRAND, name: 'Alex Lee', title: 'Sales Manager', company: 'Wave', cta: 'View digital card' });
  await p.line();
  assert.deepEqual(sentOf(p), previewOf(p));
  assert.doesNotMatch(JSON.stringify(p.sent), /王小明|業務經理|星河/);
});

test('姓名、職稱與公司都攔截中文網域、全形點及 IP，預覽與 LINE 不洩漏網址', async () => {
  for (const value of ['公司.tw', '服務：星河.台灣/名片', '公司。tw', '公司．com.tw',
    '192.0.2.1/path', '聯絡 203.0.113.7:8080', '[2001:db8::1]/path', '2001:db8::2']) {
    const p = page();
    p.context.nameZh = p.context.companyZh = p.context.titleZh = value;
    p.open();
    assert.equal(p.elements.shareName.textContent, '電子名片', value);
    assert.equal(p.elements.shareCompany.hidden, true, value);
    assert.equal(p.elements.shareTitle.hidden, true, value);
    await p.line();
    assert.equal(p.sent.length, 1);
    assert.ok(!JSON.stringify(p.sent).includes(value), value);
  }
});

test('保留正常公司、姓名、英文縮寫與非 IP 數字', async () => {
  for (const [name, company] of [['陳小明', '星河股份有限公司'], ['J. P. Lee', 'A.B.C. Co., Ltd.'],
    ['Dr.Chen', 'Wave Co.Ltd.'], ['王小明', '台灣科技 2.0'], ['J.R.R.', 'U.S.A. Inc.']]) {
    const p = page();
    p.context.nameZh = name;
    p.context.companyZh = company;
    p.open();
    assert.equal(p.elements.shareName.textContent, name);
    assert.equal(p.elements.shareCompany.textContent, company);
    await p.line();
    const sent = sentOf(p);
    assert.equal(sent.name, name);
    assert.equal(sent.company, company);
  }
});

// 模擬公開欄位。開窗後背景不能操作，重新讀取會拿不到公司名。
function companyField(p, suffix, text, legacy = false) {
  const selector = suffix === 'trust' ? '#trustPanel.show > #trustCompanyRow > #trustCompanyName'
    : '#companyInfoSection #previewCompanyName' + suffix;
  const field = visibleField(p, text);
  const legacySelector = '#companyInfoSection .info-item-company-name .info-value.lang-' + suffix.toLowerCase();
  const key = suffix === 'section' ? '#companyInfoSection' : '#previewCard > ' + (legacy ? legacySelector : selector);
  p.elements[key] = field;
  return field;
}

test('兩位主人各取同語言可見公司，開窗後仍送出與預覽相同的文字', async () => {
  for (const [id, en, suffix, expected] of [[a, false, 'Zh', '星河科技'], [b, true, 'En', 'Wave Ltd.']]) {
    const p = page({ id, en });
    p.context['company' + suffix] = '';
    p.context.card.is_enterprise = true;
    companyField(p, suffix, expected);
    companyField(p, en ? 'Zh' : 'En', '別種語言');
    companyField(p, 'trust', '驗證區公司');
    p.open();
    assert.equal(p.elements.shareCompany.textContent, expected);
    await p.line();
    assert.equal(sentOf(p).company, expected);
    assert.doesNotMatch(JSON.stringify(p.sent), /不可見|別種語言|驗證區/);
  }
});

test('隱藏欄位、外層隱藏、空間為零、網址及 IP 都不能補入公司', async () => {
  for (const hide of [
    f => { f.style.display = 'none'; }, f => { f.parentElement.style.visibility = 'hidden'; },
    f => { f.parentElement.style.opacity = '0'; }, f => { f.closest = () => ({}); },
    f => { f.getClientRects = () => []; }, f => { f.innerText = '公司.tw'; },
    f => { f.innerText = '192.0.2.1/path'; }
  ]) {
    const p = page();
    p.context.companyZh = '';
    hide(companyField(p, 'Zh', '私人資料'));
    companyField(p, 'En', '別種語言');
    companyField(p, 'trust', '個人不得使用');
    p.open();
    assert.equal(p.elements.shareCompany.hidden, true);
    await p.line();
    assert.equal(sentOf(p).company, '');
    assert.doesNotMatch(JSON.stringify(p.sent), /私人資料|別種語言|個人不得使用/);
  }
});

test('只有中文企業名片能補上可見的驗證公司，重開會更新，原有公司優先', async () => {
  for (const en of [true, false]) {
    const p = page({ en });
    p.context.card.is_enterprise = true;
    p.context.companyEn = p.context.companyZh = '';
    const trust = companyField(p, 'trust', '公開驗證公司');
    p.open();
    assert.equal(p.elements.shareCompany.textContent, en ? '' : '公開驗證公司');
    await p.line();
    assert.equal(JSON.stringify(p.sent).includes('公開驗證公司'), !en);
    p.close();
    trust.style.display = 'none';
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
    p.close();
    p.context.companyZh = p.context.companyEn = '原有公司';
    companyField(p, en ? 'En' : 'Zh', '補充欄位');
    p.open();
    assert.equal(p.elements.shareCompany.textContent, '原有公司');
  }
});

test('名片仍在淡入時，按分享或登入返回都等淡入完成才讀取職稱與公司，不自動送出', async () => {
  for (const viaClick of [false, true]) {
    const p = page();
    p.context.companyZh = '';
    const field = companyField(p, 'Zh', '星河科技');
    field.parentElement.style.opacity = '0';
    p.titles.Zh.parentElement.style.opacity = '0';
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    p.elements.previewCard = { getAnimations: () => [{ animationName: 'slideCard', finished }] };
    if (viaClick) p.open();
    else p.flow.ready('choose');
    assert.ok(!p.elements.cardShare.open);
    field.parentElement.style.opacity = '1';
    p.titles.Zh.parentElement.style.opacity = '1';
    finish();
    await finished;
    assert.ok(p.elements.cardShare.open);
    assert.equal(p.elements.shareCompany.textContent, '星河科技');
    assert.equal(p.elements.shareTitle.textContent, '業務經理');
    assert.equal(p.sent.length, 0);
  }
});

test('舊格式公司欄沒有 id，僅取同語言可見文字，隱藏或含網址時不分享公司', async () => {
  for (const en of [false, true]) {
    const p = page({ en });
    p.context.companyZh = p.context.companyEn = '';
    const zh = companyField(p, 'Zh', '星河科技', true);
    const english = companyField(p, 'En', 'Wave Ltd.', true);
    const field = en ? english : zh;
    p.open();
    assert.equal(p.elements.shareCompany.textContent, field.innerText);
    await p.line();
    assert.equal(sentOf(p).company, field.innerText);
    p.close();
    field.style.display = 'none';
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
    p.close();
    field.style.display = 'block';
    field.innerText = '公司.tw';
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
  }
});

// 舊版公司資訊只剩整區公開文字，沒有公司欄編號或固定排版。
function sectionPage(text, canonical, en = false) {
  const p = page({ en });
  p.context.companyZh = p.context.companyEn = '';
  p.context.pj.companyCanonical = canonical;
  const section = companyField(p, 'section', text);
  return { p, section };
}

test('無固定欄位的公司資訊可辨認同行、換行及中英文完整名稱', async () => {
  for (const [label, name, en] of [['公司名稱：', '曜鼎科技有限公司', false], ['Company Name:', 'Wave Co., Ltd.', true]]) {
    for (const gap of [' ', '\n', '\r\n\n']) {
      const { p } = sectionPage('公司資訊 COMPANY INFO\n' + label + gap + name + '\n統一編號：\n12345678', name, en);
      p.open();
      assert.equal(p.elements.shareCompany.textContent, name);
      await p.line();
      assert.equal(sentOf(p).company, name);
      assert.doesNotMatch(JSON.stringify(p.sent), /統一編號|12345678/);
    }
  }
});

test('沒有公開完整比對、語言不符、網址、只在截短後相同都不能取用正式名稱', () => {
  const name = '曜鼎科技有限公司';
  for (const [text, canonical] of [
    ['公司名稱：\n統一編號：\n' + name, name], ['公司名稱：' + name + '分公司', name],
    ['公司名稱：' + name, name + '分公司'], ['Company Name: ' + name, name],
    ['原公司名稱：' + name, name], ['公司名稱：' + name, undefined],
    ['公司名稱：公司.tw', '公司.tw'], ['公司名稱：' + '甲'.repeat(40), '甲'.repeat(39) + '乙'],
    ['公司名稱：' + '甲'.repeat(80), '甲'.repeat(79) + '乙']
  ]) {
    const { p } = sectionPage(text, canonical);
    p.open();
    assert.ok(p.elements.shareCompany.hidden, text);
  }
});

test('公司資訊整區或含文字的子層隱藏，即使 innerText 殘留完整名稱也不採用', () => {
  for (const hide of [
    s => { s.style.display = 'none'; }, s => { s.parentElement.style.opacity = '0'; },
    s => { s.closest = () => ({}); }, s => { s.getClientRects = () => []; },
    s => { s.children = [{ style: { opacity: '0' }, innerText: '星河', children: [] }]; },
    s => { s.children = [{ style: {}, innerText: '星河', children: [], hidden: true }]; }
  ]) {
    const { p, section } = sectionPage('公司名稱：星河', '星河');
    hide(section);
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
  }
});

test('公司欄與內層文字拒絕任何全透明色，保留可見中文公司名', async () => {
  const name = '曜鼎科技有限公司';
  for (const color of ['rgba(255,0,0,0)', 'rgba(255, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgb(255 0 0 / 0%)',
    'rgb(255, 0, 0)', 'rgba(255, 0, 0, 0.5)']) {
    const visible = color === 'rgb(255, 0, 0)' || color === 'rgba(255, 0, 0, 0.5)';
    for (const nested of [false, true]) {
      const { p, section } = sectionPage('公司名稱：\n' + name, name);
      if (nested) section.children = [{ style: { color }, innerText: name, children: [], getAttribute: () => null }];
      else section.style.color = color;
      p.open();
      assert.equal(p.elements.shareCompany.textContent, visible ? name : '', color);
      await p.line();
      assert.equal(JSON.stringify(p.sent).includes(name), visible, color);
      assert.equal(sentOf(p).company, visible ? name : '', color);
    }
  }
});

// 自訂標語會整個換掉預設標語，原本的公司粗體字就不在畫面上了。
function customSlogans(p, suffix, text) {
  delete p.elements['#previewCard #viewerCompanyStrong' + suffix];
  const field = visibleField(p, text);
  p.elements['#previewCard > #viewerSlogans' + suffix] = field;
  return field;
}

test('主資料公司在畫面上看不到時不分享：自訂標語換掉公司、公司資訊欄隱藏（重現驗收案例）', async () => {
  const p = page();
  p.context.companyZh = '隱藏公司';
  customSlogans(p, 'Zh', '很好的一天');
  companyField(p, 'Zh', '隱藏公司', true).style.display = 'none';
  companyField(p, 'section', '公司名稱：隱藏公司').style.display = 'none';
  p.context.pj.companyCanonical = '隱藏公司';
  p.open();
  assert.ok(p.elements.shareCompany.hidden);
  await p.line();
  assert.equal(sentOf(p).company, '');
  assert.doesNotMatch(JSON.stringify(p.sent), /隱藏公司/);
});

test('自訂標語中同語言、可見且完全相同的一整行公司名可以分享；只出現片段、隱藏或另一種語言不行', async () => {
  for (const [en, text, expected] of [
    [false, '很好的一天\n星河', '星河'], [true, 'Hello\nWave', 'Wave'],
    [false, '歡迎來到星河世界', ''], [false, '很好的一天', '']
  ]) {
    const p = page({ en });
    customSlogans(p, en ? 'En' : 'Zh', text);
    p.open();
    assert.equal(previewOf(p).company, expected, text);
    await p.line();
    assert.equal(sentOf(p).company, expected, text);
  }
  const hidden = page();
  customSlogans(hidden, 'Zh', '星河').style.display = 'none';
  hidden.open();
  assert.ok(hidden.elements.shareCompany.hidden);
  const otherLanguage = page({ en: true });
  customSlogans(otherLanguage, 'En', 'Hello');
  customSlogans(otherLanguage, 'Zh', 'Wave');
  otherLanguage.open();
  assert.ok(otherLanguage.elements.shareCompany.hidden);
});

test('公司粗體字被隱藏或不在畫面時不預設允許；改從同語言可見公司欄取回', async () => {
  for (const hide of [p => { p.strongs.Zh.style.display = 'none'; },
    p => { p.strongs.Zh.parentElement.style.opacity = '0'; },
    p => { delete p.elements['#previewCard #viewerCompanyStrongZh']; }]) {
    const p = page();
    hide(p);
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
    p.close();
    companyField(p, 'Zh', '星河科技');
    p.open();
    assert.equal(p.elements.shareCompany.textContent, '星河科技');
    await p.line();
    assert.equal(sentOf(p).company, '星河科技');
  }
});

test('公司與職稱的「未設定」「未提供」等佔位字不當成資料', async () => {
  for (const value of ['（未設定）', '(未設定)', '未提供', '未填寫', 'Not set', '（not provided）', 'N/A']) {
    const p = page();
    p.context.companyZh = p.context.titleZh = value;
    companyField(p, 'Zh', value);
    p.open();
    assert.ok(p.elements.shareCompany.hidden, value);
    assert.ok(p.elements.shareTitle.hidden, value);
    await p.line();
    assert.ok(!JSON.stringify(p.sent).includes(value), value);
  }
});

test('姓名在名片上被隱藏、不在畫面或只有佔位字時改用通用名稱；正常姓名照常顯示', async () => {
  for (const [en, hide] of [[false, p => { p.names.Zh.style.display = 'none'; }],
    [false, p => { p.names.Zh.closest = () => ({}); }],
    [true, p => { delete p.elements['#previewCard > #viewerNameEn']; }],
    [false, p => { p.context.nameZh = '（未設定）'; }]]) {
    const p = page({ en });
    hide(p);
    p.open();
    const fallback = en ? 'Digital Card' : '電子名片';
    assert.equal(p.elements.shareName.textContent, fallback);
    await p.line();
    assert.equal(sentOf(p).name, fallback);
    assert.doesNotMatch(JSON.stringify(p.sent), /王小明|Alex Lee|未設定/);
  }
});

test('長職稱與長公司完整換行，文字區右側留白給金弧（320px 與 390px 預覽、LINE 卡片）', async () => {
  const p = page();
  p.context.titleZh = '工程專案執行長兼行銷策略發展顧問';
  p.context.companyZh = '晨曦跨領域數位整合行銷管理顧問股份有限公司';
  p.open();
  assert.equal(p.elements.shareTitle.textContent, p.context.titleZh);
  assert.equal(p.elements.shareCompany.textContent, p.context.companyZh);
  await p.line();
  assert.deepEqual(sentOf(p), previewOf(p));
  assert.match(shareCss, /#cardShare #shareName, #cardShare #shareTitle, #cardShare #shareCompany \{ max-width: 80%; \}/);
  // 預覽寬度 = min(390, 94vw) - 40，內距 24：文字右緣須在金弧起點（78%）左側。
  for (const viewport of [320, 390]) {
    const art = Math.min(390, viewport * 0.94) - 40;
    assert.ok(24 + (art - 48) * 0.8 < art * 0.78, viewport + 'px 文字不壓到金弧');
  }
  // LINE 卡片約 300px 寬、內距 24px，文字區留 20%。
  assert.ok(24 + 252 * 0.8 < 300 * 0.78);
});
