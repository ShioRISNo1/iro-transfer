// 自分のファイルだけを保存し、以後は通信せずに返す。それ以外への要求は通さない。
const CACHE = 'iro-96272c59e0de', FILES = ['./', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(k => Promise.all(k.filter(x => x.startsWith('iro-') && x !== CACHE).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => e.respondWith((async () => {
  const c = await caches.open(CACHE);
  const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
  return hit || new Response('', { status: 404 });
})()));
addEventListener('message', e => { if (e.data === 'skip') skipWaiting(); });
