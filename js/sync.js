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

const TIMEOUT_MS = 20000;

async function gh(cfg, path, opts = {}, accept = 'application/vnd.github+json') {
  // Takılan bağlantı (zayıf mobil ağ, giriş portalı) eşitlemeyi sonsuza dek kilitlemesin
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${API}${path}`, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        Accept: accept,
        Authorization: `Bearer ${cfg.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      cache: 'no-store',
    });
  } catch (e) {
    throw new Error(e?.name === 'AbortError' ? 'GitHub yanıt vermedi (zaman aşımı); sonra tekrar denenecek.' : 'İnternet yok; sonra tekrar denenecek.');
  } finally {
    clearTimeout(t);
  }
}

function explain(status, res) {
  if (status === 401) return 'Token geçersiz veya süresi dolmuş.';
  if (status === 403 || status === 429) {
    if (res?.headers?.get?.('x-ratelimit-remaining') === '0' || status === 429) return 'GitHub istek sınırı doldu; biraz sonra tekrar denenecek.';
    return 'Token bu depoya yazma iznine sahip değil (Contents: Read and write gerekli).';
  }
  if (status === 404) return 'Depo bulunamadı ya da token bu depoya erişemiyor.';
  return `GitHub hatası (${status}).`;
}

/** Bağlantıyı test eder. Dönen: { ok, private, message } */
export async function testConnection(cfg) {
  try {
    const res = await gh(cfg, `/repos/${cfg.owner}/${cfg.repo}`);
    if (!res.ok) return { ok: false, message: explain(res.status, res) };
    const info = await res.json();
    if (info.permissions && info.permissions.push === false) return { ok: false, message: explain(403) };
    return { ok: true, private: !!info.private, message: info.private ? 'Bağlantı tamam (özel depo).' : 'Bağlandı ama depo HERKESE AÇIK! Ayarlarından private yap.' };
  } catch (e) {
    return { ok: false, message: e.message || 'İnternet bağlantısı yok veya GitHub\'a ulaşılamadı.' };
  }
}

const filePath = (cfg) => `/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path}`;

/**
 * Uzak dosyayı getirir: { text, sha } veya dosya yoksa null.
 * sha, yazarken "bu sürümün üstüne yazıyorum" kontrolü için saklanır (çakışma koruması).
 * 1 MB üstü dosyalarda içerik JSON'da gelmez; aynı uçtan ham içerik istenir (100 MB'a kadar).
 */
export async function pullFile(cfg) {
  const res = await gh(cfg, filePath(cfg));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(explain(res.status, res));
  const file = await res.json();
  if (file.content) return { text: fromBase64(file.content), sha: file.sha };
  const raw = await gh(cfg, filePath(cfg), {}, 'application/vnd.github.raw+json');
  if (!raw.ok) throw new Error(explain(raw.status, raw));
  return { text: await raw.text(), sha: file.sha };
}

/** Geriye uyumluluk: yalnızca metin. */
export async function pullText(cfg) {
  return (await pullFile(cfg))?.text ?? null;
}

/**
 * Verileri yazar. sha: çekilen sürüm (null = dosya yok). Arada başka cihaz yazdıysa GitHub 409/422
 * döner → { ok: false, conflict: true }; çağıran yeniden çekip birleştirmeli (körü körüne üstüne yazmaz).
 */
export async function pushData(cfg, payload, sha) {
  try {
    const res = await gh(cfg, filePath(cfg), {
      method: 'PUT',
      body: JSON.stringify({
        message: `Antrenman verisi ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        content: toBase64(JSON.stringify(payload, null, 2)),
        ...(sha ? { sha } : {}),
      }),
    });
    if (res.ok) return { ok: true, message: 'GitHub\'a kaydedildi.' };
    if (res.status === 409 || res.status === 422) return { ok: false, conflict: true, message: 'Başka cihaz aynı anda yazdı.' };
    return { ok: false, message: explain(res.status, res) };
  } catch (e) {
    return { ok: false, message: e.message || 'İnternet yok; sonra tekrar denenecek.' };
  }
}

/**
 * Verilen depoya bir dosya yazar (varsa üstüne). Site deposuna şifreli giriş dosyası (vault.json)
 * koymak için. Dönen: { ok, status, message }
 */
export async function putRepoFile(token, owner, repo, path, text, message) {
  const cfg = { token, owner, repo, path };
  try {
    let sha = null;
    const cur = await gh(cfg, filePath(cfg));
    if (cur.ok) sha = (await cur.json()).sha;
    else if (cur.status !== 404) return { ok: false, status: cur.status, message: explain(cur.status, cur) };
    const res = await gh(cfg, filePath(cfg), {
      method: 'PUT',
      body: JSON.stringify({ message, content: toBase64(text), ...(sha ? { sha } : {}) }),
    });
    if (res.ok) return { ok: true, status: res.status };
    return { ok: false, status: res.status, message: explain(res.status, res) };
  } catch (e) {
    return { ok: false, status: 0, message: e.message };
  }
}
