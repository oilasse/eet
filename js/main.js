import { $, esc, setTimeZone, clockNow } from './util.js';
import { load, save, settings, saveSettings } from './store.js';
import * as api from './api.js';
import * as P from './panels.js';
import * as audio from './audio.js';
import { pressureNum, fmtTempC } from './units.js';
import { initRadar, radarVisible, setRadarCenter, refreshRadar, setWarnings, applyTint } from './radar.js';

// ------------------------------------------------------------------ state
const state = {
  loc: load('loc', null),          // {name, lat, lon}
  favs: load('favs', []),
  meta: null,                      // NWS point metadata
  stations: null,
  obs: null, fc: null, hourly: null, alerts: null, areaAlerts: null, afd: null, spc: null,
  errors: {}, updated: {},
  panel: 'now',
  search: null,
};
let ack = load('ack', {});         // alert id -> time acknowledged
let seen = load('seen', {});       // alert id -> time first seen (for watch chimes)
let locToken = 0;

const TABS = [
  ['now', 'Now'], ['hourly', 'Hourly'], ['week', '7-Day'], ['radar', 'Radar'],
  ['alerts', 'Alerts'], ['afd', 'Discussion'], ['spc', 'SPC'], ['loc', 'Loc'], ['sys', 'Sys'],
];

// refresh intervals (ms)
const EVERY = { alerts: 60e3, obs: 300e3, fc: 600e3, hourly: 600e3, afd: 900e3, spc: 900e3, areaAlerts: 60e3, radar: 300e3 };

// ------------------------------------------------------------------ log
const logLines = [];
function log(msg) {
  logLines.push(`${clockNow()}  ${msg}`);
  while (logLines.length > 3) logLines.shift();
  $('#log').innerHTML = logLines.map(l => `<div>${esc(l)}</div>`).join('');
}

// ------------------------------------------------------------------ rendering
function renderTabs() {
  const n = state.alerts?.length || 0;
  $('#tabs').innerHTML = TABS.map(([id, label]) => {
    const badge = id === 'alerts' && n ? ` <span class="badge">${n}</span>` : '';
    return `<button type="button" data-tab="${id}" aria-current="${state.panel === id}">${label}${badge}</button>`;
  }).join('');
}

function render() {
  renderTabs();
  const isRadar = state.panel === 'radar';
  $('#map-wrap').hidden = !isRadar;
  $('#panel-text').hidden = isRadar;
  if (isRadar) {
    initRadar($('#map'), $('#map-ctl'), $('#map-head'));
    if (state.loc) setRadarCenterOnce();
    radarVisible();
    setWarnings([...(state.areaAlerts || []), ...(state.alerts || [])]);
  } else {
    const fn = { now: P.now, hourly: P.hourly, week: P.week, alerts: P.alerts, afd: P.afd, spc: P.spc, loc: P.loc, sys: P.sys, help: P.help }[state.panel] || P.now;
    const el = $('#panel-text');
    const keepScroll = el.dataset.panel === state.panel ? el.scrollTop : 0;
    // keep open <details> open across refreshes
    const open = [...el.querySelectorAll('details')].map(d => d.open);
    el.innerHTML = fn(state);
    if (el.dataset.panel === state.panel) el.querySelectorAll('details').forEach((d, i) => { if (open[i] != null) d.open = open[i]; });
    el.dataset.panel = state.panel;
    el.scrollTop = keepScroll;
  }
  $('#side').innerHTML = P.side(state);
  $('#loc-line').textContent = state.loc ? state.loc.name : 'No location set';
  renderNums();
  document.body.classList.toggle('crt', !!settings.crt);
}

let centeredFor = null;
function setRadarCenterOnce() {
  const key = `${state.loc.lat},${state.loc.lon}`;
  if (centeredFor === key) return;
  centeredFor = key;
  setRadarCenter(state.loc.lat, state.loc.lon, state.loc.name);
}

function show(panel) {
  state.panel = panel;
  render();
  if (panel === 'radar') tick();
}

// ------------------------------------------------------------------ widgets
function renderNums() {
  const p = state.obs?.p;
  $('#n1').textContent = p ? fmtTempC(p.temperature, false) : '--';
  $('#n2').textContent = p ? pressureNum(p.barometricPressure?.value != null ? p.barometricPressure : p.seaLevelPressure) : '--';
  $('#n3').textContent = p && p.relativeHumidity?.value != null ? Math.round(p.relativeHumidity.value) : '--';
}

