// Panel renderers. Each returns an HTML string for #panel-text from the app state.

import { esc, fmtTime, fmtDayTime, fmtHour, ago, dir16 } from './util.js';
import { iconHTML, tempChart, precipBars, compassHTML } from './ascii.js';
import { fmtTempC, fmtFcTemp, fmtSpeed, fmtPressure, fmtDistance, fmtWindText, fmtPct, speedNum } from './units.js';
import { settings } from './store.js';
import { CAT_ORDER } from './api.js';

const head = (code, title) => `<div class="form-head">${esc(code)}<br>${esc(title)}</div>`;

function status(state, key, label) {
  const err = state.errors[key];
  if (err && !state[key]) return `<div class="err">${esc(label)} unavailable: ${esc(err)}. Retrying.</div>`;
  if (!state[key]) return `<div class="mid">Retrieving ${esc(label.toLowerCase())}...</div>`;
  return '';
}

function needLoc(state) {
  if (state.loc) return '';
  return `${head('Form EET-LOC-0:', 'No Location Set')}
    <div>Open the LOC tab or type <span class="hi">LOC</span> followed by a city or ZIP code.</div>
    <div class="btns"><button class="btn" data-cmd="LOC GPS" type="button">Use device location</button>
    <button class="btn" data-cmd="LOC" type="button">Search</button></div>`;
}

// ---------------------------------------------------------------- NOW
export function now(state) {
  if (!state.loc) return needLoc(state);
  const o = state.obs;
  const pending = status(state, 'obs', 'Observation');
  if (!o) return head('Report EET-OBS:', 'Current Conditions') + pending;
  const p = o.p;
  const isDay = !/\/night\//.test(p.icon || '');
  const feels = p.heatIndex?.value != null ? p.heatIndex : p.windChill?.value != null ? p.windChill : null;
  const gust = speedNum(p.windGust);
  const wdir = dir16(p.windDirection?.value);
  const calm = p.windSpeed?.value === 0;
  const wind = calm ? 'Calm' : `${wdir} ${fmtSpeed(p.windSpeed)}`;
  const next = state.fc?.periods?.[0];
  return `${head(`Report EET-OBS-${o.station.id}:`, 'Current Conditions')}
    <div class="row">
      ${iconHTML(p.textDescription, isDay)}
      <div><div class="big">${esc(fmtTempC(p.temperature))}</div><div>${esc(p.textDescription || 'No description')}</div></div>
    </div>
    <div class="blank"></div>
    <div class="row">
      <div class="kv">
        <span>Temperature</span><span>${esc(fmtTempC(p.temperature))}</span>
        <span>Feels like</span><span>${esc(feels ? fmtTempC(feels) : fmtTempC(p.temperature))}</span>
        <span>Dew point</span><span>${esc(fmtTempC(p.dewpoint))}</span>
        <span>Humidity</span><span>${esc(fmtPct(p.relativeHumidity))}</span>
        <span>Wind</span><span>${esc(wind)}${gust ? `, gusts ${gust}` : ''}</span>
        <span>Pressure</span><span>${esc(fmtPressure(p.barometricPressure?.value != null ? p.barometricPressure : p.seaLevelPressure))}</span>
        <span>Visibility</span><span>${esc(fmtDistance(p.visibility))}</span>
      </div>
      ${compassHTML(calm ? null : p.windDirection?.value)}
    </div>
    <div class="blank"></div>
    <div class="mid">Station ${esc(o.station.id)}, ${esc(o.station.name)}</div>
    <div class="dim">Observed ${esc(fmtTime(p.timestamp, true))} (${esc(ago(p.timestamp))})</div>
    ${next ? `<div class="blank"></div><div><span class="mid">${esc(next.name)}:</span> ${esc(next.detailedForecast)}</div>` : ''}
    ${state.alerts?.length ? `<div class="blank"></div><button class="btn" data-cmd="ALERTS" type="button">${state.alerts.length} active alert${state.alerts.length > 1 ? 's' : ''}</button>` : ''}`;
}

