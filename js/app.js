// Arayüz katmanı. Hesaplamaların tamamı js/logic/ altındaki saf fonksiyonlarda.
import {
  blockFor, planMain, progressMain, planDouble, progressDouble, initMainState, advancePosition,
  nextWeek, nextBlockStart, recalibrateMain, backoffFromTop, upliftFromVariation, exerciseStep, mainStep, backoffWeight, bestE1rm, adjustNextSet, CYCLE_WEEKS,
} from './logic/progression.js';
import { rirLabel, percentOf1RM } from './logic/rpe.js';
import { fmtKg, round2, roundDown } from './logic/rounding.js';
import { validateProgram, uniqueExercises } from './logic/program.js';
import * as store from './storage.js';
import * as sync from './sync.js';
import { deriveKey, encryptJSON, decryptJSON, randomSalt } from './crypto.js';
import * as bw from './logic/bodyweight.js';
import { mergeData, sameContent, stamp } from './logic/merge.js';
import { warmupSets } from './logic/warmup.js';
import { daysBetween, gapAdjust, upcomingWeeks, projectMain, isNewRecord, fatigueSignal } from './logic/schedule.js';

export const APP_VERSION = '2026.12.22-4';
const RPES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
const LIFT_NAMES = { squat: 'Squat', bench: 'Bench press', deadlift: 'Deadlift' };

let data = store.load(); // şifre kilidi varsa null: önce kilit ekranı
let defaultProgram = null;
let view = data ? 'create' : 'lock';
let siteVault = null; // sitedeki şifreli giriş bilgisi (vault.json): yeni cihazda sadece şifreyle açılış
let lastSummary = null;
let historyEx = 'squat';
const app = document.getElementById('app');

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => {
  if (v == null || v === '') return null;
  const m = String(v).replace(',', '.').match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
};
const program = () => data.program || defaultProgram;
const S = () => data.settings;
let lastDraftJson = null;
let draftSyncTimer = null;
const persist = (touch = true) => {
  if (touch) {
    data.updatedAt = stamp(data);
    // Yarım antrenman değiştiyse (başladı, set girildi, bitti/iptal) damgala ve kısa süre sonra GitHub'a yedekle
    const dj = JSON.stringify(data.draft ? { ...data.draft, editedAt: undefined } : null); // düzenleme zamanı hariç
    if (dj !== lastDraftJson && data.draft) data.draft.editedAt = new Date().toISOString();
    if (dj !== lastDraftJson) {
      if (lastDraftJson !== null || data.draft) data.draftAt = data.updatedAt;
      lastDraftJson = dj;
      if (sync.loadSyncConfig()) {
        clearTimeout(draftSyncTimer);
        draftSyncTimer = setTimeout(() => syncNow(), 30000);
      }
    }
  }
  if (!store.save(data)) toast('Kaydedilemedi! Depolama dolu olabilir; yedek al.');
};
/** Bir bölümün değiştiğini işaretle (cihazlar arası birleştirmede o bölümün kazananını belirler). */
const mark = (...sections) => { const t = stamp(data); for (const x of sections) data[`${x}At`] = t; };
store.setExtraProvider(() => ({ sync: sync.loadSyncConfig() }));
store.setSaveErrorHandler((e) => {
  console.error(e);
  toast(/quota/i.test(String(e?.name || e?.message)) ? 'Kaydedilemedi: tarayıcı depolaması dolu! Hemen JSON yedeği al.' : 'Kaydedilemedi! Hemen JSON yedeği al.');
});
const askPassword = async () => prompt('GitHub\'daki veriler farklı bir şifreyle şifrelenmiş (şifre başka cihazda değiştirilmiş olabilir). Güncel şifreni gir:');
/**
 * Uzak veri farklı bir şifreyle açıldıysa (başka cihazda şifre değişmiş): bu cihaz da o şifreye geçer,
 * böylece eski şifreyle yeniden yazıp değişikliği geri almaz.
 */
async function adoptPassword(pw) {
  if (!pw) return;
  if (store.isLocked() && pw === store.lockInfo()?.password) return;
  if (store.isLocked() && (store.lockInfo()?.previous || []).includes(pw)) return; // bu cihazdaki eski şifre: yeni şifre geçerli kalır
  sync.useMemory(sync.loadSyncConfig(), () => persist(false));
  await store.enableLock(pw, data);
  toast('Şifren başka cihazda değiştirilmiş; bu cihazda da yeni şifre geçerli.');
}
const fmtDate = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const clone = (x) => JSON.parse(JSON.stringify(x));
const hasStart = () => ['squat', 'bench', 'deadlift'].every((l) => S().fiveRm[l] > 0);

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 3200);
}

