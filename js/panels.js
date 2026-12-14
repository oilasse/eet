// Panel renderers. Each takes (state, w) and returns {lines, anchors}, where lines are
// arrays of segments no wider than w, and anchors maps names to line indexes for jumps.

import { fmtTime, fmtDayTime, fmtHour, ago, dir16, dir8, localHour, dayName } from './util.js?v=202612141213';
import { seg, L, blank, wrap, kv, btn, flow, table, ascii, len } from './text.js?v=202612141213';
import { icon, ICON_W, bigText, compass } from './ascii.js?v=202612141213';
import { fmtTempC, fmtFcTemp, fmtSpeed, fmtPressure, fmtDistance, fmtWindText, fmtPct, speedNum } from './units.js?v=202612141213';
import { settings } from './store.js?v=202612141213';
import { CAT_ORDER, GRID_HOURS } from './api.js?v=202612141213';
import { outlookText } from './nowcast.js?v=202612141213';
import * as push from './push.js?v=202612141213';
export { modelsPanel } from './models.js?v=202612141213';

const out = (lines, anchors = {}) => ({ lines, anchors });
const head = (code, title) => [L(code), L(title), blank()];

function pending(state, key, label, w) {
  const err = state.errors[key];
  if (err && !state[key]) return wrap(`${label} unavailable: ${err}. Retrying.`, w, 'hi');
  return wrap(`Retrieving ${label.toLowerCase()}...`, w, 'mid');
}

function needLoc(w) {
  return out([
    ...head('Form EET-LOC-0:', 'No Location Set'),
    ...wrap('Open LOC, or type LOC followed by a city or ZIP code.', w),
    blank(),
    ...flow([btn('USE DEVICE LOCATION', 'cmd:LOC GPS'), btn('SEARCH', 'search')], w),
  ]);
}

// put two blocks of lines side by side
function beside(a, b, gap, w) {
  const aw = Math.max(0, ...a.map(len));
  if (aw + gap + Math.max(0, ...b.map(len)) > w) return [...a, blank(), ...b];
  const n = Math.max(a.length, b.length);
  const res = [];
  for (let i = 0; i < n; i++) {
    const left = a[i] || [];
    res.push([...left, seg(' '.repeat(aw - len(left) + gap)), ...(b[i] || [])]);
  }
  return res;
}

// ---------------------------------------------------------------- storm readout
export function stormText(st) {
  if (!st) return null;
  if (st.blocked) return 'Storm scan unavailable';
  const metric = settings.units === 'metric';
  const dist = km => (metric ? `${Math.round(km)} km` : `${Math.round(km / 1.609344)} mi`);
  if (st.none) return `No heavy rain within ${metric ? '97 km' : '60 mi'}`;
  let t = st.distKm < 3 ? 'Heavy rain overhead' : `Heavy rain ${dist(st.distKm)} ${dir16(st.bearing)}`;
  if (st.speedKmh != null) {
    const sp = metric ? `${Math.round(st.speedKmh)} km/h` : `${Math.round(st.speedKmh / 1.609344)} mph`;
    t += st.speedKmh < 5 ? ', nearly stationary' : `, moving ${dir8(st.moveDeg)} ${sp}`;
  }
  return t;
}

// ---------------------------------------------------------------- NOW
export function now(state, w) {
  if (!state.loc) return needLoc(w);
  const o = state.obs;
  if (!o) return out([...head('Report EET-OBS:', 'Current Conditions'), ...pending(state, 'obs', 'Observation', w)]);
  const p = o.p;
  const isDay = !/\/night\//.test(p.icon || '');
  const feels = p.heatIndex?.value != null ? p.heatIndex : p.windChill?.value != null ? p.windChill : null;
  const gust = speedNum(p.windGust);
  const calm = p.windSpeed?.value === 0;
  const wind = calm ? 'Calm' : `${dir16(p.windDirection?.value)} ${fmtSpeed(p.windSpeed)}${gust ? `, gusts ${gust}` : ''}`;
  const temp = fmtTempC(p.temperature);
  const ic = icon(p.textDescription, isDay).map(s => [seg(s, 'mid')]);
  const big = bigText(temp).map(s => [seg(s, 'hi')]);
  const lines = [...head(`Report EET-OBS-${o.station.id}:`, 'Current Conditions')];
  lines.push(...beside(ic, big, 2, w));
  lines.push(...wrap(ascii(p.textDescription || 'No description'), w, 'hi'));
  const storm = stormText(state.storm);
  if (storm) lines.push(...wrap(storm, w, state.storm.none || state.storm.blocked ? 'mid' : 'hi'));
  const ol = outlookText(state.outlook);
  if (ol) lines.push(...wrap(`${ol} (radar projection)`, w, /No rain/.test(ol) ? 'mid' : 'hi'));
  lines.push(blank());
  const LW = 13;
  const facts = [
    ...kv('Temperature', temp, LW, 38),
    ...kv('Feels like', feels ? fmtTempC(feels) : temp, LW, 38),
    ...kv('Dew point', fmtTempC(p.dewpoint), LW, 38),
    ...kv('Humidity', fmtPct(p.relativeHumidity), LW, 38),
    ...kv('Wind', wind, LW, 38),
    ...kv('Pressure', fmtPressure(p.barometricPressure?.value != null ? p.barometricPressure : p.seaLevelPressure), LW, 38),
    ...kv('Visibility', fmtDistance(p.visibility), LW, 38),
  ];
  lines.push(...beside(facts, compass(calm ? null : p.windDirection?.value), 2, w));
  lines.push(blank());
  lines.push(...wrap(`Station ${o.station.id}, ${o.station.name}`, w, 'mid'));
  lines.push(...wrap(`Observed ${fmtTime(p.timestamp, true)} (${ago(p.timestamp)})`, w, 'dim'));
  const next = state.fc?.periods?.[0];
  if (next) {
    lines.push(blank());
    lines.push(...wrap(`${next.name}: ${fmtWindText(next.detailedForecast)}`, w));
  }
  if (state.alerts?.length) {
    lines.push(blank());
    lines.push(L(btn(`${state.alerts.length} ACTIVE ALERT${state.alerts.length > 1 ? 'S' : ''}`, 'tab:alerts')));
  }
  return out(lines);
}

