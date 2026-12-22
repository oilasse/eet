// MODELS tab: deterministic model comparison, ensemble spread and an ASCII sounding
// with surface-parcel thermodynamics computed in the browser.

import { seg, L, blank, wrap, kv, btn, flow, table } from './text.js?v=202612220208';
import { localHour, dayName, fmtDayTime, dir16 } from './util.js?v=202612220208';
import { settings } from './store.js?v=202612220208';
import { SND_LEVELS } from './api.js?v=202612220208';

const metric = () => settings.units === 'metric';
const toT = c => (c == null ? null : metric() ? c : c * 9 / 5 + 32);
const tUnit = () => (metric() ? 'C' : 'F');
const amt = mm => (mm == null ? '--' : metric() ? `${mm.toFixed(1)}mm` : `${(mm / 25.4).toFixed(2)}in`);
const head = (code, title) => [L(code), L(title), blank()];
const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

// ------------------------------------------------------------------ physics
const RD = 287.04, CP = 1005.7, GRAV = 9.80665, LV = 2.501e6, EPS = 0.622, KAPPA = RD / CP;
const esat = tc => 6.112 * Math.exp((17.67 * tc) / (tc + 243.5));          // hPa
const rsat = (tc, p) => { const e = esat(tc); return (EPS * e) / Math.max(p - e, 1e-3); };

export function profileAt(snd, i) {
  const h = snd.h;
  const ps = h.surface_pressure?.[i];
  if (ps == null || h.temperature_2m?.[i] == null) return null;
  const pts = [{ p: ps, t: h.temperature_2m[i], td: h.dew_point_2m[i], z: snd.elevation + 2, ws: h.wind_speed_10m[i], wd: h.wind_direction_10m[i] }];
  for (const lv of SND_LEVELS) {
    if (lv >= ps - 2) continue;
    const t = h[`temperature_${lv}hPa`]?.[i];
    const z = h[`geopotential_height_${lv}hPa`]?.[i];
    if (t == null || z == null) continue;
    pts.push({ p: lv, t, td: h[`dew_point_${lv}hPa`]?.[i] ?? null, z, ws: h[`wind_speed_${lv}hPa`]?.[i], wd: h[`wind_direction_${lv}hPa`]?.[i] });
  }
  return { pts, elev: snd.elevation };
}

// linear interpolation in ln(p); pts ordered by decreasing pressure
export function interp(pts, p, key) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (p <= a.p && p >= b.p) {
      if (a[key] == null || b[key] == null) return null;
      const f = Math.log(a.p / p) / Math.log(a.p / b.p);
      return a[key] + (b[key] - a[key]) * f;
    }
  }
  return null;
}

function interpZ(pts, z, key) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (z >= a.z && z <= b.z) return a[key] + (b[key] - a[key]) * ((z - a.z) / (b.z - a.z));
  }
  return null;
}

// Surface-based parcel: dry adiabat to the LCL, then moist adiabat in 5 hPa steps.
export function parcel(prof) {
  const s = prof.pts[0];
  const T = s.t + 273.15, Td = s.td + 273.15, p0 = s.p;
  const Tl = 1 / (1 / (Td - 56) + Math.log(T / Td) / 800) + 56;           // Bolton (1980)
  const pl = p0 * Math.pow(Tl / T, 1 / KAPPA);
  const theta = T * Math.pow(1000 / p0, KAPPA);
  const path = [];
  for (let p = p0; p > pl; p -= 5) path.push({ p, tp: theta * Math.pow(p / 1000, KAPPA) - 273.15 });
  let Tm = Tl;
  path.push({ p: pl, tp: Tl - 273.15 });
  for (let p = pl; p > 200;) {
    const dp = -Math.min(5, p - 200);
    const rs = rsat(Tm - 273.15, p);
    const dTdp = (RD * Tm + LV * rs) / (p * (CP + (LV * LV * rs * EPS) / (RD * Tm * Tm)));
    Tm += dTdp * dp;
    p += dp;
    path.push({ p, tp: Tm - 273.15 });
  }
  return { pl, path };
}