function applyTheme() {
  const t = data ? S().theme : 'auto';
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

function stepFor(ex) {
  return ex.type === 'main' ? mainStep(ex.lift, S()) : exerciseStep(ex, S(), S().increments);
}

/** Hareketin ilerleme kaydını yaz (cihazlar arası birleştirme için zaman damgalı). */
function setEx(id, st) {
  data.exState[id] = st ? { ...st, at: stamp(data) } : st;
}

function mainStateFor(ex) {
  const st = data.exState[ex.id];
  if (st && st.lastE1rm) return st;
  const five = S().fiveRm[ex.lift];
  return five > 0 ? initMainState(five, S().fiveRmRir ?? 2) : null;
}

function isHidden(ex, pos) {
  return ex.minWeek && pos.cycle === 1 && pos.week < ex.minWeek;
}

function basePlan(ex, week) {
  if (ex.type === 'main') {
    const mp = planMain(ex.lift, mainStateFor(ex), week, S());
    // Harekete özel geri set sayısı (ör. deadlift: 2 — yorgunluk maliyeti yüksek)
    if (!mp.deload && ex.backoffSets != null) {
      let n = 0;
      mp.sets = mp.sets.filter((x) => x.kind !== 'backoff' || n++ < ex.backoffSets);
    }
    return mp;
  }
  const plan = planDouble(ex, data.exState[ex.id], week);
  // Ana hareketin o haftaki top setine bağlı hareket (ör. Gün 4 hafif deadlift = Gün 2 top set'inin %75'i)
  if (ex.relativeTo?.lift) {
    const main = uniqueExercises(program()).find((m) => m.type === 'main' && m.lift === ex.relativeTo.lift);
    const mp = main ? planMain(main.lift, mainStateFor(main), week, S()) : null;
    if (mp?.topWeight) {
      const pct = data.exState[ex.id]?.pct ?? ex.relativeTo.pct;
      const w = roundDown(mp.topWeight * pct, stepFor(ex));
      plan.sets.forEach((x) => { x.weight = w; x.reps = ex.repMin; });
      plan.reason = `Bu haftanın ${LIFT_NAMES[ex.relativeTo.lift]} top seti ${fmtKg(mp.topWeight)} kg × %${fmtKg(Math.round(pct * 1000) / 10)} → ${fmtKg(w)} kg. Oran senin cevaplarına göre ayarlanır; ağır gün ilerledikçe bu da ilerler.`;
      return plan;
    }
  }
  // Ana hareketin varyasyonu ilk kez yapılıyorsa (hacim bench, duraklamalı squat, RDL):
  // başlangıç ağırlığını ana hareketin e1RM'inden hesapla (kullanıcıya "sen gir" deme)
  if (!data.exState[ex.id] && ex.from?.lift && plan.sets[0]?.weight == null) {
    const main = uniqueExercises(program()).find((m) => m.type === 'main' && m.lift === ex.from.lift);
    const one = main ? mainStateFor(main)?.lastE1rm : null;
    const rpe = ex.rpe ? ex.rpe[0] : 7;
    const pct = percentOf1RM(ex.repMin, rpe);
    if (one && pct) {
      const w = roundDown(one * (ex.from.factor || 1) * pct, stepFor(ex));
      plan.sets.forEach((x) => { x.weight = w; });
      plan.reason = `İlk kez: ${LIFT_NAMES[ex.from.lift]} gücünden (e1RM ~${fmtKg(one)} kg${ex.from.factor !== 1 ? ` × %${Math.round(ex.from.factor * 100)}` : ''}) ${ex.repMin} tekrar, ${leftText(rpe)} için ${fmtKg(w)} kg. Zor ya da kolay gelirse gelecek hafta ayarlanır.`;
    }
  }
  // Hafif haftada ana hareket varyasyonları (duraklamalı squat, hacim bench) de %10 hafif
  if (blockFor(week).deload && ex.from?.lift && plan.sets[0]?.weight > 0) {
    const w = roundDown(plan.sets[0].weight * 0.9, stepFor(ex));
    plan.sets.forEach((x) => { x.weight = w; });
    plan.reason = `Hafif hafta: set sayısı yarıya, ağırlık %10 hafif (${fmtKg(w)} kg).`;
  }
  return plan;
}

/** Hareketin en son yapıldığı antrenman: { date, weight } (top set veya son setin ağırlığı). */
function lastPerformance(id) {
  let found = null;
  for (let i = data.sessions.length - 1; i >= 0; i--) {
    const ss = data.sessions[i];
    const e = ss.exercises.find((x) => x.id === id && x.sets.length);
    if (!e) continue;
    const top = e.sets.find((x) => x.kind === 'top');
    const w = top ? top.weight : e.sets[0].weight;
    if (!found) found = { date: ss.date, cycle: ss.cycle, week: ss.week, weight: w };
    // Ana harekette baz ağırlık: son NORMAL hafta (hafif hafta ağırlığı yanıltıcı)
    if (e.type !== 'main' || ss.week !== 9) { found.weight = w; return found; }
  }
  return found;
}

/** Plan + kaçırılan antrenman düzeltmesi (uzun aradan sonra ağırlığı güvenli tarafa çeker). */
function planFor(ex, week) {
  const plan = basePlan(ex, week);
  const last = lastPerformance(ex.id);
  const first = plan.sets[0];
  if (!last || first?.weight == null || ex.type === 'light') return plan;
  const step = stepFor(ex);
  const adj = gapAdjust({ daysSince: daysBetween(last.date), planned: first.weight, lastWeight: last.weight, step });
  if (adj.level === 'none') return plan;
  if (ex.type !== 'main' && step > 0 && last.weight > 0 && (last.weight - adj.weight) / last.weight > 0.12) {
    // Ör. 8 kg dumbbell'de −%10 → 6 kg (−%25) olurdu: ağırlık aynı kalsın, tekrar alt sınıra insin
    const w = Math.min(first.weight, last.weight);
    plan.sets.forEach((x, k) => { x.weight = w; x.reps = Math.max(1, ex.repMin - k); });
    plan.reason = `${daysBetween(last.date)} gündür yapılmadı → ağırlık adımı büyük olduğu için ağırlık aynı, tekrar alt sınırda (${ex.repMin}). Normal plan: ${plan.reason || ''}`.trim();
    plan.gap = adj;
    return plan;
  }
  for (const x of plan.sets) {
    if (x.kind === 'backoff') x.weight = backoffWeight(ex.lift, adj.weight, plan.backoffDrop ?? S().backoffDrop, S());
    else x.weight = adj.weight;
  }
  if (plan.topWeight != null) plan.topWeight = adj.weight;
  plan.reason = `${adj.note} Normal plan: ${plan.reason || ''}`.trim();
  plan.gap = adj;
  return plan;
}

/** Başka bir programa / koça / yapay zekâya vermek için okunur metin özeti (şifresiz). */
function summaryText() {
  const p = program();
  const week = data.position.week;
  const blk = blockFor(week);
  const L = [];
  const day = (iso) => new Date(iso).toISOString().slice(0, 10);
  const setTxt = (x) => `${x.weight == null ? '?' : fmtKg(x.weight)}×${x.reps}${x.rpe != null ? ` @RPE ${fmtKg(x.rpe)}` : ''}${x.kind === 'top' ? ' (top)' : ''}`;
  L.push('# Powerbuilding programım ve güncel durumum', '');
  L.push(`Tarih: ${day(new Date().toISOString())}`);
  L.push(`Şu an: Hafta ${week}/${CYCLE_WEEKS} · ${blk.deload ? 'hafif hafta' : blk.label} · sıradaki: ${dayTitle()}`);
  const bws = bw.normalize(data.bodyweight || []);
  if (bws.length) {
    const avg = bw.movingAverage(data.bodyweight);
    L.push(`Vücut ağırlığı: ${fmtKg(bws[bws.length - 1].kg)} kg (${bws[bws.length - 1].date}), 7 gün ort. ${fmtKg(round2(avg[avg.length - 1].avg))} kg`);
  }
  L.push('', '## Ben', '- Deneyimli, uzun aradan sonra dönüş (bench eskiden 100 kg). Kalori açığındayım.',
    '- Tenisçi dirseği geçmişi; iki el bileğinin üstü hassas, bileği aşağı bükme (fleksiyon) esnemesi yapamıyorum.',
    '- Haftada 4 gün. RPE = 10 − kalan tekrar (RPE 8 = 2 tekrar kaldı).');
  L.push('', '## Güncel güç (tahmini 1RM, e1RM)');
  for (const m of uniqueExercises(p).filter((x) => x.type === 'main')) {
    const e1 = mainStateFor(m)?.lastE1rm;
    L.push(`- ${m.name}: ${e1 ? `${fmtKg(Math.round(e1 * 10) / 10)} kg` : 'yok'}`);
  }
  L.push('', '## Kurallar (uygulamanın yaptığı)',
    '- 9 haftalık döngü: H1–4 top set 1×5 @RPE 8 + 3×5 geri set (~RPE 6,5–8); H5–8 top 1×4 @RPE 8 + 3×4 geri; H9 hafif hafta (2×4, e1RM\'nin %72\'si). Deadlift\'te geri set 2.',
    '- Ana harekette top set sonucuna göre gelecek hafta: hedefte +2,5 kg, çok kolaysa daha fazla (eski güce dönerken artışlar iki katı), zorsa aynı ya da −%2,5, tükeniş/form bozulmasında −%5.',
    '- Geri setler o günün top set performansından (RPE tablosu) hesaplanır.',
    '- Set içinde: RPE hedef aralığın üstündeyse her 0,5 RPE için −%2, altındaysa +%2 (Helms 2018).',
    '- Yardımcılar: çift ilerleme (aralığın üstüne ulaşınca ağırlık artar), karar ilk sete göre.',
    '- Gün 4 deadlift = hafif teknik çekiş 3×3, o haftanın Gün 2 top setinin ~%75\'i (4+ tekrar kalsın); zor gelirse yüzde düşer.',
    '- Erken hafif hafta: bir ana harekette son 2 top set önceki en iyinin %3+ altındaysa uyarı.',
    '- Dirsek ağrısı 3/10 üstündeyse artış yok.');
  L.push('', '## Program ve sıradaki planlanan ağırlıklar');
  p.days.forEach((d) => {
    L.push('', `### ${d.name}`);
    for (const ex of d.exercises) {
      if (ex.minWeek && week < ex.minWeek) { L.push(`- ${ex.name}: ${ex.minWeek}. haftadan itibaren`); continue; }
      let plan; try { plan = planFor(ex, week); } catch { plan = null; }
      const pres = plan ? prescription(ex, plan) : '';
      let w = '';
      if (plan && ex.type === 'main' && plan.topWeight != null) {
        w = plan.deload ? `${fmtKg(plan.topWeight)} kg` : `top ${fmtKg(plan.topWeight)} kg, geri ${fmtKg(plan.sets[1]?.weight)} kg`;
      } else if (plan?.sets?.[0]?.weight != null) w = `${fmtKg(plan.sets[0].weight)} kg × ${plan.sets[0].reps}`;
      else if (plan) w = 'ağırlık henüz girilmedi';
      L.push(`- ${ex.name}: ${pres}${w ? ` → **${w}**` : ''}`);
    }
  });
  const since = Date.now() - 42 * 864e5;
  const recent = (data.sessions || []).filter((x) => new Date(x.date).getTime() >= since).sort((a, b) => new Date(a.date) - new Date(b.date));
  L.push('', `## Son 6 hafta yaptıklarım (${recent.length} antrenman)`);
  for (const ss of recent) {
    L.push('', `### ${day(ss.date)} · Hafta ${ss.week} · ${ss.dayName || ''}`);
    for (const e of ss.exercises || []) {
      const sets = (e.sets || []).filter((x) => x.kind !== 'warmup');
      L.push(`- ${e.name}: ${sets.length ? sets.map(setTxt).join(', ') : 'yapılmadı'}${e.elbowPain ? ` · dirsek ağrısı ${e.elbowPain}/10` : ''}`);
    }
  }
  return L.join('\n');
}

function exportSummary() {
  const txt = summaryText();
  try { navigator.clipboard?.writeText(txt)?.catch?.(() => {}); } catch { /* panoya kopyalanamadıysa dosya yine iner */ }
  const blob = new Blob([txt], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `program-ve-durum-${new Date().toISOString().slice(0, 10)}.md`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Özet indirildi (destekleniyorsa panoya da kopyalandı)');
}

/** RPE → düz Türkçe: "3 tekrar kalsın". Aralık [alt, üst] → "1–2 tekrar kalsın". */
function leftText(rpe) {
  if (Array.isArray(rpe)) {
    const a = 10 - rpe[1]; const b = 10 - rpe[0];
    return a === b ? leftText(rpe[0]) : `${fmtKg(a)}–${fmtKg(b)} tekrar kalsın`;
  }
  const left = 10 - rpe;
  if (left <= 0) return 'tükenişe kadar';
  if (left >= 4) return '4+ tekrar kalsın (rahat)';
  return Number.isInteger(left) ? `${left} tekrar kalsın` : `${Math.floor(left)}–${Math.ceil(left)} tekrar kalsın`;
}

function prescription(ex, plan) {
  if (ex.type === 'main') {
    const b = plan.block;
    if (b.deload) return `Hafif hafta · ${b.sets} × ${b.reps} · ${leftText(b.rpe)}`;
    const nb = plan.sets.filter((x) => x.kind === 'backoff').length;
    return `Top set 1 × ${b.topReps} · ${leftText(b.topRpe)} — sonra geri setler ${nb} × ${b.backoffReps} · ${b.backoffLeft} tekrar kalsın (ağırlık top set'e göre ayarlanır)`;
  }
  const reps = ex.repMin === ex.repMax ? `${ex.repMin}` : `${ex.repMin}–${ex.repMax}`;
  const rpe = ex.type === 'light' ? 'hafif, yavaş' : ex.rpe ? leftText(ex.rpe) : '';
  return `${plan.sets.length} × ${reps} tekrar · her sette ${rpe}`;
}

function restFor(ex) {
  if (ex.rest) return ex.rest;
  return ex.type === 'main' ? S().restMain : S().restAccessory;
}

function currentDay() {
  const p = program();
  return p.days[data.position.day % p.days.length];
}

function dayTitle(pos = data.position) {
  return `Hafta ${pos.week} · ${program().days[pos.day % program().days.length].name}`;
}

// ---------------------------------------------------------------------------
// Görünümler
// ---------------------------------------------------------------------------
function render() {
  applyTheme();
  document.querySelectorAll('.tabbar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === view || (view === 'workout' && b.dataset.view === 'home') || (view === 'summary' && b.dataset.view === 'home'));
  });
  document.body.classList.toggle('locked', view === 'lock' || view === 'create' || view === 'remote');
  const fn = { lock: renderLock, remote: renderRemoteLock, create: renderCreate, home: renderHome, program: renderProgram, workout: renderWorkout, summary: renderSummary, history: renderHistory, settings: renderSettings }[view] || renderHome;
  app.innerHTML = fn();
  if (view === 'history') bindCharts();
  updateWakeLock();
  window.scrollTo({ top: view === 'workout' ? window.scrollY : 0 });
}


const RIR_OPTS = [[0, '0', 'tükeniş'], [1, '1', ''], [2, '2', 'rahat'], [3, '3+', 'çok rahat']];
const rirChips = (cur) => `<div class="rir-row rir4" role="radiogroup" aria-label="Kaç tekrar daha yapabilirdin">${RIR_OPTS.map(([v, t, sub]) => `
  <label class="chip ${cur === v ? 'on' : ''}"><input type="radio" name="rir" value="${v}" ${cur === v ? 'checked' : ''} hidden><b>${t}</b><small>${sub || '&nbsp;'}</small></label>`).join('')}</div>`;

function renderSetup() {
  const f = S().fiveRm;
  const q = { squat: 'Squat', bench: 'Bench press', deadlift: 'Deadlift' };
  return `
  <section class="card">
    <h1>Hoş geldin 👋</h1>
    <p>Başlamak için iki soru:</p>
    <p class="big-q"><b>1. Bu hareketlerde 5 tekrar yapabildiğin ağırlık kaç kg?</b></p>
    <p class="muted small">Barla birlikte toplam ağırlık.</p>
    <form data-form="setup" class="stack">
      ${['squat', 'bench', 'deadlift'].map((l) => `
        <label class="field"><span>${q[l]}</span>
          <input name="${l}" inputmode="decimal" autocomplete="off" required value="${f[l] ?? ''}" placeholder="kg"></label>`).join('')}
      <p class="big-q"><b>2. O 5 tekrardan sonra kaç tekrar daha yapabilirdin?</b></p>
      ${rirChips(S().fiveRmRir ?? 2)}
      <p class="muted small">Emin değilsen "2" bırak. 1. hafta bunun biraz altından (3 tekrar yedekte) başlar; kolay gelirse ağırlık hızla artar.</p>
      <button class="btn primary big" type="submit">Başla</button>
    </form>
    <p class="muted small center pad">Elinde bir yedek dosyası mı var? <button class="linkbtn inline" data-action="go" data-view="settings">Ayarlar'dan yükle</button></p>
  </section>`;
}

function renderHome() {
  if (!hasStart()) return renderSetup();
  const pos = data.position;
  const day = currentDay();
  const block = blockFor(pos.week);
  const stalls = program().days.flatMap((d) => d.exercises).filter((e, i, a) => e.type === 'main' && a.findIndex((x) => x.id === e.id) === i)
    .filter((e) => (data.exState[e.id]?.stallCount || 0) >= 2);
  const nb = nextBlockStart(pos.week);
  const tired = block.deload ? [] : uniqueExercises(program()).filter((e) => e.type === 'main' && !stalls.some((x) => x.id === e.id))
    .map((e) => ({ e, sig: fatigueSignal(data.sessions, e.lift) }))
    .filter(({ e, sig }) => sig && data.exState[e.id]?.fatigueDismissed !== sig.id);

  const rows = day.exercises.map((ex) => {
    if (isHidden(ex, pos)) return `<li class="dim"><span>${esc(ex.name)}</span><span class="muted">${ex.minWeek}. haftadan sonra</span></li>`;
    const plan = planFor(ex, pos.week);
    const s0 = plan.sets[0];
    const w = s0.weight != null ? `${fmtKg(s0.weight)} kg × ${s0.reps}` : `${s0.reps} tekrar · ağırlık gir`;
    return `<li><span>${esc(ex.name)}</span><span class="num">${plan.sets.length > 1 && ex.type !== 'main' ? `${plan.sets.length} × ` : ''}${w}</span></li>`;
  }).join('');

  const d = data.draft;
  const dDone = d ? d.exercises.reduce((a, e) => a + e.sets.filter((x) => x.done).length, 0) : 0;
  const dTotal = d ? d.exercises.reduce((a, e) => a + e.sets.length, 0) : 0;
  const visible = day.exercises.filter((ex) => !isHidden(ex, pos)).length;
  const syncOn = !!sync.loadSyncConfig();
  return `
  <header class="home-head">
    <h1>Powerbuilding</h1>
    <p class="muted">Döngü ${pos.cycle} · Hafta ${pos.week}/${CYCLE_WEEKS} · ${esc(block.label)}</p>
  </header>

  <section class="card today-card">
    <p class="eyebrow">${d ? 'Devam eden antrenman' : 'Sıradaki antrenman'}</p>
    <h2 class="today-title">${esc(d ? d.dayName : day.name)}</h2>
    <p class="muted small">${d ? `${dDone}/${dTotal} set yapıldı` : `${visible} hareket`}</p>
    ${d
      ? '<button class="btn primary big" data-action="resume">Antrenmana devam et</button>'
      : '<button class="btn primary big" data-action="start">Antrenmanı başlat</button>'}
    ${d ? '' : `<details class="today-list"><summary>Bugünün listesi</summary><ul class="plan">${rows}</ul></details>`}
  </section>

  <nav class="tiles" aria-label="Bölümler">
    <button class="tile" data-action="go" data-view="program"><span class="tile-ico" aria-hidden="true">📋</span><b>Program</b><span class="muted small">Haftalık plan, nasıl kullanılır</span></button>
    <button class="tile" data-action="go" data-view="history"><span class="tile-ico" aria-hidden="true">📈</span><b>Geçmiş</b><span class="muted small">Ağırlıklar ve grafik</span></button>
    <button class="tile" data-action="go" data-view="settings"><span class="tile-ico" aria-hidden="true">⚙️</span><b>Ayarlar</b><span class="muted small">${syncOn ? 'Yedek: GitHub açık' : 'Yedekleme, başlangıç ağırlıkları'}</span></button>
  </nav>
  ${renderGapCard()}
  ${renderBodyweightCard()}
  ${stalls.map((e) => `
  <section class="card warn" role="status">
    <h2>⚠ ${esc(e.name)}: 2 haftadır ilerleme yok</h2>
    <p>Kalori açığında bu normal. Bir sonraki bloğa veya hafif haftaya geçmeyi düşünebilirsin. Otomatik geçiş yapılmaz.</p>
    ${bw.assessChange(bw.weeklyChange(data.bodyweight))?.level === 'fast' ? '<p class="small"><b>Not:</b> Kilo da hızlı düşüyor (haftada %1+). Duraklamanın sebebi büyük ihtimalle bu.</p>' : ''}
    <div class="row gap wrap">
      ${nb !== 9 && nb !== pos.week + 1 ? `<button class="btn" data-action="jump" data-week="${nb}">Sonraki bloğa geç (Hafta ${nb})</button>` : ''}
      <button class="btn" data-action="jump" data-week="9">Hafif haftaya geç (Hafta 9)</button>
      <button class="btn ghost" data-action="dismiss-stall" data-id="${esc(e.id)}">Devam et</button>
    </div>
  </section>`).join('')}
  ${tired.map(({ e, sig }) => `
  <section class="card warn" role="status">
    <h2>⚠ ${esc(e.name)}: yorgunluk birikmiş olabilir</h2>
    <p>Son 2 antrenmanda top set performansın, önceki haftalardaki en iyi halinin ~%${sig.drop} altında (kabaca aynı ağırlıkta 1 RPE daha zor). Tek kötü gün değil, iki antrenman üst üste.</p>
    <p class="muted small">Uyku, stres ve beslenme de etkiler. Hafif hafta 1 hafta sürer, sonra yeni döngü başlar; ağırlıklar tahmini maksimumdan yeniden hesaplanır.</p>
    <div class="row gap wrap">
      <button class="btn" data-action="jump" data-week="9">Hafif haftayı öne al (Hafta 9)</button>
      <button class="btn ghost" data-action="dismiss-fatigue" data-id="${esc(e.id)}" data-sig="${sig.id}">Devam et</button>
    </div>
  </section>`).join('')}
  ${d ? '' : '<p class="center"><button class="linkbtn inline" data-action="skip-day">Bu günü atla</button></p>'}`;
}

function startWorkout() {
  const pos = { ...data.position };
  const day = currentDay();
  const exercises = day.exercises.filter((ex) => !isHidden(ex, pos)).map((ex) => {
    const plan = planFor(ex, pos.week);
    return {
      def: ex,
      reason: plan.reason || '',
      prescription: prescription(ex, plan),
      backoffDrop: plan.backoffDrop ?? null,
      elbowPain: 0,
      sets: plan.sets.map((s) => ({ kind: s.kind, weight: s.weight, reps: s.reps, planReps: s.reps, targetRpe: s.rpe, rpe: null, done: false, formBreak: false, manual: false })),
    };
  });
  data.draft = { startedAt: new Date().toISOString(), pos, dayName: day.name, title: dayTitle(pos), exercises };
  data.lastUndo = null;
  persist();
  view = 'workout';
  render();
}

function setLabel(s, i, ex) {
  if (s.kind === 'top') return 'Top';
  if (s.kind === 'backoff') return `Geri ${i}`;
  return `${i + 1}. set`;
}

function activeEx(d) {
  if (d.openEx != null && d.exercises[d.openEx]) return d.openEx;
  const i = d.exercises.findIndex((e) => !e.skipped && e.sets.some((s) => !s.done));
  return i === -1 ? null : i;
}

function activeSet(e) {
  if (e.openSi != null && e.sets[e.openSi]) return e.openSi;
  const i = e.sets.findIndex((s) => !s.done);
  return i === -1 ? null : i;
}

function renderWorkout() {
  const d = data.draft;
  if (!d) { view = 'home'; return renderHome(); }
  const total = d.exercises.reduce((a, e) => a + e.sets.length, 0);
  const done = d.exercises.reduce((a, e) => a + e.sets.filter((s) => s.done).length, 0);
  const open = activeEx(d);
  return `
  <header class="wk-head">
    <p class="eyebrow">Hafta ${d.pos.week} · ${esc(blockFor(d.pos.week).label)}</p>
    <h1>${esc(d.dayName)}</h1>
    <div class="progress" aria-label="İlerleme"><span style="width:${total ? (done / total) * 100 : 0}%"></span></div>
    <p class="muted small">${done}/${total} set</p>
  </header>
  ${d.exercises.map((e, ei) => (ei === open ? renderExercise(e, ei) : renderExerciseCollapsed(e, ei))).join('')}
  <div class="stack pad">
    <button class="btn primary big" data-action="finish">Antrenmanı bitir</button>
    <button class="btn ghost" data-action="cancel">İptal et</button>
  </div>`;
}

function setNames(e) {
  let b = 0;
  return e.sets.map((s, si) => {
    if (s.kind === 'backoff') b += 1;
    return setLabel(s, s.kind === 'backoff' ? b : si, e.def);
  });
}

function renderExerciseCollapsed(e, ei) {
  const n = e.sets.filter((s) => s.done).length;
  const all = n === e.sets.length;
  const s0 = e.sets[0];
  const w = s0.weight == null ? `${s0.reps} tekrar` : s0.weight === 0 ? `vücut ağırlığı × ${s0.reps}` : `${fmtKg(s0.weight)} kg × ${s0.reps}`;
  if (e.skipped) {
    return `
  <button class="card ex-mini skipped" data-action="open-ex" data-ei="${ei}" id="ex-${ei}">
    <span class="ex-mini-name">⤼ ${esc(e.def.name)}</span>
    <span class="muted small">atlandı · geri almak için dokun</span>
  </button>`;
  }
  return `
  <button class="card ex-mini ${all ? 'complete' : ''}" data-action="open-ex" data-ei="${ei}" id="ex-${ei}">
    <span class="ex-mini-name">${all ? '✓ ' : ''}${esc(e.def.name)}</span>
    <span class="muted small num">${w} · ${n}/${e.sets.length}</span>
  </button>`;
}

/** Barlı ana hareket ve varyasyonlarında ısınma listesi (hesaba katılmaz; işaretlenebilir). */
function renderWarmup(e, ei) {
  const ex = e.def;
  const isMain = ex.type === 'main';
  if (!isMain && !(ex.from?.lift && ex.equipment === 'barbell')) return '';
  const first = e.sets[0];
  if (first?.done || !(first?.weight > 20)) return '';
  const lift = isMain ? ex.lift : ex.from.lift;
  const list = warmupSets(first.weight, { lift, variation: !isMain || first.kind !== 'top', step: S().barbellStep || 2.5 });
  if (!list.length) return '';
  const done = e.warmDone || [];
  const all = list.every((_, i) => done[i]);
  return `
  <details class="warmup" ${all ? '' : 'open'}>
    <summary>Isınma ${all ? '✓' : `(${list.length} set, hesaba katılmaz)`}</summary>
    <div class="warm-list">
      ${list.map((w, i) => `<button class="warm ${done[i] ? 'on' : ''}" data-action="warm" data-ei="${ei}" data-wi="${i}">
        <span>${done[i] ? '✓' : '○'} ${esc(w.label)}</span><span class="num">× ${w.reps}</span></button>`).join('')}
    </div>
    <p class="muted small">Isınma setleri arası 1–2 dk. Son ısınmadan sonra 2–3 dk dinlenip ${first.kind === 'top' ? 'top sete' : 'ilk sete'} geç.</p>
  </details>`;
}

function renderExercise(e, ei) {
  const ex = e.def;
  const names = setNames(e);
  const act = activeSet(e);
  const showElbow = S().elbowTracking && (ex.elbow || ex.type === 'main');
  return `
  <section class="card ex open" id="ex-${ei}">
    <div class="ex-head">
      <h2>${esc(ex.name)}</h2>
      ${e.origDef ? `<p class="small muted">${esc(e.origDef.name)} yerine</p>` : ''}
      <p class="rx">${esc(e.prescription)}</p>
      ${ex.note ? `<p class="note">${esc(ex.note)}</p>` : ''}
      ${e.reason ? `<details class="why"><summary>Neden bu ağırlık?</summary><p>${esc(e.reason)}</p></details>` : ''}
    </div>
    ${renderWarmup(e, ei)}
    ${e.sets.map((s, si) => (si === act ? renderSet(e, ei, s, si, names[si]) : renderSetMini(s, ei, si, names[si]))).join('')}
    <div class="ex-foot">
      <div class="row gap2">
        <button class="btn ghost small grow" data-action="add-set" data-ei="${ei}">+ Set ekle</button>
        ${e.sets.some((x) => x.done) ? '' : `<button class="btn ghost small grow" data-action="skip-ex" data-ei="${ei}">⤼ Bu hareketi atla</button>`}
        ${ex.type !== 'main' ? `<button class="btn ghost small grow" data-action="swap-toggle" data-ei="${ei}">⇄ Hareketi değiştir</button>` : ''}
      </div>
      ${e.swapOpen ? renderSwapPanel(e, ei) : ''}
      ${showElbow ? `
      <div class="elbow">
        <span>Dirsek ağrısı</span>
        <div class="stepper">
          <button data-action="elbow" data-ei="${ei}" data-d="-1" aria-label="Azalt">−</button>
          <output class="${e.elbowPain > (S().elbowLimit ?? 3) ? 'bad' : ''}">${e.elbowPain}/10</output>
          <button data-action="elbow" data-ei="${ei}" data-d="1" aria-label="Artır">+</button>
        </div>
      </div>
      ${e.elbowPain > (S().elbowLimit ?? 3) ? '<p class="warn-text">Dirsek ağrısı 3\'ün üzerinde: bu harekette artış önerilmeyecek.</p>' : ''}` : ''}
    </div>
  </section>`;
}

function renderSetMini(s, ei, si, label) {
  const w = s.weight == null ? '– kg' : s.weight === 0 ? 'vücut ağırlığı' : `${fmtKg(s.weight)} kg`;
  const r = s.done && s.rpe != null ? ` · RPE ${fmtKg(s.rpe)}` : '';
  return `
  <button class="set-mini ${s.done ? 'done' : ''}" data-action="open-set" data-ei="${ei}" data-si="${si}">
    <span>${s.done ? '✓' : '○'} ${esc(label)}</span>
    <span class="num">${w} × ${s.reps ?? '–'}${r}${s.formBreak ? ' ⚠' : ''}</span>
  </button>`;
}

/** Aktif setin hedefi, düz Türkçe. */
function setGoal(e, s) {
  const ex = e.def;
  if (s.kind === 'top') return `hedef: ${s.reps} tekrar, ${leftText(s.targetRpe)}`;
  if (s.kind === 'backoff') return `hedef: ${s.reps} tekrar, ${blockFor(data.draft.pos.week).backoffLeft} tekrar kalsın`;
  if (ex.type === 'main') return `hedef: ${s.reps} tekrar, ${leftText(s.targetRpe)}`;
  if (ex.type === 'light') return 'hafif ve yavaş';
  return `hedef: ${s.reps} tekrar, ${ex.rpe ? leftText(ex.rpe) : ''}`;
}

function renderSet(e, ei, s, si, label) {
  const ex = e.def;
  const st = stepFor(ex) || 1;
  return `
  <div class="set active ${s.kind}" data-ei="${ei}" data-si="${si}">
    <p class="set-title"><b>${esc(label)}</b> <span class="muted small">${setGoal(e, s)}</span></p>
    <div class="set-row2">
      <div class="fld"><span class="muted small">Ağırlık (kg)</span>
        <div class="stepper">
          <button data-action="w" data-d="-${st}" aria-label="Ağırlık azalt">−</button>
          <input class="w" inputmode="decimal" autocomplete="off" aria-label="${esc(label)} ağırlık" value="${s.weight != null ? fmtKg(s.weight) : ''}" placeholder="kg">
          <button data-action="w" data-d="${st}" aria-label="Ağırlık artır">+</button>
        </div></div>
      <div class="fld"><span class="muted small">Tekrar</span>
        <div class="stepper reps">
          <button data-action="r" data-d="-1" aria-label="Tekrar azalt">−</button>
          <input class="r" inputmode="numeric" autocomplete="off" aria-label="${esc(label)} tekrar" value="${s.reps ?? ''}" placeholder="0">
          <button data-action="r" data-d="1" aria-label="Tekrar artır">+</button>
        </div></div>
    </div>
    <p class="rpe-q">Seti bitirdin mi? <b>Kaç tekrar daha yapabilirdin?</b></p>
    <div class="rir-row" role="group" aria-label="Kalan tekrar">
      ${[[10, '0'], [9, '1'], [8, '2'], [7, '3'], [6, '4+']].map(([r, t]) => `<button class="chip ${s.rpe === r ? 'on' : ''} ${s.targetRpe === r ? 'target' : ''}" data-action="rpe" data-v="${r}"><b>${t}</b><small>RPE ${r}</small></button>`).join('')}
    </div>
    <details class="half"><summary>Arası (yarım RPE)</summary>
      <div class="rir-row">${[9.5, 8.5, 7.5, 6.5].map((r) => `<button class="chip ${s.rpe === r ? 'on' : ''}" data-action="rpe" data-v="${r}">${fmtKg(r)}</button>`).join('')}</div>
    </details>
    <div class="set-foot">
      ${s.kind === 'top' ? `<button class="chip flag ${s.formBreak ? 'on' : ''}" data-action="form">Form bozuldu</button>` : ''}
      <button class="linkbtn" data-action="done">${s.done ? 'Kaydı kaldır' : 'kaç tekrar kaldığını seçmeden kaydet'}</button>
    </div>
  </div>`;
}

/**
 * auto: uzun süre açık kalmış antrenmanı soru sormadan bitir (girilen setler sayılır, girilmeyen
 * hareketler "yapılmadı" → ağırlık aynı kalır). Hiç set yoksa antrenman silinir, sıra değişmez.
 */
function finishWorkout(auto = false) {
  const d = data.draft;
  const pending = d.exercises.filter((e) => !e.skipped).reduce((a, e) => a + e.sets.filter((s) => !s.done).length, 0);
  const doneCount = d.exercises.reduce((a, e) => a + e.sets.filter((s) => s.done).length, 0);
  if (!doneCount && auto) {
    data.draft = null;
    persist();
    return;
  }
  if (!doneCount) {
    if (!confirm('Hiç set kaydedilmedi. Bu antrenman atlanmış sayılıp sıradaki güne geçilsin mi?')) return;
    data.draft = null;
    data.position = advancePosition(d.pos, program().days.length);
    mark('progress'); persist(); stopTimer(); view = 'home'; render(); autoSync();
    return;
  }
  if (!auto && pending && !confirm(`${pending} set kaydedilmedi. Kaydedilmeyen setler hesaba katılmaz. Bitirilsin mi?`)) return;
  const week = d.pos.week;
  const results = [];
  const sessionEx = [];
  const undo = { exState: clone(data.exState), position: clone(data.position), draft: clone(d) };

  for (const e of d.exercises) {
    const ex = e.def;
    const done = e.sets.filter((s) => s.done && s.weight != null && s.reps > 0)
      .map((s) => ({ kind: s.kind, weight: s.weight, reps: s.reps, rpe: s.rpe, formBreak: !!s.formBreak }));
    if (!done.length) {
      results.push({ name: ex.name, summary: 'Yapılmadı: plan değişmedi.', next: null, skipped: true });
      sessionEx.push({ id: ex.id, name: ex.name, type: ex.type, lift: ex.lift, sets: [], elbowPain: e.elbowPain, summary: 'Yapılmadı' });
      continue;
    }
    let summary;
    let next;
    let stalled = false;
    let record = null;
    if (ex.type === 'main') {
      const prevBest = data.sessions.reduce((m, ss) => {
        const pe = ss.exercises.find((x) => x.id === ex.id);
        const v = pe ? bestE1rm(pe.sets) : null;
        return v != null && v > m ? v : m;
      }, 0);
      const cur = bestE1rm(done);
      if (isNewRecord(prevBest, cur)) record = { cur, prev: prevBest };
      const prev = mainStateFor(ex);
      const r = progressMain(ex.lift, prev, week, {
        top: done.find((s) => s.kind === 'top'),
        backoffs: done.filter((s) => s.kind === 'backoff'),
        elbowPain: e.elbowPain,
      }, S());
      setEx(ex.id, r.state);
      summary = r.summary;
      stalled = r.stalled;
      const nw = nextWeek(week);
      const np = planMain(ex.lift, r.state, nw, S());
      next = np.topWeight != null ? `Hafta ${nw}: ${np.deload ? `${np.sets.length} × ${np.sets[0].reps}` : `top ${np.sets[0].reps}`} @ ${fmtKg(np.topWeight)} kg${np.deload ? '' : `, geri ${fmtKg(np.sets[1].weight)} kg`}` : null;
      if (np.reason && !np.reason.includes(r.summary)) summary = `Bu hafta: ${r.summary} Gelecek hafta: ${np.reason}`;
    } else {
      if (ex.relativeTo?.lift) {
        // Ağır günün yüzdesi olarak çalışan hareket: oranı ilk setin zorluğuna göre ayarla
        const first = done.find((x) => x.kind === 'work');
        const cur = data.exState[ex.id]?.pct ?? ex.relativeTo.pct;
        const hi = ex.rpe ? ex.rpe[1] : 7; const lo = ex.rpe ? ex.rpe[0] : 6;
        let pct = cur; let why;
        if (first?.rpe == null) why = 'Kaç tekrar kaldığı girilmedi → oran aynı';
        else if (first.rpe >= hi + 1 || first.reps < ex.repMin) {
          const big = first.rpe >= hi + 2 || first.reps < ex.repMin;
          pct = Math.max(0.65, cur - (big ? 0.05 : 0.025));
          why = `İlk set ${first.reps} tekrar, ${fmtKg(10 - first.rpe)} kaldı → hedeften zor, oran %${fmtKg(Math.round(cur * 1000) / 10)} → %${fmtKg(Math.round(pct * 1000) / 10)}`;
        } else if (first.rpe <= lo) { pct = Math.min(0.9, cur + 0.025); why = `İlk set rahattı (4+ kaldı) → oran %${fmtKg(Math.round(cur * 1000) / 10)} → %${fmtKg(Math.round(pct * 1000) / 10)}`; }
        else why = `İlk set hedefte → oran aynı (%${fmtKg(Math.round(cur * 1000) / 10)})`;
        pct = Math.round(pct * 1000) / 1000;
        setEx(ex.id, { pct, reason: why });
        summary = `${why}.`;
        next = `Sonraki: ağır günün top setinin %${fmtKg(Math.round(pct * 1000) / 10)}'i`;
      } else {
        const r = progressDouble(ex, data.exState[ex.id], week, done.filter((s) => s.kind === 'work'), stepFor(ex), S(), e.elbowPain);
        setEx(ex.id, r.state);
        summary = r.summary;
        next = r.state.weight != null ? `Sonraki: ${fmtKg(r.state.weight)} kg × ${r.state.targetReps}` : null;
      }
    }
    results.push({ name: ex.name, summary, next, stalled, record });
    sessionEx.push({ id: ex.id, name: ex.name, type: ex.type, lift: ex.lift, sets: done, elbowPain: e.elbowPain, summary });
  }

  const session = { id: Date.now(), date: auto ? (d.editedAt || d.startedAt) : new Date().toISOString(), startedAt: d.startedAt, ...d.pos, dayName: d.dayName, exercises: sessionEx, ...(auto ? { autoFinished: true } : {}) };
  data.sessions.push(session);
  liftMainsFromVariations();
  data.lastUndo = { sessionId: session.id, ...undo };
  data.position = advancePosition(d.pos, program().days.length);
  data.draft = null;
  mark('progress');
  persist();
  stopTimer();
  autoSync();
  if (auto) {
    lastSummary = null;
    data.lastUndo = null; // otomatik bitirilen antrenman için "geri al" sunulmaz
    persist();
    return;
  }
  lastSummary = { title: d.title, results };
  view = 'summary';
  render();
}

/** 10 saatten uzun süre açık kalmış antrenmanı kendiliğinden bitir. Dönen: bitirildiyse true. */
function autoFinishStaleDraft() {
  const d = data?.draft;
  if (!d) return false;
  const last = new Date(d.editedAt || d.startedAt).getTime();
  if (!(Date.now() - last > 10 * 3600000)) return false;
  const had = d.exercises.some((e) => e.sets.some((x) => x.done));
  finishWorkout(true);
  toast(had ? `Yarım kalan antrenman (${fmtDate(d.editedAt || d.startedAt)}) girilen setlerle kaydedildi; girilmeyen hareketlerin ağırlığı aynı kaldı.` : 'Hiç set girilmemiş eski antrenman kaldırıldı.');
  return true;
}

function renderSummary() {
  if (!lastSummary) { view = 'home'; return renderHome(); }
  return `
  <section class="card">
    <p class="eyebrow">Antrenman tamamlandı</p>
    <h1>${esc(lastSummary.title)}</h1>
    <p class="muted">Sıradaki: ${esc(dayTitle())}</p>
  </section>
  ${lastSummary.results.map((r) => `
  <section class="card result ${r.skipped ? 'dim' : ''} ${r.stalled ? 'warn' : ''}">
    <h2>${esc(r.name)}</h2>
    ${r.next ? `<p class="next">${esc(r.next)}</p>` : ''}
    <p class="muted small">${esc(r.summary)}</p>
    ${r.record ? `<p class="record">🏆 Yeni e1RM rekoru: <b>${fmtKg(r.record.cur)} kg</b> <span class="muted small">(önceki ${fmtKg(r.record.prev)} kg)</span></p>` : ''}
    ${r.stalled ? '<p class="warn-text">2 haftadır ilerleme yok: sonraki bloğa veya hafif haftaya geçmeyi düşün (ana ekrandan).</p>' : ''}
  </section>`).join('')}
  <div class="pad stack">
    <button class="btn primary big" data-action="home">Ana sayfa</button>
    ${data.lastUndo ? '<button class="btn ghost" data-action="undo">Bir hata mı var? Antrenmanı geri al ve düzelt</button>' : ''}
  </div>`;
}

/** Takvim: önümüzdeki 9 haftanın tarihi ve ana hareketlerin tahmini top set'leri. */
function renderForecast() {
  if (!hasStart()) return '';
  const pos = data.position;
  const weeks = upcomingWeeks(pos, CYCLE_WEEKS, new Date(), data.sessions[data.sessions.length - 1]?.date);
  const days = program().days;
  const mains = uniqueExercises(program()).filter((e) => e.type === 'main');
  const fmtD = (d) => d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  const cols = mains.map((ex) => {
    const dayIdx = days.findIndex((d) => d.exercises.some((x) => x.id === ex.id));
    const doneThisWeek = dayIdx < pos.day;
    const st = mainStateFor(ex);
    const proj = projectMain(ex.lift, st, doneThisWeek ? nextWeek(pos.week) : pos.week, S(), doneThisWeek ? CYCLE_WEEKS - 1 : CYCLE_WEEKS);
    const last = lastPerformance(ex.id);
    return weeks.map((_, i) => {
      if (doneThisWeek && i === 0) return last && last.cycle === pos.cycle && last.week === pos.week ? `✓ ${fmtKg(last.weight)}` : '<span class="muted">atlandı</span>';
      const x = proj[doneThisWeek ? i - 1 : i];
      if (!x || x.weight == null) return '–';
      // Bu haftanın satırı: uzun ara düzeltmesi dahil gerçek plan
      if (i === 0 && !doneThisWeek) { const pl = planFor(ex, pos.week); if (pl.topWeight != null) x.weight = pl.topWeight; }
      return x.deload ? `${fmtKg(x.weight)} <small>2×${x.reps}</small>` : `${fmtKg(x.weight)} <small>×${x.reps}</small>`;
    });
  });
  return `
  <section class="card">
    <h2>Takvim ve tahmini ağırlıklar</h2>
    <p class="muted small">Haftada 4 gün varsayımıyla tarihler ve top set'ler (kg × tekrar). Her hafta hedeflenen kadar tekrar kalırsa böyle ilerler; gerçek ağırlıklar senin "kaç tekrar kaldı" cevaplarına göre her antrenmandan sonra yeniden hesaplanır.</p>
    <div class="tbl-wrap"><table class="tbl forecast">
      <tr><th>Hafta</th>${mains.map((m) => `<th>${esc(m.name.replace(' press', ''))}</th>`).join('')}</tr>
      ${weeks.map((w, i) => `<tr class="${i === 0 ? 'cur' : ''} ${blockFor(w.week).deload ? 'deload' : ''}">
        <td><b>${w.cycle !== pos.cycle ? `D${w.cycle} ` : ''}H${w.week}</b><br><span class="muted small">${fmtD(w.start)}</span></td>
        ${cols.map((c) => `<td class="num">${c[i]}</td>`).join('')}</tr>`).join('')}
    </table></div>
    <p class="muted small">Gün kaçırırsan sorun yok: sıra kayar. Bir hareketi uzun süre yapmazsan ilk dönüşte ağırlık otomatik düşürülür (11–17 gün: artış yok · 18–31 gün: −%5 · 32+ gün: −%10).</p>
  </section>`;
}

function renderProgram() {
  const p = program();
  const pos = data.position;
  const first = data.sessions.length === 0;
  const DAYS = ['Pazartesi', 'Salı', 'Perşembe', 'Cuma'];
  /** Bu günün sıradaki antrenmanında bu hareketin ağırlığı (bu hafta yapıldıysa gelecek hafta). */
  const nextLine = (ex, dayIdx) => {
    if (!hasStart()) return '';
    const cyc = pos.cycle; const wk = dayIdx >= pos.day ? pos.week : nextWeek(pos.week);
    if (isHidden(ex, { cycle: wk < pos.week ? cyc + 1 : cyc, week: wk })) return `<span class="muted">${ex.minWeek}. haftadan sonra</span>`;
    const pl = planFor(ex, wk);
    const s0 = pl.sets[0];
    if (s0?.weight == null) return '<b>ilk kez: ağırlığı sen gir</b>';
    const label = ex.type === 'main' ? (pl.deload ? `${pl.sets.length}×${s0.reps}` : `top ×${s0.reps}`) : `× ${s0.reps}`;
    return `<b>${fmtKg(s0.weight)} kg</b> ${label}${dayIdx < pos.day ? ' <span class="muted">(gelecek hafta)</span>' : ''}`;
  };
  const exLine = (ex) => {
    if (ex.type === 'main') return `Top set + ${ex.backoffSets ?? 3} geri set (haftaya göre)`;
    const reps = ex.repMin === ex.repMax ? ex.repMin : `${ex.repMin}–${ex.repMax}`;
    const rpe = ex.type === 'light' ? 'hafif' : ex.rpe ? leftText(ex.rpe) : '';
    return `${ex.sets} × ${reps} · ${rpe}`;
  };
  return `
  <details class="card guide" ${first ? 'open' : ''}>
    <summary><h2>Nasıl kullanılır?</h2></summary>
    <ol class="steps">
      <li><b>Salona gidince</b> Ana sayfada <b>Antrenmanı başlat</b>'a bas. Bugün hangi gün olduğunu uygulama bilir, sırayı takip eder.</li>
      <li>Her hareket için ağırlık ve tekrar <b>hazır yazılı</b> gelir. Farklı yaptıysan − / + ile düzelt.</li>
      <li>Seti bitirince <b>"kaç tekrar daha yapabilirdin?"</b> sorusuna cevap ver: 0, 1, 2, 3 veya 4+. Bu kadar. Set kaydedilir, dinlenme sayacı başlar, sıradaki set açılır.</li>
      <li>Bir hareketi ilk kez yapıyorsan ağırlık boş gelir. Kullandığın ağırlığı yaz, sonraki haftalarda uygulama kendisi hesaplar.</li>
      <li>Hepsi bitince <b>Antrenmanı bitir</b>'e bas. Gelecek haftanın ağırlıklarını ve <b>nedenini</b> gösterir.</li>
    </ol>
    <p class="muted small"><b>İpucu:</b> Dürüst cevap ver. "2 tekrar daha yapabilirdim" dersen ağırlık artar, "0" dersen sabit kalır veya düşer. Kalori açığında bazı haftalar artış olmaması normal.</p>
    <p class="muted small"><b>Yedek:</b> Veriler sadece bu telefonda. Ara sıra Ayarlar → JSON yedeği indir.</p>
  </details>

  <details class="card info">
    <summary>Dirsek (tenisçi dirseği) kuralları</summary>
    <ul>
      <li>RDL, row'lar ve deadlift geri setlerinde strap kullan.</li>
      <li>Pulldown ve row'larda nötr tutuş; curl'lerde hammer.</li>
      <li>İlk 4 hafta barfiks yerine pulldown; curl 5. haftadan sonra.</li>
      <li>Antrenmanda 10 üzerinden 3'e kadar his kabul edilebilir. Ertesi sabah daha kötüyse o hareketin yükünü azalt.</li>
      <li>Dirsek ağrısı 3'ün üzerinde girilirse o hareket için artış önerilmez.</li>
    </ul>
    <p class="muted small">Bu genel bir antrenman planıdır, tıbbi tavsiye değildir. Ağrı geri gelirse fizyoterapiste başvur.</p>
  </details>
  <details class="card info">
    <summary>RPE nedir?</summary>
    <table class="rpe"><tr><th>RPE</th><th>Kalan tekrar</th></tr>
      <tr><td>10</td><td>0 (tükeniş)</td></tr><tr><td>9</td><td>1</td></tr><tr><td>8</td><td>2</td></tr><tr><td>7</td><td>3</td></tr><tr><td>6</td><td>4+</td></tr></table>
  </details>

  ${renderForecast()}

  <section class="card">
    <h2>9 haftalık döngü</h2>
    <p class="muted small">Ana hareketler (squat, bench, deadlift) haftaya göre değişir. Şu an: <b>Hafta ${pos.week}</b>.</p>
    <table class="tbl blocks">
      <tr><th>Hafta</th><th>Top set</th><th>Geri setler</th><th>Zorluk</th></tr>
      ${[[1, 2, '1 × 5', '3 × 5', '2 tekrar kalsın'], [3, 4, '1 × 5', '3 × 5', '2 tekrar kalsın'], [5, 8, '1 × 4', '3 × 4', '2 tekrar kalsın'], [9, 9, '—', '2 × 4', 'Hafif hafta (4+ kalsın)']]
        .map(([a, b, t, g, r]) => `<tr class="${pos.week >= a && pos.week <= b ? 'cur' : ''}"><td>${a === b ? a : `${a}–${b}`}</td><td>${t}</td><td>${g}</td><td>${r}</td></tr>`).join('')}
    </table>
  </section>

  ${p.days.map((d, i) => `
  <section class="card ${i === pos.day ? 'today' : ''}">
    <p class="eyebrow">${DAYS[i] || `Gün ${i + 1}`}${i === pos.day ? ' · Sıradaki' : ''}</p>
    <h2>${esc(d.name)}</h2>
    <ul class="plan">
      ${d.exercises.map((ex) => `<li><span>${esc(ex.name)}${ex.note ? `<br><span class="muted small">${esc(ex.note)}</span>` : ''}</span><span class="small num right">${nextLine(ex, i)}<br><span class="muted">${exLine(ex)}</span></span></li>`).join('')}
    </ul>
  </section>`).join('')}
  <p class="muted small center pad">Çarşamba ve hafta sonu dinlenme. Günler kayarsa sorun değil, uygulama sırayı takip eder.</p>`;
}

// ---------------------------------------------------------------------------
// Geçmiş + grafik
// ---------------------------------------------------------------------------
function historySeries(id) {
  const pts = [];
  for (const s of data.sessions) {
    const e = s.exercises.find((x) => x.id === id);
    if (!e || !e.sets.length) continue;
    const top = e.sets.find((x) => x.kind === 'top');
    const weight = top ? top.weight : Math.max(...e.sets.map((x) => x.weight));
    pts.push({ date: s.date, title: `${fmtDate(s.date)} · Döngü ${s.cycle} H${s.week}`, weight, e1rm: bestE1rm(e.sets) });
  }
  return pts;
}

const charts = {};
/** Tek eksenli çizgi grafik. series: [{key, label, cls}] — hepsi aynı birim (kg). */
function renderChart(id, pts, series, emptyText) {
  if (pts.length < 2) return `<p class="muted">${esc(emptyText)}</p>`;
  charts[id] = { pts, series };
  const W = 340, H = 200, L = 40, R = 12, T = 14, B = 26;
  const vals = pts.flatMap((p) => series.map((sr) => p[sr.key])).filter((v) => v != null);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo;
  const unit = span < 6 ? 1 : 5;
  const pad = Math.max(unit / 2, span * 0.1);
  lo = Math.max(0, Math.floor((lo - pad) / unit) * unit); hi = Math.ceil((hi + pad) / unit) * unit;
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo || 1);
  const line = (k) => {
    let dstr = '', pen = false;
    pts.forEach((p, i) => { if (p[k] == null) { pen = false; return; } dstr += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`; pen = true; });
    return dstr;
  };
  const ticks = [];
  const stepT = Math.max(unit, Math.ceil((hi - lo) / 4 / unit) * unit);
  for (let v = lo; v <= hi; v += stepT) ticks.push(v);
  const lastI = pts.length - 1;
  const xl = pts.length <= 6 ? pts.map((_, i) => i) : [0, Math.floor(lastI / 2), lastI];
  const lastVals = series.map((sr) => { const p = [...pts].reverse().find((q) => q[sr.key] != null); return p ? p[sr.key] : null; });
  const above = lastVals.length > 1 && lastVals[0] != null && lastVals[1] != null ? lastVals[0] >= lastVals[1] : true;
  return `
  ${series.length > 1 ? `<div class="legend">${series.map((sr) => `<span><i class="sw ${sr.cls}"></i>${esc(sr.label)}</span>`).join('')}</div>` : ''}
  <div class="chart-wrap" data-chart="${id}">
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((sr) => sr.label).join(' ve '))} grafiği">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`).join('')}
    ${xl.map((i) => `<text class="ax" x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === lastI ? 'end' : 'middle'}">${esc(fmtDate(pts[i].date))}</text>`).join('')}
    ${series.map((sr) => `<path class="ln ${sr.cls}" d="${line(sr.key)}"/>`).join('')}
    ${series.map((sr) => (sr.dots === false ? '' : pts.map((p, i) => (p[sr.key] != null ? `<circle class="dot ${sr.cls}" cx="${x(i)}" cy="${y(p[sr.key])}" r="3.5"/>` : '')).join(''))).join('')}
    ${series.map((sr, k) => (lastVals[k] != null ? `<text class="dl" x="${x(lastI) - 4}" y="${y(lastVals[k]) + ((k === 0) === above ? -8 : 14)}" text-anchor="end">${fmtKg(round2(lastVals[k]))}</text>` : '')).join('')}
    <line class="xhair" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <rect class="hit" x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"
      data-l="${L}" data-w="${W - L - R}" data-n="${pts.length}" data-vw="${W}"/>
  </svg>
  <div class="tip" hidden></div>
  </div>`;
}

function bindCharts() {
  app.querySelectorAll('[data-chart]').forEach((wrap) => {
    const { pts, series } = charts[wrap.dataset.chart] || {};
    if (!pts) return;
    const svg = wrap.querySelector('svg');
    const hit = svg.querySelector('.hit');
    const xh = svg.querySelector('.xhair');
    const tip = wrap.querySelector('.tip');
    const L = +hit.dataset.l, Wd = +hit.dataset.w, n = +hit.dataset.n, VW = +hit.dataset.vw;
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const cx = (ev.clientX - r.left) * (VW / r.width);
      const i = Math.max(0, Math.min(n - 1, Math.round(((cx - L) / Wd) * (n - 1))));
      const p = pts[i];
      const px = L + (i * Wd) / (n - 1);
      xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.innerHTML = `<b>${esc(p.title)}</b>${series.map((sr) => `<br><i class="sw ${sr.cls}"></i>${esc(sr.label)} ${p[sr.key] != null ? `${fmtKg(round2(p[sr.key]))} kg` : '–'}`).join('')}`;
      tip.style.left = `${Math.min(Math.max((px / VW) * r.width, 80), r.width - 80)}px`;
    };
    const leave = () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', leave);
  });
}

function renderHistory() {
  // Program hareketleri + değiştirilmiş (alternatif) hareketler
  const names = new Map(uniqueExercises(program()).filter((e) => e.type === 'main').map((e) => [e.id, e.name]));
  for (const s of data.sessions) for (const e of s.exercises) if (e.sets.length && !names.has(e.id)) names.set(e.id, e.name);
  if (!names.has(historyEx)) historyEx = [...names.keys()][0];
  const pts = historySeries(historyEx);
  const bwPts = bw.movingAverage(data.bodyweight).map((e) => ({ date: e.date, title: fmtDate(e.date), kg: e.kg, avg: round2(e.avg) }));
  const sessions = [...data.sessions].reverse();
  return `
  <section class="card">
    <h1>Geçmiş</h1>
    <label class="field"><span>Hareket</span>
      <select data-action="history-ex">${[...names].map(([id, nm]) => `<option value="${esc(id)}" ${id === historyEx ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select></label>
    ${renderChart('lift', pts, [{ key: 'weight', label: 'Çalışma ağırlığı', cls: 's1' }, { key: 'e1rm', label: 'e1RM', cls: 's2' }], 'Grafik için en az 2 antrenman gerekli.')}
    ${pts.length ? `<details><summary>Tablo</summary><table class="tbl"><tr><th>Tarih</th><th>Ağırlık</th><th>e1RM</th></tr>
      ${[...pts].reverse().map((p) => `<tr><td>${esc(p.title)}</td><td class="num">${fmtKg(p.weight)}</td><td class="num">${fmtKg(p.e1rm)}</td></tr>`).join('')}</table></details>` : ''}
  </section>
  <section class="card">
    <h2>Vücut ağırlığı</h2>
    ${renderChart('bw', bwPts, [{ key: 'kg', label: 'Tartı', cls: 's1' }, { key: 'avg', label: '7 günlük ortalama', cls: 's2', dots: false }], 'Grafik için en az 2 gün tartı gerekli (ana sayfadan girilir).')}
    ${bwPts.length ? `<details><summary>Tablo</summary><table class="tbl"><tr><th>Tarih</th><th>Tartı</th><th>7 gün ort.</th><th></th></tr>
      ${[...bwPts].reverse().map((p) => `<tr><td>${esc(p.title)}</td><td class="num">${fmtKg(p.kg)}</td><td class="num">${fmtKg(p.avg)}</td><td><button class="linkbtn inline" data-action="bw-del" data-date="${esc(p.date)}" aria-label="${esc(p.title)} kaydını sil">sil</button></td></tr>`).join('')}</table></details>` : ''}
  </section>
  <section class="card">
    <h2>Antrenmanlar (${sessions.length})</h2>
    ${sessions.length ? sessions.map((s) => `
      <details class="session">
        <summary><span>${esc(fmtDate(s.date))}</span> <span>H${s.week} · ${esc(s.dayName)}</span></summary>
        ${data.lastUndo?.sessionId === s.id ? '<button class="btn ghost small" data-action="undo">Geri al ve düzelt</button>' : ''}
        ${s.exercises.filter((e) => e.sets.length).map((e) => `
          <div class="sess-ex"><b>${esc(e.name)}</b>
            <span class="num small">${e.sets.map((x) => `${fmtKg(x.weight)}×${x.reps}${x.rpe != null ? `@${fmtKg(x.rpe)}` : ''}${x.formBreak ? '⚠' : ''}`).join(' · ')}</span>
            ${e.elbowPain ? `<span class="small muted">Dirsek ${e.elbowPain}/10</span>` : ''}
          </div>`).join('')}
      </details>`).join('') : '<p class="muted">Henüz antrenman yok.</p>'}
  </section>`;
}

// ---------------------------------------------------------------------------
// Vücut ağırlığı (ana sayfa kartı)
// ---------------------------------------------------------------------------
function renderGapCard() {
  const last = data.sessions[data.sessions.length - 1];
  if (!last || data.draft) return '';
  const sinceAny = daysBetween(last.date);
  // Bugünkü hareketlerin en uzun arası (gün atlandıysa bazı hareketler daha uzun süredir yapılmamış olabilir)
  const gaps = currentDay().exercises.map((ex) => lastPerformance(ex.id)).filter(Boolean).map((x) => daysBetween(x.date));
  const days = Math.max(sinceAny, ...gaps);
  if (days < 18) return '';
  const restart = days >= 32;
  return `
  <section class="card warn" role="status">
    <h2>${sinceAny >= 18 ? `${sinceAny} gündür antrenman yok` : `Bugünkü bazı hareketler ${days} gündür yapılmadı`}</h2>
    <p class="small">Sorun değil. Ağırlıklar otomatik ayarlandı: uzun süredir yapılmayan hareketler geçen seferkinin ${restart ? '%10' : '%5'} altından başlar (her hareketin "Neden bu ağırlık?" kısmında yazar).
    ${restart ? ' Uzun aradan sonra döngüyü 1. haftadan başlatman daha iyi olur.' : ''}</p>
    ${restart && data.position.week !== 1 ? '<button class="btn" data-action="restart-cycle">Döngüyü 1. haftadan başlat</button>' : ''}
  </section>`;
}

function renderBodyweightCard() {
  const xs = bw.normalize(data.bodyweight);
  const last = xs[xs.length - 1];
  const todays = xs.find((e) => e.date === today());
  const avg = last ? bw.avgWindow(xs, last.date) : null;
  // Son tartı 10 günden eskiyse haftalık değişim artık geçerli değil
  const ch = last && daysBetween(`${last.date}T12:00:00`) <= 10 ? bw.weeklyChange(xs) : null;
  const as = bw.assessChange(ch);
  return `
  <section class="card bw-card">
    <div class="bw-top">
      <div>
        <h2>Vücut ağırlığı</h2>
        <p class="muted small">${last ? `Son: <b>${fmtKg(last.kg)} kg</b> (${esc(fmtDate(last.date))}) · 7 gün ort. ${fmtKg(round2(avg))} kg` : 'Sabah, tuvaletten sonra, aç karnına tartıl.'}</p>
      </div>
    </div>
    <form data-form="bw" class="bw-form">
      <input name="kg" inputmode="decimal" autocomplete="off" placeholder="${todays ? fmtKg(todays.kg) : 'Bugün kaç kg?'}" aria-label="Bugünkü kilo">
      <button class="btn" type="submit">${todays ? 'Güncelle' : 'Kaydet'}</button>
    </form>
    ${ch ? `<p class="small bw-change ${as.level}"><b>Haftalık: ${ch.kg > 0 ? '+' : ch.kg < 0 ? '−' : ''}${fmtKg(Math.abs(round2(ch.kg)))} kg (${ch.pct > 0 ? '+' : ch.pct < 0 ? '−' : ''}${fmtKg(Math.abs(round2(ch.pct)))}%)</b> · ${esc(as.text)}</p>`
      : xs.length ? '<p class="muted small">Haftalık değişim için 2 hafta boyunca haftada en az 2 tartı gerekli.</p>' : ''}
  </section>`;
}

// ---------------------------------------------------------------------------
// Hareket değiştirme
// ---------------------------------------------------------------------------
function slug(name) {
  const map = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u' };
  return name.toLowerCase().replace(/[çğıİöşü]/g, (c) => map[c] || c).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'alt';
}

function renderSwapPanel(e, ei) {
  const orig = e.origDef || e.def;
  const alts = (S().alternatives?.[orig.id] || []).filter((n) => n !== e.def.name);
  return `
  <div class="swap">
    <p class="small muted">Makine dolu ya da yoksa: yerine yaptığın hareketin adını yaz. İlerlemesi ayrı tutulur, bir dahaki sefere listeden seçersin.</p>
    <div class="row gap2 wrap">
      ${e.origDef ? `<button class="chip" data-action="swap" data-ei="${ei}" data-name="${esc(orig.name)}">↩ ${esc(orig.name)}</button>` : ''}
      ${alts.map((n) => `<button class="chip" data-action="swap" data-ei="${ei}" data-name="${esc(n)}">${esc(n)}</button>`).join('')}
    </div>
    <div class="bw-form">
      <input id="swap-name-${ei}" autocomplete="off" placeholder="Hareketin adı" aria-label="Yeni hareket adı">
      <button class="btn" data-action="swap" data-ei="${ei}">Değiştir</button>
    </div>
  </div>`;
}

function swapExercise(ei, name) {
  const d = data.draft;
  const e = d.exercises[ei];
  name = String(name || '').trim();
  if (!name) { toast('Hareketin adını yaz'); return; }
  if (e.sets.some((x) => x.done)) { toast('Bu harekette kaydedilmiş set var; önce onları geri al'); return; }
  const orig = e.origDef || e.def;
  let def;
  if (name.toLowerCase() === orig.name.toLowerCase()) {
    def = orig;
    e.origDef = null;
  } else {
    def = { ...orig, id: `${orig.id}__${slug(name)}`, name, note: '', minWeek: undefined };
    e.origDef = orig;
    const list = (S().alternatives[orig.id] ||= []);
    if (!list.includes(name)) { list.unshift(name); list.splice(6); mark('settings'); }
  }
  const plan = planFor(def, d.pos.week);
  e.def = def;
  e.reason = plan.reason || '';
  e.prescription = prescription(def, plan);
  e.sets = plan.sets.map((x) => ({ kind: x.kind, weight: x.weight, reps: x.reps, planReps: x.reps, targetRpe: x.rpe, rpe: null, done: false, formBreak: false, manual: false }));
  e.openSi = null;
  e.swapOpen = false;
  persist();
  rerenderExercise(ei);
}

// ---------------------------------------------------------------------------
// Son antrenmanı geri al
// ---------------------------------------------------------------------------
/** Hafta/sıra elle değişince ana hareketler e1RM'den yeniden hesaplansın (kayıtlı haftalık ağırlık geçersiz). */
function clearMainPlans() {
  for (const ex of uniqueExercises(program()).filter((e) => e.type === 'main')) {
    const st = data.exState[ex.id];
    if (st) setEx(ex.id, { ...st, forWeek: null, weight: null, stallCount: 0 });
  }
}

function undoLast() {
  const u = data.lastUndo;
  if (!u) return;
  if (data.draft && !confirm('Devam eden antrenman silinecek. Yine de son antrenman geri alınsın mı?')) return;
  if (!confirm('Son antrenman geri alınacak ve düzenlemen için tekrar açılacak. Düzeltip yine "Antrenmanı bitir"e basman gerekir. Devam?')) return;
  // Geri alınan durum, o arada GitHub'a giden daha yeni kayıtları ezsin diye yeniden damgalanır
  const restored = u.exState || {};
  for (const k of new Set([...Object.keys(data.exState), ...Object.keys(restored)])) {
    data.exState[k] = { ...(restored[k] || { undone: true }), at: stamp(data) };
  }
  data.position = u.position;
  data.sessions = data.sessions.filter((x) => x.id !== u.sessionId);
  // Silme işareti: GitHub'daki/diğer cihazdaki kopya bu antrenmanı geri getirmesin
  data.tombstones = data.tombstones || { sessions: {}, bodyweight: {} };
  data.tombstones.sessions[String(u.sessionId)] = stamp(data);
  mark('progress');
  data.draft = u.draft;
  data.draft.openEx = null;
  data.lastUndo = null;
  persist();
  autoSync();
  lastSummary = null;
  view = 'workout';
  render();
  toast('Antrenman düzenleme için açıldı');
}

// ---------------------------------------------------------------------------
// Ekran açık kalsın (antrenman sırasında)
// ---------------------------------------------------------------------------
let wakeLock = null;
let wakePending = false;
async function updateWakeLock() {
  const want = view === 'workout' && !!data?.draft && document.visibilityState === 'visible';
  try {
    if (want && !wakeLock && !wakePending && 'wakeLock' in navigator) {
      wakePending = true;
      try { wakeLock = await navigator.wakeLock.request('screen'); } finally { wakePending = false; }
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { wakeLock = null; }
}
document.addEventListener('visibilitychange', updateWakeLock);

// ---------------------------------------------------------------------------
// Ayarlar
// ---------------------------------------------------------------------------
function renderSettings() {
  const s = S();
  const pos = data.position;
  const exs = uniqueExercises(program()).filter((e) => e.type !== 'main');
  const mains = uniqueExercises(program()).filter((e) => e.type === 'main');
  return `
  <section class="card">
    <h1>Ayarlar</h1>
    <form data-form="settings" class="stack">
      <h2>Ana hareketler</h2>
      ${['squat', 'bench', 'deadlift'].map((l) => `
        <label class="field"><span>${LIFT_NAMES[l]} 5RM (kg)</span><input name="five_${l}" inputmode="decimal" value="${s.fiveRm[l] ?? ''}"></label>`).join('')}
      <p class="small"><b>O 5 tekrardan sonra kaç tekrar daha yapabilirdin?</b></p>
      ${rirChips(s.fiveRmRir ?? 2)}
      <p class="muted small">Bunları değiştirip kaydedersen ana hareketlerin ağırlıkları yeniden hesaplanır (yaptığın antrenmanlardaki ilerleme korunur).</p>
      <p class="muted small">Güncel e1RM: ${mains.map((m) => `${esc(m.name)} ${fmtKg(data.exState[m.id]?.lastE1rm ?? mainStateFor(m)?.lastE1rm)} kg`).join(' · ')}</p>

      <h2>Eskiden yaptığın en iyi (isteğe bağlı)</h2>
      <p class="muted small">Ara vermeden önce ulaştığın en iyi. Şu anki gücün bunun altındayken ana hareketlerde artışlar 2 katı olur (kas hafızası); eski seviyeye yaklaşınca normale döner. Bilmiyorsan boş bırak.</p>
      ${['squat', 'bench', 'deadlift'].map((l) => `
        <div class="grid2">
          <label class="field"><span>${LIFT_NAMES[l]} (kg)</span><input name="pb_w_${l}" inputmode="decimal" value="${s.prevBest?.[l]?.weight ?? ''}" placeholder="örn. 100"></label>
          <label class="field"><span>× kaç tekrar</span><input name="pb_r_${l}" inputmode="numeric" value="${s.prevBest?.[l]?.reps ?? ''}" placeholder="1"></label>
        </div>`).join('')}

      <h2>Plakalar ve adımlar</h2>
      <label class="field"><span>Salondaki en küçük halter plakası</span>
        <select name="smallestPlate">${[[0.5, '0,5 kg (artış 1 kg)'], [1, '1 kg (artış 2 kg)'], [1.25, '1,25 kg (artış 2,5 kg)'], [2.5, '2,5 kg (artış 5 kg)']]
          .map(([v, t]) => `<option value="${v}" ${s.barbellStep === v * 2 ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="grid2">
        <label class="field"><span>Dumbbell (kg)</span><input name="dumbbellStep" inputmode="decimal" value="${fmtKg(s.dumbbellStep)}"></label>
        <label class="field"><span>Makine (kg)</span><input name="machineStep" inputmode="decimal" value="${fmtKg(s.machineStep)}"></label>
        <label class="field"><span>Kablo (kg)</span><input name="cableStep" inputmode="decimal" value="${fmtKg(s.cableStep)}"></label>
      </div>
      <details><summary>Hareket bazında artış adımı</summary>
        <p class="muted small">Boş bırakırsan ekipman varsayılanı kullanılır.</p>
        <div class="grid2">${exs.map((e) => `<label class="field"><span>${esc(e.name)}</span><input name="inc_${e.id}" inputmode="decimal" placeholder="${fmtKg(exerciseStep(e, s))}" value="${s.increments[e.id] ? fmtKg(s.increments[e.id]) : ''}"></label>`).join('')}</div>
      </details>

      <h2>Antrenman</h2>
      <div class="grid2">
        <label class="field"><span>Ana hareket dinlenme (sn)</span><input name="restMain" inputmode="numeric" value="${s.restMain}"></label>
        <label class="field"><span>Yardımcı dinlenme (sn)</span><input name="restAccessory" inputmode="numeric" value="${s.restAccessory}"></label>
      </div>
      <label class="check"><input type="checkbox" name="timer" ${s.timer ? 'checked' : ''}> Set kaydedince dinlenme zamanlayıcısı başlasın</label>
      <label class="check"><input type="checkbox" name="elbowTracking" ${s.elbowTracking ? 'checked' : ''}> Dirsek ağrısı (0–10) takibi</label>
      <label class="field"><span>Tema</span><select name="theme">
        ${[['auto', 'Sistem'], ['light', 'Açık'], ['dark', 'Koyu']].map(([v, t]) => `<option value="${v}" ${s.theme === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>

      <h2>Sıra</h2>
      <p class="muted small">Uygulama takvimi değil sırayı takip eder. Gerekirse buradan düzelt.</p>
      <div class="grid3">
        <label class="field"><span>Döngü</span><input name="cycle" inputmode="numeric" value="${pos.cycle}"></label>
        <label class="field"><span>Hafta (1–9)</span><input name="week" inputmode="numeric" value="${pos.week}"></label>
        <label class="field"><span>Gün</span><select name="day">${program().days.map((d, i) => `<option value="${i}" ${pos.day === i ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
      </div>
      <button class="btn primary big" type="submit">Ayarları kaydet</button>
    </form>
  </section>

  ${renderSyncCard()}

  ${renderLockCard()}

  <section class="card stack">
    <h2>Yedekleme (dosya)</h2>
    <p class="muted small">Veriler yalnızca bu tarayıcıda saklanır. Düzenli olarak yedek al.</p>
    <button class="btn" data-action="export">JSON yedeği indir</button>
    <button class="btn" data-action="summary">Paylaşmak için özet indir (okunur metin)</button>
    <p class="muted small">Özet; programı, bu haftanın ağırlıklarını ve son 6 haftayı düz metin olarak verir (koça, başka uygulamaya ya da yapay zekâya atmak için). <b>Şifresizdir</b>, kime attığına dikkat et.</p>
    <label class="btn file">JSON yedeği yükle<input type="file" accept="application/json,.json" data-action="import" hidden></label>
  </section>

  <section class="card stack">
    <h2>Program</h2>
    <p class="muted small">${data.program ? 'Düzenlenmiş program kullanılıyor.' : 'Varsayılan program (program.json) kullanılıyor.'} Hareket değiştirmek için JSON'u düzenle. Aynı <code>id</code> farklı günlerde kullanılırsa ilerleme ortak tutulur.</p>
    <details><summary>Alanlar</summary><p class="small muted">
      <code>type</code>: main (squat/bench/deadlift bloğu) · double (çift ilerleme) · light (ilerleme yok)<br>
      <code>lift</code>: squat/bench/deadlift (main için) · <code>sets</code>, <code>repMin</code>, <code>repMax</code>, <code>rpe</code>: [alt, üst]<br>
      <code>equipment</code>: barbell/dumbbell/machine/cable/bodyweight · <code>increment</code>: kg · <code>rest</code>: sn<br>
      <code>minWeek</code>: ilk döngüde bu haftadan önce gizle · <code>note</code>: not</p></details>
    <textarea id="program-json" rows="12" spellcheck="false">${esc(JSON.stringify(program(), null, 2))}</textarea>
    <div class="row gap wrap">
      <button class="btn" data-action="save-program">Programı kaydet</button>
      ${data.program ? '<button class="btn ghost" data-action="reset-program">Varsayılana dön</button>' : ''}
    </div>
  </section>

  <section class="card stack">
    <h2>Sıfırlama</h2>
    <button class="btn danger" data-action="reset-all">Tüm verileri sil</button>
  </section>
  <p class="muted small center pad">Powerbuilding Takip · sürüm ${APP_VERSION}</p>`;
}

function saveSettings(form) {
  const f = new FormData(form);
  const s = S();
  for (const k of ['dumbbellStep', 'machineStep', 'cableStep']) {
    const v = num(f.get(k));
    if (v > 0) s[k] = v;
  }
  const sp = num(f.get('smallestPlate'));
  if (sp > 0) s.barbellStep = sp * 2;
  delete s.benchMicroplates;
  s.prevBest = s.prevBest || {};
  for (const l of ['squat', 'bench', 'deadlift']) {
    const pw = num(f.get(`pb_w_${l}`));
    const pr = num(f.get(`pb_r_${l}`));
    s.prevBest[l] = pw > 0 ? { weight: pw, reps: pr > 0 ? Math.round(pr) : 1 } : null;
  }
  s.timer = !!f.get('timer');
  s.elbowTracking = !!f.get('elbowTracking');
  s.theme = f.get('theme');
  const rm = num(f.get('restMain')); if (rm > 0) s.restMain = rm;
  const ra = num(f.get('restAccessory')); if (ra > 0) s.restAccessory = ra;
  s.increments = {};
  for (const [k, v] of f.entries()) {
    if (k.startsWith('inc_') && num(v) > 0) s.increments[k.slice(4)] = num(v);
  }
  const newRir = f.get('rir') != null ? Number(f.get('rir')) : (s.fiveRmRir ?? 2);
  const changed = ['squat', 'bench', 'deadlift'].filter((l) => {
    const v = num(f.get(`five_${l}`));
    return (v > 0 && v !== s.fiveRm[l]) || newRir !== (s.fiveRmRir ?? 2);
  });
  let progressChanged = false;
  if (changed.length) {
    const recal = confirm('Başlangıç ağırlığı değişti. Değişen hareketlerin ağırlıkları bu değerden yeniden hesaplansın mı?\n(Tamam: antrenmanlardan gelen tahmin bu değerle değiştirilir — düşürmek için de kullanılabilir.\nİptal: değer kaydedilir ama mevcut ağırlıklara dokunulmaz.)');
    s.fiveRmRir = newRir;
    for (const l of changed) {
      const v = num(f.get(`five_${l}`));
      if (v > 0) s.fiveRm[l] = v;
      if (!recal) continue;
      for (const m of uniqueExercises(program()).filter((e) => e.type === 'main' && e.lift === l)) {
        setEx(m.id, recalibrateMain(data.exState[m.id], s.fiveRm[l], newRir));
      }
      progressChanged = true;
    }
  }
  const c = num(f.get('cycle')), w = num(f.get('week')), d = num(f.get('day'));
  if (!data.draft && c >= 1 && w >= 1 && w <= CYCLE_WEEKS && d >= 0 && d < program().days.length) {
    const np = { cycle: Math.round(c), week: Math.round(w), day: Math.round(d) };
    if (JSON.stringify(np) !== JSON.stringify(data.position)) {
      if (np.week !== data.position.week || np.cycle !== data.position.cycle) clearMainPlans();
      data.position = np;
      progressChanged = true;
    }
  }
  mark('settings');
  if (progressChanged) mark('progress');
  persist();
  toast('Ayarlar kaydedildi');
  render();
  autoSync();
}


// ---------------------------------------------------------------------------
// GitHub senkronizasyonu
// ---------------------------------------------------------------------------
function renderSyncCard() {
  const c = sync.loadSyncConfig();
  if (!c) {
    return `
  <section class="card stack" id="sync">
    <h2>GitHub ile otomatik yedek</h2>
    <p class="muted small">Her antrenmandan sonra verilerin özel (private) GitHub depona kaydedilir. Telefon değişse de kaybolmaz.</p>
    <label class="field"><span>Depo (kullanıcı/depo)</span><input id="sync-repo" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="kullanici/power-data"></label>
    <label class="field"><span>Token</span><input id="sync-token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_..."></label>
    <button class="btn primary" data-action="sync-connect">Bağlan</button>
    <details><summary>Nasıl kurulur? (bir kere, 3 dakika)</summary>
      <ol class="steps small">
        <li><a href="https://github.com/new" target="_blank" rel="noopener">github.com/new</a> → isim: <code>power-data</code> → <b>Private</b> seç → <b>Add a README</b> işaretle → Create.</li>
        <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Yeni token sayfası</a> (Fine-grained token):
          <ul>
            <li>Token name: <code>powerbuilding</code>, Expiration: <b>1 year</b> (veya istediğin süre)</li>
            <li>Repository access: <b>Only select repositories</b> → <code>power-data</code></li>
            <li>Permissions → Repository permissions → <b>Contents: Read and write</b></li>
            <li>Generate token → çıkan <code>github_pat_...</code> metnini kopyala</li>
          </ul></li>
        <li>Buraya depo adını ve token'ı yapıştır → <b>Bağlan</b>.</li>
      </ol>
      <p class="muted small">Token sadece bu telefonda saklanır, dosya yedeğine eklenmez ve sadece o tek depoya erişebilir.</p>
    </details>
  </section>`;
  }
  const last = c.lastSync ? new Date(c.lastSync).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'henüz yok';
  return `
  <section class="card stack" id="sync">
    <h2>GitHub ile otomatik yedek</h2>
    <p class="small">Bağlı: <b>${esc(c.owner)}/${esc(c.repo)}</b><br><span class="muted">Son kayıt: ${esc(last)}${c.pending ? ' · <b class="warn-text">bekleyen kayıt var</b>' : ''}</span></p>
    ${c.vaultPublished ? '<p class="small">✓ Diğer cihazlarda sadece şifreyle açılıyor.</p>' : '<button class="btn primary" data-action="publish-vault">Diğer cihazlarda sadece şifreyle açılsın</button>'}
    <button class="btn" data-action="sync-push">Şimdi GitHub'a kaydet</button>
    <button class="btn" data-action="sync-pull">GitHub'dan geri yükle</button>
    <button class="btn ghost" data-action="sync-off">Bağlantıyı kaldır</button>
  </section>`;
}

let syncing = false;
let syncAgain = false;
let lastPull = 0;

/** Kullanıcı bir alana yazarken ekranı yeniden çizme (yazdığı silinmesin). */
function safeRender() {
  const el = document.activeElement;
  if (el && app.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
  if (view === 'settings') { const c = document.getElementById('sync'); if (c) { c.outerHTML = renderSyncCard(); return; } }
  if (view !== 'workout') render();
}

/**
 * GitHub ile eşitle: uzaktakini çek (sürüm kimliğiyle), bu cihazdakiyle birleştir, birleşimi yaz.
 * Arada başka cihaz yazdıysa GitHub reddeder; o zaman baştan çekip yeniden birleştirir (en fazla 3 kez).
 * Eşitleme sürerken yeni bir istek gelirse kaybolmaz, bitince tekrar çalışır.
 */
async function syncNow(manual = false) {
  const c = sync.loadSyncConfig();
  if (!c || !data) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  let msg = null;
  let ok = false;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = await sync.pullFile(c);
      let remote = null;
      let remoteEnc = false;
      let usedPw = null;
      if (file?.text) {
        const raw = JSON.parse(file.text);
        remoteEnc = raw?.enc === 'AES-GCM';
        const { data: rd, password } = await store.unwrap(raw, askPassword);
        await adoptPassword(password);
        usedPw = password;
        remote = store.migrate(rd);
      }
      const merged = mergeData(data, remote);
      if (!sameContent(merged, data)) {
        data = merged;
        persist(false);
        safeRender();
        toast('Diğer cihazdaki kayıtlar eklendi');
      }
      // Yazmaya gerek var mı? İçerik aynı VE uzaktaki kopya GÜNCEL şifreyle açılıyorsa hayır
      // (tuz cihazdan cihaza farklıdır; önemli olan şifre — eski şifreyle açıldıysa yeniden yazılır)
      const keyOk = store.isLocked() ? remoteEnc && usedPw === store.lockInfo()?.password : !remoteEnc;
      if (remote && keyOk && sameContent(merged, remote)) { ok = true; msg = 'GitHub ile eşit.'; break; }
      const r = await sync.pushData(c, await store.wrapForExport(data), file?.sha ?? null);
      if (r.conflict) { msg = r.message; continue; } // başka cihaz yazdı: yeniden çek ve birleştir
      ok = r.ok; msg = r.message;
      break;
    }
  } catch (e) {
    msg = e?.message || 'Eşitleme başarısız.';
  }
  syncing = false;
  lastPull = Date.now();
  const now = sync.loadSyncConfig();
  if (now) {
    if (ok) { now.lastSync = new Date().toISOString(); now.pending = false; } else now.pending = true;
    sync.saveSyncConfig(now);
    if (manual || !ok) toast(ok ? msg : `GitHub: ${msg}`);
    if (view === 'settings') { const card = document.getElementById('sync'); if (card) card.outerHTML = renderSyncCard(); }
  }
  if (syncAgain) { syncAgain = false; syncNow(); }
}
const autoSync = syncNow;

async function syncConnect() {
  const target = sync.parseRepo(document.getElementById('sync-repo').value);
  const token = document.getElementById('sync-token').value.trim();
  if (!target) { alert('Depo adını "kullanici/depo" şeklinde yaz.'); return; }
  if (!token) { alert('Token yapıştır.'); return; }
  const cfg = { ...target, token, path: 'data.json' };
  toast('Bağlanılıyor…');
  const t = await sync.testConnection(cfg);
  if (!t.ok) { alert(t.message); return; }
  if (!t.private && !confirm(`${t.message}\n\nVerilerin herkese açık olur. Yine de devam edilsin mi?`)) return;
  sync.saveSyncConfig(cfg);
  persist(false);
  await syncNow(true);
  render();
}

async function syncPull() {
  const c = sync.loadSyncConfig();
  if (!c) return;
  try {
    const file = await sync.pullFile(c);
    if (!file?.text) { alert('GitHub\'da henüz kayıt yok.'); return; }
    const { data: rd, password } = await store.unwrap(JSON.parse(file.text), askPassword);
    const d = store.migrate(rd);
    if (!confirm(`GitHub'da ${d.sessions.length} antrenman var (bu cihazda ${data.sessions.length}). Bu cihazdaki veriler tamamen bununla değiştirilsin mi?`)) return;
    data = { ...d, draft: data.draft, lastUndo: null };
    persist(false);
    await adoptPassword(password);
    toast('GitHub\'dan yüklendi'); view = 'home'; render();
  } catch (e) { alert(e.message || 'Yüklenemedi.'); }
}

// ---------------------------------------------------------------------------
// Şifre kilidi
// ---------------------------------------------------------------------------
function renderLock() {
  return `
  <section class="card lock">
    <p class="lock-ico" aria-hidden="true">🔒</p>
    <h1>Powerbuilding</h1>
    <p class="muted">Verilerin şifreli. Devam etmek için şifreni gir.</p>
    <form data-form="unlock" class="stack">
      <input type="password" name="pw" autocomplete="current-password" placeholder="Şifre" aria-label="Şifre" class="lock-input">
      <button class="btn primary big" type="submit">Kilidi aç</button>
    </form>
    <details class="small muted"><summary>Şifremi unuttum</summary>
      <p>Şifre hiçbir yerde saklanmıyor, bu yüzden kurtarılamaz. Şifresiz bir yedeğin (JSON dosyası) varsa bu cihazı sıfırlayıp onu yükleyebilirsin.</p>
      <button class="btn danger small" data-action="lock-reset">Bu cihazdaki şifreli verileri sil</button>
    </details>
  </section>`;
}

/** Bu cihazda veri yok ama sitede şifreli giriş bilgisi var: sadece şifre sor. */
function renderRemoteLock() {
  return `
  <section class="card lock">
    <p class="lock-ico" aria-hidden="true">🔒</p>
    <h1>Powerbuilding</h1>
    <p class="muted">Şifreni gir.</p>
    <form data-form="remote-unlock" class="stack">
      <input type="password" name="pw" autocomplete="current-password" placeholder="Şifre" aria-label="Şifre" class="lock-input">
      <button class="btn primary big" type="submit">Aç</button>
    </form>
    <details class="small muted"><summary>Yeni kurulum yap</summary>
      <p>Sıfırdan başlamak istiyorsan (yeni şifre, yeni veri):</p>
      <button class="btn small" data-action="go" data-view="create">Yeni kurulum</button>
    </details>
  </section>`;
}

/** Şifreyle sitedeki giriş bilgisini çöz, GitHub'dan verileri çek, bu cihazda aç. */
async function remoteUnlock(pw) {
  if (!pw) return;
  let cfg;
  try {
    toast('Açılıyor…');
    cfg = await decryptJSON(siteVault, { password: pw });
  } catch { alert('Şifre yanlış.'); return; }
  try {
    const file = await sync.pullFile(cfg);
    data = file?.text ? store.migrate((await store.unwrap(JSON.parse(file.text), async () => pw)).data) : store.defaultData();
  } catch (e) {
    alert(`Veriler GitHub'dan alınamadı: ${e.message || e}\\nİnternet bağlantını kontrol et.`);
    return;
  }
  sync.useMemory({ ...cfg, lastSync: new Date().toISOString(), vaultPublished: true }, () => persist(false));
  await store.enableLock(pw, data);
  view = 'home';
  render();
  afterReady();
}

/** Site deposu (GitHub Pages adresinden): kullanici.github.io/depo */
function siteRepo(cfg) {
  const host = location.hostname;
  const owner = host.endsWith('.github.io') ? host.split('.')[0] : cfg.owner;
  const repo = location.pathname.split('/').filter(Boolean)[0] || 'power';
  return { owner, repo: host.endsWith('.github.io') ? repo : 'power' };
}

/**
 * GitHub bağlantısını (token dahil) şu anki şifreyle şifreleyip site deposuna vault.json olarak koy.
 * Böylece hangi cihazda açılırsa açılsın sadece şifre yeter.
 */
async function publishVault(silent = false) {
  const c = sync.loadSyncConfig();
  const pw = store.lockInfo()?.password;
  if (!c || !pw) return;
  if (pw.length < 8) {
    alert('Bu özellik için şifren en az 8 karakter olmalı (şifreli anahtar sitede herkese açık duracak). Önce Ayarlar → Şifre kilidi bölümünden şifreni değiştir.');
    return;
  }
  const salt = randomSalt();
  const env = await encryptJSON({ owner: c.owner, repo: c.repo, path: c.path, token: c.token }, await deriveKey(pw, salt), salt);
  const text = JSON.stringify(env, null, 2);
  const { owner, repo } = siteRepo(c);
  const r = await sync.putRepoFile(c.token, owner, repo, 'vault.json', text, 'Şifreli giriş bilgisi (vault.json)');
  if (r.ok) {
    sync.saveSyncConfig({ ...sync.loadSyncConfig(), vaultPublished: true });
    persist(false);
    if (view === 'settings') { const card = document.getElementById('sync'); if (card) card.outerHTML = renderSyncCard(); }
    if (!silent) alert('Tamam. 1–2 dakika sonra hangi cihazda açarsan aç sadece şifre sorulacak.');
    return;
  }
  // Token'ın site deposuna yazma izni yoksa: dosyayı indir, elle yükleme talimatı ver
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'vault.json'; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  alert(`Token'ın "${repo}" deposuna yazma izni yok (${r.message || r.status}).\\n\\nİki yoldan biri:\\n1) GitHub → Settings → Developer settings → Fine-grained tokens → powerbuilding → Repository access'e "${repo}" deposunu da ekle (Contents: Read and write) ve bu butona tekrar bas.\\n\\n2) Ya da az önce inen vault.json dosyasını github.com/${owner}/${repo} → Add file → Upload files ile yükle.`);
}

function renderCreate() {
  const hasOld = data && (data.sessions.length || hasStart());
  return `
  <section class="card lock">
    <p class="lock-ico" aria-hidden="true">🔐</p>
    <h1>Powerbuilding</h1>
    <p class="muted">${hasOld ? 'Güvenlik için bir şifre belirle. Verilerin bu şifreyle şifrelenecek.' : 'Başlamak için bir şifre oluştur. Uygulama her açılışta bunu soracak.'}</p>
    <form data-form="create" class="stack">
      <input type="password" name="pw1" autocomplete="new-password" placeholder="Şifre (en az 6 karakter)" aria-label="Şifre" class="lock-input">
      <input type="password" name="pw2" autocomplete="new-password" placeholder="Şifre (tekrar)" aria-label="Şifre tekrar" class="lock-input">
      <button class="btn primary big" type="submit">Şifreyi oluştur</button>
    </form>
    <p class="warn-text small">Şifreyi unutursan veriler kurtarılamaz, bir yere not et. Diğer cihazda da aynı şifreyi kullan.</p>
    <details class="restore"><summary>Başka cihazda kullanıyorum: GitHub'dan yükle</summary>
      <form data-form="restore" class="stack">
        <input name="repo" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Depo (kullanici/power-data)" aria-label="Depo" class="lock-input">
        <input name="token" type="password" autocomplete="off" placeholder="Token (github_pat_...)" aria-label="Token" class="lock-input">
        <input name="pw" type="password" autocomplete="current-password" placeholder="Şifren" aria-label="Şifre" class="lock-input">
        <button class="btn primary" type="submit">Yükle</button>
      </form>
    </details>
  </section>`;
}

async function createPassword(form) {
  const f = new FormData(form);
  const p1 = String(f.get('pw1') || '');
  const p2 = String(f.get('pw2') || '');
  if (p1.length < 6) { alert('Şifre en az 6 karakter olmalı.'); return; }
  if (p1 !== p2) { alert('Şifreler aynı değil.'); return; }
  if (!confirm('Şifreyi unutursan veriler KURTARILAMAZ. Not ettin mi?')) return;
  toast('Şifreleniyor…');
  sync.useMemory(sync.loadSyncConfig(), () => persist(false));
  await store.enableLock(p1, data);
  view = 'home';
  render();
  afterReady();
}

async function restoreFromGitHub(form) {
  const f = new FormData(form);
  const target = sync.parseRepo(f.get('repo'));
  const token = String(f.get('token') || '').trim();
  const pw = String(f.get('pw') || '');
  if (!target || !token || !pw) { alert('Depo, token ve şifreyi gir.'); return; }
  const cfg = { ...target, token, path: 'data.json' };
  toast('GitHub\'a bağlanılıyor…');
  const t = await sync.testConnection(cfg);
  if (!t.ok) { alert(t.message); return; }
  try {
    const txt = await sync.pullText(cfg);
    if (!txt) { alert('GitHub\'da henüz veri yok. Önce diğer cihazda bir antrenman veya ayar kaydet.'); return; }
    toast('Şifre çözülüyor…');
    const d = store.migrate((await store.unwrap(JSON.parse(txt), async () => pw)).data);
    // Bu cihazda daha önce girilmiş veri varsa silme, birleştir
    const hasLocal = data && (data.sessions.length || data.bodyweight.length || hasStart());
    data = hasLocal ? mergeData(data, d) : d;
    sync.useMemory({ ...cfg, lastSync: new Date().toISOString() }, () => persist(false));
    await store.enableLock(pw, data);
    toast('Veriler yüklendi');
    view = 'home';
    render();
    afterReady();
  } catch (e) {
    alert(e.message || 'Yüklenemedi.');
  }
}

function renderLockCard() {
  if (store.isLocked()) {
    return `
  <section class="card stack" id="lock">
    <h2>🔒 Verilerin şifreli</h2>
    <p class="muted small">Veriler bu cihazda ve GitHub'da şifreli. Uygulama her açılışta şifre sorar.</p>
    <form data-form="lock-change" class="stack">
      <input type="password" name="pw1" autocomplete="new-password" placeholder="Yeni şifre" aria-label="Yeni şifre" class="lock-input">
      <input type="password" name="pw2" autocomplete="new-password" placeholder="Yeni şifre (tekrar)" aria-label="Yeni şifre tekrar" class="lock-input">
      <button class="btn" type="submit">Şifreyi değiştir</button>
    </form>
    <button class="btn" data-action="lock-now">Şimdi kilitle</button>
  </section>`;
  }
  return `
  <section class="card stack" id="lock">
    <h2>Şifre kilidi</h2>
    <p class="muted small">Açılışta şifre sorar ve verileri şifreler (AES-256). GitHub'daki <code>data.json</code> da şifreli olur; token ele geçse bile okunamaz.</p>
    <p class="warn-text">Şifreyi unutursan veriler kurtarılamaz. Bir yere not et. Telefon ve bilgisayarda aynı şifreyi kullan.</p>
    <form data-form="lock-on" class="stack">
      <input type="password" name="pw1" autocomplete="new-password" placeholder="Şifre (en az 6 karakter)" aria-label="Şifre">
      <input type="password" name="pw2" autocomplete="new-password" placeholder="Şifre (tekrar)" aria-label="Şifre tekrar">
      <button class="btn primary" type="submit">Şifre kilidini aç</button>
    </form>
  </section>`;
}

async function setPassword(form, mode) {
  const f = new FormData(form);
  const p1 = String(f.get('pw1') || '');
  const p2 = String(f.get('pw2') || '');
  if (p1.length < 6) { alert('Şifre en az 6 karakter olmalı.'); return; }
  if (p1 !== p2) { alert('Şifreler aynı değil.'); return; }
  if (mode === 'on' && !confirm('Şifreyi unutursan veriler KURTARILAMAZ. Not ettin mi?')) return;
  toast('Şifreleniyor…');
  const cfg = sync.loadSyncConfig();
  sync.useMemory(cfg, () => persist(false));
  await store.enableLock(p1, data);
  toast(mode === 'on' ? 'Şifre kilidi açıldı' : 'Şifre değiştirildi');
  render();
  // GitHub'daki kopya eski şifreyle: bellekteki eski şifreyle açılıp yeni şifreyle yeniden yazılır
  if (sync.loadSyncConfig()) {
    if (sync.loadSyncConfig()?.vaultPublished) await publishVault(true);
    await syncNow(true);
    toast(sync.loadSyncConfig()?.pending ? 'Şifre değişti ama GitHub güncellenemedi; internet gelince tekrar denenecek. Uygulamayı kapatma.' : 'Şifre değişti; GitHub yedeği yeni şifreyle güncellendi. Diğer cihaz bir kez yeni şifreyi soracak.');
  }
}

async function lockOff() {
  const pw = prompt('Kilidi kaldırmak için mevcut şifreni gir:');
  if (pw == null) return;
  if (pw !== store.lockInfo()?.password) { alert('Şifre yanlış.'); return; }
  const cfg = sync.loadSyncConfig();
  await store.disableLock(data, cfg);
  sync.usePlain();
  toast('Şifre kilidi kaldırıldı');
  render();
  syncNow();
}

async function unlockWith(pw) {
  try {
    toast('Açılıyor…');
    const { data: d, sync: cfg } = await store.unlock(pw);
    data = d;
    sync.useMemory(cfg, () => persist(false));
    view = 'home';
    render();
    afterReady();
  } catch (e) {
    alert(e.message || 'Açılamadı.');
  }
}

// ---------------------------------------------------------------------------
// Dinlenme zamanlayıcısı
// ---------------------------------------------------------------------------
let timer = null;
function startTimer(sec) {
  if (!S().timer) return;
  stopTimer();
  timer = { end: Date.now() + sec * 1000, iv: null };
  const bar = document.getElementById('timer');
  bar.hidden = false;
  const tick = () => {
    const left = Math.round((timer.end - Date.now()) / 1000);
    const abs = Math.abs(left);
    bar.querySelector('.t').textContent = `${left < 0 ? '+' : ''}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
    bar.classList.toggle('over', left <= 0);
    if (left <= 0 && !timer.beeped) { timer.beeped = true; beep(); }
  };
  tick();
  timer.iv = setInterval(tick, 250);
}
function stopTimer() {
  if (timer) clearInterval(timer.iv);
  timer = null;
  document.getElementById('timer').hidden = true;
}
let audioCtx = null;
/** iOS sesi yalnızca kullanıcı dokunuşundan sonra açar: set kaydedilirken bağlamı hazırla. */
function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { audioCtx = null; }
}
function beep() {
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* yoksay */ }
  try {
    const ctx = audioCtx;
    if (!ctx) return;
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.35);
  } catch { /* yoksay */ }
}

// ---------------------------------------------------------------------------
// Olaylar
// ---------------------------------------------------------------------------
function draftSet(el) {
  const row = el.closest('.set');
  if (!row) return {};
  const e = data.draft.exercises[+row.dataset.ei];
  return { e, s: e.sets[+row.dataset.si], ei: +row.dataset.ei, si: +row.dataset.si };
}

/** Top set ağırlığı değişince elle değiştirilmemiş geri setleri günceller. */
function syncBackoffs(e) {
  const ex = e.def;
  if (ex.type !== 'main' || e.backoffDrop == null) return;
  const top = e.sets.find((x) => x.kind === 'top');
  if (!top || !(top.weight > 0)) return;
  // Top set yapıldıysa (RPE girildiyse) o günün gerçek performansından, yoksa plandaki orandan
  const live = top.done ? backoffFromTop(ex.lift, top, data.draft.pos.week, !!data.exState[ex.id]?.backoffHard, S()) : null;
  const bw = live ?? backoffWeight(ex.lift, top.weight, e.backoffDrop, S());
  e.sets.forEach((x) => { if (x.kind === 'backoff' && !x.done && !x.manual) x.weight = bw; });
}

function rerenderExercise(ei) {
  const sec = document.getElementById(`ex-${ei}`);
  if (!sec) return render();
  const tmp = document.createElement('div');
  tmp.innerHTML = renderExercise(data.draft.exercises[ei], ei);
  sec.replaceWith(tmp.firstElementChild);
  const d = data.draft;
  const total = d.exercises.reduce((a, e) => a + e.sets.length, 0);
  const done = d.exercises.reduce((a, e) => a + e.sets.filter((s) => s.done).length, 0);
  const bar = app.querySelector('.progress span');
  if (bar) bar.style.width = `${total ? (done / total) * 100 : 0}%`;
  const lbl = app.querySelector('.wk-head .small');
  if (lbl) lbl.textContent = `${done}/${total} set`;
}

/** Set kaydedilince: hareket bittiyse sıradaki harekete geç. */
/** Aktif setin kutularındaki değeri modele al (dokunuş "change" olayından önce gelirse de kaybolmasın). */
function readInputs(row, s) {
  const wi = row?.querySelector('input.w');
  const ri = row?.querySelector('input.r');
  if (wi && wi.value !== '' && num(wi.value) != null && num(wi.value) !== s.weight) { s.weight = num(wi.value); s.manual = s.kind !== 'top'; }
  if (ri && ri.value !== '' && num(ri.value) != null) s.reps = Math.round(num(ri.value));
}

/** Aktif seti yeniden çizmeden (yazılan/odak korunur) diğer setlerin özet satırlarını ve ilerlemeyi güncelle. */
function refreshMinis(ei) {
  const e = data.draft.exercises[ei];
  const sec = document.getElementById(`ex-${ei}`);
  if (!sec) return;
  const names = setNames(e);
  // Top set ağırlığı değiştiyse ısınma listesini de güncelle (açık/kapalı durumu korunur)
  const wu = sec.querySelector('.warmup');
  if (wu) {
    const tmp = document.createElement('div');
    tmp.innerHTML = renderWarmup(e, ei);
    const fresh = tmp.firstElementChild;
    if (fresh) { fresh.open = wu.open; wu.replaceWith(fresh); } else wu.remove();
  }
  sec.querySelectorAll('.set-mini').forEach((el) => {
    const si = +el.dataset.si;
    const tmp = document.createElement('div');
    tmp.innerHTML = renderSetMini(e.sets[si], ei, si, names[si]);
    el.replaceWith(tmp.firstElementChild);
  });
}

/** Kaydedilen setin ağırlığını, sonraki (elle değiştirilmemiş) aynı tür setlere taşı. */
function carryWeight(e, si) {
  const s = e.sets[si];
  if (s.weight == null || s.kind === 'top') return;
  // Yapılan setin zorluğuna göre sıradaki setler: çok zorsa hafifler, çok kolaysa bir adım artar
  const rest = e.sets.slice(si + 1).filter((x) => !x.done && !x.manual && x.kind === s.kind);
  if (!rest.length) return;
  // Hedef RPE aralığı: yardımcı hareketlerde programdaki aralık; ana harekette bloğun geri set hedefi
  let range = e.def.rpe ? [e.def.rpe[0], e.def.rpe[1]] : [rest[0].targetRpe ?? 8, rest[0].targetRpe ?? 8];
  if (s.kind === 'backoff') {
    // İlk geri set dinç hedefte (örn. 3–4 kalsın); sonrakilerde yorgunlukla ~1 RPE daha zor normal
    const blk = blockFor(data.draft.pos.week);
    const nth = e.sets.filter((x) => x.kind === 'backoff' && x.done).length;
    const t = (blk.backoffTarget ?? 7) + (nth > 1 ? 1 : 0);
    range = [t - 0.5, t + 1];
  }
  const nextPlan = { reps: rest[0].reps, range };
  const { weight: next, dir } = adjustNextSet(s, nextPlan, stepFor(e.def) || 0);
  let changed = 0;
  rest.forEach((x) => { if (x.weight !== next) changed++; x.weight = next; });
  if (!changed || !dir) return;
  if (dir < 0) toast(`Zor geldi: sonraki setler ${fmtKg(next)} kg (−${fmtKg(round2(s.weight - next))} kg)`);
  else toast(`Rahat geldi: sonraki setler ${fmtKg(next)} kg (+${fmtKg(round2(next - s.weight))} kg)`);
}

function afterSave(ei) {
  const d = data.draft;
  const e = d.exercises[ei];
  persist();
  if (e.sets.every((x) => x.done)) {
    d.openEx = null;
    persist();
    render();
    const next = activeEx(d);
    if (next != null) document.getElementById(`ex-${next}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  rerenderExercise(ei);
  // Yeni açılan seti, dinlenme sayacının altında kalmayacak şekilde görünür yap
  requestAnimationFrame(() => document.querySelector('.set.active')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
}

app.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn || btn.tagName === 'SELECT' || btn.type === 'file') return;
  const a = btn.dataset.action;
  switch (a) {
    case 'start': return startWorkout();
    case 'resume': view = 'workout'; return render();
    case 'home': view = 'home'; return render();
    case 'go': view = btn.dataset.view; return render();
    case 'undo': undoLast(); return;
    case 'warm': {
      const e = data.draft.exercises[+btn.dataset.ei];
      e.warmDone = e.warmDone || [];
      e.warmDone[+btn.dataset.wi] = !e.warmDone[+btn.dataset.wi];
      persist(); rerenderExercise(+btn.dataset.ei); return;
    }
    case 'lock-now': store.flush().then(() => location.reload()); return;
    case 'lock-off': lockOff(); return;
    case 'lock-reset':
      if (confirm('Bu cihazdaki şifreli veriler silinecek. Şifresiz yedeğin yoksa kurtarılamaz. Emin misin?') && confirm('Son kez: silinsin mi?')) {
        store.clear(); sync.usePlain(); sync.saveSyncConfig(null); data = store.defaultData(); view = 'create'; render();
      }
      return;
    case 'bw-del':
      if (confirm('Bu tartı kaydı silinsin mi?')) {
        data.bodyweight = data.bodyweight.filter((x) => x.date !== btn.dataset.date);
        data.tombstones = data.tombstones || { sessions: {}, bodyweight: {} };
        data.tombstones.bodyweight[btn.dataset.date] = stamp(data);
        persist(); render(); autoSync();
      }
      return;
    case 'swap-toggle': {
      const e = data.draft.exercises[+btn.dataset.ei];
      e.swapOpen = !e.swapOpen;
      rerenderExercise(+btn.dataset.ei);
      document.getElementById(`swap-name-${btn.dataset.ei}`)?.focus();
      return;
    }
    case 'swap': {
      const ei = +btn.dataset.ei;
      swapExercise(ei, btn.dataset.name ?? document.getElementById(`swap-name-${ei}`)?.value);
      return;
    }
    case 'sync-connect': syncConnect(); return;
    case 'publish-vault': publishVault(); return;
    case 'sync-push': autoSync(true); return;
    case 'sync-pull': syncPull(); return;
    case 'sync-off':
      if (confirm('GitHub bağlantısı kaldırılsın mı? (GitHub\'daki veriler silinmez.)')) { sync.saveSyncConfig(null); render(); }
      return;
    case 'finish': return finishWorkout();
    case 'cancel':
      if (confirm('Antrenman silinsin mi? Girilen setler kaybolur.')) { data.draft = null; persist(); stopTimer(); view = 'home'; render(); }
      return;
    case 'skip-day':
      if (data.draft) { toast('Önce devam eden antrenmanı bitir veya iptal et'); return; }
      if (confirm(`"${currentDay().name}" atlanıp sıradaki güne geçilsin mi?`)) { data.position = advancePosition(data.position, program().days.length); mark('progress'); persist(); render(); autoSync(); }
      return;
    case 'jump': {
      if (data.draft) { toast('Önce devam eden antrenmanı bitir veya iptal et'); return; }
      const w = +btn.dataset.week;
      if (!confirm(`Hafta ${w}'e geçilsin mi?${data.position.day > 0 ? ' Bu haftanın kalan günleri atlanır.' : ''} Ana hareket ağırlıkları e1RM üzerinden yeniden hesaplanır.`)) return;
      data.position = { ...data.position, week: w, day: 0 };
      clearMainPlans();
      mark('progress'); persist(); render(); autoSync(); return;
    }
    case 'restart-cycle': {
      if (data.draft) { toast('Önce devam eden antrenmanı bitir veya iptal et'); return; }
      if (!confirm('Yeni döngü 1. haftadan başlasın mı? Ana hareket ağırlıkları e1RM üzerinden yeniden hesaplanır.')) return;
      data.position = { cycle: data.position.cycle + 1, week: 1, day: 0 };
      clearMainPlans();
      mark('progress'); persist(); render(); autoSync(); return;
    }
    case 'dismiss-fatigue': { const id = btn.dataset.id; setEx(id, { ...(data.exState[id] || {}), fatigueDismissed: +btn.dataset.sig }); mark('progress'); persist(); render(); return; }
    case 'dismiss-stall': { const st = data.exState[btn.dataset.id]; if (st) setEx(btn.dataset.id, { ...st, stallCount: 0 }); mark('progress'); persist(); render(); return; }
    case 'export': store.exportJson({ ...data }); return;
    case 'summary': exportSummary(); return;
    case 'save-program': {
      let p;
      try { p = JSON.parse(document.getElementById('program-json').value); } catch (e) { alert(`JSON hatası: ${e.message}`); return; }
      const errs = validateProgram(p);
      if (errs.length) { alert(`Program geçersiz:\n• ${errs.slice(0, 8).join('\n• ')}`); return; }
      data.program = p;
      if (data.position.day >= p.days.length) { data.position.day = 0; mark('progress'); }
      mark('program'); persist(); toast('Program kaydedildi'); render(); autoSync(); return;
    }
    case 'reset-program':
      if (confirm('Varsayılan programa dönülsün mü?')) { data.program = null; data.position.day %= defaultProgram.days.length; mark('program', 'progress'); persist(); render(); autoSync(); }
      return;
    case 'reset-all':
      if (confirm('TÜM veriler silinecek (geçmiş dahil). Önce yedek almak ister misin? Silmek için Tamam.') && confirm('Emin misin? Bu geri alınamaz.')) {
        store.clear(); sync.usePlain(); sync.saveSyncConfig(null); data = store.defaultData(); view = 'create'; render();
      }
      return;
    case 'skip-ex': {
      const e = data.draft.exercises[+btn.dataset.ei];
      e.skipped = true;
      data.draft.openEx = null;
      persist(); render();
      const nx = activeEx(data.draft);
      if (nx != null) document.getElementById(`ex-${nx}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      toast(`${e.def.name} atlandı — gelecek sefere aynı ağırlıkla gelir`);
      return;
    }
    case 'open-ex': {
      const ox = data.draft.exercises[+btn.dataset.ei];
      if (ox?.skipped) ox.skipped = false; // atlananı geri al
      data.draft.openEx = +btn.dataset.ei;
      persist(); render();
      document.getElementById(`ex-${btn.dataset.ei}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    case 'open-set': {
      const e = data.draft.exercises[+btn.dataset.ei];
      e.openSi = +btn.dataset.si;
      persist(); rerenderExercise(+btn.dataset.ei); return;
    }
    case 'add-set': {
      const e = data.draft.exercises[+btn.dataset.ei];
      const last = e.sets[e.sets.length - 1];
      e.sets.push({ ...last, kind: last.kind === 'top' ? 'backoff' : last.kind, rpe: null, done: false, formBreak: false, manual: true });
      persist(); rerenderExercise(+btn.dataset.ei); return;
    }
    case 'elbow': {
      const ei = +btn.dataset.ei;
      const e = data.draft.exercises[ei];
      e.elbowPain = Math.max(0, Math.min(10, e.elbowPain + Number(btn.dataset.d)));
      persist(); rerenderExercise(ei); return;
    }
  }
  if (!data.draft) return;
  const { e, s, ei, si } = draftSet(btn);
  if (!s) return;
  readInputs(btn.closest('.set'), s);
  if (a === 'w') {
    s.weight = Math.max(0, round2((s.weight || 0) + Number(btn.dataset.d)));
    if (s.kind === 'top') syncBackoffs(e); else s.manual = true;
  } else if (a === 'r') {
    s.reps = Math.max(0, (s.reps || 0) + Number(btn.dataset.d));
  } else if (a === 'rpe' || (a === 'done' && !s.done)) {
    if (s.weight == null || !(s.reps > 0)) { toast('Önce ağırlık ve tekrar gir'); return; }
    if (a === 'done' && s.kind === 'top' && !confirm('Top sette "kaç tekrar kaldı" seçmezsen bu hareketin gelecek haftası hesaplanamaz (ağırlık aynı kalır). Yine de kaydedilsin mi?')) return;
    s.rpe = a === 'rpe' ? Number(btn.dataset.v) : null;
    const wasDone = s.done;
    s.done = true;
    unlockAudio();
    if (s.kind === 'top') syncBackoffs(e); else carryWeight(e, si);
    e.openSi = null;
    if (!wasDone) startTimer(restFor(e.def));
    return afterSave(ei);
  } else if (a === 'done') {
    s.done = false;
    s.rpe = null;
  } else if (a === 'form') {
    s.formBreak = !s.formBreak;
    if (s.kind === 'top') syncBackoffs(e);
  } else return;
  persist();
  rerenderExercise(ei);
});

app.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.name === 'rir') {
    t.closest('.rir-row').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.contains(t)));
    return;
  }
  if (t.matches('.set input')) {
    const { e, s, ei } = draftSet(t);
    if (!s) return;
    if (t.classList.contains('w')) {
      s.weight = num(t.value);
      if (s.kind === 'top') syncBackoffs(e); else s.manual = true;
    } else {
      const r = num(t.value);
      s.reps = r != null ? Math.round(r) : null;
    }
    persist();
    refreshMinis(ei);
  } else if (t.dataset.action === 'history-ex') {
    historyEx = t.value; render();
  } else if (t.dataset.action === 'import' && t.files[0]) {
    const file = t.files[0];
    t.value = '';
    file.text().then(async (txt) => {
      try {
        const d = await store.parseBackup(txt, askPassword);
        if (!confirm(`Yedekte ${d.sessions.length} antrenman var. Mevcut veriler bununla değiştirilsin mi?`)) return;
        data = { ...d, draft: data.draft, lastUndo: null };
        mark('settings', 'program', 'progress');
        persist(); view = 'home'; toast('Yedek yüklendi'); render(); syncNow();
      } catch (e) { alert(e.message); }
    });
  }
});

app.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const form = ev.target;
  if (form.dataset.form === 'setup') {
    const f = new FormData(form);
    const vals = {};
    for (const l of ['squat', 'bench', 'deadlift']) {
      const v = num(f.get(l));
      if (!(v > 0)) { toast(`${LIFT_NAMES[l]} için geçerli bir ağırlık gir`); return; }
      vals[l] = v;
    }
    S().fiveRm = vals;
    S().fiveRmRir = Number(f.get('rir') ?? 2);
    mark('settings');
    persist(); render(); autoSync();
  } else if (form.dataset.form === 'create') {
    createPassword(form);
  } else if (form.dataset.form === 'restore') {
    restoreFromGitHub(form);
  } else if (form.dataset.form === 'remote-unlock') {
    remoteUnlock(String(new FormData(form).get('pw') || ''));
  } else if (form.dataset.form === 'unlock') {
    unlockWith(String(new FormData(form).get('pw') || ''));
  } else if (form.dataset.form === 'lock-on') {
    setPassword(form, 'on');
  } else if (form.dataset.form === 'lock-change') {
    setPassword(form, 'change');
  } else if (form.dataset.form === 'bw') {
    const kg = num(new FormData(form).get('kg'));
    if (!(kg > 20 && kg < 400)) { toast('Geçerli bir kilo gir (örn. 84,5)'); return; }
    data.bodyweight = bw.upsert(data.bodyweight, today(), round2(kg), stamp(data));
    persist(); autoSync(); toast('Kaydedildi'); render();
  } else if (form.dataset.form === 'settings') {
    saveSettings(form);
  }
});

document.querySelector('.tabbar').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  view = b.dataset.view;
  render();
});

