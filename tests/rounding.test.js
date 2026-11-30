import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundDown, fmtKg, fmtDelta } from '../js/logic/rounding.js';

test('Her zaman aşağı yuvarlar', () => {
  assert.equal(roundDown(101.3, 2.5), 100);
  assert.equal(roundDown(102.4, 2.5), 100);
  assert.equal(roundDown(102.47, 2.5), 100);
  assert.equal(roundDown(102.495, 2.5), 102.5); // 10 g tolerans (e1RM yuvarlama kırıntısı)
  assert.equal(roundDown(102.5, 2.5), 102.5);
  assert.equal(roundDown(61.2, 1.25), 60);
  assert.equal(roundDown(63.75, 1.25), 63.75);
  assert.equal(roundDown(19.9, 2), 18);
  assert.equal(roundDown(47, 5), 45);
});

test('Kayan nokta sınırları', () => {
  assert.equal(roundDown(0.1 + 0.2 + 2.2, 2.5), 2.5);
  assert.equal(roundDown(3 * 1.25, 1.25), 3.75);
  assert.equal(roundDown(95, 2.5), 95);
});

test('Geçersiz girdiler', () => {
  assert.equal(roundDown(-5, 2.5), 0);
  assert.equal(roundDown(NaN, 2.5), 0);
  assert.equal(roundDown(12.345, 0), 12.35);
});

test('Biçimlendirme', () => {
  assert.equal(fmtKg(102.5), '102,5');
  assert.equal(fmtKg(null), '–');
  assert.equal(fmtDelta(5), '+5');
  assert.equal(fmtDelta(-2.5), '−2,5');
  assert.equal(fmtDelta(0), '±0');
});
