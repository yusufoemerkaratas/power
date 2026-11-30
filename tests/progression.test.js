import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS as S, blockFor, initMainState, recalibrateMain, planMain, backoffFromTop, backoffDropFor, progressMain, classifyTopSet,
  progressDouble, planDouble, advancePosition, mainIncrements, exerciseStep, bestE1rm, backoffWeight,
} from '../js/logic/progression.js';

const micro = { ...S, benchMicroplates: true };

test('Blok tablosu', () => {
  assert.equal(blockFor(1).topRpe, 7);
  assert.equal(blockFor(2).key, 'A1');
  assert.equal(blockFor(3).topRpe, 8);
  assert.equal(blockFor(5).topReps, 3);
  assert.equal(blockFor(8).key, 'B');
  assert.ok(blockFor(9).deload);
});

test('Başlangıç sağlama testi: 1. hafta ≈ 5RM\'in %90\'ı civarı', () => {
  for (const five of [60, 100, 140, 180]) {
    const plan = planMain('squat', initMainState(five), 1, S);
    const ratio = plan.topWeight / five;
    // 5 @ RPE 7 = %78,6 / 5 @ RPE 10 = %86,3 → %91 (aşağı yuvarlama sonrası %87–%91)
    assert.ok(ratio >= 0.86 && ratio <= 0.92, `${five}: oran ${ratio}`);
    assert.equal(plan.topWeight % 2.5, 0);
  }
  assert.equal(planMain('squat', initMainState(100), 1, S).topWeight, 90); // 91,07 → 90
});

test('Plan: top + 3 geri set; geri set RPE hedefinden, aşağı yuvarlama', () => {
  const plan = planMain('squat', initMainState(100), 1, S);
  assert.equal(plan.sets.length, 4);
  assert.equal(plan.sets[0].kind, 'top');
  // A1: 5@6 / 5@7 = 0,762 / 0,786 → %3,05 düşüş; 90 × 0,9695 = 87,25 → 85
  assert.equal(plan.sets[1].weight, 85);
  assert.equal(backoffWeight('squat', 100, 0.1, S), 90);
});

test('Geri set düşüş oranları (RPE tablosundan)', () => {
  const r = (w) => Math.round(backoffDropFor(blockFor(w)) * 1000) / 10;
  assert.equal(r(1), 3.1);  // A1
  assert.equal(r(3), 4.6);  // A2
  assert.equal(r(5), 7.4);  // B
  assert.ok(backoffDropFor(blockFor(5), true) > backoffDropFor(blockFor(5)));
});

test('Canlı geri set: o günkü top set performansından', () => {
  // 100 × 5 @ 8 → e1RM 123,3 → 5 @ 6,5 = %77,4 → 95,4 → 95
  assert.equal(backoffFromTop('squat', { weight: 100, reps: 5, rpe: 8 }, 3, false, S), 95);
  // Zor gün: aynı top set RPE 9 → e1RM 119,5 × 0,774 = 92,47 → 90
  assert.equal(backoffFromTop('squat', { weight: 100, reps: 5, rpe: 9 }, 3, false, S), 90);
  // Form bozuldu → RPE 10 kabul
  assert.equal(backoffFromTop('squat', { weight: 100, reps: 5, rpe: 7, formBreak: true }, 3, false, S), 87.5);
  // Top set'i geçemez; RPE yoksa hesap yok
  assert.ok(backoffFromTop('squat', { weight: 100, reps: 5, rpe: 6 }, 1, false, S) <= 100);
  assert.equal(backoffFromTop('squat', { weight: 100, reps: 5, rpe: null }, 3, false, S), null);
});

test('Top set sınıflandırması ve yarım RPE kuralı', () => {
  const b = blockFor(3); // hedef 5 @ 8
  assert.equal(classifyTopSet({ reps: 5, rpe: 6 }, b), 'big');
  assert.equal(classifyTopSet({ reps: 5, rpe: 7 }, b), 'big');
  assert.equal(classifyTopSet({ reps: 5, rpe: 7.5 }, b), 'normal');
  assert.equal(classifyTopSet({ reps: 5, rpe: 8 }, b), 'normal');
  assert.equal(classifyTopSet({ reps: 5, rpe: 8.5 }, b), 'hold');
  assert.equal(classifyTopSet({ reps: 5, rpe: 9 }, b), 'hold');
  assert.equal(classifyTopSet({ reps: 5, rpe: 9.5 }, b), 'hold');
  assert.equal(classifyTopSet({ reps: 5, rpe: 10 }, b), 'drop');
  assert.equal(classifyTopSet({ reps: 5, rpe: 7, formBreak: true }, b), 'drop');
  assert.equal(classifyTopSet({ reps: 3, rpe: 8 }, b), 'missed');
});

