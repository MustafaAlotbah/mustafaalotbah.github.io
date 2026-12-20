// Guitar Practice offline: the app, its guitars and its fonts kept on the device, served from there
// first. The list of files (offline.json) and the version below are written by the build
// (scripts/practice-offline.mjs); a new version is a new sw.js, so the browser installs it, keeps the
// new files, and takes over when the app asks (its "Update" button) or opens again. The sheets are
// not here: they are in IndexedDB. GitHub's API is never cached.
const VERSION = 'b8db1579690a';
const CACHE = `practice-${VERSION}`;
const SHELL = '/practice/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const list = await (await fetch(`/practice/offline.json?v=${VERSION}`, { cache: 'reload' })).json();
      const cache = await caches.open(CACHE);
      await cache.addAll(list.files.map((url) => new Request(url, { cache: 'reload' })));
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('practice-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'update') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Every page of the app is its one shell
  if (request.mode === 'navigate' && url.pathname.startsWith('/practice')) {
    event.respondWith(fromCache(SHELL).then((hit) => hit ?? fetch(request)));
    return;
  }
  event.respondWith(
    fromCache(url.pathname).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          // Anything else the app loads, kept as well (a font of a script it met later)
          if (response.ok && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/soft-nylon/'))) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(url.pathname, copy));
          }
          return response;
        }),
    ),
  );
});

async function fromCache(path) {
  const cache = await caches.open(CACHE);
  return (await cache.match(path)) ?? undefined;
}
