// 數位身分平台 - Service Worker
// 版本號：每次更新資源時需要更新此版本
const CACHE_VERSION = 'v1.37.40';
const CACHE_NAME = `digital-identity-${CACHE_VERSION}`;

// 公開名片頁：只認本專案資料夾裡的 card.html，不碰同網域的其他專案。
const CARD_SHELL_URL = new URL('./card.html', self.location.href).href;
const CARD_PATH = new URL(CARD_SHELL_URL).pathname;
// 舊版分享的 LINE 登入返回網址可能帶短效授權資料：完全交給瀏覽器處理，不攔截、不寫入快取。
const CARD_AUTH_PARAMS = ['shareLine', 'liff.state', 'liff.referrer', 'liffClientId', 'liffRedirectUri',
  'code', 'state', 'error', 'error_description'];

// 需要快取的靜態資源
const STATIC_ASSETS = [
  './',
  './index.html',
  './404.html',
  './auth.html',
  './guest-join.html',
  './edit.html',
  './card.html',
  // 交換名片與收到的名片：只快取程式與樣式外殼，不含任何名片資料或登入憑證。
  './css/card-share.css?v=20261227c',
  './js/pages/card/share-public.js?v=20261227c',
  './js/pages/card/share-line.js?v=20261227c',
  './js/pages/card/share.js?v=20261227c',
  './js/pages/card/card-return.js?v=20261227c',
  './cloud.js?v=20261227c',
  './directory.html',
  './css/card-inbox.css?v=20261227c',
  './js/pages/directory/card-inbox.js?v=20261227c',
  './my-card.html',
  './subscription.html',
  './admin.html',
  './company-admin.html',
  './enterprise.html',
  './settings.html',
  './privacy.html',
  './faq.html',
  './styles.css',
  './common.js',
  './cloud.js',
  './supabase.min.js',
  './purify.min.js',
  './uvaco-logo.svg',
  './default-avatar.svg',
  './icon-192.svg',
  './icon-512.svg',
  // 主題 CSS
  './theme-1.css',
  './theme-2.css',
  './theme-3.css',
  './theme-4.css',
  './theme-5.css',
  './theme-6.css',
  './theme-7.css',
  './theme-8.css',
  './theme-9.css',
  './theme-10.css',
  './theme-11.css',
  './theme-12.css',
  './theme-13.css',
  './theme-14.css',
  // 社群圖示
  './line-logo.svg',
  './facebook-logo.svg',
  './instagram-logo.svg',
  './youtube-logo.svg',
  './twitter-logo.svg',
  './linkedin-logo.svg',
  './wechat-logo.svg',
  './whatsapp-logo.svg',
  './email-icon.svg',
  './phone-icon.svg',
  './mobile-icon.svg',
  './website-icon.svg',
  './file-icon.svg',
  // 編輯頁初始化與外置樣式
  './js/pages/edit/edit-init.js',
  './css/edit-head.css',
  './css/edit-wizard.css'
];

// 安裝時一律向網站要新檔（略過瀏覽器自己的暫存），避免把部署前的舊頁面存成這一版的離線頁面。
// 只存成功且沒被轉址的回應；轉址過的頁面不能直接拿來回應瀏覽。
function precache(cache, asset) {
  return fetch(new Request(asset, { cache: 'reload' })).then((response) => {
    if (!response.ok || response.redirected) throw new Error(asset + ' ' + response.status);
    return cache.put(asset, response);
  });
}

// 安裝事件：快取靜態資源。單一檔案失敗不拖垮其他檔案，新版仍會接手，名片頁改由網路提供最新版。
self.addEventListener('install', (event) => {
  console.log('[SW] Installing service worker...');
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(STATIC_ASSETS.map((asset) => precache(cache, asset))))
      .then((results) => {
        const failed = results.filter((result) => result.status === 'rejected');
        if (failed.length) console.error('[SW] Failed to cache:', failed.map((result) => String(result.reason && result.reason.message)));
        else console.log('[SW] Static assets cached');
        return self.skipWaiting();
      })
  );
});

// 啟動事件：清理舊快取並通知頁面顯示「可更新」提示
self.addEventListener('activate', (event) => {
  console.log('[SW] Activating service worker...');
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name.startsWith('digital-identity-') && name !== CACHE_NAME)
            .map((name) => {
              console.log('[SW] Deleting old cache:', name);
              return caches.delete(name);
            })
        );
      })
      .then(() => {
        console.log('[SW] Service worker activated');
        return self.clients.claim();
      })
      .then(() => {
        // 這裡只通知頁面，由前端顯示更新提示，避免正在操作時被強制重整。
        // 公開名片頁不通知：它每次開啟都向網站拿最新版，不需要「稍後／更新」橫幅；
        // 已開著的舊名片也不打擾，下次開啟自然是最新版，不會中斷分享或重算瀏覽次數。
        return self.clients.matchAll().then((clients) => {
          clients.forEach((client) => {
            if (isCardPageClient(client)) return;
            client.postMessage({ type: 'SW_UPDATE_AVAILABLE', version: CACHE_VERSION });
          });
        });
      })
  );
});

