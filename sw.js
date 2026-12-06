// Family tree app service worker.
// Keeps the app working offline and turns encrypted pictures (e/<id>.bin)
// into viewable images (img/<id>) using the key the page stored after unlock.
const BUILD = '20261206104101';
const SHELL = 'shell-' + BUILD;
const ENC = 'enc-v1';          // encrypted pictures never change for a given id, so this cache survives builds
const FONTS = 'fonts-v1';
const SHELL_FILES = ['./', 'index.html', 'unlock.js', 'suggest.js', 'app.js', 'vendor/d3.min.js', 'vendor/dagre.min.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'meta.json', 'data.bin', 'inbox.bin'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

let keyP = null;
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('family-app', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function getKey() {
  if (!keyP) keyP = (async () => {
    const db = await idb();
    const raw = await new Promise((res, rej) => {
      const q = db.transaction('kv').objectStore('kv').get('key');
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    if (!raw) throw new Error('locked');
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  })().catch(err => { keyP = null; throw err; });
  return keyP;
}
self.addEventListener('message', e => { if (e.data === 'key-changed') keyP = null; });

async function decryptBin(buf) {
  const key = await getKey();
  const u = new Uint8Array(buf);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12));
}

function sniff(u) {
  if (u[0] === 0x89 && u[1] === 0x50) return 'image/png';
  if (u[0] === 0x47 && u[1] === 0x49) return 'image/gif';
  if (u[0] === 0x52 && u[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

async function picture(id) {
  const url = new URL('e/' + id + '.bin', self.registration.scope).href;
  const cache = await caches.open(ENC);
  let r = await cache.match(url);
  if (!r) {
    r = await fetch(url);
    if (!r.ok) return new Response('', { status: 404 });
    await cache.put(url, r.clone());
  }
  try {
    const plain = new Uint8Array(await decryptBin(await r.arrayBuffer()));
    return new Response(plain, { headers: { 'Content-Type': sniff(plain), 'Cache-Control': 'no-store' } });
  } catch (err) {
    return new Response('', { status: 403 });
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);

  if (url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req); if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r;
    }).catch(() => new Response('', { status: 504 })));
    return;
  }
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);

  if (rel.startsWith('img/')) { e.respondWith(picture(decodeURIComponent(rel.slice(4)))); return; }

  // Page, data and settings: network first so relatives see updates, cache when offline.
  if (rel === '' || rel === 'index.html' || rel === 'data.bin' || rel === 'inbox.bin' || rel === 'meta.json') {
    e.respondWith((async () => {
      const c = await caches.open(SHELL);
      const keyUrl = rel === '' ? 'index.html' : rel;
      try {
        const r = await fetch(req, { cache: 'no-cache' });
        if (r.ok) c.put(keyUrl, r.clone());
        return r;
      } catch (err) {
        return (await c.match(keyUrl)) || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});
