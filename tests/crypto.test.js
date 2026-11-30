import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveKey, encryptJSON, decryptJSON, isEnvelope, randomSalt } from '../js/crypto.js';

const ITER = 100000; // izin verilen en düşük değer

test('Şifrele / çöz gidiş-dönüş (Türkçe dahil)', async () => {
  const salt = randomSalt();
  const key = await deriveKey('güçlü şifre', salt, ITER);
  const obj = { ad: 'Gün 1 – Ön (Ağır)', kg: 72.5, list: [1, 2, 3] };
  const env = await encryptJSON(obj, key, salt, ITER);
  assert.ok(isEnvelope(env));
  assert.ok(!env.ct.includes('72.5'));
  assert.deepEqual(await decryptJSON(env, { key }), obj);
  assert.deepEqual(await decryptJSON(env, { password: 'güçlü şifre' }), obj);
});

test('Yanlış şifre reddedilir', async () => {
  const salt = randomSalt();
  const env = await encryptJSON({ a: 1 }, await deriveKey('dogru', salt, ITER), salt, ITER);
  await assert.rejects(decryptJSON(env, { password: 'yanlis' }), /Şifre yanlış/);
});

test('Her şifrelemede farklı IV / şifreli metin', async () => {
  const salt = randomSalt();
  const key = await deriveKey('x', salt, ITER);
  const a = await encryptJSON({ a: 1 }, key, salt, ITER);
  const b = await encryptJSON({ a: 1 }, key, salt, ITER);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
  assert.equal(isEnvelope({ sessions: [] }), false);
});

test('Zarftaki tur sayısı sınırlı (zayıflatma / kilitleme saldırısı)', async () => {
  const salt = randomSalt();
  const env = await encryptJSON({ a: 1 }, await deriveKey('x', salt, ITER), salt, ITER);
  await assert.rejects(decryptJSON({ ...env, iter: 1 }, { password: 'x' }), /geçersiz parametre/);
  await assert.rejects(decryptJSON({ ...env, iter: 1e9 }, { password: 'x' }), /geçersiz parametre/);
});
