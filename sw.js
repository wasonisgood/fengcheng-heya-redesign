/* 最小化離線快取：應用殼層採「快取優先」，示範資料採「網路優先」。
 * 注意：不快取 API 回應，避免個人化的預約/諮詢資料留在快取中。 */
const CACHE = 'fch-shell-v1';
const SHELL = ['./', 'index.html', 'css/styles.css', 'js/config.js', 'js/api.js', 'js/maeve-mock.js', 'js/app.js', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.includes('/data/demo/')) {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
    return;
  }
  event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)));
});
