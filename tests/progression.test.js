import { test } from 'node:test';
import { roundDown } from '../js/logic/rounding.js';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS as S, blockFor, initMainState, recalibrateMain, planMain, backoffFromTop, backoffDropFor, progressMain, classifyTopSet,
  progressDouble, planDouble, advancePosition, mainIncrements, exerciseStep, bestE1rm, backoffWeight,
} from '../js/logic/progression.js';

const micro = { ...S, barbellStep: 1.25 }; // 0,625'lik plaka (nadir) — en küçük artış 1,25

test('Blok tablosu', () => {
  assert.equal(blockFor(1).topRpe, 8); // 1–2. hafta da 2 tekrar kalsın
  assert.equal(blockFor(2).key, 'A1');
  assert.equal(blockFor(3).topRpe, 8);
  assert.equal(blockFor(5).topReps, 4);
  assert.equal(blockFor(8).key, 'B');
  assert.ok(blockFor(9).deload);
});

test('Başlangıç sağlama testi: 1. hafta ≈ 5RM\'in %90\'ı civarı', () => {
  for (const five of [60, 100, 140, 180]) {
    const plan = planMain('squat', initMainState(five), 1, S);
    const ratio = plan.topWeight / five;
    // 5 @ RPE 8 = %81,1 / 5 @ RPE 10 = %86,3 → %94 (aşağı yuvarlama sonrası %91–%94)
    assert.ok(ratio >= 0.9 && ratio <= 0.95, `${five}: oran ${ratio}`);
    assert.equal(plan.topWeight % 2.5, 0);
  }
  assert.equal(planMain('squat', initMainState(100), 1, S).topWeight, 92.5); // 93,97 → 92,5
});

test('Plan: top + 3 geri set; geri set RPE hedefinden, aşağı yuvarlama', () => {
  const plan = planMain('squat', initMainState(100), 1, S);
  assert.equal(plan.sets.length, 4);
  assert.equal(plan.sets[0].kind, 'top');
  // A1: 5@6,5 / 5@8 = 0,774 / 0,811 → %4,6 düşüş; 92,5 × 0,954 = 88,3 → 87,5
  assert.equal(plan.sets[1].weight, 87.5);
  assert.equal(backoffWeight('squat', 100, 0.1, S), 90);
});

test('Geri set düşüş oranları (RPE tablosundan)', () => {
  const r = (w) => Math.round(backoffDropFor(blockFor(w)) * 1000) / 10;
  assert.equal(r(1), 4.6);  // A1 (= A2)
  assert.equal(r(3), 4.6);  // A2
  assert.equal(r(5), 4.5);  // B (4 @ 6,5 / 4 @ 8)
  assert.ok(backoffDropFor(blockFor(5), true) > backoffDropFor(blockFor(5)));
});

test('Canlı geri set: o günkü top set performansından', () => {
  // 100 × 5 @ 8 → e1RM 123,3 → 5 @ 6,5 = %77,4 → 95,4 → 95
  assert.equal(backoffFromTop('squat', { weight: 100, reps: 5, rpe: 8 }, 3, false, S), 95);
  // Zor gün: aynı top set RPE 9 → e1RM 119,5 × 0,774 = 92,47 → 90 (her zaman aşağı)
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
  assert.equal(classifyTopSet({ reps: 5, rpe: 9.5 }, b), 'grind'); // hedefin 1,5 üstü → hafif azalt
  assert.equal(classifyTopSet({ reps: 5, rpe: 10 }, b), 'drop');
  assert.equal(classifyTopSet({ reps: 5, rpe: 7, formBreak: true }, b), 'drop');
  assert.equal(classifyTopSet({ reps: 4, rpe: 8 }, b), 'missed');
  assert.equal(classifyTopSet({ reps: 3, rpe: 8 }, b), 'grind'); // 2 tekrar eksik → hafif azalt
  assert.equal(classifyTopSet({ reps: 7, rpe: 8 }, b), 'big');   // 2+ fazla tekrar
  assert.equal(classifyTopSet({ reps: 13, rpe: 8 }, blockFor(1)), 'big');
});

const run = (lift, week, top, settings = S, extra = {}) =>
  progressMain(lift, { forWeek: week, weight: top.weight, lastE1rm: 150, stallCount: 0 }, week, { top, backoffs: [], ...extra }, settings);