document.getElementById('timer').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || !timer) return;
  if (b.dataset.t === 'stop') stopTimer();
  else timer.end += Number(b.dataset.t) * 1000;
});

// ---------------------------------------------------------------------------
// Başlatma
// ---------------------------------------------------------------------------
let readyOnce = false;
/** Veri hazır olduktan sonra (kilit açıldıktan sonra): GitHub ile eşitle ve dinleyicileri kur. */
function migrateData() {
  if (data?.exState?.rdl__deadlift && !data.exState.deadlift_volume) setEx('deadlift_volume', { ...data.exState.rdl__deadlift });
  if (data && rebuildMissingStates()) { mark('progress'); persist(); render(); }
  if (data && liftMainsFromVariations()) { mark('progress'); refreshDraftMains(); persist(); render(); }
}

/** Açık antrenmandaki ana hareketin top seti henüz yapılmadıysa yeni (daha yüksek) plana güncelle. */
function refreshDraftMains() {
  const d = data?.draft;
  if (!d) return;
  for (const e of d.exercises) {
    if (e.def.type !== 'main') continue;
    const top = e.sets.find((x) => x.kind === 'top');
    if (!top || top.done || top.manual) continue;
    const plan = planFor(e.def, d.pos.week);
    if (!(plan.topWeight > (top.weight || 0))) continue;
    top.weight = plan.topWeight;
    e.reason = plan.reason || e.reason;
    e.backoffDrop = plan.backoffDrop ?? e.backoffDrop;
    for (const x of e.sets) if (x.kind === 'backoff' && !x.done && !x.manual) x.weight = backoffWeight(e.def.lift, top.weight, e.backoffDrop, S());
  }
}

