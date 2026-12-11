/*
 * app.js: UI for the flight-network visualizer.
 * All algorithm work happens in network.js (a verified port of Menu.cpp). This file runs
 * those functions, records their BFS levels and replays them on a canvas world map.
 *
 * Add ?capture to the URL to disable the real-time loop; then drive it with
 * window.viz.tick(ms) (used to record the README media deterministically).
 * Add &clean to hide the side panel (full-bleed map).
 */
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const CAPTURE = params.has('capture');
  if (params.has('clean')) document.body.classList.add('clean');
  const $ = id => document.getElementById(id);
  const D = window.NETWORK, N = window.Network;
  const G = N.buildGraph(D);
  const fmt = x => x.toLocaleString('en-US');
  const KM = 1.609344;

  /* ------------------------------------------------------------ projection */

  // Natural Earth I (same polynomial as d3-geo), radians in, unit plane out.
  function project(lonDeg, latDeg) {
    const l = lonDeg * Math.PI / 180, p = latDeg * Math.PI / 180;
    const p2 = p * p, p4 = p2 * p2;
    return [
      l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))),
      p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4))),
    ];
  }
  const LAT_MIN = -58, LAT_MAX = 84;
  const XMAX = project(180, 0)[0];
  const YMIN = project(0, LAT_MIN)[1], YMAX = project(0, LAT_MAX)[1];

  const AX = new Float64Array(G.n), AY = new Float64Array(G.n);
  G.airports.forEach((a, i) => { const [x, y] = project(a[5], a[4]); AX[i] = x; AY[i] = y; });
  const degree = new Int32Array(G.n);
  for (let v = 0; v < G.n; v++) for (const e of G.adj[v]) { degree[v]++; degree[e.to]++; }

  // Great-circle arc between two airports (or points), as projected unit coordinates.
  // NaN pairs split the line where it crosses the antimeridian.
  const arcCache = new Map();
  function gcPoints(lo1, la1, lo2, la2) {
    const r = Math.PI / 180;
    const a = [Math.cos(la1 * r) * Math.cos(lo1 * r), Math.cos(la1 * r) * Math.sin(lo1 * r), Math.sin(la1 * r)];
    const b = [Math.cos(la2 * r) * Math.cos(lo2 * r), Math.cos(la2 * r) * Math.sin(lo2 * r), Math.sin(la2 * r)];
    const w = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    const steps = Math.max(2, Math.min(90, Math.ceil(w / r / 2)));
    const pts = [];
    let prevLon = null;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      let p;
      if (w < 1e-9) p = a;
      else {
        const s0 = Math.sin((1 - t) * w) / Math.sin(w), s1 = Math.sin(t * w) / Math.sin(w);
        p = [s0 * a[0] + s1 * b[0], s0 * a[1] + s1 * b[1], s0 * a[2] + s1 * b[2]];
      }
      const lon = Math.atan2(p[1], p[0]) / r, lat = Math.atan2(p[2], Math.hypot(p[0], p[1])) / r;
      if (prevLon !== null && Math.abs(lon - prevLon) > 180) pts.push(NaN, NaN);
      const [x, y] = project(lon, lat);
      pts.push(x, y);
      prevLon = lon;
    }
    return new Float32Array(pts);
  }
  function arc(u, v) {
    const key = u * 4096 + v;
    let a = arcCache.get(key);
    if (!a) {
      a = gcPoints(G.airports[u][5], G.airports[u][4], G.airports[v][5], G.airports[v][4]);
      arcCache.set(key, a);
    }
    return a;
  }

  // All distinct routes (undirected) for the background layer.
  const routeArcs = [];
  {
    const seen = new Set();
    for (let v = 0; v < G.n; v++) for (const e of G.adj[v]) {
      const a = Math.min(v, e.to), b = Math.max(v, e.to), k = a * 4096 + b;
      if (seen.has(k)) continue;
      seen.add(k);
      routeArcs.push(gcPoints(G.airports[a][5], G.airports[a][4], G.airports[b][5], G.airports[b][4]));
    }
  }
  const landRings = D.land.map(r => {
    const out = new Float32Array(r.length);
    for (let i = 0; i < r.length; i += 2) { const [x, y] = project(r[i] / 10, r[i + 1] / 10); out[i] = x; out[i + 1] = y; }
    return out;
  });
  const outline = [];
  for (let la = LAT_MIN; la <= LAT_MAX; la += 2) outline.push(project(-180, la));
  for (let lo = -180; lo <= 180; lo += 4) outline.push(project(lo, LAT_MAX));
  for (let la = LAT_MAX; la >= LAT_MIN; la -= 2) outline.push(project(180, la));
  for (let lo = 180; lo >= -180; lo -= 4) outline.push(project(lo, LAT_MIN));

  /* ---------------------------------------------------------------- canvas */

  const stage = $('stage');
  const baseCv = $('base'), fxCv = $('fx');
  const bctx = baseCv.getContext('2d'), fctx = fxCv.getContext('2d');
  let W = 0, H = 0, DPR = 1;
  const view = { k: 1, cx: 0, cy: 0, s: 1, s0: 1 };
  let baseDirty = true, fxDirty = true, dim = 0;

  function fit() {
    const pad = 24;
    view.s0 = Math.min((W - 2 * pad) / (2 * XMAX), (H - 2 * pad) / (YMAX - YMIN));
    view.k = 1;
    view.s = view.s0;
    view.cx = W / 2;
    view.cy = H / 2 + ((YMAX + YMIN) / 2) * view.s;
  }
  function resize() {
    const r = stage.getBoundingClientRect();
    const first = W === 0;
    const old = { W, H };
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    DPR = Math.min(2, window.devicePixelRatio || 1);
    for (const cv of [baseCv, fxCv]) { cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); }
    if (first || view.k === 1) fit();
    else { view.cx += (W - old.W) / 2; view.cy += (H - old.H) / 2; }
    baseDirty = fxDirty = true;
  }
  const X = x => view.cx + x * view.s;
  const Y = y => view.cy - y * view.s;
  const toUnit = (px, py) => [(px - view.cx) / view.s, (view.cy - py) / view.s];

  function zoomAt(px, py, factor) {
    const k = Math.max(1, Math.min(14, view.k * factor));
    const [ux, uy] = toUnit(px, py);
    view.k = k;
    view.s = view.s0 * k;
    view.cx = px - ux * view.s;
    view.cy = py + uy * view.s;
    if (k === 1) fit();
    baseDirty = fxDirty = true;
  }
  // Centre the view on a lon/lat at zoom k (used by presets and capture).
  function focus(lon, lat, k) {
    fit();
    const [ux, uy] = project(lon, lat);
    view.k = k; view.s = view.s0 * k;
    view.cx = W / 2 - ux * view.s;
    view.cy = H / 2 + uy * view.s;
    baseDirty = fxDirty = true;
  }

  function pathPts(ctx, pts, upto) {
    // upto: number of points (may be fractional) to draw
    const n = pts.length / 2;
    const m = upto === undefined ? n - 1 : Math.max(0, Math.min(n - 1, upto));
    const last = Math.floor(m);
    let pen = false;
    for (let i = 0; i <= last; i++) {
      const x = pts[2 * i];
      if (x !== x) { pen = false; continue; } // NaN: antimeridian break
      const sx = X(x), sy = Y(pts[2 * i + 1]);
      if (pen) ctx.lineTo(sx, sy); else { ctx.moveTo(sx, sy); pen = true; }
    }
    const f = m - last;
    if (f > 0 && last + 1 < n) {
      const x0 = pts[2 * last], x1 = pts[2 * last + 2];
      if (x0 === x0 && x1 === x1 && pen) {
        ctx.lineTo(X(x0 + (x1 - x0) * f), Y(pts[2 * last + 1] + (pts[2 * last + 3] - pts[2 * last + 1]) * f));
      }
    }
  }

  function drawBase() {
    baseDirty = false;
    const c = bctx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.clearRect(0, 0, W, H);
    // ocean
    c.beginPath();
    outline.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
    c.closePath();
    c.fillStyle = '#0c1730';
    c.fill();
    c.strokeStyle = '#1b2a48';
    c.lineWidth = 1;
    c.stroke();
    c.save();
    c.clip();
    // land
    c.beginPath();
    for (const r of landRings) {
      for (let i = 0; i < r.length; i += 2) {
        const sx = X(r[i]), sy = Y(r[i + 1]);
        if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy);
      }
      c.closePath();
    }
    c.fillStyle = '#14233f';
    c.fill();
    c.strokeStyle = '#263a5c';
    c.lineWidth = 0.7;
    c.stroke();
    // every route
    const routeAlpha = (0.05 + 0.02 * Math.min(4, view.k - 1)) * (1 - 0.7 * dim);
    c.globalCompositeOperation = 'lighter';
    c.strokeStyle = `rgba(56,189,248,${routeAlpha})`;
    c.lineWidth = 0.8;
    c.beginPath();
    for (const pts of routeArcs) pathPts(c, pts);
    c.stroke();
    c.globalCompositeOperation = 'source-over';
    // airports
    const zr = Math.pow(view.k, 0.35);
    c.fillStyle = `rgba(125,211,252,${0.55 - 0.3 * dim})`;
    c.beginPath();
    for (let i = 0; i < G.n; i++) {
      const sx = X(AX[i]), sy = Y(AY[i]);
      if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
      const r = (0.7 + Math.sqrt(degree[i]) * 0.065) * zr;
      c.moveTo(sx + r, sy);
      c.arc(sx, sy, r, 0, 2 * Math.PI);
    }
    c.fill();
    c.restore();
  }

  /* ------------------------------------------------------------ fx scene */

  // The scene is a list of timed items replayed against `clock`:
  //   arcs:   { pts, t0, dur, color, width, alpha, group }
  //   dots:   { v, t0, color, r, ring }
  //   planes: { legs: [pts], t0, period, offset, color }
  //   pins:   { x, y, color, label }   (unit coordinates)
  let clock = 0, speed = 1;
  const scene = { arcs: [], dots: [], planes: [], pins: [], labels: [] };
  const groupAlpha = new Map(); // group -> { from, to, t0, dur }
  let timers = [];
  let highlight = null; // function(item) -> boolean, for hovered itinerary

  function clearScene() {
    scene.arcs = []; scene.dots = []; scene.planes = []; scene.pins = []; scene.labels = [];
    groupAlpha.clear();
    timers = [];
    highlight = null;
    setDim(0);
    fxDirty = true;
  }
  function at(t, fn) { timers.push({ t, fn }); }
  function fadeGroup(group, to, t0, dur) {
    const cur = groupValue(group);
    groupAlpha.set(group, { from: cur, to, t0, dur });
  }
  function groupValue(group) {
    const g = groupAlpha.get(group);
    if (!g) return 1;
    const p = Math.max(0, Math.min(1, (clock - g.t0) / g.dur));
    return g.from + (g.to - g.from) * p;
  }
  function setDim(d) { if (d !== dim) { dim = d; baseDirty = true; } }
  const ease = t => 1 - Math.pow(1 - t, 3);

  function busy() {
    if (timers.length) return true;
    for (const a of scene.arcs) if (clock < a.t0 + a.dur) return true;
    for (const d of scene.dots) if (clock < d.t0 + 700) return true;
    for (const g of groupAlpha.values()) if (clock < g.t0 + g.dur) return true;
    return scene.planes.length > 0;
  }

  function drawFx() {
    fxDirty = false;
    const c = fctx;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.clearRect(0, 0, W, H);
    const lw = Math.pow(view.k, 0.3);
    c.lineCap = 'round';
    c.lineJoin = 'round';

    // arcs, batched by style
    let style = null;
    c.globalCompositeOperation = 'lighter';
    for (const a of scene.arcs) {
      if (clock < a.t0) continue;
      const p = ease(Math.min(1, (clock - a.t0) / a.dur));
      let alpha = a.alpha * groupValue(a.group);
      let width = a.width;
      if (highlight && a.item !== undefined) {
        if (highlight(a)) { alpha = 1; width *= 1.8; } else alpha *= 0.25;
      }
      if (alpha <= 0.003) continue;
      const key = a.color + alpha.toFixed(3) + width;
      if (key !== style) {
        if (style !== null) c.stroke();
        c.strokeStyle = a.color;
        c.globalAlpha = alpha;
        c.lineWidth = width * lw;
        c.beginPath();
        style = key;
      }
      pathPts(c, a.pts, p * (a.pts.length / 2 - 1));
    }
    if (style !== null) c.stroke();
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';

    // airport dots (pop in with a ring)
    const zr = Math.pow(view.k, 0.3);
    for (const d of scene.dots) {
      if (clock < d.t0) continue;
      const t = (clock - d.t0) / 700;
      const sx = X(AX[d.v]), sy = Y(AY[d.v]);
      const ga = groupValue(d.group);
      if (ga <= 0.003) continue;
      c.globalAlpha = ga;
      if (d.ring && t < 1) {
        c.strokeStyle = d.color;
        c.globalAlpha = (1 - t) * 0.9 * ga;
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(sx, sy, d.r * zr + t * 10, 0, 2 * Math.PI);
        c.stroke();
        c.globalAlpha = ga;
      }
      c.fillStyle = d.color;
      c.beginPath();
      c.arc(sx, sy, d.r * zr * Math.min(1, 0.4 + t), 0, 2 * Math.PI);
      c.fill();
      if (d.stroke) { c.strokeStyle = d.stroke; c.lineWidth = 1.2; c.stroke(); }
    }
    c.globalAlpha = 1;

    // planes moving along itineraries
    for (const pl of scene.planes) {
      if (clock < pl.t0) continue;
      if (highlight && !highlight(pl)) continue;
      const f = (((clock - pl.t0) / pl.period + pl.offset) % 1 + 1) % 1;
      const pos = alongLegs(pl.legs, f);
      if (!pos) continue;
      const sx = X(pos[0]), sy = Y(pos[1]);
      const g = c.createRadialGradient(sx, sy, 0, sx, sy, 7);
      g.addColorStop(0, pl.color);
      g.addColorStop(1, 'rgba(253,230,138,0)');
      c.fillStyle = g;
      c.beginPath(); c.arc(sx, sy, 7, 0, 2 * Math.PI); c.fill();
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(sx, sy, 1.8, 0, 2 * Math.PI); c.fill();
    }

    // pins and labels
    c.font = '600 12px ui-sans-serif, system-ui, -apple-system, sans-serif';
    c.textBaseline = 'middle';
    for (const p of scene.pins) {
      if (clock < (p.t0 || 0)) continue;
      const sx = X(p.x), sy = Y(p.y);
      c.strokeStyle = p.color; c.lineWidth = 2;
      c.beginPath(); c.arc(sx, sy, 6, 0, 2 * Math.PI); c.stroke();
      c.fillStyle = p.color;
      c.beginPath(); c.arc(sx, sy, 2.4, 0, 2 * Math.PI); c.fill();
      if (p.cross) {
        c.beginPath(); c.moveTo(sx - 11, sy); c.lineTo(sx - 7, sy); c.moveTo(sx + 7, sy); c.lineTo(sx + 11, sy);
        c.moveTo(sx, sy - 11); c.lineTo(sx, sy - 7); c.moveTo(sx, sy + 7); c.lineTo(sx, sy + 11); c.stroke();
      }
    }
    const placed = [];
    for (const l of scene.labels) {
      if (clock < (l.t0 || 0)) continue;
      const sx = X(AX[l.v]), sy = Y(AY[l.v]);
      const text = l.text;
      const w = c.measureText(text).width;
      const dx = l.dx === undefined ? 9 : l.dx;
      const x0 = dx < 0 ? sx + dx - w - 8 : sx + dx;
      if (placed.some(r => x0 < r[0] + r[2] + 2 && r[0] < x0 + w + 10 && sy - 9 < r[1] + 18 && r[1] < sy + 9)) continue;
      placed.push([x0, sy - 9, w + 8]);
      c.fillStyle = 'rgba(10,17,32,.82)';
      roundRect(c, x0, sy - 9, w + 8, 18, 5); c.fill();
      c.fillStyle = l.color || '#e6edf7';
      c.fillText(text, x0 + 4, sy + 0.5);
    }
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function alongLegs(legs, f) {
    // legs: array of pts arrays; position at fraction f of the total point count
    let total = 0;
    for (const l of legs) total += l.length / 2 - 1;
    let m = f * total;
    for (const l of legs) {
      const n = l.length / 2 - 1;
      if (m <= n) {
        const i = Math.floor(m), t = m - i;
        const x0 = l[2 * i], y0 = l[2 * i + 1];
        const x1 = l[2 * Math.min(n, i + 1)], y1 = l[2 * Math.min(n, i + 1) + 1];
        if (x0 !== x0) return x1 === x1 ? [x1, y1] : null;
        if (x1 !== x1) return [x0, y0];
        return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      }
      m -= n;
    }
    return null;
  }

  /* ------------------------------------------------------------- tick */

  function tick(dt) {
    clock += dt * speed;
    if (timers.length) {
      const due = timers.filter(t => t.t <= clock);
      if (due.length) {
        timers = timers.filter(t => t.t > clock);
        due.sort((a, b) => a.t - b.t).forEach(t => t.fn());
      }
    }
    if (busy()) fxDirty = true;
    if (baseDirty) drawBase();
    if (fxDirty) drawFx();
  }

  /* ---------------------------------------------------------- helpers */

  const LEVEL = ['#fde047', '#f97316', '#ec4899', '#a78bfa', '#38bdf8', '#34d399'];
  const hash = i => { const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
  const ap = i => G.airports[i];
  const apLabel = i => `${ap(i)[0]} · ${ap(i)[1]}`;
  const escapeHtml = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  const cityIndex = new Map(); // city -> { airports: [], countries: Set }
  for (let i = 0; i < G.n; i++) {
    const c = ap(i)[2];
    if (!cityIndex.has(c)) cityIndex.set(c, { airports: [], countries: new Set() });
    cityIndex.get(c).airports.push(i);
    cityIndex.get(c).countries.add(ap(i)[3]);
  }
  const cityNames = [...cityIndex.keys()].sort();

  function legend(rows) {
    $('legend').innerHTML = rows.map(([kind, color, text]) =>
      `<div class="legend-row"><span class="${kind}" style="background:${color}"></span>${text}</div>`).join('');
  }
  function hint(text) { $('hint').textContent = text || ''; }

  /* ------------------------------------------------------------ pickers */

  function searchAirports(q) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    const scored = [];
    for (let i = 0; i < G.n; i++) {
      const [code, name, city, country] = ap(i);
      const c = code.toLowerCase();
      let s = -1;
      if (c === q) s = 1000;
      else if (c.startsWith(q)) s = 600;
      else if (city.toLowerCase().startsWith(q)) s = 400;
      else if (name.toLowerCase().includes(q)) s = 250;
      else if (city.toLowerCase().includes(q)) s = 200;
      else if (country.toLowerCase().startsWith(q)) s = 50;
      if (s >= 0) scored.push([s + Math.min(99, Math.sqrt(degree[i])), i]);
    }
    return scored.sort((a, b) => b[0] - a[0]).slice(0, 8).map(x => ({
      value: x[1], html: `<b>${ap(x[1])[0]}</b>${escapeHtml(ap(x[1])[1])} <small>${escapeHtml(ap(x[1])[2])}, ${escapeHtml(ap(x[1])[3])}</small>`,
    }));
  }
  function searchCities(q) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    const starts = [], has = [];
    for (const c of cityNames) {
      const l = c.toLowerCase();
      if (l.startsWith(q)) starts.push(c); else if (l.includes(q)) has.push(c);
    }
    return starts.concat(has).slice(0, 8).map(c => {
      const info = cityIndex.get(c);
      return { value: c, html: `${escapeHtml(c)} <small>${[...info.countries].map(escapeHtml).join(', ')} · ${info.airports.length} airport${info.airports.length > 1 ? 's' : ''}</small>` };
    });
  }

  function makePicker(root, { kind, onPick }) {
    const input = root.querySelector('input'), list = root.querySelector('.suggest');
    let items = [], active = 0;
    const close = () => { list.hidden = true; };
    function render() {
      if (!items.length) { close(); return; }
      list.innerHTML = items.map((it, i) => `<li data-i="${i}" class="${i === active ? 'active' : ''}">${it.html}</li>`).join('');
      list.hidden = false;
    }
    function pick(it) { close(); onPick(it.value); }
    input.addEventListener('input', () => {
      const k = kind();
      items = k === 'airport' ? searchAirports(input.value) : k === 'city' ? searchCities(input.value) : [];
      active = 0;
      render();
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
      else if (e.key === 'Enter') {
        if (!list.hidden && items[active]) pick(items[active]);
        else if (kind() === 'geo') onPick(input.value);
        e.preventDefault();
      } else if (e.key === 'Escape') close();
    });
    input.addEventListener('change', () => { if (kind() === 'geo') onPick(input.value); });
    input.addEventListener('blur', () => setTimeout(close, 150));
    list.addEventListener('mousedown', e => {
      const li = e.target.closest('li');
      if (li) { e.preventDefault(); pick(items[+li.dataset.i]); }
    });
    return { input, set: text => { input.value = text; } };
  }

  /* ------------------------------------------------------------- tabs */

  let tab = 'reach';
  function setTab(t) {
    tab = t;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.tab').forEach(s => { s.hidden = s.dataset.tab !== t; });
    clearScene();
    hint('');
    legend([]);
    if (t === 'reach') { if (reach.v !== null) runReach(false); else legendReach(); }
    if (t === 'route') { if (route.result) showRouteResult(false); else hint('Pick two endpoints, or click an airport on the map.'); }
    if (t === 'network') setNet(net);
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));

  /* ------------------------------------------------------------ Reach */

  const reach = { v: null, stops: 2 };
  const reachPicker = makePicker(document.querySelector('[data-picker="reach"]'), {
    kind: () => 'airport',
    onPick: v => { selectReach(v); runReach(true); },
  });
  function selectReach(v) { reach.v = v; reachPicker.set(apLabel(v)); }
  $('stops').addEventListener('input', e => { reach.stops = +e.target.value; $('stopsOut').textContent = reach.stops; });
  $('reachRun').addEventListener('click', () => { if (reach.v !== null) runReach(true); });
  $('reachClear').addEventListener('click', () => {
    reach.v = null; reachPicker.set(''); clearScene(); legendReach();
    $('airportCard').hidden = true; $('reachTable').hidden = true; $('reachNote').hidden = true;
  });
  function legendReach() {
    const n = reach.v === null ? 5 : reach.stops + 1;
    legend(Array.from({ length: n }, (_, i) => ['sw', LEVEL[i], i ? `${i + 1} flights` : '1 flight (direct)']));
    if (reach.v === null) hint('Type an airport or click one on the map.');
  }

  function runReach(animate) {
    const v = reach.v, k = reach.stops + 1;
    clearScene();
    setDim(1);
    hint('');
    const r = N.reachable(G, v, k);
    const dep = N.departures(G, v);
    const countries = N.airportToCountries(G, v);
    const all = N.destinations(G, v);
    const a = ap(v);
    $('airportCard').hidden = false;
    $('airportCard').innerHTML = `<h3>${a[0]} · ${escapeHtml(a[1])}</h3><div class="loc">${escapeHtml(a[2])}, ${escapeHtml(a[3])}</div>
      <div class="kv"><div><b>${fmt(dep.flights)}</b><span>departures</span></div>
      <div><b>${fmt(dep.airlines)}</b><span>airlines</span></div>
      <div><b>${fmt(countries.size)}</b><span>countries direct</span></div></div>
      <p class="note">With any number of stopovers: <b>${fmt(all.airports.size)}</b> airports, ${fmt(all.cities.size - 1)} other cities and ${fmt(all.countries.size)} countries.</p>`;

    // table: cumulative counts per number of flights
    const tbody = $('reachTable').querySelector('tbody');
    const rows = [];
    const seenA = new Set(), seenC = new Set(), seenK = new Set();
    r.levels.forEach((lvl, i) => {
      for (const x of lvl) { seenA.add(x.v); seenC.add(ap(x.v)[2]); seenK.add(ap(x.v)[3]); }
      rows.push({ n: lvl.length, a: seenA.size, c: seenC.size, k: seenK.size });
    });
    tbody.innerHTML = rows.map((row, i) => `<tr data-l="${i}" class="${animate ? 'pending' : ''}">
      <td><span class="lv" style="background:${LEVEL[i % LEVEL.length]}"></span>${i + 1}</td>
      <td>+${fmt(row.n)}</td><td>${fmt(row.a)}</td><td>${fmt(row.c)}</td><td>${fmt(row.k)}</td></tr>`).join('');
    $('reachTable').hidden = false;
    const back = r.levels.some(l => l.some(x => x.v === v));
    $('reachNote').hidden = false;
    $('reachNote').innerHTML = `Counts are cumulative, as menu option 6 prints them for <i>X</i> = ${reach.stops} stopover${reach.stops === 1 ? '' : 's'}` +
      (back ? `. Like the original, the origin itself is counted once a round trip returns to it.` : '.') +
      ` The original program's country count repeats the city count (it keys countries by city); this column shows the real number of countries.`;

    // animation
    const t0 = clock + 150;
    const levelDur = 1500;
    scene.pins.push({ x: AX[v], y: AY[v], color: '#fff', t0: clock });
    scene.labels.push({ v, text: a[0], color: '#fff', t0: clock });
    r.levels.forEach((lvl, i) => {
      const start = animate ? t0 + i * levelDur : -1e9;
      const color = LEVEL[i % LEVEL.length];
      const n = lvl.length;
      const width = n > 1500 ? 0.55 : n > 400 ? 0.8 : 1.2;
      const alpha = n > 1500 ? 0.35 : n > 400 ? 0.5 : 0.85;
      for (const x of lvl) {
        const delay = animate ? hash(x.v) * levelDur * 0.55 : 0;
        scene.arcs.push({ pts: arc(x.from, x.v), t0: start + delay, dur: animate ? levelDur * 0.45 : 1, color, width, alpha, group: 'l' + i });
        scene.dots.push({ v: x.v, t0: start + delay + (animate ? levelDur * 0.45 : 0), color, r: n > 1500 ? 1.3 : 1.8, ring: animate && n < 400, group: 'l' + i });
      }
      if (animate) {
        at(start, () => { const tr = tbody.querySelector(`tr[data-l="${i}"]`); if (tr) tr.classList.remove('pending'); });
        // older levels fade back a little so the newest frontier stands out
        if (i > 0) at(start, () => fadeGroup('l' + (i - 1), 0.45, clock, 600));
      }
    });
    legendReach();
    fxDirty = true;
  }

  /* --------------------------------------------------------- Best flight */

  const route = {
    from: { type: 'airport', v: G.byCode.get('OPO') },
    to: { type: 'airport', v: G.byCode.get('SYD') },
    airlines: '', minimize: false, result: null, armed: 'from',
  };
  const endpointEls = {};
  for (const end of ['from', 'to']) {
    const el = document.querySelector(`.endpoint[data-end="${end}"]`);
    const picker = makePicker(el.querySelector('.picker'), {
      kind: () => route[end].type,
      onPick: val => {
        const t = route[end].type;
        if (t === 'airport') route[end] = { type: 'airport', v: val };
        else if (t === 'city') route[end] = { type: 'city', city: val };
        else {
          const m = String(val).match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
          if (!m) return;
          route[end] = { type: 'geo', lat: Math.max(-90, Math.min(90, +m[1])), lon: Math.max(-180, Math.min(180, +m[2])) };
        }
        syncEndpoint(end);
        previewEndpoints();
      },
    });
    picker.input.addEventListener('focus', () => { route.armed = end; updatePickHint(); });
    el.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
      const t = b.dataset.type;
      const cur = route[end];
      if (t === cur.type) return;
      // keep the place when switching type where it makes sense
      if (t === 'city') route[end] = { type: 'city', city: cur.type === 'airport' ? ap(cur.v)[2] : null };
      else if (t === 'airport') route[end] = { type: 'airport', v: cur.type === 'city' && cur.city ? cityIndex.get(cur.city).airports[0] : null };
      else route[end] = { type: 'geo', lat: null, lon: null };
      route.armed = end;
      syncEndpoint(end);
      updatePickHint();
      previewEndpoints();
    }));
    endpointEls[end] = { el, picker };
  }
  function endpointText(e) {
    if (e.type === 'airport') return e.v === null || e.v === undefined ? '' : apLabel(e.v);
    if (e.type === 'city') return e.city || '';
    return e.lat === null || e.lat === undefined ? '' : `${e.lat.toFixed(2)}, ${e.lon.toFixed(2)}`;
  }
  function endpointValid(e) {
    if (e.type === 'airport') return e.v !== null && e.v !== undefined;
    if (e.type === 'city') return !!e.city && cityIndex.has(e.city);
    return e.lat !== null && e.lat !== undefined;
  }
  function syncEndpoint(end) {
    const { el, picker } = endpointEls[end];
    const e = route[end];
    el.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.type === e.type));
    picker.input.placeholder = e.type === 'airport' ? 'Code, name or city' : e.type === 'city' ? 'City name' : 'Click the map, or type "lat, lon"';
    picker.set(endpointText(e));
  }
  function updatePickHint() {
    if (tab !== 'route') return;
    const e = route[route.armed];
    stage.classList.toggle('picking', e.type === 'geo');
    hint(e.type === 'geo' ? `Click anywhere on the map to set "${route.armed === 'from' ? 'From' : 'To'}".` : '');
  }
  $('airlines').addEventListener('input', e => { route.airlines = e.target.value; });
  $('minimize').addEventListener('change', e => { route.minimize = e.target.checked; });
  $('routeRun').addEventListener('click', () => runRoute(true));
  $('routeClear').addEventListener('click', () => {
    route.result = null; clearScene(); $('routeSummary').hidden = true; $('itins').innerHTML = '';
    previewEndpoints();
  });

  function endpointPins(e, color, t0) {
    if (!endpointValid(e)) return;
    if (e.type === 'geo') {
      const [x, y] = project(e.lon, e.lat);
      scene.pins.push({ x, y, color, cross: true, t0 });
    }
    for (const v of N.endpoints(G, e)) {
      scene.pins.push({ x: AX[v], y: AY[v], color, t0 });
      scene.labels.push({ v, text: ap(v)[0], color, t0 });
    }
  }
  function previewEndpoints() {
    if (route.result) return;
    clearScene();
    endpointPins(route.from, '#fff', clock);
    endpointPins(route.to, '#fde68a', clock);
    fxDirty = true;
  }

  function parseAirlines(text) {
    return text.split(',').map(s => s.trim()).filter(Boolean);
  }

  function runRoute(animate) {
    if (!endpointValid(route.from) || !endpointValid(route.to)) { hint('Choose both endpoints first.'); return; }
    stage.classList.remove('picking');
    const list = parseAirlines(route.airlines);
    const unknown = list.filter(s => !G.airlineByKey.has(s));
    const trace = [];
    let res = N.bestFlights(G, route.from, route.to, list, trace);
    const found = res.length;
    if (route.minimize && res.length) res = N.minimizeAirlines(G, res);
    route.result = { res, trace, found, list, unknown, from: { ...route.from }, to: { ...route.to }, minimize: route.minimize };
    showRouteResult(animate);
  }

  function itinKm(p) {
    let d = 0;
    for (const f of p) d += N.haversine(ap(f[0])[4], ap(f[1])[4], ap(f[0])[5], ap(f[1])[5]) * KM;
    return d;
  }

  function showRouteResult(animate) {
    const R = route.result;
    clearScene();
    setDim(1);
    hint('');
    const t0 = clock + 100;
    const levelDur = 1100;
    // search frontier, one colour, the newest level brightest
    const reached = new Set();
    R.trace.forEach((lvl, i) => {
      const last = new Map();
      for (const [v, w] of lvl) last.set(w, v);
      const start = animate ? t0 + i * levelDur : -1e9;
      const n = last.size;
      for (const [w, v] of last) {
        const delay = animate ? hash(w + i * 7) * levelDur * 0.5 : 0;
        scene.arcs.push({ pts: arc(v, w), t0: start + delay, dur: animate ? levelDur * 0.45 : 1, color: '#38bdf8',
          width: n > 1500 ? 0.5 : 0.8, alpha: n > 1500 ? 0.3 : 0.45, group: 'search' });
        if (!reached.has(w)) {
          reached.add(w);
          scene.dots.push({ v: w, t0: start + delay + (animate ? levelDur * 0.45 : 0), color: '#7dd3fc', r: 1.2, group: 'search' });
        }
      }
    });
    const searchEnd = animate ? t0 + R.trace.length * levelDur : clock;
    endpointPins(R.from, '#fff', clock);
    endpointPins(R.to, '#fde68a', clock);

    // results
    const legDur = 700;
    const resStart = searchEnd + (animate ? 200 : 0);
    if (animate) {
      at(resStart, () => fadeGroup('search', 0.18, clock, 700));
    } else {
      groupAlpha.set('search', { from: 0.18, to: 0.18, t0: 0, dur: 1 });
    }
    const shown = R.res.slice(0, 120);
    shown.forEach((p, idx) => {
      const legs = p.map(f => arc(f[0], f[1]));
      legs.forEach((pts, j) => {
        scene.arcs.push({ pts, t0: animate ? resStart + j * legDur + idx * 12 : -1e9, dur: animate ? legDur : 1,
          color: '#fde68a', width: 1.6, alpha: 0.85, group: 'res', item: idx });
      });
      p.forEach((f, j) => {
        if (j > 0) scene.dots.push({ v: f[0], t0: animate ? resStart + j * legDur : -1e9, color: '#fde68a', r: 2.6, ring: animate && idx === 0, group: 'res' });
      });
      if (idx < 40) {
        scene.planes.push({ legs, t0: animate ? resStart + p.length * legDur : clock, period: 2600 * p.length, offset: hash(idx), color: '#fde68a', item: idx });
      }
    });
    // label stopover airports of the first itinerary set (avoid clutter: only if few)
    const stopovers = new Set();
    for (const p of shown) for (let j = 1; j < p.length; j++) stopovers.add(p[j][0]);
    if (stopovers.size <= 12) for (const v of stopovers) scene.labels.push({ v, text: ap(v)[0], color: '#fde68a', t0: animate ? resStart + legDur : clock, dx: -9 });

    legend([['sw', '#38bdf8', 'BFS frontier (one level per flight)'], ['sw', '#fde68a', 'Minimum-stop itineraries'],
      ['dot', '#ffffff', 'From'], ['dot', '#fde68a', 'To']]);

    // summary
    const s = $('routeSummary');
    s.hidden = false;
    let html;
    if (!R.res.length) {
      html = `<b>No connection</b> found${R.list.length ? ' with only these airlines' : ''}. The search explored ${fmt(reached.size)} airports in ${R.trace.length} level${R.trace.length === 1 ? '' : 's'}.`;
    } else {
      const flights = R.res[0].length;
      html = `<b>${fmt(R.res.length)}</b> itinerar${R.res.length === 1 ? 'y' : 'ies'} with <b>${flights}</b> flight${flights > 1 ? 's' : ''} (${flights - 1} stopover${flights === 2 ? '' : 's'}).` +
        (R.minimize ? ` Fewest airlines kept ${fmt(R.res.length)} of ${fmt(R.found)}.` : '') +
        ` The BFS reached ${fmt(reached.size)} airports in ${R.trace.length} level${R.trace.length === 1 ? '' : 's'}.`;
    }
    const warns = [];
    for (const e of [R.from, R.to]) {
      if (e.type === 'city') {
        const info = cityIndex.get(e.city);
        if (info.countries.size > 1) warns.push(`"${escapeHtml(e.city)}" matches airports in ${info.countries.size} countries (${[...info.countries].map(escapeHtml).join(', ')}). The original program matches cities by name only, so the first one reached wins.`);
      }
      if (e.type === 'geo') {
        const v = N.endpoints(G, e)[0];
        warns.push(`Nearest airport to (${e.lat.toFixed(2)}, ${e.lon.toFixed(2)}): ${ap(v)[0]}, ${escapeHtml(ap(v)[2])} (${fmt(Math.round(N.haversine(e.lat, ap(v)[4], e.lon, ap(v)[5]) * KM))} km).`);
      }
    }
    if (R.unknown.length) warns.push(`Unknown airline${R.unknown.length > 1 ? 's' : ''}: ${R.unknown.map(escapeHtml).join(', ')}.`);
    s.innerHTML = html + warns.map(w => `<span class="warn">${w}</span>`).join('');
    if (!CAPTURE) s.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

    const ol = $('itins');
    ol.innerHTML = shown.map((p, idx) => {
      const parts = [`<span class="ap">${ap(p[0][0])[0]}</span>`];
      for (const f of p) parts.push(`<span class="arrow">→</span><span class="al">${escapeHtml(G.airlines[f[2]][1])}</span><span class="arrow">→</span><span class="ap">${ap(f[1])[0]}</span>`);
      return `<li data-i="${idx}"><span class="dist">${fmt(Math.round(itinKm(p)))} km</span>${parts.join('')}</li>`;
    }).join('') + (R.res.length > shown.length ? `<li class="muted">… and ${fmt(R.res.length - shown.length)} more</li>` : '');
    ol.querySelectorAll('li[data-i]').forEach(li => {
      const idx = +li.dataset.i;
      li.addEventListener('mouseenter', () => { highlight = a => a.item === idx; fxDirty = true; });
      li.addEventListener('mouseleave', () => { if (!li.classList.contains('on')) { highlight = sticky; fxDirty = true; } });
      li.addEventListener('click', () => {
        const on = li.classList.toggle('on');
        ol.querySelectorAll('li.on').forEach(o => { if (o !== li) o.classList.remove('on'); });
        sticky = on ? (a => a.item === idx) : null;
        highlight = sticky;
        fxDirty = true;
      });
    });
    fxDirty = true;
  }
  let sticky = null;

  const PRESETS = [
    { label: 'Porto → Sydney', from: { type: 'airport', code: 'OPO' }, to: { type: 'airport', code: 'SYD' } },
    { label: 'Porto → "Sydney" (cities)', from: { type: 'city', city: 'Porto' }, to: { type: 'city', city: 'Sydney' } },
    { label: 'Madeira → Honolulu', from: { type: 'airport', code: 'FNC' }, to: { type: 'airport', code: 'HNL' } },
    { label: 'Lisbon → Tokyo, fewest airlines', from: { type: 'city', city: 'Lisbon' }, to: { type: 'city', city: 'Tokyo' }, minimize: true },
    { label: 'Paris → JFK on AFR, DAL only', from: { type: 'city', city: 'Paris' }, to: { type: 'airport', code: 'JFK' }, airlines: 'AFR, DAL' },
    { label: 'Reykjavík point → Cape Town', from: { type: 'geo', lat: 64.13, lon: -21.9 }, to: { type: 'city', city: 'Cape Town' } },
  ];
  function specToEndpoint(s) {
    if (s.type === 'airport') return { type: 'airport', v: G.byCode.get(s.code) };
    if (s.type === 'city') return { type: 'city', city: s.city };
    return { type: 'geo', lat: s.lat, lon: s.lon };
  }
  function applyRoute(p, animate) {
    route.from = specToEndpoint(p.from);
    route.to = specToEndpoint(p.to);
    route.airlines = p.airlines || '';
    route.minimize = !!p.minimize;
    $('airlines').value = route.airlines;
    $('minimize').checked = route.minimize;
    syncEndpoint('from'); syncEndpoint('to');
    sticky = null;
    runRoute(animate);
  }
  $('presets').innerHTML = PRESETS.map((p, i) => `<button class="chip" data-p="${i}">${escapeHtml(p.label)}</button>`).join('');
  $('presets').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => applyRoute(PRESETS[+b.dataset.p], true)));
  syncEndpoint('from'); syncEndpoint('to');

  /* ------------------------------------------------------------ Network */

  let net = 'busiest';
  const essential = N.essentialAirports(G);
  const textbook = N.articulationPoints(G);
  const top40 = N.topTraffic(G, 40);
  document.querySelectorAll('.sub-tabs button').forEach(b => b.addEventListener('click', () => setNet(b.dataset.net)));
  $('topK').addEventListener('input', e => { $('topOut').textContent = e.target.value; if (tab === 'network' && net === 'busiest') drawBusiest(false); });

  function setNet(which) {
    net = which;
    document.querySelectorAll('.sub-tabs button').forEach(b => b.classList.toggle('on', b.dataset.net === which));
    document.querySelectorAll('.net').forEach(s => { s.hidden = s.dataset.net !== which; });
    clearScene();
    if (which === 'busiest') drawBusiest(true);
    if (which === 'essential') drawEssential(true);
    if (which === 'longest') drawLongest(0, true);
  }

  function drawBusiest(animate) {
    clearScene();
    setDim(0.6);
    const k = +$('topK').value;
    const top = top40.slice(0, k);
    const max = top40[0].degree;
    top.forEach((t, i) => {
      const r = 2 + Math.sqrt(t.degree / max) * 16;
      scene.dots.push({ v: t.v, t0: animate ? clock + i * 60 : -1e9, color: 'rgba(251,191,36,.28)', stroke: '#fbbf24', r, ring: animate, group: 'b' });
      if (i < 12) scene.labels.push({ v: t.v, text: t.code, color: '#fde68a', t0: animate ? clock + i * 60 : 0, dx: r + 4 });
    });
    $('bars').innerHTML = top.map(t => `<li data-v="${t.v}" title="${escapeHtml(ap(t.v)[1])}, ${escapeHtml(ap(t.v)[2])}"><span class="code">${t.code}</span>` +
      `<span class="bar" style="width:${(t.degree / max * 100).toFixed(1)}%"></span><span class="n">${fmt(t.degree)}</span></li>`).join('');
    hoverList($('bars'));
    legend([['dot', '#fbbf24', 'Departures + arrivals (area)']]);
    fxDirty = true;
  }

  function drawEssential(animate) {
    clearScene();
    setDim(0.6);
    $('essCount').textContent = fmt(essential.size);
    const onlyOrig = [...essential].filter(c => !textbook.has(c));
    $('essNote').innerHTML = `Same Tarjan-style DFS as the original. A textbook articulation-point algorithm finds ${fmt(textbook.size)}` +
      (onlyOrig.length ? `: the original also lists ${onlyOrig.join(', ')}, the root of its first DFS tree (it marks a root with one child too).` : '.');
    const list = [...essential].map(c => G.byCode.get(c)).sort((a, b) => degree[b] - degree[a]);
    list.forEach((v, i) => {
      scene.dots.push({ v, t0: animate ? clock + hash(v) * 1200 : -1e9, color: '#f87171', r: 2.6, ring: animate, group: 'e' });
    });
    renderEssList();
    legend([['dot', '#f87171', 'Essential airport'], ['sw', 'rgba(56,189,248,.6)', 'Routes']]);
    fxDirty = true;
  }
  function renderEssList() {
    const q = $('essFilter').value.trim().toLowerCase();
    const list = [...essential].map(c => G.byCode.get(c))
      .filter(v => !q || ap(v).slice(0, 4).some(s => s.toLowerCase().includes(q)))
      .sort((a, b) => (ap(a)[3] + ap(a)[0] < ap(b)[3] + ap(b)[0] ? -1 : 1));
    $('essList').innerHTML = list.map(v => `<li data-v="${v}"><b>${ap(v)[0]}</b><span>${escapeHtml(ap(v)[1])} · ${escapeHtml(ap(v)[3])}</span></li>`).join('');
    hoverList($('essList'));
  }
  $('essFilter').addEventListener('input', renderEssList);

  const tripPairs = D.maxTrip.pairs.map(([a, b]) => {
    // the C++ prints names; resolve them to airports that really are maxTrip.stops flights apart
    const as = [], bs = [];
    for (let i = 0; i < G.n; i++) { if (ap(i)[1] === a) as.push(i); if (ap(i)[1] === b) bs.push(i); }
    for (const x of as) for (const y of bs) {
      const p = N.shortestRoute(G, x, y);
      if (p && p.length === D.maxTrip.stops) return { a: x, b: y, path: p };
    }
    return null;
  }).filter(Boolean);

  function drawLongest(i, animate) {
    clearScene();
    setDim(0.8);
    $('tripStops').textContent = D.maxTrip.stops;
    $('pairs').innerHTML = tripPairs.map((p, j) => `<li data-i="${j}" class="${j === i ? 'on' : ''}"><b>${ap(p.a)[0]}</b> ${escapeHtml(ap(p.a)[2])}` +
      `<span class="arrow">→</span><b>${ap(p.b)[0]}</b> ${escapeHtml(ap(p.b)[2])}</li>`).join('');
    $('pairs').querySelectorAll('li').forEach(li => li.addEventListener('click', () => drawLongest(+li.dataset.i, true)));
    const p = tripPairs[i];
    if (!p) return;
    $('tripRoute').innerHTML = `<b>${ap(p.a)[0]}</b>` + p.path.map(f =>
      ` <span class="arrow">→</span> <b title="${escapeHtml(ap(f[1])[1])}, ${escapeHtml(ap(f[1])[2])}, ${escapeHtml(ap(f[1])[3])}">${ap(f[1])[0]}</b>`).join('');
    const legDur = 650;
    const start = animate ? clock + 200 : -1e9;
    const legs = p.path.map(f => arc(f[0], f[1]));
    scene.pins.push({ x: AX[p.a], y: AY[p.a], color: '#fff', t0: clock });
    scene.labels.push({ v: p.a, text: ap(p.a)[0], color: '#fff', t0: clock, dx: 8 });
    legs.forEach((pts, j) => scene.arcs.push({ pts, t0: start + j * legDur, dur: animate ? legDur : 1, color: '#c4b5fd', width: 2, alpha: 0.95, group: 'trip' }));
    p.path.forEach((f, j) => {
      scene.dots.push({ v: f[1], t0: start + (j + 1) * legDur, color: '#c4b5fd', r: 2.6, ring: animate, group: 'trip' });
      scene.labels.push({ v: f[1], text: ap(f[1])[0], color: '#ddd6fe', t0: start + (j + 1) * legDur, dx: 8 });
    });
    scene.planes.push({ legs, t0: animate ? start + legs.length * legDur : clock, period: 1400 * legs.length, offset: 0, color: '#ddd6fe' });
    legend([['sw', '#c4b5fd', `${D.maxTrip.stops} flights: one shortest route`]]);
    fxDirty = true;
  }

  function hoverList(ol) {
    ol.querySelectorAll('li[data-v]').forEach(li => {
      li.addEventListener('mouseenter', () => {
        const v = +li.dataset.v;
        scene.dots.push({ v, t0: clock, color: '#ffffff', r: 3.5, ring: true, group: 'hover' });
        fxDirty = true;
      });
      li.addEventListener('mouseleave', () => { scene.dots = scene.dots.filter(d => d.group !== 'hover'); fxDirty = true; });
    });
  }

  /* -------------------------------------------------------- map input */

  const tip = $('tooltip');
  function nearestScreen(px, py, maxDist) {
    let best = -1, bd = maxDist * maxDist;
    for (let i = 0; i < G.n; i++) {
      const dx = X(AX[i]) - px, dy = Y(AY[i]) - py;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function inverse(px, py) {
    // invert the projection numerically (Newton on latitude, then longitude)
    const [ux, uy] = toUnit(px, py);
    let lat = uy / 1.0 * 57.3;
    for (let i = 0; i < 20; i++) {
      const y = project(0, lat)[1];
      const dy = (project(0, lat + 0.01)[1] - y) / 0.01;
      lat -= (y - uy) / dy;
    }
    const sx = project(1, lat)[0];
    const lon = ux / sx;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return [lat, lon];
  }

  let drag = null;
  stage.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false };
  });
  window.addEventListener('mousemove', e => {
    const r = stage.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved && view.k > 1) {
        stage.classList.add('dragging');
        view.cx = drag.cx + dx; view.cy = drag.cy + dy;
        baseDirty = fxDirty = true;
      }
    }
    if (px < 0 || py < 0 || px > W || py > H || drag) { tip.hidden = true; return; }
    const v = nearestScreen(px, py, 8);
    if (v < 0) { tip.hidden = true; return; }
    const a = ap(v);
    tip.innerHTML = `<b>${a[0]}</b> · ${escapeHtml(a[1])}<br><span class="muted">${escapeHtml(a[2])}, ${escapeHtml(a[3])}<br>` +
      `${fmt(G.adj[v].length)} departures · ${fmt(degree[v])} flights in + out</span>` +
      (essential.has(a[0]) && tab === 'network' && net === 'essential' ? '<br><span style="color:#fca5a5">Essential airport</span>' : '');
    tip.hidden = false;
    const tx = Math.min(px + 14, W - tip.offsetWidth - 8), ty = Math.min(py + 14, H - tip.offsetHeight - 8);
    tip.style.left = tx + 'px'; tip.style.top = ty + 'px';
  });
  window.addEventListener('mouseup', e => {
    if (!drag) return;
    const wasDrag = drag.moved;
    drag = null;
    stage.classList.remove('dragging');
    if (wasDrag) return;
    const r = stage.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (px < 0 || py < 0 || px > W || py > H) return;
    onMapClick(px, py);
  });
  function onMapClick(px, py) {
    if (tab === 'reach') {
      const v = nearestScreen(px, py, 10);
      if (v >= 0) { selectReach(v); runReach(true); }
    } else if (tab === 'route') {
      const end = route.armed;
      const e = route[end];
      if (e.type === 'geo') {
        const ll = inverse(px, py);
        if (!ll) return;
        route[end] = { type: 'geo', lat: ll[0], lon: ll[1] };
      } else {
        const v = nearestScreen(px, py, 10);
        if (v < 0) return;
        route[end] = e.type === 'city' ? { type: 'city', city: ap(v)[2] } : { type: 'airport', v };
      }
      syncEndpoint(end);
      route.result = null;
      $('routeSummary').hidden = true; $('itins').innerHTML = '';
      previewEndpoints();
      route.armed = end === 'from' ? 'to' : 'from';
      updatePickHint();
    }
  }
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  stage.addEventListener('mouseleave', () => { tip.hidden = true; });
  $('zoomIn').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.6));
  $('zoomOut').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.6));
  $('zoomReset').addEventListener('click', () => { fit(); baseDirty = fxDirty = true; });
  $('speed').addEventListener('input', e => { speed = +e.target.value; });
  window.addEventListener('resize', () => { resize(); });

  /* ------------------------------------------------------------- boot */

  $('hAirports').textContent = fmt(G.n);
  $('hFlights').textContent = fmt(N.numberOfFlights(G));
  $('hAirlines').textContent = fmt(G.airlines.length);
  resize();
  legendReach();

  window.viz = {
    tab: setTab,
    reach: (code, stops) => {
      setTab('reach');
      reach.stops = stops; $('stops').value = stops; $('stopsOut').textContent = stops;
      selectReach(G.byCode.get(code)); runReach(true);
    },
    route: (p, animate = true) => { setTab('route'); applyRoute(p, animate); },
    preset: i => { setTab('route'); applyRoute(PRESETS[i], true); },
    net: (which, arg) => { setTab('network'); setNet(which); if (which === 'longest' && arg !== undefined) drawLongest(arg, true); if (which === 'busiest' && arg) { $('topK').value = arg; $('topOut').textContent = arg; drawBusiest(true); } },
    caption: text => hint(text),
    focus,
    fit: () => { fit(); baseDirty = fxDirty = true; },
    speed: s => { speed = s; $('speed').value = s; },
    tick,
    get busy() { return busy(); },
    get clock() { return clock; },
  };

  if (!CAPTURE) {
    let last = performance.now();
    const loop = now => { tick(Math.min(100, now - last)); last = now; requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  } else {
    tick(0);
  }
})();