const run = (lift, week, top, settings = S, extra = {}) =>
  progressMain(lift, { forWeek: week, weight: top.weight, lastE1rm: 150, stallCount: 0 }, week, { top, backoffs: [], ...extra }, settings);

test('Ana hareket artışları: squat/deadlift', () => {
  assert.equal(run('squat', 3, { weight: 100, reps: 5, rpe: 7 }).state.weight, 105);
  assert.equal(run('squat', 3, { weight: 100, reps: 5, rpe: 8 }).state.weight, 102.5);
  assert.equal(run('deadlift', 3, { weight: 140, reps: 5, rpe: 9 }).state.weight, 140);
  assert.equal(run('deadlift', 3, { weight: 140, reps: 5, rpe: 10 }).state.weight, 132.5); // 133 → 132,5
  assert.equal(run('squat', 3, { weight: 100, reps: 3, rpe: 9 }).state.weight, 100);
});

test('Ana hareket artışları: bench (küçük plakalı / plakasız)', () => {
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 7 }).state.weight, 82.5);
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 8 }, micro).state.weight, 81.25);
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 8 }).state.weight, 82.5);
  assert.deepEqual(mainIncrements('bench', micro), { big: 2.5, normal: 1.25 });
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 7, formBreak: true }, micro).state.weight, 75); // 76 → 75
});

test('Gerekçe metni', () => {
  const r = run('squat', 3, { weight: 100, reps: 5, rpe: 7 });
  assert.match(r.summary, /RPE 7, hedef 8 → büyük artış/);
  assert.match(r.summary, /\+5 kg/);
});

test('Dirsek ağrısı > 3 → artış yok', () => {
  const r = run('bench', 3, { weight: 80, reps: 5, rpe: 7 }, S, { elbowPain: 4 });
  assert.equal(r.state.weight, 80);
  assert.match(r.summary, /dirsek/);
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 7 }, S, { elbowPain: 3 }).state.weight, 82.5);
});

test('Geri setler: son geri set RPE ≥ 9 → gelecek hafta ek %5 hafif, sonra normale döner', () => {
  const hi = run('squat', 3, { weight: 100, reps: 5, rpe: 8 }, S, { backoffs: [{ weight: 95, reps: 5, rpe: 8 }, { weight: 95, reps: 5, rpe: 9 }] });
  assert.equal(hi.state.backoffHard, true);
  // 102,5 × 0,9544 × 0,95 = 92,9 → 92,5 (normalde 97,8 → 97,5)
  assert.equal(planMain('squat', hi.state, 4, S).sets[1].weight, 92.5);
  const lo = run('squat', 4, { weight: 102.5, reps: 5, rpe: 8 }, S, { backoffs: [{ weight: 92.5, reps: 5, rpe: 7 }] });
  assert.equal(lo.state.backoffHard, false);
  assert.equal(planMain('squat', lo.state, 4, S).sets[1].weight, 100); // 105 × 0,9544 = 100,2 → 100
});

test('Aynı blokta sonraki hafta kayıtlı ağırlığı kullanır', () => {
  const r = progressMain('squat', initMainState(100), 1, { top: { weight: 90, reps: 5, rpe: 6 }, backoffs: [] }, S);
  const plan = planMain('squat', r.state, 2, S);
  assert.equal(plan.topWeight, 95);
  assert.match(plan.reason, /büyük artış/);
});

test('Blok geçişi (4→5): e1RM üzerinden 3 @ RPE 8', () => {
  const r = progressMain('squat', { forWeek: 4, weight: 120, lastE1rm: 140, stallCount: 0 }, 4,
    { top: { weight: 120, reps: 5, rpe: 8 }, backoffs: [] }, S);
  // e1RM = 120 / 0.811 = 147.96 ; 3 @ 8 = %86,3 → 127.69 → 127,5
  assert.equal(Math.round(r.state.lastE1rm), 148);
  const plan = planMain('squat', r.state, 5, S);
  assert.equal(plan.topWeight, 127.5);
  assert.equal(plan.sets[0].reps, 3);
  assert.equal(plan.sets[1].reps, 4);
  assert.match(plan.reason, /Blok değişimi/);
});

