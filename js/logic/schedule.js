// Takvim, kaçırılan antrenmanlar ve tahminler (saf fonksiyonlar).

import { planMain, progressMain, blockFor, nextWeek, CYCLE_WEEKS } from './progression.js';
import { roundDown, fmtKg } from './rounding.js';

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
