import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fatigueSignal } from '../js/logic/schedule.js';

const ses = (i, w, reps, rpe) => ({ id: i, date: new Date(Date.UTC(2026, 11, 1 + i * 7)).toISOString(),
  exercises: [{ id: 'squat', type: 'main', lift: 'squat', sets: [{ kind: 'top', weight: w, reps, rpe }, { kind: 'backoff', weight: w - 5, reps, rpe: 7 }] }] });

test('iki antrenman üst üste aynı ağırlıkta 1 RPE zor → sinyal', () => {
  const s = [ses(1, 95, 5, 8), ses(2, 97.5, 5, 8), ses(3, 97.5, 5, 9), ses(4, 97.5, 5, 9)];
  const r = fatigueSignal(s, 'squat');
  assert.ok(r && r.id === 4 && r.drop >= 3, JSON.stringify(r));
});

test('tek kötü gün → sinyal yok', () => {
  const s = [ses(1, 95, 5, 8), ses(2, 97.5, 5, 8), ses(3, 100, 5, 8), ses(4, 100, 5, 9.5)];
  assert.equal(fatigueSignal(s, 'squat'), null);
});

test('normal ilerleme → sinyal yok; az veri → sinyal yok', () => {
  const s = [ses(1, 95, 5, 8), ses(2, 97.5, 5, 8), ses(3, 100, 5, 8), ses(4, 102.5, 5, 8)];
  assert.equal(fatigueSignal(s, 'squat'), null);
  assert.equal(fatigueSignal(s.slice(0, 3), 'squat'), null);
  assert.equal(fatigueSignal(s, 'bench'), null);
});