test('Blok geçişi (2→3): hedef RPE 7→8, e1RM üzerinden', () => {
  const r = progressMain('bench', { forWeek: 2, weight: 80, lastE1rm: 95, stallCount: 0 }, 2,
    { top: { weight: 80, reps: 5, rpe: 7 }, backoffs: [] }, micro);
  const plan = planMain('bench', r.state, 3, micro);
  // e1RM = 80/0.786 = 101.78 × 0.811 (5 @ 8) = 82.54 → 82,5 (1,25 adım)
  assert.equal(plan.topWeight, 82.5);
});

test('Hafif hafta ve yeni döngü', () => {
  const st = { forWeek: 8, weight: 130, lastE1rm: 150, stallCount: 0, backoffDrop: 0.1 };
  const deload = planMain('deadlift', st, 9, S);
  assert.ok(deload.deload);
  assert.equal(deload.sets.length, 2);
  assert.equal(deload.topWeight, 117.5); // 150 × 0.786 = 117.9
  const after = progressMain('deadlift', st, 9, { top: { weight: 117.5, reps: 4, rpe: 5 } }, S);
  assert.deepEqual(after.state, st); // hafif hafta durumu değiştirmez
  const w1 = planMain('deadlift', after.state, 1, S);
  assert.equal(w1.topWeight, 117.5); // 150 × 0.786 = 117.9 → 117,5
});

test('Durma sinyali: 2 hafta üst üste ilerleme yok', () => {
  let st = { forWeek: 5, weight: 120, lastE1rm: 140, stallCount: 0 };
  let r = progressMain('squat', st, 5, { top: { weight: 120, reps: 3, rpe: 9 } }, S);
  assert.equal(r.stalled, false);
  assert.equal(r.state.stallCount, 1);
  r = progressMain('squat', r.state, 6, { top: { weight: 120, reps: 3, rpe: 9 } }, S);
  assert.equal(r.stalled, true);
  r = progressMain('squat', r.state, 7, { top: { weight: 120, reps: 3, rpe: 8 } }, S);
  assert.equal(r.stalled, false);
  assert.equal(r.state.stallCount, 0);
  // Blok değişince sayaç sıfırlanır
  const x = progressMain('squat', { forWeek: 4, weight: 100, lastE1rm: 120, stallCount: 1 }, 5, { top: { weight: 100, reps: 3, rpe: 9 } }, S);
  assert.equal(x.state.stallCount, 1);
});

test('Top set eksikse plan değişmez', () => {
  const st = { forWeek: 3, weight: 100, lastE1rm: 120 };
  assert.deepEqual(progressMain('squat', st, 3, { top: { weight: 100, reps: 5, rpe: null } }, S).state, st);
});

// --- Çift ilerleme -------------------------------------------------------
const legPress = { id: 'leg_press', type: 'double', sets: 3, repMin: 8, repMax: 12, rpe: [8, 8], equipment: 'machine' };
const lateral = { id: 'lateral', type: 'double', sets: 4, repMin: 12, repMax: 20, rpe: [8, 9], equipment: 'dumbbell' };
const pause = { id: 'pause_squat', type: 'double', sets: 3, repMin: 5, repMax: 5, rpe: [7, 7], equipment: 'barbell' };
const wrist = { id: 'wrist', type: 'light', sets: 2, repMin: 15, repMax: 15, equipment: 'dumbbell' };
// İlk sete verilen RPE; sonraki setler yorgunlukla +1 RPE (gerçekçi)
const sets = (w, repsArr, firstRpe) => repsArr.map((r, i) => ({ weight: w, reps: r, rpe: firstRpe == null ? null : Math.min(10, firstRpe + i) }));

test('Çift ilerleme: ilk set üst sınır @ RPE ≤ 8 → artış (son setlerin yorgunluğu cezalandırılmaz)', () => {
  const r = progressDouble(legPress, null, 3, sets(100, [12, 12, 12], 8), 5, S);
  assert.equal(r.state.weight, 105);
  assert.equal(r.state.targetReps, 8);
});

