// İlerleme kuralları. Tüm fonksiyonlar saftır: girdi alır, yeni durum + gerekçe döndürür.
// Arayüz ve depolama bu modülü bilmez; bu modül de onları bilmez.

import { e1rm, percentOf1RM, weightFor } from './rpe.js';
import { roundDown, round2, fmtKg, fmtDelta } from './rounding.js';

// ---------------------------------------------------------------------------
// Varsayılan ayarlar
// ---------------------------------------------------------------------------

export const DEFAULT_SETTINGS = {
  barbellStep: 2.5,        // halter yuvarlama adımı (kg)
  benchMicroplates: false, // bench için 1,25 kg adım (küçük plaka varsa)
  dumbbellStep: 2,         // dumbbell adımı (tek dumbbell, kg)
  machineStep: 5,          // makine adımı
  cableStep: 2.5,          // kablo adımı
  backoffDrop: 0.10,       // geri set düşüşü (top set'e göre)
  backoffDropHigh: 0.125,  // son geri set RPE ≥ 9 geldiyse
  elbowLimit: 3,           // bu değerin ÜSTÜNDE dirsek ağrısı → artış yok
};

// ---------------------------------------------------------------------------
// Blok yapısı (9 haftalık döngü)
// ---------------------------------------------------------------------------

const BLOCKS = {
  // backoffTarget: geri setlerin "dinç" RPE hedefi. Setler arası yorgunlukla son set ~1–1,5 RPE
  // daha zor gelir, böylece son geri set bloğun sınırına (A1 ≤7, A2 ≤8, B 7–8) oturur.
  A1: { key: 'A1', label: '5 tekrar · RPE 7', topReps: 5, topRepsMin: 4, topRpe: 7, backoffSets: 3, backoffReps: 5, backoffTarget: 6, backoffRpe: '≤7' },
  A2: { key: 'A2', label: '5 tekrar · RPE 8', topReps: 5, topRepsMin: 4, topRpe: 8, backoffSets: 3, backoffReps: 5, backoffTarget: 6.5, backoffRpe: '≤8' },
  B:  { key: 'B',  label: '3 tekrar · RPE 8', topReps: 3, topRepsMin: 2, topRpe: 8, backoffSets: 3, backoffReps: 4, backoffTarget: 6.5, backoffRpe: '7–8' },
  D:  { key: 'D',  label: 'Hafif hafta', deload: true, sets: 2, reps: 4, rpe: 6 },
};

/** Haftaya (1–9) göre blok parametreleri. */
export function blockFor(week) {
  if (week <= 2) return BLOCKS.A1;
  if (week <= 4) return BLOCKS.A2;
  if (week <= 8) return BLOCKS.B;
  return BLOCKS.D;
}

/** Sıradaki blok başlangıcı (durma sinyalinde "sonraki bloğa geç" için). */
export function nextBlockStart(week) {
  if (week <= 2) return 3;
  if (week <= 4) return 5;
  return 9;
}

export const CYCLE_WEEKS = 9;
export const DAYS_PER_WEEK = 4;

/** Sıradaki pozisyon (takvime değil sıraya göre). */
export function advancePosition(pos, daysPerWeek = DAYS_PER_WEEK) {
  let { cycle, week, day } = pos;
  day += 1;
  if (day >= daysPerWeek) { day = 0; week += 1; }
  if (week > CYCLE_WEEKS) { week = 1; cycle += 1; }
  return { cycle, week, day };
}

export function nextWeek(week) {
  return week >= CYCLE_WEEKS ? 1 : week + 1;
}

// ---------------------------------------------------------------------------
// Artış / adım
// ---------------------------------------------------------------------------

/** Ana hareket için yuvarlama adımı. */
export function mainStep(lift, s) {
  if (lift === 'bench' && s.benchMicroplates) return 1.25;
  return s.barbellStep;
}

/** Ana hareket artışları (spesifikasyon tablosu). */
export function mainIncrements(lift, s) {
  if (lift === 'bench') {
    return { big: 2.5, normal: s.benchMicroplates ? 1.25 : 2.5 };
  }
  return { big: 5, normal: 2.5 };
}

