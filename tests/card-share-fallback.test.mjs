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

test('「分享名片」打開交換面板：按鈕標示會開對話框，面板含藍金預覽、本機 QR、LINE 好友碼切換、LINE 傳送、下載、手動分享與預設隱藏的複製區', () => {
  const trigger = cardHtml.match(/<button[^>]*id="openCardShare"[^>]*>/)[0];
  assert.match(trigger, /aria-haspopup="dialog"/);
  assert.match(trigger, /aria-controls="cardExchange"/);
  assert.match(trigger, /disabled/, '名片載入完成前不能按');
  const start = cardHtml.indexOf('<dialog id="cardExchange"');
  assert.notEqual(start, -1);
  const panel = cardHtml.slice(start, cardHtml.indexOf('</dialog>', start));
  for (const id of ['exchangeHeading', 'exchangeClose', 'exchangePlatform', 'exchangeName', 'exchangeTitle', 'exchangeCompany',
    'exchangeShowCard', 'exchangeShowLine', 'exchangeQr', 'exchangeQrRetry', 'exchangeLine', 'exchangeDownload', 'exchangeNative',
    'exchangeStatus', 'cardShareFallback', 'copyCardLink', 'cardLinkText']) {
    assert.equal(cardHtml.match(new RegExp('id="' + id + '"', 'g'))?.length, 1, id + ' 只出現一次且在面板內');
    assert.match(panel, new RegExp('id="' + id + '"'), id);
  }
  assert.match(panel, /<div id="cardShareFallback" hidden>/);
  assert.match(panel, /id="exchangeShowLine" aria-pressed="false" hidden/, 'LINE 好友碼預設隱藏，有合格連結才出現');
  assert.match(panel, /<input type="text" id="cardLinkText" readonly hidden aria-label="[^"]+">/);
  assert.doesNotMatch(panel, /target="_blank"|window\.open|onclick=/);
  // 舊 B 版的分享預覽元素不再存在。
  assert.doesNotMatch(cardHtml, /<dialog id="cardShare"|id="shareLine"|id="shareBrand"|id="shareStars"/);
  // 樣式只作用在交換面板、回傳視窗與訪客按鈕；平台字是 9～10px 常規灰藍。
  assert.match(shareCss, /\.exchange-platform \{[^}]*font-size: 9\.5px;[^}]*font-weight: 400;[^}]*color: #9fb0cf;/);
  assert.match(shareCss, /\.exchange-name \{[^}]*font-size: clamp\(19px, 5\.6vw, 23px\)/);
  assert.match(shareCss, /\.exchange-company \{[^}]*font-size: 13\.5px;[^}]*color: #ffffff;/);
  assert.match(shareCss, /max-height: 92dvh;[^}]*overflow: auto;/, '小螢幕可捲動');
  assert.doesNotMatch(shareCss, /(?:^|\})\s*(?:body|html|\.btn|button|\.card)\s*[{,]/, '不改全站共用樣式');
  assert.doesNotMatch(shareJs, /innerHTML/);
});

