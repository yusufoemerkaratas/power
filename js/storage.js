// localStorage kalıcılığı + JSON yedekleme.
import { DEFAULT_SETTINGS } from './logic/progression.js';
import { deriveKey, encryptJSON, decryptJSON, isEnvelope, randomSalt, unb64, b64, ITERATIONS } from './crypto.js';

const KEY = 'powerbuilding-takip:v1';
export const DATA_VERSION = 1;

export function defaultData() {
  return {
    version: DATA_VERSION,
    settings: {
      ...DEFAULT_SETTINGS,
      fiveRm: { squat: null, bench: null, deadlift: null },
      fiveRmRir: 2,          // 5RM'den sonra kaç tekrar daha yapılabilirdi (2 = rahat)
      prevBest: { squat: null, bench: null, deadlift: null }, // eskiden yapılan en iyi {weight, reps}
      increments: {},       // hareket bazlı adım (id → kg)
      restMain: 240,        // sn
      restAccessory: 105,   // sn
      timer: true,
      elbowTracking: true,
      theme: 'auto',
      alternatives: {},     // hareket id → kullanıcının yazdığı alternatif adlar
    },
    program: null,          // null → program.json kullanılır
    position: { cycle: 1, week: 1, day: 0 },
    exState: {},
    sessions: [],
    bodyweight: [],         // [{date: 'YYYY-MM-DD', kg}]
    lastUndo: null,         // son antrenmanı geri almak için önceki durum
    draft: null,
  };
}

/** Eksik alanları varsayılanlarla tamamlar (eski yedekler için). */
export function migrate(data) {
  const d = defaultData();
  if (!data || typeof data !== 'object') return d;
  return {
    ...d,
    ...data,
    version: DATA_VERSION,
    settings: { ...d.settings, ...(data.settings || {}), fiveRm: { ...d.settings.fiveRm, ...(data.settings?.fiveRm || {}) }, prevBest: { ...d.settings.prevBest, ...(data.settings?.prevBest || {}) } },
    position: { ...d.position, ...(data.position || {}) },
    exState: data.exState || {},
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    bodyweight: Array.isArray(data.bodyweight) ? data.bodyweight : [],
    tombstones: { sessions: { ...(data.tombstones?.sessions || {}) }, bodyweight: { ...(data.tombstones?.bodyweight || {}) } },
  };
}

const VAULT = 'powerbuilding-takip:vault';
const SYNC_KEY = 'powerbuilding-takip:sync';

// Şifre kilidi: anahtar ve şifre yalnızca bellekte (sekme kapanınca gider); veriler + GitHub ayarı
// şifreli tek kayıtta. previous: bu oturumda değiştirilmiş eski şifreler (GitHub'daki eski
// şifreli kopyayı açıp yeni şifreyle yeniden yazabilmek için; sayfa yenilenince unutulur).
let lock = null; // { key, salt, password, iter, previous: [] }
let extraProvider = () => ({});
let writing = Promise.resolve();
let onSaveError = (e) => console.error('Kayıt başarısız', e);

/** Kasaya data dışında neyin konacağını (GitHub ayarı) app belirler. */
export function setExtraProvider(fn) { extraProvider = fn; }
/** Kayıt hatası (ör. depolama dolu) olunca çağrılır; app kullanıcıya gösterir. */
export function setSaveErrorHandler(fn) { onSaveError = fn; }
/** Sıradaki şifreli yazmaların bitmesini bekler (ör. kilitle/yenile öncesi). */
export const flush = () => writing;

export const hasVault = () => { try { return !!localStorage.getItem(VAULT); } catch { return false; } };
export const isLocked = () => !!lock;
export const lockInfo = () => lock;
export const currentSalt = () => (lock ? b64(lock.salt) : null);

/** Kasa yoksa düz veriyi döner; kasa varsa null (önce unlock gerekir). */
export function load() {
  if (hasVault()) return null;
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? migrate(JSON.parse(raw)) : defaultData();
  } catch (e) {
    console.error('Veri okunamadı', e);
    return defaultData();
  }
}

