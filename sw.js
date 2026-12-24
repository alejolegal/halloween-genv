/* Service worker del panel de staff: permite abrir y usar el control de puerta sin internet.
 * Estrategia: red primero (con límite de tiempo) y, si no hay conexión, la copia guardada.
 * No toca las llamadas a Supabase: los datos se guardan aparte (localStorage) desde staff.js. */
const CACHE = 'xmas-staff-v1';
const CDN = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
];
const LOCAL = ['staff.html', 'css/styles.css', 'css/staff.css', 'js/staff.js', 'js/api.js', 'js/config.js', 'js/common.js'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all([
      ...LOCAL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})),
      ...CDN.map((u) => fetch(u, { mode: 'no-cors' }).then((r) => c.put(u, r)).catch(() => {})),
    ]);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('xmas-staff-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function handled(url) {
  if (CDN.includes(url.href)) return true;
  if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) return true;
  if (url.origin !== self.location.origin) return false;
  return /\/(staff\.html)?$/.test(url.pathname) ? url.pathname.endsWith('staff.html')
    : /\/(css|js)\/[^/]+\.(css|js)$/.test(url.pathname);
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!handled(url)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    // Clave sin "?v=" para que la versión guardada sirva aunque cambie el número
    const key = url.origin === self.location.origin ? url.origin + url.pathname : req.url;
    const net = fetch(req).then((res) => {
      if (res && (res.ok || res.type === 'opaque')) c.put(key, res.clone()).catch(() => {});
      return res;
    });
    try {
      return await withTimeout(net, 5000);
    } catch {
      const hit = await c.match(key) || await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      // Red lenta y sin copia: esperar la respuesta real en vez de cortar
      return net.catch(() => new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
    }
  })());
});
