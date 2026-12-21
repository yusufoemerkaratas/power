// İlerleme kuralları. Tüm fonksiyonlar saftır: girdi alır, yeni durum + gerekçe döndürür.
// Arayüz ve depolama bu modülü bilmez; bu modül de onları bilmez.

import { e1rm, percentOf1RM, weightFor } from './rpe.js';
import { roundDown, round2, fmtKg, fmtDelta } from './rounding.js';

// ---------------------------------------------------------------------------
// Varsayılan ayarlar
// ---------------------------------------------------------------------------

export const DEFAULT_SETTINGS = {
  barbellStep: 2.5,        // halter adımı (kg) = 2 × salondaki en küçük plaka (1,25 kg plaka → 2,5)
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
  // 1–2. hafta: başta "3 kalsın" (temkinli alıştırma) idi; gücü belli, deneyimli biri için gereksiz yavaştı
  // → 3–4. hafta ile aynı yoğunluk (2 kalsın). Ağırlık her hafta RPE kuralıyla artar.
  A1: { key: 'A1', label: '5 tekrar · 2 tekrar kalsın', topReps: 5, topRepsMin: 4, topRpe: 8, backoffSets: 3, backoffReps: 5, backoffTarget: 6.5, backoffRpe: '≤8', backoffLeft: 'en az 2' },
  A2: { key: 'A2', label: '5 tekrar · 2 tekrar kalsın', topReps: 5, topRepsMin: 4, topRpe: 8, backoffSets: 3, backoffReps: 5, backoffTarget: 6.5, backoffRpe: '≤8', backoffLeft: 'en az 2' },
  // 5–8. hafta top set 4 tekrar (3 değil): yarışma hedefi yok, 1RM'e özgü pratiğin ek faydası düşük; eklem yükü daha az
  B:  { key: 'B',  label: '4 tekrar · 2 tekrar kalsın', topReps: 4, topRepsMin: 3, topRpe: 8, backoffSets: 3, backoffReps: 4, backoffTarget: 6.5, backoffRpe: '7–8', backoffLeft: '2–3' },
  // Hafif hafta: tahmini maksimumun %72'si (≈ 4+ tekrar yedek), set sayısı yarıya — gerçekten hafif olsun
  D:  { key: 'D',  label: 'Hafif hafta', deload: true, sets: 2, reps: 4, rpe: 6, pct: 0.72 },
};

/** İki haftanın top set hedefi aynı mı (aynıysa blok geçişi sayılmaz: kural tabanlı ağırlık sürer). */
export function sameParams(a, b) {
  return !!a && !!b && !a.deload && !b.deload && a.topReps === b.topReps && a.topRpe === b.topRpe;
}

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
  return s.barbellStep > 0 ? s.barbellStep : 2.5;
}

/**
 * Ana hareket artışları. Barın iki yanına plaka takıldığı için en küçük artış = 2 × en küçük plaka
 * (barbellStep); artışlar her zaman bu ızgaraya oturur.
 * Geri dönüş modu (returning): eskiden ulaşılmış güce geri dönerken artışlar 2 katı — daha önce
 * kazanılmış kuvvet ilk kez kazanılandan hızlı geri gelir ("kas hafızası": Staron 1991, Seaborne 2018).
 * RPE kuralı aynen geçerli: zorlanırsa ağırlık yine durur/düşer.
 */
export function mainIncrements(lift, s, returning = false) {
  const base = lift === 'bench' ? { big: 2.5, normal: 2.5 } : { big: 5, normal: 2.5 };
  if (!returning) return base;
  return lift === 'bench' ? { big: 5, normal: 2.5 } : { big: 10, normal: 5 };
}

/** Eskiden yapılan en iyi (ağırlık × tekrar, tükenişe yakın) → e1RM; yoksa null. */
export function previousBestE1rm(lift, s) {
  const pb = s?.prevBest?.[lift];
  if (!pb || !(pb.weight > 0)) return null;
  return e1rm(pb.weight, Math.min(12, Math.max(1, Math.round(pb.reps || 1))), 10);
}

