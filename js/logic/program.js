// Program yapılandırmasının doğrulanması (program.json veya kullanıcının düzenlediği kopya).

const TYPES = ['main', 'double', 'light'];
const LIFTS = ['squat', 'bench', 'deadlift'];
const EQUIP = ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight'];

/** Hata listesi döndürür (boşsa geçerli). */
export function validateProgram(p) {
  const errs = [];
  if (!p || typeof p !== 'object') return ['Program bir JSON nesnesi olmalı.'];
  if (!Array.isArray(p.days) || p.days.length === 0) return ['"days" boş olmayan bir dizi olmalı.'];
  p.days.forEach((d, i) => {
    const where = `Gün ${i + 1}`;
    if (!d.name) errs.push(`${where}: "name" eksik.`);
    if (!Array.isArray(d.exercises) || !d.exercises.length) { errs.push(`${where}: "exercises" boş.`); return; }
    d.exercises.forEach((ex, j) => {
      const w = `${where}, hareket ${j + 1}${ex?.name ? ` (${ex.name})` : ''}`;
      if (!ex.id || !/^[a-z0-9_]+$/.test(ex.id)) errs.push(`${w}: "id" küçük harf/rakam/_ olmalı.`);
      if (!ex.name) errs.push(`${w}: "name" eksik.`);
      if (!TYPES.includes(ex.type)) errs.push(`${w}: "type" ${TYPES.join('/')} olmalı.`);
      if (ex.equipment && !EQUIP.includes(ex.equipment)) errs.push(`${w}: "equipment" ${EQUIP.join('/')} olmalı.`);
      if (ex.type === 'main') {
        if (!LIFTS.includes(ex.lift)) errs.push(`${w}: ana hareketin "lift" alanı ${LIFTS.join('/')} olmalı.`);
      } else if (TYPES.includes(ex.type)) {
        if (!(ex.sets >= 1)) errs.push(`${w}: "sets" ≥ 1 olmalı.`);
        if (!(ex.repMin >= 1) || !(ex.repMax >= ex.repMin)) errs.push(`${w}: "repMin"/"repMax" geçersiz.`);
        if (ex.rpe && !(Array.isArray(ex.rpe) && ex.rpe.length === 2 && ex.rpe[0] <= ex.rpe[1])) errs.push(`${w}: "rpe" [alt, üst] olmalı.`);
        if (ex.relativeTo && (!LIFTS.includes(ex.relativeTo.lift) || !(ex.relativeTo.pct > 0 && ex.relativeTo.pct <= 1))) errs.push(`${w}: "relativeTo" {lift: squat/bench/deadlift, pct: 0–1} olmalı.`);
        if (ex.from && (!LIFTS.includes(ex.from.lift) || !(ex.from.factor > 0 && ex.from.factor <= 1.5))) errs.push(`${w}: "from" {lift: squat/bench/deadlift, factor: 0–1,5} olmalı.`);
      }
    });
  });
  return errs;
}

/** Programdaki tüm benzersiz hareketler (id'ye göre ilk görülen). */
export function uniqueExercises(p) {
  const seen = new Map();
  for (const d of p.days) for (const ex of d.exercises) if (!seen.has(ex.id)) seen.set(ex.id, ex);
  return [...seen.values()];
}
