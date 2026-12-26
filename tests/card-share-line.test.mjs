import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/pages/card/share.js', import.meta.url), 'utf8');
const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';

// 所有網路與選人操作都換成記錄器，不連線也不傳訊息。
function page({ id = a, en = false, configured = true, extra = '', sdk = {}, failLoad = false } = {}) {
  const elements = {};
  const sent = [], fallback = [], scripts = [], login = [];
  const location = { pathname: '/card.html', search: '?id=' + id + extra };
  const context = {
    card: { user_id: id, is_visible: true }, userId: id, pj: {},
    nameZh: '王小明', companyZh: '星河', nameEn: 'Alex Lee', companyEn: 'Wave'
  };
  const window = {};
  const document = {
    body: { classList: { contains: () => en } },
    getElementById(key) {
      return elements[key] ??= { setAttribute() {}, showModal() { this.open = true; }, close() { this.open = false; } };
    },
    querySelector(selector) { return elements[selector] || null; },
    createElement() { return { remove() {} }; },
    head: { appendChild(script) {
      scripts.push(script.src);
      if (failLoad) return script.onerror();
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
  const flow = vm.runInNewContext((configured ? source : source.replace("CARD_SHARE_LIFF_ID = '2008810712-g2yI0a0o'", "CARD_SHARE_LIFF_ID = ''")) + '\ncardShareFlow', {
    getComputedStyle: node => node.style,
    window, document, URL, URLSearchParams, location, setTimeout, clearTimeout, __uvacoPublicCardContext: context,
    shareOtherWays: (...args) => fallback.push(args),
    history: { replaceState(_, unused, path) { location.search = new URL(path, endpoint).search; } }
  });
  return { flow, elements, context, sent, fallback, login, scripts, location,
    open() { flow.ready(); elements.openCardShare.onclick(); },
    line() { return elements.shareLine.onclick(); } };
}

test('兩位不同主人與語言各送單張，只有按鈕帶乾淨網址', async () => {
  for (const [id, en, name, company] of [[a, false, '王小明', '星河'], [b, true, 'Alex Lee', 'Wave']]) {
    const p = page({ id, en, extra: '&utm=test&nfc=extra&openExternalBrowser=0' });
    p.open();
    assert.equal(p.elements.shareName.textContent, name);
    assert.equal(p.elements.shareCompany.textContent, company);
    assert.equal(p.scripts.length, 0);
    await Promise.all([p.line(), p.line()]);
    assert.deepEqual(p.scripts, ['https://static.line-scdn.net/liff/edge/2/sdk.js']);
    assert.equal(p.sent.length, 1);
    assert.equal(p.sent[0].length, 1);
    const msg = p.sent[0][0];
    assert.equal(msg.type, 'flex');
    assert.equal(msg.contents.type, 'bubble');
    const body = msg.contents.body;
    assert.equal(body.background.type, 'linearGradient');
    assert.equal(body.contents[3].text, name);
    assert.equal(body.contents[4].text, company);
    const button = body.contents.at(-1);
    assert.equal(button.type, 'button');
    assert.equal(button.action.type, 'uri');
    assert.equal(button.action.uri, endpoint + '?id=' + id + '&openExternalBrowser=1');
    assert.equal(button.action.label, p.elements.shareCta.textContent);
    assert.equal(JSON.stringify(msg).match(/https:|"action"/g).length, 2);
    assert.equal(p.fallback.length, 0);
  }
});

test('未設定時明確停用，另選其他方式才交給系統', async () => {
  const p = page({ configured: false, extra: '&tracking=test' });
  p.open();
  assert.ok(p.elements.shareLine.disabled);
  assert.match(p.elements.shareStatus.textContent, /尚未設定/);
  await p.line();
  assert.equal(p.scripts.length + p.fallback.length, 0);
  await p.elements.shareOther.onclick();
  assert.deepEqual(p.fallback, [[endpoint + '?id=' + a + '&openExternalBrowser=1', '王小明']]);
});

test('錯誤編號、私人資料、停用、未公開及草稿不啟用', () => {
  for (const options of [{ id: 'draft' }, { extra: '&draft=1' }, { extra: '&contact=x' }, { extra: '&id=' + b },
    { card: { user_id: b } }, { card: { admin_disabled: true } }, { card: { is_visible: false } }, { card: { is_draft: true } }]) {
    const p = page(options);
    Object.assign(p.context.card, options.card);
    p.open();
    assert.ok(p.elements.openCardShare.disabled);
    assert.ok(!p.elements.cardShare.open);
  }
});

test('空白、長字、網址及標籤不帶入隱藏語言或原始內容', async () => {
  const p = page({ en: true });
  p.context.nameEn = ' <img src=x>' + '瑩'.repeat(300);
  p.context.companyEn = 'https://example.org';
  p.open();
  assert.equal(p.elements.shareName.textContent, '瑩'.repeat(17) + '…');
  assert.ok(p.elements.shareCompany.hidden);
  await p.line();
  assert.doesNotMatch(JSON.stringify(p.sent), /example|img|星河|王小明/);
  p.elements.shareClose.onclick();
  p.context.nameEn = '';
  p.open();
  assert.equal(p.elements.shareName.textContent, 'Digital Card');
});

test('外部登入返回同張，清除登入參數，第二次點選才開選人', async () => {
  const p = page({ id: b, sdk: { isLoggedIn: () => false } });
  p.open();
  await p.line();
  assert.deepEqual(p.login, [endpoint + '?id=' + b + '&shareLine=1']);
  assert.equal(p.sent.length, 0);
  const back = page({ id: b, extra: '&shareLine=1&code=fake&state=test' });
  back.flow.ready(await back.flow.resume());
  assert.equal(back.location.search, '?id=' + b);
  assert.ok(back.elements.cardShare.open);
  assert.match(back.elements.shareLine.textContent, /選擇/);
  assert.equal(back.sent.length, 0);
  await back.line();
  assert.equal(back.sent.length, 1);
});

test('取消、拒絕、未開放及載入失敗可重試，均不複製或呼叫系統分享', async () => {
  for (const [options, hint] of [
    [{ sdk: { shareTargetPicker: () => undefined } }, /取消/],
    [{ sdk: { shareTargetPicker: async () => { throw Error(); } } }, /未完成/],
    [{ sdk: { isApiAvailable: () => false } }, /無法/],
    [{ sdk: { init: () => { throw Error(); } } }, /未完成/],
    [{ failLoad: true }, /未完成/]
  ]) {
    const p = page(options);
    p.open();
    await p.line();
    assert.match(p.elements.shareStatus.textContent, hint);
    assert.equal(p.elements.shareLine.disabled, false);
    assert.equal(p.fallback.length + p.sent.length, 0);
  }
});

test('載入時關閉或名片變更不開選人', async () => {
  for (const close of [true, false]) {
    const p = page();
    p.open();
    const task = p.line();
    if (close) p.elements.shareClose.onclick();
    else p.context.nameZh = '另一位';
    await task;
    assert.equal(p.sent.length, 0);
  }
});

test('姓名與公司都攔截中文網域、全形點及 IP，預覽與 LINE 不洩漏網址', async () => {
  for (const value of ['公司.tw', '服務：星河.台灣/名片', '公司。tw', '公司．com.tw',
    '192.0.2.1/path', '聯絡 203.0.113.7:8080', '[2001:db8::1]/path', '2001:db8::2']) {
    const p = page();
    p.context.nameZh = p.context.companyZh = value;
    p.open();
    assert.equal(p.elements.shareName.textContent, '電子名片', value);
    assert.equal(p.elements.shareCompany.hidden, true, value);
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
    const parts = p.sent[0][0].contents.body.contents;
    assert.equal(parts[3].text, name);
    assert.equal(parts[4].text, company);
  }
});

// 模擬公開欄位。開窗後背景不能操作，重新讀取會拿不到公司名。
function companyField(p, suffix, text, legacy = false) {
  const selector = suffix === 'trust' ? '#trustPanel.show > #trustCompanyRow > #trustCompanyName'
    : '#companyInfoSection #previewCompanyName' + suffix;
  const field = {
    children: [], innerText: text, textContent: '不可見的資料',
    style: { visibility: 'visible' }, parentElement: { style: { visibility: 'visible' } },
    closest: () => p.elements.cardShare.open ? {} : null,
    getClientRects: () => [{ width: 120, height: 24 }]
  };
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
    assert.equal(p.sent[0][0].contents.body.contents[4].text, expected);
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
    assert.equal(p.sent[0][0].contents.body.contents.length, 5);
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
    p.elements.shareClose.onclick();
    trust.style.display = 'none';
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
    p.elements.shareClose.onclick();
    p.context.companyZh = p.context.companyEn = '原有公司';
    companyField(p, en ? 'En' : 'Zh', '補充欄位');
    p.open();
    assert.equal(p.elements.shareCompany.textContent, '原有公司');
  }
});

test('登入返回在名片淡入後才讀取可見公司，不自動送出', async () => {
  const p = page();
  p.context.companyZh = '';
  const field = companyField(p, 'Zh', '星河科技');
  field.parentElement.style.opacity = '0';
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  p.elements.previewCard = { getAnimations: () => [{ animationName: 'slideCard', finished }] };
  p.flow.ready('choose');
  assert.ok(!p.elements.cardShare.open);
  field.parentElement.style.opacity = '1';
  finish();
  await finished;
  assert.equal(p.elements.shareCompany.textContent, '星河科技');
  assert.equal(p.sent.length, 0);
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
    assert.equal(p.sent[0][0].contents.body.contents[4].text, field.innerText);
    p.elements.shareClose.onclick();
    field.style.display = 'none';
    p.open();
    assert.ok(p.elements.shareCompany.hidden);
    p.elements.shareClose.onclick();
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
      assert.equal(p.sent[0][0].contents.body.contents[4].text, name);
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
    ['公司名稱：公司.tw', '公司.tw'], ['公司名稱：' + '甲'.repeat(40), '甲'.repeat(39) + '乙']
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
    }
  }
});
