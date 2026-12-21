import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustNextSet, progressDouble, DEFAULT_SETTINGS } from '../js/logic/progression.js';

test('geri set hedeften çok zor (RPE 8, hedef 6,5) → sıradaki setler hafifler', () => {
  const r = adjustNextSet({ weight: 130, reps: 5, rpe: 8, planReps: 5, targetRpe: 6.5 }, { reps: 5, targetRpe: 6.5 }, 2.5);
  assert.equal(r.dir, -1);
  assert.ok(r.weight < 130 && r.weight >= 117.5, String(r.weight));
});

test('hedefte geçen set → aynı ağırlık', () => {
  const r = adjustNextSet({ weight: 130, reps: 5, rpe: 7, planReps: 5, targetRpe: 6.5 }, { reps: 5, targetRpe: 6.5 }, 2.5);
  assert.deepEqual(r, { weight: 130, dir: 0 });
});

test('tekrar eksik ve 1 kaldı → en az bir adım azalır', () => {
  const r = adjustNextSet({ weight: 60, reps: 8, rpe: 9, planReps: 10, targetRpe: 9 }, { reps: 10, targetRpe: 9 }, 2.5);
  assert.equal(r.dir, -1);
  assert.ok(r.weight <= 57.5);
});

test('aksesuar çok rahat (4+ kaldı, hedef 8) → bir adım artar', () => {
  const r = adjustNextSet({ weight: 60, reps: 10, rpe: 6, planReps: 10, targetRpe: 8 }, { reps: 10, targetRpe: 8 }, 2.5);
  assert.deepEqual(r, { weight: 62.5, dir: 1 });
});

test('adım ağırlığa göre büyükse rahat olsa da artmaz', () => {
  const r = adjustNextSet({ weight: 10, reps: 12, rpe: 6, planReps: 12, targetRpe: 8 }, { reps: 12, targetRpe: 8 }, 2);
  assert.equal(r.dir, 0);
});

test('RPE girilmediyse dokunulmaz', () => {
  assert.equal(adjustNextSet({ weight: 60, reps: 10, rpe: null }, { reps: 10 }, 2.5).dir, 0);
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