test('分享按鈕下方只有說明文字與預設隱藏的訪客按鈕組；回傳確認視窗獨立存在', () => {
  const block = cardHtml.slice(cardHtml.indexOf('id="openCardShare"'), cardHtml.indexOf('<!-- 快速操作按鈕組 -->'));
  assert.match(block, /<p id="shareStatus" role="status" aria-live="polite"><\/p>/);
  assert.match(block, /<div id="cardExchangeVisitor" class="exchange-visitor" hidden>/);
  assert.match(block, /<a id="visitorAddLine" class="visitor-btn visitor-btn-line" target="_blank" rel="noopener noreferrer" hidden>/);
  assert.match(block, /id="visitorSaveContact" class="visitor-btn visitor-btn-save"/);
  assert.match(block, /id="visitorReturnCard" class="visitor-btn visitor-btn-return"/);
  assert.doesNotMatch(block.slice(block.indexOf('cardExchangeVisitor')), /class="btn /, '訪客三鈕不再用舊 .btn，避免被舊樣式改色');
  // 訪客三鈕的定稿配色、統一寬度直排、hidden 一定隱藏。
  assert.match(shareCss, /#cardExchangeVisitor \[hidden\] \{ display: none !important; \}/);
  assert.match(shareCss, /\.exchange-visitor-actions \{[^}]*flex-direction: column;/);
  assert.match(shareCss, /\.visitor-btn \{[^}]*width: 100% !important;/);
  // 隱藏的訪客按鈕：規則要比 .visitor-btn 更具體，且出現在它之後，才不會被 display:flex 蓋掉。
  const hiddenRule = '#cardExchangeVisitor .visitor-btn[hidden] { display: none !important; }';
  assert.ok(shareCss.includes(hiddenRule), '有 .visitor-btn[hidden] 隱藏規則');
  assert.ok(shareCss.lastIndexOf(hiddenRule) > shareCss.lastIndexOf('#cardExchangeVisitor .visitor-btn {'), '隱藏規則在顯示規則之後');
  assert.match(shareCss, /\.visitor-btn-line \{ background: #087945 !important; color: #ffffff !important;/);
  assert.match(shareCss, /\.visitor-btn-save \{ background: #1765dc !important; color: #ffffff !important;/);
  assert.match(shareCss, /\.visitor-btn-return \{ background: #ffffff !important; color: #112442 !important; border-color: #112442 !important;/);
  // 回傳確認視窗沿用同一套藍金卡面；矮螢幕縮小交換面板間距。
  assert.match(shareCss, /#cardExchange \.exchange-art, #cardReturn \.exchange-art \{/);
  assert.match(shareCss, /#cardExchange \.exchange-platform, #cardReturn \.exchange-platform \{[^}]*font-size: 9\.5px;[^}]*color: #9fb0cf;/);
  assert.match(shareCss, /@media \(max-height: 700px\) \{[^@]*#cardExchange \.exchange-qr-box \{ width: min\(176px, 100%\); min-height: 176px;/);
  assert.doesNotMatch(block, /<dialog|window\.open|id="cardShareFallback"/);
  assert.match(cardHtml, /<dialog id="cardReturn" class="card-return" aria-labelledby="returnHeading" aria-describedby="returnBody">/);
  // 四個模組依序載入，版本一致。
  const scripts = [...cardHtml.matchAll(/<script src="js\/pages\/card\/([\w-]+)\.js\?v=(\w+)"><\/script>/g)].map(m => m[1] + '@' + m[2]);
  const version = cardHtml.match(/css\/card-share\.css\?v=(\w+)/)[1];
  assert.deepEqual(scripts, ['share-public', 'share-line', 'share', 'card-return'].map(name => name + '@' + version));
});

test('QR 元件下載失敗後清掉記錄，「重新產生 QR Code」可以真的再下載一次', async () => {
  const appended = [];
  const ctx = {
    document: { createElement: () => ({ remove() { this.removed = true; } }), head: { appendChild: s => appended.push(s) } },
    Promise
  };
  vm.createContext(ctx);
  vm.runInContext("let __uvacoQrLibPromise = null; const UVACO_QRCODE_SCRIPT = 'x';\n" + extractFunction(cardHtml, 'loadQRCodeScript') +
    '\nthis.load = loadQRCodeScript;', ctx);
  const first = ctx.load();
  appended[0].onerror();
  await assert.rejects(first);
  assert.equal(appended[0].removed, true);
  ctx.load();
  assert.equal(appended.length, 2, '第二次會重新下載');
});

test('LINE 登入返回：分享模組可用時交給它讀完登入資料並清網址；模組沒載入或出錯時安靜清掉參數', async () => {
  const helpers = ['getCardShareLine', 'resumeCardShareLogin'].map(name => extractFunction(cardHtml, name)).join('\n\n');
  const { ctx, calls } = makeContext({ href: 'https://example.com/card.html?id=abc&shareLine=1&code=fake' });
  vm.runInContext(helpers, ctx);
  assert.equal(await ctx.resumeCardShareLogin(null), '');
  assert.deepEqual(calls.replaced, ['/card.html?id=abc'], '沒有分享模組就安靜清掉');

  const withLine = makeContext({ href: 'https://example.com/card.html?id=abc&shareLine=1' });
  vm.runInContext(helpers + "\nvar cardShareLine = { resume: async () => { globalThis.resumed = (globalThis.resumed || 0) + 1; return 'choose'; } };", withLine.ctx);
  assert.equal(await withLine.ctx.resumeCardShareLogin({ ready() {} }), 'choose');
  assert.equal(withLine.ctx.resumed, 1);
  assert.deepEqual(withLine.calls.replaced, [], '由分享模組自己清網址');

  const broken = makeContext({ href: 'https://example.com/card.html?id=abc&liff.state=x' });
  vm.runInContext(helpers + "\nvar cardShareLine = { resume: async () => { throw new Error('壞了'); } };", broken.ctx);
  assert.equal(await broken.ctx.resumeCardShareLogin({ ready() {} }), '');
  assert.deepEqual(broken.calls.replaced, ['/card.html?id=abc']);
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

test('名片頁載入時先處理 LINE 登入返回（清成乾淨網址）再讀名片編號；模組載入成功才開放分享與訪客回傳，失敗改顯示說明', () => {
  const start = cardHtml.indexOf("document.addEventListener('DOMContentLoaded', function () {\n  (async function () {");
  const flow = cardHtml.slice(start, cardHtml.indexOf('function applyOwnerThemeToWholePage', start));
  assert.match(flow, /const shareFlow = getCardShareFlow\(\);/);
  assert.ok(flow.indexOf('const returnNotice = await resumeCardShareLogin(shareFlow);') < flow.indexOf("params.get('id')"));
  assert.match(flow, /if \(shareFlow\) shareFlow\.ready\(returnNotice\);\n\s+else enableCardShareUnavailableNotice\(\);/);
  assert.match(flow, /const returnFlow = getCardReturnFlow\(\);\n\s+if \(returnFlow\) returnFlow\.ready\(\);/);
  // 私人聯絡人預覽在讀名片前就結束，不會開放交換或回傳。
  assert.ok(flow.indexOf('await renderContactPreview(contactId);') < flow.indexOf('shareFlow.ready(returnNotice)'));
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
