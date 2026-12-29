const scope = self.registration.scope;
const cachePrefix = 'cube-rhythm-dash:' + scope + ':';
const cacheName = cachePrefix + 'v2';
const shell = new Set([
  './', './index.html', './style.css', './manifest.webmanifest', './assets/bg.jpg',
  './assets/icon-192.png', './assets/icon-512.png', './src/config.js',
  './src/game.js', './src/main.js', './src/renderer.js', './src/audio.js',
].map((path) => new URL(path, scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll([...shell])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) =>
    Promise.all(names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName).map((name) => caches.delete(name)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  if (!shell.has(url.href)) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(url.href) || Response.error();
  }));
});
