import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// A 方案：按「分享名片」當下直接叫出手機分享面板，只分享乾淨的公開名片網址。
const source = readFileSync(new URL('../js/pages/card/share.js', import.meta.url), 'utf8');
const endpoint = 'https://stanley00316.github.io/Electronic-business-card--4/card.html';
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const settle = () => new Promise(resolve => setImmediate(resolve));

// 模擬頁面上的按鈕、提示文字與備援區；手機分享、剪貼簿、跳窗、換頁都換成記錄器，不真的連線或分享。
function page({ id = a, search, en = false, context: patch = {}, share = 'success', canShare,
  clipboard = 'ok', execCommand = false } = {}) {
  const calls = { shares: [], canShare: [], copied: [], exec: 0, leaks: [] };
  const state = { en, share, clipboard, execCommand };
  const element = extra => ({
    hidden: false, disabled: false, textContent: '', value: '', attrs: {}, focused: 0, selected: 0,
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    focus() { this.focused++; }, select() { this.selected++; }, ...extra
  });
  const elements = {
    openCardShare: element({ disabled: true }),
    shareStatus: element(),
    cardShareFallback: element({ hidden: true }),
    copyCardLink: element(),
    cardLinkText: element({ hidden: true })
  };
  const location = { pathname: '/card.html', search: search ?? '?id=' + id };
  const context = {
    userId: id, card: { user_id: id.toLowerCase(), is_visible: true }, pj: {},
    nameZh: '王小明', nameEn: 'Alex Lee', ...patch
  };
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
    clipboard: {
      async writeText(text) {
        if (state.clipboard !== 'ok') throw new Error('拒絕');
        calls.copied.push(text);
      }
    }
  };
  if (canShare !== undefined) navigator.canShare = data => { calls.canShare.push(data); if (canShare === 'throw') throw new Error('x'); return canShare; };
  const leak = name => () => { calls.leaks.push(name); };
  const document = {
    body: { classList: { contains: name => name === 'lang-en' && state.en }, appendChild() {} },
    getElementById: key => elements[key] || null,
    createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() {} }),
    execCommand() { calls.exec++; return state.execCommand; }
  };
  const window = { open: leak('window.open') };
  const flow = vm.runInNewContext(source + '\ncardShareFlow', {
    document, location, navigator, window, URLSearchParams, URL, Promise,
    __uvacoPublicCardContext: context,
    alert: leak('alert'), prompt: leak('prompt'), confirm: leak('confirm'),
    history: { replaceState: leak('history.replaceState'), pushState: leak('history.pushState') }
  });
  return {
    flow, elements, context, calls, state, location, navigator,
    ready() { flow.ready(); return this; },
    click() { return elements.openCardShare.onclick(); },
    copy() { return elements.copyCardLink.onclick(); }
  };
}

test('兩位主人：按下當下立刻叫出手機分享，只帶 url 一個欄位，網址是各自乾淨的公開名片網址', async () => {
  for (const id of [a, b]) {
    const p = page({ id }).ready();
    assert.equal(p.elements.openCardShare.disabled, false);
    p.click();
    // 還沒等待任何事情就已經呼叫，手機才會允許開啟分享面板。
    assert.equal(p.calls.shares.length, 1);
    assert.deepEqual(Object.keys(p.calls.shares[0]), ['url']);
    assert.equal(p.calls.shares[0].url, endpoint + '?id=' + id);
    await settle();
    assert.equal(p.elements.shareStatus.textContent, '');
    assert.equal(p.elements.cardShareFallback.hidden, true);
    assert.deepEqual(p.calls.copied, [], '分享成功不自動複製');
    assert.deepEqual(p.calls.leaks, []);
  }
});

