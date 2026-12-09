// Çevrimdışı çalışma: internet varsa her zaman en yeni sürüm (ağ önce), yoksa / 4 sn içinde yanıt
// gelmezse önbellekteki sürüm. Böylece güncellemeler ilk açılışta gelir, salonda çekmese de açılır.
const CACHE = 'powerbuilding-v33';
const ASSETS = [
  './', 'index.html', 'css/style.css', 'program.json', 'manifest.webmanifest',
  'js/app.js', 'js/storage.js', 'js/sync.js', 'js/logic/progression.js', 'js/logic/rpe.js', 'js/logic/rounding.js', 'js/logic/program.js', 'js/logic/bodyweight.js', 'js/logic/merge.js', 'js/logic/schedule.js', 'js/logic/warmup.js', 'js/crypto.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (/\/vault\.json$/.test(new URL(e.request.url).pathname)) return; // giriş bilgisi her zaman güncel
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = () => cache.match(e.request, { ignoreSearch: true });
    try {
      const res = await Promise.race([
        fetch(e.request, { cache: 'no-cache' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('yavaş ağ')), 4000)),
      ]);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cached()) || Response.error();
    }
  }));
});
