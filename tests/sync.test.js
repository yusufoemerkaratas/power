import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepo, toBase64, fromBase64 } from '../js/sync.js';

test('Depo adı ayrıştırma', () => {
  assert.deepEqual(parseRepo('ali/power-data'), { owner: 'ali', repo: 'power-data' });
  assert.deepEqual(parseRepo('https://github.com/ali/power-data.git'), { owner: 'ali', repo: 'power-data' });
  assert.deepEqual(parseRepo(' github.com/ali/power-data/ '), { owner: 'ali', repo: 'power-data' });
  assert.equal(parseRepo('sadeceisim'), null);
});

test('Base64 UTF-8 gidiş-dönüş (Türkçe karakterler)', () => {
  const s = JSON.stringify({ ad: 'Gün 1 – Ön (Ağır) şçöğüİı', n: 72.5 });
  assert.equal(fromBase64(toBase64(s)), s);
  assert.equal(toBase64('abc'), 'YWJj');
});
