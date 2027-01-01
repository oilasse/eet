// Panel renderers. Each takes (state, w) and returns {lines, anchors}, where lines are
// arrays of segments no wider than w, and anchors maps names to line indexes for jumps.

import { fmtTime, fmtDayTime, fmtHour, ago, dir16, dir8, localHour, dayName, dateLine, wallClock } from './util.js?v=202612312318';
import { seg, L, blank, wrap, kv, btn, flow, table, ascii, len } from './text.js?v=202612312318';
import { icon, ICON_W, bigText, compass } from './ascii.js?v=202612312318';
import { fmtTempC, fmtFcTemp, fmtSpeed, fmtPressure, fmtDistance, fmtWindText, fmtPct, speedNum } from './units.js?v=202612312318';
import { settings, CLOCK_LINES } from './store.js?v=202612312318';
import { CAT_ORDER, GRID_HOURS } from './api.js?v=202612312318';
import { localSky } from './clockscene.js?v=202612312318';
import { outlookText, REPLAY_LEADS } from './nowcast.js?v=202612312318';
import { nextRain, nextRainText } from './nextrain.js?v=202612312318';
import * as score from './nowscore.js?v=202612312318';
import { holidayAt, nextHoliday } from './holidays.js?v=202612312318';
import { fmtPos } from './nye.js?v=202612312318';
import { nearPasses, passText, passing, hazardText, threat, compass as compass16 } from './cells.js?v=202612312318';
import { CAT_RANK, dayOutlook, briefLine, stormLabel } from './briefline.js?v=202612312318';
import * as push from './push.js?v=202612312318';
import * as tk from './timekeep.js?v=202612312318';
import * as wk from './work.js?v=202612312318';
import * as nt from './notes.js?v=202612312318';
import { scoreHour, bestWindow, windWord, wear, hourAt, aqiCat, uvWord, airSummary } from './ride.js?v=202612312318';
export { modelsPanel } from './models.js?v=202612312318';

const out = (lines, anchors = {}) => ({ lines, anchors });
const head = (code, title) => [L(code), L(title), blank()];

function pending(state, key, label, w) {
  const err = state.errors[key];
  if (err && !state[key]) return wrap(`${label} unavailable: ${err}. Retrying.`, w, 'hi');
  return [...wrap(`Retrieving ${label.toLowerCase()}...`, w, 'mid'), [seg('', 'spin')]];
}