test('Çift ilerleme: ilk set üst sınır @ RPE 9 → artış; @ RPE 10 → aynı, hedef bir tekrar az', () => {
  assert.equal(progressDouble(legPress, null, 3, sets(100, [12, 11, 10], 9), 5, S).state.weight, 105);
  const r = progressDouble(legPress, null, 3, sets(100, [12, 11, 10], 10), 5, S);
  assert.equal(r.state.weight, 100);
  assert.equal(r.state.targetReps, 11);
});

test('Çift ilerleme: ilk set üst sınırda değil → aynı ağırlık, ilk set + 1 tekrar', () => {
  const r = progressDouble(legPress, null, 3, sets(100, [10, 10, 9], 8), 5, S);
  assert.equal(r.state.weight, 100);
  assert.equal(r.state.targetReps, 11);
  // Kapasite formülü: kolay → +2, hedefte → +1, zor → aynı/az
  assert.equal(progressDouble(legPress, null, 3, sets(100, [9, 9, 9], 6), 5, S).state.targetReps, 11);
  assert.equal(progressDouble(legPress, null, 3, sets(100, [8, 8, 8], 7), 5, S).state.targetReps, 10);
  assert.equal(progressDouble(legPress, null, 3, sets(100, [10, 9, 9], 9), 5, S).state.targetReps, 9);
  assert.equal(progressDouble(legPress, null, 3, sets(100, [10, 9, 8], 10), 5, S).state.targetReps, 8); // tükeniş → RPE 8 için 2 tekrar az
  // Sonraki set aralığın altına çöktüyse artış yok
  assert.equal(progressDouble(legPress, null, 3, sets(100, [12, 9, 7], 8), 5, S).state.weight, 100);
});

test('Çift ilerleme: aralığın altı → bir adım azalt', () => {
  const r = progressDouble(legPress, null, 3, sets(100, [7, 6, 5], 10), 5, S);
  assert.equal(r.state.weight, 95);
});

test('Çift ilerleme: RPE 8–9 hareketinde üst sınır eşiği 9,5', () => {
  assert.equal(progressDouble(lateral, null, 3, sets(10, [20, 19, 18, 17], 9), 2, S).state.weight, 12);
  assert.equal(progressDouble(lateral, null, 3, sets(10, [20, 19, 18, 17], 10), 2, S).state.weight, 10);
});

test('Çift ilerleme: RPE girilmediyse artış yok', () => {
  const r = progressDouble(legPress, null, 3, sets(100, [12, 12, 12], null), 5, S);
  assert.equal(r.state.weight, 100);
});

test('Sabit tekrar (3 × 5): RPE ≤ hedef → artır, üstü → aynı, tükeniş → azalt', () => {
  assert.equal(progressDouble(pause, null, 3, sets(80, [5, 5, 5], 6.5), 2.5, S).state.weight, 82.5);
  assert.equal(progressDouble(pause, null, 3, sets(80, [5, 5, 5], 7), 2.5, S).state.weight, 82.5);
  assert.equal(progressDouble(pause, null, 3, sets(80, [5, 5, 5], 7.5), 2.5, S).state.weight, 80);
  assert.equal(progressDouble(pause, null, 3, sets(80, [5, 5, 5], 10), 2.5, S).state.weight, 77.5);
  assert.equal(progressDouble(pause, null, 3, sets(80, [5, 5, 4], 6), 2.5, S).state.weight, 80);
});

test('Çift ilerleme: dirsek ağrısı ağırlık ve tekrar artışını iptal eder', () => {
  const r = progressDouble(legPress, null, 3, sets(100, [12, 12, 12], 8), 5, S, 5);
  assert.equal(r.state.weight, 100);
  assert.equal(r.state.targetReps, 12);
  const t = progressDouble(legPress, null, 3, sets(100, [9, 8, 8], 7), 5, S, 5);
  assert.equal(t.state.targetReps, 9); // normalde 11 olurdu
  assert.match(t.summary, /dirsek/);
});

test('Hafif hareket (bilek açma) ilerlemez; deload haftası değiştirmez', () => {
  assert.equal(progressDouble(wrist, null, 3, sets(5, [15, 15], 6), 1, S).state.weight, 5);
  const st = { weight: 100, targetReps: 10 };
  assert.deepEqual(progressDouble(legPress, st, 9, sets(100, [12, 12, 12], 6), 5, S).state, st);
  assert.equal(planDouble(legPress, st, 9).sets.length, 2);
  assert.equal(planDouble(lateral, st, 9).sets.length, 2);
  assert.deepEqual(planDouble(legPress, st, 3).sets.map((x) => x.reps), [10, 9, 8]); // yorgunlukla birer az
  assert.deepEqual(planDouble({ ...legPress, repMin: 5, repMax: 5 }, st, 3).sets.map((x) => x.reps), [10, 10, 10]);
});

