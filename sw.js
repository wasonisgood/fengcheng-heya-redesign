/* 最小化離線快取：一律「網路優先」，離線時才用快取的應用殼層。
 * 示範資料（data/demo）與 API 不經過 service worker，避免 Safari 在轉手時回報 Load failed，
 * 也避免個人化的預約/諮詢資料留在快取中。
 * 另外處理 Web Push：收到推播時顯示通知，點擊後開啟對應頁面。 */
const CACHE = 'fch-shell-v20';
const SHELL = ['./', 'index.html', 'css/styles.css', 'js/config.js', 'js/validate.js', 'js/api.js', 'js/push.js', 'js/maeve-mock.js', 'js/prep-i18n.js', 'js/wind.js', 'js/silk.js', 'js/chat-faq.js', 'js/app.js', 'fonts/anybody.woff2', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.includes('/data/') || url.pathname.includes('/api/')) return; // 交給瀏覽器直接處理
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(url.pathname.endsWith('/') ? './' : req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html')))
      .then((res) => res || Response.error())
  );
});

/* ---- Web Push ---- */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: '風城部屋', body: event.data ? event.data.text() : '' };
  }
  const title = String(data.title || '風城部屋').slice(0, 80);
  const body = String(data.body || '').slice(0, 200);
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: 'icon.svg',
    badge: 'icon.svg',
    data: { url: typeof data.url === 'string' ? data.url : './' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || './';
  // 只允許同源的相對路徑，避免被導向外部網站
  const target = new URL(raw, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url === target.href && 'focus' in c) return c.focus();
      }
      return self.clients.openWindow(target.href);
    })
  );
});
