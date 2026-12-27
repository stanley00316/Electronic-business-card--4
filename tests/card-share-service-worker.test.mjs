import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const swSource = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
const cardHtml = readFileSync(new URL('../card.html', import.meta.url), 'utf8');
const scope = 'https://example.test/Electronic-business-card--4/';
const workerUrl = scope + 'service-worker.js';
const currentVersion = swSource.match(/const CACHE_VERSION = '([^']+)'/)[1];
const currentCache = 'digital-identity-' + currentVersion;
const oldCache = 'digital-identity-v1.37.37';
const personA = '11111111-1111-4111-8111-111111111111';

// 和瀏覽器一樣，相對網址以快取程式所在資料夾為準。
class ScopedRequest extends Request {
  constructor(input, init) {
    super(typeof input === 'string' ? new URL(input, workerUrl).href : input, init);
  }
}
const keyOf = input => typeof input === 'string' ? new URL(input, workerUrl).href : input.url;
const html = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

// 模擬手機裡的快取：每個版本一個抽屜，鍵是完整網址。
function cacheStorage(initial = {}) {
  const store = new Map(Object.entries(initial).map(([name, entries]) =>
    [name, new Map(Object.entries(entries).map(([url, body]) => [url, html(body)]))]));
  const drawer = name => {
    if (!store.has(name)) store.set(name, new Map());
    const map = store.get(name);
    return {
      async put(input, response) { map.set(keyOf(input), response); },
      async match(input) { return map.get(keyOf(input))?.clone(); }
    };
  };
  return {
    keysOf: name => [...(store.get(name)?.keys() || [])],
    async open(name) { return drawer(name); },
    async keys() { return [...store.keys()]; },
    async delete(name) { return store.delete(name); },
    async match(input) {
      for (const map of store.values()) {
        const hit = map.get(keyOf(input));
        if (hit) return hit.clone();
      }
      return undefined;
    }
  };
}

// 在隔離環境載入快取程式；網路由測試決定，絕不真的連線。
// clientUrls 是目前開著的分頁網址；每個分頁收到的通知會記在 messages（附上分頁網址）。
function worker({ caches = cacheStorage(), network = () => html('<p>最新版</p>'), clientUrls = [scope + 'index.html'] } = {}) {
  const listeners = {}, fetches = [], messages = [], navigations = [];
  let skipped = false;
  const self = {
    location: new URL(workerUrl),
    addEventListener(type, listener) { listeners[type] = listener; },
    skipWaiting: async () => { skipped = true; },
    clients: {
      claim: async () => {},
      matchAll: async () => clientUrls.map(url => ({
        url,
        postMessage: message => messages.push({ ...message, to: url }),
        navigate: next => navigations.push(next)
      }))
    }
  };
  vm.runInNewContext(swSource, {
    self, caches, location: self.location, URL, Request: ScopedRequest, Response, Headers,
    console: { log() {}, error() {} },
    fetch: async request => { fetches.push(request); return network(request); }
  });
  return {
    fetches, messages, navigations,
    get skipped() { return skipped; },
    // 模擬瀏覽器送出一個請求；快取程式沒有接手時回傳 null，交給瀏覽器自己處理。
    async request(url, init) {
      let responded = null;
      listeners.fetch({ request: new ScopedRequest(url, init), respondWith(value) { responded = Promise.resolve(value); } });
      return responded ? await responded : null;
    },
    async lifecycle(type) {
      let waiting;
      listeners[type]({ waitUntil(value) { waiting = value; } });
      await waiting;
    }
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('名片頁連網優先並略過瀏覽器暫存；舊版快取的過時頁面不會被拿來用，也不寫入個人網址', async () => {
  for (const query of ['?id=' + personA, '?nfc=card-001', '?contact=x', '']) {
    const caches = cacheStorage({
      [oldCache]: { [scope + 'card.html' + query]: '<p>舊版：按鈕直接開手機分享</p>', [scope + 'card.html']: '<p>舊外殼</p>' },
      [currentCache]: { [scope + 'card.html']: '<p>乾淨外殼</p>' }
    });
    const sw = worker({ caches });
    const before = caches.keysOf(currentCache);
    const response = await sw.request(scope + 'card.html' + query);
    assert.equal(await response.text(), '<p>最新版</p>', query);
    assert.equal(sw.fetches.length, 1);
    assert.equal(sw.fetches[0].url, scope + 'card.html' + query);
    assert.equal(sw.fetches[0].cache, 'no-store', '略過瀏覽器自己的暫存');
    await settle();
    assert.deepEqual(caches.keysOf(currentCache), before, '網路回應不寫入快取');
  }
});

test('離線時只回這一版的乾淨外殼；沒有外殼就顯示離線說明，不翻舊版快取、不拿首頁頂替', async () => {
  const offline = () => { throw new TypeError('Failed to fetch'); };
  const withShell = worker({ network: offline, caches: cacheStorage({
    [oldCache]: { [scope + 'card.html?id=' + personA]: '<p>舊版</p>' },
    [currentCache]: { [scope + 'card.html']: '<p>乾淨外殼</p>', [scope + 'index.html']: '<p>首頁</p>' }
  }) });
  assert.equal(await (await withShell.request(scope + 'card.html?id=' + personA)).text(), '<p>乾淨外殼</p>');

  const noShell = worker({ network: offline, caches: cacheStorage({
    [oldCache]: { [scope + 'card.html']: '<p>舊外殼</p>', [scope + 'card.html?id=' + personA]: '<p>舊版</p>' },
    [currentCache]: { [scope + 'index.html']: '<p>首頁</p>', [scope + 'card.html?id=' + personA]: '<p>個人頁</p>' }
  }) });
  const fallback = await noShell.request(scope + 'card.html?id=' + personA);
  assert.equal(fallback.status, 503);
  assert.match(fallback.headers.get('Content-Type'), /text\/html/);
  const text = await fallback.text();
  assert.match(text, /目前離線/);
  assert.match(text, /offline/);
  assert.doesNotMatch(text, /舊|首頁|個人頁/);
});

test('連得上網站但回應錯誤時照實回傳，不改用快取', async () => {
  const sw = worker({ network: () => html('找不到', 404), caches: cacheStorage({ [currentCache]: { [scope + 'card.html']: '<p>乾淨外殼</p>' } }) });
  const response = await sw.request(scope + 'card.html?id=' + personA);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), '找不到');
});

