// KhataSync service worker. Generated into dist/sw.js at build time.
// The application shell is served cache-first so the app opens with no network.
// /api requests always go to the network: data lives in IndexedDB, not in this cache.

const VERSION = '__VERSION__';
const CACHE = `khatasync-shell-${VERSION}`;
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (event) => {
  // The header skips the warning page free ngrok addresses show; without it that page would be cached.
  const requests = PRECACHE.map((url) => new Request(url, { headers: { 'ngrok-skip-browser-warning': '1' } }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('khatasync-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function fetchSkippingWarning(request) {
  if (request.mode === 'navigate' || request.mode === 'no-cors') return fetch(request);
  try {
    const headers = new Headers(request.headers);
    headers.set('ngrok-skip-browser-warning', '1');
    return fetch(new Request(request, { headers }));
  } catch {
    return fetch(request);
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(
      (hit) =>
        hit ??
        fetchSkippingWarning(event.request).catch(() =>
          // Navigations while offline fall back to the cached page: the app for /app/..., else the landing page.
          event.request.mode === 'navigate' ? caches.match(url.pathname.startsWith('/app') ? '/app/' : '/') : Response.error(),
        ),
    ),
  );
});
