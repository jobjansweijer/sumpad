// Sumpad service worker: stale-while-revalidate for the whole app shell at once.
// Every launch is served from the cache; a fresh copy of the complete shell is fetched in
// the background and swapped in only when every file arrived, so index.html and engine.js
// can never come from different deploys. The new version shows on the next launch.
'use strict';
const PREFIX = 'sumpad-';
const CACHE = PREFIX + 'v4'; // bump when the list below changes
const SCOPE = self.registration ? self.registration.scope : new URL('./', self.location.href).href;
const at = (path) => new URL(path, SCOPE).href;
const PAGE = at('./');
const INDEX = at('index.html');
const SHELL = [
  PAGE, INDEX, // these two first: fetchShell counts on it
  ...['engine.js', 'manifest.webmanifest', 'favicon.svg',
    'icons/favicon-32.png', 'icons/icon-180.png', 'icons/icon-192.png',
    'icons/icon-512.png', 'icons/icon-maskable-512.png'].map(at),
];
const REFRESH_DELAY = 1500; // let the page finish loading its files from the old copy first
// Requests differ in headers between the cache.put here and a real page load; never let a
// Vary header on the host's responses turn that into a miss.
const MATCH = { ignoreSearch: true, ignoreVary: true };

// Downloads everything, bodies included, before the cache is touched: a connection that drops
// halfway can't leave a half-filled cache.
async function fetchShell() {
  const files = await Promise.all(SHELL.map(async (url) => {
    const r = await fetch(new Request(url, { cache: 'no-cache' }));
    if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
    return {
      url, redirected: r.redirected,
      type: r.headers.get('Content-Type') || 'application/octet-stream',
      body: await r.arrayBuffer(),
    };
  }));
  // Safari refuses a redirected response for a page. Hosts may redirect './' to index.html or
  // the other way round, so store whichever arrived directly under both names. When neither
  // did, or another file was redirected, this is something like a login page: keep the old copy.
  const [root, index, ...rest] = files;
  const page = !root.redirected ? root : !index.redirected ? index : null;
  if (!page || rest.some((f) => f.redirected)) throw new Error('The server redirected to another page');
  const existed = await caches.has(CACHE);
  const cache = await caches.open(CACHE);
  const put = (url, f) => cache.put(url, new Response(f.body, { headers: { 'Content-Type': f.type } }));
  try {
    await Promise.all([put(PAGE, page), put(INDEX, page), ...rest.map((f) => put(f.url, f))]);
  } catch (e) {
    if (!existed) await caches.delete(CACHE);
    throw e;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetchShell().then(() => self.skipWaiting(), async (error) => {
    // The page only sees that installing failed, so tell it why.
    const pages = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
    for (const p of pages) p.postMessage({ type: 'sumpad-install-error', text: error.name + ': ' + error.message });
    throw error;
  }));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Other apps may share this origin (user.github.io): only touch our own caches.
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

// The page asks for this when the worker is there but its cache is gone.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'sumpad-refill' || !event.ports[0]) return;
  event.waitUntil(fetchShell().then(
    () => event.ports[0].postMessage({}),
    (error) => event.ports[0].postMessage({ error: error.name + ': ' + error.message })));
});

async function answer(request, isPage) {
  let cache = null;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(isPage ? PAGE : request, MATCH);
    if (hit) return hit;
  } catch (e) { /* no cache storage: use the network */ }
  try {
    return await fetch(request);
  } catch (e) {
    const spare = isPage && cache && await cache.match(INDEX, MATCH);
    if (spare) return spare;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Also leaves out every scheme but our own http(s).
  if (request.method !== 'GET' || !request.url.startsWith(self.location.origin + '/')) return;
  const isPage = request.mode === 'navigate';
  event.respondWith(answer(request, isPage));
  if (isPage) {
    event.waitUntil(new Promise((r) => setTimeout(r, REFRESH_DELAY)).then(fetchShell).catch(() => {}));
  }
});
