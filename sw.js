// Sumpad service worker: stale-while-revalidate for the whole app shell at once.
// Every launch is served from the cache; a fresh copy of the complete shell is fetched in
// the background and swapped in only when every file arrived, so index.html and engine.js
// can never come from different deploys. The new version shows on the next launch.
'use strict';
const PREFIX = 'sumpad-';
const CACHE = PREFIX + 'v3'; // bump when the list below changes
const SHELL = [
  './', 'index.html', // these two first: fetchShell counts on it
  'engine.js', 'manifest.webmanifest', 'favicon.svg',
  'icons/favicon-32.png', 'icons/icon-180.png', 'icons/icon-192.png',
  'icons/icon-512.png', 'icons/icon-maskable-512.png',
];
const REFRESH_DELAY = 1500; // let the page finish loading its files from the old copy first

async function fetchShell() {
  const responses = await Promise.all(SHELL.map((url) => fetch(new Request(url, { cache: 'no-cache' }))));
  if (responses.some((r) => !r.ok)) throw new Error('incomplete shell');
  // Safari refuses a redirected response for a page. Hosts may redirect './' to index.html or
  // the other way round, so store whichever arrived directly under both names. When neither
  // did, or another file was redirected, this is something like a login page: keep the old copy.
  const [root, index, ...files] = responses;
  const page = !root.redirected ? root : !index.redirected ? index : null;
  if (!page || files.some((r) => r.redirected)) throw new Error('redirected shell');
  const cache = await caches.open(CACHE);
  await Promise.all([
    cache.put('./', page.clone()), cache.put('index.html', page),
    ...files.map((r, i) => cache.put(SHELL[i + 2], r)),
  ]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetchShell().then(() => self.skipWaiting()));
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

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const isPage = request.mode === 'navigate';
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(isPage ? './' : request, { ignoreSearch: true });
    return hit || fetch(request);
  })());
  if (isPage) {
    event.waitUntil(new Promise((r) => setTimeout(r, REFRESH_DELAY)).then(fetchShell).catch(() => {}));
  }
});
