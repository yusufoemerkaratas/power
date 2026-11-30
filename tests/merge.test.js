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

test('Devam eden antrenman yerel kalır; uzak veri yoksa yerel aynen döner', () => {
  const local = base({ draft: { x: 1 }, updatedAt: 1 });
  assert.deepEqual(mergeData(local, base({ updatedAt: 5, sessions: [{ id: 9 }] })).draft, { x: 1 });
  assert.equal(mergeData(local, null), local);
});

test('İçerik karşılaştırma updatedAt ve draft\'ı yok sayar', () => {
  assert.ok(sameContent(base({ updatedAt: 1 }), base({ updatedAt: 2, draft: { y: 1 } })));
  assert.ok(!sameContent(base(), base({ sessions: [{ id: 1 }] })));
});
