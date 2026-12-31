// Monstera offline scouting
const CACHE_NAME = 'monstera-pwa-__VERSION__';
const APP_SHELL = ['/', '/scout', '/repairs', '/manifest.webmanifest', '/icon.svg', ...__ASSETS__];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME && /^(monstera|kapok|bromeliad)-pwa-/.test(k)).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache scouting API calls.
  if (url.pathname.startsWith('/api/')) return;

  // Only use this version's shell. Static hosts can vary asset responses by
  // Origin, which differs between the install request and module loads.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(url.pathname, { ignoreVary: true }))
        ?? (await cache.match('/', { ignoreVary: true }))
        ?? Response.error();
    }));
  } else if (APP_SHELL.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE_NAME).then(async cache =>
      (await cache.match(req, { ignoreVary: true })) ?? fetch(req)
    ));
  }
});
