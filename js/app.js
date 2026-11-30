// Arayüz katmanı. Hesaplamaların tamamı js/logic/ altındaki saf fonksiyonlarda.
import {
  blockFor, planMain, progressMain, planDouble, progressDouble, initMainState, advancePosition,
  nextWeek, nextBlockStart, exerciseStep, mainStep, backoffWeight, bestE1rm, CYCLE_WEEKS,
} from './logic/progression.js';
import { rirLabel } from './logic/rpe.js';
import { fmtKg, round2 } from './logic/rounding.js';
import { validateProgram, uniqueExercises } from './logic/program.js';
import * as store from './storage.js';

const RPES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
const LIFT_NAMES = { squat: 'Squat', bench: 'Bench press', deadlift: 'Deadlift' };

let data = store.load();
let defaultProgram = null;
let view = data.draft ? 'workout' : 'home';
let lastSummary = null;
let historyEx = 'squat';
const app = document.getElementById('app');

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const program = () => data.program || defaultProgram;
const S = () => data.settings;
const persist = () => { if (!store.save(data)) toast('Kaydedilemedi! Depolama dolu olabilir; yedek al.'); };
const fmtDate = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
const hasStart = () => ['squat', 'bench', 'deadlift'].every((l) => S().fiveRm[l] > 0);

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 3200);
}

