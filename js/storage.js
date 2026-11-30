// localStorage kalıcılığı + JSON yedekleme.
import { DEFAULT_SETTINGS } from './logic/progression.js';

const KEY = 'powerbuilding-takip:v1';
export const DATA_VERSION = 1;

export function defaultData() {
  return {
    version: DATA_VERSION,
    settings: {
      ...DEFAULT_SETTINGS,
      fiveRm: { squat: null, bench: null, deadlift: null },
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

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? migrate(JSON.parse(raw)) : defaultData();
  } catch (e) {
    console.error('Veri okunamadı', e);
    return defaultData();
  }
}

export function save(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    console.error('Veri kaydedilemedi', e);
    return false;
  }
}

export function clear() {
  try { localStorage.removeItem(KEY); } catch { /* yoksay */ }
}

/** Yedek dosyası olarak indirir. */
export function exportJson(data) {
  const payload = { app: 'powerbuilding-takip', exportedAt: new Date().toISOString(), ...data };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `powerbuilding-yedek-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Yedek metnini doğrular ve veri nesnesine çevirir. Hata varsa fırlatır. */
export function parseBackup(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('Dosya geçerli bir JSON değil.'); }
  if (!obj || typeof obj !== 'object' || !obj.settings || !Array.isArray(obj.sessions)) {
    throw new Error('Bu dosya bir Powerbuilding yedeği gibi görünmüyor.');
  }
  delete obj.app;
  delete obj.exportedAt;
  return migrate(obj);
}
