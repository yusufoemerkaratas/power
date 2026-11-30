// RPE / yüzde tablosu ve e1RM hesapları.
//
// Kaynak: Mike Tuchscherer, Reactive Training Systems (RTS) "RPE Chart"
// (The Reactive Training Manual, 2008; RTS Intermediate Program). Tablo,
// tekrar sayısı ve RPE'ye göre 1RM yüzdesini verir.
//
// Tablonun yapısı: 1 tekrar fazlası = 1 RPE fazlası. Yani tüm tablo tek bir
// diziden türetilir: indeks = (tekrar − 1) × 2 + (10 − RPE) × 2.
// Örn. 1 @ RPE 10 = %100, 2 @ RPE 10 = 1 @ RPE 9 = %95,5.
// Kapsam: 1–12 tekrar, RPE 6–10 (0,5 adım).

export const RTS_SEQUENCE = [
  100.0, 97.8, 95.5, 93.9, 92.2, 90.7, 89.2, 87.8, 86.3, 85.0,
  83.7, 82.4, 81.1, 79.9, 78.6, 77.4, 76.2, 75.1, 73.9, 72.3,
  70.7, 69.4, 68.0, 66.7, 65.3, 64.0, 62.6, 61.3, 59.9, 58.6, 57.2,
];

export const MIN_RPE = 6;
export const MAX_RPE = 10;
export const MAX_REPS = 12;

/** RPE'yi 0,5'e yuvarlar ve 6–10 aralığına sıkıştırır.
 *  RPE 6'nın altı 6 kabul edilir (e1RM'yi düşük tahmin eder: güvenli taraf). */
export function normalizeRpe(rpe) {
  const r = Math.round(Number(rpe) * 2) / 2;
  return Math.min(MAX_RPE, Math.max(MIN_RPE, r));
}

/** Tekrar × RPE için 1RM oranı (0–1). Kapsam dışıysa null. */
export function percentOf1RM(reps, rpe) {
  if (!Number.isInteger(reps) || reps < 1 || reps > MAX_REPS) return null;
  if (rpe == null || !Number.isFinite(Number(rpe))) return null;
  const r = normalizeRpe(rpe);
  const idx = (reps - 1) * 2 + (MAX_RPE - r) * 2;
  return RTS_SEQUENCE[idx] / 100;
}

/** Tahmini 1RM: ağırlık / yüzde. Hesaplanamıyorsa null. */
export function e1rm(weight, reps, rpe) {
  const p = percentOf1RM(reps, rpe);
  if (!p || !(weight > 0)) return null;
  return weight / p;
}

/** e1RM'den hedef (tekrar @ RPE) için ağırlık (yuvarlanmamış). */
export function weightFor(oneRm, reps, rpe) {
  const p = percentOf1RM(reps, rpe);
  if (!p || !(oneRm > 0)) return null;
  return oneRm * p;
}

/** RPE → kalan tekrar (RIR) etiketi. */
export function rirLabel(rpe) {
  const r = Math.round(Number(rpe) * 2) / 2;
  if (r >= 10) return '0 tekrar kaldı (tükeniş)';
  if (r <= 6) return '4+ tekrar kaldı';
  const rir = 10 - r;
  return Number.isInteger(rir) ? `${rir} tekrar kaldı` : `${Math.floor(rir)}–${Math.ceil(rir)} tekrar kaldı`;
}
