// 每日单词 PWA：离线缓存（应用壳 + 内置词书；无网络请求）
const CACHE = 'daily-words-v1.2.0';
const ASSETS = [
  './', './index.html', './css/styles.css', './manifest.webmanifest',
  './js/app.js', './js/domain.js', './js/storage.js', './js/profiles.js', './js/wordbooks.js', './js/wordbook.js', './js/wordbook-1a.js', './js/speech.js', './js/handwriting.js',
  './icons/icon-192.png', './icons/icon-512.png', './data/wordbook.json', './data/wordbook-1a.json'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request).then(resp => {
      if (resp && resp.ok) { const copy = resp.clone(); caches.open(CACHE).then(c => c.put(event.request, copy)); }
      return resp;
    }).catch(() => caches.match('./index.html')))
  );
});
