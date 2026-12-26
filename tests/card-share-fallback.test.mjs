import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const cardHtml = readFileSync(new URL('../card.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const asyncMatch = source.indexOf(`async function ${name}(`);
  const syncMatch = source.indexOf(`function ${name}(`);
  const start = asyncMatch !== -1 && (syncMatch === -1 || asyncMatch < syncMatch) ? asyncMatch : syncMatch;
  assert.notEqual(start, -1, `找不到函式 ${name}`);
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `找不到函式 ${name} 的結尾`);
  return source.slice(start, end + 2);
}

function makeShareContext({ shareImpl, canShareImpl, clipboardWriteImpl, execCommandResult = false } = {}) {
  const calls = { share: 0, copied: [], toasts: [], prompts: [] };
  const textarea = {
    value: '',
    style: {},
    setAttribute() {},
    focus() {},
    select() {},
    setSelectionRange() {},
    remove() {},
  };
  const ctx = {
    console: { log() {}, error() {} },
    navigator: {
      share: shareImpl
        ? (...args) => {
            calls.share += 1;
            return shareImpl(...args);
          }
        : undefined,
      canShare: canShareImpl,
      clipboard: clipboardWriteImpl ? { writeText: clipboardWriteImpl } : undefined,
    },
    document: {
      title: '測試名片',
      body: { appendChild() {} },
      createElement() { return textarea; },
      execCommand() { return execCommandResult; },
    },
    localStorage: { getItem() { return 'zh'; } },
    getCardShareUrl() { return 'https://example.com/card.html?id=123&openExternalBrowser=1'; },
    showCopyToast(msg) { calls.toasts.push(msg); },
    prompt(msg, val) { calls.prompts.push({ msg, val }); },
  };
  vm.createContext(ctx);
  vm.runInContext(
    [
      extractFunction(cardHtml, 'shareOtherWays'),
      extractFunction(cardHtml, 'copyTextFallback'),
      extractFunction(cardHtml, 'copyUrlToClipboard'),
    ].join('\n\n'),
    ctx
  );
  return { ctx, calls };
}

test('shareOtherWays：不支援 navigator.share 時改走複製連結', async () => {
  const { ctx, calls } = makeShareContext({
    clipboardWriteImpl: async (url) => { calls.copied.push(url); },
  });
  await ctx.shareOtherWays(ctx.getCardShareUrl(), ctx.document.title);
  assert.equal(calls.share, 0);
  assert.deepEqual(calls.copied, ['https://example.com/card.html?id=123&openExternalBrowser=1']);
  assert.deepEqual(calls.toasts, ['連結已複製！']);
});

test('shareOtherWays：navigator.share 失敗（非 AbortError）時自動 fallback 到複製連結', async () => {
  const { ctx, calls } = makeShareContext({
    shareImpl: async () => {
      const err = new Error('Not allowed');
      err.name = 'NotAllowedError';
      throw err;
    },
    clipboardWriteImpl: async (url) => { calls.copied.push(url); },
  });
  await ctx.shareOtherWays(ctx.getCardShareUrl(), ctx.document.title);
  assert.equal(calls.share, 1);
  assert.deepEqual(calls.copied, ['https://example.com/card.html?id=123&openExternalBrowser=1']);
  assert.deepEqual(calls.toasts, ['連結已複製！']);
});

test('shareOtherWays：使用者主動取消（AbortError）時不跳複製提示', async () => {
  const { ctx, calls } = makeShareContext({
    shareImpl: async () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    },
    clipboardWriteImpl: async (url) => { calls.copied.push(url); },
  });
  await ctx.shareOtherWays(ctx.getCardShareUrl(), ctx.document.title);
  assert.equal(calls.share, 1);
  assert.deepEqual(calls.copied, []);
  assert.deepEqual(calls.toasts, []);
});

test('shareOtherWays：canShare 回傳 false 時直接 fallback 到複製連結', async () => {
  const { ctx, calls } = makeShareContext({
    shareImpl: async () => {},
    canShareImpl: () => false,
    clipboardWriteImpl: async (url) => { calls.copied.push(url); },
  });
  await ctx.shareOtherWays(ctx.getCardShareUrl(), ctx.document.title);
  assert.equal(calls.share, 0);
  assert.deepEqual(calls.copied, ['https://example.com/card.html?id=123&openExternalBrowser=1']);
  assert.deepEqual(calls.toasts, ['連結已複製！']);
});

test('shareOtherWays：clipboard API 失敗時會改用 execCommand 備援複製', async () => {
  const { ctx, calls } = makeShareContext({
    clipboardWriteImpl: async () => { throw new Error('denied'); },
    execCommandResult: true,
  });
  await ctx.shareOtherWays(ctx.getCardShareUrl(), ctx.document.title);
  // 等 Promise reject microtask 跑完
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.toasts, ['連結已複製！']);
  assert.deepEqual(calls.prompts, []);
});
