// GitHub senkronizasyonu: verileri özel (private) bir depodaki data.json dosyasına yazar / okur.
// Token yalnızca bu cihazda, ayrı bir anahtarda saklanır ve JSON yedeğine dahil edilmez.

const KEY = 'powerbuilding-takip:sync';
const API = 'https://api.github.com';

// Şifre kilidi açıkken ayar localStorage yerine bellekte tutulur ve şifreli kasaya yazılır.
let memory = undefined;
let onMemoryChange = () => {};
export function useMemory(cfg, onChange) { memory = cfg ?? null; onMemoryChange = onChange; }
export function usePlain() { memory = undefined; }

export function loadSyncConfig() {
  if (memory !== undefined) return memory;
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}

export function saveSyncConfig(cfg) {
  if (memory !== undefined) { memory = cfg ?? null; onMemoryChange(); return; }
  try {
    if (cfg) localStorage.setItem(KEY, JSON.stringify(cfg));
    else localStorage.removeItem(KEY);
  } catch { /* yoksay */ }
}

/** "kullanici/depo", "github.com/kullanici/depo" veya tam URL → {owner, repo}. */
export function parseRepo(input) {
  const s = String(input || '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = s.match(/(?:github\.com[/:])?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

/** UTF-8 metin → base64 (Türkçe karakterler güvenli). */
export function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function gh(cfg, path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    cache: 'no-store',
  });
  return res;
}

function explain(status) {
  if (status === 401) return 'Token geçersiz veya süresi dolmuş.';
  if (status === 403) return 'Token bu depoya yazma iznine sahip değil (Contents: Read and write gerekli).';
  if (status === 404) return 'Depo bulunamadı ya da token bu depoya erişemiyor.';
  return `GitHub hatası (${status}).`;
}

/** Bağlantıyı test eder. Dönen: { ok, private, message } */
export async function testConnection(cfg) {
  try {
    const res = await gh(cfg, `/repos/${cfg.owner}/${cfg.repo}`);
    if (!res.ok) return { ok: false, message: explain(res.status) };
    const info = await res.json();
    if (info.permissions && info.permissions.push === false) return { ok: false, message: explain(403) };
    return { ok: true, private: !!info.private, message: info.private ? 'Bağlantı tamam (özel depo).' : 'Bağlandı ama depo HERKESE AÇIK! Ayarlarından private yap.' };
  } catch {
    return { ok: false, message: 'İnternet bağlantısı yok veya GitHub\'a ulaşılamadı.' };
  }
}

async function getFile(cfg) {
  const res = await gh(cfg, `/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(explain(res.status));
  return res.json();
}

/** Verileri yükler (oluşturur veya günceller). Dönen: { ok, message } */
export async function pushData(cfg, payload) {
  const body = JSON.stringify(payload, null, 2);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const existing = await getFile(cfg);
      const res = await gh(cfg, `/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path}`, {
        method: 'PUT',
        body: JSON.stringify({
          message: `Antrenman verisi ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
          content: toBase64(body),
          ...(existing?.sha ? { sha: existing.sha } : {}),
        }),
      });
      if (res.ok) return { ok: true, message: 'GitHub\'a kaydedildi.' };
      if ((res.status === 409 || res.status === 422) && attempt === 0) continue; // sha çakışması: tekrar dene
      return { ok: false, message: explain(res.status) };
    } catch (e) {
      return { ok: false, message: e.message?.startsWith('GitHub') || e.message?.startsWith('Token') || e.message?.startsWith('Depo') ? e.message : 'İnternet bağlantısı yok; sonra tekrar denenecek.' };
    }
  }
  return { ok: false, message: 'Kaydedilemedi.' };
}

/** Uzak veriyi metin olarak getirir. Dosya yoksa null. */
export async function pullText(cfg) {
  const file = await getFile(cfg);
  if (!file) return null;
  if (file.content) return fromBase64(file.content);
  // 1 MB üstü dosyalarda içerik gelmez: ham indir
  const res = await fetch(file.download_url, { headers: { Authorization: `Bearer ${cfg.token}` }, cache: 'no-store' });
  return res.text();
}
