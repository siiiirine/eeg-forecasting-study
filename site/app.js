{
const D = window.EEG, $ = s => document.querySelector(s), css = v => getComputedStyle($('#probe-' + v)).color;
// Resolved colours for canvas: hidden probes carry each token as their text colour.
for (const v of ['ink', 'soft', 'line', 'hot', 'cold', 'shade', 'chronos', 'arma', 'local_ar', 'amplitude']) {
  const e = document.createElement('i'); e.id = 'probe-' + v; e.hidden = true; e.style.color = `var(--${v})`; document.body.append(e);
}
const NAME = { chronos: 'Chronos-3-mini', local_ar: 'Local AR(16)', arma: 'ARMA', arma_garch: 'ARMA + GARCH', persistence: 'Persistence', mean: 'Context mean', amplitude: 'Amplitude', line_length: 'Line length' };
const ctx2d = c => { const r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; c.width = w * r; c.height = h * r; const g = c.getContext('2d'); g.scale(r, r); g.font = '13px "Instrument Sans",system-ui,sans-serif'; return [g, w, h]; };
const line = (g, pts, col, lw = 1.2, dash = []) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.strokeStyle = col; g.lineWidth = lw; g.setLineDash(dash); g.lineJoin = 'round'; g.stroke(); g.setLineDash([]); };
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;

/* ---------- head map ---------- */
const E = { FP1: [-.29, .9], F7: [-.77, .56], F3: [-.4, .48], T7: [-.95, 0], C3: [-.47, 0], P7: [-.77, -.56], P3: [-.4, -.48], O1: [-.29, -.9], FZ: [0, .45], CZ: [0, 0], PZ: [0, -.45] };
for (const [a, b] of [['FP2', 'FP1'], ['F8', 'F7'], ['F4', 'F3'], ['T8', 'T7'], ['C4', 'C3'], ['P8', 'P7'], ['P4', 'P3'], ['O2', 'O1']]) E[a] = [-E[b][0], E[b][1]];
const headSVG = id => `<svg id="${id}" viewBox="-125 -128 250 248" role="group" aria-label="Head seen from above, nose at the top. Each line is one EEG channel.">
 <path d="M-14-104 0-122 14-104" fill="none" stroke="var(--soft)" stroke-width="2"/><circle r="106" fill="none" stroke="var(--soft)" stroke-width="2"/>
 ${D.channels.map((c, i) => { const [a, b] = c.split('-').map(k => E[k]); return `<line class="ch" data-i="${i}" x1="${a[0] * 100}" y1="${-a[1] * 100}" x2="${b[0] * 100}" y2="${-b[1] * 100}" stroke="var(--cold)" stroke-width="9" stroke-linecap="round"><title>${c}</title></line>`; }).join('')}
 ${Object.entries(E).map(([k, [x, y]]) => `<circle cx="${x * 100}" cy="${-y * 100}" r="4" fill="var(--ink)" pointer-events="none"/><text x="${x * 100}" y="${-y * 100 - 8}" font-size="10" text-anchor="middle" fill="var(--ink)" stroke="var(--panel)" stroke-width="3" paint-order="stroke" pointer-events="none">${k}</text>`).join('')}</svg>`;
$('#headbox').innerHTML = headSVG('head');