function applyTheme() {
  const t = S().theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

function stepFor(ex) {
  return ex.type === 'main' ? mainStep(ex.lift, S()) : exerciseStep(ex, S(), S().increments);
}

function mainStateFor(ex) {
  const st = data.exState[ex.id];
  if (st) return st;
  const five = S().fiveRm[ex.lift];
  return five > 0 ? initMainState(five) : null;
}

function isHidden(ex, pos) {
  return ex.minWeek && pos.cycle === 1 && pos.week < ex.minWeek;
}

function planFor(ex, week) {
  if (ex.type === 'main') return planMain(ex.lift, mainStateFor(ex), week, S());
  return planDouble(ex, data.exState[ex.id], week);
}

function prescription(ex, plan) {
  if (ex.type === 'main') {
    const b = plan.block;
    if (b.deload) return `Hafif hafta · ${b.sets} × ${b.reps} @ RPE ${b.rpe}`;
    return `Top 1 × ${b.topRepsMin}–${b.topReps} @ RPE ${b.topRpe} · Geri ${b.backoffSets} × ${b.backoffReps} (−%${fmtKg(plan.backoffDrop * 100)}, RPE ${b.backoffRpe})`;
  }
  const reps = ex.repMin === ex.repMax ? `${ex.repMin}` : `${ex.repMin}–${ex.repMax}`;
  const rpe = ex.type === 'light' ? 'hafif' : ex.rpe ? `RPE ${ex.rpe[0] === ex.rpe[1] ? ex.rpe[0] : ex.rpe.join('–')}` : '';
  return `${plan.sets.length} × ${reps} · ${rpe}`;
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
  const fn = { home: renderHome, workout: renderWorkout, summary: renderSummary, history: renderHistory, settings: renderSettings }[view] || renderHome;
  app.innerHTML = fn();
  if (view === 'history') bindChart();
  window.scrollTo({ top: view === 'workout' ? window.scrollY : 0 });
}

function renderSetup() {
  const f = S().fiveRm;
  return `
  <section class="card">
    <h2>Başlangıç</h2>
    <p class="muted">Her ana hareket için <b>rahatça 5 tekrar yapabildiğin ağırlığı</b> (yaklaşık 5RM) gir. Uygulama bunu 5 tekrar @ RPE 10 kabul eder ve 1. hafta ağırlığını (5 @ RPE 7, yaklaşık %91) hesaplar.</p>
    <form data-form="setup" class="stack">
      ${['squat', 'bench', 'deadlift'].map((l) => `
        <label class="field"><span>${LIFT_NAMES[l]} 5RM (kg)</span>
          <input name="${l}" inputmode="decimal" autocomplete="off" required value="${f[l] ?? ''}" placeholder="örn. 100"></label>`).join('')}
      <label class="check"><input type="checkbox" name="micro" ${S().benchMicroplates ? 'checked' : ''}> Salonda 1,25 kg plaka var (bench için 1,25 kg adım)</label>
      <label class="field"><span>Dumbbell adımı (kg)</span>
        <select name="db">${[1, 2, 2.5].map((v) => `<option value="${v}" ${S().dumbbellStep === v ? 'selected' : ''}>${fmtKg(v)} kg</option>`).join('')}</select></label>
      <button class="btn primary big" type="submit">Kaydet ve başla</button>
    </form>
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

  const rows = day.exercises.map((ex) => {
    if (isHidden(ex, pos)) return `<li class="dim"><span>${esc(ex.name)}</span><span class="muted">${ex.minWeek}. haftadan sonra</span></li>`;
    const plan = planFor(ex, pos.week);
    const s0 = plan.sets[0];
    const w = s0.weight != null ? `${fmtKg(s0.weight)} kg × ${s0.reps}` : `${s0.reps} tekrar · ağırlık gir`;
    return `<li><span>${esc(ex.name)}</span><span class="num">${plan.sets.length > 1 && ex.type !== 'main' ? `${plan.sets.length} × ` : ''}${w}</span></li>`;
  }).join('');

  return `
  ${data.draft ? `<section class="card accent"><h2>Devam eden antrenman</h2><p>${esc(data.draft.title)}</p>
    <button class="btn primary big" data-action="resume">Devam et</button></section>` : ''}
  <section class="card">
    <p class="eyebrow">Döngü ${pos.cycle} · Hafta ${pos.week}/${CYCLE_WEEKS} · ${esc(block.label)}</p>
    <h1>${esc(day.name)}</h1>
    <ul class="plan">${rows}</ul>
    ${data.draft ? '' : '<button class="btn primary big" data-action="start">Antrenmanı başlat</button>'}
    <div class="row gap"><button class="btn ghost" data-action="skip-day">Bu günü atla</button></div>
  </section>
  ${stalls.map((e) => `
  <section class="card warn" role="status">
    <h2>⚠ ${esc(e.name)}: 2 haftadır ilerleme yok</h2>
    <p>Kalori açığında bu normal. Bir sonraki bloğa veya hafif haftaya geçmeyi düşünebilirsin. Otomatik geçiş yapılmaz.</p>
    <div class="row gap wrap">
      ${nb !== 9 ? `<button class="btn" data-action="jump" data-week="${nb}">Sonraki bloğa geç (Hafta ${nb})</button>` : ''}
      <button class="btn" data-action="jump" data-week="9">Hafif haftaya geç (Hafta 9)</button>
      <button class="btn ghost" data-action="dismiss-stall" data-id="${e.id}">Devam et</button>
    </div>
  </section>`).join('')}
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
  </details>`;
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
      sets: plan.sets.map((s) => ({ kind: s.kind, weight: s.weight, reps: s.reps, targetRpe: s.rpe, rpe: null, done: false, formBreak: false, manual: false })),
    };
  });
  data.draft = { startedAt: new Date().toISOString(), pos, dayName: day.name, title: dayTitle(pos), exercises };
  persist();
  view = 'workout';
  render();
}

function setLabel(s, i, ex) {
  if (s.kind === 'top') return 'Top';
  if (s.kind === 'backoff') return `Geri ${i}`;
  return `${i + 1}. set`;
}

function renderWorkout() {
  const d = data.draft;
  if (!d) { view = 'home'; return renderHome(); }
  const total = d.exercises.reduce((a, e) => a + e.sets.length, 0);
  const done = d.exercises.reduce((a, e) => a + e.sets.filter((s) => s.done).length, 0);
  return `
  <header class="wk-head">
    <p class="eyebrow">Döngü ${d.pos.cycle} · ${esc(blockFor(d.pos.week).label)}</p>
    <h1>${esc(d.title)}</h1>
    <div class="progress" aria-label="İlerleme"><span style="width:${total ? (done / total) * 100 : 0}%"></span></div>
    <p class="muted small">${done}/${total} set</p>
  </header>
  ${d.exercises.map((e, ei) => renderExercise(e, ei)).join('')}
  <div class="stack pad">
    <button class="btn primary big" data-action="finish">Antrenmanı bitir</button>
    <button class="btn ghost" data-action="cancel">Antrenmanı iptal et</button>
  </div>`;
}

function renderExercise(e, ei) {
  const ex = e.def;
  const allDone = e.sets.every((s) => s.done);
  let backIdx = 0;
  return `
  <section class="card ex ${allDone ? 'complete' : ''}" id="ex-${ei}">
    <div class="ex-head">
      <h2>${esc(ex.name)}</h2>
      <p class="rx">${esc(e.prescription)}</p>
      ${ex.note ? `<p class="note">${esc(ex.note)}</p>` : ''}
      ${e.reason ? `<details class="why"><summary>Neden bu ağırlık?</summary><p>${esc(e.reason)}</p></details>` : ''}
    </div>
    ${e.sets.map((s, si) => {
      if (s.kind === 'backoff') backIdx += 1;
      return renderSet(e, ei, s, si, setLabel(s, s.kind === 'backoff' ? backIdx : si, ex));
    }).join('')}
    <div class="ex-foot">
      <button class="btn ghost small" data-action="add-set" data-ei="${ei}">+ Set ekle</button>
      ${S().elbowTracking ? `
      <div class="elbow">
        <span>Dirsek ağrısı</span>
        <div class="stepper">
          <button data-action="elbow" data-ei="${ei}" data-d="-1" aria-label="Azalt">−</button>
          <output class="${e.elbowPain > (S().elbowLimit ?? 3) ? 'bad' : ''}">${e.elbowPain}/10</output>
          <button data-action="elbow" data-ei="${ei}" data-d="1" aria-label="Artır">+</button>
        </div>
      </div>
      ${e.elbowPain > (S().elbowLimit ?? 3) ? '<p class="warn-text">Dirsek ağrısı 3\'ün üzerinde: bu hareket için artış önerilmeyecek. Yükü azaltmayı düşün.</p>' : ''}` : ''}
    </div>
  </section>`;
}

function renderSet(e, ei, s, si, label) {
  const ex = e.def;
  const st = stepFor(ex) || 1;
  const target = s.targetRpe != null ? `@${fmtKg(s.targetRpe)}` : '';
  return `
  <div class="set ${s.done ? 'done' : ''} ${s.kind}" data-ei="${ei}" data-si="${si}">
    <div class="set-row">
      <div class="set-label"><b>${label}</b><span class="muted small">${esc(target)}</span></div>
      <div class="stepper" title="Ağırlık (kg)">
        <button data-action="w" data-d="-${st}" aria-label="Ağırlık azalt">−</button>
        <input class="w" inputmode="decimal" autocomplete="off" aria-label="${label} ağırlık" value="${s.weight != null ? fmtKg(s.weight) : ''}" placeholder="kg">
        <button data-action="w" data-d="${st}" aria-label="Ağırlık artır">+</button>
      </div>
      <div class="stepper reps" title="Tekrar">
        <button data-action="r" data-d="-1" aria-label="Tekrar azalt">−</button>
        <input class="r" inputmode="numeric" autocomplete="off" aria-label="${label} tekrar" value="${s.reps ?? ''}" placeholder="tk">
        <button data-action="r" data-d="1" aria-label="Tekrar artır">+</button>
      </div>
    </div>
    <div class="rpe-row" role="group" aria-label="RPE">
      ${RPES.map((r) => `<button class="chip ${s.rpe === r ? 'on' : ''} ${s.targetRpe === r ? 'target' : ''}" data-action="rpe" data-v="${r}">${fmtKg(r)}</button>`).join('')}
    </div>
    <div class="set-foot">
      <span class="rir muted small">${s.rpe != null ? `RPE ${fmtKg(s.rpe)} = ${rirLabel(s.rpe)}` : 'RPE seç (kaç tekrar kaldı?)'}</span>
      ${s.kind === 'top' ? `<button class="chip flag ${s.formBreak ? 'on' : ''}" data-action="form">Form bozuldu</button>` : ''}
      <button class="btn done-btn ${s.done ? 'on' : ''}" data-action="done">${s.done ? '✓ Kaydedildi' : 'Seti kaydet'}</button>
    </div>
  </div>`;
}

function finishWorkout() {
  const d = data.draft;
  const pending = d.exercises.reduce((a, e) => a + e.sets.filter((s) => !s.done).length, 0);
  if (pending && !confirm(`${pending} set kaydedilmedi. Kaydedilmeyen setler hesaba katılmaz. Bitirilsin mi?`)) return;
  const week = d.pos.week;
  const results = [];
  const sessionEx = [];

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
    if (ex.type === 'main') {
      const prev = mainStateFor(ex);
      const r = progressMain(ex.lift, prev, week, {
        top: done.find((s) => s.kind === 'top'),
        backoffs: done.filter((s) => s.kind === 'backoff'),
        elbowPain: e.elbowPain,
      }, S());
      data.exState[ex.id] = r.state;
      summary = r.summary;
      stalled = r.stalled;
      const nw = nextWeek(week);
      const np = planMain(ex.lift, r.state, nw, S());
      next = np.topWeight != null ? `Hafta ${nw}: ${np.deload ? `${np.sets.length} × ${np.sets[0].reps}` : `top ${np.sets[0].reps}`} @ ${fmtKg(np.topWeight)} kg${np.deload ? '' : `, geri ${fmtKg(np.sets[1].weight)} kg`}` : null;
      if (np.reason && np.reason !== r.summary) summary = `${np.reason} (Bu haftanın değerlendirmesi: ${r.summary})`;
    } else {
      const r = progressDouble(ex, data.exState[ex.id], week, done.filter((s) => s.kind === 'work'), stepFor(ex), S(), e.elbowPain);
      data.exState[ex.id] = r.state;
      summary = r.summary;
      next = r.state.weight != null ? `Sonraki: ${fmtKg(r.state.weight)} kg × ${r.state.targetReps}` : null;
    }
    results.push({ name: ex.name, summary, next, stalled });
    sessionEx.push({ id: ex.id, name: ex.name, type: ex.type, lift: ex.lift, sets: done, elbowPain: e.elbowPain, summary });
  }

  const session = { id: Date.now(), date: new Date().toISOString(), startedAt: d.startedAt, ...d.pos, dayName: d.dayName, exercises: sessionEx };
  data.sessions.push(session);
  data.position = advancePosition(d.pos, program().days.length);
  data.draft = null;
  persist();
  stopTimer();
  lastSummary = { title: d.title, results };
  view = 'summary';
  render();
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
    ${r.stalled ? '<p class="warn-text">2 haftadır ilerleme yok: sonraki bloğa veya hafif haftaya geçmeyi düşün (ana ekrandan).</p>' : ''}
  </section>`).join('')}
  <div class="pad"><button class="btn primary big" data-action="home">Ana ekran</button></div>`;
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
    pts.push({ date: s.date, label: `H${s.week}`, cycle: s.cycle, weight, e1rm: bestE1rm(e.sets) });
  }
  return pts;
}

function renderChart(pts) {
  if (pts.length < 2) return `<p class="muted">Grafik için en az 2 antrenman gerekli.</p>`;
  const W = 340, H = 200, L = 40, R = 12, T = 14, B = 26;
  const vals = pts.flatMap((p) => [p.weight, p.e1rm]).filter((v) => v != null);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(2.5, (hi - lo) * 0.1);
  lo = Math.max(0, Math.floor((lo - pad) / 5) * 5); hi = Math.ceil((hi + pad) / 5) * 5;
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo || 1);
  const line = (k) => {
    let dstr = '', pen = false;
    pts.forEach((p, i) => { if (p[k] == null) { pen = false; return; } dstr += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`; pen = true; });
    return dstr;
  };
  const ticks = [];
  const stepT = Math.max(5, Math.ceil((hi - lo) / 4 / 5) * 5);
  for (let v = lo; v <= hi; v += stepT) ticks.push(v);
  const lastI = pts.length - 1;
  const xl = pts.length <= 8 ? pts.map((_, i) => i) : [0, Math.floor(lastI / 2), lastI];
  const lastE = [...pts].reverse().find((p) => p.e1rm != null);
  return `
  <div class="legend"><span><i class="sw s1"></i>Çalışma ağırlığı</span><span><i class="sw s2"></i>e1RM</span></div>
  <div class="chart-wrap">
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ağırlık ve e1RM grafiği">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`).join('')}
    ${xl.map((i) => `<text class="ax" x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === lastI ? 'end' : 'middle'}">${esc(fmtDate(pts[i].date))}</text>`).join('')}
    <path class="ln s1" d="${line('weight')}"/>
    <path class="ln s2" d="${line('e1rm')}"/>
    ${pts.map((p, i) => `<circle class="dot s1" cx="${x(i)}" cy="${y(p.weight)}" r="3.5"/>${p.e1rm != null ? `<circle class="dot s2" cx="${x(i)}" cy="${y(p.e1rm)}" r="3.5"/>` : ''}`).join('')}
    <text class="dl" x="${x(lastI) - 4}" y="${y(pts[lastI].weight) + 14}" text-anchor="end">${fmtKg(pts[lastI].weight)}</text>
    ${lastE ? `<text class="dl" x="${x(lastI) - 4}" y="${y(lastE.e1rm) - 8}" text-anchor="end">${fmtKg(lastE.e1rm)}</text>` : ''}
    <line class="xhair" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <rect class="hit" x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"
      data-l="${L}" data-w="${W - L - R}" data-n="${pts.length}" data-vw="${W}"/>
  </svg>
  <div class="tip" hidden></div>
  </div>`;
}

let chartPts = [];
function bindChart() {
  const svg = app.querySelector('svg.chart');
  if (!svg) return;
  const hit = svg.querySelector('.hit');
  const xh = svg.querySelector('.xhair');
  const tip = app.querySelector('.tip');
  const L = +hit.dataset.l, Wd = +hit.dataset.w, n = +hit.dataset.n, VW = +hit.dataset.vw;
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (VW / r.width);
    const i = Math.max(0, Math.min(n - 1, Math.round(((cx - L) / Wd) * (n - 1))));
    const p = chartPts[i];
    const px = L + (i * Wd) / (n - 1);
    xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(fmtDate(p.date))} · Döngü ${p.cycle} ${esc(p.label)}</b><br><i class="sw s1"></i>Ağırlık ${fmtKg(p.weight)} kg<br><i class="sw s2"></i>e1RM ${p.e1rm != null ? `${fmtKg(p.e1rm)} kg` : '–'}`;
    const left = (px / VW) * r.width;
    tip.style.left = `${Math.min(Math.max(left, 70), r.width - 70)}px`;
  };
  const leave = () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
}

