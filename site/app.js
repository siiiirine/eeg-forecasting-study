{
const D = window.EEG, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const RES = D.results, B = RES.benchmark, DET = RES.detection, mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), minus = s => String(s).replace('-', '−'), pct = v => minus((v * 100).toFixed(1)) + '%';

/* colours for canvas: hidden probes carry each token as their text colour */
const COL = {}, probes = ['ink', 'soft', 'line', 'pen', 'hot', 'onhot', 'chronos', 'arma', 'size', 'bg'].map(v => {
  const e = document.createElement('i'); e.hidden = true; e.style.color = `var(--${v})`; document.body.append(e); return [v, e];
});
const readColours = () => probes.forEach(([v, e]) => { COL[v] = getComputedStyle(e).color; });
const FONT = '500 13px Archivo,system-ui,sans-serif', BOLD = '700 13px Archivo,system-ui,sans-serif';
const ctx2d = c => {
  const r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight, W = Math.round(w * r), H = Math.round(h * r);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.setTransform(r, 0, 0, r, 0, 0); g.font = FONT; g.lineJoin = 'round'; return [g, w, h];
};
const line = (g, pts, col, lw = 1.2, dash = []) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.strokeStyle = col; g.lineWidth = lw; g.setLineDash(dash); g.stroke(); g.setLineDash([]); };

/* ---------- head map ---------- */
const E = { FP1: [-.29, .9], F7: [-.77, .56], F3: [-.4, .48], T7: [-.95, 0], C3: [-.47, 0], P7: [-.77, -.56], P3: [-.4, -.48], O1: [-.29, -.9], FZ: [0, .45], CZ: [0, 0], PZ: [0, -.45] };
for (const [a, b] of [['FP2', 'FP1'], ['F8', 'F7'], ['F4', 'F3'], ['T8', 'T7'], ['C4', 'C3'], ['P8', 'P7'], ['P4', 'P3'], ['O2', 'O1']]) E[a] = [-E[b][0], E[b][1]];
const headSVG = id => `<svg id="${id}" viewBox="-128 -132 256 252" role="group" aria-label="Head seen from above, nose at the top. Each line is one EEG channel.">
 <path d="M-16-109 0-129 16-109M-112-18q-12 0-12 18t12 18M112-18q12 0 12 18t-12 18" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/><circle r="111" fill="none" stroke="var(--ink)" stroke-width="2.5"/>
 ${D.channels.map((c, i) => { const [a, b] = c.split('-').map(k => E[k]); return `<line class="ch" data-i="${i}" x1="${a[0] * 100}" y1="${-a[1] * 100}" x2="${b[0] * 100}" y2="${-b[1] * 100}" stroke-width="13" stroke-linecap="round" style="stroke:var(--cold)"><title>${c}</title></line>`; }).join('')}
 ${Object.values(E).map(([x, y]) => `<circle cx="${x * 100}" cy="${-y * 100}" r="5.5" fill="var(--bg)" stroke="var(--ink)" stroke-width="2.5" pointer-events="none"/>`).join('')}</svg>`;
$('#headbox').innerHTML = headSVG('head'); $('#headbox2').innerHTML = headSVG('head2');

