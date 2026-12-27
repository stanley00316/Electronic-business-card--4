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

// 只取出名片頁裡「外部瀏覽器複製連結」與「分享模組載入失敗」用到的函式，在隔離環境執行。
function makeContext({ href = 'https://example.com/card.html?id=123#top', clipboardWriteImpl, execCommandResult = false, english = false } = {}) {
  const calls = { copied: [], toasts: [], prompts: [], alerts: [], replaced: [], reloads: 0, shares: 0 };
  const textarea = {
    value: '', style: {},
    setAttribute() {}, focus() {}, select() {}, setSelectionRange() {}, remove() {},
  };
  const trigger = { disabled: true, onclick: null };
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
      getElementById(id) { return id === 'openCardShare' ? trigger : null; },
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
  return { ctx, calls, trigger };
}

test('分享名片只走 LINE：移除「其他方式」與 shareOtherWays，不呼叫手機分享或複製網址', () => {
  assert.doesNotMatch(cardHtml, /shareOtherWays|id="shareOther"|其他方式|Other options/);
  assert.doesNotMatch(shareJs, /shareOtherWays|shareOther\b|navigator\.share|canShare|clipboard|execCommand|copyUrl|copyText|prompt\(|location\.href\s*=/);
  const dialog = cardHtml.slice(cardHtml.indexOf('<dialog id="cardShare"'), cardHtml.indexOf('</dialog>'));
  const buttons = dialog.match(/<button\b[^>]*>/g);
  assert.equal(buttons.length, 2, '預覽只有關閉與選擇 LINE 分享對象兩個按鈕');
  assert.match(buttons[0], /id="shareClose"/);
  assert.match(buttons[1], /id="shareLine"/);
  assert.match(dialog, /<button type="button" id="shareLine" disabled>選擇 LINE 分享對象<\/button>/);
  assert.match(dialog, /id="shareBrand"[^>]*>曜鼎科技</);
  assert.match(dialog, /id="shareTitle" dir="auto" hidden/);
  assert.match(dialog, /id="shareCompany" dir="auto" hidden/);
  assert.doesNotMatch(dialog, /https?:\/\//, '預覽不顯示網址');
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
  vm.runInContext('const cardShareFlow = { resume() {}, ready() {} };', loaded.ctx);
  assert.equal(typeof loaded.ctx.getCardShareFlow().ready, 'function');
});

test('分享模組沒載入時：按分享名片說明原因，不重新整理、不改用手機分享或複製網址', () => {
  for (const english of [false, true]) {
    const { ctx, calls, trigger } = makeContext({ english });
    ctx.enableCardShareUnavailableNotice();
    assert.equal(trigger.disabled, false);
    trigger.onclick();
    assert.equal(calls.alerts.length, 1);
    assert.match(calls.alerts[0], english ? /Sharing could not load/ : /分享功能暫時無法載入/);
    assert.equal(calls.reloads + calls.shares + calls.copied.length + calls.prompts.length, 0);
  }
});

test('分享模組沒載入時：只清掉 LINE 登入返回資料，一般網址不動', () => {
  const back = makeContext({ href: 'https://example.com/card.html?id=abc&shareLine=1&code=fake&state=test&liffClientId=1' });
  back.ctx.clearCardShareReturnParams();
  assert.deepEqual(back.calls.replaced, ['/card.html?id=abc']);
  const normal = makeContext({ href: 'https://example.com/card.html?id=abc&code=keep' });
  normal.ctx.clearCardShareReturnParams();
  assert.deepEqual(normal.calls.replaced, []);
});

test('名片頁載入流程使用安全取得的分享模組，失敗時改顯示說明', () => {
  assert.match(cardHtml, /const shareFlow = getCardShareFlow\(\);\n\s+if \(shareFlow\) \{\n\s+try \{ returnNotice = await shareFlow\.resume\(\); \} catch \{ returnNotice = 'retry'; \}\n\s+\} else \{\n\s+clearCardShareReturnParams\(\);/);
  assert.match(cardHtml, /if \(shareFlow\) shareFlow\.ready\(returnNotice\);\n\s+else enableCardShareUnavailableNotice\(\);/);
  assert.doesNotMatch(cardHtml, /typeof cardShareFlow !== 'undefined'\) cardShareFlow/);
});