export function indices(prof) {
  const pts = prof.pts;
  const pc = parcel(prof);
  const zAt = p => interp(pts, p, 'z');
  const agl = p => { const z = zAt(p); return z == null ? null : z - prof.elev; };
  // buoyancy along the parcel path
  let cape = 0, cin = 0, lfc = null, el = null, below = true;
  const layers = [];
  for (let i = 0; i + 1 < pc.path.length; i++) {
    const a = pc.path[i], b = pc.path[i + 1];
    const ta = interp(pts, a.p, 't'), tb = interp(pts, b.p, 't');
    if (ta == null || tb == null) continue;
    const te = (ta + tb) / 2 + 273.15, tp = (a.tp + b.tp) / 2 + 273.15;
    const dz = ((RD * te) / GRAV) * Math.log(a.p / b.p);
    layers.push({ p: b.p, e: ((GRAV * (tp - te)) / te) * dz, pos: tp > te, above: b.p < pc.pl });
  }
  for (const ly of layers) {
    if (ly.above && ly.pos && lfc == null) lfc = ly.p;
    if (lfc != null && ly.pos) el = ly.p;
  }
  for (const ly of layers) {
    if (lfc == null) break;
    if (ly.p > lfc) { if (ly.e < 0) cin += ly.e; }
    else if (el != null && ly.p >= el && ly.e > 0) cape += ly.e;
  }
  // 0-6 km bulk shear
  const uv = q => { const r = (q.wd * Math.PI) / 180; return [-q.ws * Math.sin(r), -q.ws * Math.cos(r)]; };
  const withUV = pts.filter(q => q.ws != null && q.wd != null).map(q => { const [u, v] = uv(q); return { ...q, u, v }; });
  let shear = null;
  if (withUV.length > 1) {
    const z6 = prof.elev + 6000;
    const u6 = interpZ(withUV, z6, 'u'), v6 = interpZ(withUV, z6, 'v');
    if (u6 != null) shear = Math.hypot(u6 - withUV[0].u, v6 - withUV[0].v);    // km/h
  }
  // precipitable water: (1/g) * integral of q dp
  let pw = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.td == null || b.td == null) continue;
    const qa = rsat(a.td, a.p), qb = rsat(b.td, b.p);
    pw += (((qa / (1 + qa)) + (qb / (1 + qb))) / 2) * (a.p - b.p) * 100 / GRAV;   // kg/m2 = mm
  }
  // freezing level
  let fzl = null;
  if (pts[0].t <= 0) fzl = 0;
  else for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.t > 0 && b.t <= 0) { fzl = a.z + (b.z - a.z) * (a.t / (a.t - b.t)) - prof.elev; break; }
  }
  return {
    cape: Math.round(cape), cin: lfc != null ? Math.round(cin) : null,
    lcl: agl(pc.pl), lfc: lfc != null ? agl(lfc) : null, el: el != null ? agl(el) : null,
    shear, pw, fzl, parcel: pc,
  };
}

// ------------------------------------------------------------------ shared helpers
function hoursFrom(time) {
  const now = Date.now() - 3600e3;
  let i0 = time.findIndex(t => t >= now);
  if (i0 < 0) i0 = 0;
  return i0;
}

function dayAxis(times, hpc, n, pad) {
  let axis = '', days = '';
  for (let c = 0; c < n; c++) {
    let mark = false;
    for (let h = c * hpc; h < (c + 1) * hpc && h < times.length; h++) if (localHour(times[h]) === 0) mark = true;
    axis += mark ? '|' : '-';
    if (mark && days.length <= c) days = days.padEnd(c) + dayName(times[Math.min(times.length - 1, (c + 1) * hpc)]);
  }
  return [[seg(' '.repeat(pad)), seg(axis, 'line')], [seg(' '.repeat(pad)), seg(days, 'mid')]];
}

function dailyTotals(times, vals) {
  const out = new Map();
  times.forEach((t, i) => {
    const d = dayName(t);
    if (!out.has(d)) out.set(d, { sum: 0, n: 0 });
    if (vals[i] != null) { out.get(d).sum += vals[i]; out.get(d).n++; }
  });
  return out;
}