// True when NWS alerts have not been read for five minutes. An empty list then means nothing.
export function alertsDown(state) {
  return !!state.errors?.alerts && !(Date.now() - (state.ok?.alerts || 0) < 5 * 60e3);
}
function alertsDownLines(state, w) {
  if (!alertsDown(state)) return [];
  const t = state.ok?.alerts;
  return [...wrap(`WARNINGS NOT UPDATING${t ? ` since ${fmtTime(new Date(t).toISOString())}` : ''}. The National Weather Service is not answering. Check weather.gov or local TV.`, w, 'inv'), blank()];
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

// ---------------------------------------------------------------- storm cells
// Nearest strong cell passing within 5 mi in the next hour.
export function cellLine(state) {
  if (!state.cells || !state.loc) return null;
  const n = nearPasses(state.cells, state.loc.lat, state.loc.lon)[0];
  return n ? passText(n.c, n.p) : null;
}

export function cellDetail(c, state, w) {
  const metric = settings.units === 'metric';
  const spd = metric ? `${Math.round(c.kmh)} km/h` : `${c.mph} mph`;
  const top = metric ? `${c.top.toFixed(1)} km` : `${Math.round(c.top * 3.28084)}k ft`;
  const lines = [];
  lines.push([seg(` Cell ${c.storm} (${c.radar}) `, 'inv'), seg(`  moving ${compass16(c.toward)} ${spd}`, 'hi'), seg('  '), btn('X', `cell:${c.id}`)]);
  const hail = c.size > 0 ? `${c.size.toFixed(2)} in (${c.posh}% severe)` : `${c.poh}% chance (${c.posh}% severe)`;
  lines.push(...wrap(`Hail ${hail}, rotation: ${c.tvs ? 'TVS' : c.meso ? 'meso' : 'none'}, top ${top}, VIL ${c.vil}, ${c.dbz} dBZ${c.warned ? ', WARNED' : ''}`, w, 'mid'));
  if (state.loc) {
    const p = passing(c, state.loc.lat, state.loc.lon, 15);
    lines.push(...wrap(p ? `Passes ${p.side === 'over you' ? 'over you' : `${p.mi} mi ${p.side} of you`} ${p.min ? `in ~${p.min} min` : 'now'}` : 'Not headed for you (no pass within 15 mi in the next hour)', w, p && p.mi <= 5 ? 'hi' : 'dim'));
  }
  return lines;
}

// ---------------------------------------------------------------- lightning readout
export function ltgText(l) {
  if (!l) return null;
  if (!l.nearest) return `No lightning within ${settings.units === 'metric' ? '48 km' : '30 mi'}`;
  const metric = settings.units === 'metric';
  const d = metric ? `${Math.round(l.nearest.mi * 1.609344)} km` : `${Math.round(l.nearest.mi)} mi`;
  const where = l.nearest.mi < 1 ? 'Lightning overhead' : `Lightning ${d} ${dir16(l.nearest.bearing)}`;
  return `${where}, ${l.count30} flash${l.count30 === 1 ? '' : 'es'} in 15 min`;
}

// Chance of rain over the next two hours, one column per 5 minutes (two when there's room).
// Nothing when it looks dry throughout.
export function rainBar(o, w) {
  if (!o?.steps?.length || Math.max(...o.steps.map(s => s.p)) < 0.15) return [];
  const m = w >= 62 ? 2 : 1, n = 24;
  const bar = [];
  for (let i = 0; i < n; i++) {
    const s = o.steps[i];
    const c = !s ? ' ' : s.p >= 0.6 ? '#' : s.p >= 0.35 ? '+' : s.p >= 0.15 ? '.' : ' ';
    bar.push(seg(c.repeat(m), s && s.heavy >= 0.3 ? 'inv' : c === '#' ? 'hi' : c === '.' ? 'mid' : ''));
  }
  const at = [[0, 'NOW'], [6, '30'], [12, '60'], [18, '90'], [24, '2H']];
  let scale = '';
  for (const [i, t] of at) scale = scale.padEnd(i * m) + t;
  return [
    [seg('RAIN |', 'mid'), ...bar, seg('|', 'mid')],
    [seg(`      ${scale}`, 'dim')],
    ...wrap(o.steps.some(s => s.heavy >= 0.3) ? '+ maybe # likely (inverse: heavy)' : '. slight + maybe # likely', w, 'dim'),
  ];
}

// ---------------------------------------------------------------- NOW
export function now(state, w) {
  if (!state.loc) return needLoc(w);
  const o = state.obs;
  const p = o ? o.p : {};
  const isDay = !/\/night\//.test(p.icon || '');
  const feels = p.heatIndex?.value != null ? p.heatIndex : p.windChill?.value != null ? p.windChill : null;
  const gust = speedNum(p.windGust);
  const calm = p.windSpeed?.value === 0;
  const wind = calm ? 'Calm' : `${dir16(p.windDirection?.value)} ${fmtSpeed(p.windSpeed)}${gust ? `, gusts ${gust}` : ''}`;
  const temp = fmtTempC(p.temperature);
  const sky = localSky(state);
  const ic = icon(sky.text, isDay).map(s => [seg(s, 'mid')]);
  const big = bigText(temp).map(s => [seg(s, 'hi')]);
  const lines = [...head(o ? `Report EET-OBS-${o.station.id}:` : 'Report EET-OBS:', 'Current Conditions'), ...alertsDownLines(state, w)];
  if (o) {
    lines.push(...beside(ic, big, 2, w));
    lines.push(...wrap(ascii(sky.text || 'Sky not reported by the station'), w, 'hi'));
    if (o.est) lines.push(...wrap('Model estimate. No weather station could be read.', w, 'mid'));
  } else lines.push(...pending(state, 'obs', 'Observation', w));
  const storm = stormText(state.storm);
  if (storm) lines.push(...wrap(storm, w, state.storm.none || state.storm.blocked ? 'mid' : 'hi'));
  const ol = outlookText(state.outlook);
  if (ol) lines.push(...wrap(ol, w, /No rain/.test(ol) ? 'mid' : 'hi'), ...rainBar(state.outlook, w));
  const nr = nextRain(state.hourly?.periods, state.outlook, state.ok?.hourly);
  if (nr) lines.push(...wrap(nextRainText(nr), w, nr.none || nr.inMin > 24 * 60 ? 'mid' : 'hi'));
  const cl_ = cellLine(state);
  if (cl_) lines.push(...wrap(cl_, w, 'inv'));
  const lt = ltgText(state.ltg);
  if (lt) lines.push(...wrap(lt, w, state.ltg.nearest ? (state.ltg.nearest.mi <= 10 ? 'inv' : 'hi') : 'mid'));
  for (const x of extraLines(state)) lines.push(...wrap(x.t, w, x.c));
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
  if (o) {
    lines.push(...beside(facts, compass(calm ? null : p.windDirection?.value), 2, w));
    lines.push(blank());
    lines.push(...wrap(o.est ? 'Source: Open-Meteo model' : `Station ${o.station.id}, ${o.station.name}`, w, 'mid'));
    lines.push(...wrap(`${o.est ? 'Valid' : 'Observed'} ${fmtTime(p.timestamp, true)} (${ago(p.timestamp)})`, w, 'dim'));
  }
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
  const st = (state.obs?.est ? state.stations?.[0]?.id : state.obs?.station?.id) || '';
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
  const lines = [...head(`Bulletin EET-WWA-${state.meta?.zone || ''}:`, 'Watches, Warnings and Advisories'), ...alertsDownLines(state, w)];
  if (!state.alerts) return out([...lines, ...pending(state, 'alerts', 'Alerts', w)]);
  const checked = state.ok.alerts
    ? wrap(`Last read ${fmtTime(new Date(state.ok.alerts).toISOString(), true)}. Checks every 60 seconds while this page is open.`, w, 'dim')
    : [];
  const favSection = savedPlaces(state, w);
  if (!state.alerts.length) return out([...lines, ...wrap(alertsDown(state) ? 'None were active when last read.' : 'No active alerts for this location.', w), blank(), ...favSection, ...checked]);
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
  // strongest cells nearby
  lines.push(blank());
  lines.push(L(seg('Strongest cells within 100 mi', 'mid')));
  if (state.cells) {
    const near = state.cells
      .filter(c => c.strong)
      .map(c => ({ c, d: passing(c, state.loc.lat, state.loc.lon, 1e4, 1e4) }))
      .filter(x => x.d && x.d.distMi <= 100)
      .sort((a, b) => threat(b.c) - threat(a.c))
      .slice(0, 8);
    if (!near.length) lines.push(...wrap('None right now.', w, 'dim'));
    for (const { c, d } of near) {
      const eta = passing(c, state.loc.lat, state.loc.lon, 5);
      const etaTxt = eta ? `  ETA ~${eta.min} min (${eta.side === 'over you' ? 'over you' : `${eta.mi} mi ${eta.side}`})` : '';
      const row = `${c.storm.padEnd(3)} ${Math.round(d.distMi)} mi ${compass16(d.bearing)}, moving ${compass16(c.toward)} ${c.mph} mph, ${hazardText(c)}${etaTxt}`;
      lines.push(...wrap(row, w, c.tvs || c.meso || c.size >= 1 ? 'hi' : '').map((ln, i) => ln.map(x => ({ ...x, a: `cell:${c.id}` }))));
    }
    lines.push(...wrap('NEXRAD storm-cell tracking via Iowa Environmental Mesonet. Tap a cell to see it on the radar.', w, 'dim'));
  } else lines.push(...pending(state, 'cells', 'Storm cells', w));
  lines.push(blank());
  lines.push(...wrap(`Storm Prediction Center outlooks via ${s.source}.`, w, 'dim'));
  lines.push(L(btn('SPC.NOAA.GOV', 'link:https://www.spc.noaa.gov/products/outlook/')));
  return out(lines);
}

// ---------------------------------------------------------------- BRIEF
const fmtShort = iso => fmtTime(iso).replace(':00', '');
const catCls = c => (!c ? 'dim' : (CAT_RANK[c] || 0) >= CAT_RANK.SLGT ? 'inv' : (CAT_RANK[c] || 0) >= CAT_RANK.MRGL ? 'hi' : 'mid');
const EROR = { MRGL: 1, SLGT: 2, MDT: 3, HIGH: 4 };
const eroCls = c => (!c ? 'dim' : EROR[c] >= 2 ? 'inv' : 'hi');
const BASIN = { AL: 'Atlantic', EP: 'E Pacific', CP: 'C Pacific' };
const JT_BASIN = { 'WPAC/IO': 'W Pac/IO', CPAC: 'C/E Pac', SH: 'S Hem' };
const JT_KIND = { 'Super Typhoon': 'STY', Typhoon: 'TY', 'Tropical Storm': 'TS', 'Tropical Depression': 'TD', 'Tropical Cyclone': 'TC', 'Subtropical Storm': 'SS', Hurricane: 'HU' };

function section(lines, title) {
  lines.push(blank());
  lines.push(L(seg(title, 'mid')));
}

// "ENH: TX OK | SLGT: AR LA" from {cats}, highest first
function catList(d, order, keep) {
  if (!d) return 'unavailable';
  const parts = [];
  for (const c of [...order].reverse()) if ((!keep || keep.includes(c)) && d.cats?.[c]?.length) parts.push(`${c}: ${d.cats[c].join(' ')}`);
  return parts.length ? parts.join(' | ') : 'none';
}

function fourDays(state, w) {
  const ps = state.fc?.periods || [];
  const rows = [];
  let days = 0;
  for (let i = 0; i < ps.length && days < 4; i++) {
    const p = ps[i];
    if (!p.isDaytime && i > 0) continue;
    const night = p.isDaytime ? ps[i + 1] : p;
    const day = p.isDaytime ? p : null;
    const pop = Math.max(day?.probabilityOfPrecipitation?.value ?? 0, night?.probabilityOfPrecipitation?.value ?? 0);
    const label = i === 0 ? (p.isDaytime ? 'Today' : 'Tngt') : dayName(Date.parse(p.startTime));
    const unit = p.temperatureUnit;
    const hi = day ? fmtFcTemp(day.temperature, unit, false) : '--';
    const lo = night ? fmtFcTemp(night.temperature, unit, true) : '--';
    days++;
    const n = Math.round(pop / 10);
    const sf = ascii((day || night).shortForecast);
    const line = [seg(label.padEnd(6), 'mid'), seg(`${hi}/${lo}`.padEnd(8), 'hi'), seg('['), seg('#'.repeat(n), 'hi'), seg('-'.repeat(10 - n), 'dim'), seg(']'), seg(` ${String(pop).padStart(3)}%`)];
    const used = len(line);
    if (w - used >= 10) line.push(seg(`  ${sf}`.slice(0, w - used), 'mid'));
    rows.push(line);
    if (w - used < 10) rows.push([seg(`      ${sf}`.slice(0, w), 'mid')]);
  }
  return rows;
}

export function brief(state, w) {
  if (!state.loc) return needLoc(w);
  const lines = [...head('Report EET-BRIEF:', `Morning Brief  ${dateLine()}`)];
  const nat = state.national;
  // status
  const live = (state.alerts || []).filter(a => a.messageType !== 'Cancel');
  if (live.length) {
    for (const a of live) {
      const t = ascii(`${a.event}${a.ends || a.expires ? ` until ${fmtShort(a.ends || a.expires)}` : ''}`).toUpperCase();
      lines.push([seg(` ${t} `.slice(0, w), /Warning$/.test(a.event) ? 'inv' : 'hi', 'tab:alerts')]);
    }
  } else if (alertsDown(state)) {
    lines.push(...alertsDownLines(state, w));
  } else if (state.alerts) {
    lines.push(L(seg('No active alerts', 'mid')));
  }
  // bottom line
  const o = dayOutlook(state.fc?.periods, state.hourly?.periods);
  const metric = settings.units === 'metric';
  if (state.fc) {
    const ero1 = state.brief?.ero?.[0]?.cat || null;
    const text = briefLine({
      dateLabel: dateLine(), o, alerts: [], spc1: state.spc?.days?.[0]?.cat, ero1, nat,
      fmtTime: fmtShort, temp: f => (f == null ? '--' : metric ? Math.round(((f - 32) * 5) / 9) : f), unit: metric ? 'C' : 'F',
    });
    lines.push(blank());
    lines.push(...wrap(text, w, 'hi'));
    for (const x of [wearLine(state), airLine(state)].filter(Boolean)) lines.push(...wrap(x.t, w, 'mid'));
  }

  // local
  section(lines, `LOCAL  ${ascii(state.loc.name)}`);
  if (state.fc) lines.push(...fourDays(state, w));
  else lines.push(...pending(state, 'fc', 'Forecast', w));

  // SPC + WPC at this location
  section(lines, 'OUTLOOKS HERE');
  const sp = state.spc, b = state.brief;
  if (sp) {
    const items = [seg('SPC ', 'mid')];
    for (const d of sp.days) items.push(seg(`D${d.day} `), seg(d.cat || '--', catCls(d.cat)), seg('  '));
    const d48 = b?.d48?.filter(d => d.pct);
    items.push(seg('D4-8 '), seg(b ? (d48.length ? d48.map(d => `D${d.day} ${d.pct}%`).join(' ') : '--') : '...', d48?.length ? 'inv' : 'dim'));
    lines.push(...flow(items, w, 0));
    const pr = (label, x) => [`${label} ${x || (label === 'tor' ? '<2%' : '<5%')}`];
    if ((CAT_RANK[sp.days[0].cat] || 0) >= CAT_RANK.MRGL && sp.probs) {
      lines.push(...wrap(`  D1  ${[pr('tor', sp.probs.tornado), pr('wind', sp.probs.wind), pr('hail', sp.probs.hail)].join('  ')}`, w));
    }
    if ((CAT_RANK[sp.days[1]?.cat] || 0) >= CAT_RANK.MRGL && b?.d2) {
      lines.push(...wrap(`  D2  ${[pr('tor', b.d2.tornado), pr('wind', b.d2.wind), pr('hail', b.d2.hail)].join('  ')}`, w));
    }
    if ((CAT_RANK[sp.days[2]?.cat] || 0) >= CAT_RANK.MRGL && b?.d3) {
      lines.push(...wrap(`  D3  any severe ${b.d3.any || '<5%'}`, w));
    }
  } else lines.push(...pending(state, 'spc', 'SPC outlook', w));
  if (b) {
    const items = [seg('WPC flood ', 'mid')];
    for (const d of b.ero) items.push(seg(`D${d.day} `), seg(d.cat === undefined ? '?' : d.cat || '--', eroCls(d.cat)), seg('  '));
    lines.push(...flow(items, w, 0));
  } else if (state.errors.brief) lines.push(...pending(state, 'brief', 'Outlook details', w));

  // HWO
  lines.push(blank());
  lines.push(...wrap(`THIS WEEK  NWS ${state.meta?.office || ''} hazardous weather outlook`, w, 'mid'));
  const h = state.hwo;
  if (h) {
    if (h.day1) lines.push(...kv('Today', h.day1.text, 9, w));
    if (h.days2to7) lines.push(...kv('Days 2-7', h.days2to7.text, 9, w));
    if (!h.day1 && !h.days2to7) lines.push(...wrap('No outlook text for this zone.', w, 'mid'));
    lines.push(...wrap(`Issued ${fmtDayTime(h.issued)}`, w, 'dim'));
  } else if (state.hwo === null && state.ok.hwo) {
    lines.push(...wrap('No Hazardous Weather Outlook on file.', w, 'mid'));
  } else lines.push(...pending(state, 'hwo', 'Outlook', w));

  // national + tropics
  if (!nat) {
    section(lines, 'TROPICS');
    lines.push(...(push.serverUrl() ? pending(state, 'national', 'Tropics and national data', w) : wrap('Tropics and national data come from the push server. Set one with PUSH SERVER.', w, 'mid')));
    return out(lines);
  }
  const t = nat.tropics || {};
  section(lines, 'TROPICS');
  const twoLine = (two, err) => {
    if (err) return 'Outlook unavailable';
    if (!two) return '--';
    if (two.stale) return `Off season (last outlook ${two.issued ? dateLine(two.issued) : 'unknown'})`;
    if (two.areas.length) return `${two.areas.length} area${two.areas.length > 1 ? 's' : ''} to watch`;
    return two.quiet ? 'Formation not expected, 7 days' : 'No areas';
  };
  for (const [bk, code] of [['at', 'AL'], ['ep', 'EP']]) {
    const storms = (t.nhc || []).filter(x => x.basin === code || (code === 'EP' && x.basin === 'CP'));
    const two = t.two?.[bk];
    lines.push(...kv(BASIN[code], `${storms.length ? `${storms.length} active. ` : nat.errors?.nhc ? '' : 'No storms. '}${twoLine(two, nat.errors?.[bk === 'at' ? 'twoAt' : 'twoEp'])}`, 11, w));
    for (const st of storms) {
      const mph = st.kt ? Math.round((st.kt * 1.15078) / 5) * 5 : null;
      const wind = metric ? (st.kt ? `${Math.round(st.kt * 1.852)} km/h` : '') : mph ? `${mph} mph` : '';
      const pos = st.lat != null ? `${Math.abs(st.lat).toFixed(1)}${st.lat >= 0 ? 'N' : 'S'} ${Math.abs(st.lon).toFixed(1)}${st.lon >= 0 ? 'E' : 'W'}` : '';
      lines.push(...wrap(`  ${stormLabel(st)}  ${[wind, st.mb ? `${st.mb} mb` : '', pos, st.dir != null && st.mph != null ? `moving ${dir8(st.dir)} ${st.mph} mph` : ''].filter(Boolean).join('  ')}`, w, 'hi'));
    }
    for (const a of two?.areas || []) {
      lines.push(...wrap(`  ${a.name}  2-day ${a.d2 ?? '--'}%  7-day ${a.d7 ?? '--'}%`, w, (a.d7 || 0) >= 40 ? 'hi' : ''));
    }
  }
  if (nat.errors?.jtwc) lines.push(...kv('JTWC', 'unavailable', 11, w));
  else {
    const jt = t.jtwc || [];
    lines.push(...kv('JTWC', jt.length ? `${jt.length} active` : 'No warnings', 11, w));
    for (const s2 of jt) lines.push(...wrap(`  ${JT_KIND[s2.kind] || s2.kind} ${s2.id}${s2.name ? ` ${s2.name}` : ''}  #${s2.warning}  ${JT_BASIN[s2.basin] || s2.basin}`, w));
  }

  // CONUS
  section(lines, 'CONUS');
  const SPCO = ['MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH'];
  if (nat.spc) {
    for (const d of nat.spc.days) lines.push(...kv(`SPC D${d.day}`, catList(d, SPCO), 9, w, d.max && CAT_RANK[d.max] >= CAT_RANK.SLGT ? 'hi' : ''));
    const d48 = (nat.spc.d48 || []).filter(d => d.max);
    lines.push(...kv('D4-8', d48.length ? d48.map(d => `D${d.day} ${catList(d, ['15%', '30%'])}`).join(' / ') : 'no 15% areas', 9, w));
  } else lines.push(...kv('SPC', 'unavailable', 9, w));
  if (nat.watches) {
    if (!nat.watches.length) lines.push(...kv('Watches', 'none', 9, w));
    nat.watches.forEach((x, i) => lines.push(...kv(i ? '' : 'Watches', `${x.type}${x.num ? ` ${x.num}` : ''}  ${x.states.join(' ')}${x.ends ? `  until ${fmtShort(x.ends)}` : ''}`, 9, w, x.type === 'TOR' ? 'hi' : '')));
  } else lines.push(...kv('Watches', 'unavailable', 9, w));
  if (nat.ero) {
    nat.ero.forEach((d, i) => lines.push(...kv(i ? '' : 'WPC ERO', `D${d.day} ${catList(d, ['MRGL', 'SLGT', 'MDT', 'HIGH'], ['SLGT', 'MDT', 'HIGH'])}`, 9, w, d.max === 'MDT' || d.max === 'HIGH' ? 'hi' : '')));
  } else lines.push(...kv('WPC ERO', 'unavailable', 9, w));

  // footer
  lines.push(blank());
  const bs = settings.brief;
  lines.push(...wrap(`Morning push: ${bs.on ? `on, ${fmtClockHM(bs.time)}` : 'off'}${settings.push.on ? '' : ' (push is off on this device)'}.`, w, 'dim'));
  lines.push(L(btn('BRIEF SETTINGS', 'tab:sys')));
  lines.push(...wrap(`National data ${ago(new Date(nat.updated).toISOString())}. Sources: NWS, SPC, WPC, NHC, JTWC. State lists are approximate.`, w, 'dim'));
  return out(lines);
}

function fmtClockHM(hm) {
  const [hh, mm] = String(hm || '07:55').split(':').map(Number);
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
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
    if (ps.on) lines.push(...healthLines(state, w));
  }
  if (sup === 'ok' || ps.on) {
    lines.push(blank());
    const tt = (k, label) => btn(`${label} ${ps.types[k] !== false ? 'ON' : 'OFF'}`, `cmd:PUSH TYPE ${k} ${ps.types[k] !== false ? 'OFF' : 'ON'}`, ps.types[k] !== false);
    lines.push(...wrap('Alert types', w, 'dim'));
    lines.push(...flow([tt('warnings', 'WARNINGS'), tt('watches', 'WATCHES'), tt('arrival', 'STORM ARRIVAL'), tt('precip', 'RAIN/SNOW SOON'), tt('lightning', 'LIGHTNING'), tt('cells', 'STRONG CELLS'), tt('freeze', 'FREEZE'), tt('aqi', 'AIR QUALITY')], w));
    lines.push(...flow([seg('Air quality push at AQI', 'dim'), ...[51, 101, 151, 201].map(n => btn(String(n), `cmd:PUSH AQI ${n}`, (ps.aqiMax || 101) === n))], w));
    lines.push(...flow([seg('Lightning within', 'dim'), ...[10, 20, 30].map(mi => btn(`${mi} MI`, `cmd:PUSH LIGHTNING ${mi}`, ps.ltgMi === mi))], w));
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
  // nowcast score
  lines.push(blank());
  const nowcastAt = lines.length;
  lines.push(L(seg('Rain calls, last 30 days', 'mid')));
  lines.push(...wrap(`This version: ${score.scoreText('new')}`, w, 'hi'));
  lines.push(...wrap(`Old version: ${score.scoreText('old')}`, w));
  const nt_ = state.nowtest;
  if (state.nowtestBusy) lines.push(...wrap(`Testing on a past storm... ${Math.floor(state.nowtestBusy)}%`, w, 'hi'));
  if (nt_) {
    lines.push(...wrap(`Past storm: ${fmtDayTime(new Date(nt_.at).toISOString())}, within 120 mi of ${nt_.place}. Rain put in the right place:`, w, 'dim'));
    lines.push([seg('            ', 'dim'), ...REPLAY_LEADS.map(m => seg(`${m} min`.padEnd(8), 'dim'))]);
    for (const [k, label, c] of [['new', 'This version', 'hi'], ['old', 'Old version', '']]) lines.push([seg(label.padEnd(12), 'mid'), ...nt_[k].map(v => seg(` ${v == null ? '--' : `${v}%`}`.padEnd(8), c))]);
  }
  lines.push(...wrap('A call is right if radar shows rain at your location by its latest time plus 20 min. Only counts while EET is open. NOWCAST TEST 2024-05-06 9:00 PM compares both versions on a past storm.', w, 'dim'));
  // news feeds
  lines.push(blank());
  lines.push(L(seg('Headline feeds', 'mid')));
  settings.news.feeds.forEach((f, i) => {
    lines.push(...flow([btn(f.on ? 'ON' : 'OFF', `cmd:FEED TOGGLE ${i + 1}`, f.on), seg(f.name), seg(f.url.replace(/^https:\/\//, '').slice(0, 40), 'dim')], w));
  });
  lines.push(...flow([seg('Headlines on the clock ticker', 'dim'), btn('ON', 'cmd:NEWS TICKER ON', settings.news.ticker), btn('OFF', 'cmd:NEWS TICKER OFF', !settings.news.ticker)], w));
  lines.push(...wrap('FEED ADD <url> [name] adds any RSS or Atom feed; FEED REMOVE <n> removes one.', w, 'dim'));
  // clock lines
  lines.push(blank());
  lines.push([seg('Clock lines', 'mid')]);
  settings.clockLines.forEach((x, i, all) => {
    const label = CLOCK_LINES.find(c => c[0] === x.id)[1];
    const st = x.on === 'run' ? 'SHIFT' : x.on ? 'ON' : 'OFF';
    lines.push([btn(st.padEnd(5), `clockline:${x.id}:toggle`, !!x.on), seg(' '), i ? btn('^', `clockline:${x.id}:up`) : seg('     '), i < all.length - 1 ? btn('v', `clockline:${x.id}:down`) : seg('     '), seg(` ${label}`, x.on ? 'hi' : 'dim')]);
  });
  lines.push(...wrap('Shown on the clock in this order. When there is no room for all of them, the last ones are cut. Work cycles SHIFT (only during a shift), ON (also your next shift) and OFF. Temperature, date, alarm and approaching storms always show.', w, 'dim'));
  // wake alarm
  lines.push(blank());
  lines.push(L(seg('Wake alarm', 'mid')));
  const al = settings.alarm;
  lines.push(...flow([btn('ON', 'cmd:ALARM ON', al.on), btn('OFF', 'cmd:ALARM OFF', !al.on), seg('  '), btn('TEST', 'cmd:ALARM TEST')], w));
  lines.push([seg('Time  ', 'mid'), seg(fmtClockHM(al.time).padEnd(9), 'hi'), btn('-5 MIN', 'cmd:ALARM SHIFT -5'), seg(' '), btn('+5 MIN', 'cmd:ALARM SHIFT 5')]);
  lines.push(...flow([seg('Days', 'dim'), ...['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d, i) => btn(d.slice(0, 2), `cmd:ALARM DAY ${d}`, !!al.days[i]))], w));
  lines.push(...flow([seg('Tone', 'dim'), ...['BEEPER', 'BUZZER', 'BELL'].map(t => btn(t, `cmd:ALARM TONE ${t}`, al.tone === t))], w));
  lines.push(...flow([seg('Earlier for bad weather', 'dim'), btn('ON', 'cmd:ALARM WEATHER ON', al.shift), btn('OFF', 'cmd:ALARM WEATHER OFF', !al.shift)], w));
  lines.push(...wrap('Exact time: ALARM 6:30 AM. Bad weather in the two hours after the alarm moves it earlier: light rain 5 min, rain 10, storms 20, snow 25, ice 30. Dismissing opens the brief. Rings only while EET is open, best on the clock; a locked phone or closed app cannot ring.', w, 'dim'));
  lines.push(blank());
  lines.push(L(seg('Hourly chime', 'mid')));
  lines.push(...flow([btn('ON', 'cmd:CHIME ON', settings.chime.on), btn('OFF', 'cmd:CHIME OFF', !settings.chime.on), seg('  '), btn('TEST', 'cmd:CHIME TEST')], w));
  lines.push(...wrap('Two soft beeps on the hour in clock mode, day and night.', w, 'dim'));
  // night ambience
  lines.push(blank());
  lines.push(L(seg('Clock night ambience', 'mid')));
  const am = settings.ambient;
  lines.push(...flow([btn('ON', 'cmd:AMBIENT ON', am.on), btn('OFF', 'cmd:AMBIENT OFF', !am.on), seg('  Volume', 'dim'), btn('-', 'cmd:AMBIENT -'), seg(` ${am.vol} `, 'hi'), btn('+', 'cmd:AMBIENT +')], w));
  lines.push(...flow([seg('Listen from', 'dim'), btn('OUTSIDE', 'cmd:AMBIENT OUTSIDE', am.mode !== 'inside'), btn('INSIDE', 'cmd:AMBIENT INSIDE', am.mode === 'inside')], w));
  lines.push(...flow([seg('Sleep systems', 'dim'), btn('ON', 'cmd:DRONE ON', am.drone !== false), btn('OFF', 'cmd:DRONE OFF', am.drone === false), ...[1, 2, 3, 4, 5].map(n => btn(String(n), `cmd:DRONE VOL ${n}`, (am.droneVol || 3) === n))], w));
  lines.push(...wrap('Five generative systems take turns under the weather, 15 to 30 minutes each with long crossfades: pad drift, tape loops, radio static, granular cloud and pulse. DRONE NEXT skips to another.', w, 'dim'));
  lines.push(...flow([seg('Sleep timer', 'dim'), ...[0, 30, 60, 90].map(n => btn(n ? `${n} MIN` : 'OFF', `cmd:SLEEP ${n || 'OFF'}`, (am.sleep || 0) === n))], w));
  lines.push(...flow([seg('Mix with other audio', 'dim'), btn('ON', 'cmd:AMBIENT MIX ON', !!am.mix), btn('OFF', 'cmd:AMBIENT MIX OFF', !am.mix)], w));
  lines.push(...wrap('Rain, wind, thunder and crickets from the current weather, in clock mode between sunset and sunrise. INSIDE puts the weather behind a window, with rain tapping the glass and gusts rattling the pane, and adds the terminal: fan, mains hum, drive seeks on data updates and relay clicks on log lines. Mix OFF plays with the ringer switch on silent (iOS 17 and later) but other audio like YouTube stops it. Mix ON plays under other audio but the silent switch mutes it. Either way it only plays while the clock is on screen, and picks back up when you return.', w, 'dim'));
  // morning brief
  lines.push(blank());
  lines.push(L(seg('Morning brief push', 'mid')));
  const bs = settings.brief;
  lines.push(...flow([btn('ON', 'cmd:BRIEF ON', bs.on), btn('OFF', 'cmd:BRIEF OFF', !bs.on), ...(ps.on ? [btn('SEND NOW', 'cmd:BRIEF TEST')] : [])], w));
  lines.push([seg('Time  ', 'mid'), seg(fmtClockHM(bs.time).padEnd(9), 'hi'), btn('-5 MIN', 'cmd:BRIEF SHIFT -5'), seg(' '), btn('+5 MIN', 'cmd:BRIEF SHIFT 5')]);
  lines.push(...wrap(`For ${state.home ? state.home.name : 'the current location (no home set)'}. Exact time: BRIEF TIME 7:55 AM. ${ps.on ? '' : 'Needs push on.'}`, w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Push uses the normal notification sound and does not break through Silent or Focus. Keep Emergency Alerts on.', w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Warnings sound an alarm and take over the screen while this page is open. On iPhone, sound needs one tap on the page first, and the ring/silent switch mutes it.', w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Data: National Weather Service (api.weather.gov), Storm Prediction Center, Weather Prediction Center, National Hurricane Center, Joint Typhoon Warning Center, Iowa Environmental Mesonet radar, Open-Meteo. Not an official warning source; keep a weather radio or phone alerts on.', w, 'dim'));
  lines.push(blank());
  lines.push(...wrap('Fan project, not affiliated with Valve.', w, 'dim'));
  lines.push(L(btn('SOURCE ON GITHUB', 'link:https://github.com/oilasse/eet')));
  lines.push(blank());
  lines.push(...wrap(`Version ${state.version || ''}. Type UPDATE to fetch the newest copy.`, w, 'dim'));
  return out(lines, { nowcast: nowcastAt });
}

// ---------------------------------------------------------------- shared lines: work, ride, wear, air
const hmShort = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s/g, ' ');
export function workLine(now = Date.now()) {
  const cur = wk.current(now);
  if (cur) return { t: `OFF WORK ${tk.remaining(cur.end, now)} (${hmShort(cur.end)})`, c: 'hi' };
  const n = wk.next(now);
  if (n && n.start - now < 16 * 3600e3) return { t: `WORK ${hmShort(n.start)}-${hmShort(n.end)}${new Date(n.start).getDate() !== new Date(now).getDate() ? ' tomorrow' : ''}`, c: 'mid' };
  return null;
}
export function rideLine(state, now = Date.now()) {
  const hrs = state.ride?.hours;
  if (!hrs) return null;
  const lim = wk.rideCfg().limits;
  const end = new Date(now); end.setHours(21, 0, 0, 0);
  if (end - now < 2 * 3600e3) return null;
  const b = bestWindow(hrs, lim, now, end.getTime());
  return b ? { t: `RIDE best ${hmShort(b.start)}-${hmShort(b.end)} (${b.score}/10)`, c: 'mid' } : { t: 'RIDE no good window left today', c: 'mid' };
}
export function wearLine(state, now = Date.now()) {
  const h = state.ride?.hours && hourAt(state.ride.hours, now + 1800e3);
  const ridesToday = wk.work().ride && (wk.current(now) || (wk.next(now) && wk.next(now).start - now < 12 * 3600e3) || wk.leaves().length);
  const t = wear(h, !!ridesToday);
  return t ? { t: `WEAR ${t}`, c: 'mid' } : null;
}
export function airLine(state, now = Date.now()) {
  if (!state.air) return null;
  const end = new Date(now); end.setHours(23, 59, 0, 0);
  const s = airSummary(state.air.hours, now, end.getTime());
  const parts = [];
  if (s.cur?.aqi != null) parts.push(`AIR ${Math.round(s.cur.aqi)} ${aqiCat(s.cur.aqi)}${s.cur.aqi > 50 && s.cur.main ? ` (${s.cur.main})` : ''}`);
  if (s.uv?.uv != null && s.uv.uv >= 1) parts.push(`UV peak ${Math.round(s.uv.uv)} ${uvWord(s.uv.uv)} ${hmShort(s.uv.t)}`);
  return parts.length ? { t: parts.join('  '), c: s.cur?.aqi > 100 ? 'hi' : 'mid' } : null;
}
export function extraLines(state) {
  return [workLine(), wearLine(state), rideLine(state), airLine(state)].filter(Boolean);
}

// ---------------------------------------------------------------- RIDE
export function ridePanel(state, w) {
  if (!state.loc) return needLoc(w);
  const lines = [...head('Report EET-RIDE:', 'Ride Window')];
  const cfg = wk.rideCfg(), lim = cfg.limits;
  if (!state.ride) return out([...lines, ...pending(state, 'ride', 'Ride forecast', w)]);
  const rl = rideLine(state);
  if (rl) lines.push(...wrap(rl.t, w, 'hi'));
  const wl = wearLine(state);
  if (wl) lines.push(...wrap(wl.t, w, 'mid'));
  const r = wk.route(wk.work().route) || cfg.routes[0];
  const now = Date.now();
  if (r && r.a && r.b) {
    const h = hourAt(state.ride.hours, now);
    if (h) lines.push(...wrap(`${r.name.toUpperCase()}: out ${windWord(h.wind, h.dir, wk.routeBearing(r))}, back ${windWord(h.wind, h.dir, wk.routeBearing(r, true))}`, w, 'mid'));
  }
  lines.push(blank());
  const bw = Math.max(5, Math.min(10, w - 34));
  let day = '';
  for (const h of state.ride.hours) {
    if (h.t + 3600e3 < now) continue;
    const d = new Date(h.t);
    const dn = d.toLocaleDateString([], { weekday: 'long' }).toUpperCase();
    if (dn !== day) { day = dn; lines.push(L(seg(dn, 'mid'))); }
    const sc = scoreHour(h, lim);
    const n = Math.round((sc / 10) * bw);
    const hh = d.toLocaleTimeString([], { hour: 'numeric' }).replace(/\s/g, '').padStart(4);
    const why = h.code >= 95 ? 'storms' : h.pop > lim.maxPop ? `rain ${h.pop}%` : h.wind > lim.maxWind ? 'wind' : h.tempF < lim.minF ? 'cold' : h.feelsF > lim.maxF ? 'heat' : !h.isDay ? 'dark' : '';
    lines.push([seg(`${hh} `, 'dim'), seg('#'.repeat(n), sc >= 7 ? 'hi' : sc >= 4 ? '' : 'mid'), seg('-'.repeat(bw - n), 'dim'), seg(` ${String(sc).padStart(2)}  ${String(Math.round(h.tempF)).padStart(3)}F ${String(Math.round(h.wind)).padStart(2)}mph ${String(h.pop).padStart(3)}%`, 'mid'), seg(why ? ` ${why}` : '', 'dim')]);
  }
  lines.push(blank());
  lines.push(L(seg('Your limits', 'mid')));
  const lb = (label, key, step, unit) => flow([seg(`${label.padEnd(11)}${String(lim[key]).padStart(3)}${unit}`, 'hi'), btn('-', `cmd:RIDE LIMIT ${key} ${lim[key] - step}`), btn('+', `cmd:RIDE LIMIT ${key} ${lim[key] + step}`)], w);
  lines.push(...lb('Max wind', 'maxWind', 2, ' mph'), ...lb('Min temp', 'minF', 5, 'F'), ...lb('Max heat', 'maxF', 2, 'F'), ...lb('Max rain', 'maxPop', 10, '%'));
  lines.push(blank());
  lines.push(L(seg('Routes', 'mid')));
  if (!cfg.routes.length) lines.push(...wrap('None. Go to the start (LOC), ROUTE SAVE work; then go to the end, ROUTE END work.', w, 'dim'));
  for (const rt of cfg.routes) lines.push(...flow([seg(rt.name.toUpperCase(), 'hi'), seg(`${rt.a?.name || '?'} to ${rt.b?.name || '(no end yet: ROUTE END ' + rt.name + ')'}`, 'dim'), btn('X', `cmd:ROUTE REMOVE ${rt.name}`)], w));
  lines.push(blank());
  lines.push(L(seg('Leave checks', 'mid')));
  const ls = wk.leaves();
  if (!ls.length) lines.push(...wrap('None. LEAVE WEEKDAYS 7:40 AM class, RETURN WEEKDAYS 4 PM class (with a route of that name for wind).', w, 'dim'));
  ls.forEach((l, i) => lines.push(...flow([seg(`${l.back ? 'RETURN' : 'LEAVE'} ${l.days === 'daily' ? 'daily' : l.days === 'weekdays' ? 'weekdays' : wk.DAYS[+l.days.slice(2)].toLowerCase()} ${wk.fmtHM(l.hm)}`, 'hi'), seg(l.label || '', 'dim'), btn('X', `cmd:LEAVE REMOVE ${i + 1}`)], w)));
  lines.push(...wrap('Leave checks push 30 minutes before only when something breaks your limits (rain, wind, cold, heat, storms).', w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- WORK
export function workPanel(state, w) {
  const lines = [...head('Form EET-WORK:', 'Work Schedule')];
  const W = wk.work();
  const wl = workLine();
  if (wl) lines.push(...wrap(wl.t, w, 'hi'));
  const sel = state.workSel;
  const today = wk.dateKey(new Date());
  for (const off of [0, 7]) {
    const ws = wk.weekStart(); ws.setDate(ws.getDate() + off);
    let total = 0;
    const rowsW = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(ws); d.setDate(d.getDate() + i);
      const k = wk.dateKey(d), sh = W.shifts[k];
      if (sh) total += wk.hours(sh);
      const label = `${wk.DAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`.padEnd(10);
      const short = t => wk.fmtHM(t).replace(':00', '');
      const txt = sh ? `${short(sh.s)}-${short(sh.e)}` : 'off';
      rowsW.push(...flow([seg(label + txt, sh ? (k < today ? 'mid' : 'hi') : 'dim', `workday:${k}`), ...(sh ? [seg(`${wk.hours(sh).toFixed(1)}h`, 'dim', `workday:${k}`)] : []), btn(sel === k ? 'EDITING' : 'EDIT', `workday:${k}`, sel === k)], w));
      if (sel === k) {
        const cur = sh || W.last || { s: '09:00', e: '17:00' };
        rowsW.push(...flow([seg('  Start', 'dim'), btn('-15', `workadj:${k}:s:-15`), seg(wk.fmtHM(cur.s), 'hi'), btn('+15', `workadj:${k}:s:15`)], w));
        rowsW.push(...flow([seg('  End  ', 'dim'), btn('-15', `workadj:${k}:e:-15`), seg(wk.fmtHM(cur.e), 'hi'), btn('+15', `workadj:${k}:e:15`)], w));
        rowsW.push(...flow([seg('  '), btn(sh ? 'SAVED' : 'SET SHIFT', `workset:${k}`, !!sh), btn('OFF', `workoff:${k}`, !sh), btn('DONE', 'workdone')], w));
      }
    }
    lines.push(L(seg(`${off ? 'Next week' : 'This week'} (${ws.getMonth() + 1}/${ws.getDate()})`, 'mid'), seg(`   total ${total.toFixed(1)} h`, 'dim')));
    lines.push(...rowsW);
    lines.push(blank());
  }
  lines.push(...flow([seg('Head-out reminder', 'dim'), ...[15, 30, 45, 60].map(n => btn(`${n} MIN`, `cmd:WORK LEAD ${n}`, W.lead === n))], w));
  lines.push(...flow([seg('Ride to work', 'dim'), btn('ON', 'cmd:WORK RIDE ON', W.ride), btn('OFF', 'cmd:WORK RIDE OFF', !W.ride)], w));
  const rts = wk.rideCfg().routes;
  lines.push(...flow([seg('Route', 'dim'), ...rts.map(r => btn(r.name.toUpperCase(), `cmd:WORK ROUTE ${r.name}`, W.route === r.name)), ...(rts.length ? [] : [seg('none saved (see RIDE)', 'dim')])], w));
  lines.push(...wrap(push.support() === 'ok'
    ? 'For each shift the push server sends: head out (with the ride weather), clock in at the start, and clock out at the end (with the ride-home weather). The clock counts down to clock-out. Also: SHIFT MON 9-5, SHIFT TUE OFF, SHIFT NEXT FRI 2-10 PM.'
    : 'Push is off on this device, so shift reminders are not sent; the clock still counts down to clock-out. Also: SHIFT MON 9-5, SHIFT TUE OFF.', w, 'dim'));
  if (state.workStatus) lines.push(...wrap(state.workStatus, w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- push health (in SYS)
function healthLines(state, w) {
  const h = state.health;
  const lines = [blank(), L(seg('Push health', 'mid'))];
  if (!h) return [...lines, ...wrap(state.errors?.health ? 'Could not reach the push server.' : 'Checking...', w, 'dim')];
  const row = (k, v, c) => lines.push(...flow([seg(k.padEnd(15), 'dim'), seg(v, c || 'hi')], w));
  const log = [...(h.log || [])].reverse();
  const late = h.beat && Date.now() - h.beat > 10 * 60e3;
  const nwsOld = h.nws && Date.now() - h.nws > 10 * 60e3;
  const bad = !h.subscribed || !h.registered ? 'This device is not registered. Tap ON above to register it again.'
    : late ? 'The server has stopped checking the weather. Warnings may not arrive.'
      : nwsOld ? 'The server cannot read NWS warnings. They may not arrive.'
      : h.retrying ? `${h.retrying} reminder${h.retrying === 1 ? '' : 's'} failed to send and ${h.retrying === 1 ? 'is' : 'are'} being tried again.`
        : log[0] && !log[0].ok ? 'The last push failed.' : '';
  if (bad) lines.push(...wrap(bad, w, 'inv')); else row('Status', 'OK');
  if (h.beat) row('Weather check', ago(h.beat), late ? 'inv' : 'hi');
  if (h.nws) row('NWS warnings', `last read ${ago(h.nws)}`, Date.now() - h.nws > 10 * 60e3 ? 'inv' : 'hi');
  if (h.rain?.at) row('Rain pushes', h.rain.ok ? `from radar, ${ago(h.rain.at)}` : `model only (${ascii(h.rain.why || 'no radar')})`, h.rain.ok ? 'hi' : 'mid');
  row('Reminders set', h.queued ? `${h.queued}, next ${whenText(h.next)}` : 'none');
  if (!log.length) row('Recent pushes', 'none recorded yet', 'mid');
  for (const x of log.slice(0, 5)) lines.push(...wrap(`${whenText(x.t).padEnd(9)} ${x.ok ? 'SENT  ' : 'FAILED'} ${ascii(x.title)}${x.why ? ` (${ascii(x.why)})` : ''}`, w, x.ok ? 'mid' : 'hi'));
  lines.push(...wrap("SENT means Apple's push service accepted it. EET cannot see whether the phone showed it.", w, 'dim'));
  return lines;
}

// ---------------------------------------------------------------- NOTES
export function notesPanel(state, w) {
  const lines = [...head('Form EET-NOTE:', 'Notes and To-dos')];
  const list = nt.ordered();
  if (!list.length) lines.push(...wrap('Nothing yet. TODO buy bike lights, NOTE locker code is on the card.', w, 'dim'));
  let last = '';
  list.forEach(n => {
    const grp = n.kind === 'todo' ? 'TO-DO' : 'NOTES';
    if (grp !== last) { if (last) lines.push(blank()); lines.push(L(seg(grp, 'mid'))); last = grp; }
    const box = n.kind === 'todo' ? (n.done ? '[x] ' : '[ ] ') : '- ';
    const body = wrap(ascii(n.text), Math.max(8, w - box.length - 6));
    body.forEach((ln, i) => {
      const cls = n.done ? 'dim' : n.kind === 'todo' ? 'hi' : '';
      const act = n.kind === 'todo' ? `note:${n.id}` : undefined;
      const row = [seg(i ? ' '.repeat(box.length) : box, n.done ? 'dim' : 'mid', act), ...ln.map(sg => ({ ...sg, c: cls, a: act }))];
      if (i === 0) row.push(seg(' '), btn('X', `notedel:${n.id}`));
      lines.push(row);
    });
  });
  lines.push(blank());
  if (nt.notes.some(n => n.kind === 'todo' && n.done)) lines.push(L(btn('CLEAR DONE', 'cmd:CLEAR DONE')));
  lines.push(...wrap(`Tap a to-do to check it off. Open to-dos show on the clock.`, w, 'dim'));
  if (nt.code) {
    lines.push(blank());
    lines.push(...flow([seg('Backup code', 'dim'), seg(nt.showCode(nt.code), 'hi')], w));
    lines.push(...wrap(`${nt.backedUp ? `Last backed up ${ago(nt.backedUp)}. ` : ''}Keep this code somewhere outside EET. If the app or its data is deleted, NOTES RESTORE <code> brings your notes back. Anyone with the code can read them.`, w, 'dim'));
  } else lines.push(...wrap('A backup code appears here after your first note. To bring back old notes: NOTES RESTORE <code>.', w, 'dim'));
  return out(lines);
}

// ---------------------------------------------------------------- TIME
const whenText = ms => {
  const d = new Date(ms), now = new Date();
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400e3);
  if (days === 0) return t;
  if (days === 1) return `tomorrow ${t}`;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${t}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${t}`;
};
const repText = r => (r.type === 'daily' ? 'daily' : r.type === 'weekdays' ? 'weekdays' : `every ${tk.DOWS[r.dow].toLowerCase()}`);

export function worldTime(tz, now = Date.now()) {
  const f = new Intl.DateTimeFormat([], { timeZone: tz, hour: 'numeric', minute: '2-digit', weekday: 'short' });
  const mine = new Date(now).toLocaleDateString([], { weekday: 'short' });
  const parts = Object.fromEntries(f.formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return `${parts.hour}:${parts.minute} ${parts.dayPeriod || ''}`.trim() + (parts.weekday !== mine ? ` ${parts.weekday}` : '');
}

export function time(state, w) {
  const lines = [...head('Form EET-TIME:', 'Reminders, Timers, Countdowns')];
  const card = state.remCard;
  if (card) {
    lines.push([seg(` ${card.kind === 'timer' ? 'TIMER DONE' : 'REMINDER'} `, 'inv')]);
    lines.push(...wrap(card.text || (card.kind === 'timer' ? 'Timer' : 'Reminder'), w, 'hi'));
    lines.push(...flow([btn('SNOOZE 10 MIN', 'remsnooze'), btn('DONE', 'remdone')], w));
    lines.push(blank());
  }
  const now = Date.now();
  const timers = tk.items.filter(x => x.kind === 'timer' && x.at > now);
  const rems = tk.items.filter(x => x.kind === 'remind' && !/^(wk|lv)/.test(x.id));
  const wl = workLine();
  if (wl) { lines.push(...wrap(wl.t, w, wl.c)); lines.push(blank()); }
  lines.push(L(seg('Timers', 'mid')));
  if (!timers.length) lines.push(L(seg('None running. TIMER 25 MIN, TIMER 8 PM clock out', 'dim')));
  for (const t of timers) {
    const label = (t.text || 'Timer').toUpperCase();
    lines.push(...flow([seg(label.slice(0, Math.max(8, w - 30)), 'hi'), seg(tk.remaining(t.at), 'hi'), seg(`at ${whenText(t.at)}${t.warn ? `, warn ${t.warn} min` : ''}${t.local ? ', in app only' : ''}`, 'dim'), btn('X', `remcancel:${t.id}`)], w));
  }
  lines.push(blank());
  lines.push(L(seg('Reminders', 'mid')));
  if (!rems.length) lines.push(L(seg('None. REMIND 3:30 PM text, REMIND 20 MIN text, REMIND DAILY 8 AM text', 'dim')));
  for (const r of rems) {
    lines.push(...flow([seg(whenText(r.at).padEnd(12), 'hi'), seg(r.text || 'Reminder'), ...(r.repeat ? [seg(`(${repText(r.repeat)})`, 'dim')] : []), btn('X', `remcancel:${r.id}`)], w));
  }
  lines.push(blank());
  lines.push(L(seg('Countdowns', 'mid')));
  const cds = [...settings.countdowns].sort((a, b) => a.date.localeCompare(b.date));
  if (!cds.length) lines.push(L(seg('None. COUNTDOWN 1/8 road test', 'dim')));
  cds.forEach(c => {
    const i = settings.countdowns.indexOf(c);
    lines.push(...flow([seg(tk.countdownText(c), tk.daysUntil(c.date) >= 0 ? 'hi' : 'dim'), seg(c.date, 'dim'), btn('X', `cmd:COUNTDOWN REMOVE ${i + 1}`)], w));
  });
  lines.push(blank());
  const hs = settings.holidays, wall = wallClock();
  lines.push(...flow([seg('Holidays on the clock', 'mid'), btn('ON', 'cmd:HOLIDAYS ON', hs.on), btn('OFF', 'cmd:HOLIDAYS OFF', !hs.on)], w));
  lines.push(...flow([seg('Firework sounds', 'mid'), btn('ON', 'cmd:HOLIDAYS SOUND ON', hs.sound), btn('OFF', 'cmd:HOLIDAYS SOUND OFF', !hs.sound)], w));
  const hd = holidayAt(wall, hs.own), nh = nextHoliday(wall, hs.own);
  if (hd) lines.push(L(seg(`Today: ${hd.name}`, 'hi')));
  if (nh) lines.push(L(seg(`Next: ${nh.name} in ${nh.days} day${nh.days === 1 ? '' : 's'}`)));
  hs.own.forEach((h, i) => lines.push(...flow([seg(`${h.m}/${h.d}`.padEnd(6), 'dim'), seg(h.name, 'hi'), btn('X', `cmd:HOLIDAY REMOVE ${i + 1}`)], w)));
  lines.push(...wrap('HOLIDAY ADD 3/14 Pi Day adds your own date. HOLIDAY TEST HALLOWEEN previews one.', w, 'dim'));
  lines.push(blank());
  const nyeAt = lines.length;
  if (settings.nye.video || settings.nye.file || [11, 0].includes(new Date(wall).getUTCMonth())) {
    lines.push(L(seg('New Year\'s Eve', 'mid')));
    if (state.nyeNote) lines.push(...wrap(ascii(state.nyeNote), w, 'hi'));
    for (const k of ['video', 'file']) {
      const m = settings.nye[k];
      if (!m) continue;
      lines.push(...wrap(`${k === 'video' ? 'Video' : 'Audio'}: ${m.name || m.id}`, w, 'hi'));
      lines.push(...flow([seg(m.start ? `Starts from ${fmtPos(m.at)} at midnight` : `${fmtPos(m.at)} lands on midnight`), btn('X', `cmd:NYE ${k.toUpperCase()} OFF`)], w));
    }
    lines.push(...flow([...(settings.nye.video || settings.nye.file ? [btn('ARM', 'cmd:NYE ARM')] : []), btn('REHEARSE', 'cmd:NYE TEST')], w));
    lines.push(...wrap('NYE VIDEO <link> 2:35 puts that moment of a video on midnight. Links from YouTube or X work; X videos are saved on this device. NYE FILE 2:35 uses a video or song from your phone; a song takes over if the video fails. NYE TIME 2:36 moves the moment. Add START to begin there at midnight instead. Arm it that evening and leave the clock open.', w, 'dim'));
    lines.push(blank());
  }
  lines.push(L(seg('World clocks', 'mid')));
  const wc = settings.worldClocks || [];
  if (!wc.length) lines.push(L(seg('None. WORLD ADD TOKYO', 'dim')));
  wc.forEach((c, i) => lines.push(...flow([seg(c.name.toUpperCase().padEnd(14), 'hi'), seg(worldTime(c.tz), 'hi'), seg(c.tz, 'dim'), btn('X', `cmd:WORLD REMOVE ${i + 1}`)], w)));
  lines.push(blank());
  lines.push(...flow([seg('Warn before timers end', 'dim'), ...[0, 5, 10, 15, 30].map(n => btn(n ? `${n} MIN` : 'OFF', `cmd:TIMER WARN ${n}`, (settings.timerWarn || 0) === n))], w));
  const ps = push.support();
  lines.push(...wrap(ps === 'ok'
    ? 'Reminders and timers are sent as notifications from the push server, so they arrive with EET closed. Timers also ring with the alarm tone while EET is open. Tap a reminder notification to snooze it.'
    : 'Push is not set up on this device, so reminders are unavailable and timers only ring while EET is open. Turn on push in SYS (on iPhone, from the Home Screen app).', w, 'dim'));
  return out(lines, { nye: nyeAt });
}

// ---------------------------------------------------------------- NEWS
const agoShort = ts => {
  const m = Math.round((Date.now() - ts) / 60e3);
  return m < 60 ? `${Math.max(1, m)}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};
export function newsItems(state) {
  const feeds = state.news?.feeds || [];
  const names = Object.fromEntries(settings.news.feeds.map(f => [f.url, f.name]));
  const all = [];
  for (const f of feeds) for (const it of f.items) all.push({ ...it, src: names[f.url] || f.title || 'Feed' });
  return all.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}
export function news(state, w) {
  const lines = [...head('Report EET-NEWS:', 'Headlines')];
  const on = settings.news.feeds.filter(f => f.on);
  if (!on.length) {
    lines.push(...wrap('No feeds turned on. Turn some on in SYS, or FEED ADD <url>.', w, 'mid'));
    return out(lines);
  }
  if (!state.news) return out([...lines, ...pending(state, 'news', 'Headlines', w)]);
  for (const f of state.news.feeds) if (f.error) lines.push(...wrap(`${settings.news.feeds.find(x => x.url === f.url)?.name || f.url}: ${f.error}`, w, 'dim'));
  const items = newsItems(state);
  if (!items.length) lines.push(L(seg('No headlines right now.', 'mid')));
  const srcW = Math.min(12, Math.max(...items.map(x => x.src.length), 2));
  for (const it of items.slice(0, 80)) {
    const pre = `${it.src.slice(0, srcW).padEnd(srcW)} ${(it.ts ? agoShort(it.ts) : '').padStart(3)}  `;
    const body = wrap(ascii(it.title), Math.max(10, w - pre.length));
    body.forEach((ln, i) => {
      const act = it.link ? `link:${it.link}` : undefined;
      lines.push([seg(i ? ' '.repeat(pre.length) : pre, 'dim'), ...ln.map(sg => ({ ...sg, c: i ? sg.c : 'hi', a: act }))]);
    });
  }
  lines.push(blank());
  lines.push(...wrap(`Updated ${state.updated.news ? ago(state.updated.news) : 'just now'}. Tap a headline to open it. Feeds: SYS, FEED ADD <url>, FEED REMOVE <n>.`, w, 'dim'));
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
    ['PUSH LIGHTNING 10|20|30', 'Lightning push distance (miles)'],
    ['RADAR N0B|N0S|MOSAIC', 'Radar product (site products use the nearest radar)'],
    ['NOWCAST', 'How often rain calls were right'],
    ['NOWCAST TEST 2024-05-06 9:00 PM', 'Old and new nowcast on a past storm'],
    ['SITE KGRK / SITE AUTO', 'Radar site for N0B and N0S'],
    ['RADAR 2024-05-06 9:00 PM', 'Replay archived radar; RADAR LIVE to return'],
    ['SAT VIS|IR|WV|OFF', 'GOES-East satellite under the radar'],
    ['BRIEF', 'Morning brief'],
    ['BRIEF ON|OFF|TEST', 'Morning brief push; TEST sends it now'],
    ['BRIEF TIME 7:55 AM', 'Time of the morning brief push'],
    ['CLOCK', 'Bedside clock'],
    ['CLOCK LINES', 'Choose and order what the clock shows'],
    ['WX, ALERT, DAY, SYS', 'Open a group of tabs'],
    ['ALARM 6:30 AM|ON|OFF|TEST', 'Wake alarm (rings while EET is open)'],
    ['ALARM TONE|DAYS|WEATHER', 'Tone, days, earlier for bad weather'],
    ['CHIME ON|OFF', 'Two beeps on the hour in clock mode'],
    ['REMIND 3:30 PM|20 MIN|TOMORROW 9 AM <text>', 'Push reminder'],
    ['REMIND DAILY|WEEKDAYS 8 AM <text>', 'Repeating reminder (also WEEKLY MON)'],
    ['TIMER 25 MIN|8 PM <label> [WARN 10]', 'Timer, with a warning before it ends'],
    ['HOLIDAYS ON / OFF', 'Holiday greetings and decorations on the clock'],
    ['HOLIDAY ADD 3/14 Pi Day', 'Your own holiday or birthday, every year'],
    ['NYE VIDEO <link> 2:35', 'That moment of a YouTube or X video at midnight on New Year\'s Eve'],
    ['NYE FILE 2:35', 'The same with a video or song from your phone'],
    ['NYE TIME 2:36', 'Move the moment'],
    ['NYE ARM / NYE TEST', 'Get it ready that evening; rehearse the last 30 seconds'],
    ['HOLIDAY TEST HALLOWEEN', 'Preview a holiday on the clock'],
    ['COUNTDOWN 1/8 <text>', 'Days until a date (clock ticker too)'],
    ['TIME', 'Reminders, timers and countdowns'],
    ['TIME <city>', 'Time there; WORLD ADD <city>, WORLD REMOVE n'],
    ['NOTE <text>, TODO <text>', 'Notes and to-dos (NOTES tab)'],
    ['NOTES CODE, NOTES RESTORE <code>', 'Backup code, and bringing notes back'],
    ['TUNE 15155', 'What is on a shortwave frequency now'],
    ['TUNE NOW, TUNE FIND <station>', 'Shortwave on the air; a station\'s times'],
    ['TUNE NAME <name>', 'Name or callsign online receivers ask for'],
    ['TUNE RX ADD <address> <name>', 'Your own online receiver for LISTEN; TUNE RX REMOVE n, RESET'],
    ['CLEAR DONE', 'Remove checked-off to-dos'],
    ['CALC 14*3.5, ANS', 'Calculator (+ - * / ^ % sqrt pi)'],
    ['CONVERT 30 km mi', 'Units; also 72F C, 5 ft 10 in cm'],
    ['PAY 23.5 h 15.25 [OT]', 'Hours x rate (OT: time and a half past 40)'],
    ['HOURS 8:55 AM 5:30 PM [BREAK 30]', 'Time between two clock times'],
    ['TIP 42.80 20% [SPLIT 3]', 'Tip and split'],
    ['WORK', 'Work schedule; SHIFT MON 9-5, SHIFT TUE OFF'],
    ['RIDE', 'Ride window, limits, routes'],
    ['ROUTE SAVE|END|REMOVE <name>', 'Route ends from the current location'],
    ['LEAVE|RETURN WEEKDAYS 7:40 AM <route>', 'Trip check, pushes only if bad'],
    ['NEWS', 'Headlines; FEED ADD <url>, FEEDS'],
    ['AMBIENT ON|OFF|VOL 1-5', 'Night ambience in clock mode'],
    ['AMBIENT INSIDE|OUTSIDE', 'Hear it from indoors or out'],
    ['UPDATE', 'Fetch the newest version and reload'],
    ['DRONE ON|OFF|VOL 1-5|NEXT', 'Sleep systems under the night ambience'],
    ['SLEEP 30|60|90|OFF', 'Fade all clock sound after a while'],
    ['AMBIENT MIX ON|OFF', 'Play under other audio (silent switch mutes)'],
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
