import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeData, sameContent } from '../js/logic/merge.js';

const base = (o) => ({ settings: { a: 1 }, position: { cycle: 1, week: 1, day: 0 }, exState: {}, sessions: [], bodyweight: [], draft: null, updatedAt: 0, ...o });

test('Telefonda yapılan antrenman bilgisayara gelir', () => {
  const pc = base({ updatedAt: 100, sessions: [{ id: 1 }] });
  const phone = base({ updatedAt: 200, sessions: [{ id: 1 }, { id: 2 }], position: { cycle: 1, week: 1, day: 2 }, exState: { squat: { weight: 80 } } });
  const m = mergeData(pc, phone);
  assert.deepEqual(m.sessions.map((s) => s.id), [1, 2]);
  assert.deepEqual(m.position, { cycle: 1, week: 1, day: 2 });
  assert.equal(m.exState.squat.weight, 80);
  assert.equal(m.updatedAt, 200);
});

test('Bilgisayarda girilen tartı, telefonun antrenmanını silmez', () => {
  const phone = base({ updatedAt: 100, sessions: [{ id: 1 }, { id: 2 }], exState: { squat: { weight: 80 } } });
  const pcStale = base({ updatedAt: 300, sessions: [{ id: 1 }], bodyweight: [{ date: '2026-12-01', kg: 85 }] });
  const m = mergeData(pcStale, phone);
  assert.deepEqual(m.sessions.map((s) => s.id), [1, 2]);
  assert.equal(m.exState.squat.weight, 80); // en son antrenmanı içeren taraf
  assert.deepEqual(m.bodyweight, [{ date: '2026-12-01', kg: 85 }]);
});

test('Aynı gün iki tartı: daha yeni kaydedilen kazanır', () => {
  const a = base({ updatedAt: 100, bodyweight: [{ date: '2026-12-01', kg: 85 }, { date: '2026-12-02', kg: 84.8 }] });
  const b = base({ updatedAt: 200, bodyweight: [{ date: '2026-12-01', kg: 84.6 }] });
  assert.deepEqual(mergeData(a, b).bodyweight, [{ date: '2026-12-01', kg: 84.6 }, { date: '2026-12-02', kg: 84.8 }]);
});

test('Yarım antrenman: daha yeni olan taraf kazanır; bitirilen antrenman geri gelmez', () => {
  const local = base({ draft: { x: 1 }, draftAt: 10, updatedAt: 1 });
  // Telefonun verisi silindi (taslak yok, damga yok) → GitHub'daki yarım antrenman geri gelir
  assert.deepEqual(mergeData(base({ updatedAt: 0 }), local).draft, { x: 1 });
  // Uzakta taslak yok ama damgası eski → yerel taslak kalır
  assert.deepEqual(mergeData(local, base({ updatedAt: 5, draftAt: 5, sessions: [{ id: 9 }] })).draft, { x: 1 });
  // Başka cihazda bitirildi (draft null, daha yeni damga) → taslak geri gelmez
  assert.equal(mergeData(local, base({ draft: null, draftAt: 20 })).draft, null);
  assert.equal(mergeData(local, null), local);
});

test('İçerik karşılaştırma updatedAt ve draft\'ı yok sayar', () => {
  assert.ok(sameContent(base({ updatedAt: 1 }), base({ updatedAt: 2, lastUndo: { y: 1 } })));
  assert.ok(!sameContent(base({}), base({ draft: { y: 1 } }))); // yarım antrenman da yedeklenmeli
  assert.ok(!sameContent(base(), base({ sessions: [{ id: 1 }] })));
});

// --- Denetimde bulunan senaryolar ------------------------------------------------------------
import { stamp, maxStamp } from '../js/logic/merge.js';