/** Yardımcı hareket adımı: hareket bazlı ayar > hareket tanımı > ekipman varsayılanı. */
export function exerciseStep(ex, s, overrides = {}) {
  if (overrides[ex.id] > 0) return Number(overrides[ex.id]);
  if (ex.increment > 0) return ex.increment;
  switch (ex.equipment) {
    case 'barbell': return ex.lift === 'bench' && s.benchMicroplates ? 1.25 : s.barbellStep;
    case 'dumbbell': return s.dumbbellStep;
    case 'cable': return s.cableStep;
    case 'bodyweight': return 0;
    default: return s.machineStep;
  }
}

// ---------------------------------------------------------------------------
// Ana hareketler (squat / bench / deadlift — ağır günler)
// ---------------------------------------------------------------------------

/** 5RM'den başlangıç durumu: 5RM = 5 tekrar @ RPE 10 kabul edilir. */
/**
 * Başlangıç durumu. fiveRm: 5 tekrar yapılabilen ağırlık; rir: o 5 tekrardan sonra
 * kaç tekrar daha yapılabilirdi (0 = tükeniş, 2 = "rahat"). RPE = 10 − rir.
 */
export function initMainState(fiveRm, rir = 0) {
  const r = Math.min(4, Math.max(0, Number(rir) || 0));
  const one = e1rm(fiveRm, 5, 10 - r);
  return { lastE1rm: one ? round2(one) : null, forWeek: null, weight: null, stallCount: 0, backoffDrop: null, reason: null };
}

/**
 * Başlangıç ağırlığı düzeltilince: e1RM yeni değere çekilir (yapılmış antrenmanlardan
 * gelen daha yüksek e1RM varsa o korunur) ve bu haftanın ağırlığı e1RM'den yeniden hesaplanır.
 */
export function recalibrateMain(state, fiveRm, rir = 0) {
  const fresh = initMainState(fiveRm, rir);
  if (!state) return fresh;
  return { ...state, lastE1rm: Math.max(state.lastE1rm || 0, fresh.lastE1rm || 0), forWeek: null, weight: null, stallCount: 0, reason: null };
}

/**
 * Yarım RPE kuralı (belgelenmiş): fark = gerçek RPE − hedef RPE.
 *   fark ≤ −1       → büyük artış
 *   −0,5 ≤ fark ≤ 0 → normal artış (yarım puan düşük = hedefte sayılır)
 *   fark ≥ +0,5     → aynı ağırlık (yarım puan yüksek = 1 yüksek sayılır)
 *   RPE 10 / form bozuldu → %5 düşür
 * Yani yarım puanlar her zaman daha az artış yönüne yuvarlanır (kalori açığında güvenli taraf).
 */
export function classifyTopSet({ reps, rpe, formBreak }, block) {
  if (formBreak) return 'drop';
  if (rpe >= 10) return 'drop';
  if (reps < block.topReps) return 'missed';
  const diff = rpe - block.topRpe;
  if (diff <= -1) return 'big';
  if (diff <= 0) return 'normal';
  return 'hold';
}

/**
 * Haftalık ana hareket planı.
 * - Blok parametreleri, durumun hesaplandığı haftayla aynıysa: kayıtlı ağırlık.
 * - Değilse (blok geçişi, yeni döngü, ilk hafta, manuel hafta atlama): e1RM'den hesap.
 * Dönen: { deload, sets: [{kind, weight, reps, rpe}], topWeight, reason, block }
 */
