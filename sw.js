// Offline support: keeps the app's own files so the home-screen app opens without a
// connection. Weather data is not cached here; the app keeps its last good data itself.
// tools/bump-version.sh updates the ?v= tags below along with the rest of the site.

const VERSION = '?v=202612141213';
const CACHE = 'eet-' + VERSION.slice(3);
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/eet.css?v=202612141213',
  './js/api.js?v=202612141213',
  './js/ascii.js?v=202612141213',
  './js/asciiradar.js?v=202612141213',
  './js/audio.js?v=202612141213',
  './js/grid.js?v=202612141213',
  './js/main.js?v=202612141213',
  './js/models.js?v=202612141213',
  './js/push.js?v=202612141213',
  './js/config.js?v=202612141213',
  './js/nowcast.js?v=202612141213',
  './js/panels.js?v=202612141213',
  './js/radar.js?v=202612141213',
  './js/store.js?v=202612141213',
  './js/text.js?v=202612141213',
  './js/units.js?v=202612141213',
  './js/util.js?v=202612141213',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/topojson-client.min.js',
  './vendor/fonts/DejaVuSansMono.woff2',
  './vendor/fonts/DejaVuSansMono-Bold.woff2',
  './data/us-10m.json',
  './assets/mark.svg',
  './assets/icon-192.png',
  './assets/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('eet-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// push notifications from the EET push server
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'EET', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Exterior Environment Terminal', {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: !!d.renotify,
    requireInteraction: !!d.sticky,
    icon: 'assets/icon-192.png',
    badge: 'assets/icon-192.png',
    data: { url: './' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // weather APIs and radar go straight to the network

  // pages: network first so updates show up, cached copy when offline
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // versioned files: cache first
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }))
  );
});