// ---------------------------------------------------------------- HOURLY
export function hourly(state) {
  if (!state.loc) return needLoc(state);
  const h = state.hourly;
  const hd = head(`Report EET-HRL-${state.meta?.office || ''}:`, 'Hourly Forecast');
  if (!h) return hd + status(state, 'hourly', 'Hourly forecast');
  const periods = h.periods.filter(p => new Date(p.endTime) > Date.now()).slice(0, 24);
  if (!periods.length) return hd + '<div class="mid">No hourly periods in forecast.</div>';
  const temps = periods.map(p => (p.temperatureUnit === 'C' ? p.temperature * 9 / 5 + 32 : p.temperature));
  const pops = periods.map(p => p.probabilityOfPrecipitation?.value ?? 0);
  const ch = tempChart(temps, 6);
  const axis = periods.map((p, i) => (i % 6 === 0 ? '|' : ' ')).join('');
  const labels = (() => {
    let s = '';
    periods.forEach((p, i) => {
      if (i % 6 === 0) {
        const t = fmtHour(p.startTime);
        s = s.padEnd(i, ' ') + t;
      }
    });
    return s;
  })();
  const hiLbl = fmtTempF(ch.hi), loLbl = fmtTempF(ch.lo);
  const pad = Math.max(hiLbl.length, loLbl.length, 4) + 1;
  const chart = ch.lines.map((l, i) => (i === 0 ? hiLbl : i === ch.lines.length - 1 ? loLbl : '').padStart(pad - 1) + ' ' + l).join('\n');
  const popLine = 'Rain'.padStart(pad - 1) + ' ' + precipBars(pops);
  const rows = periods.map(p => `<tr>
      <td>${esc(fmtHour(p.startTime))}</td>
      <td class="hi">${esc(fmtFcTemp(p.temperature, p.temperatureUnit, false))}</td>
      <td>${esc(p.probabilityOfPrecipitation?.value ?? 0)}%</td>
      <td class="opt">${esc(p.windDirection || '')} ${esc(fmtWindText(p.windSpeed))}</td>
      <td class="w">${esc(p.shortForecast)}</td></tr>`).join('');
  return `${hd}
    <pre class="chart">${esc(chart)}\n${esc(' '.repeat(pad) + axis)}\n${esc(' '.repeat(pad) + labels)}\n\n${esc(popLine)}</pre>
    <div class="blank"></div>
    <table class="t"><tr><th>Time</th><th>Temp</th><th>Rain</th><th class="opt">Wind</th><th>Sky</th></tr>${rows}</table>
    <div class="blank"></div><div class="dim">Forecast updated ${esc(fmtDayTime(h.updated))}</div>`;
}

function fmtTempF(f) {
  return fmtFcTemp(Math.round(f), 'F', false);
}

// ---------------------------------------------------------------- 7-DAY
export function week(state) {
  if (!state.loc) return needLoc(state);
  const f = state.fc;
  const hd = head(`Report EET-FCST-${state.meta?.office || ''}:`, 'Seven-Day Forecast');
  if (!f) return hd + status(state, 'fc', 'Forecast');
  const items = f.periods.map(p => `
    <details class="per">
      <summary><span class="pn ${p.isDaytime ? '' : 'mid'}">${esc(p.name)}</span><span class="pt hi">${esc(fmtFcTemp(p.temperature, p.temperatureUnit, false))}</span><span class="pp">${esc(p.probabilityOfPrecipitation?.value ?? 0)}%</span><span class="ps">${esc(p.shortForecast)}</span></summary>
      <div class="det">${iconHTML(p.shortForecast, p.isDaytime)}<div class="wrap">${esc(fmtWindTextIn(p.detailedForecast))}</div></div>
    </details>`).join('');
  return `${hd}${items}
    <div class="blank"></div><div class="dim">Forecast updated ${esc(fmtDayTime(f.updated))}. Tap a period for detail.</div>`;
}

// convert "X to Y mph" and "around N degrees"-style numbers only for wind in metric mode
function fmtWindTextIn(s) {
  if (settings.units !== 'metric') return s;
  return s.replace(/(\d+)( to (\d+))? mph/g, m => fmtWindText(m));
}

// ---------------------------------------------------------------- ALERTS
export function alerts(state) {
  if (!state.loc) return needLoc(state);
  const hd = head(`Bulletin EET-WWA-${state.meta?.zone || ''}:`, 'Watches, Warnings and Advisories');
  if (!state.alerts) return hd + status(state, 'alerts', 'Alerts');
  const checked = state.updated.alerts ? `<div class="dim">Checked ${esc(fmtTime(new Date(state.updated.alerts).toISOString(), true))}. Checks every 60 seconds while this page is open.</div>` : '';
  if (!state.alerts.length) return `${hd}<div>No active alerts for this location.</div><div class="blank"></div>${checked}`;
  const items = state.alerts.map(a => `
    <details ${/Warning$/.test(a.event) ? 'open' : ''}>
      <summary><span class="${/Warning$/.test(a.event) ? 'hi' : ''}">${esc(a.event)}</span> <span class="dim">until ${esc(fmtDayTime(a.ends || a.expires))}</span></summary>
      <div class="det">
        <div>${esc(a.headline || '')}</div>
        <div class="dim">${esc(a.senderName || '')}. Severity ${esc(a.severity)}, urgency ${esc(a.urgency)}, certainty ${esc(a.certainty)}.</div>
        <div class="blank"></div>
        <div class="wrap">${esc(a.description || '')}</div>
        ${a.instruction ? `<div class="blank"></div><div class="wrap hi">${esc(a.instruction)}</div>` : ''}
        <div class="blank"></div><div class="dim wrap">Areas: ${esc(a.areaDesc || '')}</div>
      </div>
    </details>`).join('');
  return `${hd}${items}<div class="blank"></div>${checked}`;
}