// Dot matrix: 24 columns, one per hour ahead, lit to the chance of rain.
// Without data it shows a scattered idle pattern.
const matrix = $('#w-matrix canvas');
const mctx = matrix.getContext('2d');
const COLS = 24, ROWS = 10;
let idle = Array.from({ length: COLS }, () => Math.random());
function drawMatrix() {
  const w = matrix.width, h = matrix.height;
  mctx.clearRect(0, 0, w, h);
  const cw = w / COLS, rh = h / ROWS;
  const hp = state.hourly?.periods?.filter(p => new Date(p.endTime) > Date.now()).slice(0, COLS);
  for (let c = 0; c < COLS; c++) {
    let lit;
    if (hp && hp[c]) lit = Math.round(((hp[c].probabilityOfPrecipitation?.value ?? 0) / 100) * ROWS);
    else lit = Math.round(idle[c] * ROWS * 0.8);
    for (let r = 0; r < ROWS; r++) {
      const on = ROWS - r <= lit;
      const flick = Math.random() < 0.03;
      mctx.fillStyle = on ? (flick ? '#9a7a2c' : '#d9b350') : (flick ? '#7a5a22' : '#4d3510');
      mctx.fillRect(c * cw + cw * 0.2, r * rh + rh * 0.35, cw * 0.6, Math.max(2, rh * 0.3));
    }
  }
  if (!hp && Math.random() < 0.2) idle[(Math.random() * COLS) | 0] = Math.random();
}
setInterval(drawMatrix, 250);

// ------------------------------------------------------------------ data loading
function fail(key, e) {
  state.errors[key] = e?.status === 404 ? 'not found' : (e?.message || 'error');
}

async function loadMeta() {
  const token = locToken;
  try {
    const meta = await api.getPoint(state.loc.lat, state.loc.lon);
    if (token !== locToken) return false;
    state.meta = meta;
    setTimeZone(meta.timeZone);
    delete state.errors.meta;
    return true;
  } catch (e) {
    if (token !== locToken) return false;
    state.errors.meta = e?.status === 404 ? 'outside NWS coverage' : e.message;
    log(e?.status === 404 ? 'Location is outside National Weather Service coverage.' : `NWS point lookup failed: ${e.message}`);
    for (const k of ['obs', 'fc', 'hourly', 'alerts', 'afd', 'spc']) state.errors[k] = state.errors.meta;
    render();
    return false;
  }
}

const jobs = {
  async obs() {
    if (!state.stations) state.stations = await api.getStations(state.meta.stationsUrl);
    state.obs = await api.getObservation(state.stations);
  },
  async fc() { state.fc = await api.getForecast(state.meta.forecastUrl); },
  async hourly() { state.hourly = await api.getForecast(state.meta.hourlyUrl); },
  async alerts() { state.alerts = await api.getAlertsPoint(state.loc.lat, state.loc.lon); processAlerts(); },
  async afd() { state.afd = await api.getAFD(state.meta.office); },
  async spc() { state.spc = await api.getSPC(state.loc.lat, state.loc.lon); },
  async areaAlerts() {
    if (state.meta?.state || state.meta?.city) {
      state.areaAlerts = state.meta.state ? await api.getAlertsArea(state.meta.state) : [];
      setWarnings([...(state.areaAlerts || []), ...(state.alerts || [])]);
    }
  },
  async radar() { refreshRadar(); },
};

const inflight = {};
async function run(key) {
  if (inflight[key]) return;
  inflight[key] = true;
  const token = locToken;
  try {
    await jobs[key]();
    if (token !== locToken) return;
    delete state.errors[key];
  } catch (e) {
    if (token !== locToken) return;
    fail(key, e);
  } finally {
    inflight[key] = false;
    if (token === locToken) {
      state.updated[key] = Date.now();
      render();
    }
  }
}