function renderHistory() {
  const exs = uniqueExercises(program());
  const logged = new Set(data.sessions.flatMap((s) => s.exercises.filter((e) => e.sets.length).map((e) => e.id)));
  const options = exs.filter((e) => logged.has(e.id) || e.type === 'main');
  if (!options.find((e) => e.id === historyEx)) historyEx = options[0]?.id;
  chartPts = historySeries(historyEx);
  const sessions = [...data.sessions].reverse();
  return `
  <section class="card">
    <h1>Geçmiş</h1>
    <label class="field"><span>Hareket</span>
      <select data-action="history-ex">${options.map((e) => `<option value="${e.id}" ${e.id === historyEx ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>
    ${renderChart(chartPts)}
    ${chartPts.length ? `<details><summary>Tablo</summary><table class="tbl"><tr><th>Tarih</th><th>Hafta</th><th>Ağırlık</th><th>e1RM</th></tr>
      ${[...chartPts].reverse().map((p) => `<tr><td>${esc(fmtDate(p.date))}</td><td>D${p.cycle} ${esc(p.label)}</td><td class="num">${fmtKg(p.weight)}</td><td class="num">${fmtKg(p.e1rm)}</td></tr>`).join('')}</table></details>` : ''}
  </section>
  <section class="card">
    <h2>Antrenmanlar (${sessions.length})</h2>
    ${sessions.length ? sessions.map((s) => `
      <details class="session">
        <summary><span>${esc(fmtDate(s.date))}</span> <span>H${s.week} · ${esc(s.dayName)}</span></summary>
        ${s.exercises.filter((e) => e.sets.length).map((e) => `
          <div class="sess-ex"><b>${esc(e.name)}</b>
            <span class="num small">${e.sets.map((x) => `${fmtKg(x.weight)}×${x.reps}${x.rpe != null ? `@${fmtKg(x.rpe)}` : ''}${x.formBreak ? '⚠' : ''}`).join(' · ')}</span>
            ${e.elbowPain ? `<span class="small muted">Dirsek ${e.elbowPain}/10</span>` : ''}
          </div>`).join('')}
      </details>`).join('') : '<p class="muted">Henüz antrenman yok.</p>'}
  </section>`;
}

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
      <label class="check"><input type="checkbox" name="resetMain"> 5RM değişikliklerini uygula (o hareketin ilerlemesini 5RM'den yeniden başlatır)</label>
      <p class="muted small">Güncel e1RM: ${mains.map((m) => `${esc(m.name)} ${fmtKg(data.exState[m.id]?.lastE1rm ?? mainStateFor(m)?.lastE1rm)} kg`).join(' · ')}</p>

      <h2>Yuvarlama ve adımlar</h2>
      <label class="check"><input type="checkbox" name="benchMicroplates" ${s.benchMicroplates ? 'checked' : ''}> Bench için 1,25 kg adım (küçük plaka var)</label>
      <div class="grid2">
        <label class="field"><span>Halter (kg)</span><input name="barbellStep" inputmode="decimal" value="${fmtKg(s.barbellStep)}"></label>
        <label class="field"><span>Dumbbell (kg)</span><input name="dumbbellStep" inputmode="decimal" value="${fmtKg(s.dumbbellStep)}"></label>
        <label class="field"><span>Makine (kg)</span><input name="machineStep" inputmode="decimal" value="${fmtKg(s.machineStep)}"></label>
        <label class="field"><span>Kablo (kg)</span><input name="cableStep" inputmode="decimal" value="${fmtKg(s.cableStep)}"></label>
        <label class="field"><span>Geri set düşüşü (%)</span><input name="backoffDrop" inputmode="decimal" value="${fmtKg(s.backoffDrop * 100)}"></label>
        <label class="field"><span>Geri set RPE ≥ 9 ise (%)</span><input name="backoffDropHigh" inputmode="decimal" value="${fmtKg(s.backoffDropHigh * 100)}"></label>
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

  <section class="card stack">
    <h2>Yedekleme</h2>
    <p class="muted small">Veriler yalnızca bu tarayıcıda saklanır. Düzenli olarak yedek al.</p>
    <button class="btn" data-action="export">JSON yedeği indir</button>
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
  <p class="muted small center pad">Powerbuilding Takip · veriler cihazında</p>`;
}

function saveSettings(form) {
  const f = new FormData(form);
  const s = S();
  for (const k of ['barbellStep', 'dumbbellStep', 'machineStep', 'cableStep']) {
    const v = num(f.get(k));
    if (v > 0) s[k] = v;
  }
  const pct = (v) => Math.round(v * 100) / 10000;
  const bd = num(f.get('backoffDrop')); if (bd > 0 && bd < 50) s.backoffDrop = pct(bd);
  const bh = num(f.get('backoffDropHigh')); if (bh > 0 && bh < 50) s.backoffDropHigh = pct(bh);
  s.benchMicroplates = !!f.get('benchMicroplates');
  s.timer = !!f.get('timer');
  s.elbowTracking = !!f.get('elbowTracking');
  s.theme = f.get('theme');
  const rm = num(f.get('restMain')); if (rm > 0) s.restMain = rm;
  const ra = num(f.get('restAccessory')); if (ra > 0) s.restAccessory = ra;
  s.increments = {};
  for (const [k, v] of f.entries()) {
    if (k.startsWith('inc_') && num(v) > 0) s.increments[k.slice(4)] = num(v);
  }
  const reset = !!f.get('resetMain');
  for (const l of ['squat', 'bench', 'deadlift']) {
    const v = num(f.get(`five_${l}`));
    if (v > 0 && v !== s.fiveRm[l]) {
      s.fiveRm[l] = v;
      if (reset) for (const m of uniqueExercises(program()).filter((e) => e.type === 'main' && e.lift === l)) delete data.exState[m.id];
    }
  }
  const c = num(f.get('cycle')), w = num(f.get('week')), d = num(f.get('day'));
  if (c >= 1 && w >= 1 && w <= CYCLE_WEEKS && d >= 0) data.position = { cycle: Math.round(c), week: Math.round(w), day: Math.round(d) };
  persist();
  toast('Ayarlar kaydedildi');
  render();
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
    if (left === 0 && !timer.beeped) { timer.beeped = true; beep(); }
  };
  tick();
  timer.iv = setInterval(tick, 250);
}
function stopTimer() {
  if (timer) clearInterval(timer.iv);
  timer = null;
  document.getElementById('timer').hidden = true;
}
function beep() {
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* yoksay */ }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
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
  const bw = backoffWeight(ex.lift, top.weight, e.backoffDrop, S());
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