test('LINE 登入返回與授權參數不攔截、不代抓、不寫入快取', async () => {
  for (const query of ['&shareLine=1', '&liff.state=%2F', '&code=fake&state=test', '&error=access_denied',
    '&liffClientId=1&liffRedirectUri=x', '&error_description=x']) {
    const caches = cacheStorage();
    const sw = worker({ caches });
    assert.equal(await sw.request(scope + 'card.html?id=' + personA + query), null, query);
    assert.equal(sw.fetches.length, 0, query);
    assert.deepEqual(await caches.keys(), [], query);
  }
});

test('只處理本專案的 card.html；其他頁、API、送出資料與其他專案維持原本規則', async () => {
  const caches = cacheStorage({ [currentCache]: { [scope + 'styles.css']: 'body{}', [scope + 'edit.html']: '<p>編輯頁</p>' } });
  const sw = worker({ caches });
  assert.equal(await (await sw.request(scope + 'styles.css')).text(), 'body{}', '靜態檔仍先用快取');
  assert.equal(await (await sw.request(scope + 'edit.html')).text(), '<p>編輯頁</p>', '編輯頁維持原規則');
  assert.equal(await sw.request('https://project.supabase.co/rest/v1/cards?select=*'), null, '外部 API 不攔截');
  assert.equal(await sw.request(scope + 'functions/v1/guest-card-intake'), null, '站內 API 不攔截');
  assert.equal(await sw.request(scope + 'card.html?id=' + personA, { method: 'POST', body: 'x' }), null, '送出資料不攔截');
  await sw.request('https://example.test/other-project/card.html?id=' + personA);
  const other = sw.fetches.find(request => request.url.includes('/other-project/'));
  assert.notEqual(other.cache, 'no-store', '其他專案不套用名片頁規則');
  await settle();
});

