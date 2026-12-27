import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const cardHtml = readFileSync(new URL('../card.html', import.meta.url), 'utf8');
const shareJs = readFileSync(new URL('../js/pages/card/share.js', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const asyncMatch = source.indexOf(`async function ${name}(`);
  const syncMatch = source.indexOf(`function ${name}(`);
  const start = asyncMatch !== -1 && (syncMatch === -1 || asyncMatch < syncMatch) ? asyncMatch : syncMatch;
  assert.notEqual(start, -1, `找不到函式 ${name}`);
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `找不到函式 ${name} 的結尾`);
  return source.slice(start, end + 2);
}

const shareCss = readFileSync(new URL('../css/card-share.css', import.meta.url), 'utf8');
const swUpdate = readFileSync(new URL('../js/common/sw-update.js', import.meta.url), 'utf8');

// 只取出名片頁裡「外部瀏覽器複製連結」與「分享模組載入失敗」用到的函式，在隔離環境執行。
function makeContext({ href = 'https://example.com/card.html?id=123#top', clipboardWriteImpl, execCommandResult = false, english = false } = {}) {
  const calls = { copied: [], toasts: [], prompts: [], alerts: [], replaced: [], reloads: 0, shares: 0 };
  const textarea = {
    value: '', style: {},
    setAttribute() {}, focus() {}, select() {}, setSelectionRange() {}, remove() {},
  };
  const trigger = { disabled: true, onclick: null };
  const status = { textContent: '' };
  const ctx = {
    console: { log() {}, error() {}, warn() {} },
    URL, URLSearchParams,
    navigator: {
      share() { calls.shares += 1; },
      clipboard: clipboardWriteImpl ? { writeText: clipboardWriteImpl } : undefined,
    },
    document: {
      body: { appendChild() {}, classList: { contains: name => name === 'lang-en' && english } },
      createElement() { return textarea; },
      execCommand() { return execCommandResult; },
      getElementById(id) { return id === 'openCardShare' ? trigger : id === 'shareStatus' ? status : null; },
    },
    window: {
      location: { href, reload() { calls.reloads += 1; } },
      history: { replaceState(_, unused, path) { calls.replaced.push(path); } },
    },
    localStorage: { getItem() { return english ? 'en' : 'zh'; } },
    showCopyToast(msg) { calls.toasts.push(msg); },
    prompt(msg, val) { calls.prompts.push({ msg, val }); },
    alert(msg) { calls.alerts.push(msg); },
  };
  vm.createContext(ctx);
  vm.runInContext(
    ['getCardShareFlow', 'clearCardShareReturnParams', 'enableCardShareUnavailableNotice', 'copyTextFallback',
      'copyUrlToClipboard', 'getExternalBrowserFriendlyUrl', 'copyExternalCardLink']
      .map(name => extractFunction(cardHtml, name)).join('\n\n'),
    ctx
  );
  return { ctx, calls, trigger, status };
}

test('舊藍金預覽彈窗、LINE 選人與登入跳轉已徹底移除，按鈕不再標示會開彈窗', () => {
  assert.doesNotMatch(cardHtml, /<dialog id="cardShare"|id="shareLine"|id="shareClose"|id="shareHeading"|share-art|shareBrand|shareStars|選擇 LINE 分享對象/);
  assert.doesNotMatch(cardHtml, /aria-controls="cardShare"|static\.line-scdn\.net\/liff|shareFlow\.resume|returnNotice/);
  const trigger = cardHtml.match(/<button[^>]*id="openCardShare"[^>]*>/)[0];
  assert.doesNotMatch(trigger, /aria-haspopup|aria-controls/);
  assert.match(trigger, /disabled/, '名片載入完成前不能按');
  assert.doesNotMatch(shareCss, /#cardShare\b|share-art|share-top|shareLine|::backdrop/);
  assert.doesNotMatch(shareJs, /liff|LIFF|shareTargetPicker|dialog/);
});

test('分享按鈕下方只有提示文字與預設隱藏的「複製名片連結」，不另開視窗', () => {
  const block = cardHtml.slice(cardHtml.indexOf('id="openCardShare"'), cardHtml.indexOf('<!-- 快速操作按鈕組 -->'));
  assert.match(block, /<p id="shareStatus" role="status" aria-live="polite"><\/p>/);
  assert.match(block, /<div id="cardShareFallback" hidden>/);
  assert.match(block, /<button type="button" class="btn btn-secondary" id="copyCardLink">\s*<span class="lang-zh">複製名片連結<\/span>\s*<span class="lang-en">Copy card link<\/span>/);
  assert.match(block, /<input type="text" id="cardLinkText" readonly hidden aria-label="[^"]+">/);
  assert.doesNotMatch(block, /<dialog|target="_blank"|window\.open/);
});

test('外部瀏覽器複製連結仍可用：複製帶外部開啟參數的網址', async () => {
  const { ctx, calls } = makeContext({ clipboardWriteImpl: async (url) => { calls.copied.push(url); } });
  ctx.copyExternalCardLink();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.copied, ['https://example.com/card.html?id=123&openExternalBrowser=1']);
  assert.deepEqual(calls.toasts, ['外部瀏覽器連結已複製！']);
  assert.equal(calls.shares, 0);
});

