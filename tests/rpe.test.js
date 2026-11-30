import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentOf1RM, e1rm, weightFor, normalizeRpe, rirLabel, RTS_SEQUENCE } from '../js/logic/rpe.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('RTS tablosu: bilinen hücreler', () => {
  close(percentOf1RM(1, 10), 1.0);
  close(percentOf1RM(2, 10), 0.955);
  close(percentOf1RM(5, 10), 0.863);
  close(percentOf1RM(12, 10), 0.68);
  close(percentOf1RM(1, 9.5), 0.978);
  close(percentOf1RM(3, 8), 0.863);
  close(percentOf1RM(5, 7), 0.786);
  close(percentOf1RM(4, 7), 0.811);
  close(percentOf1RM(4, 6), 0.786);
  close(percentOf1RM(12, 6), 0.572);
  close(percentOf1RM(8, 7.5), 0.723);
  close(percentOf1RM(5, 8), 0.811);
});

test('RTS tablosu: 1 tekrar = 1 RPE köşegeni', () => {
  for (let reps = 1; reps < 12; reps++) {
    for (let rpe = 7; rpe <= 10; rpe += 0.5) {
      close(percentOf1RM(reps + 1, rpe), percentOf1RM(reps, rpe - 1));
    }
  }
});

test('RTS tablosu: tekrar ve RPE ile monoton', () => {
  for (let i = 1; i < RTS_SEQUENCE.length; i++) assert.ok(RTS_SEQUENCE[i] < RTS_SEQUENCE[i - 1]);
  assert.equal(RTS_SEQUENCE.length, 31);
});

test('Kapsam dışı değerler', () => {
  assert.equal(percentOf1RM(0, 8), null);
  assert.equal(percentOf1RM(13, 8), null);
  assert.equal(percentOf1RM(5, null), null);
  assert.equal(e1rm(0, 5, 8), null);
  // RPE 6 altı 6'ya, 10 üstü 10'a sıkıştırılır
  close(percentOf1RM(5, 5), percentOf1RM(5, 6));
  close(percentOf1RM(5, 11), percentOf1RM(5, 10));
  assert.equal(normalizeRpe(7.3), 7.5);
});

test('e1RM ve tersi tutarlı', () => {
  close(e1rm(100, 1, 10), 100);
  close(e1rm(86.3, 5, 10), 100);
  const one = e1rm(140, 3, 8);
  close(weightFor(one, 3, 8), 140);
  close(one, 140 / 0.863);
});

test('RIR etiketi', () => {
  assert.equal(rirLabel(10), '0 tekrar kaldı (tükeniş)');
  assert.equal(rirLabel(8), '2 tekrar kaldı');
  assert.equal(rirLabel(7.5), '2–3 tekrar kaldı');
  assert.equal(rirLabel(6), '4+ tekrar kaldı');
});