/* ---------- replay ---------- */
let R = D.replays[0], T = 0, playing = false, sel = 2, last = 0, span = 16, onScreen = true;
const agg = {}, smooth = (r, m) => agg[r.record + m] ??= Array.from({ length: r.n }, (_, t) => { const v = []; for (let k = Math.max(0, t - 4); k <= t; k++) v.push(mean(r.surprise[m].map(c => c[k]))); return mean(v); });
const clock = s => { const v = Math.round(R.t0 + s); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`; };
/* The recording never changes, so it is drawn once in tiles and playback only slides them. */
let tiles = new Map(), strip = null;
const redraw = () => { tiles = new Map(); strip = null; };
const rowY = (i, h) => 14 + (h - 40) / D.channels.length * (i + .5);
function tile(k, len, pd, h, r) {                                    // len seconds, pd device pixels per second
  if (tiles.has(k)) return tiles.get(k);
  const c = document.createElement('canvas'); c.width = Math.round(len * pd); c.height = Math.round(h * r);
  const g = c.getContext('2d'), w = c.width / r, t0 = k * len, gap = (h - 40) / D.channels.length, sx = s => (s - t0) * pd / r; g.scale(r, r); g.font = FONT;
  const a = clamp(sx(R.start - R.t0), 0, w), b = clamp(sx(R.end - R.t0), 0, w), step = span > 12 ? 2 : 1;
  g.fillStyle = COL.bg; g.fillRect(0, 0, w, h); g.fillStyle = COL.hot; g.fillRect(a, 0, b - a, h);
  const paths = D.channels.map((c, i) => {
    const s = R.signal[c], q = new Path2D(), from = Math.max(0, Math.floor(t0 * R.fs) - 2), to = Math.min(s.length - 1, Math.ceil((t0 + len) * R.fs) + 2);
    for (let n = from; n <= to; n++) q.lineTo(sx(n / R.fs), rowY(i, h) - clamp(s[n] / 120, -2.4, 2.4) * gap); return q;
  });
  const pass = (x0, x1, col, tcol, scol) => {
    if (x1 <= x0) return; g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0, h); g.clip();
    for (let t = Math.floor(t0); t <= t0 + len; t++) line(g, [[sx(t), 0], [sx(t), h]], tcol, 1);
    g.lineJoin = 'round'; g.strokeStyle = col; paths.forEach((q, i) => { g.lineWidth = i === sel ? 2.8 : 1.25; g.stroke(q); });
    g.fillStyle = scol; g.textAlign = 'center'; for (let t = Math.floor(t0 / step) * step; t <= t0 + len + step; t += step) g.fillText(clock(t), sx(t), h - 8);
    g.restore();
  };
  pass(0, a, COL.pen, COL.line, COL.soft); pass(a, b, COL.onhot, 'rgba(26,15,46,.18)', COL.onhot); pass(b, w, COL.pen, COL.line, COL.soft);
  tiles.set(k, c); return c;
}
function drawTraces() {
  const [g, w, h] = ctx2d($('#traces')), r = devicePixelRatio || 1, len = span / 4, pd = Math.round(w * r / span * len) / len, from = T - w * r / pd, bar = $('.bar');
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (let k = Math.max(0, Math.floor(from / len)); k * len < T; k++) g.drawImage(tile(k, len, pd, h, r), Math.round((k * len - from) * pd), 0);
  g.setTransform(r, 0, 0, r, 0, 0);
  const sx = s => (s - from) * pd / r, a = clamp(sx(R.start - R.t0), 0, w), b = clamp(sx(R.end - R.t0), 0, w), pad = parseFloat(getComputedStyle(bar).paddingLeft) + bar.getBoundingClientRect().left;
  const hotHere = pad >= a && pad + 40 <= b;
  D.channels.forEach((c, i) => {                                    // channel names sit on small plates over the traces
    if (w < 600 && i % 2) return; const y = rowY(i, h);
    g.font = i === sel ? BOLD : FONT; const tw = g.measureText(c).width;
    g.fillStyle = hotHere ? COL.hot : COL.bg; g.globalAlpha = .88; g.fillRect(pad - 4, y - 9, tw + 8, 18); g.globalAlpha = 1; g.fillStyle = hotHere ? COL.onhot : COL.ink; g.fillText(c, pad, y + 4.5);
  });
  if (b - a > 150 && a > pad + 60) { g.font = '700 16px Archivo,system-ui,sans-serif'; g.fillStyle = COL.hot; g.fillRect(a + 8, 6, 88, 24); g.fillStyle = COL.onhot; g.fillText('Seizure', a + 14, 23); }
}
function drawTimeline() {
  const [g, w, h] = ctx2d($('#timeline')), x = t => t / R.n * w;
  if (!strip) {
    strip = document.createElement('canvas'); strip.width = g.canvas.width; strip.height = g.canvas.height;
    const q = strip.getContext('2d'), r = devicePixelRatio || 1, S = ['size', 'arma', 'chronos'].map(m => [m, smooth(R, m === 'size' ? 'amplitude' : m)]), all = S.flatMap(s => s[1]); q.scale(r, r); q.font = FONT; q.lineJoin = 'round';
    const lo = Math.min(...all, 0), hi = Math.max(...all), y = v => h - 24 - (v - lo) / (hi - lo) * (h - 34), a = x(R.start - R.t0), b = x(R.end - R.t0);
    q.globalAlpha = .28; q.fillStyle = COL.hot; q.fillRect(a, 0, b - a, h - 20); q.globalAlpha = 1; line(q, [[0, h - 20], [w, h - 20]], COL.line, 1);
    for (const [m, v] of S) line(q, v.map((e, t) => [x(t + 1), y(e)]), COL[m], 2.2, m === 'size' ? [5, 4] : []);
    q.fillStyle = COL.soft; for (let t = 0; t < R.n - 12; t += w < 600 ? 60 : 30) q.fillText(clock(t), x(t), h - 4);
    q.fillStyle = COL.ink; q.fillText('Seizure', a + 7, 15);
  }
  g.globalAlpha = .1; g.fillStyle = COL.ink; g.fillRect(x(T - span), 0, x(span), h - 20); g.globalAlpha = 1;
  g.drawImage(strip, 0, 0, w, h); g.fillStyle = COL.ink; g.fillRect(x(T) - 3, 0, 3, h - 20);
}
let painted = '';
function paintHead() {
  const s = R.surprise[$('#model').value], t = clamp(Math.floor(T) - 1, 0, R.n - 1), key = [R.record, $('#model').value, t, sel].join();
  if (key === painted) return; painted = key;
  $$('#head line.ch').forEach((l, i) => { l.style.stroke = `color-mix(in oklab,var(--hot) ${Math.round(clamp(s[i][t] / 5, 0, 1) * 100)}%,var(--cold))`; l.setAttribute('stroke-width', i === sel ? 19 : 13); });
}
function render() {
  drawTraces(); drawTimeline(); paintHead(); $('#seek').value = T;
  const a = R.start - R.t0, b = R.end - R.t0, on = T >= a && T < b, st = $('#state');
  st.textContent = on ? `Seizure, second ${Math.floor(T - a)}` : T < a ? `${Math.ceil(a - T)} s before seizure` : `${Math.floor(T - b)} s after seizure`; st.classList.toggle('on', on);
  $('#seek').setAttribute('aria-valuetext', st.textContent);
}
function tick(now) {
  if (!playing) return;
  if (onScreen) { T += Math.min(1, (now - last) / 1000) * +$('#speed').value; if (T >= R.n) { T = R.n; setPlay(false); } render(); }
  last = now; requestAnimationFrame(tick);
}
function setPlay(p) { if (p === playing) return; playing = p; $('#play').textContent = p ? 'Pause' : 'Play'; if (p) { if (T >= R.n) T = span; last = performance.now(); requestAnimationFrame(tick); } }
function setRec(i) {
  R = D.replays[i]; redraw(); T = R.start - R.t0 + span * .42; $('#seek').max = R.n;             // opens with the onset in view
  $$('#rec button').forEach((b, k) => b.setAttribute('aria-pressed', k === i)); render(); drawChan();
}
$('#rec').innerHTML = D.replays.map((r, i) => `<button data-i="${i}" title="${r.record}, ${r.end - r.start} second seizure">${{ t: 'Typical', c: 'Clearest', h: 'Hardest' }[r.why[0]]} patient</button>`).join('');
$('#rec').onclick = e => { const b = e.target.closest('button'); if (b) setRec(+b.dataset.i); };
$('#play').onclick = () => setPlay(!playing);
$('#seek').oninput = e => { T = Math.max(span, +e.target.value); render(); };
$('#model').onchange = render;
new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe($('#traces'));

/* ---------- one channel, before against during ---------- */
$('#pick').innerHTML = D.channels.map((c, i) => `<option value="${i}">${c}</option>`).join('');
const AREA = c => { const [a, b] = c.split('-'), side = /Z/.test(a) ? 'midline' : (+a.at(-1) % 2 ? 'left' : 'right') + ' side'; const n = k => ({ F: k.startsWith('FP') ? 'forehead' : 'frontal', T: 'temple', C: 'central', P: 'parietal', O: 'back of the head' })[k[0]]; return `${side}, ${n(a)}${n(a) === n(b) ? '' : ' to ' + n(b)}`; };
function drawChan() {
  const c = D.channels[sel], s = R.signal[c], sec = 5, starts = [Math.max(0, R.start - R.t0 - 60), Math.floor((R.start + R.end) / 2) - R.t0];
  const parts = starts.map(t => s.slice(t * R.fs, (t + sec) * R.fs)), top = Math.max(60, ...parts.flat().map(Math.abs));
  $('#pick').value = sel; $('#area').textContent = AREA(c);
  $$('#head2 line.ch').forEach((l, i) => { l.style.stroke = i === sel ? 'var(--hot)' : 'var(--cold)'; l.setAttribute('stroke-width', i === sel ? 19 : 13); });
  parts.forEach((p, k) => { const [g, w, h] = ctx2d($('#chan' + k)); line(g, p.map((v, i) => [i / (p.length - 1) * w, h / 2 - v / top * (h / 2 - 4)]), k ? COL.onhot : COL.pen, 2.4); });
}
const pick = i => { sel = i; redraw(); render(); drawChan(); };
$('#pick').onchange = e => pick(+e.target.value);
document.addEventListener('click', e => { const l = e.target.closest?.('line.ch'); if (l) pick(+l.dataset.i); });

/* ---------- svg helpers ---------- */
const V = c => `var(--${c})`, txt = (x, y, s, o = '') => `<text x="${x}" y="${y}" font-size="14" fill="var(--soft)" ${o}>${s}</text>`;
const seg = (x1, y1, x2, y2, c = 'line', w = 1, o = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${V(c)}" stroke-width="${w}" ${o}/>`;
const poly = (pts, c, w = 2.5, o = '') => `<polyline points="${pts.map(p => p.map(v => v.toFixed(1))).join(' ')}" fill="none" stroke="${V(c)}" stroke-width="${w}" stroke-linejoin="round" ${o}/>`;
const area = (hi, lo, c, op) => `<polygon points="${[...hi, ...lo.slice().reverse()].map(p => p.map(v => v.toFixed(1))).join(' ')}" fill="${V(c)}" opacity="${op}"/>`;
const dot = (x, y, r, c, tip, o = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${V(c)}" ${tip ? `data-tip="${tip}"` : ''} ${o}/>`;
const size = (el, h) => { el.style.height = h + 'px'; return el.clientWidth; };
const tip = $('#tip');
document.addEventListener('pointermove', e => {
  const t = e.target.closest?.('[data-tip]'); tip.hidden = !t; if (!t) return;
  tip.textContent = t.dataset.tip; tip.style.left = clamp(e.clientX + 14, 8, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 12) + 'px';
});

/* ---------- findings ---------- */
const H = D.horizon;
function drawPics() {
  const w = $('#pic1').clientWidth, bar = (y, v, c, n) => `<rect x="0" y="${y}" width="${w * v}" height="42" rx="5" fill="${V(c)}"/><text x="14" y="${y + 27}" font-size="16" font-weight="600" fill="${c === 'cold' ? V('ink') : V('bg')}">${n}</text>`;
  $('#pic1').innerHTML = `<svg aria-hidden="true">${bar(4, 1, 'cold', 'Recent average')}${bar(54, 1 - B.chronos.skill.mean, 'chronos', 'Chronos')}</svg>`;
  const x = i => i / 32 * w, y = v => 6 + (1 - v) * 92, p = [[0, y(0)], ...H.chronos.mean.slice(0, 32).map((v, i) => [x(i + 1), y(v)])];
  $('#pic2').innerHTML = `<svg aria-hidden="true">${area([[0, y(1)], [w, y(1)]], p, 'chronos', 1)}${seg(x(6.4), 0, x(6.4), 104, 'hot', 3)}<text x="${x(6.4) + 9}" y="70" font-size="15" font-weight="600" fill="${V('ink')}">0.1 s</text></svg>`;
  const c = 13, s = Math.min(w / c, 34), h = DET['chronos:surprise'];
  $('#pic3').innerHTML = `<svg aria-hidden="true">${Array.from({ length: h.n }, (_, i) => `<circle cx="${(i % c + .5) * s}" cy="${(Math.floor(i / c) + .5) * s}" r="${s * .36}" fill="${i < h.hits ? V('hot') : 'none'}" stroke="${i < h.hits ? V('hot') : V('soft')}" stroke-width="2"/>`).join('')}</svg>`;
}

/* ---------- dumbbells, one row per patient ---------- */
function dumbbell(id, a, b, lo, hi, ticks, fmt, val) {                // a is the series that sets the order
  const el = $(id), rh = 34, L = 62, top = 30, h = 16 * rh + top + 30, w = size(el, h), x = v => L + 10 + (v - lo) / (hi - lo) * (w - L - 30);
  const ord = D.patients.map((p, i) => [p, i]).sort((p, q) => a.v[q[1]] - a.v[p[1]]);
  el.innerHTML = ticks.map(t => seg(x(t), top - 6, x(t), h - 26) + txt(x(t), h - 6, fmt(t), 'text-anchor="middle"')).join('') + ord.map(([p, i], k) => {
    const y = top + (k + .5) * rh, tp = `${p}\n${a.n}: ${val(a.v[i])}\n${b.n}: ${val(b.v[i])}`;
    return `<text x="0" y="${y + 5}" font-size="15" fill="${V('ink')}">${p}</text>${seg(x(a.v[i]), y, x(b.v[i]), y, 'cold', 6)}${dot(x(b.v[i]), y, 7.5, b.c)}${dot(x(a.v[i]), y, 7.5, a.c)}` +
      (k === 0 && a.label ? `<text x="${x(a.v[i])}" y="16" text-anchor="end" font-size="15" font-weight="600" fill="${V('ink')}">${a.n}</text><text x="${x(b.v[i])}" y="16" text-anchor="middle" font-size="15" font-weight="600" fill="${V('ink')}">${b.n}</text>` : '') +
      `<rect x="0" y="${y - rh / 2}" width="${w}" height="${rh}" fill="transparent" data-tip="${tp}"/>`;
  }).join('');
}
const NOTE = { chronos: 'Pretrained model, used as released', local_ar: 'Refitted on every 8 seconds', mean: 'The reference: repeat the average of the last 8 seconds', arma_garch: 'ARMA with uncertainty that changes over time', arma: 'Fitted once per patient and channel', persistence: 'Repeat the last value' };
const NAME = { chronos: 'Chronos-3-mini', local_ar: 'Local AR(16)', mean: 'Recent average', arma_garch: 'ARMA with GARCH', arma: 'ARMA', persistence: 'Last value' };
$('#models').innerHTML = Object.keys(NAME).map(m => { const k = B[m].skill; return `<div class="mrow ${m}"><b>${NAME[m]}</b><strong>${m === 'mean' ? '0%' : (k.mean > 0 ? '+' : '') + pct(k.mean)}</strong><span>${NOTE[m]}. ${m === 'mean' ? '' : `Interval ${pct(k.ci[0])} to ${pct(k.ci[1])}. `}Average miss ${B[m].mae.toFixed(1)} µV.</span></div>`; }).join('');

/* ---------- error by lead time ---------- */
const HM = [['arma', 'ARMA'], ['local_ar', 'Local AR'], ['chronos', 'Chronos']];
function drawHorizon() {
  const el = $('#horizon'), h = innerWidth < 600 ? 300 : 420, w = size(el, h), k = Math.max(1, +$('#lead').value), x = i => 48 + i / 32 * (w - 62), y = v => 16 + (1.04 - v) / 1.04 * (h - 54);
  $('#leadout').textContent = `${Math.round(k * 1000 / 64)} milliseconds`;
  $('#reads').innerHTML = HM.map(([m, n]) => `<div><strong>${pct(1 - H[m].mean[k - 1])}</strong><span class="k ${m}">${n}: error removed</span></div>`).join('');
  el.innerHTML = [0, .25, .5, .75, 1].map(v => seg(48, y(v), w, y(v), v === 1 ? 'soft' : 'line', v === 1 ? 2 : 1) + txt(0, y(v) + 5, v * 100 + '%')).join('') +
    [100, 200, 300, 400, 500].map(ms => txt(Math.min(x(ms * .064), w - 26), h - 8, ms + ' ms', 'text-anchor="middle"')).join('') +
    (w < 700 ? '' : txt(w - 4, y(1) + 30, 'Top line: same as the recent average', 'text-anchor="end"')) +
    HM.map(([m]) => area(H[m].hi.slice(0, 32).map((v, i) => [x(i + 1), y(v)]), H[m].lo.slice(0, 32).map((v, i) => [x(i + 1), y(v)]), m, .2) + poly(H[m].mean.slice(0, 32).map((v, i) => [x(i + 1), y(v)]), m, 3.5)).join('') +
    seg(x(k), 4, x(k), h - 34, 'hot', 3) + HM.map(([m]) => dot(x(k), y(H[m].mean[k - 1]), 8, m, '', 'stroke="var(--blue)" stroke-width="2.5"')).join('');
}
$('#lead').oninput = drawHorizon;

/* ---------- example forecasts ---------- */
$('#examples').innerHTML = D.examples.map((e, i) => `<figure><figcaption>Patient ${e.patient}, channel ${e.channel}</figcaption><svg id="ex${i}" role="img" aria-label="One second of real signal, then the real signal with the Chronos and ARMA forecasts"></svg></figure>`).join('');
const drawExamples = () => D.examples.forEach((c, k) => {
  const el = $('#ex' + k), h = 230, w = size(el, h), top = 1.08 * Math.max(...[...c.context, ...c.truth, ...c.chronos.flat()].map(Math.abs)), x = i => i / 127 * w, y = v => (h - 24) / 2 - v / top * ((h - 24) / 2);
  el.innerHTML = area(c.chronos[2].map((v, i) => [x(i + 64), y(v)]), c.chronos[0].map((v, i) => [x(i + 64), y(v)]), 'chronos', .16) + seg(x(63.5), 0, x(63.5), h - 24, 'soft', 1.5) +
    poly([...c.context, ...c.truth].map((v, i) => [x(i), y(v)]), 'ink', 1.8) + poly(c.arma[1].map((v, i) => [x(i + 64), y(v)]), 'arma', 3) + poly(c.chronos[1].map((v, i) => [x(i + 64), y(v)]), 'chronos', 3) +
    txt(0, h - 4, '1 second before') + txt(x(63.5), h - 4, 'now', 'text-anchor="middle"') + txt(w, h - 4, '1 second after', 'text-anchor="end"');
});

/* ---------- caught or missed ---------- */
const MET = [['arma:surprise', 'ARMA', 'surprise'], ['chronos:surprise', 'Chronos', 'surprise'], ['line_length', 'Line length', 'no model'], ['amplitude', 'Signal size', 'no model'], ['local_ar:surprise', 'Local AR', 'surprise']];
const got = p => MET.reduce((s, [k]) => s + DET[k].per_patient[p][0], 0), hitP = D.patients.filter(got).sort((a, b) => got(b) - got(a)), missP = D.patients.filter(p => !got(p));
const cells = (k, ps, c) => `<div class="eight ${c}">${ps.map(p => { const [h, n, f] = DET[k].per_patient[p]; return `<div class="dots" data-tip="${p}: ${h} of ${n} caught, ${f} false alarm${f === 1 ? '' : 's'}">${Array.from({ length: n }, (_, i) => `<i class="${i < h ? 'on' : ''}"></i>`).join('')}</div>`; }).join('')}</div>`;
const ids = ps => `<div class="eight ids">${ps.map(p => `<span>${p.slice(3)}</span>`).join('')}</div>`;
$('#matrix').innerHTML = `<div class="cap"><span></span><div>Caught by at least one method${ids(hitP)}</div><div>Caught by none of the five${ids(missP)}</div><span></span></div>` +
  MET.map(([k, n, s]) => { const d = DET[k]; return `<div class="method"><b>${n}<small>${s}</small></b>${cells(k, hitP, '')}${cells(k, missP, 'miss')}<div class="tot"><strong>${d.hits} of ${d.n}</strong>${d.fa_per_hour.toFixed(2)} false alarms an hour</div></div>`; }).join('');

/* ---------- size against relative error ---------- */
function drawScatter() {
  const el = $('#scatter'), h = 430, w = size(el, h), L = 44, lx = Math.log(.45), hx = Math.log(4.6), x = v => L + (Math.log(v) - lx) / (hx - lx) * (w - L - 12), y = v => 34 + (30 - v) / 60 * (h - 92);
  el.innerHTML = [-30, -15, 0, 15, 30].map(v => seg(L, y(v), w, y(v), v ? 'line' : 'soft', v ? 1 : 2) + txt(0, y(v) + 5, (v > 0 ? '+' : '') + minus(v))).join('') +
    [.5, 1, 2, 4].map(v => seg(x(v), y(30), x(v), y(-30), v === 1 ? 'soft' : 'line', v === 1 ? 2 : 1) + txt(x(v), h - 34, v === 1 ? 'same size' : v + '×', 'text-anchor="middle"')).join('') +
    txt(0, 16, 'Change in Chronos relative error, points') + txt(w, h - 8, 'Signal size in the seizure', 'text-anchor="end"') +
    RES.ictal.rows.map(r => { const c = (r.chronos.seizure - r.chronos.quiet) * 100; return dot(x(r.amplitude), y(c), 8, 'hot', `${r.record}\nSize ${r.amplitude.toFixed(1)}×\nRelative error ${c > 0 ? '+' : ''}${minus(c.toFixed(1))} points`, 'fill-opacity=".85" stroke="var(--bg)" stroke-width="2"'); }).join('');
}

/* ---------- tables ---------- */
const row = (c, t = 'td') => `<tr>${c.map(v => `<${t}>${v}</${t}>`).join('')}</tr>`, f2 = v => v.toFixed(2), f3 = v => v.toFixed(3);
const ALL = [...MET, ['arma:relative', 'ARMA', 'relative error'], ['local_ar:relative', 'Local AR', 'relative error'], ['chronos:relative', 'Chronos', 'relative error']];
$('#detect').innerHTML = row(['Score', 'Seizures caught', 'False alarms per hour', 'AUC (95% interval)'], 'th') + ALL.map(([k, n, s]) => { const d = DET[k]; return row([`${n}, ${s}`, `${d.hits} of ${d.n}`, f2(d.fa_per_hour), `${f3(d.auc.mean)} (${f3(d.auc.ci[0])} to ${f3(d.auc.ci[1])})`]); }).join('');
$('#ictal').innerHTML = row(['Recording', 'Length', 'Size', 'Chronos before', 'Chronos during', 'ARMA before', 'ARMA during'], 'th') + RES.ictal.rows.map(r => row([r.record, r.seconds + ' s', r.amplitude.toFixed(1) + '×', f2(r.chronos.quiet), f2(r.chronos.seizure), f2(r.arma.quiet), f2(r.arma.seizure)])).join('');

/* ---------- aliasing ---------- */
function drawAlias() {
  const el = $('#alias'), h = 220, w = size(el, h), f = +$('#hz').value, fs = 10.24, sec = 2, k = f - fs * Math.round(f / fs), x = t => t / sec * w, y = v => h / 2 - v * (h / 2 - 14), wave = q => Array.from({ length: 801 }, (_, i) => [x(i / 800 * sec), y(Math.sin(2 * Math.PI * q * i / 800 * sec + .6))]);
  $('#hzout').textContent = `${f} Hz` + (f > fs / 2 ? `, but the samples show ${Math.abs(k).toFixed(2)} Hz` : ', captured correctly');
  el.innerHTML = seg(0, h / 2, w, h / 2) + poly(wave(f), 'cold', 2.5) + poly(wave(k), 'arma', 4) + Array.from({ length: Math.floor(sec * fs) + 1 }, (_, i) => dot(x(i / fs), y(Math.sin(2 * Math.PI * f * i / fs + .6)), 6, 'ink')).join('');
}
$('#hz').oninput = drawAlias;
const A = D.arma, best = k => A[k][0].model.replace('ARMA(0,', 'MA(').replace(',', ', ');
$('#change').innerHTML = [['no_filter', 'No filter', 'arma'], ['filtered', 'Filtered first', 'chronos']].map(([k, n, c]) => `<div class="${c}"><strong>${Math.round(A[k][0].r2 * 100)}%</strong> of the variance explained<div class="track"><i style="width:${A[k][0].r2 * 100}%"></i></div><span class="soft">${n}. Best model: ${best(k)}</span></div>`).join('');
function drawPSD() {
  const el = $('#psd'), P = A.psd, h = 300, w = size(el, h), lg = a => a.map(v => Math.log10(Math.max(v, 1e-3))), n = lg(P.no_filter), f = lg(P.filtered), hi = Math.max(...n, ...f) + .1, lo = hi - 3.2, x = v => 36 + v / 5.12 * (w - 44), y = v => 8 + (hi - Math.max(lo, v)) / (hi - lo) * (h - 38);
  const pts = a => a.map((v, i) => [x(P.f[i]), y(v)]).slice(1), at = P.f.findIndex(v => v > 4.55);
  let s = ''; for (let k = 0; k <= 5; k++) s += seg(x(k), 8, x(k), h - 30) + txt(Math.min(x(k), w - 14), h - 8, k + (k === 5 ? ' Hz' : ''), 'text-anchor="middle"');
  for (let k = Math.ceil(lo); k <= hi; k++) s += txt(0, y(k) + 5, '10' + '⁰¹²³⁴⁵'[k]);
  const lab = (a, t, dy, i = at, px = w - 12) => `<text x="${px}" y="${y(a[i]) + dy}" text-anchor="end" font-size="15" font-weight="600" fill="${V('ink')}" stroke="${V('bg')}" stroke-width="5" paint-order="stroke">${t}</text>`;
  el.innerHTML = s + poly(pts(n), 'arma') + poly(pts(f), 'chronos') + lab(n, 'No filter', -22) + lab(f, 'Filtered first', 34, P.f.findIndex(v => v > 3.9), x(3.9));
}

/* ---------- draw ---------- */
const by = k => DET[k].auc.by_patient;
function drawAll() {
  readColours(); redraw(); const s = innerWidth < 600 ? 7 : innerWidth < 1000 ? 11 : 16; if (s !== span) { span = s; T = Math.max(T, span); }
  render(); drawChan(); drawPics(); drawHorizon(); drawExamples(); drawScatter(); drawAlias(); drawPSD();
  dumbbell('#skill', { v: B.chronos.skill.by_patient, c: 'chronos', n: 'Chronos', label: 1 }, { v: B.local_ar.skill.by_patient, c: 'local_ar', n: 'Local AR' }, 0, .1, [0, .02, .04, .06, .08, .1], t => Math.round(t * 100) + '%', pct);
  const a = by('line_length'), b = by('chronos:surprise'), m = Math.floor(Math.min(...a, ...b) * 10) / 10;
  dumbbell('#auc', { v: a, c: 'size', n: 'Line length' }, { v: b, c: 'chronos', n: 'Chronos' }, m, 1, [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1].filter(t => t >= m), t => t.toFixed(1), f3);
}
span = innerWidth < 600 ? 7 : innerWidth < 1000 ? 11 : 16; readColours(); setRec(0); drawAll();
let width = innerWidth; addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; drawAll(); } else { redraw(); render(); } });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', drawAll);
const toHash = () => { if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' }); };
toHash(); document.fonts?.ready.then(() => { drawAll(); toHash(); });   // charts set their height here, so linked sections are found again
}
