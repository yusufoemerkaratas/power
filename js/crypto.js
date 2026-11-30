// Şifreleme: PBKDF2-SHA256 (310.000 tur) ile şifreden anahtar, AES-GCM 256 ile şifreleme.
// Tarayıcının yerleşik Web Crypto API'si kullanılır (harici kütüphane yok).
// Şifre hiçbir yere yazılmaz; unutulursa veri kurtarılamaz.

export const ITERATIONS = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64(bytes) {
  let s = '';
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(str) {
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
}

export function randomSalt() {
  return crypto.getRandomValues(new Uint8Array(16));
}

/** Şifre + tuz → AES-GCM anahtarı. */
export async function deriveKey(password, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function isEnvelope(obj) {
  return !!obj && typeof obj === 'object' && obj.enc === 'AES-GCM' && typeof obj.ct === 'string';
}

/** Nesneyi şifreler. Her çağrıda yeni IV. */
export async function encryptJSON(obj, key, salt, iterations = ITERATIONS) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { app: 'powerbuilding-takip', enc: 'AES-GCM', kdf: 'PBKDF2-SHA256', iter: iterations, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

/** Şifreyi çözer. key verilmezse password ile türetilir. Yanlış şifrede Error fırlatır. */
export const MIN_ITERATIONS = 100000;
export const MAX_ITERATIONS = 5000000;

export async function decryptJSON(env, { key, password } = {}) {
  if (!key) {
    // Dışarıdan gelen (GitHub/dosya) zarfın tur sayısı: çok düşük = zayıflatma, çok yüksek = kilitleme saldırısı
    const it = Number(env.iter) || ITERATIONS;
    if (it < MIN_ITERATIONS || it > MAX_ITERATIONS) throw new Error('Şifreli veri geçersiz parametre içeriyor.');
  }
  const k = key || (await deriveKey(password, unb64(env.salt), env.iter || ITERATIONS));
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, k, unb64(env.ct));
    return JSON.parse(dec.decode(pt));
  } catch {
    throw new Error('Şifre yanlış.');
  }
}
