// Yuvarlama yardımcıları. Kural: her zaman AŞAĞI yuvarla (güvenli taraf).

const EPS = 1e-9;

/** Ağırlığı verilen adıma aşağı yuvarlar. roundDown(101.3, 2.5) === 100 */
export function roundDown(weight, step) {
  if (!Number.isFinite(weight) || weight <= 0) return 0;
  if (!Number.isFinite(step) || step <= 0) return round2(weight);
  return round2(Math.floor(weight / step + EPS) * step);
}

/** Kayan nokta gürültüsünü temizler (2 ondalık). */
export function round2(x) {
  return Math.round(x * 100) / 100;
}

/** Türkçe kg biçimi: 102.5 -> "102,5" */
export function fmtKg(x) {
  if (x == null || !Number.isFinite(x)) return '–';
  return String(round2(x)).replace('.', ',');
}

/** İşaretli fark: +5 / −2,5 / ±0 */
export function fmtDelta(d) {
  const r = round2(d);
  if (r === 0) return '±0';
  return (r > 0 ? '+' : '−') + fmtKg(Math.abs(r));
}
