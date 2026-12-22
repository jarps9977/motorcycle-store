const CACHE = 'app-v2';
const NETWORK_TIMEOUT_MS = 3000;
const ASSETS = [
  './',
  'css/style.css',
  'js/app.js',
  'js/api.js',
  'js/camera.js',
  'js/cart.js',
  'js/config.js',
  'js/voice.js',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
].map((path) => new URL(path, self.registration.scope).href);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('app-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first, so a new release shows up on the next open.
async function respond(url) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await cache.put(url, res.clone());
    return res;
  } catch (err) {
    return (await cache.match(url)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method === 'GET' && ASSETS.includes(url)) event.respondWith(respond(url));
});