test('Ana hareket artışları: squat/deadlift', () => {
  assert.equal(run('squat', 3, { weight: 100, reps: 5, rpe: 7 }).state.weight, 105);
  assert.equal(run('squat', 3, { weight: 100, reps: 5, rpe: 8 }).state.weight, 102.5);
  assert.equal(run('deadlift', 3, { weight: 140, reps: 5, rpe: 9 }).state.weight, 140);
  assert.equal(run('deadlift', 3, { weight: 140, reps: 5, rpe: 10 }).state.weight, 132.5); // 133 → 132,5
  assert.equal(run('squat', 3, { weight: 100, reps: 4, rpe: 9 }).state.weight, 100);   // 1 eksik → aynı
  assert.equal(run('squat', 3, { weight: 100, reps: 3, rpe: 9 }).state.weight, 97.5);  // 2 eksik → −%2,5
  assert.equal(run('squat', 3, { weight: 100, reps: 5, rpe: 9.5 }).state.weight, 97.5); // hedef 8, 9,5 → azalt
});

test("Ana hareket artışları: bench en az 2,5 kg (1,25'lik plaka her iki yana)", () => {
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 7 }).state.weight, 82.5);
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 8 }).state.weight, 82.5);
  assert.deepEqual(mainIncrements('bench', S), { big: 2.5, normal: 2.5 });
  // En küçük plaka 2,5 kg ise (adım 5) artış 5 kg
  assert.equal(run('bench', 3, { weight: 80, reps: 5, rpe: 8 }, { ...S, barbellStep: 5 }).state.weight, 85);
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

test('Blok geçişi (4→5): e1RM üzerinden 4 @ RPE 8', () => {
  const r = progressMain('squat', { forWeek: 4, weight: 120, lastE1rm: 140, e1Recent: [], stallCount: 0 }, 4,
    { top: { weight: 120, reps: 5, rpe: 8 }, backoffs: [] }, S);
  // e1RM = 120 / 0.811 = 147.96 ; 4 @ 8 = %83,7 → 123.84 → 122,5
  assert.equal(Math.round(r.state.lastE1rm), 148);
  const plan = planMain('squat', r.state, 5, S);
  assert.equal(plan.topWeight, 122.5);
  assert.equal(plan.sets[0].reps, 4);
  assert.equal(plan.sets[1].reps, 4);
  assert.match(plan.reason, /Blok değişimi/);
});