test('網址去掉所有額外參數、#、openExternalBrowser、問候語與標題，大寫編號轉成小寫', async () => {
  // 用含 a～f 字母的編號，才能真的驗到大寫轉小寫。
  const lower = 'abcdef12-3456-4abc-9def-0123456789ab';
  const upper = lower.toUpperCase();
  assert.notEqual(upper, lower);
  const p = page({ id: upper, search: '?id=' + upper + '&openExternalBrowser=1&greeting=%E4%BD%A0%E5%A5%BD&title=x&utm_source=line' }).ready();
  p.click();
  assert.equal(p.calls.shares[0].url, endpoint + '?id=' + lower);
  assert.doesNotMatch(p.calls.shares[0].url, /openExternalBrowser|greeting|title|utm|#/);
  assert.equal(p.calls.shares[0].text, undefined);
  assert.equal(p.calls.shares[0].title, undefined);
  await settle();
});

test('NFC 入口：換成名片編號後才可分享，分享的是同一張名片', async () => {
  const p = page({ search: '?nfc=card-001' });
  p.ready();
  assert.equal(p.elements.openCardShare.disabled, true, '還沒換成名片編號時不能分享');
  p.location.search = '?id=' + a;
  p.ready();
  assert.equal(p.elements.openCardShare.disabled, false);
  p.click();
  assert.equal(p.calls.shares[0].url, endpoint + '?id=' + a);
  await settle();
});

test('未公開、管理員停用、草稿、私人預覽、編號錯誤或網址不符：按鈕停用，按了也不分享', () => {
  const cases = [
    { context: { card: { user_id: a, is_visible: false } } },
    { context: { card: { user_id: a } } },
    { context: { card: { user_id: a, is_visible: true, admin_disabled: true } } },
    { context: { card: { user_id: a, is_visible: true, is_draft: true } } },
    { context: { pj: { status: 'draft' } } },
    { context: { pj: { isDraft: true } } },
    { context: { card: { user_id: b, is_visible: true } } },
    { context: { card: null } },
    { context: { userId: 'abc' }, search: '?id=abc' },
    { search: '?id=' + b },
    { search: '?id=' + a + '&id=' + b },
    { search: '?id=' + a + '&contact=x' },
    { search: '?id=' + a + '&draft=1' },
    { search: '?id=' + a + '&preview=1' },
    { search: '' }
  ];
  for (const options of cases) {
    const p = page(options).ready();
    assert.equal(p.elements.openCardShare.disabled, true, JSON.stringify(options));
    p.click();
    assert.equal(p.calls.shares.length, 0, JSON.stringify(options));
    assert.equal(p.elements.cardShareFallback.hidden, true, '不提供複製');
  }
});

test('防連點：分享面板開著時再按不會重複叫出；結束後按鈕恢復可再分享', async () => {
  let finish;
  const p = page({ share: () => new Promise(resolve => { finish = resolve; }) }).ready();
  p.click();
  p.click();
  p.click();
  assert.equal(p.calls.shares.length, 1);
  assert.equal(p.elements.openCardShare.disabled, true);
  assert.equal(p.elements.openCardShare.attrs['aria-busy'], 'true');
  finish();
  await settle();
  assert.equal(p.elements.openCardShare.disabled, false);
  assert.equal(p.elements.openCardShare.attrs['aria-busy'], undefined);
  p.state.share = 'success';
  p.click();
  assert.equal(p.calls.shares.length, 2);
  await settle();
});

test('使用者取消分享：安靜結束，不顯示訊息、不出現複製選項、不自動複製，可立即重試', async () => {
  const p = page({ share: 'AbortError' }).ready();
  p.click();
  await settle();
  assert.equal(p.elements.shareStatus.textContent, '');
  assert.equal(p.elements.cardShareFallback.hidden, true);
  assert.deepEqual(p.calls.copied, []);
  assert.equal(p.calls.exec, 0);
  assert.equal(p.elements.openCardShare.disabled, false);
  p.state.share = 'success';
  p.click();
  assert.equal(p.calls.shares.length, 2);
  await settle();
  assert.deepEqual(p.calls.leaks, []);
});

test('權限不足、技術錯誤或同步拋錯：提供「複製名片連結」選項與說明，但不自動複製、不跳視窗', async () => {
  for (const share of ['NotAllowedError', 'DataError', 'TypeError', 'throw']) {
    for (const en of [false, true]) {
      const p = page({ share, en }).ready();
      p.click();
      await settle();
      assert.equal(p.elements.cardShareFallback.hidden, false, share);
      assert.equal(p.elements.cardLinkText.hidden, true, '還沒按複製前不顯示網址');
      assert.match(p.elements.shareStatus.textContent, en ? /Sharing did not finish/ : /分享沒有完成/);
      assert.deepEqual(p.calls.copied, [], '不自動複製');
      assert.equal(p.calls.exec, 0);
      assert.deepEqual(p.calls.leaks, [], '沒有 alert、prompt、另開視窗或換頁');
      assert.equal(p.elements.openCardShare.disabled, false, '可再按分享重試');
    }
  }
});

test('瀏覽器沒有分享能力（例如部分 LINE 內建瀏覽器或電腦）：直接提供複製選項，不呼叫分享', async () => {
  const p = page().ready();
  delete p.navigator.share;
  p.click();
  assert.equal(p.calls.shares.length, 0);
  assert.equal(p.elements.cardShareFallback.hidden, false);
  assert.match(p.elements.shareStatus.textContent, /無法直接分享/);
  assert.deepEqual(p.calls.copied, []);

  for (const canShare of [false, 'throw']) {
    const q = page({ canShare, en: true }).ready();
    q.click();
    assert.equal(q.calls.shares.length, 0, String(canShare));
    assert.equal(JSON.stringify(q.calls.canShare), JSON.stringify([{ url: endpoint + '?id=' + a }]));
    assert.match(q.elements.shareStatus.textContent, /cannot share directly/);
    assert.equal(q.elements.cardShareFallback.hidden, false);
  }
  const ok = page({ canShare: true }).ready();
  ok.click();
  assert.equal(ok.calls.shares.length, 1, '可分享時照常叫出分享面板');
  await settle();
});

test('按「複製名片連結」才複製乾淨網址，並顯示已複製；再按分享時收起複製選項', async () => {
  const p = page({ share: 'NotAllowedError' }).ready();
  p.click();
  await settle();
  await p.copy();
  assert.deepEqual(p.calls.copied, [endpoint + '?id=' + a]);
  assert.equal(p.elements.shareStatus.textContent, '已複製名片連結。');
  assert.equal(p.elements.cardLinkText.hidden, true);
  p.state.share = 'success';
  p.click();
  assert.equal(p.elements.cardShareFallback.hidden, true);
  assert.equal(p.elements.shareStatus.textContent, '');
  await settle();
});

test('剪貼簿被拒時改用舊方法；兩種都失敗就在頁面上顯示連結讓人長按複製，不跳視窗', async () => {
  const backup = page({ clipboard: 'deny', execCommand: true, en: true }).ready();
  await backup.copy();
  assert.equal(backup.calls.exec, 1);
  assert.equal(backup.elements.shareStatus.textContent, 'Card link copied.');
  assert.equal(backup.elements.cardLinkText.hidden, true);

  const manual = page({ clipboard: 'deny', execCommand: false }).ready();
  await manual.copy();
  assert.equal(manual.elements.cardLinkText.hidden, false);
  assert.equal(manual.elements.cardLinkText.value, endpoint + '?id=' + a);
  assert.equal(manual.elements.cardLinkText.focused, 1);
  assert.equal(manual.elements.cardLinkText.selected, 1);
  assert.match(manual.elements.shareStatus.textContent, /長按下方連結/);
  assert.deepEqual(manual.calls.leaks, []);
  assert.equal(manual.elements.copyCardLink.disabled, false, '可再按一次');
});

test('複製前再確認名片仍公開；名片被隱藏後不複製、收起備援區並停用分享', async () => {
  const p = page({ share: 'NotAllowedError' }).ready();
  p.click();
  await settle();
  p.context.card.is_visible = false;
  await p.copy();
  assert.deepEqual(p.calls.copied, []);
  assert.equal(p.calls.exec, 0);
  assert.equal(p.elements.cardShareFallback.hidden, true);
  assert.equal(p.elements.openCardShare.disabled, true);
  assert.match(p.elements.shareStatus.textContent, /目前無法分享/);
});

test('分享期間名片被隱藏：結束後按鈕維持停用，不能再分享', async () => {
  let finish;
  const p = page({ share: () => new Promise(resolve => { finish = resolve; }) }).ready();
  p.click();
  p.context.card.admin_disabled = true;
  finish();
  await settle();
  assert.equal(p.elements.openCardShare.disabled, true);
});

test('複製防連點：複製進行中再按只複製一次', async () => {
  let release;
  const p = page().ready();
  p.navigator.clipboard.writeText = text => new Promise(resolve => { release = () => { p.calls.copied.push(text); resolve(); }; });
  const first = p.copy();
  await p.copy();
  assert.equal(p.elements.copyCardLink.disabled, true);
  release();
  await first;
  assert.equal(p.calls.copied.length, 1);
  assert.equal(p.elements.copyCardLink.disabled, false);
});

test('分享模組不再下載 LINE 元件、不登入、不開預覽視窗或新頁，也不改網址', () => {
  assert.doesNotMatch(source, /liff|LIFF|shareTargetPicker|line-scdn|showModal|dialog|createElement\('script'\)|window\.open|location\.(?:href|assign|replace)|history\.|alert\(|prompt\(|confirm\(|openExternalBrowser=1|shareLine|曜鼎科技|flex/);
  assert.match(source, /navigator\.share\(\{ url \}\)/);
});