/** Geri dönüş: şu anki e1RM eski en iyinin %95'inden düşükse. */
export function isReturning(lift, state, s) {
  const prevBest = previousBestE1rm(lift, s);
  const cur = state?.lastE1rm;
  return !!(prevBest && cur && cur < prevBest * 0.95);
}

/** Yardımcı hareket adımı: hareket bazlı ayar > hareket tanımı > ekipman varsayılanı. */
export function exerciseStep(ex, s, overrides = {}) {
  if (overrides[ex.id] > 0) return Number(overrides[ex.id]);
  if (ex.increment > 0) return ex.increment;
  switch (ex.equipment) {
    case 'barbell': return s.barbellStep;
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
 * Başlangıç ağırlığı düzeltilince (kullanıcı onayıyla): e1RM yeni değere çekilir ve bu haftanın
 * ağırlığı e1RM'den yeniden hesaplanır. Geri set ayarı vb. diğer durum korunur.
 */
/**
 * Varyasyondan (ör. Gün 4 deadlift'i, hacim bench) gelen daha yüksek güç kanıtı ana hareketi günceller.
 * varE1: varyasyonun ana harekete çevrilmiş tahmini maksimumu (e1RM / factor).
 * Ana hareketin tahmini %2'den fazla düşükse: e1RM yükselir; bu haftanın top seti, yeni e1RM'den
 * hesaplanan ağırlıktan düşükse ona çekilir (asla düşürmez). Dönen: { state, changed, note }
 */
export function upliftFromVariation(lift, state, varE1, week, s, label = '') {
  if (!state || !(varE1 > 0) || !(state.lastE1rm > 0) || varE1 <= state.lastE1rm * 1.02) return { state, changed: false };
  const e = round2(varE1);
  const next = { ...state, lastE1rm: e, e1Recent: [...(state.e1Recent || []), e].slice(-3) };
  const block = blockFor(week);
  let note = `${label ? `${label}: ` : ''}tahmini maksimum ~${fmtKg(e)} kg'a yükseldi.`;
  if (!block.deload && state.forWeek != null && sameParams(blockFor(state.forWeek), block) && state.weight > 0) {
    const w = roundDown(e * percentOf1RM(block.topReps, block.topRpe), mainStep(lift, s));
    if (w > state.weight) {
      next.weight = w;
      next.reason = `${note} Bu haftanın top seti buna göre ${fmtKg(w)} kg (${block.topReps} tekrar, ${10 - block.topRpe} tekrar kalsın).`;
      note = next.reason;
    }
  }
  return { state: next, changed: true, note };
}

export function recalibrateMain(state, fiveRm, rir = 0) {
  const fresh = initMainState(fiveRm, rir);
  if (!state) return fresh;
  // Kullanıcı açıkça onayladı: yeni başlangıç değeri geçerli (düşürmek de mümkün olmalı)
  const e = fresh.lastE1rm || state.lastE1rm || 0;
  return { ...state, lastE1rm: e, e1Recent: [e], forWeek: null, weight: null, stallCount: 0, reason: null };
}

/**
 * Top set sınıflandırması. fark = gerçek RPE − hedef RPE.
 *   fark ≤ −1            → büyük artış
 *   −0,5 ≤ fark ≤ 0      → normal artış (yarım puan düşük = hedefte sayılır)
 *   +0,5 ≤ fark ≤ +1     → aynı ağırlık
 *   fark ≥ +1,5          → hafif azalt (−%2,5, en az bir adım): hedefin çok üstünde "zorlanma"
 *   RPE 10 / form bozuldu → %5 düşür
 *   Tekrar: hedefin 1 altı → aynı; 2+ altı → hafif azalt; 2+ fazlası (RPE ≤ hedef+0,5) → büyük artış
 * Yarım puanlar her zaman daha az artış yönüne yuvarlanır (kalori açığında güvenli taraf).
 */
export function classifyTopSet({ reps, rpe, formBreak }, block) {
  if (formBreak) return 'drop';
  if (rpe >= 10) return 'drop';
  const diff = rpe - block.topRpe;
  if (reps <= block.topReps - 2) return 'grind';
  if (reps < block.topReps) return 'missed';
  // Hedeften çok fazla tekrar: kapasite (tekrar + kalan) hedef kapasitesini 2+ aşıyorsa ağırlık hafif
  if (reps >= block.topReps + 2 && reps + (10 - rpe) >= block.topReps + (10 - block.topRpe) + 2) return 'big';
  if (diff <= -1) return 'big';
  if (diff <= 0) return 'normal';
  if (diff <= 1) return 'hold';
  return 'grind';
}

/**
 * e1RM yumuşatma: son değer bir öncekinden %4'ten az farklıysa (normal ilerleme) son değer;
 * daha fazla sapıyorsa (çok iyi/kötü tek bir gün) ikisinin ortalaması.
 */
export function smoothE1rm(list) {
  const xs = (list || []).filter((x) => x > 0).slice(-2);
  if (!xs.length) return null;
  if (xs.length === 1) return round2(xs[0]);
  const [a, b] = xs;
  return round2(Math.abs(b - a) / a <= 0.04 ? b : (a + b) / 2);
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
    const pct = block.pct;
    const w = one ? roundDown(one * pct, step) : null;
    return {
      block, deload: true, topWeight: w,
      sets: Array.from({ length: block.sets }, () => ({ kind: 'work', weight: w, reps: block.reps, rpe: block.rpe })),
      reason: one
        ? `Hafif hafta: tahmini maksimum ~${fmtKg(one)} kg × %${fmtKg(pct * 100)} → ${fmtKg(w)} kg, set sayısı yarıya. Rahat olmalı; toparlanma haftası.`
        : 'Hafif hafta. Başlangıç ağırlığı yok.',
    };
  }

  let top;
  let reason;
  const sameBlock = state?.forWeek != null && sameParams(blockFor(state.forWeek), block) && state.weight > 0;
  if (sameBlock) {
    top = roundDown(state.weight, step); // adım ayarı değiştiyse plaka ızgarasına oturt
    reason = state.reason;
  } else if (one) {
    const pct = percentOf1RM(block.topReps, block.topRpe);
    top = roundDown(one * pct, step);
    const why = state?.forWeek == null ? 'Başlangıç' : 'Blok değişimi';
    reason = `${why}: e1RM ~${fmtKg(one)} kg × %${fmtKg(pct * 100)} (${block.topReps} @ RPE ${block.topRpe}) → ${fmtKg(top)} kg.`;
    // Tekrar sayısı aynı kalıp sadece hedef RPE yükseliyorsa (H2 → H3), önceki haftanın
    // kural tabanlı kararının altına düşme (aşağı yuvarlama bunu yapabiliyor).
    const prevBlock = state?.forWeek != null ? blockFor(state.forWeek) : null;
    // Yalnızca geçen haftanın kararı ARTIŞ ise (zorlanılan bir ağırlığı korumaz)
    const lastIncrease = state.lastTop > 0 && state.weight > state.lastTop;
    if (prevBlock && !prevBlock.deload && prevBlock.topReps === block.topReps && block.topRpe >= prevBlock.topRpe && lastIncrease && state.weight > top) {
      top = roundDown(state.weight, step);
      reason = `${state.reason} Yeni blokta tahmini maksimumdan hesap daha düşük çıktığı için geçen haftanın artışı korundu.`;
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

  const returning = isReturning(lift, prev, s);
  const inc = mainIncrements(lift, s, returning);
  const step = mainStep(lift, s);
  const w = top.weight;
  const cls = classifyTopSet(top, block);
  const up = (amount) => roundDown(w + Math.max(amount, step), step); // her zaman plaka ızgarasında
  const down = (pct) => Math.min(roundDown(w * (1 - pct), step), Math.max(0, roundDown(w - step, step)));
  let next;
  let why;
  const rpeTxt = `Top set ${top.reps} tekrar @ RPE ${fmtKg(top.rpe)}`;
  switch (cls) {
    case 'drop':
      next = down(0.05);
      why = `${top.formBreak ? 'Form bozuldu işaretlendi' : `${rpeTxt} (tükeniş)`} → ~%5 düşüş (aşağı yuvarlanır)`;
      break;
    case 'grind':
      next = down(0.025);
      why = top.reps < block.topReps
        ? `Hedef ${block.topReps} tekrar, ${top.reps} yapıldı → hafif azalt`
        : `${rpeTxt}, hedef ${block.topRpe} → çok zorlandın, hafif azalt`;
      break;
    case 'missed':
      next = w;
      why = `Hedef ${block.topReps} tekrar, ${top.reps} yapıldı → aynı ağırlık`;
      break;
    case 'big':
      next = up(inc.big);
      why = top.reps >= block.topReps + 2
        ? `${rpeTxt}: hedeften ${top.reps - block.topReps} tekrar fazla → büyük artış`
        : `${rpeTxt}, hedef ${block.topRpe} → büyük artış`;
      break;
    case 'normal':
      next = up(inc.normal);
      why = `${rpeTxt}, hedef ${block.topRpe} → normal artış`;
      break;
    default:
      next = w;
      why = `${rpeTxt}, hedef ${block.topRpe} → hedefin biraz üstü, aynı ağırlık`;
  }

  // Dirsek: eşiğin üstünde artış yok; 6+ ise yük de azalır. Bu "durma" sayılmaz.
  const limit = s.elbowLimit ?? 3;
  const pain = Number(perf.elbowPain) || 0;
  let elbowHold = false;
  if (pain > limit && next > w) {
    next = w;
    elbowHold = true;
    why += `; dirsek ağrısı ${pain}/10 > ${limit} → artış iptal`;
  }
  if (pain >= 6 && next >= w) {
    next = down(0.05);
    elbowHold = true;
    why += `; dirsek ağrısı yüksek (${pain}/10) → yük %5 azaltıldı`;
  }
  next = round2(next);

  // Geri setler: son geri set RPE ≥ 9 geldiyse gelecek hafta ek %5 hafiflet; değilse normale dön.
  const backs = (perf.backoffs || []).filter((b) => b && b.rpe != null);
  const lastBack = backs[backs.length - 1];
  const backoffHard = !!(lastBack && lastBack.rpe >= 9);
  const backNote = backoffHard ? ` Son geri set RPE ${fmtKg(lastBack.rpe)} → gelecek hafta geri setler %5 daha hafif.` : '';

  // e1RM: form bozulduysa RPE 10 kabul edilir; son 2 top set'in ortalaması kullanılır.
  const one = e1rm(w, top.reps, top.formBreak ? 10 : top.rpe);
  const e1Recent = one ? [...(prev.e1Recent || (prev.lastE1rm ? [prev.lastE1rm] : [])), round2(one)].slice(-3) : prev.e1Recent;

  // Durma sinyali: aynı blok içinde art arda ilerlemeyen hafta sayısı (dirsek kaynaklı tutma hariç).
  const sameBlockAsPrev = prev.forWeek != null && sameParams(blockFor(prev.forWeek), block);
  const base = sameBlockAsPrev ? (prev.stallCount || 0) : 0;
  const stallCount = elbowHold ? base : next <= w ? base + 1 : 0;

  const retNote = returning && next > w + (lift === 'bench' ? 2.5 : 2.5) ? ' Geri dönüş: eski seviyenin altındasın, artış hızlandırıldı.' : '';
  const summary = `${why} (${fmtDelta(next - w)} kg → ${fmtKg(next)} kg).${retNote}${backNote}`;
  return {
    state: {
      lastE1rm: one ? smoothE1rm(e1Recent) : prev.lastE1rm ?? null,
      e1Recent,
      forWeek: week,
      weight: next,
      lastTop: w,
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
  // Tüm setler aynı hedef tekrarda (yazılan aralığın altına inmez). Yorgunlukla eksik kalırsa
  // kullanıcı gerçekte yaptığını yazar; karar zaten ilk sete göre verilir.
  const sets = Array.from({ length: n }, () => ({ kind: 'work', weight, reps: Math.max(ex.repMin, reps), rpe }));
  let reason = state?.reason || (weight == null ? 'İlk kez: ağırlığı sen gir, sonraki hafta hesaplanır.' : '');
  if (blockFor(week).deload) reason = `Hafif hafta: set sayısı yarıya (${n}), ağırlık aynı.`;
  return { sets, reason };
}

/**
 * Antrenman İÇİNDE: yapılan sete göre sıradaki setin ağırlığı (Helms ve ark. 2018 kuralı).
 * done: {weight, reps, rpe, planReps}, next: {range: [alt, üst] RPE}
 * · RPE hedef aralığın üstündeyse her 0,5 RPE için −%2; altındaysa her 0,5 RPE için +%2.
 * · Tekrar eksik kaldı ve ≤1 kaldıysa: tükeniş sayılır (RPE 10) + eksik her tekrar için −%4.
 * · Tükeniş/eksik tekrarda en az bir adım azalır. Artış en fazla %10, adım ağırlığın %8'inden büyükse artış yok.
 * Ağırlık en yakın adıma yuvarlanır; değişim yarım adımdan küçükse ağırlık aynı kalır.
 * Dönüş: { weight, dir: -1 | 0 | 1, pct }
 */
export function adjustNextSet(done, next, step) {
  const w = done.weight;
  if (done.rpe == null || !(w > 0) || !(step > 0) || !(done.reps > 0)) return { weight: w, dir: 0, pct: 0 };
  const t = next?.targetRpe ?? done.targetRpe ?? 8;
  const [lo, hi] = next?.range || [t, t];
  const planned = done.planReps ?? done.reps;
  const missed = done.rpe >= 9 ? Math.max(0, planned - done.reps) : 0;
  const failed = missed > 0 || done.rpe >= 10;
  let pct = 0;
  if (missed > 0) pct = -(((10 - hi) / 0.5) * 0.02 + missed * 0.04);
  else if (done.rpe > hi) pct = -((done.rpe - hi) / 0.5) * 0.02;
  else if (done.rpe < lo && done.reps >= planned && step / w <= 0.08) pct = Math.min(0.1, ((lo - done.rpe) / 0.5) * 0.02);
  pct = Math.max(-0.2, pct);
  let nw = Math.round((w * (1 + pct)) / step) * step;
  if (pct < 0) nw = Math.min(nw, w);
  if (failed) nw = Math.min(nw, w - step);
  nw = Math.max(0, round2(nw));
  return { weight: nw, dir: nw < w ? -1 : nw > w ? 1 : 0, pct: round2(pct) };
}

/** Epley ile: w × kapasite (tükenişe kadar tekrar) → yeni ağırlıkta tahmini kapasite. */
function capacityAt(w, capacity, newW) {
  if (!(w > 0) || !(newW > 0)) return capacity;
  const one = w * (1 + capacity / 30);
  return 30 * (one / newW - 1);
}

/**
 * Çift ilerleme. Karar İLK (dinç) sete göre; sonraki setlerde yorgunlukla ~1 tekrar kaybı normaldir.
 *
 * Aralıklı (örn. 8–12 @ RPE 8):
 *   kapasite K = ilk set tekrar + kalan tekrar (10 − RPE);  hedefte yapılabilecek D = K − (10 − hedef RPE)
 *   · ARTIŞ: ilk set üst sınıra ulaştı, RPE ≤ eşik (tek RPE hedefinde +1, aralıklı hedefte +0,5; en fazla 9,5),
 *     hiçbir set alt sınırın 2 altına düşmedi VE yeni ağırlıkta tahmini D ≥ alt sınır − 1 (Epley).
 *     Adım ağırlığa göre büyükse (> %8) önce üst sınırın 3 tekrar üstüne kadar tekrar artırılır.
 *   · AZALT: D < alt sınır − 2 (ağırlık bu aralık için fazla ağır).
 *   · Aksi halde aynı ağırlık; hedef = D (+1 ilerleme, ilk set RPE ≤ 8 ise), en fazla ilk set + 2.
 *   · Artıştan sonraki hedef tekrar, yeni ağırlıkta tahmini kapasiteden (alt sınıra sıfırlanmaz).
 *     Bu, kullanıcıyı tükenişe kilitlemez: zor geldiyse hedef tekrar düşer.
 * Sabit tekrarlı (örn. 3 × 5 @ 7):
 *   · AZALT: ilk set RPE 10 veya bir set tekrarı tutmadı ve tükenişe yakındı (RPE ≥ 9,5).
 *   · ARTIŞ: tüm setler tamam, ilk set RPE ≤ hedef, son set RPE ≤ hedef + 2.
 *   · Aksi halde aynı.
 * Vücut ağırlığı (adım 0): ağırlık değişmez, tekrar hedefi aralığın 5 üstüne kadar artabilir.
 * Dirsek: eşiğin üstünde ne ağırlık ne tekrar artar; 6+ ise bir adım azalır.
 * RPE girilmediyse artış yok.
 */
export function progressDouble(ex, state, week, sets, step, s, elbowPain = 0) {
  const prev = state || {};
  const done = (sets || []).filter((x) => x && x.weight != null && x.weight >= 0 && x.reps > 0);
  if (!done.length) return { state: { ...prev }, summary: 'Set girilmedi: plan değişmedi.' };
  if (blockFor(week).deload) return { state: { ...prev }, summary: 'Hafif hafta: ilerleme hesaplanmadı.' };
  if (ex.type === 'light') {
    const w = done[done.length - 1].weight;
    return { state: { weight: w, targetReps: ex.repMax, reason: 'Hafif, yavaş tekrarlar. İlerleme zorunlu değil.' }, summary: 'Aynı ağırlık (ilerleme zorunlu değil).' };
  }

  const first = done[0];
  const last = done[done.length - 1];
  const w = first.weight;
  const fixed = ex.repMin === ex.repMax;
  const rpeLow = ex.rpe ? ex.rpe[0] : 8;
  const rpeHigh = ex.rpe ? ex.rpe[1] : 8;
  const lo = Math.max(1, ex.repMin - 2);
  const bodyweight = !(step > 0);
  const coarse = !bodyweight && w > 0 && step / w > 0.08;
  const maxTarget = ex.repMax + (bodyweight ? 5 : coarse ? 3 : 0);
  const firstTxt = `ilk set ${first.reps} tekrar${first.rpe != null ? ` @ RPE ${fmtKg(first.rpe)}` : ''}`;
  let next = w;
  let targetReps;
  let why;

  if (fixed) {
    targetReps = ex.repMin;
    const allHit = done.every((x) => x.reps >= ex.repMin);
    const failedSet = done.some((x) => x.reps < ex.repMin && (x.rpe ?? 10) >= 9.5);
    if (first.rpe == null) why = 'RPE girilmedi → aynı ağırlık';
    else if (first.rpe >= 10 || failedSet) {
      next = Math.max(0, w - step);
      why = first.rpe >= 10 ? `${cap(firstTxt)} (tükeniş) → bir adım azalt` : `Bir set ${ex.repMin} tekrarı tutmadı (tükeniş) → bir adım azalt`;
    } else if (allHit && first.rpe <= rpeLow && (last.rpe ?? first.rpe) <= rpeLow + 2) {
      next = w + step;
      why = `${cap(firstTxt)}, hedef RPE ${rpeLow}; son set de kontrollü → artış`;
    } else if (!allHit) why = `Hedef ${ex.repMin} tekrar tüm setlerde tutmadı → aynı ağırlık`;
    else why = `${cap(firstTxt)}${(last.rpe ?? 0) > rpeLow + 2 ? `, son set RPE ${fmtKg(last.rpe)}` : ''} → aynı ağırlık`;
  } else if (first.rpe == null) {
    targetReps = Math.min(maxTarget, Math.max(lo, first.reps));
    why = 'RPE girilmedi → aynı ağırlık';
  } else {
    const capacity = first.reps + (10 - first.rpe);
    const D = capacity - (10 - rpeHigh);
    const thr = Math.min(9.5, rpeLow < rpeHigh ? rpeHigh + 0.5 : rpeHigh + 1);
    const noCollapse = done.every((x) => x.reps >= lo);
    const newD = capacityAt(w, capacity, w + step) - (10 - rpeHigh);
    const fitsNext = w === 0 || newD >= ex.repMin - 1;
    if (!bodyweight && first.reps >= ex.repMax && first.rpe <= thr && noCollapse && fitsNext) {
      // Çok kolaysa (hedeften 2+ RPE düşük) ve iki adım sonra bile alt sınır tutuyorsa → iki adım
      const newD2 = capacityAt(w, capacity, w + 2 * step) - (10 - rpeHigh);
      const two = w > 0 && !coarse && first.rpe <= rpeHigh - 2 && newD2 >= ex.repMin;
      next = w + (two ? 2 : 1) * step;
      const nd = two ? newD2 : newD;
      // Yeni ağırlıkta tahmini kapasiteden hedef (iri adımda ilk hafta tükenişe gitmesin)
      targetReps = w === 0 ? ex.repMin : Math.max(lo, Math.min(ex.repMax, Math.floor(nd)));
      why = `${cap(firstTxt)} (üst sınır${two ? ', çok rahat' : ''}) → ${two ? 'iki adım ' : ''}artış, hedef ${targetReps} tekrar`;
    } else if (!bodyweight && D < ex.repMin - 2) {
      next = Math.max(0, w - step);
      targetReps = ex.repMin;
      why = `${cap(firstTxt)}: bu ağırlık ${ex.repMin}–${ex.repMax} aralığı için fazla ağır → bir adım azalt`;
    } else {
      // +1 ilerleme yalnızca ilk set RPE ≤ 8 ise (hedef "8–9" olanlarda tükenişe itmesin)
      const ideal = Math.min(first.reps + 2, D + (first.rpe <= Math.min(rpeHigh, 8) ? 1 : 0));
      targetReps = Math.min(maxTarget, Math.max(lo, Math.round(ideal)));
      const d = targetReps - first.reps;
      why = `${cap(firstTxt)} → aynı ağırlık, hedef ${targetReps} tekrar${d >= 2 ? ' (kolay geldi)' : d < 0 ? ' (zor geldi)' : ''}`;
      if (bodyweight && targetReps > ex.repMax) why += '. Üst sınırı geçtin: istersen ek ağırlık ekle (Ayarlar → hareket adımı)';
      else if (!bodyweight && first.reps >= ex.repMax && !fitsNext) why += `. Ağırlık adımı (${fmtKg(step)} kg) bu ağırlığa göre büyük; önce tekrarı artır`;
    }
  }

  // Dirsek ağrısı: toplam yük artmasın; 6+ ise bir adım azalt.
  const limit = s.elbowLimit ?? 3;
  const pain = Number(elbowPain) || 0;
  if (pain > limit && (next > w || (!fixed && targetReps > first.reps))) {
    next = Math.min(next, w);
    if (!fixed) targetReps = Math.max(lo, Math.min(first.reps, maxTarget));
    why += `; dirsek ağrısı ${pain}/10 > ${limit} → artış iptal`;
  }
  if (pain >= 6 && next >= w && !bodyweight) {
    next = Math.max(0, w - step);
    why += `; dirsek ağrısı yüksek (${pain}/10) → bir adım azaltıldı`;
  }
  next = round2(next);
  const summary = `${why} (${fmtDelta(next - w)} kg → ${fmtKg(next)} kg).`;
  return { state: { weight: next, targetReps, reason: summary }, summary };
}

function cap(t) {
  return t.charAt(0).toLocaleUpperCase('tr') + t.slice(1);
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
