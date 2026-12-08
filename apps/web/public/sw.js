/*
 * Comanda's Service Worker: the online menu and the kiosk keep opening without a network,
 * plus the "your order is ready" notification (notificationclick).
 *
 * Hand-written, without a library (Serwist, next-pwa), so each strategy can be explained
 * in one line. It is registered only by the online menu and the kiosk (`ServiceWorkerRegistration`
 * in `components/pwa`), but the scope is `/`: so everything not covered by the rules
 * below passes without `respondWith`, as if the Service Worker did not exist (backoffice,
 * kitchen, counter, status board, authentication, orders, payments, SSE).
 *
 * Strategies:
 * - public menu (`/api/menus/…`, `/api/stores/<id>/menu`) and the menu and kiosk
 *   pages: NETWORK FIRST, the cached copy only when offline (the menu changes: sold out, versions);
 * - images (`/api/images/…`): CACHE FIRST (a new id per image, they never change), with a limit;
 * - `/_next/static/…`: CACHE FIRST only in production (`?static=1` on registration): the names
 *   carry a content hash. In development the names do not change and would break hot reload.
 */

/** Changing the version deletes the old caches on `activate`. */
const VERSION = 'v1';
const CACHES = {
  pages: `comanda-pages-${VERSION}`,
  menu: `comanda-menu-${VERSION}`,
  images: `comanda-images-${VERSION}`,
  static: `comanda-static-${VERSION}`,
};
const MAX_IMAGES = 200;
const CACHE_STATIC = new URL(self.location.href).searchParams.get('static') === '1';

/** The first segments that are NEVER menu pages (the menu is `/<org>/<store>`). */
const NOT_MENU = new Set([
  'admin',
  'kitchen',
  'pos',
  'board',
  'login',
  'register',
  'account',
  'invite',
  'pair',
  'pay',
  'o',
  'api',
  '_next',
]);

self.addEventListener('install', () => {
  // A kiosk never closes the tab: without this, the new version would wait forever.
  // Taking over right away is safe, because the page does not reload: only the next
  // requests are served by the new rules.
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const current = new Set(Object.values(CACHES));
      for (const name of await caches.keys()) {
        if (name.startsWith('comanda-') && !current.has(name)) await caches.delete(name);
      }
      // The registering page is controlled right away (without waiting for a navigation).
      await self.clients.claim();
    })(),
  );
});

/** Which strategy serves this request? `null` = the Service Worker stays out of it. */
function strategyFor(request) {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  const path = url.pathname;

  if (request.mode === 'navigate') {
    const segments = path.split('/').filter(Boolean);
    const isKiosk = path === '/kiosk';
    const isMenu = segments.length === 2 && !NOT_MENU.has(segments[0]);
    return isKiosk || isMenu ? { kind: 'network-first', cache: CACHES.pages } : null;
  }
  if (path.startsWith('/api/images/')) return { kind: 'cache-first', cache: CACHES.images };
  if (path.startsWith('/api/menus/') || /^\/api\/stores\/[^/]+\/menu$/.test(path)) {
    return { kind: 'network-first', cache: CACHES.menu };
  }
  if (CACHE_STATIC && path.startsWith('/_next/static/')) {
    return { kind: 'cache-first', cache: CACHES.static };
  }
  return null;
}

self.addEventListener('fetch', (event) => {
  const strategy = strategyFor(event.request);
  if (!strategy) return; // the browser handles the request as usual
  event.respondWith(
    strategy.kind === 'network-first'
      ? networkFirst(event.request, strategy.cache)
      : cacheFirst(event.request, strategy.cache),
  );
});

/** Only complete same-origin responses are cached (no errors, no redirects). */
function storable(response) {
  return response.ok && response.type === 'basic' && response.status === 200;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (storable(response)) await cache.put(request, response.clone());
    return response;
  } catch {
    // Offline (`fetch` only rejects then): the last good copy, or the "offline" page.
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') return offlinePage();
    return Response.error();
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (storable(response)) {
    await cache.put(request, response.clone());
    if (cacheName === CACHES.images) await trim(cache, MAX_IMAGES);
  }
  return response;
}

/** Keys come out in insertion order: the oldest are deleted. */
async function trim(cache, max) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(key);
}

function offlinePage() {
  const html = `<!doctype html><html lang="pt"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sem ligação · Comanda</title>
<main style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:1rem">
<h1>Sem ligação</h1>
<p>Esta página ainda não foi aberta neste aparelho, por isso não há uma cópia guardada.
Volte a tentar quando houver rede.</p>
<p lang="en">You are offline. Please try again when the connection is back.</p>
</main></html>`;
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

/* The "ready" notification (shown by the tracking page): tapping it opens that order. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url ?? '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => w.url === target);
      if (open) return open.focus();
      return self.clients.openWindow(target);
    })(),
  );
});