test('Adım seçimi: hareket ayarı > tanım > ekipman', () => {
  assert.equal(exerciseStep(lateral, S), 2);
  assert.equal(exerciseStep(lateral, S, { lateral: 1 }), 1);
  assert.equal(exerciseStep({ ...legPress, increment: 7 }, S), 7);
  assert.equal(exerciseStep(legPress, S), 5);
  assert.equal(exerciseStep({ id: 'b', equipment: 'barbell', lift: 'bench' }, micro), 1.25);
});

test('Sıra ilerlemesi takvime değil sıraya göre', () => {
  assert.deepEqual(advancePosition({ cycle: 1, week: 1, day: 0 }), { cycle: 1, week: 1, day: 1 });
  assert.deepEqual(advancePosition({ cycle: 1, week: 1, day: 3 }), { cycle: 1, week: 2, day: 0 });
  assert.deepEqual(advancePosition({ cycle: 1, week: 9, day: 3 }), { cycle: 2, week: 1, day: 0 });
});

test('En iyi e1RM', () => {
  const v = bestE1rm([{ weight: 100, reps: 5, rpe: 8 }, { weight: 90, reps: 5, rpe: 7 }, { weight: 200, reps: 20, rpe: 8 }]);
  assert.equal(v, Math.round((100 / 0.811) * 100) / 100);
  assert.equal(bestE1rm([{ weight: 100, reps: 5, rpe: null }]), null);
});

import { validateProgram, uniqueExercises } from '../js/logic/program.js';
import { readFileSync } from 'node:fs';

test('program.json geçerli ve beklenen yapıda', () => {
  const p = JSON.parse(readFileSync(new URL('../program.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateProgram(p), []);
  assert.equal(p.days.length, 4);
  const mains = uniqueExercises(p).filter((e) => e.type === 'main').map((e) => e.lift).sort();
  assert.deepEqual(mains, ['bench', 'deadlift', 'squat']);
  assert.ok(validateProgram({ days: [{ name: 'x', exercises: [{ id: 'A B', type: 'zzz' }] }] }).length >= 2);
});

test('H2 → H3 geçişinde kural tabanlı karar korunur (yuvarlama düşürmesin)', () => {
  const r = progressMain('squat', { forWeek: 2, weight: 75, lastE1rm: 95, stallCount: 0 }, 2,
    { top: { weight: 75, reps: 5, rpe: 7 }, backoffs: [] }, S);
  assert.equal(r.state.weight, 77.5);
  // e1RM = 75/0.786 = 95.42 × 0.811 = 77.4 → 75 ; ama kural 77,5 diyor
  const plan = planMain('squat', r.state, 3, S);
  assert.equal(plan.topWeight, 77.5);
  assert.match(plan.reason, /korundu/);
});

test('"Rahat 5 tekrar" (2 tekrar daha yapabilirdi) başlangıcı', () => {
  // 70 × 5 @ RPE 8 → e1RM 86,3 → 5 @ RPE 7 = %78,6 → 67,8 → 67,5
  assert.equal(planMain('bench', initMainState(70, 2), 1, S).topWeight, 67.5);
  assert.equal(planMain('bench', initMainState(70), 1, S).topWeight, 62.5); // eski varsayım (tükeniş)
  assert.equal(planMain('squat', initMainState(100, 2), 1, S).topWeight, 95);
});

test('Yeniden kalibrasyon: e1RM yükselir, yapılmış ilerleme korunur', () => {
  const st = { lastE1rm: 90, forWeek: 3, weight: 70, stallCount: 1, backoffDrop: 0.1 };
  const r = recalibrateMain(st, 70, 2); // 86,3 < 90 → 90 korunur
  assert.equal(r.lastE1rm, 90);
  assert.equal(r.forWeek, null);
  assert.equal(r.backoffDrop, 0.1);
  assert.equal(recalibrateMain({ lastE1rm: 81 }, 70, 2).lastE1rm, 86.31);
  assert.equal(planMain('bench', recalibrateMain({ lastE1rm: 81, forWeek: 1, weight: 62.5 }, 70, 2), 2, S).topWeight, 67.5);
});