test('Geri alınan antrenman diğer taraftan geri gelmez; ilerleme geri alınan taraftan', () => {
  const remote = base({ updatedAt: 100, sessions: [{ id: 1 }, { id: 2 }], exState: { sq: { weight: 105 } }, progressAt: 100, position: { cycle: 1, week: 1, day: 2 } });
  const local = base({ updatedAt: 200, sessions: [{ id: 1 }], tombstones: { sessions: { 2: 200 }, bodyweight: {} }, exState: { sq: { weight: 100 } }, progressAt: 200, position: { cycle: 1, week: 1, day: 1 } });
  const m = mergeData(local, remote);
  assert.deepEqual(m.sessions.map((s) => s.id), [1]);
  assert.equal(m.exState.sq.weight, 100);
  assert.equal(m.position.day, 1);
  // Ters yönde de (diğer cihaz bu birleşimi alınca) silinmiş kalır
  assert.deepEqual(mergeData(remote, m).sessions.map((s) => s.id), [1]);
});

test('Silinen tartı geri gelmez; sonradan aynı güne yeni tartı girilirse görünür', () => {
  const remote = base({ updatedAt: 100, bodyweight: [{ date: '2026-12-01', kg: 58, at: 100 }] });
  const local = base({ updatedAt: 150, bodyweight: [], tombstones: { sessions: {}, bodyweight: { '2026-12-01': 150 } } });
  assert.deepEqual(mergeData(local, remote).bodyweight, []);
  const later = base({ updatedAt: 300, bodyweight: [{ date: '2026-12-01', kg: 85, at: 300 }] });
  assert.deepEqual(mergeData(local, later).bodyweight, [{ date: '2026-12-01', kg: 85, at: 300 }]);
});

test('Bir cihazdaki ayar değişikliği diğerinin antrenmanıyla ezilmez', () => {
  const B = base({ updatedAt: 100, settings: { restMain: 180 }, settingsAt: 100, sessions: [{ id: 1 }] });
  const A = base({ updatedAt: 200, settings: { restMain: 240 }, settingsAt: 50, sessions: [{ id: 1 }, { id: 2 }], progressAt: 200, exState: { x: 1 } });
  const m = mergeData(A, B);
  assert.equal(m.settings.restMain, 180);
  assert.deepEqual(m.exState, { x: 1 });
  assert.deepEqual(m.sessions.map((s) => s.id), [1, 2]);
});

test('Aynı gün tartı düzeltmesi: kaydın kendi zamanı belirler (taslak dokunuşları değil)', () => {
  const A = base({ updatedAt: 999, bodyweight: [{ date: '2026-12-01', kg: 84, at: 100 }] });
  const B = base({ updatedAt: 200, bodyweight: [{ date: '2026-12-01', kg: 84.5, at: 200 }] });
  assert.equal(mergeData(A, B).bodyweight[0].kg, 84.5);
});

test('Monoton damga: cihaz saati geride olsa da sıra korunur', () => {
  const d = base({ updatedAt: 5000, settingsAt: 6000 });
  assert.equal(maxStamp(d), 6000);
  assert.equal(stamp(d, 1000), 6001);
  assert.equal(stamp(d, 9000), 9000);
});

test('İçerik karşılaştırması alan sırasından bağımsız', () => {
  assert.ok(sameContent({ a: 1, b: { x: 1, y: 2 } }, { b: { y: 2, x: 1 }, a: 1 }));
});

test('İlerleme hareket başına birleşir: eski cihaz diğerinin hareketlerini ezemez', () => {
  const phone = base({ progressAt: 100, exState: { deadlift: { weight: 140, at: 100 }, cs_row: { weight: 60, at: 90 }, pulldown: { weight: 55, at: 90 } } });
  // Bilgisayar eski: row/pulldown yok, deadlift'i daha yeni damgayla (ör. açılışta düzeltme) yazdı
  const pc = base({ progressAt: 200, exState: { deadlift: { weight: 135, at: 200 } } });
  const m = mergeData(phone, pc);
  assert.equal(m.exState.cs_row.weight, 60);
  assert.equal(m.exState.pulldown.weight, 55);
  assert.equal(m.exState.deadlift.weight, 135); // en son güncellenen
  assert.deepEqual(mergeData(pc, phone).exState, m.exState);
});
