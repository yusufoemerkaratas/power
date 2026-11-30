import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('Service worker dolu ve tüm uygulama dosyalarını önbelleğe alıyor (çevrimdışı çalışma)', () => {
  const sw = read('sw.js');
  assert.ok(sw.length > 200, 'sw.js boş!');
  assert.match(sw, /addEventListener\('install'/);
  assert.match(sw, /addEventListener\('fetch'/);
  const assets = [...sw.matchAll(/'([^']+\.(?:js|css|json|html|svg|png|webmanifest))'/g)].map((m) => m[1]);
  for (const a of assets) assert.ok(existsSync(new URL(a, root)), `ASSETS'te olmayan dosya: ${a}`);
  const js = [
    ...readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
    ...readdirSync(new URL('js/logic/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/logic/${f}`),
  ];
  for (const f of js) assert.ok(assets.includes(f), `sw.js ASSETS listesinde eksik: ${f}`);
  for (const f of ['index.html', 'css/style.css', 'program.json', 'manifest.webmanifest']) assert.ok(assets.includes(f), f);
});
