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
    settings: { ...d.settings, ...(data.settings || {}), fiveRm: { ...d.settings.fiveRm, ...(data.settings?.fiveRm || {}) } },
    position: { ...d.position, ...(data.position || {}) },
    exState: data.exState || {},
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    bodyweight: Array.isArray(data.bodyweight) ? data.bodyweight : [],
  };
}

const VAULT = 'powerbuilding-takip:vault';
const SYNC_KEY = 'powerbuilding-takip:sync';

// Şifre kilidi açıkken: anahtar yalnızca bellekte tutulur, veriler + GitHub ayarı şifreli tek kayıtta.
let lock = null; // { key, salt, password, iter }
let extraProvider = () => ({});
let writing = Promise.resolve();

/** Kasaya data dışında neyin konacağını (GitHub ayarı) app belirler. */
export function setExtraProvider(fn) { extraProvider = fn; }

export const hasVault = () => { try { return !!localStorage.getItem(VAULT); } catch { return false; } };
export const isLocked = () => !!lock;
export const lockInfo = () => lock;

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
  const key = await deriveKey(password, salt, env.iter);
  const obj = await decryptJSON(env, { key });
  lock = { key, salt, password, iter: env.iter };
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
      }).catch((e) => console.error('Şifreli kayıt başarısız', e));
      return true;
    }
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    console.error('Veri kaydedilemedi', e);
    return false;
  }
}

/** Şifre kilidini açar veya şifreyi değiştirir. Düz kayıtlar silinir. */
export async function enableLock(password, data) {
  const salt = randomSalt();
  const key = await deriveKey(password, salt, ITERATIONS);
  lock = { key, salt, password, iter: ITERATIONS };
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
  if (!lock) return { app: 'powerbuilding-takip', exportedAt: new Date().toISOString(), ...data };
  const { draft, ...rest } = data;
  return encryptJSON({ data: { ...rest, draft: null } }, lock.key, lock.salt, lock.iter);
}

/** Şifreli zarfı çözer. Kilit açıksa bellekteki şifre denenir, olmazsa askPassword çağrılır. */
export async function unwrap(obj, askPassword) {
  if (!isEnvelope(obj)) return obj;
  if (lock) {
    try {
      const same = obj.salt === b64(lock.salt);
      const inner = await decryptJSON(obj, same ? { key: lock.key } : { password: lock.password });
      return inner.data;
    } catch { /* farklı şifre olabilir: kullanıcıya sor */ }
  }
  const pw = await askPassword();
  if (!pw) throw new Error('Şifre girilmedi.');
  return (await decryptJSON(obj, { password: pw })).data;
}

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
  obj = await unwrap(obj, askPassword);
  if (!obj || typeof obj !== 'object' || !obj.settings || !Array.isArray(obj.sessions)) {
    throw new Error('Bu dosya bir Powerbuilding yedeği gibi görünmüyor.');
  }
  delete obj.app;
  delete obj.exportedAt;
  return migrate(obj);
}
