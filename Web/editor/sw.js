// Only public, versioned static assets are cached; imported user JSON never hits fetch.
const CACHE = 'gesture-ime-preview-__BUILD_SHA__';
const ASSETS = ['./', './index.html', './app.js', './host-browser.js', './style.css',
  './manifest.webmanifest', './icon.svg', './apple-touch-icon.png', './icon-192.png', './icon-512.png', './default-ja.json',
  './wasm/gesture_ime_core_web.js', './wasm/gesture_ime_core_web_bg.wasm', './flick-log.html', './flick-log.html?mode=product', './flick-log.js', './mozc-converter.js', './prediction-index.js'];
// Large dictionary assets are cached only on successful use, not required
// for PWA shell installation. First offline use can fall back to kana.
const RUNTIME_ASSETS=['./vendor/mozc/hechima-worker.js','./vendor/mozc/hechima-wasm.js','./vendor/mozc/hechima-wasm.wasm','./vendor/mozc/mozc.data','./vendor/mozc/mozc.data.gz','./vendor/mozc/prediction-index.json'];
const PUBLIC_ASSETS = new Set([...ASSETS,...RUNTIME_ASSETS].map(path => new URL(path, self.location.href).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith('gesture-ime-preview-') && name !== CACHE)
    .map(name => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !PUBLIC_ASSETS.has(event.request.url)) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(event.request, copy)).catch(() => {});
    }
    return response;
  }).catch(() => caches.match(event.request)));
});