app.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn || btn.tagName === 'SELECT' || btn.type === 'file') return;
  const a = btn.dataset.action;
  switch (a) {
    case 'start': return startWorkout();
    case 'resume': view = 'workout'; return render();
    case 'home': view = 'home'; return render();
    case 'finish': return finishWorkout();
    case 'cancel':
      if (confirm('Antrenman silinsin mi? Girilen setler kaybolur.')) { data.draft = null; persist(); stopTimer(); view = 'home'; render(); }
      return;
    case 'skip-day':
      if (confirm(`"${currentDay().name}" atlanıp sıradaki güne geçilsin mi?`)) { data.position = advancePosition(data.position, program().days.length); persist(); render(); }
      return;
    case 'jump': {
      const w = +btn.dataset.week;
      if (!confirm(`Hafta ${w}'e geçilsin mi? Ağırlıklar e1RM üzerinden yeniden hesaplanır.`)) return;
      data.position = { ...data.position, week: w, day: 0 };
      for (const st of Object.values(data.exState)) if (st && 'stallCount' in st) st.stallCount = 0;
      persist(); render(); return;
    }
    case 'dismiss-stall': { const st = data.exState[btn.dataset.id]; if (st) st.stallCount = 0; persist(); render(); return; }
    case 'export': store.exportJson({ ...data, draft: data.draft }); return;
    case 'save-program': {
      let p;
      try { p = JSON.parse(document.getElementById('program-json').value); } catch (e) { alert(`JSON hatası: ${e.message}`); return; }
      const errs = validateProgram(p);
      if (errs.length) { alert(`Program geçersiz:\n• ${errs.slice(0, 8).join('\n• ')}`); return; }
      data.program = p;
      if (data.position.day >= p.days.length) data.position.day = 0;
      persist(); toast('Program kaydedildi'); render(); return;
    }
    case 'reset-program':
      if (confirm('Varsayılan programa dönülsün mü?')) { data.program = null; data.position.day %= defaultProgram.days.length; persist(); render(); }
      return;
    case 'reset-all':
      if (confirm('TÜM veriler silinecek (geçmiş dahil). Önce yedek almak ister misin? Silmek için Tamam.') && confirm('Emin misin? Bu geri alınamaz.')) {
        store.clear(); data = store.defaultData(); view = 'home'; render();
      }
      return;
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
  const { e, s, ei } = draftSet(btn);
  if (!s) return;
  if (a === 'w') {
    s.weight = Math.max(0, round2((s.weight || 0) + Number(btn.dataset.d)));
    if (s.kind === 'top') syncBackoffs(e); else s.manual = true;
  } else if (a === 'r') {
    s.reps = Math.max(0, (s.reps || 0) + Number(btn.dataset.d));
  } else if (a === 'rpe') {
    const v = Number(btn.dataset.v);
    s.rpe = s.rpe === v ? null : v;
  } else if (a === 'form') {
    s.formBreak = !s.formBreak;
  } else if (a === 'done') {
    if (!s.done && (s.weight == null || !(s.reps > 0))) { toast('Ağırlık ve tekrar gir'); return; }
    if (!s.done && s.rpe == null && e.def.type !== 'light') toast('RPE girilmedi: bu set ilerleme kararında zayıf sayılır');
    s.done = !s.done;
    if (s.done) startTimer(restFor(e.def));
  } else return;
  persist();
  rerenderExercise(ei);
});

