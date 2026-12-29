// Z Typers Service Worker — Firebase & Live Competition Safe
const CACHE_VERSION = 'ztypers-static-v5';
const PRECACHE_URLS = [
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// Never cache Firebase Auth, Firestore, Functions, Payments, or API requests
const BYPASS_HOSTS = [
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'cloudfunctions.net',
  'firebaseio.com',
  'firebaseinstallations.googleapis.com',
  'googleapis.com',
  'razorpay.com',
  'supabase.co',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Strict Network-Only for Firebase, auth, payments, functions & APIs
  if (
    BYPASS_HOSTS.some((h) => url.hostname.endsWith(h)) ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  // Manifest: always Network-first so theme_color/display updates propagate cleanly
  if (url.origin === self.location.origin && url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((resp) => {
          if (resp && resp.status === 200) {
            const copy = resp.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Navigation requests: Network-first with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline.html'))
    );
    return;
  }

  // Versioned immutable assets & icons: Cache-first
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/'))
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((resp) => {
          const contentType = resp?.headers?.get('content-type') || '';
          const isValidAsset = resp && resp.status === 200 && !contentType.includes('text/html');
          if (isValidAsset) {
            const copy = resp.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(request, copy)).catch(() => {});
          }
          return resp;
        });
      })
    );
  }
});