test('Blok geçişi (2→3): hedef RPE 7→8, e1RM üzerinden', () => {
  const r = progressMain('bench', { forWeek: 2, weight: 80, lastE1rm: 95, e1Recent: [], stallCount: 0 }, 2,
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
  assert.equal(deload.topWeight, 107.5); // 150 × %72 = 108 → 107,5 (gerçekten hafif)
  const after = progressMain('deadlift', st, 9, { top: { weight: 117.5, reps: 4, rpe: 5 } }, S);
  assert.deepEqual(after.state, st); // hafif hafta durumu değiştirmez
  const w1 = planMain('deadlift', after.state, 1, S);
  assert.equal(w1.topWeight, 120); // 150 × 0,811 = 121,65 → 120
});

test('Durma sinyali: 2 hafta üst üste ilerleme yok', () => {
  let st = { forWeek: 5, weight: 120, lastE1rm: 140, stallCount: 0 };
  let r = progressMain('squat', st, 5, { top: { weight: 120, reps: 4, rpe: 9 } }, S);
  assert.equal(r.stalled, false);
  assert.equal(r.state.stallCount, 1);
  r = progressMain('squat', r.state, 6, { top: { weight: 120, reps: 4, rpe: 9 } }, S);
  assert.equal(r.stalled, true);
  r = progressMain('squat', r.state, 7, { top: { weight: 120, reps: 4, rpe: 8 } }, S);
  assert.equal(r.stalled, false);
  assert.equal(r.state.stallCount, 0);
  // Blok değişince sayaç sıfırlanır
  const x = progressMain('squat', { forWeek: 4, weight: 100, lastE1rm: 120, stallCount: 1 }, 5, { top: { weight: 100, reps: 4, rpe: 9 } }, S);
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
  assert.equal(r.state.targetReps, 9); // 105 kg'da tahmini kapasite ~11,9 → RPE 8 için 9 tekrar (alt sınıra körü körüne sıfırlanmaz)
});

test('Çift ilerleme: ilk set üst sınır @ RPE 9 → artış; @ RPE 10 → aynı, hedef bir tekrar az', () => {
  assert.equal(progressDouble(legPress, null, 3, sets(100, [12, 11, 10], 9), 5, S).state.weight, 105);
  const r = progressDouble(legPress, null, 3, sets(100, [12, 11, 10], 10), 5, S);
  assert.equal(r.state.weight, 100);
  assert.equal(r.state.targetReps, 10); // tükeniş → 2 tekrar yedekli hedef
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
  // Sonraki set alt sınırın 2 altına çöktüyse artış yok
  assert.equal(progressDouble(legPress, null, 3, sets(100, [12, 7, 5], 8), 5, S).state.weight, 100);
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
  assert.deepEqual(planDouble(legPress, st, 3).sets.map((x) => x.reps), [10, 10, 10]); // tüm setler aynı hedef, aralığın altına inmez
  assert.deepEqual(planDouble({ ...legPress, repMin: 5, repMax: 5 }, st, 3).sets.map((x) => x.reps), [10, 10, 10]);
});

test('Adım seçimi: hareket ayarı > tanım > ekipman', () => {
  assert.equal(exerciseStep(lateral, S), 2);
  assert.equal(exerciseStep(lateral, S, { lateral: 1 }), 1);
  assert.equal(exerciseStep({ ...legPress, increment: 7 }, S), 7);
  assert.equal(exerciseStep(legPress, S), 5);
  assert.equal(exerciseStep({ id: 'b', equipment: 'barbell', lift: 'bench' }, S), 2.5);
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
  assert.equal(r.state.weight, 80); // hedef 8, gelen 7 → büyük artış
  // e1RM = 75/0,786 = 95,4 × 0,811 = 77,4 → 75 ; ama geçen haftanın kararı 80
  const plan = planMain('squat', r.state, 3, S);
  assert.equal(plan.topWeight, 80);
  assert.match(plan.reason, /büyük artış/); // aynı hedef: blok geçişi yok, kural tabanlı karar sürer
});

test('"Rahat 5 tekrar" (2 tekrar daha yapabilirdi) başlangıcı', () => {
  // 70 × 5 @ RPE 8 → e1RM 86,3 → 1. hafta 5 @ RPE 8 = 70 (aynı zorluk, aynı ağırlık)
  assert.equal(planMain('bench', initMainState(70, 2), 1, S).topWeight, 70);
  assert.equal(planMain('bench', initMainState(70), 1, S).topWeight, 65); // tükeniş varsayımı
  assert.equal(planMain('squat', initMainState(100, 2), 1, S).topWeight, 100);
});

test('Yeniden kalibrasyon: e1RM yükselir, yapılmış ilerleme korunur', () => {
  const st = { lastE1rm: 90, forWeek: 3, weight: 70, stallCount: 1, backoffDrop: 0.1 };
  const r = recalibrateMain(st, 70, 2); // açık onay: yeni değer geçerli (düşürmek mümkün)
  assert.equal(r.lastE1rm, 86.31);
  assert.equal(r.forWeek, null);
  assert.equal(r.backoffDrop, 0.1);
  assert.equal(recalibrateMain({ lastE1rm: 81 }, 70, 2).lastE1rm, 86.31);
  assert.equal(planMain('bench', recalibrateMain({ lastE1rm: 81, forWeek: 1, weight: 62.5 }, 70, 2), 2, S).topWeight, 70);
});

// --- Denetimde bulunan hataların tekrar etmemesi için ---------------------------------------
test('Yardımcı: fazla ağır gelince ağırlık düşer, tükenişte kilitlenmez', () => {
  // 30 kg, 8@10, 7@10, 6@10 → kapasite 8, hedefte 6 < 8−2 değil... sınırda: 6 = 8−2 → aynı ağırlık, hedef 6
  const a = progressDouble(legPress, { weight: 30, targetReps: 8 }, 1, [{ weight: 30, reps: 8, rpe: 10 }, { weight: 30, reps: 7, rpe: 10 }, { weight: 30, reps: 6, rpe: 10 }], 5, S);
  assert.equal(a.state.targetReps, 6); // tükenişe değil, 2 tekrar yedekli hedefe iner
  // Daha ağır: 6@10 → kapasite 6, hedefte 4 < 6 → bir adım azalt
  const b = progressDouble(legPress, { weight: 30, targetReps: 8 }, 1, [{ weight: 30, reps: 6, rpe: 10 }], 5, S);
  assert.equal(b.state.weight, 25);
  // Lateral 10 kg 12@10 → hedef 11 tekrar (12 değil): bir sonraki hafta tükeniş değil
  assert.equal(progressDouble(lateral, null, 3, sets(10, [12, 11, 10, 9], 10), 2, S).state.targetReps, 11);
});

test('Yardımcı: iri ağırlık adımında salınım yok (önce tekrar artar)', () => {
  // Face pull 15 kg, adım 2,5 (%17): 20 tekrar @ 8 → 17,5'te tahmini hedef tekrar aralığın altında kalırsa artış yok
  const facePull = { id: 'fp', type: 'double', sets: 3, repMin: 15, repMax: 20, rpe: [8, 8], equipment: 'cable' };
  const r = progressDouble(facePull, null, 3, sets(15, [20, 19, 18], 8), 2.5, S);
  assert.equal(r.state.weight, 15);
  assert.ok(r.state.targetReps > 20 && r.state.targetReps <= 23);
  assert.match(r.summary, /adım/);
  // Leg press 140, adım 5 (%3,6): 12@9 → artış
  assert.equal(progressDouble(legPress, null, 3, sets(140, [12, 11, 10], 9), 5, S).state.weight, 145);
});

test('Sabit tekrar: son setler tükenişe gidiyorsa artmaz, tutmayan set → azalt', () => {
  assert.equal(progressDouble(pause, { weight: 100 }, 1, [{ weight: 100, reps: 5, rpe: 7 }, { weight: 100, reps: 5, rpe: 8 }, { weight: 100, reps: 5, rpe: 10 }], 2.5, S).state.weight, 100);
  assert.equal(progressDouble(pause, { weight: 100 }, 1, [{ weight: 100, reps: 5, rpe: 9.5 }, { weight: 100, reps: 4, rpe: 10 }, { weight: 100, reps: 3, rpe: 10 }], 2.5, S).state.weight, 97.5);
});

test('Vücut ağırlığı hareketi (adım 0): ağırlık değişmez, tekrar hedefi düşmez', () => {
  const bw = { id: 'bwx', type: 'double', sets: 3, repMin: 8, repMax: 12, rpe: [8, 8], equipment: 'bodyweight' };
  const r = progressDouble(bw, null, 3, sets(0, [12, 11, 10], 8), 0, S);
  assert.equal(r.state.weight, 0);
  assert.ok(r.state.targetReps >= 12);
  assert.doesNotMatch(r.summary, /artış, hedef 8/);
});

test('Ana hareket: artışlar plaka ızgarasında; adım ayarı değişince plan yeniden yuvarlanır', () => {
  const s5 = { ...S, barbellStep: 5 };
  assert.equal(run('squat', 3, { weight: 100, reps: 5, rpe: 8 }, s5).state.weight, 105);
  assert.equal(planMain('bench', { forWeek: 3, weight: 78.75, lastE1rm: 95 }, 4, S).topWeight, 77.5);
});

test('Ana hareket: zorlanılan ağırlık H2→H3 korumasıyla tekrar verilmez', () => {
  const r = progressMain('squat', { forWeek: 2, weight: 100, lastE1rm: 120, e1Recent: [] }, 2, { top: { weight: 100, reps: 5, rpe: 9.5 } }, S);
  assert.ok(planMain('squat', r.state, 3, S).topWeight < 100);
});

test('Dirsek: tutma "durma" sayılmaz; 6+ ağrıda yük azalır', () => {
  let st = { forWeek: 1, weight: 60, lastE1rm: 80, stallCount: 0 };
  st = progressMain('bench', st, 1, { top: { weight: 60, reps: 5, rpe: 6 }, elbowPain: 5 }, S).state;
  const r = progressMain('bench', st, 2, { top: { weight: 60, reps: 5, rpe: 6 }, elbowPain: 5 }, S);
  assert.equal(r.state.weight, 60);
  assert.equal(r.stalled, false);
  assert.equal(progressMain('bench', st, 2, { top: { weight: 60, reps: 5, rpe: 7 }, elbowPain: 7 }, S).state.weight, 55); // 57 → aşağı yuvarla
  assert.equal(progressDouble(legPress, null, 3, sets(100, [9, 8, 7], 8), 5, S, 7).state.weight, 95);
});

test('e1RM yumuşatma: normal ilerlemede son değer, aykırı günde ortalama', async () => {
  const { smoothE1rm } = await import('../js/logic/progression.js');
  assert.equal(smoothE1rm([100, 103]), 103);
  assert.equal(smoothE1rm([100, 110]), 105);
  assert.equal(smoothE1rm([100]), 100);
});

test('Aynı performans + aynı hedef = aynı ağırlık (blok geçişinde yuvarlama kaybı yok)', () => {
  // H2'de X × 5 @ RPE 8 → H3 hedefi 5 @ RPE 8 → plan X olmalı (eskiden 27/57 ağırlıkta X − 2,5)
  let bad = 0;
  for (let x = 60; x <= 200; x += 2.5) {
    const r = progressMain('squat', { forWeek: 2, weight: x, lastE1rm: 0, e1Recent: [] }, 2, { top: { weight: x, reps: 5, rpe: 8 } }, S);
    if (planMain('squat', { ...r.state, forWeek: 2, weight: null }, 3, S).topWeight !== x) bad++;
  }
  assert.equal(bad, 0);
});

test('Geri dönüş modu: eski en iyinin altındayken artışlar 2 katı, yaklaşınca normal', async () => {
  const { isReturning, previousBestE1rm } = await import('../js/logic/progression.js');
  const sPB = { ...S, prevBest: { bench: { weight: 100, reps: 1 }, squat: { weight: 140, reps: 5 } } };
  assert.equal(Math.round(previousBestE1rm('bench', sPB)), 100);
  const st = { forWeek: 3, weight: 70, lastE1rm: 86, e1Recent: [86], stallCount: 0 };
  assert.ok(isReturning('bench', st, sPB));
  // Bench hedefte → +2,5; kolay → +5
  assert.equal(progressMain('bench', st, 3, { top: { weight: 70, reps: 5, rpe: 8 } }, sPB).state.weight, 72.5);
  assert.equal(progressMain('bench', st, 3, { top: { weight: 70, reps: 5, rpe: 7 } }, sPB).state.weight, 75);
  // Squat: hedefte +5, kolay +10
  const sq = { forWeek: 3, weight: 120, lastE1rm: 145, e1Recent: [145], stallCount: 0 };
  assert.equal(progressMain('squat', sq, 3, { top: { weight: 120, reps: 5, rpe: 8 } }, sPB).state.weight, 125);
  assert.equal(progressMain('squat', sq, 3, { top: { weight: 120, reps: 5, rpe: 7 } }, sPB).state.weight, 130);
  // Zorlanınca yine durur
  assert.equal(progressMain('bench', st, 3, { top: { weight: 70, reps: 5, rpe: 9 } }, sPB).state.weight, 70);
  // Eski seviyenin %95'ine yaklaşınca normal
  assert.equal(isReturning('bench', { lastE1rm: 96 }, sPB), false);
  assert.equal(progressMain('bench', { ...st, lastE1rm: 96, e1Recent: [96] }, 3, { top: { weight: 78, reps: 5, rpe: 7 } }, sPB).state.weight, 80); // normal mod: 78 + 2,5 → ızgara 80
  // Eski en iyi girilmemişse normal
  assert.equal(isReturning('bench', st, S), false);
});

test('1–2 ve 3–4. hafta aynı hedefte: 3. hafta blok geçişi sayılmaz, ağırlık kural tabanlı sürer', () => {
  const r = progressMain('squat', { forWeek: 2, weight: 102.5, lastE1rm: 123, e1Recent: [123], stallCount: 0 }, 2, { top: { weight: 102.5, reps: 5, rpe: 9 } }, S);
  assert.equal(r.state.weight, 102.5); // hedef 8, gelen 9 → aynı
  assert.equal(planMain('squat', r.state, 3, S).topWeight, 102.5); // eskiden e1RM'den 97,5'e düşüyordu
  // 4→5 gerçek blok geçişi (5 tekrar → 3 tekrar) hâlâ e1RM'den
  assert.match(planMain('squat', { ...r.state, forWeek: 4 }, 5, S).reason, /Blok değişimi/);
});

test('Varyasyondaki daha yüksek güç ana hareketi günceller (asla düşürmez)', async () => {
  const { upliftFromVariation } = await import('../js/logic/progression.js');
  const st = { forWeek: 1, weight: 130, lastE1rm: 155, e1Recent: [155], stallCount: 0 };
  // Gün 4: 140 × 5 @ RPE 8 → e1RM 172,6 → 2. hafta top (5 @ 8 = %81,1) = 140
  const r = upliftFromVariation('deadlift', st, 140 / 0.811, 2, S, 'Gün 4 deadlift');
  assert.equal(r.changed, true);
  assert.equal(r.state.weight, 140);
  assert.ok(r.state.lastE1rm > 172);
  // Daha düşük kanıt değiştirmez
  assert.equal(upliftFromVariation('deadlift', st, 150, 2, S).changed, false);
  // Blok değişiminde (2→5) sadece e1RM yükselir, plan zaten e1RM'den hesaplanır
  assert.equal(planMain('deadlift', { ...r.state, forWeek: 4 }, 5, S).topWeight, roundDown(r.state.lastE1rm * 0.837, 2.5));
});