// ---------------------------------------------------------------- HOURLY
export function hourly(state, w) {
  if (!state.loc) return needLoc(w);
  const h = state.hourly;
  const lines = [...head(`Report EET-HRL-${state.meta?.office || ''}:`, 'Hourly Forecast')];
  if (!h) return out([...lines, ...pending(state, 'hourly', 'Hourly forecast', w)]);
  const periods = h.periods.filter(p => new Date(p.endTime) > Date.now()).slice(0, 24);
  if (!periods.length) return out([...lines, ...wrap('No hourly periods in forecast.', w, 'mid')]);
  const temps = periods.map(p => (p.temperatureUnit === 'C' ? p.temperature * 9 / 5 + 32 : p.temperature));
  const pad = 6;
  const n = periods.length;
  const lo = Math.min(...temps), hi = Math.max(...temps);
  const R = 6;
  const pos = t => Math.round(((t - lo) / Math.max(1, hi - lo)) * (R - 1));
  const hiC = temps.indexOf(hi), loC = temps.indexOf(lo);
  const place = (c, text) => ' '.repeat(Math.max(0, Math.min(c - Math.floor(text.length / 2), n - text.length))) + text;
  lines.push(...wrap('Temperature', w, 'dim'));
  lines.push([seg(' '.repeat(pad)), seg(place(hiC, `${fmtFcTemp(Math.round(hi), 'F')}`), 'hi')]);
  for (let r = R - 1; r >= 0; r--) lines.push([seg(' '.repeat(pad)), seg(temps.map(t => (pos(t) === r ? '#' : ' ')).join(''), 'hi')]);
  lines.push([seg(' '.repeat(pad)), seg(place(loC, `${fmtFcTemp(Math.round(lo), 'F')}`), 'mid')]);
  let axis = '', labels = '';
  periods.forEach((p, i) => {
    axis += i % 6 === 0 ? '|' : '-';
    if (i % 6 === 0) labels = labels.padEnd(i) + fmtHour(p.startTime);
  });
  const axisLines = [[seg(' '.repeat(pad)), seg(axis, 'line')], [seg(' '.repeat(pad)), seg(labels, 'mid')]];
  lines.push(...axisLines, blank());
  lines.push(...wrap('Rain chance', w, 'dim'));
  bars(periods.map(p => p.probabilityOfPrecipitation?.value ?? 0), 100, 3)
    .forEach((b, i, a) => lines.push([seg((i === 0 ? '100%' : i === a.length - 1 ? '0%' : '').padStart(pad - 1) + ' ', 'mid'), seg(b, 'hi')]));
  lines.push(...axisLines, blank());
  const wide = w >= 64;
  const cols = [
    { h: 'Time', w: 4 }, { h: 'Temp', w: 4, align: 'r' }, { h: 'Rain', w: 4, align: 'r' },
    ...(wide ? [{ h: 'Wind', w: 14 }] : []),
    { h: 'Sky', flex: true, min: 8 },
  ];
  const rows = periods.map(p => ({
    cells: [
      fmtHour(p.startTime),
      [[fmtFcTemp(p.temperature, p.temperatureUnit), 'hi']],
      `${p.probabilityOfPrecipitation?.value ?? 0}%`,
      ...(wide ? [`${p.windDirection || ''} ${fmtWindText(p.windSpeed)}`] : []),
      ascii(p.shortForecast),
    ],
  }));
  lines.push(...table(cols, rows, w));
  lines.push(blank());
  lines.push(...wrap(`Forecast updated ${fmtDayTime(h.updated)}`, w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- 7-DAY
export function week(state, w) {
  if (!state.loc) return needLoc(w);
  const f = state.fc;
  const lines = [...head(`Report EET-FCST-${state.meta?.office || ''}:`, 'Seven-Day Forecast')];
  if (!f) return out([...lines, ...pending(state, 'fc', 'Forecast', w)]);
  const wide = w >= 56;
  const cols = wide
    ? [{ h: 'Period', w: 18 }, { h: 'Temp', w: 4, align: 'r' }, { h: 'Rain', w: 4, align: 'r' }, { h: 'Forecast', flex: true }]
    : [{ h: 'Period', flex: true }, { h: 'Temp', w: 4, align: 'r' }, { h: 'Rain', w: 4, align: 'r' }];
  const rows = [];
  f.periods.forEach((p, i) => {
    const key = `p${i}`;
    const open = state.open.has(key);
    const act = `toggle:${key}`;
    const name = `${open ? '-' : '+'} ${p.name}`;
    const nameC = p.isDaytime ? '' : 'mid';
    const t = [[fmtFcTemp(p.temperature, p.temperatureUnit), 'hi']];
    const pop = `${p.probabilityOfPrecipitation?.value ?? 0}%`;
    const sf = ascii(p.shortForecast);
    rows.push({ a: act, cells: wide ? [[[name, nameC]], t, pop, sf] : [[[name, nameC], ['  ' + sf, 'mid']], t, pop] });
    if (open) {
      const inner = w - 2;
      const ic = icon(p.shortForecast, p.isDaytime).map(s => [seg(s, 'mid')]);
      const sideBySide = inner >= ICON_W + 24;
      const text = wrap(fmtWindText(p.detailedForecast), sideBySide ? inner - ICON_W - 2 : inner);
      rows.push({ span: sideBySide ? beside(ic, text, 2, inner) : [...ic, ...text], a: act });
      rows.push({ rule: true });
    }
  });
  lines.push(...table(cols, rows, w));
  lines.push(blank());
  lines.push(...wrap(`Forecast updated ${fmtDayTime(f.updated)}. Select a period for detail.`, w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- METEOGRAM
function bars(values, max, rows, full = '|', half = '.') {
  const steps = rows * 2;
  const lv = values.map(v => (v == null || v <= 0 ? 0 : Math.max(1, Math.round((Math.min(v, max) / max) * steps))));
  const out = [];
  for (let r = rows - 1; r >= 0; r--) out.push(lv.map(l => (l >= r * 2 + 2 ? full : l >= r * 2 + 1 ? half : ' ')).join(''));
  return out;
}

// Past 24 hours from the observing station: one column per hour.
function history(state, w) {
  const h = state.hist;
  const st = state.obs?.station?.id || '';
  const lines = [[seg(`Past 24 hours, station ${st}`, 'hi')]];
  if (!h) return [...lines, ...wrap(state.errors.hist ? `History unavailable: ${state.errors.hist}. Retrying.` : 'Retrieving station history...', w, 'mid'), blank()];
  if (!h.length) return [...lines, ...wrap('No observations in the past 24 hours.', w, 'mid'), blank()];
  const metric = settings.units === 'metric';
  const now = Date.now();
  const startH = Math.floor((now - 24 * 3600e3) / 3600e3);
  const N = 24;
  const buckets = Array.from({ length: N }, () => null);
  const rain = new Array(N).fill(null);
  for (const p of h) {
    const i = Math.floor(new Date(p.timestamp).getTime() / 3600e3) - startH;
    if (i < 0 || i >= N) continue;
    buckets[i] = p;                               // latest report in each hour
    const pr = p.precipitationLastHour?.value;
    if (pr != null) rain[i] = Math.max(rain[i] ?? 0, pr * (p.precipitationLastHour.unitCode?.endsWith(':m') ? 1000 : 1));
  }
  const val = (p, k) => (p && p[k]?.value != null ? p[k] : null);
  const T = buckets.map(p => { const q = val(p, 'temperature'); return q ? (metric ? q.value : q.value * 9 / 5 + 32) : null; });
  const D = buckets.map(p => { const q = val(p, 'dewpoint'); return q ? (metric ? q.value : q.value * 9 / 5 + 32) : null; });
  const PR = buckets.map(p => { const q = val(p, 'barometricPressure') || val(p, 'seaLevelPressure'); return q ? (metric ? q.value / 100 : q.value / 3386.389) : null; });
  const toS = q => (q == null ? null : (q.unitCode?.endsWith('m_s-1') ? q.value * 3.6 : q.value) / (metric ? 1 : 1.609344));
  const WS = buckets.map(p => toS(val(p, 'windSpeed')));
  const WG = buckets.map(p => toS(val(p, 'windGust')));
  const PAD = 6;
  const label = t => seg(String(t).padStart(PAD - 1) + ' ', 'mid');
  const pointRows = (vals, R, mark, alt, alt2) => {
    const all = [...vals, ...(alt || [])].filter(v => v != null);
    if (!all.length) return [];
    const lo = Math.min(...all), hi = Math.max(...all);
    const pos = v => (v == null ? -1 : Math.round(((v - lo) / Math.max(alt2 || 1, hi - lo)) * (R - 1)));
    const out = [];
    for (let r = R - 1; r >= 0; r--) {
      let s = '';
      for (let c = 0; c < N; c++) s += pos(vals[c]) === r ? mark : alt && pos(alt[c]) === r ? ':' : ' ';
      out.push({ s, r, lo, hi });
    }
    return out;
  };
  let axis = '', labels = '';
  for (let c = 0; c < N; c++) {
    const t = (startH + c) * 3600e3;
    axis += c % 6 === 0 ? '|' : '-';
    if (c % 6 === 0) labels = labels.padEnd(c) + fmtHour(new Date(t).toISOString());
  }
  const axisLines = [[seg(' '.repeat(PAD)), seg(axis, 'line')], [seg(' '.repeat(PAD)), seg(labels, 'mid')]];
  const fmtN = (v, d = 0) => (v == null ? '--' : v.toFixed(d));

  lines.push(...wrap(`Temperature #   Dew point :   (${metric ? 'C' : 'F'})`, w, 'dim'));
  for (const { s, r, lo, hi } of pointRows(T, 6, '#', D)) lines.push([label(r === 5 ? Math.round(hi) : r === 0 ? Math.round(lo) : ''), seg(s, 'hi')]);
  lines.push(...axisLines, blank());
  lines.push(...wrap(`Pressure (${metric ? 'hPa' : 'inHg'})`, w, 'dim'));
  for (const { s, r, lo, hi } of pointRows(PR, 4, '*', null, metric ? 4 : 0.12)) lines.push([label(r === 3 ? fmtN(hi, metric ? 0 : 2) : r === 0 ? fmtN(lo, metric ? 0 : 2) : ''), seg(s, 'hi')]);
  lines.push(...axisLines, blank());
  const top = Math.max(20, ...WG.filter(v => v != null), ...WS.filter(v => v != null));
  const wtop = Math.ceil(top / 5) * 5;
  lines.push(...wrap(`Wind |   Gusts '   (${metric ? 'km/h' : 'mph'})`, w, 'dim'));
  for (let r = 2; r >= 0; r--) {
    let s = '';
    for (let c = 0; c < N; c++) {
      const lvl = ((r + 0.5) / 3) * wtop;
      if ((WS[c] ?? 0) >= lvl) s += '|';
      else if (WG[c] != null && WG[c] > (WS[c] ?? 0) && Math.min(2, Math.floor((WG[c] / wtop) * 3)) === r) s += "'";
      else s += ' ';
    }
    lines.push([label(r === 2 ? wtop : r === 0 ? 0 : ''), seg(s, 'hi')]);
  }
  lines.push(...axisLines, blank());
  const rIn = rain.map(v => (v == null ? null : metric ? v : v / 25.4));
  const rTop = metric ? 6 : 0.25;
  lines.push(...wrap(`Rain per hour (${metric ? 'mm' : 'in'})`, w, 'dim'));
  bars(rIn.map(v => v ?? 0), rTop, 3).forEach((s, i) => lines.push([label(i === 0 ? `${rTop}+` : i === 2 ? '0' : ''), seg(s, 'hi')]));
  lines.push(...axisLines, blank());

  // summary
  const tv = T.filter(v => v != null);
  const total = rIn.reduce((a, v) => a + (v || 0), 0);
  const pv = PR.filter(v => v != null);
  const dp = pv.length > 1 ? pv[pv.length - 1] - pv[Math.max(0, pv.length - 4)] : null; // last ~3 hours
  const trend = dp == null ? 'steady' : Math.abs(dp) < (metric ? 1 : 0.03) ? 'steady' : dp > 0 ? `rising ${fmtN(Math.abs(dp), metric ? 0 : 2)}` : `falling ${fmtN(Math.abs(dp), metric ? 0 : 2)}`;
  const u = metric ? 'C' : 'F';
  lines.push(...wrap(`Past 24 hr: high ${tv.length ? Math.round(Math.max(...tv)) : '--'}${u}, low ${tv.length ? Math.round(Math.min(...tv)) : '--'}${u}, rain ${fmtN(total, metric ? 1 : 2)}${metric ? 'mm' : 'in'}, pressure ${trend} over 3 hr`, w));
  lines.push(blank());
  return lines;
}

export function meteo(state, w) {
  if (!state.loc) return needLoc(w);
  const g = state.grid;
  const lines = [...head(`Report EET-GRID-${state.meta?.office || ''}:`, 'Station History and Seven-Day Meteogram')];
  lines.push(...history(state, w));
  lines.push([seg('Next 7 days', 'hi')]);
  if (!g) return out([...lines, ...pending(state, 'grid', 'Meteogram', w)]);
  const metric = settings.units === 'metric';
  const PAD = 6;
  const hpc = [1, 2, 3, 4, 6, 8, 12].find(x => Math.ceil(GRID_HOURS / x) <= w - PAD) || 12;
  const n = Math.ceil(GRID_HOURS / hpc);
  const agg = (arr, fn) => Array.from({ length: n }, (_, c) => {
    const v = arr.slice(c * hpc, (c + 1) * hpc).filter(x => x != null);
    return v.length ? fn(v) : null;
  });
  const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
  const max = v => Math.max(...v);
  const sum = v => v.reduce((a, b) => a + b, 0);
  const toT = c => (c == null ? null : metric ? c : c * 9 / 5 + 32);
  const toS = k => (k == null ? null : metric ? k : k / 1.609344);
  const label = (t, c = 'mid') => seg(String(t).padStart(PAD - 1) + ' ', c);
  const row = (lab, str, c = 'hi', lc = 'mid') => [label(lab, lc), seg(str, c)];

  // day axis
  let axis = '', days = '';
  for (let c = 0; c < n; c++) {
    let mark = false;
    for (let h = c * hpc; h < (c + 1) * hpc; h++) if (localHour(g.t0 + h * 3600e3) === 0) mark = true;
    axis += mark ? '|' : '-';
    if (mark) { const d = dayName(g.t0 + (c + 1) * hpc * 3600e3); if (days.length <= c) days = days.padEnd(c) + d; }
  }
  const axisLines = [[seg(' '.repeat(PAD)), seg(axis, 'line')], [seg(' '.repeat(PAD)), seg(days, 'mid')]];

  // temperature and dew point
  const T = agg(g.temp, mean).map(toT), D = agg(g.dew, mean).map(toT);
  const all = [...T, ...D].filter(v => v != null);
  const lo = Math.floor(Math.min(...all)), hi = Math.ceil(Math.max(...all));
  const R = 8;
  const pos = v => (v == null ? -1 : Math.round(((v - lo) / Math.max(1, hi - lo)) * (R - 1)));
  lines.push(...wrap(`Temperature #   Dew point :   (${metric ? 'C' : 'F'}, ${hpc} hr/col)`, w, 'dim'));
  for (let r = R - 1; r >= 0; r--) {
    let str = '';
    for (let c = 0; c < n; c++) str += pos(T[c]) === r ? '#' : pos(D[c]) === r ? ':' : ' ';
    const lab = r === R - 1 ? `${hi}` : r === 0 ? `${lo}` : '';
    lines.push(row(lab, str));
  }
  lines.push(...axisLines, blank());

  // rain chance
  lines.push(...wrap('Rain chance', w, 'dim'));
  bars(agg(g.pop, max), 100, 4).forEach((s2, i, a) => lines.push(row(i === 0 ? '100%' : i === a.length - 1 ? '0%' : '', s2)));
  lines.push(...axisLines, blank());

  // precipitation: one row per day with amount and a short bar
  const inch = mm => mm / 25.4;
  const totals = {};
  for (let h = 0; h < GRID_HOURS; h++) {
    const key = dayName(g.t0 + h * 3600e3);
    totals[key] = totals[key] || { rain: 0, snow: 0, order: h };
    totals[key].rain += g.qpf[h] || 0;
    totals[key].snow += g.snow[h] || 0;
  }
  const fmtAmt = mm => (metric ? `${mm.toFixed(1)}mm` : `${inch(mm).toFixed(2)}in`);
  const per = metric ? 2.5 : 2.54; // one bar per 0.1 in or 2.5 mm
  lines.push(...wrap(`Precipitation by day (| = ${metric ? '2.5 mm' : '0.1 in'})`, w, 'dim'));
  for (const [d, v] of Object.entries(totals).sort((x, y) => x[1].order - y[1].order)) {
    const nb = Math.min(w - 16, Math.round(v.rain / per));
    const line = [seg(`  ${d}  `, 'mid'), seg(fmtAmt(v.rain).padStart(7), v.rain > 0.25 ? 'hi' : 'dim'), seg('  '), seg('|'.repeat(nb), 'hi')];
    if (v.snow > 0.5) line.push(seg(`  +${fmtAmt(v.snow)} snow`, 'hi'));
    lines.push(line);
  }
  lines.push(blank());

  // wind
  const Wd = agg(g.wind, mean).map(toS), Gs = agg(g.gust, max).map(toS);
  const wmax = Math.max(20, ...Gs.filter(v => v != null), ...Wd.filter(v => v != null));
  const top = Math.ceil(wmax / 5) * 5;
  lines.push(...wrap(`Wind |   Gusts '   (${metric ? 'km/h' : 'mph'})`, w, 'dim'));
  const WR = 4;
  const band = v => (v == null ? -1 : Math.min(WR - 1, Math.floor((v / top) * WR)));
  for (let r = WR - 1; r >= 0; r--) {
    let str = '';
    for (let c = 0; c < n; c++) {
      const lvl = (r + 0.5) / WR * top;
      if ((Wd[c] ?? 0) >= lvl) str += '|';
      else if (Gs[c] != null && Gs[c] > (Wd[c] ?? 0) && band(Gs[c]) === r) str += "'";
      else str += ' ';
    }
    lines.push(row(r === WR - 1 ? `${top}` : r === 0 ? '0' : '', str));
  }
  lines.push(...axisLines, blank());

  // sky cover
  const skyCh = v => (v == null || v < 25 ? ' ' : v < 70 ? '-' : '=');
  lines.push(...wrap('Sky cover: blank clear  - partly cloudy  = cloudy', w, 'dim'));
  lines.push(row('Sky', agg(g.sky, mean).map(skyCh).join('')));
  lines.push(...axisLines, blank());
  lines.push(...wrap(`NWS gridded forecast, updated ${fmtDayTime(g.updated)}`, w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- ALERTS
export function alerts(state, w) {
  if (!state.loc) return needLoc(w);
  const lines = [...head(`Bulletin EET-WWA-${state.meta?.zone || ''}:`, 'Watches, Warnings and Advisories')];
  if (!state.alerts) return out([...lines, ...pending(state, 'alerts', 'Alerts', w)]);
  const checked = state.updated.alerts
    ? wrap(`Checked ${fmtTime(new Date(state.updated.alerts).toISOString(), true)}. Checks every 60 seconds while this page is open.`, w, 'dim')
    : [];
  const favSection = savedPlaces(state, w);
  if (!state.alerts.length) return out([...lines, ...wrap('No active alerts for this location.', w), blank(), ...favSection, ...checked]);
  for (const a of state.alerts) {
    const key = `a${a.id}`;
    const isWarn = /Warning$/.test(a.event || '');
    const open = state.open.has(key) !== isWarn; // warnings start open
    const act = `toggle:${key}`;
    lines.push(...wrap(`${open ? '-' : '+'} ${a.event}`, w, isWarn ? 'hi' : '', act));
    lines.push(...wrap(`  until ${fmtDayTime(a.ends || a.expires)}`, w, 'dim', act));
    if (open) {
      const iw = w - 2;
      const ind = ls => ls.map(l => [seg('  '), ...l]);
      lines.push(...ind(wrap(a.headline || '', iw)));
      lines.push(...ind(wrap(`${a.senderName || ''}. Severity ${a.severity}, urgency ${a.urgency}, certainty ${a.certainty}.`, iw, 'dim')));
      lines.push(blank());
      lines.push(...ind(wrap(a.description || '', iw, 'mid')));
      if (a.instruction) { lines.push(blank()); lines.push(...ind(wrap(a.instruction, iw, 'hi'))); }
      lines.push(blank());
      lines.push(...ind(wrap(`Areas: ${a.areaDesc || ''}`, iw, 'dim')));
    }
    lines.push(blank());
  }
  lines.push(...favSection);
  lines.push(...checked);
  return out(lines);
}

function savedPlaces(state, w) {
  const list = state.favAlerts;
  if (!list || !list.length) return [];
  const lines = [[seg('Saved places', 'mid')]];
  for (const { fav, alerts, error } of list) {
    if (error) { lines.push(...wrap(`${fav.name}: check failed, retrying`, w, 'dim')); continue; }
    if (!alerts.length) { lines.push(...wrap(`${fav.name}: no alerts`, w, 'dim')); continue; }
    lines.push(...wrap(fav.name, w, 'hi'));
    for (const a of alerts) {
      const key = `f${a.id}`;
      const open = state.open.has(key);
      const act = `toggle:${key}`;
      const isWarn = /Warning$/.test(a.event || '');
      lines.push(...wrap(`  ${open ? '-' : '+'} ${a.event}, until ${fmtDayTime(a.ends || a.expires)}`, w, isWarn ? 'hi' : '', act));
      if (open) {
        const ind = ls => ls.map(l => [seg('    '), ...l]);
        lines.push(...ind(wrap(a.headline || '', w - 4)));
        if (a.instruction) lines.push(...ind(wrap(a.instruction, w - 4, 'hi')));
        lines.push(...ind(wrap(a.description || '', w - 4, 'mid')));
      }
    }
  }
  lines.push(blank());
  return lines;
}

// ---------------------------------------------------------------- AFD
export function afd(state, w) {
  if (!state.loc) return needLoc(w);
  const d = state.afd;
  const lines = [...head(`Document AFD-${state.meta?.office || ''}:`, 'Area Forecast Discussion')];
  if (!d) return out([...lines, ...pending(state, 'afd', 'Discussion', w)]);
  lines.push(...wrap(`Issued ${fmtDayTime(d.issued)}`, w, 'dim'));
  lines.push(blank());
  const src = ascii(d.text).replace(/\r/g, '').replace(/^\s+/, '').split('\n');
  const sections = [];
  const body = [];
  for (const ln of src) {
    const m = /^\.([A-Z][A-Z0-9 /&-]+?)\.\.\./.exec(ln);
    if (m) {
      sections.push(m[1].replace(/\s*\/.*$/, '').trim());
      body.push({ anchor: `s${sections.length - 1}` });
      body.push(...wrap(ln, w, 'hi'));
    } else if (/^&&\s*$/.test(ln) || /^\$\$/.test(ln)) {
      body.push([seg(ln, 'dim')]);
    } else {
      body.push(...wrap(ln, w));
    }
  }
  if (sections.length) {
    lines.push(...flow(sections.map((s, i) => btn(s.toUpperCase(), `jump:s${i}`)), w));
    lines.push(blank());
  }
  const anchors = {};
  for (const b of body) {
    if (b.anchor) anchors[b.anchor] = lines.length;
    else lines.push(b);
  }
  return out(lines, anchors);
}

// ---------------------------------------------------------------- SPC
const CAT_NAME = { TSTM: 'General thunderstorms', MRGL: 'Marginal risk', SLGT: 'Slight risk', ENH: 'Enhanced risk', MDT: 'Moderate risk', HIGH: 'High risk' };

export function spc(state, w) {
  if (!state.loc) return needLoc(w);
  const s = state.spc;
  const lines = [...head('Report EET-SPC:', 'Convective Outlook')];
  if (!s) return out([...lines, ...pending(state, 'spc', 'Outlook', w)]);
  for (const d of s.days) {
    const ladder = [seg(`Day ${d.day} `)];
    for (const c of CAT_ORDER) ladder.push(seg(' '), seg(c, c === d.cat ? 'inv' : 'dim'));
    lines.push(ladder);
    lines.push(...wrap(`      ${d.cat ? CAT_NAME[d.cat] : 'No severe thunderstorm area at this location'}`, w, 'mid'));
    lines.push(blank());
  }
  if (s.probs) {
    lines.push(...kv('Tornado', s.probs.tornado || 'Under 2%', 10, w, 'hi'));
    lines.push(...kv('Wind', s.probs.wind || 'Under 5%', 10, w, 'hi'));
    lines.push(...kv('Hail', s.probs.hail || 'Under 5%', 10, w, 'hi'));
    lines.push(...wrap('Day 1 probability of each hazard within 25 miles of this point.', w, 'dim'));
  } else {
    lines.push(...wrap('Hazard probabilities unavailable from the fallback source.', w, 'dim'));
  }
  lines.push(blank());
  lines.push(...wrap(`Storm Prediction Center outlooks via ${s.source}.`, w, 'dim'));
  lines.push(L(btn('SPC.NOAA.GOV', 'link:https://www.spc.noaa.gov/products/outlook/')));
  return out(lines);
}

// ---------------------------------------------------------------- LOC
export function loc(state, w) {
  const lines = [...head('Form EET-LOC-1:', 'Location')];
  if (state.loc) {
    lines.push(...kv('Current', state.loc.name, 13, w, 'hi'));
    lines.push(...kv('Coordinates', `${state.loc.lat.toFixed(4)}, ${state.loc.lon.toFixed(4)}`, 13, w));
    if (state.meta) {
      lines.push(...kv('NWS office', state.meta.office, 13, w));
      lines.push(...kv('Zone', state.meta.zone, 13, w));
    }
  } else {
    lines.push(...wrap('No location set.', w));
  }
  lines.push(blank());
  lines.push(...flow([
    btn('USE DEVICE LOCATION', 'cmd:LOC GPS'),
    btn('SEARCH', 'search'),
    ...(state.loc ? [btn('SAVE TO FAVORITES', 'cmd:LOC SAVE'), btn('SET AS HOME', 'cmd:SET HOME')] : []),
  ], w));
  lines.push(...wrap('Search: type LOC followed by a city or ZIP code.', w, 'dim'));
  if (state.search) {
    lines.push(blank());
    lines.push(...wrap(`Results for "${state.search.q}"`, w, 'mid'));
    if (state.search.error) lines.push(...wrap(state.search.error, w, 'hi'));
    else if (state.search.busy) lines.push(...wrap('Searching...', w, 'mid'));
    else if (!state.search.results.length) lines.push(...wrap('No matches in the United States.', w, 'mid'));
    else {
      lines.push(...table(
        [{ h: '#', w: 1 }, { h: 'Place', flex: true }, { h: '', w: 7 }],
        state.search.results.map((r, i) => ({
          cells: [String(i + 1), [[r.name, 'hi'], [r.detail, 'dim']], [['[ USE ]', 'btn']]],
          a: `pick:${i}`,
        })),
        w, { header: false }
      ));
    }
  }
  lines.push(blank());
  lines.push(L(seg('Home', 'mid')));
  if (!state.home) lines.push(...wrap('No home set. EET opens at home and the clock uses it.', w, 'dim'));
  else {
    lines.push(...wrap(`H  ${state.home.name}`, w, 'hi'));
    lines.push(...flow([btn('GO', 'cmd:HOME'), btn('RENAME', 'rename:HOME NAME'), btn('CLEAR', 'cmd:HOME CLEAR')], w - 3).map(l => [seg('   '), ...l]));
  }
  lines.push(blank());
  lines.push(L(seg('Favorites', 'mid')));
  if (!state.favs.length) lines.push(...wrap('No saved locations.', w, 'dim'));
  else {
    state.favs.forEach((f, i) => {
      lines.push(...wrap(`${i + 1}  ${f.name}`, w));
      lines.push(...flow([
        btn('SELECT', `cmd:FAV ${i + 1}`), btn('RENAME', `rename:FAV NAME ${i + 1}`),
        btn('HOME', `cmd:FAV HOME ${i + 1}`), btn('DELETE', `cmd:FAV DEL ${i + 1}`),
      ], w - 3).map(l => [seg('   '), ...l]));
    });
  }
  lines.push(blank());
  lines.push(...wrap('Rename: FAV NAME <n> <name>, or HOME NAME <name>.', w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- SYS
export function sys(state, w) {
  const t = (k, v, label) => btn(label, `set:${k}=${v}`, settings[k] === v);
  const lines = [...head('Form EET-SYS-1:', 'Terminal Settings')];
  const row = (label, items) => { lines.push(L(seg(label, 'mid'))); lines.push(...flow(items, w)); lines.push(blank()); };
  row('Units', [t('units', 'us', 'US'), t('units', 'metric', 'METRIC')]);
  row('CRT effects', [t('crt', true, 'ON'), t('crt', false, 'OFF')]);
  row('Sound', [t('sound', true, 'ON'), t('sound', false, 'OFF'), btn('TEST ALARM', 'cmd:TEST ALARM')]);
  row('Radar display', [t('radarMode', 'ascii', 'ASCII'), t('radarMode', 'standard', 'STANDARD')]);
  row('Radar color (ASCII and standard)', [t('radarTint', 'amber', 'AMBER'), t('radarTint', 'true', 'TRUE COLOR')]);
  // push notifications
  const ps = settings.push;
  lines.push(L(seg('Push notifications', 'mid')));
  const sup = push.support();
  if (sup === 'install') lines.push(...wrap('On iPhone, push needs EET on your Home Screen: Share > Add to Home Screen, then open it from there.', w, 'hi'));
  else if (sup === 'unsupported') lines.push(...wrap('This browser cannot receive push notifications.', w, 'dim'));
  else if (sup === 'noserver') lines.push(...wrap('No push server set. Type PUSH SERVER followed by its address.', w, 'dim'));
  else {
    lines.push(...flow([btn('ON', 'cmd:PUSH ON', ps.on), btn('OFF', 'cmd:PUSH OFF', !ps.on), ...(ps.on ? [btn('TEST PUSH', 'cmd:PUSH TEST')] : [])], w));
    if (state.pushStatus) lines.push(...wrap(state.pushStatus, w, 'dim'));
  }
  if (sup === 'ok' || ps.on) {
    lines.push(blank());
    const tt = (k, label) => btn(`${label} ${ps.types[k] !== false ? 'ON' : 'OFF'}`, `cmd:PUSH TYPE ${k} ${ps.types[k] !== false ? 'OFF' : 'ON'}`, ps.types[k] !== false);
    lines.push(...wrap('Alert types', w, 'dim'));
    lines.push(...flow([tt('warnings', 'WARNINGS'), tt('watches', 'WATCHES'), tt('arrival', 'STORM ARRIVAL'), tt('precip', 'RAIN/SNOW SOON')], w));
    lines.push(...wrap('Places', w, 'dim'));
    lines.push(...wrap(state.home ? `H  ${state.home.name} (always)` : `Current location (no home set): ${state.loc ? state.loc.name : 'none'}`, w));
    state.favs.forEach((f, i) => {
      const key = `${f.lat.toFixed(4)},${f.lon.toFixed(4)}`;
      if (state.home && Math.abs(f.lat - state.home.lat) < 1e-4 && Math.abs(f.lon - state.home.lon) < 1e-4) return;
      const on = !!ps.places[key];
      lines.push([seg(`${i + 1}  `), seg(f.name.slice(0, Math.max(8, w - 14))), seg('  '), btn(on ? 'ON' : 'OFF', `cmd:PUSH PLACE ${i + 1} ${on ? 'OFF' : 'ON'}`, on)]);
    });
    lines.push(...wrap('Quiet hours (warnings still go through)', w, 'dim'));
    lines.push(...flow([btn(ps.quiet.on ? `ON ${ps.quiet.start}-${ps.quiet.end}` : 'OFF', `cmd:PUSH QUIET ${ps.quiet.on ? 'OFF' : 'ON'}`, ps.quiet.on)], w));
    lines.push(...wrap('Change times: PUSH QUIET 22:00 07:00', w, 'dim'));
  }
  lines.push(...wrap('Push uses the normal notification sound and does not break through Silent or Focus. Keep Emergency Alerts on.', w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Warnings sound an alarm and take over the screen while this page is open. On iPhone, sound needs one tap on the page first, and the ring/silent switch mutes it.', w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Data: National Weather Service (api.weather.gov), Storm Prediction Center, Iowa Environmental Mesonet radar, Open-Meteo geocoding. Not an official warning source; keep a weather radio or phone alerts on.', w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Fan project, not affiliated with Valve.', w, 'dim'));
  lines.push(L(btn('SOURCE ON GITHUB', 'link:https://github.com/oilasse/eet')));
  return out(lines);
}

export function help(state, w) {
  const cmds = [
    ['NOW', 'Current conditions'],
    ['HOURLY', 'Hourly forecast'],
    ['FORECAST', 'Seven-day forecast (also 7DAY)'],
    ['METEO', 'Seven-day meteogram'],
    ['MODELS', 'Model comparison, ensembles, sounding'],
    ['RADAR', 'Radar map'],
    ['ALERTS', 'Active watches, warnings, advisories'],
    ['AFD', 'Area forecast discussion'],
    ['SPC', 'Convective outlook'],
    ['LOC <city or ZIP>', 'Search for a location'],
    ['LOC GPS', 'Use device location'],
    ['LOC SAVE [name]', 'Save current location'],
    ['FAV <n>', 'Switch to favorite n'],
    ['FAV DEL <n>', 'Delete favorite n'],
    ['FAV NAME <n> <name>', 'Rename favorite n'],
    ['FAV HOME <n>', 'Make favorite n home'],
    ['HOME', 'Go to home'],
    ['SET HOME', 'Make the current location home'],
    ['HOME NAME <name>', 'Rename home'],
    ['PUSH ON|OFF|TEST', 'Push notifications on this device'],
    ['PUSH QUIET 22:00 07:00', 'Quiet hours for non-warning pushes'],
    ['CLOCK', 'Bedside clock'],
    ['UNITS US|METRIC', 'Set units'],
    ['CRT ON|OFF', 'Screen effects'],
    ['SOUND ON|OFF', 'Sound'],
    ['RADAR ASCII|STANDARD', 'Radar display'],
    ['TEST ALARM', 'Play the warning alarm'],
    ['REFRESH', 'Reload all data now'],
    ['CLEAR', 'Clear the command log'],
  ];
  const lines = [...head('Document EET-HELP:', 'Commands')];
  lines.push(...table([{ h: 'Command', w: Math.min(20, Math.floor(w * 0.45)) }, { h: 'Action', flex: true }],
    cmds.map(([c, d]) => ({ cells: [[[c, 'hi']], d] })), w));
  lines.push(blank());
  lines.push(...wrap('PgUp/PgDn, mouse wheel or drag to scroll. Up/Down recall earlier commands.', w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- side column
export function side(state) {
  if (!state.loc) return [[seg('No location', 'mid')]];
  const ls = [];
  const add = (t, c = 'dim') => ls.push([seg(ascii(t), c)]);
  add(state.loc.name, 'mid');
  if (state.meta) { add(`Office ${state.meta.office}`); add(`Zone ${state.meta.zone}`); }
  if (state.obs) add(`Station ${state.obs.station.id}`);
  add('');
  add(`Alerts ${state.alerts ? state.alerts.length : '--'}`);
  for (const a of (state.alerts || []).slice(0, 4)) add(a.event, /Warning$/.test(a.event) ? 'hi' : 'mid');
  for (const f of state.favAlerts || []) {
    for (const a of (f.alerts || []).filter(x => /Warning$/.test(x.event || ''))) add(`${a.event}, ${f.fav.name}`, 'hi');
  }
  const d1 = state.spc?.days?.[0];
  add(`SPC day 1 ${d1 ? d1.cat || 'none' : '--'}`);
  const st = stormText(state.storm);
  if (st) add(st, state.storm.none || state.storm.blocked ? 'dim' : 'hi');
  const ol = outlookText(state.outlook);
  if (ol) add(ol, /No rain/.test(ol) ? 'dim' : 'hi');
  add('');
  for (const p of (state.fc?.periods || []).slice(0, 10)) add(`${p.name} ${fmtFcTemp(p.temperature, p.temperatureUnit)}`);
  if (state.updated.obs) { add(''); add(`Updated ${fmtTime(new Date(state.updated.obs).toISOString())}`); }
  return ls;
}
