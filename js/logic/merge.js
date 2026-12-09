// İki cihazın verisini birleştirir (telefon + bilgisayar). Saf fonksiyon.
//
// Bölüm bazlı "son yazan kazanır" + silme işaretleri (tombstone):
// - Antrenmanlar: id'ye göre birleşim; silinmiş (geri alınmış) id'ler her iki taraftan da çıkarılır.
// - Tartılar: tarih başına, kaydın kendi zaman damgası (at) büyük olan kazanır; silme işareti
//   kayıttan yeniyse kayıt düşer. (at yoksa: o tarafın updatedAt'i)
// - Ayarlar (settingsAt), program (programAt), ilerleme = exState + sıra (progressAt):
//   her biri kendi zaman damgasıyla bağımsız seçilir. Damga yoksa (eski veri) ilerleme için
//   en son antrenmanı içeren taraf, sonra updatedAt.
// - Devam eden antrenman (draft): draftAt'i yeni olan taraf kazanır (bitirildi/iptal = draft null ve yeni damga),
//   böylece telefon verisi silinse ya da başka cihazdan açılsa da yarım antrenman kaybolmaz.
// - Geri alma bilgisi (lastUndo) cihaza özeldir.
// Zaman damgaları uygulamada monoton üretilir (bkz. stamp), saat farkı sırayı bozmaz.

const num = (x) => (Number.isFinite(x) ? x : 0);

function unionMax(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) out[k] = Math.max(num(out[k]), num(v));
  return out;
}

const lastSessionId = (sessions) => (sessions || []).reduce((m, s) => Math.max(m, s.id || 0), 0);

/** Verideki en büyük zaman damgası (monoton damga üretmek için). */
export function maxStamp(d) {
  if (!d) return 0;
  let m = Math.max(num(d.updatedAt), num(d.settingsAt), num(d.programAt), num(d.progressAt));
  for (const e of d.bodyweight || []) m = Math.max(m, num(e.at));
  const t = d.tombstones || {};
  for (const v of Object.values(t.sessions || {})) m = Math.max(m, num(v));
  for (const v of Object.values(t.bodyweight || {})) m = Math.max(m, num(v));
  return m;
}

/** Monoton zaman damgası: cihaz saati geri olsa bile bilinen en büyük damgadan büyük. */
export function stamp(d, now = Date.now()) {
  return Math.max(now, maxStamp(d) + 1);
}

export function mergeData(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const lu = num(local.updatedAt);
  const ru = num(remote.updatedAt);

  const tombstones = {
    sessions: unionMax(local.tombstones?.sessions, remote.tombstones?.sessions),
    bodyweight: unionMax(local.tombstones?.bodyweight, remote.tombstones?.bodyweight),
  };
  const deleted = (s) => Object.prototype.hasOwnProperty.call(tombstones.sessions, String(s.id));

  // Antrenmanlar
  const sessions = new Map();
  for (const s of [...(local.sessions || []), ...(remote.sessions || [])]) {
    if (s && !sessions.has(s.id) && !deleted(s)) sessions.set(s.id, s);
  }
  const mergedSessions = [...sessions.values()].sort((a, b) => a.id - b.id);

  // Tartılar
  const bw = new Map();
  const consider = (e, sideAt) => {
    if (!e || !e.date) return;
    const at = num(e.at) || sideAt;
    const cur = bw.get(e.date);
    if (!cur || at > cur.at) bw.set(e.date, { e, at });
  };
  for (const e of local.bodyweight || []) consider(e, lu);
  for (const e of remote.bodyweight || []) consider(e, ru);
  const bodyweight = [...bw.entries()]
    .filter(([date, x]) => !(num(tombstones.bodyweight[date]) >= x.at))
    .map(([, x]) => x.e)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Bölüm kazananları (eşitlikte yerel)
  const pick = (field) => (num(remote[field]) > num(local[field]) ? remote : local);
  const settingsSide = pick('settingsAt');
  const programSide = pick('programAt');
  let progressSide;
  if (num(local.progressAt) || num(remote.progressAt)) progressSide = pick('progressAt');
  else {
    // Eski veri: en son (silinmemiş) antrenmanı içeren taraf, sonra updatedAt
    const alive = (dd) => (dd.sessions || []).filter((s) => !deleted(s));
    const ls = lastSessionId(alive(local));
    const rs = lastSessionId(alive(remote));
    progressSide = rs > ls || (rs === ls && ru > lu) ? remote : local;
  }

  const out = {
    ...local,
    settings: settingsSide.settings ?? local.settings,
    program: programSide.program ?? null,
    exState: mergeExState(local.exState, remote.exState, progressSide === remote),
    position: progressSide.position ?? local.position,
    sessions: mergedSessions,
    bodyweight,
    tombstones,
    draft: (num(remote.draftAt) > num(local.draftAt) ? remote.draft : local.draft) ?? null,
    lastUndo: progressSide === local ? local.lastUndo ?? null : null,
    updatedAt: Math.max(lu, ru),
  };
  const draftSide = num(remote.draftAt) > num(local.draftAt) ? remote : local;
  for (const [k, side] of [['settingsAt', settingsSide], ['programAt', programSide], ['progressAt', progressSide], ['draftAt', draftSide]]) {
    if (num(side[k])) out[k] = side[k]; else delete out[k];
  }
  return out;
}

/**
 * İlerleme durumu hareket başına birleşir: her hareketin kaydındaki zaman damgası (at) yeni olan kazanır.
 * Damga yoksa (eski veri) ilerleme kazananı tarafın kaydı. Böylece eski verili bir cihaz, diğerindeki
 * hareketlerin ilerlemesini toptan ezemez.
 */
export function mergeExState(a = {}, b = {}, preferB = false) {
  const out = {};
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const x = a?.[k]; const y = b?.[k];
    if (!x) { out[k] = y; continue; }
    if (!y) { out[k] = x; continue; }
    const ax = num(x.at); const by = num(y.at);
    out[k] = by > ax ? y : ax > by ? x : preferB ? y : x;
  }
  return out;
}

/** Anahtar sırasından bağımsız JSON (iki cihazda alan sırası farklı olabilir). */
function stableStringify(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

/** İçerik karşılaştırması (yarım antrenman dahil; cihaza özel geri alma bilgisi ve updatedAt hariç). */
export function sameContent(a, b) {
  if (!a || !b) return false;
  const strip = (d) => {
    const { updatedAt, lastUndo, app, exportedAt, ...rest } = d;
    return rest;
  };
  return stableStringify(strip(a)) === stableStringify(strip(b));
}
