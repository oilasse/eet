// Offline support: keeps the app's own files so the home-screen app opens without a
// connection. Weather data is not cached here; the app keeps its last good data itself.
// tools/bump-version.sh updates the ?v= tags below along with the rest of the site.

const VERSION = '?v=202612310725';
const CACHE = 'eet-' + VERSION.slice(3);
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/eet.css?v=202612310725',
  './js/api.js?v=202612310725',
  './js/ascii.js?v=202612310725',
  './js/asciiradar.js?v=202612310725',
  './js/audio.js?v=202612310725',
  './js/grid.js?v=202612310725',
  './js/main.js?v=202612310725',
  './js/models.js?v=202612310725',
  './js/push.js?v=202612310725',
  './js/briefline.js?v=202612310725',
  './js/radarsrc.js?v=202612310725',
  './js/cells.js?v=202612310725',
  './js/clockscene.js?v=202612310725',
  './js/holidays.js?v=202612310725',
  './js/nye.js?v=202612310725',
  './js/ambient.js?v=202612310725',
  './js/drone.js?v=202612310725',
  './js/timekeep.js?v=202612310725',
  './js/work.js?v=202612310725',
  './js/notes.js?v=202612310725',
  './js/swl.js?v=202612310725',
  './js/swlui.js?v=202612310725',
  './js/tune.js?v=202612310725',
  './js/tools.js?v=202612310725',
  './js/ride.js?v=202612310725',
  './js/wake.js?v=202612310725',
  './js/shutter.js?v=202612310725',
  './js/config.js?v=202612310725',
  './js/nowcast.js?v=202612310725',
  './js/nowcore.js?v=202612310725',
  './js/n0q.js?v=202612310725',
  './js/nextrain.js?v=202612310725',
  './js/nowold.js?v=202612310725',
  './js/nowscore.js?v=202612310725',
  './js/panels.js?v=202612310725',
  './js/radar.js?v=202612310725',
  './js/store.js?v=202612310725',
  './js/text.js?v=202612310725',
  './js/units.js?v=202612310725',
  './js/util.js?v=202612310725',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/topojson-client.min.js',
  './vendor/fonts/DejaVuSansMono.woff2',
  './vendor/fonts/DejaVuSansMono-Bold.woff2',
  './data/us-10m.json',
  './data/shortwave.json',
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
    data: { url: d.url || './' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const url = (e.notification.data && e.notification.data.url) || './';
    const panel = /[?&]panel=(\w+)/.exec(url);
    for (const c of all) {
      if ('focus' in c) {
        c.postMessage({ type: 'open', url });
        if (panel) c.postMessage({ type: 'panel', panel: panel[1] });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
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
      // GitHub Pages lets browsers hold pages for 10 minutes; ask past that so a new version shows on the next open
      fetch(req, { cache: 'no-cache' })
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // the shortwave schedule changes without a new version: answer from the cache, refresh it for next time
  if (url.pathname.endsWith('/data/shortwave.json')) {
    const fresh = fetch(req.url, { cache: 'no-cache' }).then(res => {
      if (!res.ok) return res;
      const copy = res.clone();
      return caches.open(CACHE).then(c => c.put(req.url, copy)).then(() => res);
    });
    e.waitUntil(fresh.catch(() => {}));
    e.respondWith(caches.match(req).then(hit => hit || fresh));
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