export function planMain(lift, state, week, s) {
  const block = blockFor(week);
  const step = mainStep(lift, s);
  const one = state?.lastE1rm;

  if (block.deload) {
    const w = one ? roundDown(weightFor(one, block.reps, block.rpe), step) : null;
    const pct = percentOf1RM(block.reps, block.rpe);
    return {
      block, deload: true, topWeight: w,
      sets: Array.from({ length: block.sets }, () => ({ kind: 'work', weight: w, reps: block.reps, rpe: block.rpe })),
      reason: one
        ? `Hafif hafta: e1RM ~${fmtKg(one)} kg × %${fmtKg(pct * 100)} (${block.reps} @ RPE ${block.rpe}) → ${fmtKg(w)} kg, set sayısı yarıya.`
        : 'Hafif hafta. Başlangıç ağırlığı yok.',
    };
  }

  let top;
  let reason;
  const sameBlock = state?.forWeek != null && blockFor(state.forWeek).key === block.key && state.weight > 0;
  if (sameBlock) {
    top = state.weight;
    reason = state.reason;
  } else if (one) {
    const pct = percentOf1RM(block.topReps, block.topRpe);
    top = roundDown(one * pct, step);
    const why = state?.forWeek == null ? 'Başlangıç' : 'Blok değişimi';
    reason = `${why}: e1RM ~${fmtKg(one)} kg × %${fmtKg(pct * 100)} (${block.topReps} @ RPE ${block.topRpe}) → ${fmtKg(top)} kg.`;
    // Tekrar sayısı aynı kalıp sadece hedef RPE yükseliyorsa (H2 → H3), önceki haftanın
    // kural tabanlı kararının altına düşme (aşağı yuvarlama bunu yapabiliyor).
    const prevBlock = state?.forWeek != null ? blockFor(state.forWeek) : null;
    if (prevBlock && !prevBlock.deload && prevBlock.topReps === block.topReps && block.topRpe >= prevBlock.topRpe && state.weight > top) {
      top = state.weight;
      reason = `${state.reason} Hedef RPE ${prevBlock.topRpe} → ${block.topRpe} yükseldi; e1RM hesabı daha düşük çıktığı için bu ağırlık korundu.`;
    }
  } else {
    top = null;
    reason = 'Başlangıç ağırlığı (5RM) girilmedi.';
  }

  const drop = backoffDropFor(block, !!state?.backoffHard);
  const back = top ? roundDown(top * (1 - drop), step) : null;
  const sets = [{ kind: 'top', weight: top, reps: block.topReps, rpe: block.topRpe }];
  for (let i = 0; i < block.backoffSets; i++) sets.push({ kind: 'backoff', weight: back, reps: block.backoffReps, rpe: null });
  return { block, deload: false, topWeight: top, backoffDrop: drop, sets, reason };
}

/**
 * Geri set düşüş oranı (top set'e göre), RPE tablosundan:
 *   oran = %1RM(geri tekrar @ geri RPE) / %1RM(top tekrar @ top RPE)
 * A1: 5@6 / 5@7 → ~%3 · A2: 5@6,5 / 5@8 → ~%4,6 · B: 4@6,5 / 3@8 → ~%7,4
 * Önceki hafta son geri set RPE ≥ 9 geldiyse (hard) ek %5 düşüş.
 */
export function backoffDropFor(block, hard = false) {
  const ratio = percentOf1RM(block.backoffReps, block.backoffTarget) / percentOf1RM(block.topReps, block.topRpe);
  return 1 - Math.min(1, ratio) * (hard ? 0.95 : 1);
}

/** Geri set ağırlığı (antrenman sırasında top set değişirse canlı hesap için). */
export function backoffWeight(lift, topWeight, drop, s) {
  return roundDown(topWeight * (1 - drop), mainStep(lift, s));
}

/**
 * Canlı geri set: top set yapılıp RPE girilince, o günün gerçek e1RM'inden hesaplanır.
 * Kötü günde geri setler kendiliğinden hafifler, iyi günde ağırlaşır. Top set'i geçemez.
 */
export function backoffFromTop(lift, top, week, hard, s) {
  const block = blockFor(week);
  if (block.deload || !top || !(top.weight > 0) || !(top.reps > 0) || top.rpe == null) return null;
  const one = e1rm(top.weight, top.reps, top.formBreak ? 10 : top.rpe);
  if (!one) return null;
  const w = one * percentOf1RM(block.backoffReps, block.backoffTarget) * (hard ? 0.95 : 1);
  return roundDown(Math.min(w, top.weight), mainStep(lift, s));
}

/**
 * Antrenman sonrası ana hareket ilerlemesi.
 * perf: { top: {weight, reps, rpe, formBreak}, backoffs: [{weight, reps, rpe}], elbowPain }
 * Dönen: { state, summary, stalled }
 */
