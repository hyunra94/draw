// 자동 생성 파일 (scripts/build-web.js)
const CACHE = 'drawing-studio-1.7.0-mxdhifp6';
const FILES = ["./","icons/icon-1024.png","icons/icon-192.png","icons/icon-512.png","js/animexport.js","js/app.js","js/autosave.js","js/brush.js","js/colorpicker.js","js/comic.js","js/document.js","js/fileio.js","js/fill.js","js/history.js","js/icons.js","js/layers-panel.js","js/pad.js","js/phonelink.js","js/psd.js","js/qrcode.js","js/ruler.js","js/selection.js","js/sound.js","js/textures.js","js/timeline.js","js/transform.js","js/view.js","js/webapi.js","manifest.webmanifest","pad.css","pad.html","pad.webmanifest","styles.css"];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 인터넷이 되면 새 파일을 받고, 안 되면 저장해 둔 파일로 연다
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })
    .then((hit) => hit || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
