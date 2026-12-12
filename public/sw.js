// Lets the installed app open without a network: pages are fetched fresh when online (a copy is kept for offline),
// Next's build files (hashed, never change) are kept once fetched. AI, sync and version checks always go to the network.
const CACHE = 'wonseo-app';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function keep(req, res) {
  const c = await caches.open(CACHE);
  await c.put(req, res);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - 300))) await c.delete(k); // old builds' files go first
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(keep(url.pathname, copy)); }
      return res;
    }).catch(async () => (await caches.match(url.pathname)) ?? new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>오프라인</title>'
      + '<p style="font:16px system-ui;padding:24px">인터넷에 연결되어 있지 않습니다. 이 화면은 아직 한 번도 열지 않아 저장된 것이 없습니다. '
      + '<a href="/">서재</a>를 열거나 인터넷에 연결한 뒤 다시 열어 주세요.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } })));
  } else if (url.pathname.startsWith('/_next/static/')) {
    e.respondWith(caches.match(req).then((hit) => hit ?? fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(keep(req, copy)); }
      return res;
    })));
  }
});