export function progressMain(lift, state, week, perf, s) {
  const block = blockFor(week);
  const prev = state || {};

  if (block.deload) {
    return { state: { ...prev }, summary: 'Hafif hafta: ilerleme hesaplanmadı. Sonraki döngü e1RM üzerinden başlar.', stalled: false };
  }
  const top = perf?.top;
  if (!top || !(top.weight > 0) || !(top.reps > 0) || top.rpe == null) {
    return { state: { ...prev }, summary: 'Top set (ağırlık, tekrar, RPE) eksik: plan değişmedi.', stalled: false };
  }

  const inc = mainIncrements(lift, s);
  const step = mainStep(lift, s);
  const w = top.weight;
  const cls = classifyTopSet(top, block);
  let next;
  let why;
  const rpeTxt = `Top set ${top.reps} tekrar @ RPE ${fmtKg(top.rpe)}`;
  switch (cls) {
    case 'drop':
      next = roundDown(w * 0.95, step);
      why = top.formBreak ? 'Form bozuldu işaretlendi' : `${rpeTxt} (tükeniş)`;
      why += ` → %5 düşüş`;
      break;
    case 'missed':
      next = w;
      why = `Hedef ${block.topReps} tekrar, ${top.reps} yapıldı → hedefin üstü sayıldı, aynı ağırlık`;
      break;
    case 'big':
      next = w + inc.big;
      why = `${rpeTxt}, hedef ${block.topRpe} → büyük artış`;
      break;
    case 'normal':
      next = w + inc.normal;
      why = `${rpeTxt}, hedef ${block.topRpe} → normal artış`;
      break;
    default:
      next = w;
      why = `${rpeTxt}, hedef ${block.topRpe} → hedefin üstü, aynı ağırlık`;
  }

  const limit = s.elbowLimit ?? 3;
  if (perf.elbowPain > limit && next > w) {
    next = w;
    why += `; dirsek ağrısı ${perf.elbowPain}/10 > ${limit} → artış iptal`;
  }
  next = round2(next);

  // Geri setler: son geri set RPE ≥ 9 geldiyse gelecek hafta ek %5 hafiflet; değilse normale dön.
  const backs = (perf.backoffs || []).filter((b) => b && b.rpe != null);
  const lastBack = backs[backs.length - 1];
  const backoffHard = !!(lastBack && lastBack.rpe >= 9);
  const backNote = backoffHard ? ` Son geri set RPE ${fmtKg(lastBack.rpe)} → gelecek hafta geri setler %5 daha hafif.` : '';

  // e1RM: form bozulduysa RPE 10 kabul edilir.
  const one = e1rm(w, top.reps, top.formBreak ? 10 : top.rpe);

  // Durma sinyali: aynı blok içinde art arda ilerlemeyen hafta sayısı.
  const sameBlockAsPrev = prev.forWeek != null && blockFor(prev.forWeek).key === block.key;
  const stallCount = next <= w ? (sameBlockAsPrev ? (prev.stallCount || 0) : 0) + 1 : 0;

  const summary = `${why} (${fmtDelta(next - w)} kg → ${fmtKg(next)} kg).${backNote}`;
  return {
    state: {
      lastE1rm: one ? round2(one) : prev.lastE1rm ?? null,
      forWeek: week,
      weight: next,
      backoffHard,
      stallCount,
      reason: summary,
    },
    summary,
    stalled: stallCount >= 2,
  };
}

// ---------------------------------------------------------------------------
// Çift ilerleme (hacim günü varyasyonları + yardımcı hareketler)
// ---------------------------------------------------------------------------

/** Deload haftasında set sayısı yarıya (yukarı yuvarlanır). */
export function setsForWeek(ex, week) {
  return blockFor(week).deload ? Math.ceil(ex.sets / 2) : ex.sets;
}

