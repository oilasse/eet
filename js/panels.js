// Panel renderers. Each takes (state, w) and returns {lines, anchors}, where lines are
// arrays of segments no wider than w, and anchors maps names to line indexes for jumps.

import { fmtTime, fmtDayTime, fmtHour, ago, dir16 } from './util.js?v=202612131302';
import { seg, L, blank, wrap, kv, btn, flow, table, ascii, len } from './text.js?v=202612131302';
import { icon, ICON_W, bigText, tempChart, precipBars, compass } from './ascii.js?v=202612131302';
import { fmtTempC, fmtFcTemp, fmtSpeed, fmtPressure, fmtDistance, fmtWindText, fmtPct, speedNum } from './units.js?v=202612131302';
import { settings } from './store.js?v=202612131302';
import { CAT_ORDER } from './api.js?v=202612131302';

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
  const ch = tempChart(temps, 6);
  const hiL = fmtFcTemp(Math.round(ch.hi), 'F'), loL = fmtFcTemp(Math.round(ch.lo), 'F');
  const pad = Math.max(hiL.length, loL.length, 4) + 1;
  ch.lines.forEach((l, i) => {
    const label = (i === 0 ? hiL : i === ch.lines.length - 1 ? loL : '').padStart(pad - 1) + ' ';
    lines.push([seg(label, 'mid'), seg(l, 'hi')]);
  });
  let axis = '', labels = '';
  periods.forEach((p, i) => {
    axis += i % 6 === 0 ? '|' : '-';
    if (i % 6 === 0) labels = labels.padEnd(i) + fmtHour(p.startTime);
  });
  lines.push([seg(' '.repeat(pad)), seg(axis, 'line')]);
  lines.push([seg(' '.repeat(pad)), seg(labels, 'mid')]);
  lines.push(blank());
  lines.push([seg('Rain'.padStart(pad - 1) + ' ', 'mid'), seg(precipBars(periods.map(p => p.probabilityOfPrecipitation?.value ?? 0)), 'hi')]);
  lines.push(...wrap('_ 0%  . 1-20  - 21-40  = 41-60  # 61+', w, 'dim').map(l => [seg(' '.repeat(Math.min(pad, 6))), ...l]));
  lines.push(blank());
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

// ---------------------------------------------------------------- ALERTS
export function alerts(state, w) {
  if (!state.loc) return needLoc(w);
  const lines = [...head(`Bulletin EET-WWA-${state.meta?.zone || ''}:`, 'Watches, Warnings and Advisories')];
  if (!state.alerts) return out([...lines, ...pending(state, 'alerts', 'Alerts', w)]);
  const checked = state.updated.alerts
    ? wrap(`Checked ${fmtTime(new Date(state.updated.alerts).toISOString(), true)}. Checks every 60 seconds while this page is open.`, w, 'dim')
    : [];
  if (!state.alerts.length) return out([...lines, ...wrap('No active alerts for this location.', w), blank(), ...checked]);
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
  lines.push(...checked);
  return out(lines);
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
    ...(state.loc ? [btn('SAVE TO FAVORITES', 'cmd:LOC SAVE')] : []),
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
  lines.push(L(seg('Favorites', 'mid')));
  if (!state.favs.length) lines.push(...wrap('No saved locations.', w, 'dim'));
  else {
    state.favs.forEach((f, i) => {
      lines.push(...wrap(`${i + 1}  ${f.name}`, w));
      lines.push([seg('   '), btn('SELECT', `cmd:FAV ${i + 1}`), seg(' '), btn('DELETE', `cmd:FAV DEL ${i + 1}`)]);
    });
  }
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
  row('Standard radar color', [t('radarTint', 'amber', 'AMBER'), t('radarTint', 'true', 'RADAR COLORS')]);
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
    ['RADAR', 'Radar map'],
    ['ALERTS', 'Active watches, warnings, advisories'],
    ['AFD', 'Area forecast discussion'],
    ['SPC', 'Convective outlook'],
    ['LOC <city or ZIP>', 'Search for a location'],
    ['LOC GPS', 'Use device location'],
    ['LOC SAVE [name]', 'Save current location'],
    ['FAV <n>', 'Switch to favorite n'],
    ['FAV DEL <n>', 'Delete favorite n'],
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
  const d1 = state.spc?.days?.[0];
  add(`SPC day 1 ${d1 ? d1.cat || 'none' : '--'}`);
  add('');
  for (const p of (state.fc?.periods || []).slice(0, 10)) add(`${p.name} ${fmtFcTemp(p.temperature, p.temperatureUnit)}`);
  if (state.updated.obs) { add(''); add(`Updated ${fmtTime(new Date(state.updated.obs).toISOString())}`); }
  return ls;
}
