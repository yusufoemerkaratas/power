// İki cihazın verisini birleştirir (telefon + bilgisayar). Saf fonksiyon.
// - Antrenmanlar: id'ye göre birleşim (hiçbiri kaybolmaz).
// - Tartılar: tarihe göre birleşim; aynı gün iki farklı değer varsa daha yeni kaydedilen taraf kazanır.
// - İlerleme durumu, sıra, ayarlar, program: en son antrenmanı içeren taraftan
//   (eşitse en son kaydedilen taraftan) alınır; çünkü ilerleme o antrenmanla hesaplandı.
// - Devam eden antrenman (draft) her zaman yerel kalır.

const lastSessionId = (d) => (d.sessions || []).reduce((m, s) => Math.max(m, s.id || 0), 0);

export function mergeData(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const lu = local.updatedAt || 0;
  const ru = remote.updatedAt || 0;
  const ls = lastSessionId(local);
  const rs = lastSessionId(remote);
  const winner = rs > ls || (rs === ls && ru > lu) ? remote : local;
  const newer = ru > lu ? remote : local;
  const older = newer === remote ? local : remote;

  const sessions = new Map();
  for (const s of [...(local.sessions || []), ...(remote.sessions || [])]) if (s && !sessions.has(s.id)) sessions.set(s.id, s);

  const bw = new Map();
  for (const e of older.bodyweight || []) bw.set(e.date, e);
  for (const e of newer.bodyweight || []) bw.set(e.date, e);

  return {
    ...winner,
    sessions: [...sessions.values()].sort((a, b) => a.id - b.id),
    bodyweight: [...bw.values()].sort((a, b) => a.date.localeCompare(b.date)),
    draft: local.draft ?? null,
    lastUndo: winner === local ? local.lastUndo ?? null : null,
    updatedAt: Math.max(lu, ru),
  };
}

/** İçerik karşılaştırması (updatedAt ve draft hariç). */
export function sameContent(a, b) {
  const strip = (d) => JSON.stringify({ ...d, updatedAt: 0, draft: null, lastUndo: null, app: undefined, exportedAt: undefined });
  return strip(a) === strip(b);
}