// ------------------------------------------------------------------ views
function compare(state, w) {
  const d = state.mcompare;
  if (!d) return wrap(state.errors.mcompare ? `Model data unavailable: ${state.errors.mcompare}. Retrying.` : 'Retrieving model data...', w, 'mid');
  const base = d.gfs || d.ecmwf || d.rrfs;
  if (!base) return wrap('No model data returned.', w, 'mid');
  const i0 = hoursFrom(base.time);
  const times = base.time.slice(i0, i0 + 168);
  const series = ['gfs', 'ecmwf', 'aifs', 'rrfs', 'hrrr'].filter(k => d[k]).map(k => {
    const idx = new Map(d[k].time.map((t, i) => [t, i]));
    return { k, mark: k[0], temp: times.map(t => toT(d[k].temp[idx.get(t)] ?? null)), precip: times.map(t => d[k].precip[idx.get(t)] ?? null) };
  });
  const PAD = 6;
  const hpc = [1, 2, 3, 4, 6, 8, 12].find(x => Math.ceil(times.length / x) <= w - PAD) || 12;
  const n = Math.ceil(times.length / hpc);
  const col = (arr, c) => { const v = arr.slice(c * hpc, (c + 1) * hpc).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const cols = series.map(s => Array.from({ length: n }, (_, c) => col(s.temp, c)));
  const all = cols.flat().filter(v => v != null);
  const lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all));
  const R = 8;
  const pos = v => (v == null ? -1 : Math.round(((v - lo) / Math.max(1, hi - lo)) * (R - 1)));
  const lines = [];
  lines.push(...wrap(`Temperature (${tUnit()}, ${hpc} hr/col)   g GFS   e ECMWF   a AIFS   r RRFS   h HRRR   * agree`, w, 'dim'));
  for (let r = R - 1; r >= 0; r--) {
    let str = '';
    for (let c = 0; c < n; c++) {
      const here = series.filter((s, k) => pos(cols[k][c]) === r).map(s => s.mark);
      str += here.length > 1 ? '*' : here[0] || ' ';
    }
    lines.push([seg((r === R - 1 ? `${hi}` : r === 0 ? `${lo}` : '').padStart(PAD - 1) + ' ', 'mid'), seg(str, 'hi')]);
  }
  lines.push(...dayAxis(times, hpc, n, PAD), blank());
  lines.push(...wrap(`Precipitation by day (${metric() ? 'mm' : 'in'})`, w, 'dim'));
  const totals = series.map(s => dailyTotals(times, s.precip));
  const dayKeys = [...totals[0].keys()];
  const short = w < 50;
  lines.push(...table(
    [{ h: 'Day', w: 3 }, ...series.map(s => ({ h: short ? s.k.toUpperCase().slice(0, 4) : s.k.toUpperCase(), w: short ? 6 : 8, align: 'r' }))],
    dayKeys.map(dk => ({
      cells: [dk, ...totals.map(t => { const v = t.get(dk); return v && v.n ? (metric() ? v.sum.toFixed(1) : (v.sum / 25.4).toFixed(2)) : '--'; })],
    })),
    w
  ));
  const ends = [];
  for (const k of ['rrfs', 'hrrr']) {
    const rr = series.find(s => s.k === k);
    if (!rr) continue;
    const last = rr.temp.reduce((a, v, i) => (v != null ? i : a), -1);
    if (last >= 0 && last < times.length - 1) ends.push(`${k.toUpperCase()} ends ${fmtDayTime(new Date(times[last]).toISOString())}.`);
  }
  if (ends.length) lines.push(blank(), ...wrap(`${ends.join(' ')} AIFS is ECMWF's AI model, 6-hourly, smoothed to hourly.`, w, 'dim'));
  else if (series.some(s => s.k === 'aifs')) lines.push(blank(), ...wrap("AIFS is ECMWF's AI model, 6-hourly, smoothed to hourly.", w, 'dim'));
  return lines;
}

