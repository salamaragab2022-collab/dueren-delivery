const APP_CACHE = 'dueren-zu01055-app-v56';
const TILE_CACHE = 'dueren-zu01055-tiles-v56';
const RUNTIME_CACHE = 'dueren-zu01055-runtime-v56';
const MAX_TILES = 600;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './pro-polish.css',
  './encrypted-data.js',
  './pro-features.js',
  './pro-suite-v2.js',
  './pro-suite-v3.js',
  './pro-field-pack.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/tailwindcss.min.js',
  './vendor/leaflet.css',
  './vendor/leaflet.js',
  './vendor/tesseract.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([APP_CACHE, TILE_CACHE, RUNTIME_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !validCaches.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const toDelete = keys.slice(0, keys.length - maxEntries);
      await Promise.all(toDelete.map((k) => cache.delete(k)));
    }
  } catch (e) {
    // Ignore storage trim errors
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Skip geocoding, routing, and AI Vision APIs from caching so results stay fresh
  if (
    url.hostname.includes('photon.komoot.io') ||
    url.hostname.includes('nominatim.openstreetmap.org') ||
    url.hostname.includes('routing.openstreetmap.de') ||
    url.hostname.includes('generativelanguage.googleapis.com') ||
    url.hostname.includes('aiplatform.googleapis.com')
  ) {
    return;
  }

  // Navigation requests: Network-first (no-store) with offline fallback to cached index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(APP_CACHE).then((c) => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Map tiles: Cache-first with background refresh for fast offline/weak-signal rendering
  if (
    url.hostname.includes('tile.openstreetmap.org') ||
    url.hostname.includes('basemaps.cartocdn.com') ||
    url.hostname.includes('server.arcgisonline.com')
  ) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(request, res.clone());
              trimCache(TILE_CACHE, MAX_TILES);
            }
            return res;
          })
          .catch(() => null);

        return cached || (await networkPromise) || new Response('', { status: 504 });
      })
    );
    return;
  }

  // CDN libraries, fonts, Tesseract OCR traineddata/wasm, and OSRM walking route
  if (
    url.hostname.includes('unpkg.com') ||
    url.hostname.includes('cdn.jsdelivr.net') ||
    url.hostname.includes('cdn.tailwindcss.com') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('tessdata.projectnaptha.com') ||
    url.hostname.includes('router.project-osrm.org')
  ) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        try {
          const res = await fetch(request);
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(request, res.clone());
          }
          return res;
        } catch (err) {
          if (cached) return cached;
          throw err;
        }
      })
    );
    return;
  }

  // Same-origin static assets: Cache-first with network fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(APP_CACHE).then((c) => c.put(request, copy));
          }
          return res;
        });
      })
    );
  }
});