test('安裝時略過瀏覽器暫存下載新檔，名片外殼不含個人網址；單檔失敗或轉址不影響其他檔，也會接手', async () => {
  const caches = cacheStorage();
  const sw = worker({ caches, network: request => {
    if (request.url.endsWith('/faq.html')) return html('不見了', 404);
    if (request.url.endsWith('/privacy.html')) return { ok: true, redirected: true, status: 200 };
    return html('<p>' + request.url + '</p>');
  } });
  await sw.lifecycle('install');
  assert.ok(sw.fetches.length > 10);
  for (const request of sw.fetches) assert.equal(request.cache, 'reload', request.url);
  const keys = caches.keysOf(currentCache);
  const shareVersion = cardHtml.match(/js\/pages\/card\/share\.js\?v=(\w+)/)[1];
  assert.ok(keys.includes(scope + 'card.html'), '存下乾淨的名片外殼');
  assert.ok(keys.includes(scope + 'js/pages/card/share.js?v=' + shareVersion));
  assert.ok(keys.includes(scope + 'styles.css'), '其他檔不受單檔失敗影響');
  assert.ok(!keys.includes(scope + 'faq.html'));
  assert.ok(!keys.includes(scope + 'privacy.html'), '轉址過的頁面不存');
  assert.ok(keys.every(key => !/[?&](?:id|nfc|contact|code|state|shareLine)=/.test(key)), '不存個人網址或登入資料');
  assert.ok(sw.skipped, '新版接手，舊版快取優先的程式不再回應名片頁');
});

test('啟動新版只清掉舊版快取；其他頁照常收到更新提示，公開名片頁（含舊版已開分頁、NFC 換址後）不再收到', async () => {
  const caches = cacheStorage({ [oldCache]: { [scope + 'card.html?id=' + personA]: '舊' }, [currentCache]: {}, 'other-app-cache': {} });
  const cardTabs = [
    scope + 'card.html?id=' + personA,
    scope + 'card.html?id=' + personA + '&openExternalBrowser=1#top',
    scope + 'card.html?nfc=card-001',
    scope + 'card.html?id=' + personA + '&shareLine=1',
    scope + 'card.html'
  ];
  const otherTabs = [
    scope + 'index.html',
    scope + 'edit.html',
    scope + 'card.html.bak',
    scope + 'my-card.html?id=' + personA,
    'https://example.test/other-project/card.html?id=' + personA,
    'not a url'
  ];
  const sw = worker({ caches, clientUrls: [...cardTabs, ...otherTabs] });
  await sw.lifecycle('activate');
  assert.deepEqual((await caches.keys()).sort(), [currentCache, 'other-app-cache'].sort());
  assert.deepEqual(sw.messages.map(message => message.to), otherTabs, '只有非名片頁收到通知');
  for (const message of sw.messages) assert.deepEqual(message, { type: 'SW_UPDATE_AVAILABLE', version: currentVersion, to: message.to });
  assert.deepEqual(sw.navigations, [], '不強制換頁');
  assert.doesNotMatch(swSource, /\.navigate\(|location\.reload/, '不強制重新整理，未送出的表單與分享不會中斷');
});

test('同網域其他專案的 card.html 照原本流程收到更新提示，不被誤認為本專案名片頁', async () => {
  const sw = worker({ clientUrls: ['https://example.test/card.html?id=' + personA, 'https://other.test/Electronic-business-card--4/card.html'] });
  await sw.lifecycle('activate');
  assert.equal(sw.messages.length, 2);
});

test('HTML 引用的分享樣式與腳本版號和快取清單一致，快取版本比已發布的新', () => {
  const css = cardHtml.match(/css\/card-share\.css\?v=(\w+)/)[1];
  const js = cardHtml.match(/js\/pages\/card\/share\.js\?v=(\w+)/)[1];
  assert.equal(cardHtml.match(/card-share\.css\?v=/g).length, 1);
  assert.equal(cardHtml.match(/share\.js\?v=/g).length, 1);
  assert.ok(swSource.includes(`'./css/card-share.css?v=${css}'`));
  assert.ok(swSource.includes(`'./js/pages/card/share.js?v=${js}'`));
  assert.ok(css > '20261227a' && js > '20261227a', '版號比已發布的 B 方案新');
  const [major, minor, patch] = currentVersion.slice(1).split('.').map(Number);
  assert.ok(major > 1 || minor > 37 || (minor === 37 && patch > 38), currentVersion);
});