// 判斷某個分頁是不是本專案的公開名片頁（同網域、同資料夾的 card.html，不論後面帶什麼參數）。
// 網址讀不懂時當作不是名片頁，照原本流程通知。
function isCardPageClient(client) {
  try {
    const url = new URL(client.url);
    return url.origin === self.location.origin && url.pathname === CARD_PATH;
  } catch (error) {
    return false;
  }
}

// 判斷是否為靜態資源
function isStaticAsset(pathname) {
  if (STATIC_ASSETS.some(asset => {
    const assetPath = asset.replace('./', '/');
    return pathname === assetPath || pathname.endsWith(assetPath);
  })) {
    return true;
  }
  // 模組化腳本（js/cloud、js/common、js/pages）— 與根目錄 esbuild 產物並存
  if (/\/js\/(cloud|common|pages)\//.test(pathname)) return true;
  if (/\/css\/edit-/.test(pathname)) return true;
  return false;
}

// 向網站要名片頁時略過瀏覽器暫存。少數舊瀏覽器不允許改寫瀏覽請求，改用同一網址重新建立。
function freshCardRequest(request) {
  try {
    return new Request(request, { cache: 'no-store' });
  } catch (error) {
    return new Request(request.url, { cache: 'no-store', credentials: 'same-origin' });
  }
}

// 離線又找不到這一版的頁面外殼時，只顯示離線說明，不拿首頁或舊頁頂替。
function offlineCardResponse() {
  const html = '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>目前離線</title></head>' +
    '<body style="font-family:sans-serif;padding:24px;line-height:1.6">' +
    '<p>目前離線，請連上網路後重新整理。</p><p>You are offline. Please reconnect and reload.</p></body></html>';
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

// 名片頁一律先向網站要最新版，避免舊版頁面（例如按鈕會直接開手機分享的版本）被重複使用。
// 網路回應不寫入快取：網址帶有個人名片編號，不能留在手機裡。
// 離線時只回「這一版」安裝時存下、不含個人資料的頁面外殼，不翻舊版快取。
function cardPageResponse(request) {
  return fetch(freshCardRequest(request)).catch(() => caches.open(CACHE_NAME)
    .then((cache) => cache.match(CARD_SHELL_URL))
    .then((shell) => shell || offlineCardResponse())
    .catch(() => offlineCardResponse()));
}

// 請求攔截：名片頁連網優先，靜態資源快取優先，其他網路優先
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 只處理同源請求
  if (url.origin !== location.origin) {
    return;
  }

  // LINE 登入返回網址可能帶短效授權資料，不攔截也不寫入離線快取。
  if (url.pathname.endsWith('/card.html') &&
      CARD_AUTH_PARAMS.some(key => url.searchParams.has(key))) return;

  // 本專案的公開名片頁：一律連網優先，只讀取不寫入快取。
  if (url.pathname === CARD_PATH) {
    if (request.method !== 'GET') return;
    event.respondWith(cardPageResponse(request));
    return;
  }

  // API 請求不快取（Supabase 等）
  if (url.pathname.includes('/functions/') ||
      url.pathname.includes('/rest/') ||
      url.pathname.includes('/storage/')) {
    return;
  }

  // 靜態資源使用 Cache First 策略（快取優先，大幅提升手機載入速度）
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.match(request)
        .then((cachedResponse) => {
          if (cachedResponse) {
            // 有快取，直接返回（同時背景更新）
            fetch(request).then((response) => {
              if (response.ok) {
                caches.open(CACHE_NAME).then((cache) => {
                  cache.put(request, response);
                });
              }
            }).catch(() => {});
            return cachedResponse;
          }
          // 無快取，從網路取得
          return fetch(request).then((response) => {
            if (response.ok) {
              const responseClone = response.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, responseClone);
              });
            }
            return response;
          });
        })
        .catch(() => {
          return new Response('Offline', { status: 503 });
        })
    );
    return;
  }

  // 其他請求使用 Network First 策略
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME)
            .then((cache) => {
              cache.put(request, responseClone);
            });
        }
        return response;
      })
      .catch(() => {
        return caches.match(request)
          .then((cachedResponse) => {
            if (cachedResponse) {
              return cachedResponse;
            }
            if (request.headers.get('accept') && request.headers.get('accept').includes('text/html')) {
              return caches.match('./index.html');
            }
            return new Response('Offline', { status: 503 });
          });
      })
  );
});

// 訊息處理：手動更新快取
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