function ensemble(state, w) {
  const key = state.models.ens;
  const d = state.mens?.[key];
  const nav = flow([btn('GFS ENS', 'em:gefs', key === 'gefs'), btn('ECMWF ENS', 'em:ecmwf', key === 'ecmwf')], w);
  if (!d) return [...nav, blank(), ...wrap(state.errors.mens ? `Ensemble unavailable: ${state.errors.mens}. Retrying.` : 'Retrieving ensemble...', w, 'mid')];
  const i0 = hoursFrom(d.time);
  const times = d.time.slice(i0, i0 + 168);
  const members = d.temp.map(m => m.slice(i0, i0 + 168).map(toT));
  const PAD = 6;
  const hpc = [1, 2, 3, 4, 6, 8, 12].find(x => Math.ceil(times.length / x) <= w - PAD) || 12;
  const n = Math.ceil(times.length / hpc);
  const stats = Array.from({ length: n }, (_, c) => {
    const v = members.map(m => { const s = m.slice(c * hpc, (c + 1) * hpc).filter(x => x != null); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null; })
      .filter(x => x != null).sort((a, b) => a - b);
    return v.length ? { p10: pct(v, 0.1), p50: pct(v, 0.5), p90: pct(v, 0.9) } : null;
  });
  const all = stats.filter(Boolean).flatMap(s => [s.p10, s.p90]);
  const lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all));
  const R = 8;
  const pos = v => Math.round(((v - lo) / Math.max(1, hi - lo)) * (R - 1));
  const lines = [...nav, blank()];
  lines.push(...wrap(`${members.length} runs. Temperature (${tUnit()}): # middle run  : middle 80% of runs`, w, 'dim'));
  for (let r = R - 1; r >= 0; r--) {
    let str = '';
    for (const s of stats) str += !s ? ' ' : pos(s.p50) === r ? '#' : r >= pos(s.p10) && r <= pos(s.p90) ? ':' : ' ';
    lines.push([seg((r === R - 1 ? `${hi}` : r === 0 ? `${lo}` : '').padStart(PAD - 1) + ' ', 'mid'), seg(str, 'hi')]);
  }
  lines.push(...dayAxis(times, hpc, n, PAD), blank());
  // precipitation: share of runs with measurable precipitation each day, and the middle amount
  lines.push(...wrap(`Chance of precipitation by day (| = 10% of runs), middle amount`, w, 'dim'));
  const perMember = d.precip.map(m => dailyTotals(times, m.slice(i0, i0 + 168)));
  const dayKeys = [...perMember[0].keys()];
  for (const dk of dayKeys) {
    const sums = perMember.map(t => t.get(dk)?.sum ?? 0).sort((a, b) => a - b);
    const wet = sums.filter(s => s >= 0.25).length / sums.length;
    const bar = '|'.repeat(Math.round(wet * 10)).padEnd(10);
    lines.push([seg(`  ${dk}  `, 'mid'), seg(`${Math.round(wet * 100)}%`.padStart(4), wet >= 0.5 ? 'hi' : ''), seg('  '), seg(bar, 'hi'), seg(`  ${amt(pct(sums, 0.5))}`, 'mid')]);
  }
  return lines;
}