/**
 * İlerleme kaydı eksik (ya da geri alma sonrası boş) ama geçmişte yapılmış hareketlerin sıradaki
 * ağırlığını, geçmiş antrenmanlardan yeniden hesapla. Ana hareketlerde tüm geçmiş sırayla oynatılır.
 */
function rebuildMissingStates() {
  let changed = false;
  const alive = data.sessions; // silinmiş (geri alınmış) olanlar zaten listede yok
  for (const ex of uniqueExercises(program())) {
    const st = data.exState[ex.id];
    const hasState = ex.type === 'main' ? !!st?.lastE1rm : st?.weight != null;
    if (hasState) continue;
    const hist = alive.filter((ss) => ss.exercises.some((e) => e.id === ex.id && e.sets.length));
    if (!hist.length) continue;
    if (ex.type === 'main') {
      const five = S().fiveRm[ex.lift];
      if (!(five > 0)) continue;
      let ms = initMainState(five, S().fiveRmRir ?? 2);
      for (const ss of hist) {
        const e = ss.exercises.find((x) => x.id === ex.id);
        ms = progressMain(ex.lift, ms, ss.week, { top: e.sets.find((x) => x.kind === 'top'), backoffs: e.sets.filter((x) => x.kind === 'backoff'), elbowPain: e.elbowPain }, S()).state;
      }
      setEx(ex.id, ms);
    } else {
      const ss = hist[hist.length - 1];
      const e = ss.exercises.find((x) => x.id === ex.id);
      setEx(ex.id, progressDouble(ex, null, ss.week, e.sets.filter((x) => x.kind === 'work'), stepFor(ex), S(), e.elbowPain).state);
    }
    changed = true;
  }
  return changed;
}

