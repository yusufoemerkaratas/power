// Isınma setleri (saf fonksiyon). Hesaba katılmaz; sadece yol gösterir.
// Kademeli ısınma: hacim düşer, yoğunluk top sete yaklaşır (yorgunluk yaratmadan sinir sistemini hazırlar).

import { fmtKg } from './rounding.js';

const BAR = 20;

const SCHEMES = {
  // squat / bench: boş bar, sonra %45 → %90
  default: [[0, 10], [0.45, 5], [0.65, 3], [0.8, 2], [0.9, 1]],
  // deadlift: yerden başladığı için daha az set; ilk set plakalar yerde dursun diye en az 60 kg
  deadlift: [[0.4, 5], [0.6, 3], [0.75, 2], [0.85, 1]],
  // hacim günü varyasyonları (daha hafif top set): kısa ısınma
  variation: [[0, 10], [0.5, 5], [0.75, 3]],
  variationDeadlift: [[0.5, 5], [0.75, 3]],
};

const nearest = (x, step) => Math.round(x / step) * step;

/**
 * top: top set (ya da ilk çalışma seti) ağırlığı. Dönen: [{ weight, reps, label }]
 * Ağırlıklar en yakın adıma yuvarlanır, artan sıralı, top setten hafif ve tekrarsızdır.
 */
export function warmupSets(top, { lift = 'squat', variation = false, step = 2.5 } = {}) {
  if (!(top > BAR)) return [];
  const dl = lift === 'deadlift';
  const scheme = variation ? (dl ? SCHEMES.variationDeadlift : SCHEMES.variation) : (dl ? SCHEMES.deadlift : SCHEMES.default);
  const out = [];
  for (const [pct, reps] of scheme) {
    let w = pct === 0 ? BAR : nearest(top * pct, step);
    if (dl && out.length === 0) w = Math.max(w, Math.min(60, nearest(top * 0.6, step)));
    if (w < BAR) w = BAR;
    if (w >= top) break;
    if (out.length && w <= out[out.length - 1].weight) continue;
    out.push({ weight: w, reps, label: w === BAR ? 'Boş bar' : `${fmtKg(w)} kg` });
  }
  return out;
}