// ---------------------------------------------------------------- AFD
export function afd(state) {
  if (!state.loc) return needLoc(state);
  const d = state.afd;
  const hd = head(`Document AFD-${state.meta?.office || ''}:`, 'Area Forecast Discussion');
  if (!d) return hd + status(state, 'afd', 'Discussion');
  const lines = d.text.replace(/\r/g, '').replace(/^\s+/, '').split('\n');
  const sections = [];
  const body = lines.map((ln, i) => {
    const m = /^\.([A-Z][A-Z0-9 /&-]+?)\.\.\./.exec(ln);
    if (m) {
      sections.push({ i, name: m[1].replace(/\s*\/.*$/, '').trim() });
      return `<span id="afd-${i}" class="hi">${esc(ln)}</span>`;
    }
    if (/^&&\s*$/.test(ln) || /^\$\$/.test(ln)) return `<span class="dim">${esc(ln)}</span>`;
    return esc(ln);
  }).join('\n');
  const nav = sections.length
    ? `<div class="btns">${sections.map(s => `<button class="btn" type="button" data-jump="afd-${s.i}">${esc(titleCase(s.name))}</button>`).join('')}</div><div class="blank"></div>`
    : '';
  return `${hd}<div class="dim">Issued ${esc(fmtDayTime(d.issued))}</div><div class="blank"></div>${nav}<pre class="wrap">${body}</pre>`;
}

function titleCase(s) {
  return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/\bAnd\b/g, 'and');
}

// ---------------------------------------------------------------- SPC
const CAT_NAME = { TSTM: 'General thunderstorms', MRGL: 'Marginal risk', SLGT: 'Slight risk', ENH: 'Enhanced risk', MDT: 'Moderate risk', HIGH: 'High risk' };

export function spc(state) {
  if (!state.loc) return needLoc(state);
  const s = state.spc;
  const hd = head('Report EET-SPC:', 'Convective Outlook');
  if (!s) return hd + status(state, 'spc', 'Outlook');
  const ladder = cat => `<span class="ladder">${CAT_ORDER.map(c => `<span class="${c === cat ? 'at' : ''}">${c}</span>`).join('')}</span>`;
  const rows = s.days.map(d => `<div>Day ${d.day}  ${ladder(d.cat)}</div>
      <div class="mid">       ${esc(d.cat ? CAT_NAME[d.cat] : 'No severe thunderstorm areas at this location')}</div><div class="blank"></div>`).join('');
  const probs = s.probs
    ? `<div class="kv"><span>Tornado</span><span>${esc(s.probs.tornado || 'Under 2%')}</span><span>Wind</span><span>${esc(s.probs.wind || 'Under 5%')}</span><span>Hail</span><span>${esc(s.probs.hail || 'Under 5%')}</span></div>
       <div class="dim">Day 1 probability of each hazard within 25 miles of this point.</div>`
    : '<div class="dim">Hazard probabilities unavailable from the fallback source.</div>';
  return `${hd}${rows}${probs}<div class="blank"></div>
    <div class="dim">Storm Prediction Center outlooks via ${esc(s.source)}. Full outlook text at <a href="https://www.spc.noaa.gov/products/outlook/" target="_blank" rel="noopener">spc.noaa.gov</a>.</div>`;
}