/** Varyasyonun hangi ana harekete ve hangi oranda sayılacağı (program "from" alanı; eski değiştirilmiş kayıtlar dahil). */
function variationSource(id, name) {
  const ex = uniqueExercises(program()).find((x) => x.id === id);
  if (ex?.from?.lift) return ex.from;
  if (id === 'rdl__deadlift' || /^deadlift/i.test(String(name || '')) && id !== 'deadlift') return { lift: 'deadlift', factor: 1 };
  return null;
}

/**
 * Son 3 haftadaki varyasyon antrenmanlarından (Gün 4 deadlift'i, hacim bench, duraklamalı squat)
 * ana hareketin tahmini maksimumunu yükselt: güç kanıtı nerede görüldüyse sayılsın.
 * Yalnızca güvenilir setler (RPE girilmiş, ≥ 7, 1–12 tekrar). Değişiklik olduysa true.
 */
function liftMainsFromVariations() {
  const since = Date.now() - 21 * 86400000;
  let changed = false;
  for (const main of uniqueExercises(program()).filter((m) => m.type === 'main')) {
    let best = 0;
    for (const ss of data.sessions) {
      if (new Date(ss.date).getTime() < since) continue;
      for (const e of ss.exercises) {
        const src = variationSource(e.id, e.name);
        if (!src || src.lift !== main.lift || !e.sets.length) continue;
        const v = bestE1rm(e.sets.filter((x) => x.rpe != null && x.rpe >= 7));
        if (v) best = Math.max(best, v / (src.factor || 1));
      }
    }
    const st = mainStateFor(main);
    if (!best || !st) continue;
    const r = upliftFromVariation(main.lift, st, best, data.position.week, S(), 'Varyasyon antrenmanı');
    if (r.changed) { setEx(main.id, r.state); changed = true; }
  }
  return changed;
}