function sounding(state, w) {
  const key = state.models.snd;
  const d = state.msnd?.[key];
  const nav = flow([btn('GFS', 'sm:gfs', key === 'gfs'), btn('RRFS', 'sm:rrfs', key === 'rrfs'), btn('HRRR', 'sm:hrrr', key === 'hrrr'), btn('<', 'sh:-3'), btn('>', 'sh:3'), btn('NOW', 'sh:0')], w);
  if (!d) return [...nav, blank(), ...wrap(state.errors.msnd ? `Sounding unavailable: ${state.errors.msnd}. Retrying.` : 'Retrieving sounding...', w, 'mid')];
  const i0 = hoursFrom(d.time);
  const i = Math.max(0, Math.min(d.time.length - 1, i0 + state.models.hourOff));
  const prof = profileAt(d, i);
  const lead = Math.round((d.time[i] - Date.now()) / 3600e3);
  const lines = [...nav];
  lines.push(...wrap(`${key.toUpperCase()} valid ${fmtDayTime(new Date(d.time[i]).toISOString())} (${lead >= 0 ? '+' : ''}${lead} h)`, w, 'hi'));
  if (!prof) return [...lines, ...wrap('No profile at this hour.', w, 'mid')];
  const ix = indices(prof);
  lines.push(blank());

  // skewed temperature axis: X = T + K ln(1000/p)
  const K = 45;
  const pBot = prof.pts[0].p, pTop = 200;
  const H = 20;
  const PL = 5, WC = 8;                 // pressure label width, wind column width
  const W = Math.max(16, w - PL - WC - 2);
  const rowP = r => pBot * Math.pow(pTop / pBot, r / (H - 1));
  const X = (t, p) => t + K * Math.log(1000 / p);
  const parcelAt = p => {
    const path = ix.parcel.path;
    for (let k = 0; k + 1 < path.length; k++) if (p <= path[k].p && p >= path[k + 1].p) {
      const f = (path[k].p - p) / (path[k].p - path[k + 1].p);
      return path[k].tp + (path[k + 1].tp - path[k].tp) * f;
    }
    return null;
  };
  const rows = [];
  let xmin = Infinity, xmax = -Infinity;
  for (let r = 0; r < H; r++) {
    const p = rowP(r);
    const t = interp(prof.pts, p, 't'), td = interp(prof.pts, p, 'td'), tp = parcelAt(p);
    rows.push({ p, t, td, tp });
    for (const v of [t, td, tp]) if (v != null) { xmin = Math.min(xmin, X(v, p)); xmax = Math.max(xmax, X(v, p)); }
  }
  xmin -= 3; xmax += 3;
  const colOf = x => Math.round(((x - xmin) / (xmax - xmin)) * (W - 1));
  const kt = kmh => Math.round(kmh / 1.852);
  const labelRow = {};
  for (const L0 of [850, 700, 500, 300, 200]) {
    if (L0 >= pBot) continue;
    let best = -1, bd = Infinity;
    for (let r = 1; r < H; r++) { const dd = Math.abs(rowP(r) - L0); if (dd < bd) { bd = dd; best = r; } }
    if (best > 0 && !labelRow[best]) labelRow[best] = String(L0);
  }
  const labelFor = (p, r) => labelRow[r] || '';
  for (let r = H - 1; r >= 0; r--) {
    const { p, t, td, tp } = rows[r];
    const cells = new Array(W).fill(' ');
    const cls = new Array(W).fill('');
    const put = (v, ch, c) => { if (v == null) return; const x = colOf(X(v, p)); if (x >= 0 && x < W) { cells[x] = ch; cls[x] = c; } };
    put(0, ':', 'dim');
    put(tp, '+', 'mid');
    put(td, 'D', '');
    put(t, 'T', 'hi');
    const line = [seg((r === 0 ? 'SFC' : labelFor(p, r)).padStart(PL - 1) + ' ', 'mid')];
    let k = 0;
    while (k < W) { let j = k; let s = ''; while (j < W && cls[j] === cls[k]) s += cells[j++]; line.push(seg(s, cls[k])); k = j; }
    const ws = interp(prof.pts, p, 'ws'), wd = interp(prof.pts, p, 'wd');
    line.push(seg(' ' + (ws != null && wd != null && r % 2 === 0 ? `${dir16(wd)} ${kt(ws)}`.padStart(WC) : ' '.repeat(WC)), 'mid'));
    rows[r].line = line;
  }
  for (let r = H - 1; r >= 0; r--) lines.push(rows[r].line);
  lines.push(...wrap('T temperature  D dew point  + surface parcel  : 0C   wind in kt', w, 'dim'));
  lines.push(blank());

  const hgt = m => (m == null ? '--' : metric() ? `${Math.round(m)} m` : `${Math.round(m * 3.28084).toLocaleString('en-US')} ft`);
  const LW = 16;
  lines.push(...kv('CAPE', `${ix.cape} J/kg`, LW, w, ix.cape >= 1000 ? 'hi' : ''));
  lines.push(...kv('CIN', ix.cin == null ? '--' : `${ix.cin} J/kg`, LW, w));
  lines.push(...kv('LCL', hgt(ix.lcl), LW, w));
  lines.push(...kv('LFC', hgt(ix.lfc), LW, w));
  lines.push(...kv('EL', hgt(ix.el), LW, w));
  lines.push(...kv('0-6 km shear', ix.shear == null ? '--' : `${kt(ix.shear)} kt`, LW, w, ix.shear != null && kt(ix.shear) >= 40 ? 'hi' : ''));
  lines.push(...kv('Precip. water', amt(ix.pw), LW, w));
  lines.push(...kv('Freezing level', ix.fzl === 0 ? 'Surface' : hgt(ix.fzl), LW, w));
  lines.push(blank());
  lines.push(...wrap('Heights above ground. Surface-based parcel; values computed here from the model profile, not taken from the model.', w, 'dim'));
  return lines;
}

export function modelsPanel(state, w) {
  const v = state.models.view;
  const lines = [...head('Report EET-MDL:', 'Model Guidance')];
  lines.push(...flow([btn('COMPARE', 'mv:compare', v === 'compare'), btn('ENSEMBLE', 'mv:ensemble', v === 'ensemble'), btn('SOUNDING', 'mv:sounding', v === 'sounding')], w));
  lines.push(blank());
  if (!state.loc) return { lines: [...lines, ...wrap('Set a location first.', w, 'mid')], anchors: {} };
  if (v === 'compare') lines.push(...compare(state, w));
  else if (v === 'ensemble') lines.push(...ensemble(state, w));
  else lines.push(...sounding(state, w));
  lines.push(blank());
  lines.push(...wrap('Model data via Open-Meteo. Raw model output, not an NWS forecast.', w, 'dim'));
  return { lines, anchors: {} };
}
