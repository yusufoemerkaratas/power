// Takvim, kaçırılan antrenmanlar ve tahminler (saf fonksiyonlar).

import { planMain, progressMain, blockFor, nextWeek, CYCLE_WEEKS } from './progression.js';
import { roundDown, fmtKg } from './rounding.js';
import { e1rm } from './rpe.js';

const DAY = 86400000;

/** İki tarih arasındaki tam gün farkı (yerel gün sınırına göre). */
export function daysBetween(fromIso, to = new Date()) {
  const a = new Date(fromIso); const b = new Date(to);
  const da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((db - da) / DAY);
}

/**
 * Ara düzeltmesi (kaçırılan antrenmanlar).
 * Dayanak: 2–3 haftaya kadar kuvvet büyük ölçüde korunur (Mujika & Padilla 2000,
 * McMaster ve ark. 2013). Kalori açığı ve sakatlık geçmişi nedeniyle temkinli eşikler:
 *   ≤ 10 gün  → düzeltme yok (birkaç gün kayma normal)
 *   11–17 gün → artış yok: geçen seferki ağırlık (~1 hafta kaçtı)
 *   18–31 gün → geçen seferkinin %5 altı (2–3 hafta)
 *   ≥ 32 gün  → %10 altı + döngüyü baştan başlatma önerisi
 * Düzeltme yalnızca AŞAĞI yönlüdür: planlanan zaten düşükse dokunulmaz.
 * Sonraki haftanın RPE'si ayarı zaten yapar; bu sadece ilk dönüş seansını güvenli kılar.
 */
export function gapAdjust({ daysSince, planned, lastWeight, step }) {
  if (daysSince == null || !(lastWeight > 0) || !(planned > 0) || daysSince <= 10) {
    return { weight: planned, level: 'none', note: '' };
  }
  let cap; let level; let why;
  if (daysSince <= 17) { cap = lastWeight; level = 'hold'; why = `${daysSince} gündür yapılmadı (~1 hafta kaçtı) → artış yok, geçen seferki ağırlık`; }
  else if (daysSince <= 31) { cap = roundDown(lastWeight * 0.95, step); level = 'drop5'; why = `${daysSince} gündür yapılmadı → geçen seferkinin %5 altı`; }
  else { cap = roundDown(lastWeight * 0.9, step); level = 'drop10'; why = `${daysSince} gündür yapılmadı → geçen seferkinin %10 altı. Döngüyü 1. haftadan başlatmayı düşün`; }
  if (planned <= cap) return { weight: planned, level: 'none', note: '' };
  return { weight: cap, level, note: `${why} (${fmtKg(cap)} kg).` };
}

/** Bu haftanın pazartesisi (yerel saat, 00:00). */
export function mondayOf(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/**
 * Önümüzdeki haftaların tahmini başlangıç tarihleri. Bu hafta = mevcut sıra haftası varsayılır.
 * Dönen: [{ cycle, week, start: Date }] (count adet, döngü sınırını geçer)
 */
export function upcomingWeeks(position, count = CYCLE_WEEKS, today = new Date(), lastSessionDate = null) {
  const out = [];
  let { cycle, week } = position;
  const m = mondayOf(today);
  // Sıradaki program haftası henüz başlamadıysa (gün 1 sırada) ve bu takvim haftasında zaten
  // antrenman yapıldıysa, o hafta bitmiş demektir: sıradaki hafta gelecek pazartesi başlar.
  if (position.day === 0 && lastSessionDate && new Date(lastSessionDate) >= m) m.setDate(m.getDate() + 7);
  for (let i = 0; i < count; i++) {
    const start = new Date(m); start.setDate(m.getDate() + i * 7);
    out.push({ cycle, week, start });
    week = nextWeek(week);
    if (week === 1) cycle += 1;
  }
  return out;
}

/**
 * Ana hareket için tahmini top set'ler: her hafta hedef RPE tutulursa.
 * fromWeek'ten itibaren `count` hafta (döngüyü geçebilir).
 */
export function projectMain(lift, state, fromWeek, s, count = CYCLE_WEEKS) {
  const out = [];
  let st = state;
  let w = fromWeek;
  for (let i = 0; i < count && st; i++) {
    const b = blockFor(w);
    const p = planMain(lift, st, w, s);
    const reps = b.deload ? b.reps : b.topReps;
    const rpe = b.deload ? b.rpe : b.topRpe;
    out.push({ week: w, weight: p.topWeight, reps, rpe, deload: !!b.deload, sets: b.deload ? b.sets : 1 });
    if (p.topWeight) st = progressMain(lift, st, w, { top: { weight: p.topWeight, reps, rpe }, backoffs: [] }, s).state;
    w = nextWeek(w);
  }
  return out;
}

/** Yeni e1RM rekoru mu? (önceki en iyiden en az 0,5 kg yüksek) */
export function isNewRecord(prevBest, current) {
  if (!(current > 0)) return false;
  if (!(prevBest > 0)) return false; // ilk kayıt rekor sayılmaz
  return current >= prevBest + 0.5;
}

/**
 * Erken hafif hafta sinyali: bir ana hareketin SON İKİ top seti, önceki (en fazla 4) top setin en iyi
 * tahmini maksimumundan (e1RM) %3+ düşükse — kabaca "aynı ağırlıkta 1 RPE daha zor" iki antrenman üst üste.
 * Tek kötü gün sinyal değildir. Hafif hafta (top set yok) ve RPE girilmeyen setler hesaba katılmaz.
 * Dönen: null | { id: son antrenmanın id'si, drop: yüzde düşüş (ortalama) }
 */
export function fatigueSignal(sessions, lift) {
  const tops = (sessions || [])
    .flatMap((ss) => (ss.exercises || [])
      .filter((e) => e.type === 'main' && e.lift === lift)
      .map((e) => ({ id: ss.id, date: ss.date, top: (e.sets || []).find((x) => x.kind === 'top') })))
    .filter((x) => x.top && x.top.weight > 0 && x.top.reps > 0 && x.top.rpe != null)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  if (tops.length < 4) return null;
  const e1 = (t) => e1rm(t.weight, Math.min(12, t.reps), t.formBreak ? 10 : t.rpe);
  const last2 = tops.slice(-2);
  const best = Math.max(...tops.slice(-6, -2).map((x) => e1(x.top)));
  if (!(best > 0)) return null;
  const drops = last2.map((x) => (best - e1(x.top)) / best);
  if (!drops.every((d) => d >= 0.03)) return null;
  return { id: last2[1].id, drop: Math.round(((drops[0] + drops[1]) / 2) * 100) };
}