// ---------------------------------------------------------------- LOC
export function loc(state) {
  const cur = state.loc
    ? `<div class="kv"><span>Current</span><span class="hi">${esc(state.loc.name)}</span>
       <span>Coordinates</span><span>${state.loc.lat.toFixed(4)}, ${state.loc.lon.toFixed(4)}</span>
       ${state.meta ? `<span>NWS office</span><span>${esc(state.meta.office)}</span><span>Zone</span><span>${esc(state.meta.zone)}</span>` : ''}</div>`
    : '<div>No location set.</div>';
  const favs = state.favs.length
    ? `<table class="t">${state.favs.map((f, i) => `<tr><td class="mid">${i + 1}</td><td class="w">${esc(f.name)}</td>
        <td><button class="btn" type="button" data-cmd="FAV ${i + 1}">Select</button></td>
        <td><button class="btn" type="button" data-cmd="FAV DEL ${i + 1}">Delete</button></td></tr>`).join('')}</table>`
    : '<div class="mid">No saved locations.</div>';
  const results = state.search
    ? state.search.error
      ? `<div class="err">${esc(state.search.error)}</div>`
      : state.search.busy
        ? '<div class="mid">Searching...</div>'
        : state.search.results.length
          ? `<table class="t">${state.search.results.map((r, i) => `<tr><td class="mid">${i + 1}</td><td class="w">${esc(r.name)} <span class="dim">${esc(r.detail)}</span></td>
              <td><button class="btn" type="button" data-pick="${i}">Use</button></td></tr>`).join('')}</table>`
          : '<div class="mid">No matches in the United States.</div>'
    : '';
  return `${head('Form EET-LOC-1:', 'Location')}
    ${cur}
    <div class="blank"></div>
    <div class="btns">
      <button class="btn" type="button" data-cmd="LOC GPS">Use device location</button>
      ${state.loc ? '<button class="btn" type="button" data-cmd="LOC SAVE">Save to favorites</button>' : ''}
    </div>
    <div class="blank"></div>
    <div class="mid">Search by city or ZIP code</div>
    <form id="loc-search" class="btns"><input class="field" id="loc-q" type="text" enterkeyhint="search" placeholder="Cedar Park, TX" style="flex:1;font-size:16px" value="${esc(state.search?.q || '')}"><button class="btn" type="submit">Search</button></form>
    ${results}
    <div class="blank"></div>
    <div class="mid">Favorites</div>
    ${favs}`;
}

// ---------------------------------------------------------------- SYS
export function sys() {
  const t = (k, v, label) => `<button class="btn ${settings[k] === v ? 'on' : ''}" type="button" data-set="${k}=${v}">${label}</button>`;
  return `${head('Form EET-SYS-1:', 'Terminal Settings')}
    <div class="mid">Units</div><div class="btns">${t('units', 'us', 'US')}${t('units', 'metric', 'Metric')}</div>
    <div class="mid">CRT effects</div><div class="btns">${t('crt', true, 'On')}${t('crt', false, 'Off')}</div>
    <div class="mid">Sound</div><div class="btns">${t('sound', true, 'On')}${t('sound', false, 'Off')}
      <button class="btn" type="button" data-cmd="TEST ALARM">Test warning alarm</button></div>
    <div class="mid">Radar color</div><div class="btns">${t('radarTint', 'amber', 'Amber')}${t('radarTint', 'true', 'Radar colors')}</div>
    <div class="blank"></div>
    <div class="dim wrap">Warnings sound an alarm and take over the screen while this page is open. On iPhone, sound needs one tap on the page first, and the ring/silent switch mutes it.

Data: National Weather Service (api.weather.gov), Storm Prediction Center, Iowa Environmental Mesonet radar, Open-Meteo geocoding. Not an official warning source; keep a weather radio or phone alerts on.

Fan project, not affiliated with Valve. Source on <a href="https://github.com/oilasse/eet" target="_blank" rel="noopener">GitHub</a>.</div>`;
}

export function help() {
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
    ['TEST ALARM', 'Play the warning alarm'],
    ['REFRESH', 'Reload all data now'],
    ['CLEAR', 'Clear the command log'],
  ];
  return `${head('Document EET-HELP:', 'Commands')}
    <table class="t">${cmds.map(([c, d]) => `<tr><td class="hi">${esc(c)}</td><td class="w">${esc(d)}</td></tr>`).join('')}</table>`;
}

// ---------------------------------------------------------------- side column
export function side(state) {
  if (!state.loc) return '<span class="sh">No location</span>';
  const L = [];
  L.push(`<span class="sh">${esc(state.loc.name)}</span>`);
  if (state.meta) L.push(`Office ${esc(state.meta.office)}`, `Zone ${esc(state.meta.zone)}`);
  if (state.obs) L.push(`Station ${esc(state.obs.station.id)}`);
  L.push('');
  L.push(`Alerts ${state.alerts ? state.alerts.length : '--'}`);
  for (const a of (state.alerts || []).slice(0, 4)) L.push(`<span class="sh">${esc(a.event)}</span>`);
  const d1 = state.spc?.days?.[0];
  L.push(`SPC day 1 ${d1 ? d1.cat || 'none' : '--'}`);
  L.push('');
  for (const p of (state.fc?.periods || []).slice(0, 8)) {
    L.push(`${esc(p.name)} ${esc(fmtFcTemp(p.temperature, p.temperatureUnit, false))}`);
  }
  if (state.updated.obs) {
    L.push('');
    L.push(`Updated ${esc(fmtTime(new Date(state.updated.obs).toISOString()))}`);
  }
  return L.join('\n');
}