/** Plan: { sets: [{kind:'work', weight, reps, rpe}], reason } */
export function planDouble(ex, state, week) {
  const n = setsForWeek(ex, week);
  const weight = state?.weight ?? null;
  const reps = state?.targetReps ?? ex.repMin;
  const rpe = ex.rpe ? ex.rpe[1] : null;
  // Aralıklı hareketlerde sonraki setler yorgunlukla ~1 tekrar az (alt sınırın altına inmez);
  // karar ilk sete göre verildiği için bu son setleri tükenişe zorlamaz.
  const fixed = ex.repMin === ex.repMax || ex.type === 'light';
  const sets = Array.from({ length: n }, (_, k) => ({ kind: 'work', weight, reps: fixed ? reps : Math.max(ex.repMin, reps - k), rpe }));
  let reason = state?.reason || (weight == null ? 'İlk kez: ağırlığı sen gir, sonraki hafta hesaplanır.' : '');
  if (blockFor(week).deload) reason = `Hafif hafta: set sayısı yarıya (${n}), ağırlık aynı.`;
  return { sets, reason };
}

/**
 * Çift ilerleme. Karar İLK sete göre verilir (dinç set = gerçek güç göstergesi).
 *
 * Neden son set değil: aynı ağırlıkla art arda setlerde yorgunluk birikir (set başına ~1 tekrar
 * kayıp tipiktir), son set hep en zorudur. "Son set de üst sınırda ve RPE ≤ 8" koşulu pratikte
 * hiç sağlanmıyor ve hareket aylarca aynı ağırlıkta kilitleniyordu (simülasyonla ölçüldü).
 *
 * - Aralıklı (örn. 8–12 @ RPE 8):
 *   · İlk set üst sınıra ulaştı ve en az 1 tekrar yedekte kaldı (RPE ≤ 9; "8–9" hedeflerde ≤ 9,5)
 *     VE hiçbir set alt sınırın altına düşmedi → ağırlığı artır, hedef alt sınır.
 *     (Üst sınırda RPE ≤ 8 şartı, kalori açığında ~%10 güç kazancı gerektirip hareketi aylarca
 *     kilitliyordu. Üst sınırda RPE 9 iken bir adım artış, yeni ağırlıkta aralığın içine düşer.)
 *   · İlk set alt sınırın altında kaldı → bir adım azalt.
 *   · Aksi halde aynı ağırlık; tekrar hedefi ilk setin KAPASİTESİNDEN:
 *       kapasite = tekrar + kalan tekrar (10 − RPE);  hedef = kapasite − (10 − hedef RPE) + 1
 *     (en fazla +2, aralık içinde). Zor geldiyse hedef düşer, kolaysa artar; tükenişe zorlamaz.
 * - Sabit tekrarlı (örn. 3 × 5): tüm setlerde hedef tekrar yapıldı VE ilk set RPE ≤ hedef → artır;
 *   ilk set hedefin üstü → aynı; tükeniş → bir adım azalt (ana hareketlerle tutarlı).
 * - RPE girilmediyse artış yok (güvenli taraf). Dirsek ağrısı eşiğin üstündeyse artış yok.
 * sets: tamamlanan setler [{weight, reps, rpe}]
 */
