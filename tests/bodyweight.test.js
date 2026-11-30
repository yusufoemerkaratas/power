import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, upsert, avgWindow, movingAverage, weeklyChange, assessChange } from '../js/logic/bodyweight.js';

const days = (start, kgs) => kgs.map((kg, i) => {
  const d = new Date(`${start}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
  return { date: d.toISOString().slice(0, 10), kg };
});

test('Aynı gün tek kayıt, sıralı', () => {
  const xs = upsert([{ date: '2026-12-02', kg: 85 }, { date: '2026-12-01', kg: 86 }], '2026-12-02', 84.5);
  assert.deepEqual(xs, [{ date: '2026-12-01', kg: 86 }, { date: '2026-12-02', kg: 84.5 }]);
  assert.equal(normalize([{ date: '2026-12-01', kg: 0 }]).length, 0);
});

test('7 günlük ortalama', () => {
  const xs = days('2026-12-01', [86, 85, 84, 85, 86, 85, 84, 90]);
  assert.equal(avgWindow(xs, '2026-12-07'), (86 + 85 + 84 + 85 + 86 + 85 + 84) / 7);
  assert.equal(avgWindow(xs, '2026-12-08'), (85 + 84 + 85 + 86 + 85 + 84 + 90) / 7);
  assert.equal(movingAverage(xs)[0].avg, 86);
});

test('Haftalık değişim ve değerlendirme', () => {
  const xs = days('2026-12-01', [86, 86, 86, 86, 86, 86, 86, 85.5, 85.5, 85.5, 85.5, 85.5, 85.5, 85.5]);
  const c = weeklyChange(xs);
  assert.ok(Math.abs(c.kg + 0.5) < 1e-9);
  assert.ok(Math.abs(c.pct + 0.5814) < 0.001);
  assert.equal(assessChange(c).level, 'ok');
  assert.equal(assessChange({ pct: -1.2 }).level, 'fast');
  assert.equal(assessChange({ pct: 0 }).level, 'slow');
  assert.equal(assessChange({ pct: 0.5 }).level, 'gain');
});

test('Yetersiz veri → null', () => {
  assert.equal(weeklyChange(days('2026-12-01', [86, 85])), null);
  assert.equal(weeklyChange([]), null);
  assert.equal(assessChange(null), null);
});