test('copyUrlToClipboard：clipboard API 失敗時會改用 execCommand 備援複製', async () => {
  const { ctx, calls } = makeContext({
    clipboardWriteImpl: async () => { throw new Error('denied'); },
    execCommandResult: true,
  });
  ctx.copyUrlToClipboard('https://example.com/card.html?id=123&openExternalBrowser=1');
  // 等 Promise reject microtask 跑完
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.toasts, ['連結已複製！']);
  assert.deepEqual(calls.prompts, []);
});

test('copyUrlToClipboard：沒有 clipboard 且備援複製失敗時，請使用者手動複製', () => {
  const { ctx, calls } = makeContext({ execCommandResult: false });
  ctx.copyUrlToClipboard('https://example.com/card.html?id=123&openExternalBrowser=1');
  assert.deepEqual(calls.prompts, [{ msg: '請手動複製連結：', val: 'https://example.com/card.html?id=123&openExternalBrowser=1' }]);
});

test('QR Code、外部瀏覽器與加入通訊錄維持各自獨立的按鈕和功能', () => {
  for (const name of ['showQRCode', 'copyExternalCardLink', 'openExternalBrowserFromLine', 'handleVCardClick',
    'downloadVCardFallback', 'shareVCardFileIfSupported', 'getCardShareUrl']) {
    extractFunction(cardHtml, name);
  }
  assert.match(cardHtml, /onclick="showQRCode\(\)"/);
  assert.match(cardHtml, /onclick="copyExternalCardLink\(\)"/);
  assert.match(cardHtml, /onclick="handleVCardClick\(event\)"/);
  // 手機系統分享只留給「加入通訊錄」傳送聯絡人檔案，不用於分享名片。
  assert.match(extractFunction(cardHtml, 'shareVCardFileIfSupported'), /navigator\.canShare\(\{ files: \[file\] \}\)/);
});

test('分享模組沒下載成功或執行中斷：安全回傳空值，名片其他功能照常', () => {
  const { ctx } = makeContext();
  assert.equal(ctx.getCardShareFlow(), null);
  // 模組執行到一半中斷時，全域名稱會卡在「尚未完成」狀態，直接讀取會出錯。
  assert.throws(() => vm.runInContext("const cardShareFlow = (() => { throw new Error('模組中斷'); })();", ctx), /模組中斷/);
  assert.equal(ctx.getCardShareFlow(), null);
  const loaded = makeContext();
  vm.runInContext('const cardShareFlow = { ready() {} };', loaded.ctx);
  assert.equal(typeof loaded.ctx.getCardShareFlow().ready, 'function');
});

test('分享模組沒載入時：按分享名片只在按鈕下方說明原因，不跳視窗、不重新整理、不分享或複製', () => {
  for (const english of [false, true]) {
    const { ctx, calls, trigger, status } = makeContext({ english });
    ctx.enableCardShareUnavailableNotice();
    assert.equal(trigger.disabled, false);
    trigger.onclick();
    assert.match(status.textContent, english ? /Sharing could not load/ : /分享功能暫時無法載入/);
    assert.equal(calls.alerts.length + calls.prompts.length, 0, '不跳視窗');
    assert.equal(calls.reloads + calls.shares + calls.copied.length, 0);
  }
});

test('歷史分享的 LINE 登入返回參數一律安靜清掉，不重送；一般網址與其他參數不動', () => {
  const back = makeContext({ href: 'https://example.com/card.html?id=abc&shareLine=1&code=fake&state=test&liffClientId=1&liffRedirectUri=x&error=e&error_description=d#x' });
  back.ctx.clearCardShareReturnParams();
  assert.deepEqual(back.calls.replaced, ['/card.html?id=abc']);
  const liff = makeContext({ href: 'https://example.com/card.html?id=abc&liff.state=%2F&liff.referrer=x' });
  liff.ctx.clearCardShareReturnParams();
  assert.deepEqual(liff.calls.replaced, ['/card.html?id=abc']);
  const normal = makeContext({ href: 'https://example.com/card.html?id=abc&code=keep' });
  normal.ctx.clearCardShareReturnParams();
  assert.deepEqual(normal.calls.replaced, []);
  assert.equal(back.calls.shares + liff.calls.shares, 0, '清參數時不分享');
});