app.addEventListener('change', (ev) => {
  const t = ev.target;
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
    rerenderExercise(ei);
  } else if (t.dataset.action === 'history-ex') {
    historyEx = t.value; render();
  } else if (t.dataset.action === 'import' && t.files[0]) {
    t.files[0].text().then((txt) => {
      try {
        const d = store.parseBackup(txt);
        if (!confirm(`Yedekte ${d.sessions.length} antrenman var. Mevcut veriler bununla değiştirilsin mi?`)) return;
        data = d; persist(); view = 'home'; toast('Yedek yüklendi'); render();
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
    S().benchMicroplates = !!f.get('micro');
    S().dumbbellStep = num(f.get('db')) || 2;
    persist(); render();
  } else if (form.dataset.form === 'settings') {
    saveSettings(form);
  }
});

document.querySelector('.tabbar').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  view = b.dataset.view === 'home' && data.draft ? 'workout' : b.dataset.view;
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
async function init() {
  try {
    const res = await fetch('program.json', { cache: 'no-cache' });
    defaultProgram = await res.json();
  } catch (e) {
    app.innerHTML = '<section class="card warn"><h2>program.json yüklenemedi</h2><p>İnternet bağlantısını kontrol et ve sayfayı yenile.</p></section>';
    return;
  }
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW kaydedilemedi', e));
  }
}
init();
