// Vücut ağırlığı: 7 günlük ortalama ve haftalık değişim (saf fonksiyonlar).
// Günlük tartı su/tuz/yemekle ±1 kg oynar; bu yüzden kararlar tek tartıya değil
// 7 günlük ortalamaya göre verilir.

const DAY = 86400000;
const toTime = (d) => new Date(`${d}T12:00:00Z`).getTime();

/** Tarihe göre sıralı, gün başına tek kayıt (sonuncusu geçerli). */
export function normalize(entries) {
  const map = new Map();
  for (const e of entries || []) {
    if (e && e.date && e.kg > 0) map.set(e.date, e.at ? { date: e.date, kg: Number(e.kg), at: e.at } : { date: e.date, kg: Number(e.kg) });
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Bir kayıt ekler/günceller (aynı gün varsa değiştirir). at: kaydın zamanı (cihazlar arası birleştirme). */
export function upsert(entries, date, kg, at) {
  return normalize([...(entries || []).filter((e) => e.date !== date), at ? { date, kg, at } : { date, kg }]);
}

/** endDate dahil, geriye doğru `days` gün içindeki kayıtların ortalaması. */
export function avgWindow(entries, endDate, days = 7) {
  const end = toTime(endDate);
  const xs = normalize(entries).filter((e) => { const t = toTime(e.date); return t <= end && t > end - days * DAY; });
  if (!xs.length) return null;
  return xs.reduce((a, e) => a + e.kg, 0) / xs.length;
}

/** Her kayıt için 7 günlük hareketli ortalama. */
export function movingAverage(entries, days = 7) {
  const xs = normalize(entries);
  return xs.map((e) => ({ ...e, avg: avgWindow(xs, e.date, days) }));
}

/**
 * Haftalık değişim: son 7 günün ortalaması − ondan önceki 7 günün ortalaması.
 * Her iki pencerede en az 2 tartı yoksa null (tek tartı yanıltıcı).
 */
export function weeklyChange(entries) {
  const xs = normalize(entries);
  if (!xs.length) return null;
  const last = xs[xs.length - 1].date;
  const end = toTime(last);
  const inWin = (from, to) => xs.filter((e) => { const t = toTime(e.date); return t <= to && t > from; });
  const cur = inWin(end - 7 * DAY, end);
  const prev = inWin(end - 14 * DAY, end - 7 * DAY);
  if (cur.length < 2 || prev.length < 2) return null;
  const a = cur.reduce((s, e) => s + e.kg, 0) / cur.length;
  const b = prev.reduce((s, e) => s + e.kg, 0) / prev.length;
  return { kg: a - b, pct: ((a - b) / b) * 100, current: a, previous: b };
}

/**
 * Kalori açığı için değerlendirme. Hedef: haftada vücut ağırlığının ~%0,5–1'i.
 * Dönen: { level: 'fast'|'ok'|'slow'|'gain', text }
 */
export function assessChange(change) {
  if (!change) return null;
  const p = change.pct;
  if (p <= -1) return { level: 'fast', text: 'Haftada %1\'den hızlı veriyorsun. Güç kaybı riski artar; açığı biraz azaltmayı düşün.' };
  if (p <= -0.4) return { level: 'ok', text: 'İyi tempo (haftada ~%0,4–1). Güç korunarak yağ kaybı için ideal aralık.' };
  if (p < 0.25) return { level: 'slow', text: 'Kilo pek değişmiyor. Hedef kilo vermekse açık yetersiz olabilir.' };
  return { level: 'gain', text: 'Kilo artıyor. Hedef kilo vermekse kaloriye tekrar bak.' };
}
