/*
 * Service Worker do Comanda: o menu online e o quiosque continuam a abrir sem rede, e o
 * aviso "o seu pedido está pronto" (notificationclick).
 *
 * Escrito à mão, sem biblioteca (Serwist, next-pwa), para cada estratégia se explicar
 * numa linha. É registado só pelo menu online e pelo quiosque (`ServiceWorkerRegistration`
 * em `components/pwa`), mas o âmbito é `/`: por isso, tudo o que não está nas regras
 * abaixo passa sem `respondWith`, como se o Service Worker não existisse (backoffice,
 * cozinha, caixa, ecrã de estado, autenticação, pedidos, pagamentos, SSE).
 *
 * Estratégias:
 * - menu público (`/api/menus/…`, `/api/stores/<id>/menu`) e páginas do menu e do
 *   quiosque: REDE PRIMEIRO, a cópia guardada só sem rede (o menu muda: esgotados, versões);
 * - fotos (`/api/images/…`): CACHE PRIMEIRO (um id novo por foto, nunca mudam), com limite;
 * - `/_next/static/…`: CACHE PRIMEIRO só em produção (`?static=1` no registo): os nomes têm
 *   um hash do conteúdo. Em desenvolvimento os nomes não mudam e partiriam o hot reload.
 */

/** Mudar a versão apaga as caches antigas no `activate`. */
const VERSION = 'v1';
const CACHES = {
  pages: `comanda-pages-${VERSION}`,
  menu: `comanda-menu-${VERSION}`,
  images: `comanda-images-${VERSION}`,
  static: `comanda-static-${VERSION}`,
};
const MAX_IMAGES = 200;
const CACHE_STATIC = new URL(self.location.href).searchParams.get('static') === '1';

/** Os primeiros segmentos que NUNCA são páginas do menu (o menu é `/<org>/<loja>`). */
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
  // Um quiosque nunca fecha o separador: sem isto, a versão nova ficava à espera para
  // sempre. Assumir já é seguro, porque a página não recarrega: só os pedidos seguintes
  // passam a ser servidos pelas regras novas.
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const current = new Set(Object.values(CACHES));
      for (const name of await caches.keys()) {
        if (name.startsWith('comanda-') && !current.has(name)) await caches.delete(name);
      }
      // A página que registou passa já a ser controlada (sem esperar por uma navegação).
      await self.clients.claim();
    })(),
  );
});

/** Que estratégia serve este pedido? `null` = o Service Worker não se mete. */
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
  if (!strategy) return; // o browser trata do pedido como sempre
  event.respondWith(
    strategy.kind === 'network-first'
      ? networkFirst(event.request, strategy.cache)
      : cacheFirst(event.request, strategy.cache),
  );
});

/** Só se guardam respostas completas da própria origem (nem erros, nem redirecionamentos). */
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
    // Sem rede (o `fetch` só rejeita aí): a última cópia boa, ou a página "sem ligação".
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

/** As chaves saem pela ordem de inserção: apagam-se as mais antigas. */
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

/* O aviso "pronto" (mostrado pela página de acompanhamento): tocar abre esse pedido. */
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