async function afterReady() {
  lastDraftJson = JSON.stringify(data?.draft ? { ...data.draft, editedAt: undefined } : null);
  // Önce en son veriyi çek ve birleştir; düzeltmeler (migrate) ondan sonra — eski verili bir cihaz
  // kendi eski durumunu "en yeni" diye işaretleyip diğer cihazınkini ezmesin
  await syncNow();
  migrateData();
  if (autoFinishStaleDraft()) { view = 'home'; render(); }
  if (readyOnce) return;
  readyOnce = true;
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => {
    // Uygulamaya geri dönünce diğer cihazdaki değişiklikleri çek (en fazla dakikada bir)
    if (document.visibilityState === 'visible' && Date.now() - lastPull > 60000) syncNow();
    // Uygulamadan çıkarken yarım antrenmanı hemen yedekle (telefon veriyi silse de kaybolmasın)
    if (document.visibilityState === 'hidden' && draftSyncTimer) { clearTimeout(draftSyncTimer); draftSyncTimer = null; syncNow(); }
  });
}

async function init() {
  try {
    const res = await fetch('program.json', { cache: 'no-cache' });
    defaultProgram = await res.json();
  } catch (e) {
    app.innerHTML = '<section class="card warn"><h2>program.json yüklenemedi</h2><p>İnternet bağlantısını kontrol et ve sayfayı yenile.</p></section>';
    return;
  }
  if (view === 'create' && !(data.sessions.length || data.bodyweight.length || hasStart())) {
    try {
      const r = await fetch('vault.json', { cache: 'no-store' });
      if (r.ok) { siteVault = await r.json(); if (siteVault?.enc) view = 'remote'; }
    } catch { /* çevrimdışı veya yok: normal kurulum */ }
  }
  render();
  if (view === 'lock' || view === 'create' || view === 'remote') app.querySelector('.lock-input')?.focus();
  else afterReady();
  try { navigator.storage?.persist?.(); } catch { /* yoksay */ }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // updateViaCache: 'none' → tarayıcının HTTP önbelleği yüzünden eski sw.js takılı kalmasın
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch((e) => console.warn('SW kaydedilemedi', e));
    // Yeni sürüm devreye girince bir kez yenile: yalnızca önceden eski bir sürüm çalışıyorduysa
    // (ilk kurulumda değil) ve kullanıcı şifre yazmıyor / antrenmanda değilse.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || data?.draft || ['workout', 'lock', 'create', 'remote'].includes(view)) return;
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      reloaded = true;
      location.reload();
    });
  }
}
init();
