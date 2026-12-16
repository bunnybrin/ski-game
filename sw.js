/* Powder Run service worker: stale-while-revalidate, offline-first. */
const CACHE_NAME = 'powderrun-v4';

// === PRECACHE LIST (relative URLs; adjust the js entries as modules are added) ===
const PRECACHE = [
  './',
  'index.html',
  'css/style.css',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'js/input.js',
  'js/audio.js',
  'js/main.js',
  'js/game.js',
  'js/world.js',
  'js/render.js',
  'js/particles.js',
  'js/util.js',
  'js/zones.js',
  'js/tricks.js',
  'js/scenery.js'
];
// === END PRECACHE LIST ===

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(PRECACHE.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) await cache.put(url, res);
      } catch (e) { /* tolerate individual failures */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    const network = fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
      return res;
    });
    if (cached) {
      network.catch(() => {});
      return cached;
    }
    try {
      return await network;
    } catch (e) {
      if (req.mode === 'navigate') {
        const fallback = (await cache.match('index.html')) || (await cache.match('./'));
        if (fallback) return fallback;
      }
      return new Response('Офлайн', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