let metaPromise = null;
async function tick(force = false) {
  if (!state.loc) return;
  if (!state.meta) {
    if (!metaPromise) metaPromise = loadMeta().finally(() => { metaPromise = null; });
    if (!(await metaPromise)) return;
  }
  const now = Date.now();
  let obsRan = false;
  for (const key of Object.keys(EVERY)) {
    if ((key === 'areaAlerts' || key === 'radar') && state.panel !== 'radar') continue;
    const last = state.updated[key] || 0;
    const wait = state.errors[key] ? Math.min(EVERY[key], 60e3) : EVERY[key];
    if (force || now - last >= wait) { run(key); if (key === 'obs') obsRan = true; }
  }
  if (obsRan && !force) audio.refreshTick();
}

function setLocation(loc, announce = true) {
  locToken++;
  state.loc = loc;
  save('loc', loc);
  Object.assign(state, { meta: null, stations: null, obs: null, fc: null, hourly: null, alerts: null, areaAlerts: null, afd: null, spc: null, errors: {}, updated: {} });
  centeredFor = null;
  if (announce) log(`Location set: ${loc.name}`);
  render();
  tick(true);
}

// ------------------------------------------------------------------ alerts and takeover
function processAlerts() {
  const now = Date.now();
  // prune bookkeeping older than two days
  for (const m of [ack, seen]) for (const k of Object.keys(m)) if (now - m[k] > 172800e3) delete m[k];
  const pending = [];
  for (const a of state.alerts) {
    if (a.messageType === 'Cancel') continue;
    const refs = (a.references || []).map(r => r.identifier || r['@id']);
    const isWarning = /Warning$/.test(a.event || '');
    const acked = ack[a.id] || refs.some(r => ack[r]);
    if (isWarning && !acked) pending.push(a);
    if (!seen[a.id]) {
      const continuation = refs.some(r => seen[r]);
      seen[a.id] = now;
      if (!continuation && !isWarning) {
        log(`${a.event} in effect until ${new Date(a.ends || a.expires).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
        if (/Watch$/.test(a.event || '')) audio.watchChime();
      }
    }
  }
  save('seen', seen);
  save('ack', ack);
  showTakeover(pending);
}

let takeoverAlerts = [];
function showTakeover(list) {
  takeoverAlerts = list;
  const el = $('#takeover');
  if (!list.length) {
    el.hidden = true;
    audio.stopAlarm();
    document.title = 'Exterior Environment Terminal';
    return;
  }
  const a = list[0];
  const more = list.length > 1 ? `<div class="sep"></div><div>${list.length - 1} more warning${list.length > 2 ? 's' : ''} for this location: ${esc(list.slice(1).map(x => x.event).join(', '))}</div>` : '';
  $('#to-body').innerHTML = `
    <div class="ev" id="to-event">${esc(a.event)}</div>
    <div class="mid">${esc(a.senderName || 'National Weather Service')}</div>
    <div>Until ${esc(new Date(a.ends || a.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }))}</div>
    <div class="sep"></div>
    <div class="wrap">${esc(a.headline || '')}</div>
    ${a.instruction ? `<div class="sep"></div><div class="wrap hi">${esc(a.instruction)}</div>` : ''}
    <div class="sep"></div>
    <div class="wrap mid">${esc(a.description || '')}</div>
    ${more}`;
  $('#to-ack').textContent = list.length > 1 ? 'Acknowledge all' : 'Acknowledge';
  const wasHidden = el.hidden;
  el.hidden = false;
  document.title = `${a.event.toUpperCase()} | EET`;
  if (wasHidden) { log(`${a.event} issued for this location`); $('#to-ack').focus(); }
  audio.startAlarm();
}

$('#to-ack').addEventListener('click', () => {
  const now = Date.now();
  for (const a of takeoverAlerts) {
    ack[a.id] = now;
    for (const r of a.references || []) ack[r.identifier || r['@id']] = now;
  }
  save('ack', ack);
  log('Warning acknowledged');
  showTakeover([]);
  if (state.panel !== 'alerts') show('alerts');
});

// ------------------------------------------------------------------ location actions
async function search(q) {
  state.panel = 'loc';
  state.search = { q, busy: true, results: [] };
  render();
  try {
    const results = await api.geocode(q);
    state.search = { q, results };
    log(`${results.length} match${results.length === 1 ? '' : 'es'} for "${q}"`);
  } catch (e) {
    state.search = { q, error: `Search failed: ${e.message}`, results: [] };
  }
  render();
}

async function useGPS() {
  log('Requesting device location...');
  try {
    const { lat, lon } = await api.deviceLocation();
    const loc = { name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon };
    setLocation(loc, false);
    // name the place from NWS metadata once it arrives
    const wait = setInterval(() => {
      if (state.loc !== loc) return clearInterval(wait);
      if (state.meta) {
        clearInterval(wait);
        if (state.meta.city) {
          loc.name = `Near ${state.meta.city}, ${state.meta.state}`;
          save('loc', loc);
          render();
        }
        log(`Location set: ${loc.name}`);
      }
      if (state.errors.meta) clearInterval(wait);
    }, 300);
    if (state.panel === 'loc') show('now');
  } catch (e) {
    log(e.message);
  }
}

function saveFav(name) {
  if (!state.loc) return log('No location to save.');
  const f = { name: name || state.loc.name, lat: state.loc.lat, lon: state.loc.lon };
  if (state.favs.some(x => Math.abs(x.lat - f.lat) < 1e-4 && Math.abs(x.lon - f.lon) < 1e-4)) return log('Already in favorites.');
  state.favs.push(f);
  save('favs', state.favs);
  log(`Saved favorite ${state.favs.length}: ${f.name}`);
  render();
}

// ------------------------------------------------------------------ commands
const PANEL_CMDS = { NOW: 'now', HOURLY: 'hourly', FORECAST: 'week', '7DAY': 'week', '7-DAY': 'week', WEEK: 'week', RADAR: 'radar', ALERTS: 'alerts', AFD: 'afd', DISCUSSION: 'afd', SPC: 'spc', LOC: 'loc', SYS: 'sys', SETTINGS: 'sys', HELP: 'help', '?': 'help' };

function summary(panel) {
  if (panel === 'now' && state.obs) {
    const p = state.obs.p;
    return `${fmtTempC(p.temperature)} ${p.textDescription || ''}, station ${state.obs.station.id}`;
  }
  if (panel === 'week' && state.fc?.periods?.[0]) {
    const f = state.fc.periods[0];
    return `${f.name}: ${f.shortForecast}`;
  }
  if (panel === 'alerts' && state.alerts) return state.alerts.length ? `${state.alerts.length} active: ${state.alerts.map(a => a.event).join(', ')}` : 'No active alerts';
  if (panel === 'spc' && state.spc) return `Day 1: ${state.spc.days[0].cat || 'no risk area'} at this location`;
  return null;
}

function setOpt(key, val) {
  settings[key] = val;
  saveSettings();
  if (key === 'radarTint') applyTint();
  render();
}

function exec(raw) {
  const line = raw.trim();
  if (!line) return;
  const [cmd, ...rest] = line.split(/\s+/);
  const C = cmd.toUpperCase();
  const arg = rest.join(' ');
  const A = arg.toUpperCase();

  if (C === 'LOC') {
    if (!arg) return show('loc');
    if (A === 'GPS' || A === 'HERE') return useGPS();
    if (A.startsWith('SAVE')) return saveFav(arg.slice(4).trim());
    if (A === 'LIST') return show('loc');
    return search(arg);
  }
  if (C === 'FAV' || C === 'FAVS') {
    if (!arg) return show('loc');
    const del = /^DEL(ETE)?\s+(\d+)$/.exec(A);
    if (del) {
      const i = +del[2] - 1;
      if (!state.favs[i]) return log(`No favorite ${del[2]}.`);
      const [f] = state.favs.splice(i, 1);
      save('favs', state.favs);
      log(`Deleted favorite: ${f.name}`);
      return render();
    }
    const i = parseInt(A, 10) - 1;
    if (state.favs[i]) return setLocation({ ...state.favs[i] });
    return log(`No favorite ${arg}.`);
  }
  if (C === 'UNITS') {
    if (A === 'US' || A === 'IMPERIAL') return setOpt('units', 'us');
    if (A === 'METRIC' || A === 'SI') return setOpt('units', 'metric');
    return log('Usage: UNITS US or UNITS METRIC');
  }
  if (C === 'CRT' || C === 'SOUND') {
    const k = C.toLowerCase();
    if (A === 'ON' || A === 'OFF') { setOpt(k, A === 'ON'); return log(`${C} ${A}`); }
    return log(`Usage: ${C} ON or ${C} OFF`);
  }
  if (C === 'TEST' && A === 'ALARM') return testAlarm();
  if (C === 'REFRESH') { log('Refreshing all data'); return tick(true); }
  if (C === 'CLEAR' || C === 'CLS') { logLines.length = 0; $('#log').innerHTML = ''; return; }
  if (PANEL_CMDS[C]) {
    show(PANEL_CMDS[C]);
    const s = summary(PANEL_CMDS[C]);
    if (s) log(s);
    return;
  }
  log(`Unknown command: ${cmd}. Type HELP for a list.`);
}

function testAlarm() {
  if (!settings.sound) return log('Sound is off. Type SOUND ON first.');
  if (audio.alarmRunning()) { audio.stopAlarm(); return log('Alarm test stopped'); }
  audio.startAlarm(12000);
  log('Alarm test: 3 cycles. Run TEST ALARM again to stop.');
}

// ------------------------------------------------------------------ input wiring
const cmdEl = $('#cmd');
const cursorEl = $('#cursor');
function placeCursor() {
  const pos = cmdEl.selectionStart ?? cmdEl.value.length;
  const chW = parseFloat(getComputedStyle(cmdEl).fontSize) * 0.602; // DejaVu Sans Mono advance
  const ls = parseFloat(getComputedStyle(cmdEl).letterSpacing) || 0;
  cursorEl.style.left = `${pos * (chW + ls) - cmdEl.scrollLeft}px`;
  cursorEl.style.fontSize = getComputedStyle(cmdEl).fontSize;
}
['input', 'keyup', 'click', 'focus', 'select'].forEach(ev => cmdEl.addEventListener(ev, placeCursor));
cmdEl.addEventListener('keydown', e => { if (e.key.length === 1 || e.key === 'Backspace') audio.keyClick(); });

const history = load('history', []);
let hIdx = history.length;
cmdEl.addEventListener('keydown', e => {
  if (e.key === 'ArrowUp' && history.length) { hIdx = Math.max(0, hIdx - 1); cmdEl.value = history[hIdx]; e.preventDefault(); setTimeout(placeCursor); }
  if (e.key === 'ArrowDown' && history.length) { hIdx = Math.min(history.length, hIdx + 1); cmdEl.value = history[hIdx] || ''; e.preventDefault(); setTimeout(placeCursor); }
});

$('#cmdform').addEventListener('submit', e => {
  e.preventDefault();
  const v = cmdEl.value;
  cmdEl.value = '';
  placeCursor();
  if (v.trim()) {
    history.push(v.trim());
    while (history.length > 50) history.shift();
    save('history', history);
    hIdx = history.length;
    exec(v);
  }
});

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { audio.keyClick(); return show(tab.dataset.tab); }
  const c = e.target.closest('[data-cmd]');
  if (c) { audio.keyClick(); return exec(c.dataset.cmd); }
  const pick = e.target.closest('[data-pick]');
  if (pick && state.search?.results) {
    const r = state.search.results[+pick.dataset.pick];
    if (r) { state.search = null; setLocation({ name: r.name, lat: r.lat, lon: r.lon }); show('now'); }
    return;
  }
  const set = e.target.closest('[data-set]');
  if (set) {
    audio.keyClick();
    const [k, v] = set.dataset.set.split('=');
    const val = v === 'true' ? true : v === 'false' ? false : v;
    return setOpt(k, val);
  }
  const jump = e.target.closest('[data-jump]');
  if (jump) {
    const t = document.getElementById(jump.dataset.jump);
    if (t) t.scrollIntoView({ block: 'start' });
  }
});

document.addEventListener('submit', e => {
  if (e.target.id === 'loc-search') {
    e.preventDefault();
    const q = $('#loc-q').value.trim();
    if (q) search(q);
  }
});

// audio unlock on first interaction
const unlock = () => audio.unlock();
document.addEventListener('pointerdown', unlock);
document.addEventListener('keydown', unlock);

// keyboard: typing anywhere goes to the command line (desktop)
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.matches?.('input, textarea, select, button') || !$('#takeover').hidden) return;
  if (e.key.length === 1) cmdEl.focus();
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
window.addEventListener('resize', placeCursor);

// ------------------------------------------------------------------ start
render();
placeCursor();
if (state.loc) {
  log(`Location: ${state.loc.name}`);
  tick(true);
} else {
  state.panel = 'loc';
  render();
  log('Set a location to begin. Type HELP for commands.');
}
setInterval(() => tick(), 15e3);