export function progressDouble(ex, state, week, sets, step, s, elbowPain = 0) {
  const prev = state || {};
  const done = (sets || []).filter((x) => x && x.weight >= 0 && x.reps > 0 && x.weight != null);
  if (!done.length) return { state: { ...prev }, summary: 'Set girilmedi: plan değişmedi.' };
  if (blockFor(week).deload) return { state: { ...prev }, summary: 'Hafif hafta: ilerleme hesaplanmadı.' };
  if (ex.type === 'light') {
    const w = done[done.length - 1].weight;
    return { state: { weight: w, targetReps: ex.repMax, reason: 'Hafif, yavaş tekrarlar. İlerleme zorunlu değil.' }, summary: 'Aynı ağırlık (ilerleme zorunlu değil).' };
  }

  const first = done[0];
  const w = first.weight;
  const fixed = ex.repMin === ex.repMax;
  const rpeLow = ex.rpe ? ex.rpe[0] : 8;
  const rpeHigh = ex.rpe ? ex.rpe[1] : 8;
  const firstTxt = `ilk set ${first.reps} tekrar${first.rpe != null ? ` @ RPE ${fmtKg(first.rpe)}` : ''}`;
  const noCollapse = done.every((x) => x.reps >= ex.repMin);
  let next = w;
  let targetReps;
  let why;

  if (fixed) {
    targetReps = ex.repMin;
    if (!noCollapse) why = `Hedef ${ex.repMin} tekrar tüm setlerde tutmadı → aynı ağırlık`;
    else if (first.rpe == null) why = 'RPE girilmedi → aynı ağırlık';
    else if (first.rpe >= 10) { next = Math.max(0, w - step); why = `${cap(firstTxt)} (tükeniş) → bir adım azalt`; }
    else if (first.rpe <= rpeLow) { next = w + step; why = `${cap(firstTxt)}, hedef RPE ${rpeLow} → artış`; }
    else why = `${cap(firstTxt)}, hedef RPE ${rpeLow} üstünde → aynı ağırlık`;
  } else if (first.rpe == null) {
    targetReps = Math.min(ex.repMax, Math.max(ex.repMin, first.reps));
    why = 'RPE girilmedi → aynı ağırlık';
  } else if (first.reps >= ex.repMax && first.rpe <= Math.min(9.5, rpeHigh + 1) && noCollapse) {
    next = w + step;
    targetReps = ex.repMin;
    why = `${cap(firstTxt)} (üst sınır) → artış, hedef ${ex.repMin} tekrar`;
  } else if (first.reps >= ex.repMax) {
    targetReps = noCollapse ? Math.max(ex.repMin, ex.repMax - 1) : ex.repMax;
    why = noCollapse
      ? `${cap(firstTxt)}: üst sınır ama tükenişe yakın → aynı ağırlık, hedef ${targetReps} tekrar`
      : `${cap(firstTxt)} ama sonraki setler ${ex.repMin} tekrarın altına düştü → aynı ağırlık`;
  } else if (first.reps < ex.repMin && step > 0) {
    next = Math.max(0, w - step);
    targetReps = ex.repMin;
    why = `${cap(firstTxt)}, aralığın (${ex.repMin}–${ex.repMax}) altında → bir adım azalt`;
  } else {
    const capacity = first.reps + (10 - first.rpe);
    // Hedefte veya altındaysa +1 ilerleme; zaten hedefin üstündeyse ilerleme ekleme
    const ideal = Math.min(first.reps + 2, capacity - (10 - rpeHigh) + (first.rpe <= rpeHigh ? 1 : 0));
    targetReps = Math.min(ex.repMax, Math.max(ex.repMin, Math.round(ideal)));
    const d = targetReps - first.reps;
    why = `${cap(firstTxt)} → aynı ağırlık, hedef ${targetReps} tekrar${d >= 2 ? ' (kolay geldi)' : d < 0 ? ' (zor geldi)' : ''}`;
  }

  const limit = s.elbowLimit ?? 3;
  // Dirsek ağrısı: ne ağırlık ne tekrar artar (toplam yük artmasın)
  if (elbowPain > limit && (next > w || (!fixed && targetReps > first.reps))) {
    next = Math.min(next, w);
    if (!fixed) targetReps = Math.max(ex.repMin, Math.min(first.reps, ex.repMax));
    why += `; dirsek ağrısı ${elbowPain}/10 > ${limit} → artış iptal`;
  }
  next = round2(next);
  const summary = `${why} (${fmtDelta(next - w)} kg → ${fmtKg(next)} kg).`;
  return { state: { weight: next, targetReps, reason: summary }, summary };
}

function cap(t) {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// ---------------------------------------------------------------------------
// Geçmiş için yardımcı
// ---------------------------------------------------------------------------

/** Setler içindeki en yüksek e1RM (RPE'si olan, 1–12 tekrar). */
export function bestE1rm(sets) {
  let best = null;
  for (const x of sets || []) {
    if (!x || x.rpe == null) continue;
    const v = e1rm(x.weight, x.reps, x.formBreak ? 10 : x.rpe);
    if (v && (best == null || v > best)) best = v;
  }
  return best == null ? null : round2(best);
}