/* ---------- replay ---------- */
let R = D.replays[0], T = 10, playing = false, sel = 2, last = 0;
const SPAN = 10, agg = {};
const smooth = (r, m) => agg[r.record + m] ??= Array.from({ length: r.n }, (_, t) => { const v = []; for (let k = Math.max(0, t - 4); k <= t; k++) v.push(mean(r.surprise[m].map(c => c[k]))); return mean(v); });
function drawTraces() {
  const [g, w, h] = ctx2d($('#traces')), L = 62, n = D.channels.length, gap = (h - 22) / n, px = (w - L) / SPAN;
  const from = T - SPAN, sx = s => L + (s - from) * px, z = R.start - R.t0, e = R.end - R.t0;
  if (e > from && z < T) { g.fillStyle = css('shade'); g.fillRect(Math.max(L, sx(z)), 0, Math.min(w, sx(e)) - Math.max(L, sx(z)), h - 20); }
  for (let s = Math.ceil(from); s <= T; s++) { line(g, [[sx(s), 0], [sx(s), h - 20]], css('line'), 1); }
  g.fillStyle = css('soft'); g.textAlign = 'center'; for (let s = Math.ceil(from / 2) * 2; s < T; s += 2) if (sx(s) > L + 14 && sx(s) < w - 20) g.fillText(clock(s), sx(s), h - 5);
  g.textAlign = 'left';
  D.channels.forEach((c, i) => {
    const y0 = gap * (i + .5), s = R.signal[c], a = Math.max(0, Math.floor(from * R.fs)), b = Math.min(s.length, Math.floor(T * R.fs)), pts = [];
    for (let k = a; k < b; k++) pts.push([sx(k / R.fs), Math.max(1, Math.min(h - 21, y0 - Math.max(-2.2, Math.min(2.2, s[k] / 150)) * gap))]);
    if (pts.length) line(g, pts, i === sel ? css('hot') : css('ink'), i === sel ? 1.8 : 1);
    g.fillStyle = i === sel ? css('hot') : css('ink'); g.fillText(c, 0, y0 + 4);
  });
}
const clock = s => { const v = Math.round(R.t0 + s); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`; };
function drawTimeline() {
  const [g, w, h] = ctx2d($('#timeline')), S = ['amplitude', 'arma', 'chronos'].map(m => [m, smooth(R, m)]);
  const all = S.flatMap(s => s[1]), lo = Math.min(...all, 0), hi = Math.max(...all), x = t => t / R.n * w, y = v => h - 22 - (v - lo) / (hi - lo) * (h - 34);
  g.fillStyle = css('shade'); g.fillRect(x(R.start - R.t0), 0, x(R.end - R.start), h - 20);
  line(g, [[0, y(0)], [w, y(0)]], css('line'), 1);
  g.fillStyle = css('soft'); g.fillText('usual level', 4, y(0) + 15);
  g.fillText('seizure', x(R.start - R.t0) + 5, 13);
  for (const [m, v] of S) line(g, v.map((q, t) => [x(t + 1), y(q)]), css(m), 2, m === 'amplitude' ? [5, 4] : []);
  line(g, [[x(T), 0], [x(T), h - 20]], css('ink'), 2);
  for (let t = 0; t < R.n - 10; t += 30) g.fillText(clock(t), x(t) + 2, h - 5);
}
function paintHead() {
  const m = $('#model').value, t = Math.max(0, Math.min(R.n - 1, Math.floor(T) - 1));
  document.querySelectorAll('#head line.ch').forEach((l, i) => {
    const v = Math.max(0, Math.min(1, R.surprise[m][i][t] / 5)); l.style.stroke = `color-mix(in oklab,var(--hot) ${Math.round(v * 100)}%,var(--cold))`; l.setAttribute('stroke-width', i === sel ? 14 : 9);
  });
}
function render() {
  drawTraces(); drawTimeline(); paintHead(); $('#seek').value = T;
  const a = R.start - R.t0, b = R.end - R.t0, st = $('#state'), on = T >= a && T < b;
  st.textContent = on ? `Seizure, second ${Math.floor(T - a)}` : T < a ? `${Math.ceil(a - T)} s before seizure` : `${Math.floor(T - b)} s after seizure`; st.classList.toggle('on', on);
}
function tick(now) { if (!playing) return; T += Math.min(.1, (now - last) / 1000) * +$('#speed').value; last = now; if (T >= R.n) { T = R.n; setPlay(false); } render(); requestAnimationFrame(tick); }
function setPlay(p) { playing = p; $('#play').textContent = p ? 'Pause' : 'Play'; if (p) { if (T >= R.n) T = SPAN; last = performance.now(); requestAnimationFrame(tick); } }
function setRec(i) { R = D.replays[i]; T = Math.max(SPAN, R.start - R.t0 - 6); $('#seek').min = SPAN; $('#seek').max = R.n; render(); drawChan(); }
$('#rec').innerHTML = D.replays.map((r, i) => `<option value="${i}">${r.record}, ${r.why} (${r.end - r.start} s seizure)</option>`).join('');
$('#rec').onchange = e => setRec(+e.target.value);
$('#play').onclick = () => setPlay(!playing);
$('#seek').oninput = e => { T = +e.target.value; render(); };
$('#model').onchange = render;
$('#timeline').onclick = e => { T = Math.max(SPAN, e.offsetX / e.target.clientWidth * R.n); render(); };

/* ---------- explainer: one channel, quiet against seizure ---------- */
$('#headbox2').innerHTML = headSVG('head2');
$('#pick').innerHTML = D.channels.map((c, i) => `<option value="${i}">${c}</option>`).join('');
const AREA = c => { const [a, b] = c.split('-'), side = /Z/.test(a) ? 'midline' : (+a.at(-1) % 2 ? 'left' : 'right') + ' side'; const n = k => ({ F: k.startsWith('FP') ? 'forehead' : 'frontal', T: 'temple', C: 'central', P: 'parietal', O: 'back of the head' })[k[0]]; return `${side}, ${n(a)}${n(a) === n(b) ? '' : ' to ' + n(b)}`; };
function drawChan() {
  const [g, w, h] = ctx2d($('#chan')), c = D.channels[sel], s = R.signal[c], half = h / 2, sec = 5;
  $('#pick').value = sel; $('#area').textContent = AREA(c);
  document.querySelectorAll('#head2 line.ch').forEach((l, i) => { l.style.stroke = i === sel ? 'var(--hot)' : 'var(--cold)'; });
  [['Before the seizure', Math.max(0, R.start - R.t0 - 60)], ['During the seizure', Math.floor((R.start + R.end) / 2) - R.t0]].forEach(([lab, t], k) => {
    const y0 = half * k + half / 2 + 8; g.fillStyle = css('soft'); g.fillText(lab, 0, half * k + 13);
    line(g, s.slice(t * R.fs, (t + sec) * R.fs).map((v, i) => [i / (sec * R.fs) * w, y0 - Math.max(-1, Math.min(1, v / 350)) * (half / 2 - 10)]), css(k ? 'hot' : 'ink'), 1.6);
  });
}
function pick(i) { sel = i; render(); drawChan(); }
$('#pick').onchange = e => pick(+e.target.value);
document.addEventListener('click', e => { const l = e.target.closest?.('line.ch'); if (l) pick(+l.dataset.i); });

/* ---------- example forecasts ---------- */
$('#examples').innerHTML = D.examples.map((e, i) => `<figure><figcaption>${e.patient}, ${e.channel}</figcaption><canvas id="ex${i}" role="img" aria-label="One second of context, then the real signal with the Chronos and ARMA forecasts"></canvas></figure>`).join('');
function drawExamples() {
  D.examples.forEach((c, k) => {
    const [g, w, h] = ctx2d($('#ex' + k)), top = 1.15 * Math.max(...[...c.context, ...c.truth, ...c.chronos.flat()].map(Math.abs)), x = i => i / 128 * w, y = v => h / 2 - 8 - v / top * (h / 2 - 12);
    g.fillStyle = css('line'); g.beginPath(); c.chronos[2].forEach((v, i) => g.lineTo(x(i + 64), y(v))); c.chronos[0].map((v, i) => [i, v]).reverse().forEach(([i, v]) => g.lineTo(x(i + 64), y(v))); g.fill();
    line(g, [[x(64), 0], [x(64), h - 18]], css('soft'), 1, [3, 3]);
    line(g, [...c.context, ...c.truth].map((v, i) => [x(i), y(v)]), css('ink'), 1.4);
    for (const m of ['arma', 'chronos']) line(g, c[m][1].map((v, i) => [x(i + 64), y(v)]), css(m), 2);
    g.fillStyle = css('soft'); g.fillText('−1 s', 0, h - 3); g.textAlign = 'center'; g.fillText('now', x(64), h - 3); g.textAlign = 'right'; g.fillText('+1 s', w, h - 3); g.textAlign = 'left';
  });
}

/* ---------- results ---------- */
const B = D.results.benchmark, order = ['chronos', 'local_ar', 'mean', 'arma_garch', 'arma', 'persistence'];
const sg = v => (v * 100).toFixed(1).replace('-', '−') + '%', iv = (c, f = v => v.toFixed(3)) => `${f(c.ci[0])} to ${f(c.ci[1])}`;
$('#benchtable').innerHTML = `<tr><th>Model<th>Gain over average (95% interval)<th>MAE, µV<th>80% band holds</tr>` + order.map(m => `<tr><td>${NAME[m]}<td>${m === 'mean' ? 'reference' : `${sg(B[m].skill.mean)} (${iv(B[m].skill, sg)})`}<td>${B[m].mae.toFixed(1)}<td>${(B[m].cover80 * 100).toFixed(0)}%</tr>`).join('');
$('#ictal').innerHTML = `<tr><th>Recording<th>Length<th>Size<th>Chronos before<th>Chronos during<th>ARMA before<th>ARMA during</tr>` + D.results.ictal.rows.map(r => `<tr><td>${r.record}<td>${r.seconds} s<td>${r.amplitude.toFixed(1)}×<td>${r.chronos.quiet.toFixed(2)}<td>${r.chronos.seizure.toFixed(2)}<td>${r.arma.quiet.toFixed(2)}<td>${r.arma.seizure.toFixed(2)}</tr>`).join('');
const DET = [['amplitude', 'Amplitude (no model)'], ['line_length', 'Line length (no model)'], ['arma:surprise', 'ARMA surprise'], ['local_ar:surprise', 'Local AR surprise'], ['chronos:surprise', 'Chronos surprise'], ['arma:relative', 'ARMA relative error'], ['local_ar:relative', 'Local AR relative error'], ['chronos:relative', 'Chronos relative error']];
$('#detect').innerHTML = `<tr><th>Score<th>Seizures caught<th>False alarms per hour<th>AUC (95% interval)</tr>` + DET.map(([k, n]) => { const d = D.results.detection[k]; return `<tr><td>${n}<td>${d.hits} of ${d.n}<td>${d.fa_per_hour.toFixed(2)}<td>${d.auc.mean.toFixed(3)} (${iv(d.auc)})</tr>`; }).join('');
/* one row of dots per patient: does the finding hold for everyone? */
function strip(id, series, lo, hi, ticks, fmt) {
  const el = $(id), order = D.patients.map((p, i) => [p, i]).sort((a, b) => series[0].v[b[1]] - series[0].v[a[1]]);
  const w = el.clientWidth, L = 58, rh = 24, h = order.length * rh + 30, x = v => L + 8 + (Math.max(lo, v) - lo) / (hi - lo) * (w - L - 24);
  el.style.height = h + 'px';
  el.innerHTML = ticks.map(t => `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${h - 24}" stroke="var(--line)"/><text x="${x(t)}" y="${h - 6}" text-anchor="middle" font-size="13" fill="var(--soft)">${fmt(t)}</text>`).join('') +
    order.map(([p, i], k) => `<text x="0" y="${k * rh + 16}" font-size="13" fill="var(--ink)">${p}</text><line x1="${L}" x2="${w - 8}" y1="${k * rh + 12}" y2="${k * rh + 12}" stroke="var(--line)"/>` + series.map(s => `<circle cx="${x(s.v[i])}" cy="${k * rh + 12}" r="5.5" fill="var(--${s.c})" stroke="var(--dotbg)" stroke-width="2"><title>${p}, ${s.n}: ${s.v[i].toFixed(3)}</title></circle>`).join('')).join('');
}
const by = k => D.results.detection[k].auc.by_patient;
const drawStrips = () => {
  const g = B.chronos.skill.by_patient, l = B.local_ar.skill.by_patient, q = [...g, ...l], hi = Math.max(...q) * 1.05, lo = Math.min(0, ...q);
  strip('#skillstrip', [{ v: g, c: 'chronos', n: 'Chronos' }, { v: l, c: 'local_ar', n: 'Local AR' }], lo, hi, [0, .05, .1, .15, .2, .25, .3].filter(t => t <= hi), t => Math.round(t * 100) + '%');
  const a = [by('line_length'), by('chronos:surprise')], m = Math.floor(Math.min(...a.flat()) * 10) / 10;
  strip('#aucstrip', [{ v: a[0], c: 'amplitude', n: 'Line length' }, { v: a[1], c: 'chronos', n: 'Chronos surprise' }], m, 1, [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1].filter(t => t >= m), t => t.toFixed(1));
};
const A = D.arma;
$('#armatable').innerHTML = `<tr><th>5 minutes of FP1-F7<th>Best by AIC<th>Variance explained</tr>` + [['no_filter', 'Version 1, no filter'], ['filtered', 'Filtered first']].map(([k, n]) => `<tr><td>${n}<td>${A[k][0].model.replace('ARMA(0,', 'MA(').replace(',', ', ')}<td>${(A[k][0].r2 * 100).toFixed(0)}%</tr>`).join('');
function drawPSD() {
  const [g, w, h] = ctx2d($('#psd')), P = A.psd, lg = a => a.map(v => Math.log10(Math.max(v, 1e-3))), n = lg(P.no_filter), f = lg(P.filtered), hi = Math.max(...n, ...f) + .1, lo = hi - 3.2, x = v => 34 + v / 5.12 * (w - 40), y = v => 8 + (hi - Math.max(lo, v)) / (hi - lo) * (h - 34);
  g.fillStyle = css('soft'); for (let k = 0; k <= 5; k++) { line(g, [[x(k), 8], [x(k), h - 24]], css('line'), 1); g.textAlign = 'center'; g.fillText(k + (k === 5 ? ' Hz' : ''), Math.min(x(k), w - 18), h - 8); } g.textAlign = 'left';
  for (let k = Math.ceil(lo); k <= hi; k++) g.fillText('10' + '⁰¹²³⁴⁵'[k], 0, y(k) + 4);
  line(g, n.map((v, i) => [x(P.f[i]), y(v)]).slice(1), css('arma'), 2); line(g, f.map((v, i) => [x(P.f[i]), y(v)]).slice(1), css('chronos'), 2);
}
function drawFade() {
  const [g, w, h] = ctx2d($('#fade')), H = D.horizon, x = i => 40 + (i + 1) / 32 * (w - 52), y = v => 12 + (1.1 - v) / 1.1 * (h - 42);
  for (const v of [0, .5, 1]) { line(g, [[40, y(v)], [w, y(v)]], css(v === 1 ? 'soft' : 'line'), 1); g.fillStyle = css('soft'); g.fillText(v * 100 + '%', 0, y(v) + 4); }
  g.textAlign = 'center'; for (const ms of [100, 200, 300, 400, 500]) g.fillText(ms + ' ms', Math.min(x(ms * .064 - 1), w - 24), h - 6); g.textAlign = 'left';
  g.fillText('no better than the recent average', 48, y(1) - 8);
  for (const m of ['arma', 'local_ar', 'chronos']) {
    g.fillStyle = css(m); g.globalAlpha = .18; g.beginPath(); H[m].hi.slice(0, 32).forEach((v, i) => g.lineTo(x(i), y(v))); H[m].lo.slice(0, 32).map((v, i) => [i, v]).reverse().forEach(([i, v]) => g.lineTo(x(i), y(v))); g.fill(); g.globalAlpha = 1;
    line(g, H[m].mean.slice(0, 32).map((v, i) => [x(i), y(v)]), css(m), 2);
  }
}
const all = () => { render(); drawChan(); drawExamples(); drawStrips(); drawPSD(); drawFade(); };
setRec(0); all();
const ro = new ResizeObserver(all); ro.observe(document.body);
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', all);
document.fonts?.ready.then(all);
}
