import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustNextSet, progressDouble, DEFAULT_SETTINGS } from '../js/logic/progression.js';

test('Helms: aralığın 0,5 RPE üstü → −%2 (95 → 92,5)', () => {
  const r = adjustNextSet({ weight: 95, reps: 5, rpe: 8, planReps: 5 }, { range: [6, 7.5] }, 2.5);
  assert.deepEqual([r.weight, r.dir, r.pct], [92.5, -1, -0.02]);
});

test('Helms: aralığın 1,5 RPE üstü → −%6', () => {
  const r = adjustNextSet({ weight: 100, reps: 5, rpe: 9, planReps: 5 }, { range: [6, 7.5] }, 2.5);
  assert.equal(r.pct, -0.06);
  assert.equal(r.weight, 95);
});

test('aralık içinde → aynı ağırlık', () => {
  const r = adjustNextSet({ weight: 130, reps: 5, rpe: 7, planReps: 5 }, { range: [6, 7.5] }, 2.5);
  assert.deepEqual([r.weight, r.dir], [130, 0]);
});

test('eksik tekrar + 1 kaldı → tükeniş + tekrar başına −%4, en az bir adım', () => {
  const r = adjustNextSet({ weight: 60, reps: 8, rpe: 9, planReps: 10 }, { range: [8, 9] }, 2.5);
  assert.equal(r.pct, -0.12);
  assert.equal(r.weight, 52.5);
});

test('tükeniş (RPE 10) hedef 9 iken → en az bir adım azalır', () => {
  const r = adjustNextSet({ weight: 20, reps: 12, rpe: 10, planReps: 12 }, { range: [8, 9] }, 1);
  assert.equal(r.weight, 19);
});

test('aralığın 2 RPE altı (4+ kaldı, hedef 8–9) → +%8', () => {
  const r = adjustNextSet({ weight: 60, reps: 10, rpe: 6, planReps: 10 }, { range: [8, 9] }, 2.5);
  assert.deepEqual([r.weight, r.dir, r.pct], [65, 1, 0.08]);
});

test('adım ağırlığa göre büyükse rahat olsa da artmaz', () => {
  const r = adjustNextSet({ weight: 10, reps: 12, rpe: 6, planReps: 12 }, { range: [8, 9] }, 2);
  assert.equal(r.dir, 0);
});

test('değişim yarım adımdan küçükse aynı kalır', () => {
  const r = adjustNextSet({ weight: 40, reps: 10, rpe: 9.5, planReps: 10 }, { range: [8, 9] }, 2.5);
  assert.equal(r.weight, 40);
});

test('RPE girilmediyse dokunulmaz', () => {
  assert.equal(adjustNextSet({ weight: 60, reps: 10, rpe: null }, { range: [8, 9] }, 2.5).dir, 0);
});

test('çift ilerleme: çok rahat üst sınır → iki adım', () => {
  const ex = { id: 'x', type: 'double', sets: 3, repMin: 8, repMax: 12, rpe: [8, 9] };
  const r = progressDouble(ex, { weight: 60 }, 3, [{ weight: 60, reps: 12, rpe: 6 }, { weight: 60, reps: 12, rpe: 7 }], 2.5, DEFAULT_SETTINGS);
  assert.equal(r.state.weight, 65);
});

test('çift ilerleme: normal üst sınır → bir adım', () => {
  const ex = { id: 'x', type: 'double', sets: 3, repMin: 8, repMax: 12, rpe: [8, 9] };
  const r = progressDouble(ex, { weight: 60 }, 3, [{ weight: 60, reps: 12, rpe: 8.5 }, { weight: 60, reps: 11, rpe: 9 }], 2.5, DEFAULT_SETTINGS);
  assert.equal(r.state.weight, 62.5);
});
