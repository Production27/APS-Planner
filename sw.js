// Keep schedule data in the app's IndexedDB. The published shell includes
// its own main script, so a single cache.put commits the whole release.
// Separate from v1: a worker from before the migration can still write v1.
const SHELL = 'teamsync-shell-v2';
const ASSETS = 'teamsync-app-v1';
const root = new URL('./', self.location.href).href;
const home = new URL('dist/home3d.js', root).pathname;
const assets = new URL('assets/', root).pathname;

async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
}

async function release(signal) {
  const res = await fetch(root, {cache:'no-store', signal});
  if (res.status !== 200) throw Error('Site unavailable');
  const text = await res.clone().text();
  const script = text.match(/<script data-app="([a-f0-9]{64})">([^]*?)<\/script>/);
  if (!text.trimEnd().endsWith('<!-- TeamSync complete -->') ||
      !script || !script[2] || await digest(script[2]) !== script[1]) throw Error('Incomplete release');
  return res;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.put(root, await release());
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
  // These optional files were requested before the first page was controlled.
  event.waitUntil(caches.open(ASSETS).then(cache => Promise.allSettled([
    'manifest.webmanifest', 'assets/icons/icon-192.png',
    'assets/fonts/public-sans-latin-wght-normal.woff2',
    'assets/fonts/ibm-plex-mono-latin-500-normal.woff2'
  ].map(path => cache.add(path)))));
});

let latest = 0;
async function navigate() {
  const id = ++latest;
  const cache = await caches.open(SHELL);
  const saved = await cache.match(root);
  const controller = new AbortController();
  const timer = saved && setTimeout(() => controller.abort(), 4000);
  try {
    const page = await release(controller.signal);
    if (id === latest && !controller.signal.aborted) {
      // A quota error must leave the previous release usable.
      await cache.put(root, page.clone()).catch(() => {});
    }
    return page;
  } catch (err) {
    if (saved) return saved;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function asset(request, url) {
  const cache = await caches.open(ASSETS);
  const saved = await cache.match(request);
  if (saved) return saved;
  const res = await fetch(request);
  if (res.status !== 200) return res;
  if (url.pathname === home) {
    // Pages ignores query strings when selecting the file. An older tab
    // must keep its simple fallback if that model is no longer available.
    if (url.search !== '?v=' + (await digest(await res.clone().text())).slice(0,20)) return Response.error();
  }
  try {
    await cache.put(request,res.clone());
    if (url.pathname === home) {
      for (const key of await cache.keys()) {
        if (new URL(key.url).pathname === home && key.url !== request.url) await cache.delete(key);
      }
    }
  } catch { /* optional assets can still render when storage is full */ }
  return res;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate' && [root, root+'index.html'].includes(url.origin+url.pathname)) {
    event.respondWith(navigate());
  } else if (url.pathname === home || url.pathname.startsWith(assets) || url.href === root+'manifest.webmanifest') {
    event.respondWith(asset(req,url));
  }
  // Leave version.txt, privacy, status and the server alone.
});