test('名片頁載入時先清歷史回跳參數再讀名片編號，模組載入成功才開放分享，失敗改顯示說明', () => {
  const start = cardHtml.indexOf("document.addEventListener('DOMContentLoaded', function () {\n  (async function () {");
  const flow = cardHtml.slice(start, cardHtml.indexOf('function applyOwnerThemeToWholePage', start));
  assert.ok(flow.indexOf('clearCardShareReturnParams();') < flow.indexOf("params.get('id')"));
  assert.match(flow, /const shareFlow = getCardShareFlow\(\);/);
  assert.match(flow, /if \(shareFlow\) shareFlow\.ready\(\);\n\s+else enableCardShareUnavailableNotice\(\);/);
  assert.doesNotMatch(flow, /resume|returnNotice/);
});

test('LINE 內建瀏覽器說明改為頁面內預設收合的 details，放在快速操作列下方、底部導覽上方，不浮層不位移', () => {
  const start = cardHtml.indexOf('<details id="lineBrowserBanner"');
  assert.notEqual(start, -1);
  assert.equal(cardHtml.match(/id="lineBrowserBanner"/g).length, 1, '只有一個');
  const block = cardHtml.slice(start, cardHtml.indexOf('</details>', start));
  assert.doesNotMatch(cardHtml.slice(start, start + 80), /\bopen\b/, '預設收合');
  assert.match(block, /<summary class="line-browser-banner-summary">加入通訊錄說明<\/summary>/);
  assert.match(block, /class="line-browser-banner-btn primary" onclick="openExternalBrowserFromLine\(\)"/);
  assert.match(block, /class="line-browser-banner-btn secondary" onclick="copyExternalCardLink\(\)"/);
  assert.match(block, /class="line-browser-banner-btn ghost" onclick="dismissLineBrowserBanner\(\)"/);
  // 位置：留下資料按鈕之後、分享區結束前，底部導覽之前。
  assert.ok(start > cardHtml.indexOf('onclick="openLeadModal()"'));
  assert.ok(start < cardHtml.indexOf('<nav class="bottom-nav">'));
  const css = cardHtml.slice(cardHtml.indexOf('.line-browser-banner {'), cardHtml.indexOf('.line-browser-banner-title {'));
  assert.match(css, /display: none;/, '平常隱藏，LINE 內才加 show');
  assert.doesNotMatch(css, /position:\s*fixed|transform|animation|z-index/);
  assert.match(css, /max-width: 100%/, '窄螢幕不撐破');
  assert.doesNotMatch(cardHtml.slice(cardHtml.indexOf('.line-browser-banner-btn {'), cardHtml.indexOf('.line-browser-banner-btn.primary')), /transform|transition/);
});

test('LINE 說明列沿用原本顯示與「繼續瀏覽」隱藏機制：非 LINE 不顯示，關閉後整塊隱藏並記住', () => {
  const banner = { dataset: {}, classes: new Set(), classList: null };
  banner.classList = { add: c => banner.classes.add(c), remove: c => banner.classes.delete(c) };
  const store = {};
  const timers = [];
  const ctx = {
    URL, navigator: { userAgent: 'Mozilla/5.0 Line/14.0.0' },
    document: { getElementById: id => id === 'lineBrowserBanner' ? banner : null },
    window: { location: { href: 'https://example.com/card.html?id=abc' }, setTimeout: fn => timers.push(fn) },
    sessionStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }
  };
  vm.createContext(ctx);
  vm.runInContext(['isLineInAppBrowser', 'getLineBannerDismissKey', 'initLineBrowserBanner', 'dismissLineBrowserBanner',
    'suppressLineBrowserBanner'].map(name => extractFunction(cardHtml, name)).join('\n\n'), ctx);
  ctx.initLineBrowserBanner();
  timers.shift()();
  assert.ok(banner.classes.has('show'), 'LINE 內出現這一行');
  ctx.dismissLineBrowserBanner();
  assert.ok(!banner.classes.has('show'), '按繼續瀏覽後整塊隱藏');
  ctx.initLineBrowserBanner();
  assert.equal(timers.length, 0, '同一頁記住已關閉，不再出現');
  ctx.navigator.userAgent = 'Mozilla/5.0 Safari';
  ctx.initLineBrowserBanner();
  assert.equal(timers.length, 0, '非 LINE 瀏覽器不顯示');
});

test('公開名片頁不顯示「已有新版可使用」橫幅；其他頁共用的更新提醒原樣保留', () => {
  assert.match(shareCss, /#uvacoSwUpdateToast \{ display: none !important; \}/);
  assert.match(cardHtml, /css\/card-share\.css\?v=/, '這份樣式只由名片頁載入');
  assert.match(swUpdate, /已有新版可使用/);
  assert.match(swUpdate, /data-action="later">稍後/);
  assert.match(swUpdate, /data-action="reload">更新/);
});