/** Şifreyle kasayı açar. Dönen: { data, sync }. Yanlış şifrede hata fırlatır. */
export async function unlock(password) {
  const env = JSON.parse(localStorage.getItem(VAULT));
  const salt = unb64(env.salt);
  const key = await deriveKey(password, salt, clampIter(env.iter));
  const obj = await decryptJSON(env, { key });
  lock = { key, salt, password, iter: clampIter(env.iter), previous: [] };
  // Kasa zayıf parametreyle yazılmışsa (ör. dışarıdan değiştirilmiş) güçlü parametreyle yeniden şifrele
  if (lock.iter < ITERATIONS) {
    const ns = randomSalt();
    lock = { key: await deriveKey(password, ns, ITERATIONS), salt: ns, password, iter: ITERATIONS, previous: [] };
    localStorage.setItem(VAULT, JSON.stringify(await encryptJSON(obj, lock.key, lock.salt, lock.iter)));
  }
  return { data: migrate(obj.data), sync: obj.sync || null };
}

export function save(data) {
  try {
    if (lock) {
      const payload = { data, ...extraProvider() };
      const l = lock;
      writing = writing.then(async () => {
        const env = await encryptJSON(payload, l.key, l.salt, l.iter);
        localStorage.setItem(VAULT, JSON.stringify(env));
      }).catch((e) => onSaveError(e));
      return true;
    }
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    onSaveError(e);
    return false;
  }
}

/** Şifre kilidini açar veya şifreyi değiştirir. Düz kayıtlar silinir. */
export async function enableLock(password, data) {
  const previous = lock ? [lock.password, ...(lock.previous || [])].filter((p, i, a) => p && p !== password && a.indexOf(p) === i) : [];
  const salt = randomSalt();
  const key = await deriveKey(password, salt, ITERATIONS);
  lock = { key, salt, password, iter: ITERATIONS, previous };
  save(data);
  await writing;
  try { localStorage.removeItem(KEY); localStorage.removeItem(SYNC_KEY); } catch { /* yoksay */ }
}

/** Şifre kilidini kaldırır: veriler tekrar düz saklanır. */
export async function disableLock(data, syncCfg) {
  await writing;
  lock = null;
  localStorage.setItem(KEY, JSON.stringify(data));
  if (syncCfg) localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
  localStorage.removeItem(VAULT);
}

/** Uzak (GitHub) veya dosya yedeği için: kilit açıksa şifreli zarf, değilse düz veri. */
export async function wrapForExport(data) {
  const { lastUndo, ...rest } = data; // yarım antrenman (draft) da yedeklenir; geri alma bilgisi cihaza özel
  if (!lock) return { app: 'powerbuilding-takip', exportedAt: new Date().toISOString(), ...rest };
  return encryptJSON({ data: rest }, lock.key, lock.salt, lock.iter);
}

/**
 * Şifreli zarfı çözer. Sırayla: bellekteki anahtar (aynı tuz), mevcut şifre, bu oturumdaki eski
 * şifreler; olmazsa askPassword. Dönen: { data, password } — password: açan şifre (düz veride null).
 */
export async function unwrap(obj, askPassword) {
  if (!isEnvelope(obj)) return { data: obj, password: null };
  if (lock) {
    if (obj.salt === b64(lock.salt)) {
      try { return { data: (await decryptJSON(obj, { key: lock.key })).data, password: lock.password }; } catch { /* devam */ }
    }
    for (const pw of [lock.password, ...(lock.previous || [])]) {
      try { return { data: (await decryptJSON(obj, { password: pw })).data, password: pw }; } catch { /* sonraki */ }
    }
  }
  const pw = await askPassword();
  if (!pw) throw new Error('Şifre girilmedi.');
  return { data: (await decryptJSON(obj, { password: pw })).data, password: pw };
}

const clampIter = (n) => Math.min(5000000, Math.max(1000, Number(n) || ITERATIONS));

export function clear() {
  lock = null;
  try { localStorage.removeItem(KEY); localStorage.removeItem(VAULT); } catch { /* yoksay */ }
}

/** Yedek dosyası olarak indirir. */
export async function exportJson(data) {
  const payload = await wrapForExport(data);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `powerbuilding-yedek-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Yedek metnini doğrular ve veri nesnesine çevirir. Hata varsa fırlatır. */
export async function parseBackup(text, askPassword = async () => null) {
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('Dosya geçerli bir JSON değil.'); }
  obj = (await unwrap(obj, askPassword)).data;
  if (!obj || typeof obj !== 'object' || !obj.settings || !Array.isArray(obj.sessions)) {
    throw new Error('Bu dosya bir Powerbuilding yedeği gibi görünmüyor.');
  }
  delete obj.app;
  delete obj.exportedAt;
  return migrate(obj);
}
