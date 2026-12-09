import { test } from 'node:test';
import assert from 'node:assert/strict';
import { warmupSets } from '../js/logic/warmup.js';

const w = (arr) => arr.map((x) => `${x.weight}×${x.reps}`).join(' ');

test('Squat/bench ısınması: boş bar → ~%90, artan ve top setten hafif', () => {
  assert.equal(w(warmupSets(100)), '20×10 45×5 65×3 80×2 90×1');
  assert.equal(w(warmupSets(70, { lift: 'bench' })), '20×10 32.5×5 45×3 55×2 62.5×1');
});

test('Deadlift ısınması: en az 60 kg ile başlar, 4 set', () => {
  assert.equal(w(warmupSets(140, { lift: 'deadlift' })), '60×5 85×3 105×2 120×1');
  assert.equal(w(warmupSets(180, { lift: 'deadlift' })), '72.5×5 107.5×3 135×2 152.5×1');
});

test('Varyasyon ısınması kısa; hafif ağırlıkta tekrar eden/aşan set yok', () => {
  assert.equal(w(warmupSets(85, { variation: true })), '20×10 42.5×5 65×3'); // 63,75 → en yakın 65
  assert.equal(w(warmupSets(125, { lift: 'deadlift', variation: true })), '62.5×5 95×3'); // 93,75 → en yakın 95
  const light = warmupSets(30);
  assert.ok(light.every((x, i) => x.weight < 30 && (i === 0 || x.weight > light[i - 1].weight)));
  assert.deepEqual(warmupSets(20), []);
  assert.deepEqual(warmupSets(null), []);
});
