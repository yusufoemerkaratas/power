import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysBetween, gapAdjust, mondayOf, upcomingWeeks, projectMain, isNewRecord } from '../js/logic/schedule.js';
import { initMainState, DEFAULT_SETTINGS as S } from '../js/logic/progression.js';

test('Gün farkı', () => {
  assert.equal(daysBetween('2026-12-01T20:00:00', new Date('2026-12-03T08:00:00')), 2);
  assert.equal(daysBetween('2026-12-01T08:00:00', new Date('2026-12-01T22:00:00')), 0);
});

test('Ara düzeltmesi eşikleri', () => {
  const base = { planned: 102.5, lastWeight: 100, step: 2.5 };
  assert.equal(gapAdjust({ ...base, daysSince: 7 }).weight, 102.5);
  assert.equal(gapAdjust({ ...base, daysSince: 10 }).weight, 102.5);
  assert.equal(gapAdjust({ ...base, daysSince: 14 }).weight, 100);
  assert.equal(gapAdjust({ ...base, daysSince: 14 }).level, 'hold');
  assert.equal(gapAdjust({ ...base, daysSince: 21 }).weight, 95);
  assert.equal(gapAdjust({ ...base, daysSince: 45 }).weight, 90);
  assert.match(gapAdjust({ ...base, daysSince: 45 }).note, /1\. haftadan/);
});

test('Ara düzeltmesi yalnızca aşağı yönlü', () => {
  // Planlanan zaten düşükse (ör. hafif hafta) dokunma
  assert.deepEqual(gapAdjust({ planned: 80, lastWeight: 100, step: 2.5, daysSince: 21 }), { weight: 80, level: 'none', note: '' });
  assert.equal(gapAdjust({ planned: 100, lastWeight: null, step: 2.5, daysSince: 40 }).weight, 100);
});

test('Pazartesi ve haftalık takvim', () => {
  const thu = new Date('2026-12-03T10:00:00'); // Perşembe
  assert.equal(mondayOf(thu).getDate(), 30); // 30 Kasım Pazartesi
  const w = upcomingWeeks({ cycle: 1, week: 8, day: 2 }, 4, thu);
  assert.deepEqual(w.map((x) => `${x.cycle}-${x.week}`), ['1-8', '1-9', '2-1', '2-2']);
  assert.equal(w[1].start.getDate(), 7);
});

test('Tahmin: 5RM 80 kg squat döngüsü', () => {
  const p = projectMain('squat', initMainState(80), 1, S);
  assert.deepEqual(p.map((x) => x.weight), [72.5, 75, 77.5, 80, 85, 87.5, 90, 92.5, 82.5]);
  assert.ok(p[8].deload);
  assert.equal(p[4].reps, 3);
});

test('Rekor tespiti', () => {
  assert.equal(isNewRecord(100, 101), true);
  assert.equal(isNewRecord(100, 100.3), false);
  assert.equal(isNewRecord(null, 100), false);
});

test('Takvim: hafta bitince sıradaki hafta gelecek pazartesiden başlar', () => {
  const fri = new Date('2026-12-04T18:00:00'); // Cuma, 4. gün yapıldı
  const w = upcomingWeeks({ cycle: 1, week: 2, day: 0 }, 2, fri, '2026-12-04T17:00:00');
  assert.equal(w[0].start.getDate(), 7); // 7 Aralık Pazartesi
  // Hafta ortasında (gün 2 sırada) bu haftanın pazartesisi
  assert.equal(upcomingWeeks({ cycle: 1, week: 2, day: 2 }, 1, fri, '2026-12-03T17:00:00')[0].start.getDate(), 30);
});
