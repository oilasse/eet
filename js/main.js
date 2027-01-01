import { $, setTimeZone, clockNow, fmtTime, sleep, sunTimes, sunAltitude, clockParts, dateLine, wallClock, fmtHour, localHour, dir8 } from './util.js?v=202612312318';
import { load, save, settings, saveSettings } from './store.js?v=202612312318';
import * as api from './api.js?v=202612312318';
import * as P from './panels.js?v=202612312318';
import * as audio from './audio.js?v=202612312318';
import { pressureNum, fmtTempC, fmtFcTemp, fmtSpeed, fmtPressure, fmtDistance } from './units.js?v=202612312318';
import { Grid, Screen } from './grid.js?v=202612312318';
import { seg, L, wrap, flow, btn, fit, ascii, len } from './text.js?v=202612312318';
import { bigText, bigTextScaled, LOGO } from './ascii.js?v=202612312318';
import { stormText, ltgText, cellLine, cellDetail, alertsDown } from './panels.js?v=202612312318';
import { AsciiRadar, merc, OFFSETS, LEVELS, COLOR_LEGEND, VEL_LEGEND } from './asciiradar.js?v=202612312318';
import * as rsrc from './radarsrc.js?v=202612312318';
import * as std from './radar.js?v=202612312318';
import { Nowcast, LEAD_MINUTES, REPLAY_LEADS, outlookText, replayTest, scansBetween, wasWet } from './nowcast.js?v=202612312318';
import * as score from './nowscore.js?v=202612312318';
import { parseCells, track, nearPasses, passing, hazardText, compass as compass16c } from './cells.js?v=202612312318';
import { skyScene, localSky, moonPhase, moonName, moonLit } from './clockscene.js?v=202612312318';
import * as ambient from './ambient.js?v=202612312318';
import * as tk from './timekeep.js?v=202612312318';
import * as hol from './holidays.js?v=202612312318';
import * as nye from './nye.js?v=202612312318';
import * as boom from './boom.js?v=202612312318';
import * as wk from './work.js?v=202612312318';
import * as nt from './notes.js?v=202612312318';
import * as swl from './swlui.js?v=202612312318';
import * as tune from './tune.js?v=202612312318';
import * as tools from './tools.js?v=202612312318';
import * as wake from './wake.js?v=202612312318';
import { shutter } from './shutter.js?v=202612312318';
import { briefLine, afternoonLine, dayOutlook } from './briefline.js?v=202612312318';
import * as push from './push.js?v=202612312318';

// ------------------------------------------------------------------ state
if (!settings.radarMode) settings.radarMode = 'ascii';

const state = {
  version: (new URL(import.meta.url).searchParams.get('v')) || 'dev',
  loc: load('loc', null),
  favs: load('favs', []),
  home: load('home', null), nowtest: load('nowtest', null),
  meta: null, stations: null,
  obs: null, fc: null, hourly: null, alerts: null, areaAlerts: null, afd: null, spc: null,
  grid: null, storm: null, favAlerts: null, outlook: null,
  mcompare: null, mens: {}, msnd: {},
  brief: null, hwo: null, national: null, ltg: null, ltgAll: null, cells: null, cellsRaw: null, cellSel: null,
  models: Object.assign({ view: 'compare', ens: 'gefs', snd: 'gfs' }, load('models', {}), { hourOff: 0 }),
  errors: {}, updated: {}, ok: {},
  panel: 'now',
  search: null,
  open: new Set(),
  scroll: {},
};
let ack = load('ack', {});
let seen = load('seen', {});
let locToken = 0;
let version = 0;
let frame = OFFSETS.length - 1;
let playing = null;
let takeoverAlerts = [];
let flash = false;

// Every panel, by id. The top row shows GROUPS; a group with more than one panel opens a
// second row with its panels.
const TABS = [
  ['now', 'NOW'], ['brief', 'BRIEF'], ['hourly', 'HOURLY'], ['week', '7-DAY'], ['meteo', 'METEO'], ['models', 'MODELS'], ['afd', 'AFD'], ['radar', 'RADAR'],
  ['alerts', 'ALERTS'], ['spc', 'SPC'], ['time', 'TIME'], ['work', 'WORK'], ['ride', 'RIDE'], ['notes', 'NOTES'], ['tune', 'TUNE'], ['news', 'NEWS'],
  ['sys', 'SYSTEM'], ['loc', 'LOCATION'], ['help', 'HELP'], ['clock', 'CLK'],
];
const GROUPS = [
  ['NOW', ['now']], ['BRIEF', ['brief']], ['WX', ['hourly', 'week', 'meteo', 'models', 'afd']], ['RADAR', ['radar']], ['ALERT', ['alerts', 'spc']],
  ['DAY', ['time', 'work', 'ride', 'notes', 'tune']], ['NEWS', ['news']], ['SYS', ['sys', 'loc', 'help']], ['CLK', ['clock']],
];
const lastTab = load('lastTab', {});       // group -> the panel last used in it
const groupOf = panel => GROUPS.find(g => g[1].includes(panel));
const EVERY = { alerts: 60e3, obs: 300e3, fc: 600e3, hourly: 600e3, afd: 900e3, spc: 900e3, storm: 300e3, nowcast: 150e3, favAlerts: 120e3, grid: 1800e3, hist: 900e3, mcompare: 1800e3, mens: 1800e3, msnd: 1800e3, areaAlerts: 60e3, radar: 300e3, brief: 900e3, hwo: 1800e3, national: 600e3, ltg: 60e3, ltgAll: 60e3, cells: 120e3, radarSrc: 120e3, rainEst: 1800e3, news: 600e3, remSync: 300e3, ride: 1800e3, air: 1800e3, health: 60e3 };
const SNAP_KEYS = ['meta', 'stations', 'obs', 'fc', 'hourly', 'alerts', 'afd', 'spc', 'grid', 'storm', 'favAlerts', 'brief', 'hwo', 'national'];

const screenEl = $('#screen');
const screen = new Screen(screenEl, $('#rules'));
const cmdEl = $('#cmd');
const mapEl = $('#map');
const radar = new AsciiRadar(() => { radarVersion++; if (state.panel === 'radar') draw(); });
const nowcast = new Nowcast(() => radar.changed());
radar.nowcast = nowcast;
radar.leads = LEAD_MINUTES;
const realCount = () => Math.max(1, rsrc.frames().length);
const frameCount = () => realCount() + (settings.radarMode === 'standard' || !rsrc.isLiveMosaic() ? 0 : LEAD_MINUTES.length);
const SAT_LAYERS = { vis: 'goes_east_conus_ch02', ir: 'goes_east_conus_ch13', wv: 'goes_east_conus_ch09' };
// Satellite underlay layer; visible turns to infrared after dark. None while replaying the archive.
function satLayer() {
  const s = settings.sat || 'off';
  if (s === 'off' || rsrc.src.archive) return null;
  return SAT_LAYERS[s === 'vis' && isNight() ? 'ir' : s] || null;
}
// Push the current product/site/archive frames to both radar views.
function applySource(keepFrame = false) {
  const fr = rsrc.frames();
  const layers = rsrc.isLiveMosaic() ? null : fr.map(f => f.layer);
  radar.frameLayers = layers;
  radar.decode = rsrc.decoder();
  radar.satLayer = satLayer();
  const a = rsrc.src.archive;
  radar.warmLo = a ? a.lo : undefined;
  radar.warmHi = a ? a.hi : undefined;
  std.setSource(layers, rsrc.decoder(), radar.satLayer);
  radarCache.key = null;
  if (!keepFrame) frame = a ? a.hi : realCount() - 1;
  if (frame >= frameCount()) frame = realCount() - 1;
  radar.frame = frame;
  std.setFrame(Math.min(frame, realCount() - 1));
  radar.changed();
}
async function ensureSite() {
  if (rsrc.src.product === 'MOSAIC' || !state.loc) return;
  if (rsrc.src.siteAuto || !rsrc.src.site) {
    const id = await rsrc.nearestSite(state.loc.lat, state.loc.lon, rsrc.src.product);
    if (id) rsrc.src.site = id;
  }
}
async function setProduct(p) {
  rsrc.src.product = p;
  settings.radarProduct = p; saveSettings();
  rsrc.src.live = null;
  try {
    await ensureSite();
    if (rsrc.src.archive) await replay(rsrc.src.archive.at);
    else await rsrc.refreshLive();
  } catch (e) { log(`Radar: ${e.message}`); }
  applySource();
  if (p !== 'MOSAIC') log(`Radar: ${rsrc.PRODUCT_NAME[p]} from K${rsrc.src.site || '?'}`);
  draw();
}
// Local-day bounds at the location for a moment in time.
function localDay(ms) {
  const tzName = state.meta?.timeZone;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tzName, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  const start = zonedToUtc(+p.year, +p.month, +p.day, 0, 0);
  return [start, start + 86400e3];
}
// Wall-clock time in the location's zone -> ms
function zonedToUtc(y, mo, d, h, mi) {
  const tzName = state.meta?.timeZone;
  let t = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tzName, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
    t += Date.UTC(y, mo - 1, d, h, mi) - shown;
  }
  return t;
}
// "2024-05-06 9:00 PM" in the location's zone -> ms, or null
function pastTime(A) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?)?$/.exec(A);
  if (!m) return null;
  let h = m[4] ? +m[4] : 12;
  if (m[6]) h = (h % 12) + (m[6] === 'PM' ? 12 : 0);
  return zonedToUtc(+m[1], +m[2], +m[3], h, m[5] ? +m[5] : 0);
}
// NYE VIDEO <link> 2:35 [START], NYE FILE 2:35 [START], NYE ARM, NYE TEST
const nyeWhat = m => (m.start ? `from ${nye.fmtPos(m.at)} at midnight` : `${nye.fmtPos(m.at)} lands on midnight`);
let nyeFileAt = null, nyeTest = false;
nye.init({ log, changed: () => draw(), context: Object.assign(() => audio.context(), { peek: () => audio.contextState() }) });
function nyeCommand(arg, A) {
  const rest = String(arg || '').replace(/^\S+\s*/, ''), C = A.split(/\s+/)[0];
  if (!A) return showNye();
  if (C === 'TIME') {
    // move the moment without fetching the video again
    const k = settings.nye.video ? 'video' : 'file', cur = settings.nye[k], m = nye.parseFile(rest);
    if (!cur) return log('Nothing set yet. NYE VIDEO <link> 2:35');
    if (m.error) return log('Usage: NYE TIME 2:35.5');
    if (cur.dur && m.at >= cur.dur) return log(`It is only ${nye.fmtPos(Math.floor(cur.dur))} long`);
    Object.assign(cur, { at: m.at, start: m.start }); saveSettings(); nye.repark();
    log(`Midnight ${k}: ${nyeWhat(cur)}`);
    return invalidate();
  }
  if (C === 'VIDEO' || C === 'FILE') {
    const k = C.toLowerCase();
    if (/^(OFF|REMOVE|DELETE)$/i.test(rest)) {
      if (k === 'video') { nye.removeVideo(); nye.forgetClip(); } else nye.stop();
      state.nyeNote = ''; nyeGet++;
      settings.nye[k] = null; saveSettings(); log(`Midnight ${k} removed`);
      return invalidate();
    }
    const m = (k === 'video' ? nye.parseVideo : nye.parseFile)(rest);
    if (m.error) return log(m.error);
    if (k === 'file') { nyeFileAt = m; audio.unlock(); $('#nyefile').value = ''; $('#nyefile').click(); showNye(); return nyeSay('Choose a video or audio file.'); }
    if (m.post) return savePost(m);
    nye.removeVideo();
    nye.forgetClip();
    nyeGet++;
    state.nyeNote = '';
    settings.nye.video = m; saveSettings();
    log(`Midnight video: ${nyeWhat(m)}. NYE TEST rehearses it.`);
    showNye();
    // the title, and whether YouTube allows it here, when it will say
    fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${m.id}`)}`)
      .then(async r => {
        if (settings.nye.video !== m) return;
        if (r.ok) { m.name = ascii(String((await r.json()).title || '')).slice(0, 60); saveSettings(); }
        else if (r.status === 401 || r.status === 403) log('Its owner does not allow playing it on other sites. Pick another video.');
        else if (r.status === 404 || r.status === 400) log('YouTube cannot find that video. Paste the link, do not type it.');
        invalidate();
      }).catch(() => {});
    return invalidate();
  }
  if (C === 'ARM' || C === 'TEST') {
    audio.unlock();
    nyeTest = C === 'TEST';
    setClock(true);
    exitUntil = 0;
    if (!nye.has() || nye.armed()) return nyeTest ? startNyeTest() : log(nye.has() ? 'Already armed' : 'Nothing to arm. NYE VIDEO <link> 2:35');
    nye.arm();
    return draw();
  }
  log('Usage: NYE VIDEO <link> 2:35, NYE FILE 2:35, NYE TIME 2:35, NYE ARM, NYE TEST');
}
// Save the video of a post on X. A newer command makes an older download irrelevant.
let nyeGet = 0;
// Also written out in full in the TIME panel: the log cuts long lines on a phone
function nyeSay(msg, short = msg) { state.nyeNote = msg; log(short); invalidate(); }
async function savePost(m) {
  const me = ++nyeGet;
  let said = 0;
  showNye();
  nyeSay('Getting the video from X...');
  try {
    await nye.fetchPost(m, p => { if (me === nyeGet && p >= said + 0.25 && p < 1) { said = Math.floor(p * 4) / 4; nyeSay(`Saving the video, ${said * 100}%`); } });
    const v = settings.nye.video;
    nyeSay(`Video saved on this device.${v.silent ? ' It has no sound.' : ''} Tap REHEARSE to try it.`, 'Video saved on this device');
  } catch (e) { if (me === nyeGet) nyeSay(`Video not added: ${e.message}. Save it yourself from d.fixupx.com/i/status/${m.post}, then use NYE FILE ${nye.fmtPos(m.at)}.`, `Video not added: ${e.message}`); }
  invalidate();
}
function startNyeTest() {
  nyeTest = false;
  nye.stop();
  holTest = { wall: hol.previewStart('nye', wallClock(), []), at: Date.now() };
  draw();
}
$('#nyefile').addEventListener('change', async e => {
  const f = e.target.files?.[0], m = nyeFileAt;
  if (!f || !m) return;
  log('Reading the file...');
  if (/^video\//.test(f.type) || /\.(mp4|mov|m4v)$/i.test(f.name)) {
    nyeGet++;
    try { await nye.saveClip(f, m, f.name); nyeSay('Video saved on this device. Tap REHEARSE to try it.', 'Video saved on this device'); } catch (err) { nyeSay(`Video not added: ${err.message}.`); }
    return invalidate();
  }
  try { await nye.setFile(f, m); nyeSay('Audio saved on this device. Tap REHEARSE to try it.', 'Audio saved on this device'); } catch (err) { nyeSay(`Audio not added: ${err.message}.`); }
  invalidate();
});
setInterval(() => {
  if (!nye.has()) return;
  if (!clockOn) { nyeTest = false; return nye.stop(); }
  const ny = newYear();
  nye.tick(ny ? ny.midnight : null, takeoverAlerts.length > 0 || !!(alarm && !alarm.snoozeUntil));
  if (nyeTest && nye.armed()) startNyeTest();
  if (nye.videoState() === 'error') nyeTest = false;
}, 200);
// smoother than the usual redraw for the last seconds
setInterval(() => { if (clockOn && !takeoverAlerts.length) { const ny = newYear(); if (ny && ny.left < 12e3 && ny.left > -13e3) draw(); } }, 100);

// Fireworks can be heard for ten minutes after midnight on New Year's, fading over the last two,
// and from 9:00 to 9:15 PM on July 4. Quieter under the midnight video or song.
function boomVolume() {
  if (!settings.holidays.sound || (alarm && !alarm.snoozeUntil) || takeoverAlerts.length) return 0;
  const ny = newYear(), h = ny ? null : holiday();
  let v = 0;
  if (ny) v = ny.left > 0 ? 0 : Math.min(1, Math.max(0, (600e3 + ny.left) / 120e3));
  else if (h?.id === 'july4') v = h.hour >= 21 && h.hour < 21.25 ? 1 : 0;
  return v * (nye.sounding() ? 0.3 : 0.7);
}
const boomed = new Set();
setInterval(() => {
  const now = Date.now();
  if (!clockOn || now - hol.fireworksShown.at > 1000) return;
  const v = boomVolume(), c = v > 0 ? audio.context() : null;
  if (!c || c.state !== 'running') return;
  for (const e of hol.fireworkEvents(hol.fireworksShown.w, now / 1000, now / 1000 + 0.4)) {
    if (boomed.has(e.key)) continue;
    boomed.add(e.key);
    if (boomed.size > 60) boomed.delete(boomed.values().next().value);
    boom[e.kind](c, c.currentTime + Math.max(0, e.t - Date.now() / 1000), v, e.pan, e.r);
  }
}, 150);

// HOLIDAYS ON|OFF, HOLIDAY ADD 3/14 Pi Day, HOLIDAY REMOVE n, HOLIDAY TEST HALLOWEEN
function holidayCommand(arg, A) {
  const hs = settings.holidays, rest = String(arg || '').replace(/^\S+\s*/, '');
  if (!A) return show('time');
  if (A === 'ON' || A === 'OFF') { hs.on = A === 'ON'; saveSettings(); log(`Holidays on the clock ${A}`); return invalidate(); }
  if (/^SOUNDS? (ON|OFF)$/.test(A)) { hs.sound = / ON$/.test(A); saveSettings(); log(`Firework sounds ${hs.sound ? 'ON' : 'OFF'}`); return invalidate(); }
  if (/^ADD\b/.test(A)) {
    const h = hol.parseHoliday(rest);
    if (h.error) return log(h.error);
    hs.own.push(h);
    saveSettings();
    log(`Holiday added: ${h.m}/${h.d} ${h.name}`);
    return invalidate();
  }
  const rm = /^(?:REMOVE|DEL|DELETE)\s+(\d+)$/.exec(A);
  if (rm) {
    const [h] = hs.own.splice(+rm[1] - 1, 1);
    if (!h) return log('No such holiday');
    saveSettings();
    log(`Holiday removed: ${h.name}`);
    return invalidate();
  }
  if (/^TEST\b/.test(A)) {
    const wall = hol.previewStart(rest, wallClock(), hs.own);
    if (wall == null) return log(`HOLIDAY TEST ${[...hs.own, ...hol.HOLIDAYS].map(h => h.name).join(', ')}`);
    holTest = { wall, at: Date.now() };
    return setClock(true);
  }
  log('Usage: HOLIDAYS ON|OFF, HOLIDAY ADD 3/14 Pi Day, HOLIDAY TEST HALLOWEEN');
}
function showNye() {
  show('time');
  state.scroll.time = panelOut(layout.body.w).anchors.nye || 0;
  draw();
}
function showScore() {
  show('sys');
  state.scroll.sys = panelOut(layout.body.w).anchors.nowcast || 0;
  draw();
}
// NOWCAST shows the score; NOWCAST TEST <date> <time> replays an old storm through both methods.
function nowcastCommand(A) {
  if (!A || A === 'SCORE') { log(`Rain calls, last 30 days: ${score.scoreText()}`); return showScore(); }
  const at = /^TEST\s/.test(A) ? pastTime(A.slice(5).trim()) : null;
  if (!at) return log('Usage: NOWCAST TEST 2024-05-06 9:00 PM (a time when it rained)');
  if (!state.loc) return log('Set a location first.');
  if (at > Date.now() - 125 * 60e3 || at < Date.UTC(2011, 0, 1)) return log('Pick a time between 2011 and two hours ago.');
  if (state.nowtestBusy) return log('A nowcast test is already running.');
  const place = state.loc.name;
  state.nowtestBusy = 0.1;
  log('Loading 2.5 hours of radar...');
  showScore();
  replayTest(state.loc.lat, state.loc.lon, at, p => { state.nowtestBusy = p || 0.1; invalidate(); }).then(r => {
    if (r.rain < 500 || r.new.every(x => x == null)) { log('Too little rain nearby then to compare.'); return; }
    state.nowtest = { ...r, place };
    save('nowtest', state.nowtest);
    const i = REPLAY_LEADS.indexOf(30);
    log(`At 30 min: new ${r.new[i] ?? '--'}%, old ${r.old[i] ?? '--'}%`);
  }).catch(e => log(`Nowcast test: ${e.message}`)).finally(() => { state.nowtestBusy = 0; invalidate(); });
}
async function replay(at) {
  await ensureSite();
  const [a, b] = localDay(at);
  await rsrc.loadArchive(at, a - 2 * 3600e3, b);
  if (playing) { clearInterval(playing); playing = null; }
}
let lastHeavyLog = 0;
let soonRain = { key: null, at: 0, rain: null };       // model rain, 15-minute steps
let radarVersion = 0;

// ------------------------------------------------------------------ log
const logLines = [];
function log(msg) {
  logLines.push(`${clockNow()}  ${ascii(msg)}`);
  while (logLines.length > 3) logLines.shift();
  draw();
}

function invalidate() { version++; draw(); }

// ------------------------------------------------------------------ geometry
let cols = 80, rows = 30, cw = 10, lh = 20;
let layout = null;

function measure() {
  const area = $('#area').getBoundingClientRect();
  const m = $('#measure');
  const ratio = m.getBoundingClientRect().width / 10 / 100;
  const tier = area.width < 600 ? 44 : area.width < 1000 ? 80 : 120;
  // fit the column tier to the width, but never fewer than 24 rows of height
  const fs = Math.max(8, Math.min(22, area.width / (tier * ratio), area.height / (24 * 1.3)));
  cw = fs * ratio;
  lh = Math.round(fs * 1.3 * 10) / 10;
  cols = Math.max(40, Math.floor(area.width / cw));
  rows = Math.max(24, Math.floor(area.height / lh));
  screenEl.style.fontSize = `${fs}px`;
  screenEl.style.width = `${cols * cw}px`;
  document.documentElement.style.setProperty('--lh', `${lh}px`);
  screen.resize(rows);
  screen.cw = cw;
  screen.lh = lh;
  radar.aspect = lh / cw;
  layout = computeLayout();
  placeInput();
  draw();
}

function computeLayout() {
  const phone = cols < 70;
  const hb = phone ? 5 : 7;                  // header box height
  const tabW = cols - 4;
  const tabs = tabRows(tabW, phone);
  const tabLines = tabs.length;
  const tabRow = 1 + hb + (phone ? 1 : 0);   // phone gets a full-width location row
  const sepTop = tabRow + tabLines;
  const logN = phone ? 2 : 3;
  const prompt = rows - 2;
  const sepLog = prompt - logN - 1;
  const sideW = cols >= 100 ? 30 : 0;
  const div = sideW ? cols - sideW - 4 : cols - 1;
  const c0 = sideW ? 3 : 2;
  const pw = sideW ? div - 2 - c0 : cols - 2 - c0;
  return {
    phone, hb, tabs, tabRow, tabW, sepTop, logN, prompt, sepLog, sideW, div,
    body: { r0: sepTop + 1, h: sepLog - sepTop - 1, c0, w: pw },
    side: sideW ? { c0: div + 2, w: sideW } : null,
  };
}

function placeInput() {
  const l = layout;
  Object.assign(cmdEl.style, {
    left: `${4 * cw}px`, top: `${l.prompt * lh}px`,
    width: `${(cols - 6) * cw}px`, height: `${lh}px`,
  });
}

// Tab lines: the groups, then the open group's panels when it has more than one.
function tabRows(w, phone) {
  const n = (state.alerts?.length || 0) + (state.favAlerts || []).reduce((t, f) => t + (f.alerts?.length || 0), 0);
  const tab = (label, act, on) => (phone ? seg(`[${label}]`, on ? 'inv' : 'btn', act) : btn(label, act, on));
  const cur = groupOf(state.panel);
  const top = GROUPS.map(g => tab(g[0] === 'ALERT' && n ? `ALERT ${n}` : g[0], g[1].length > 1 ? `group:${g[0]}` : `tab:${g[1][0]}`, g === cur));
  const lines = flow(top, w, phone ? 0 : 1);
  if (cur && cur[1].length > 1) {
    const subs = cur[1].map(id => tab(id === 'alerts' && n ? `ALERTS ${n}` : TABS.find(t => t[0] === id)[1], `tab:${id}`, id === state.panel));
    lines.push(...flow(subs, w - 2, phone ? 0 : 1).map((ln, i) => [seg(i ? '  ' : '> ', 'dim'), ...ln]));
  }
  return lines;
}
function openGroup(name) {
  const g = GROUPS.find(x => x[0] === name);
  // active alerts come first; otherwise the panel last used in the group
  const id = name === 'ALERT' && state.alerts?.length && state.panel !== 'alerts' ? 'alerts' : lastTab[name];
  show(g[1].includes(id) ? id : g[1][0]);
}

// ------------------------------------------------------------------ drawing
let drawQueued = false;
function draw() {
  if (drawQueued || !layout) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; compose(); placeVideo(); });
}

let panelCache = { key: null, out: null };
function panelOut(w) {
  // TIME and WORK count down live
  const live = state.panel === 'time' || state.panel === 'work' ? Math.floor(Date.now() / 1000) : state.panel === 'swl' || state.panel === 'tune' ? Math.floor(Date.now() / 60e3) : 0;
  const key = `${state.panel}|${w}|${version}|${settings.units}|${live}`;
  if (panelCache.key !== key) {
    const fn = { now: P.now, brief: P.brief, hourly: P.hourly, week: P.week, meteo: P.meteo, models: P.modelsPanel, alerts: P.alerts, afd: P.afd, spc: P.spc, loc: P.loc, sys: P.sys, help: P.help, time: P.time, news: P.news, work: P.workPanel, ride: P.ridePanel, notes: P.notesPanel, swl: swl.panel, tune: tune.panel }[state.panel] || P.now;
    panelCache = { key, out: fn(state, w) };
  }
  return panelCache.out;
}

function compose() {
  const G = new Grid(rows, cols);
  applyDim();
  if (state.panel !== 'swl' || takeoverAlerts.length || timerRing || (alarm && !alarm.snoozeUntil) || clockOn) swl.place(null);
  if (takeoverAlerts.length) {
    drawTakeover(G);
    screen.draw(G);
    cmdEl.style.display = 'none';
    mapEl.hidden = true;
    return;
  }
  if (timerRing && !takeoverAlerts.length) {
    drawTimerRing(G);
    screen.draw(G);
    cmdEl.style.display = 'none';
    mapEl.hidden = true;
    return;
  }
  if (alarm && !alarm.snoozeUntil) {
    drawAlarm(G);
    screen.draw(G);
    cmdEl.style.display = 'none';
    mapEl.hidden = true;
    return;
  }
  if (clockOn) {
    drawClock(G);
    screen.draw(G);
    cmdEl.style.display = 'none';
    mapEl.hidden = true;
    return;
  }
  document.body.classList.remove('clock', 'night', 'dimfx');
  cmdEl.style.display = '';
  layout = computeLayout();                 // the second tab row comes and goes
  const l = layout;
  // frame
  G.box(0, 0, rows, cols);
  G.hline(l.sepTop, 0, cols);
  G.hline(l.sepLog, 0, cols);
  if (l.sideW) G.vline(l.sepTop, l.div, l.sepLog - l.sepTop);
  drawHeader(G);
  // tabs
  l.tabs.forEach((ln, i) => G.line(l.tabRow + i, 2, ln, l.tabW));
  // body
  if (state.panel === 'radar') drawRadar(G);
  else {
    mapEl.hidden = true;
    drawPanel(G);
    if (state.panel === 'swl') swl.place({ x: l.body.c0 * cw, y: l.body.r0 * lh, w: l.body.w * cw, h: l.body.h * lh });
  }
  // side
  if (l.side) {
    const ls = P.side(state).slice(0, l.body.h);
    ls.forEach((ln, i) => G.line(l.body.r0 + i, l.side.c0, ln, l.side.w, 'r'));
  }
  // log
  const lw = cols - 4;
  const shown = logLines.slice(-l.logN);
  shown.forEach((t, i) => G.line(l.sepLog + 1 + (l.logN - shown.length) + i, 2, [seg(t, i === shown.length - 1 ? 'mid' : 'dim')], lw));
  // prompt
  drawPrompt(G);
  screen.draw(G);
  document.body.classList.toggle('crt', !!settings.crt);
}

function drawHeader(G) {
  const l = layout;
  const hb = l.hb;
  // widget boxes, right to left
  let x = cols - 2;
  if (!l.phone) {
    const lw = LOGO[0].length + 2;
    x -= lw;
    G.box(1, x, hb, lw);
    LOGO.forEach((s, i) => G.put(2 + i, x + 1, s, 'mid'));
    x -= 1;
  }
  const nw = l.phone ? 8 : 9;
  x -= nw;
  G.box(1, x, hb, nw);
  const p = state.obs?.p;
  const nums = [
    p ? fmtTempC(p.temperature) : '--',
    p ? pressureNum(p.barometricPressure?.value != null ? p.barometricPressure : p.seaLevelPressure) : '--',
    p && p.relativeHumidity?.value != null ? `${Math.round(p.relativeHumidity.value)}%` : '--',
  ];
  nums.forEach((s, i) => { if (i < hb - 2) G.line(2 + i, x + 1, [seg(s, 'mid')], nw - 3, 'r'); });
  x -= 1;
  const mw = l.phone ? 14 : 28;
  x -= mw;
  G.box(1, x, hb, mw);
  drawMatrix(G, 2, x + 2, hb - 2, mw - 4);
  // title block
  const tw = x - 4;
  let r = 2;
  if (l.phone && tw >= LOGO[0].length + 4) {
    // phone: the shutter mark spans the header's full height, with the short name beside it
    LOGO.forEach((s, i) => G.put(1 + i, 3, s, 'mid'));
    G.put(3, 4 + LOGO[0].length, 'EET', 'hi');
  } else {
    const title = wrap('Exterior Environment Terminal', tw);
    for (const ln of title) { if (r > hb - 1) break; G.line(r++, 3, ln, tw); }
  }
  const where = [seg(ascii(state.loc ? state.loc.name : 'No location set'), 'mid')];
  const off = staleSince();
  const status = off ? [seg('OFFLINE', 'inv'), seg(` Data from ${fmtTime(new Date(off).toISOString())}`, 'hi')] : [seg(clockNow(), 'dim')];
  if (l.phone) G.line(hb + 1, 3, off ? [...where, seg('  '), ...status] : where, cols - 6);
  else {
    if (r <= hb) G.line(r++, 3, where, tw);
    if (r <= hb) G.line(r++, 3, status, tw);
  }
}

// Dot matrix: one column per hour ahead, lit to the chance of rain.
let idle = Array.from({ length: 32 }, () => Math.random());
function drawMatrix(G, r0, c0, h, w) {
  const hp = state.hourly?.periods?.filter(p => new Date(p.endTime) > Date.now()).slice(0, w);
  for (let c = 0; c < w; c++) {
    const lit = hp && hp[c] ? Math.round(((hp[c].probabilityOfPrecipitation?.value ?? 0) / 100) * h) : Math.round(idle[c % idle.length] * h * 0.8);
    for (let r = 0; r < h; r++) {
      const on = h - r <= lit;
      const fl = Math.random() < 0.04;
      G.put(r0 + r, c0 + c, on ? '|' : '.', on ? (fl ? 'mid' : 'hi') : (fl ? 'mid' : 'dim'));
    }
  }
  if (!hp && Math.random() < 0.3) idle[(Math.random() * idle.length) | 0] = Math.random();
}

function scrollBar(G, col, r0, h, total, off) {
  if (total <= h) return;
  const maxOff = total - h;
  const thumb = r0 + 1 + Math.round((off / maxOff) * Math.max(0, h - 3));
  G.put(thumb, col, '#', 'mid');
  G.put(r0, col, '^', off > 0 ? 'hi' : 'line', 'scroll:-page');
  G.put(r0 + h - 1, col, 'v', off < maxOff ? 'hi' : 'line', 'scroll:+page');
}

function drawPanel(G) {
  const b = layout.body;
  const { lines } = panelOut(b.w);
  const maxOff = Math.max(0, lines.length - b.h);
  const off = Math.min(maxOff, Math.max(0, state.scroll[state.panel] || 0));
  state.scroll[state.panel] = off;
  let spinAt = -1;
  for (let i = 0; i < b.h; i++) {
    const ln = lines[off + i];
    if (ln) G.line(b.r0 + i, b.c0, ln, b.w);
    if (spinAt < 0 && ln && ln.some(s => s.c === 'spin')) spinAt = i;
  }
  scrollBar(G, b.c0 + b.w, b.r0, b.h, lines.length, off);
  // loading: a spinning shutter under the "Retrieving..." line
  spinning = spinAt >= 0;
  if (spinning) {
    const avail = Math.min(b.h - spinAt - 2, Math.floor((b.w - 1) / 2));
    const n = Math.min(15, avail % 2 ? avail : avail - 1);
    if (n >= 7) {
      const art = shutter(n, (performance.now() / 1000) * 120);
      const c0 = b.c0 + Math.floor((b.w - art[0].length) / 2);
      art.forEach((row, i) => G.put(b.r0 + spinAt + 1 + i, c0, row, 'mid'));
    }
  }
}
let spinning = false;
setInterval(() => { if (spinning) draw(); }, 90);

let radarCache = { key: null, res: null };
let mapRegion = null;
function drawRadar(G) {
  const b = layout.body;
  const w = b.w;
  const ascii_ = settings.radarMode !== 'standard';
  const P = rsrc.src.product;
  const site = P === 'MOSAIC' ? '' : ` K${rsrc.src.site || '...'}`;
  const header = [seg(`Display EET-RDR-${P === 'MOSAIC' ? 'N0Q' : P}${site}: `), seg(rsrc.PRODUCT_NAME[P], 'mid')];
  G.line(b.r0, b.c0, header, w);
  if (frame >= frameCount()) frame = realCount() - 1;
  const fr = rsrc.frames();
  const lead = frame >= realCount() ? LEAD_MINUTES[frame - realCount()] : 0;
  const curF = fr[Math.min(frame, fr.length - 1)] || {};
  const arch = rsrc.src.archive;
  const fmtArch = ms => `${new Intl.DateTimeFormat('en-US', { timeZone: state.meta?.timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(ms))} ${fmtTime(new Date(ms).toISOString())}`;
  const when = lead ? seg(` +${lead} MIN FORECAST `, 'inv')
    : arch ? seg(` ARCHIVE ${fmtArch(curF.time)} `, 'inv')
    : curF.time ? seg(Date.now() - curF.time < 6 * 60e3 && frame === realCount() - 1 ? ' LATEST ' : ` -${Math.round((Date.now() - curF.time) / 60e3)} MIN `, 'hi')
    : seg(curF.off ? ` -${curF.off} MIN ` : ' LATEST ', 'hi');
  const satNow = satLayer();
  const satLabel = { off: 'SAT OFF', vis: 'SAT VIS', ir: 'SAT IR', wv: 'SAT WV' }[settings.sat || 'off'] + (settings.sat === 'vis' && satNow === SAT_LAYERS.ir ? '>IR' : '');
  const ctl = flow([
    btn('<', 'r:prev'), btn(playing ? 'PAUSE' : 'PLAY', 'r:play'), btn('>', 'r:next'), when,
    ...(arch ? [btn('LIVE', 'r:live')] : []),
    btn('+', 'r:in'), btn('-', 'r:out'), btn('CENTER', 'r:center'),
    btn(ascii_ ? 'STANDARD' : 'ASCII', 'r:mode'),
    btn(settings.radarTint === 'true' ? 'AMBER' : 'COLOR', 'r:tint'),
    ...['MOSAIC', 'N0B', 'N0S'].map(p => btn(p === 'MOSAIC' ? 'MOS' : p, `r:p-${p}`, P === p)),
    btn(satLabel, 'r:sat', settings.sat && settings.sat !== 'off'),
  ], w);
  radar.color = settings.radarTint === 'true';
  const velItems = radar.color
    ? [[seg(' ', 'vi2'), seg(' ', 'vi1'), seg(' inbound', 'dim')], [seg(' ', 'vo1'), seg(' ', 'vo2'), seg(' outbound', 'dim')]]
    : VEL_LEGEND.map(([c, name]) => [seg(c, c === c.toUpperCase() ? 'hi' : ''), seg(` ${name}`, 'dim')]);
  const legendItems = ascii_ && P === 'N0S'
    ? [...velItems, [seg('X', 'inv'), seg(' you', 'dim')], [seg('*', 'ltg'), seg(' lightning', 'dim')], [seg('O', 'hi'), seg(':', 'mid'), seg(' cell track', 'dim')]]
    : ascii_ && radar.color
    ? [
      [seg('light ', 'dim'), ...COLOR_LEGEND.map(([c]) => seg(' ', c)), seg(' intense', 'dim')],
      [seg('X', 'inv'), seg(' you', 'dim')],
      [seg('H', 'inv'), seg(' home', 'dim')],
      [seg('  ', 'inv'), seg(' warning', 'dim')],
      [seg('*', 'ltg'), seg(' lightning', 'dim')],
      [seg('O', 'hi'), seg(':', 'mid'), seg(' cell track 60 min', 'dim')],
    ]
    : ascii_
    ? [
      ...LEVELS.map(([c, name], i) => [seg(c, i === 0 ? 'mid' : i === 1 ? '' : 'hi'), seg(` ${name}`, 'dim')]),
      [seg('X', 'inv'), seg(' you', 'dim')],
      [seg('  ', 'inv'), seg(' warning', 'dim')],
      [seg('*', 'ltg'), seg(' lightning', 'dim')],
      [seg('O', 'hi'), seg(':', 'mid'), seg(' cell track 60 min', 'dim')],
    ]
    : [[seg('Standard map. Drag and pinch inside the map.', 'dim')], [seg('*', 'ltg'), seg(' lightning, last 15 min', 'dim'), seg('   o-- cell track, tap a cell', 'dim')]];
  if (ascii_ && radar.satLayer) legendItems.push([seg(' ', 'sat3'), seg(` clouds (${radar.satLayer === SAT_LAYERS.vis ? 'visible' : radar.satLayer === SAT_LAYERS.ir ? 'infrared' : 'water vapor'})`, 'dim')]);
  const legendLines = [];
  let cur = [], cl = 0;
  for (const it of legendItems) {
    const l = len(it);
    if (cl && cl + 2 + l > w) { legendLines.push(cur); cur = []; cl = 0; }
    if (cl) { cur.push(seg('  ')); cl += 2; }
    cur.push(...it); cl += l;
  }
  if (cur.length) legendLines.push(cur);
  const selCell = state.cellSel && state.cells?.find(c => c.id === state.cellSel);
  const detail = selCell ? cellDetail(selCell, state, w) : [];
  const mh = b.h - 1 - legendLines.length - ctl.length - detail.length;
  const r0 = b.r0 + 1;
  mapRegion = { r0, c0: b.c0, h: mh, w };
  if (!state.loc) {
    mapEl.hidden = true;
    wrap('Set a location first.', w, 'mid').forEach((ln, i) => G.line(r0 + 1 + i, b.c0, ln, w));
  } else if (ascii_) {
    mapEl.hidden = true;
    const key = `${frame}|${radar.cx}|${radar.cy}|${radar.cw}|${w}|${mh}|${radarVersion}|${radar.color}|${state.cellSel}|${P}|${radar.satLayer}`;
    if (radarCache.key !== key) radarCache = { key, res: radar.render(w, mh) };
    const res = radarCache.res;
    res.lines.forEach((ln, i) => G.line(r0 + i, b.c0, ln, w));
    if (res.projection) {
      const msg = res.projection === 'failed' ? 'Radar projection unavailable. Trying again shortly.' : 'Projecting radar forward...';
      wrap(msg, w - 4, 'mid').forEach((ln, i) => G.line(r0 + 1 + i, b.c0 + 2, ln, w - 4));
    }
    if (res.blocked) {
      const msg = wrap('Radar pixels could not be read in this browser. Use STANDARD.', w - 4, 'hi');
      msg.forEach((ln, i) => G.line(r0 + 1 + i, b.c0 + 2, ln, w - 4));
    }
    const km = radar.kmPerCell();
    const scale = settings.units === 'metric' ? `${km.toFixed(1)} km/col` : `${(km / 1.609).toFixed(1)} mi/col`;
    G.line(b.r0, b.c0, [...header, seg(`  ${scale}${res.pending ? '  loading' : ''}`, 'dim')], w);
  } else {
    std.initRadar(mapEl);
    Object.assign(mapEl.style, { left: `${b.c0 * cw}px`, top: `${r0 * lh}px`, width: `${w * cw}px`, height: `${mh * lh}px` });
    const wasHidden = mapEl.hidden;
    mapEl.hidden = false;
    if (wasHidden) {
      std.radarVisible();
      std.setRadarCenter(state.loc.lat, state.loc.lon, state.loc.name);
      std.setFrame(frame);
      std.setWarnings([...(state.areaAlerts || []), ...(state.alerts || [])]);
    }
  }
  detail.forEach((ln, i) => G.line(r0 + mh + i, b.c0, ln, w));
  legendLines.forEach((ln, i) => G.line(r0 + mh + detail.length + i, b.c0, ln, w));
  ctl.forEach((ln, i) => G.line(r0 + mh + detail.length + legendLines.length + i, b.c0, ln, w));
}

function drawPrompt(G) {
  const r = layout.prompt;
  const avail = cols - 6;
  const v = cmdEl.value.toUpperCase();
  const pos = cmdEl.selectionStart ?? v.length;
  const start = Math.max(0, pos - avail + 1);
  G.put(r, 2, '>', 'hi');
  G.put(r, 4, v.slice(start, start + avail), 'hi');
  const cx = 4 + pos - start;
  G.put(r, cx, v[pos] || ' ', 'curs');
}

// The warned storm nearest you: on a track that passes within 15 mi if there is one,
// otherwise the closest warned cell.
function takeoverStorm() {
  if (!state.cells || !state.loc) return null;
  const { lat, lon } = state.loc;
  const near = nearPasses(state.cells, lat, lon, 15).filter(x => x.c.warned);
  if (near.length) return { c: near[0].c, p: near[0].p };
  let best = null;
  for (const c of state.cells) {
    if (!c.warned) continue;
    const p = passing(c, lat, lon, 1e4, 1e4) || null;
    const dKm = Math.hypot((c.lat - lat) * 111, (c.lon - lon) * 111 * Math.cos(lat * Math.PI / 180));
    if (dKm > 160) continue;
    if (!best || dKm < best.dKm) best = { c, p: null, dKm };
  }
  return best;
}
function stormLines(w) {
  const s = takeoverStorm();
  if (!s) return state.cells ? [] : wrap('Storm track: waiting for radar cell data...', w, 'mid');
  const { c, p } = s;
  const metric = settings.units === 'metric';
  const from = compass16c((c.toward + 180) % 360);
  const spd = metric ? `${Math.round(c.kmh)} km/h` : `${c.mph} mph`;
  const lines = [];
  if (p) {
    const where = p.side === 'over you' ? 'over you' : `${p.mi} mi ${p.side} of you`;
    lines.push(...wrap(p.min ? `STORM ETA ~${p.min} MIN FROM THE ${from}` : `STORM HERE NOW, FROM THE ${from}`, w, 'hi'));
    lines.push(...wrap(`Cell ${c.storm}: ${hazardText(c)}. Passes ${where}, moving ${compass16c(c.toward)} ${spd}.`, w, 'hi'));
  } else {
    const mi = Math.round(s.dKm / 1.609);
    const bearing = (Math.atan2((c.lon - state.loc.lon) * Math.cos(state.loc.lat * Math.PI / 180), c.lat - state.loc.lat) * 180 / Math.PI + 360) % 360;
    lines.push(...wrap(`Nearest warned storm: cell ${c.storm}, ${metric ? `${Math.round(s.dKm)} km` : `${mi} mi`} ${compass16c(bearing)}, moving ${compass16c(c.toward)} ${spd}. ${hazardText(c)}. Not on a track within 15 mi in the next hour.`, w, 'mid'));
  }
  return lines;
}

// Takeover radar: its own loop, centered between you and the warned storm.
const tkRadar = new AsciiRadar(() => { tkVersion++; });
let tkVersion = 0, tkCache = { key: null }, tkFor = '';
function drawTakeoverRadar(G, r0, c0, h, w) {
  if (!state.loc) return;
  const s = takeoverStorm();
  const { lat, lon } = state.loc;
  const cl = s && s.dKm !== undefined ? s.dKm : s ? Math.hypot((s.c.lat - lat) * 111, (s.c.lon - lon) * 111 * Math.cos(lat * Math.PI / 180)) : 0;
  const km = Math.max(60, Math.min(260, cl * 2.4)) / Math.max(10, w);
  const key0 = `${lat},${lon},${s ? s.c.id : ''},${w}`;
  if (tkFor !== key0) {
    tkFor = key0;
    tkRadar.center(lat, lon, km);
    if (s) {
      const [ax, ay] = merc(lat, lon), [bx, by] = merc(s.c.lat, s.c.lon);
      tkRadar.cx = (ax + bx) / 2; tkRadar.cy = (ay + by) / 2;
    }
    tkRadar.setWarnings(allAlerts());
    const shown = (state.cells || []).filter(c => c.strong).map(c => ({ ...c, track: track(c), big: c.tvs || c.meso || c.size >= 1 }));
    tkRadar.setCells(shown, s ? s.c.id : null);
    tkRadar.refresh();
  }
  const n = OFFSETS.length;
  tkRadar.frame = Math.min(Math.floor(Date.now() / 600) % (n + 3), n - 1);
  const key = `${tkRadar.frame}|${w}|${h}|${tkVersion}`;
  if (tkCache.key !== key) tkCache = { key, res: tkRadar.render(w - 2, h - 2) };
  tkCache.res.lines.forEach((ln, i) => { if (i < h - 2) G.line(r0 + 1 + i, c0 + 1, ln, w - 2); });
  const off = OFFSETS[tkRadar.frame];
  G.titledBox(r0, c0, h, w, `RADAR ${off ? `-${off} min` : 'latest'}`);
}

function drawTakeover(G) {
  const cls = flash ? 'flash' : 'line';
  for (let c = 0; c < cols; c++) { G.put(0, c, '#', cls); G.put(rows - 1, c, '#', cls); }
  for (let r = 0; r < rows; r++) { G.put(r, 0, '#', cls); G.put(r, cols - 1, '#', cls); G.put(r, 1, '#', cls); G.put(r, cols - 2, '#', cls); }
  // radar beside the text in landscape, under it in portrait
  const wideTk = cols >= 90;
  const radW = wideTk ? Math.min(60, Math.floor((cols - 8) * 0.42)) : cols - 8;
  const radH = wideTk ? rows - 7 : (rows >= 38 ? Math.min(16, Math.floor(rows * 0.32)) : 0);
  const w = wideTk ? cols - 8 - radW - 2 : cols - 8;
  const a = takeoverAlerts[0];
  const lines = [];
  const big = bigText('WARNING');
  if (big[0].length <= w) big.forEach(s => lines.push([seg(s, 'hi')]));
  else lines.push([seg('W A R N I N G', 'hi')]);
  lines.push([seg('')]);
  lines.push(...wrap(a.event.toUpperCase(), w, 'hi'));
  lines.push(...wrap(a.senderName || 'National Weather Service', w, 'mid'));
  lines.push(...wrap(`Until ${new Date(a.ends || a.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`, w));
  const sl = stormLines(w);
  if (sl.length) { lines.push([seg('-'.repeat(w), 'line')]); lines.push(...sl); }
  lines.push([seg('-'.repeat(w), 'line')]);
  lines.push(...wrap(a.headline || '', w));
  if (a.instruction) { lines.push([seg('-'.repeat(w), 'line')]); lines.push(...wrap(a.instruction, w, 'hi')); }
  lines.push([seg('-'.repeat(w), 'line')]);
  lines.push(...wrap(a.description || '', w, 'mid'));
  if (takeoverAlerts.length > 1) {
    lines.push([seg('-'.repeat(w), 'line')]);
    lines.push(...wrap(`${takeoverAlerts.length - 1} more warning(s) for this location: ${takeoverAlerts.slice(1).map(x => x.event).join(', ')}`, w));
  }
  const h = rows - 7 - (wideTk || !radH ? 0 : radH + 1);
  const maxOff = Math.max(0, lines.length - h);
  const off = Math.min(maxOff, Math.max(0, state.scroll.takeover || 0));
  state.scroll.takeover = off;
  for (let i = 0; i < h; i++) if (lines[off + i]) G.line(2 + i, 4, lines[off + i], w);
  scrollBar(G, 4 + w + (wideTk ? 0 : 1), 2, h, lines.length, off);
  if (radH >= 6) {
    if (wideTk) drawTakeoverRadar(G, 2, cols - 4 - radW, radH, radW);
    else drawTakeoverRadar(G, 2 + h + 1, 4, radH, radW);
  }
  mapRegion = null;
  layout.takeoverBody = { r0: 2, h, c0: 4, w };
  const label = takeoverAlerts.length > 1 ? 'ACKNOWLEDGE ALL' : 'ACKNOWLEDGE';
  G.line(rows - 4, 4, [seg(`[ ${label} ]`, 'inv', 'ack')], w);
}

// ------------------------------------------------------------------ clock mode
let clockOn = !!load('clockOn', false);
let exitUntil = 0;
let wakeLock = null;

async function requestWake() {
  try {
    if (navigator.wakeLock && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { wakeLock = null; }
}

let beforeClock = null;
function setClock(on) {
  if (on && !clockOn && state.home && !samePlace(state.loc, state.home)) {
    beforeClock = state.loc;
    setLocation({ ...state.home }, false);
  } else if (!on && clockOn && beforeClock) {
    const back = beforeClock;
    beforeClock = null;
    setLocation(back, false);
  }
  clockOn = on;
  save('clockOn', on);
  exitUntil = on ? Date.now() + 4000 : 0;
  if (on) { cmdEl.blur(); requestWake(); }
  else if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  draw();
}

function revealExit() {
  exitUntil = Date.now() + 5000;
  draw();
}

function isNight() {
  if (!state.loc) { const h = new Date().getHours(); return h < 7 || h >= 19; }
  const t = sunTimes(state.loc.lat, state.loc.lon);
  if (t.polar) return t.polar === 'night';
  const now = Date.now();
  return now < t.rise || now > t.set;
}

function nextHoursLine() {
  const hp = state.hourly?.periods?.filter(p => new Date(p.endTime) > Date.now()).slice(0, 6);
  if (!hp || !hp.length) return null;
  const temps = hp.map(p => p.temperature);
  const unit = hp[0].temperatureUnit;
  const f = t => fmtTempC({ value: unit === 'C' ? t : (t - 32) * 5 / 9, unitCode: 'degC' }, false);
  const lo = Math.min(...temps), hi = Math.max(...temps);
  const range = lo === hi ? `${f(lo)}${settings.units === 'metric' ? 'C' : 'F'}` : `${f(lo)}-${f(hi)}${settings.units === 'metric' ? 'C' : 'F'}`;
  const pops = hp.map(p => p.probabilityOfPrecipitation?.value ?? 0);
  const maxPop = Math.max(...pops);
  let rain = 'dry';
  if (maxPop >= 20) {
    const first = hp[pops.findIndex(v => v >= 20)];
    const firstIdx = hp.indexOf(first);
    rain = `rain chance ${maxPop}%${firstIdx > 0 ? ` after ${fmtHour(first.startTime).toUpperCase().replace(/(AM|PM)/, ' $1')}` : ''}`;
  }
  return `Next 6 hr: ${range}, ${rain}`;
}

// ------------------------------------------------------------------ clock extras
// Mini radar: its own ASCII radar around home at a fixed zoom, looping the live mosaic.
const miniRadar = new AsciiRadar(() => { miniVersion++; });
let miniVersion = 0;
let miniCache = { key: null, res: null };
let miniFor = null;
function miniFrame(night) {
  const n = OFFSETS.length;
  const step = night ? 1400 : 700;
  const k = Math.floor(Date.now() / step) % (n + 3);     // hold on the latest frame a moment
  return Math.min(k, n - 1);
}
function drawMiniRadar(G, r0, c0, h, w, night) {
  if (!state.loc) return;
  const key0 = `${state.loc.lat},${state.loc.lon}`;
  if (miniFor !== key0) {
    miniFor = key0;
    miniRadar.center(state.loc.lat, state.loc.lon, 240 / Math.max(10, w));   // about 240 km across
    miniRadar.setWarnings(allAlerts());
  }
  miniRadar.frame = miniFrame(night);
  const key = `${miniRadar.frame}|${w}|${h}|${miniVersion}|${state.cellSel}`;
  if (miniCache.key !== key) miniCache = { key, res: miniRadar.render(w, h) };
  const res = miniCache.res;
  // nothing in view: the big shutter turns in its place
  const latestEmpty = miniRadar.frame === OFFSETS.length - 1 ? !res.echo : miniCache.empty;
  if (miniRadar.frame === OFFSETS.length - 1 && !res.pending) miniCache.empty = !res.echo;
  if (latestEmpty && !res.pending) {
    const n = Math.min(15, h % 2 ? h : h - 1, Math.floor((w - 1) / 2) % 2 ? Math.floor((w - 1) / 2) : Math.floor((w - 1) / 2) - 1);
    if (n >= 5) {
      const art = shutter(n, (Date.now() / 1000) * (night ? 2 : 6), '%');
      const top = r0 + Math.floor((h - n) / 2), left = c0 + Math.floor((w - art[0].length) / 2);
      art.forEach((row, i) => { for (const mt of row.matchAll(/%+/g)) G.put(top + i, left + mt.index, mt[0], night ? 'dim' : 'mid'); });
    }
    return 'quiet';
  }
  res.lines.forEach((ln, i) => { if (i < h) G.line(r0 + i, c0, ln, w); });
  const off = OFFSETS[miniRadar.frame];
  return off ? `-${off} min` : 'latest';
}

// Data log: plain lines from real data, one every 20-40 seconds.
const clockLog = [];
const logQueue = [];
let nextLogAt = 0;
let fillerIdx = 0;
const logStamp = () => clockNow();
function queueLog(text, key) {
  if (key && logQueue.some(q => q.key === key)) return;
  logQueue.push({ text: ascii(text), key });
  if (logQueue.length > 8) logQueue.shift();
}
// Today's holiday for the clock. HOLIDAY TEST pretends it is another day for a minute and a half.
let holTest = null;                                      // {wall, at}
// {left} ms to midnight on New Year's Eve (negative after), real or rehearsed; null otherwise.
function newYear(now = Date.now()) {
  const test = holTest && now - holTest.at < 90e3;
  if (!test && !settings.holidays.on) return null;
  const left = hol.newYearIn(test ? holTest.wall + now - holTest.at : wallClock(now) + (now % 1000));
  return left == null ? null : { left, midnight: now + left, year: new Date((test ? holTest.wall : wallClock(now)) + 864e5).getUTCFullYear() };
}
function holiday() {
  const own = settings.holidays.own;
  if (holTest && Date.now() - holTest.at < 90e3) {
    const h = hol.holidayAt(holTest.wall + Date.now() - holTest.at, own);
    return h && { ...h, preview: true };
  }
  holTest = null;
  if (!settings.holidays.on) return null;
  if ((state.alerts || []).some(a => a.messageType !== 'Cancel' && /Warning$/.test(a.event || ''))) return null;   // not during a warning
  return hol.holidayAt(wallClock(), own);
}
function fillerLine() {
  const p = state.obs?.p;
  const opts = [];
  if (state.loc) {
    const t = sunTimes(state.loc.lat, state.loc.lon);
    if (t.rise) {
      const next = Date.now() < t.rise ? ['rises', t.rise] : Date.now() < t.set ? ['sets', t.set] : null;
      if (next) opts.push(`SUN ${next[0]} ${fmtTime(new Date(next[1]).toISOString())}, day length ${Math.floor((t.set - t.rise) / 3600e3)}h ${Math.round(((t.set - t.rise) % 3600e3) / 60e3)}m`);
    }
  }
  const ph = moonPhase();
  opts.push(`MOON ${moonName(ph)}, ${moonLit(ph)}% lit`);
  if (p) {
    if (p.windSpeed?.value != null) opts.push(`WIND ${p.windDirection?.value != null ? dir8(p.windDirection.value) : 'VRB'} ${fmtSpeed(p.windSpeed)}${p.windGust?.value ? ` gust ${fmtSpeed(p.windGust)}` : ''}`);
    if (p.barometricPressure?.value != null) opts.push(`PRES ${fmtPressure(p.barometricPressure)}`);
    if (p.dewpoint?.value != null) opts.push(`DEW ${fmtTempC(p.dewpoint)}${p.relativeHumidity?.value != null ? `  RH ${Math.round(p.relativeHumidity.value)}%` : ''}`);
    if (p.visibility?.value != null) opts.push(`VIS ${fmtDistance(p.visibility)}`);
  }
  const al = (state.alerts || []).filter(a => a.messageType !== 'Cancel');
  opts.push(alertsDown(state) || !state.alerts ? 'ALERTS not updating, check weather.gov' : al.length ? `ALERTS ${al.map(a => a.event).join(', ')}` : 'ALERTS none active');
  const h = holiday();
  if (h) opts.push(...hol.logLines(h, hol.nextHoliday(h.wall, settings.holidays.own)));
  return opts[fillerIdx++ % opts.length];
}
function stepLog(maxLines) {
  if (Date.now() < nextLogAt && clockLog.length) return;
  const q = logQueue.shift();
  clockLog.push(`${logStamp()} ${q ? q.text : fillerLine()}`);
  ambient.relay();
  while (clockLog.length > Math.max(4, maxLines)) clockLog.shift();
  nextLogAt = Date.now() + 20e3 + Math.random() * 20e3;
}
// feed the log from data updates
function noteForLog(key) {
  const p = state.obs?.p;
  if (key === 'obs' && p) {
    const ts = p.timestamp;
    if (ts && ts !== noteForLog.obsTs) {
      noteForLog.obsTs = ts;
      queueLog(`OBS ${state.obs.station?.id || ''} ${fmtTempC(p.temperature)} ${ascii(p.textDescription || '')}${p.windSpeed?.value != null ? `, wind ${fmtSpeed(p.windSpeed)}` : ''}`, 'obs');
    }
  }
  if (key === 'radar') queueLog(`RADAR mosaic updated ${fmtTime(new Date().toISOString())}`, 'radar');
  if (key === 'ltg' && state.ltg) {
    const t = ltgText(state.ltg);
    if (t !== noteForLog.ltg) { noteForLog.ltg = t; queueLog(`LTG ${t.replace(/^Lightning /, '')}`, 'ltg'); }
  }
  if (key === 'cells' && state.cells) {
    const n = state.cells.filter(c => c.strong).length;
    const line = cellLine(state);
    const t = line ? `CELL ${line.replace(/^Cell /, '')}` : `CELLS ${n} strong cell${n === 1 ? '' : 's'} tracked nationwide`;
    if (t !== noteForLog.cells) { noteForLog.cells = t; queueLog(t, 'cells'); }
  }
  if (key === 'alerts') {
    const al = (state.alerts || []).filter(a => a.messageType !== 'Cancel').map(a => a.event).join(', ');
    if (al !== noteForLog.alerts) { noteForLog.alerts = al; queueLog(al ? `ALERT ${al}` : 'ALERTS none active', 'alerts'); }
  }
}

// Labels for the sky window's day arc: sunrise and sunset at the ends, and how much the day
// grew or shrank since yesterday. At night it shows the next sunrise.
function dayArc() {
  if (!state.loc) return null;
  const { lat, lon } = state.loc;
  const now = Date.now();
  const t = sunTimes(lat, lon);
  if (!t.rise) return null;
  const y = sunTimes(lat, lon, new Date(now - 86400e3));
  const hm = ms => fmtTime(new Date(ms).toISOString()).replace(/\s?(AM|PM)$/i, (x, ap) => ap[0].toLowerCase());
  const sec = Math.round(((t.set - t.rise) - (y.set - y.rise)) / 1000);
  const dl = `${sec >= 0 ? '+' : '-'}${Math.floor(Math.abs(sec) / 60)}m${String(Math.abs(sec) % 60).padStart(2, '0')}s`;
  if (now > t.set) {
    const n = sunTimes(lat, lon, new Date(now + 86400e3));
    const sn = Math.round(((n.set - n.rise) - (t.set - t.rise)) / 1000);
    return { left: `rise ${hm(n.rise)}`, right: '', mid: `${sn >= 0 ? '+' : '-'}${Math.floor(Math.abs(sn) / 60)}m${String(Math.abs(sn) % 60).padStart(2, '0')}s` };
  }
  if (now < t.rise) return { left: `rise ${hm(t.rise)}`, right: '', mid: dl };
  return { left: hm(t.rise), right: hm(t.set), mid: dl };
}

// Rain since local midnight: the station's hourly reports when it has any, otherwise the
// Open-Meteo estimate for this spot.
function rainToday() {
  if (!state.meta?.timeZone) return null;
  const [mid] = localDay(Date.now());
  let st = 0, stAny = false;
  if (state.hist) {
    const per = {};
    for (const p of state.hist) {
      const ts = new Date(p.timestamp).getTime();
      const v = p.precipitationLastHour?.value;
      if (ts < mid || v == null) continue;
      const mm = v * (p.precipitationLastHour.unitCode?.endsWith(':m') ? 1000 : 1);
      const k = Math.floor((ts - 7 * 60e3) / 3600e3);     // the :53 report and its specials share an hour
      per[k] = Math.max(per[k] || 0, mm);
      stAny = true;
    }
    st = Object.values(per).reduce((a, b) => a + b, 0);
  }
  let est = null;
  if (state.rainEst) {
    est = 0;
    state.rainEst.time.forEach((t, i) => { if (t > mid && t <= Date.now() + 1800e3) est += state.rainEst.precip[i] || 0; });
  }
  if (stAny && st > 0) return { mm: st, est: false };
  if (est != null && est >= 0.25) return { mm: est, est: true };
  if (stAny || est != null) return { mm: 0, est: !stAny };
  return null;
}
function rainLine(bw) {
  const r = rainToday();
  if (!r) return null;
  const metric = settings.units === 'metric';
  const v = metric ? `${r.mm < 10 ? r.mm.toFixed(1) : Math.round(r.mm)} mm` : `${(r.mm / 25.4).toFixed(2)} in`;
  const full = metric ? 25.4 : 25.4;                    // the bar fills at 1 inch (25 mm), then rescales
  const scale = Math.max(full, r.mm);
  const n = Math.max(6, Math.min(12, bw - 4 - 22));
  const k = Math.round((r.mm / scale) * n);
  return `RAIN TODAY ${v}${r.est ? ' est' : ''} [${'#'.repeat(k)}${'-'.repeat(n - k)}]`;
}

// After 8 PM: tomorrow's high and low, rain chance, conditions and sunrise.
function tomorrowLine() {
  if (!state.fc?.periods || !state.meta?.timeZone || !state.loc) return null;
  const hr = localHour(Date.now());
  if (hr < 20) return null;
  const [, end] = localDay(Date.now());
  const ps = state.fc.periods;
  const day = ps.find(p => p.isDaytime && new Date(p.startTime).getTime() >= end - 3600e3);
  const night = ps.find(p => !p.isDaytime && new Date(p.startTime).getTime() < end && new Date(p.endTime).getTime() > Date.now());
  if (!day) return null;
  const f = p => fmtFcTemp(p.temperature, p.temperatureUnit, false);
  const pop = day.probabilityOfPrecipitation?.value;
  const rise = sunTimes(state.loc.lat, state.loc.lon, new Date(end + 12 * 3600e3)).rise;
  return `TOMORROW ${f(day)}${night ? `/${f(night)}` : ''}${settings.units === 'metric' ? 'C' : 'F'}  ${ascii(day.shortForecast || '')}${pop ? `, rain ${pop}%` : ''}${rise ? `. Sunrise ${fmtTime(new Date(rise).toISOString())}` : ''}`;
}

// The optional lines, by id: each returns [{t, c}]. Which show, and in what order, is
// settings.clockLines (SYS, Clock lines).
const CLOCK_LINE = {
  hours: () => [nextHoursLine()].map(t => t && { t }),
  rain: () => [rainLine(cols >= 90 ? 40 : Math.min(cols - 4, 76))].map(t => t && { t }),
  tomorrow: () => [tomorrowLine()].map(t => t && { t }),
  work: x => (x.on === 'run' && !wk.current() ? [] : [P.workLine()]),       // 'run': only during a shift
  timers: () => timerLines().map(t => ({ t, c: 'hi' })),
  wear: () => [P.wearLine(state)],
  ride: () => [P.rideLine(state)],
  todos: () => nt.openTodos().slice(0, 3).map(n => ({ t: `TODO ${ascii(n.text)}` })),
  world: () => { const t = (settings.worldClocks || []).slice(0, 3).map(c => `${c.name.toUpperCase()} ${P.worldTime(c.tz)}`).join('   '); return t ? [{ t }] : []; },
  system: () => { const s = ambient.dronePlaying(); return s ? [{ t: `SYSTEM ${String(s.n).padStart(2, '0')} ${s.name}`, c: 'dim' }] : []; },
};
function clockLineEdit(arg) {
  const [id, what] = arg.split(':');
  const ls = settings.clockLines, i = ls.findIndex(x => x.id === id);
  if (i < 0) return;
  if (what === 'up' || what === 'down') {
    const j = i + (what === 'up' ? -1 : 1);
    if (j < 0 || j >= ls.length) return;
    [ls[i], ls[j]] = [ls[j], ls[i]];
  } else if (id === 'work') ls[i].on = ls[i].on === 'run' ? true : ls[i].on ? false : 'run';
  else ls[i].on = !ls[i].on;
  saveSettings();
  invalidate();
}

let ytRect = null;                      // where the midnight video goes, in cells; null: off screen
function placeVideo() {
  const el = $('#yt'), show = clockOn && ytRect && !takeoverAlerts.length && !(alarm && !alarm.snoozeUntil);
  if (!show) { if (el.style.left !== '-9999px') el.style.left = '-9999px'; return; }
  // YouTube's player needs at least 200 x 200
  const { r, c, w, h } = ytRect, pw = Math.max(200, w * cw), ph = Math.max(200, h * screen.lh);
  const set = { left: `${Math.min(c * cw, Math.max(0, cols * cw - pw))}px`, top: `${Math.min(r * screen.lh, Math.max(0, rows * screen.lh - ph))}px`, width: `${pw}px`, height: `${ph}px` };
  for (const k of Object.keys(set)) if (el.style[k] !== set[k]) el.style[k] = set[k];
}
function drawNyMsg(G, m) {
  G.put(rows - 2, Math.max(0, Math.floor((cols - m.t.length) / 2)), m.t, m.a ? 'inv' : 'hi', m.a || '');
}
// The last ten seconds, then the year with fireworks, over the whole screen
function drawMidnight(G, ny, msg) {
  const video = nye.videoVisible(), side = video && cols > rows * 2.6;
  const vh = Math.ceil(200 / screen.lh) + 2, vw = Math.max(Math.ceil(200 / cw) + 2, Math.floor(cols * 0.4));
  const W = side ? cols - vw - 1 : cols, H = (video && !side ? rows - Math.max(vh, Math.floor(rows * 0.4)) - 1 : rows) - 2;
  if (video) {
    const b = side ? { r: 1, c: W, w: vw, h: rows - 3 } : { r: H + 1, c: 2, w: cols - 4, h: rows - H - 3 };
    G.titledBox(b.r, b.c, b.h, b.w, 'VIDEO');
    ytRect = { r: b.r + 1, c: b.c + 1, w: b.w - 2, h: b.h - 2 };
  }
  const over = ny.left <= 0, text = String(over ? ny.year : Math.ceil(ny.left / 1000));
  if (over) hol.fireworks((r, c, s, k) => { if (r >= 0 && r < H && c >= 0 && c + s.length <= W) G.put(r, c, s, k); }, W, H, Date.now() / 1000);
  let sc = 1;
  while (bigText(text)[0].length * (sc + 1) <= W - 4 && 5 * (sc + 1) <= H - (over ? 4 : 2)) sc++;
  const big = bigTextScaled(text, sc), r0 = Math.max(0, Math.floor((H - big.length - (over ? 2 : 0)) / 2)), c0 = Math.floor((W - big[0].length) / 2);
  big.forEach((row, i) => [...row].forEach((ch, j) => { if (ch !== ' ') G.put(r0 + i, c0 + j, ch, 'hi'); }));
  if (over) G.put(r0 + big.length + 1, Math.floor((W - 14) / 2), 'HAPPY NEW YEAR', 'hi');
  if (msg) drawNyMsg(G, msg);
}
function drawClock(G) {
  const night = isNight();
  document.body.classList.add('clock');
  document.body.classList.toggle('night', night);
  const cp = clockParts();
  const fest = holiday();
  const ny = newYear(), nyMsg = nye.message(ny?.midnight ?? null);
  ytRect = null;
  if (ny && ny.left <= 10e3 && ny.left > -12e3) return drawMidnight(G, ny, nyMsg);
  const counting = !!ny && ny.left > 0 && ny.left <= 3600e3;
  const secs = counting ? Math.ceil(ny.left / 1000) : 0;
  const time = counting ? `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}` : `${cp.h}:${cp.m}`;
  const m = Number(cp.m);
  // conditions panel lines
  const info = [];
  const p = state.obs?.p;
  if (p) info.push([seg(`${fmtTempC(p.temperature)}  ${ascii(localSky(state).text)}`.trim(), 'hi')]);
  // urgent weather first, so a full panel never cuts it off
  const ol = outlookText(state.outlook);
  if (ol && !/No rain/.test(ol)) info.push([seg(ol, 'hi')]);
  const st = stormText(state.storm);
  if (st && state.storm && !state.storm.none && !state.storm.blocked) info.push([seg(st, 'hi')]);
  const cline = cellLine(state);
  if (cline) info.push([seg(cline, 'hi')]);
  if (state.ltg?.nearest) info.push([seg(ltgText(state.ltg), 'hi')]);
  for (const x of settings.clockLines) if (x.on) for (const ln of CLOCK_LINE[x.id]?.(x) || []) if (ln) info.push([seg(ln.t, ln.c || 'mid')]);
  const tick_ = nyMsg ? ' ' : tickerText() || (tickerExtras().length ? ' ' : '');
  const bottom = tick_ ? 3 : 1;
  const usable = rows - bottom - 1;                        // rows 1..usable
  const wide = cols >= 90 || (cols >= 70 && cols > rows * 2.6);
  // burn-in drift: one cell or row every few minutes
  const dy = (Math.floor(m / 4) % 2), dx = cols > 60 ? (Math.floor(m / 6) % 2) : 0;

  const side = counting ? 0 : Math.max(cp.s.length + 1, cp.ampm.length) + 2;
  const timeBox = (bw, maxH) => {
    let scale = 1;
    for (const sc of [3, 2]) if (bigText(time)[0].length * sc + side <= bw - 4 && 5 * sc + 2 <= maxH) { scale = sc; break; }
    return bigTextScaled(time, scale);
  };
  const drawTime = (r0, c0, bw, big) => {
    G.box(r0, c0, big.length + 2, bw);
    if (hol.lightsOn(fest)) for (let i = 1; i < bw - 1; i++) { const b = hol.bulb(i, Date.now()); if (b) G.put(r0, c0 + i, b.ch, b.on ? 'hi' : 'dim'); }
    const tw = big[0].length + side;
    const tl = c0 + Math.floor((bw - tw) / 2);
    big.forEach((row, i) => G.put(r0 + 1 + i, tl, row, 'hi'));
    if (!counting) {
      G.put(r0 + 1, tl + big[0].length + 2, `:${cp.s}`, 'mid');
      G.put(r0 + big.length, tl + big[0].length + 2, cp.ampm, 'mid');
    }
    return big.length + 2;
  };
  const condLines = bw => [[seg(`${dateLine().toUpperCase()}${counting ? `  ${cp.h}:${cp.m}:${cp.s} ${cp.ampm}` : ''}`, 'mid')], ...(fest ? wrap(ascii(counting ? 'NEW YEAR\'S EVE' : fest.greet), bw - 4, 'hi') : []), ...(alarmLabel() ? [[seg(alarmLabel(), 'mid')]] : []), ...info.flatMap(ln => wrap(ln.map(x => x.t).join(''), bw - 4, ln[0].c))];
  const drawCond = (r0, c0, bw, lines, maxH) => {
    const shown = lines.slice(0, Math.max(1, maxH - 2));
    G.box(r0, c0, shown.length + 2, bw);
    shown.forEach((ln, i) => G.line(r0 + 1 + i, c0 + 2, ln, bw - 4));
    return shown.length + 2;
  };
  const skyOpts = (w, h) => ({
    w, h, now: Date.now(), night,
    sun: state.loc ? sunTimes(state.loc.lat, state.loc.lon) : null,
    sky: localSky(state),
    windFrom: p?.windDirection?.value ?? null,
    windMph: p?.windSpeed?.value != null ? p.windSpeed.value / 1.609 : 5,
    ltgNear: !!state.ltg?.nearest,
    arc: dayArc(), fest,
  });
  const drawSky = (r0, c0, bw, bh) => {
    G.titledBox(r0, c0, bh, bw, 'SKY');
    skyScene(skyOpts(bw - 2, bh - 2)).forEach((ln, i) => G.line(r0 + 1 + i, c0 + 1, ln, bw - 2));
  };
  const drawRadarBox = (r0, c0, bw, bh) => {
    if (nye.videoVisible()) { G.titledBox(r0, c0, bh, bw, 'VIDEO'); ytRect = { r: r0 + 1, c: c0 + 1, w: bw - 2, h: bh - 2 }; return; }
    const what = drawMiniRadar(G, r0 + 1, c0 + 1, bh - 2, bw - 2, night);
    G.titledBox(r0, c0, bh, bw, what === 'quiet' ? 'RADAR  no rain nearby' : what ? `RADAR ${what}` : 'RADAR');
  };
  const drawLog = (r0, c0, w, n) => {
    stepLog(n);
    clockLog.slice(-n).forEach((ln, i) => G.put(r0 + i, c0, ln.slice(0, w), i === Math.min(n, clockLog.length) - 1 ? 'mid' : 'dim'));
  };

  if (wide) {
    // landscape: sky | time + conditions + log | radar, all the same height, time in the middle
    const sideW = Math.max(18, Math.floor((cols - 4) * (cols >= 110 ? 0.25 : 0.27)));
    let mw = cols - 4 - 2 * sideW - 2;
    const big = timeBox(mw, Math.max(7, Math.floor(usable * 0.45)));
    const timeW = Math.min(mw, big[0].length + side + 6);
    const c0 = 2 + dx;
    const midC = c0 + sideW + 1;
    const top = 1 + dy;
    const H = usable - top + 1;
    drawSky(top, c0, sideW, H);
    drawRadarBox(top, midC + mw + 1, sideW, H);
    // middle stack (time panel, conditions, log) centered vertically, text aligned to the panel
    const tl = midC + Math.floor((mw - timeW) / 2);
    const tx = tl + 1, tw = midC + mw - tx;
    const cl = condLines(tw + 4);
    // the log gives up its rows when the lines need them
    const free = H - (big.length + 2) - 1;
    const logN = cl.length > free - 4 ? 0 : 3;
    const room = logN ? free - logN - 1 : free;
    const condN = Math.max(1, Math.min(cl.length, room));
    const stackH = big.length + 2 + 1 + condN + (logN ? 1 + logN : 0);
    const r0 = top + Math.max(0, Math.floor((H - stackH) / 2));
    let r = r0 + drawTime(r0, tl, timeW, big) + 1;
    cl.slice(0, condN).forEach((ln, i) => G.line(r + i, tx, ln, tw));
    r += condN + 1;
    if (logN && r + logN <= top + H) drawLog(r, tx, tw, logN);
  } else {
    // portrait: stacked; lowest priority dropped first (log, radar, sky)
    const bw = Math.min(cols - 4, 76);
    const left = Math.max(1, Math.floor((cols - bw) / 2) + dx);
    let r = 1 + dy;
    const big = timeBox(bw, 17);
    r += drawTime(r, left, bw, big);
    const cl = condLines(bw);
    // the lines may take what they need while a small sky and radar still fit under them
    r += drawCond(r, left, bw, cl, Math.max(12, usable - r + 1 - 13));
    const rest = usable - r + 1;
    const vid = Math.ceil(200 / screen.lh) + 2;              // rows the video needs
    const skyH = nye.videoVisible() ? (rest - vid >= 6 ? Math.min(10, rest - vid) : 0) : fest && rest >= 18 ? 10 : rest >= 8 ? Math.min(9, Math.max(6, Math.floor(rest * 0.32))) : 0;   // taller for holiday scenes
    const logN = rest - skyH >= (nye.videoVisible() ? vid + 3 : 10) ? 3 : 0;
    const radH = rest - skyH - logN;
    if (skyH) { drawSky(r, left, bw, skyH); r += skyH; }
    if (radH >= 6) { drawRadarBox(r, left, bw, radH); r += radH; }
    if (logN) drawLog(r, left + 1, bw - 2, logN);
  }

  if (nyMsg) drawNyMsg(G, nyMsg);
  // brief ticker along the bottom; slower at night
  else if (tick_) {
    const tw2 = cols - 4;
    const text = [tick_, ...tickerExtras()].map(t => `${t}     ***     `).join('');
    const step = night ? 600 : 220;
    const off = Math.floor(Date.now() / step) % text.length;
    const shown = (text + text).slice(off, off + tw2).padEnd(tw2);
    G.put(rows - 2, 2, shown, night ? 'mid' : '');
  }
  if (Date.now() < exitUntil) {
    const label = '[ EXIT CLOCK ]';
    const snd = `[ SOUND ${settings.ambient.on ? 'ON' : 'OFF'} ]`;
    const sl = settings.ambient.sleep;
    const left = sleepAt ? Math.max(1, Math.ceil((sleepAt - Date.now()) / 60e3)) : 0;
    const slp = `[ SLEEP ${sl ? (left ? `${left}m` : sl) : 'OFF'} ]`;
    const r = rows - (tick_ ? 4 : 2);
    const one = label.length + snd.length + slp.length + 4 <= cols - 2;
    const c = Math.floor((cols - label.length - snd.length - (one ? slp.length + 2 : 0) - 2) / 2);
    G.put(r, c, label, 'inv', 'clockexit');
    G.put(r, c + label.length + 2, snd, settings.ambient.on ? 'inv' : 'hi', 'amb');
    if (one) G.put(r, c + label.length + snd.length + 4, slp, sl ? 'inv' : 'hi', 'sleepcycle');
    else G.put(r - 1, Math.floor((cols - slp.length) / 2), slp, sl ? 'inv' : 'hi', 'sleepcycle');
  } else if (needTap()) {
    const msg = 'TAP FOR SOUND';
    G.put(rows - (tick_ ? 4 : 2), Math.floor((cols - msg.length) / 2), msg, 'dim');
  }
}


// ------------------------------------------------------------------ dim schedule
// Brightness follows the sun: full in daylight, fading through dusk to dark amber, then deep
// red through the middle of the night, and back up through dawn. Warnings and the alarm
// put it back to full.
const PAL = {
  day: { fg: '#c39d38', hi: '#e6c464', mid: '#9a7a2c', dim: '#86622a', line: '#7f6422', bg: '#1c1103' },
  night: { fg: '#7a5214', hi: '#946318', mid: '#5e3f10', dim: '#4a320c', line: '#3e2a0a', bg: '#0d0801' },
  red: { fg: '#6e2410', hi: '#8a2e14', mid: '#53190a', dim: '#401307', line: '#341006', bg: '#070100' },
};
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixHex = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
function dimLevel() {
  const ny = newYear();
  if (ny && ny.left < 5 * 60e3 && ny.left > -15 * 60e3) return { t1: 0, t2: 0 };      // bright around midnight
  if (takeoverAlerts.length || (alarm && !alarm.snoozeUntil)) return { t1: 0, t2: 0 };
  // no location yet: guess from the device's time zone
  const alt = state.loc ? sunAltitude(state.loc.lat, state.loc.lon) : sunAltitude(35, -new Date().getTimezoneOffset() / 4);
  const cl = v => Math.max(0, Math.min(1, v));
  // deep red over the middle of the night: from -12 degrees down to partway to the sun's
  // lowest point tonight, which is much deeper in winter than in summer
  let nadir = -50;
  if (state.loc) {
    const t = sunTimes(state.loc.lat, state.loc.lon);
    if (t.rise) nadir = sunAltitude(state.loc.lat, state.loc.lon, (t.rise + t.set) / 2 + 12 * 3600e3);
  }
  const span = Math.max(8, (-12 - nadir) * 0.6);
  return { t1: cl((6 - alt) / 18), t2: cl((-12 - alt) / span), alt };
}
let dimKey = '';
function applyDim() {
  const b = document.body.style;
  if (!clockOn) {
    if (dimKey) { for (const k of ['--fg', '--fg-hi', '--fg-mid', '--fg-dim', '--line', '--dim-bg', '--dim-op']) b.removeProperty(k); dimKey = ''; }
    return;
  }
  const { t1, t2 } = dimLevel();
  const key = `${t1.toFixed(2)}|${t2.toFixed(2)}`;
  if (key === dimKey) return;
  dimKey = key;
  const at = k => t2 > 0 ? mixHex(PAL.night[k], PAL.red[k], t2) : mixHex(PAL.day[k], PAL.night[k], t1);
  b.setProperty('--fg', at('fg')); b.setProperty('--fg-hi', at('hi')); b.setProperty('--fg-mid', at('mid'));
  b.setProperty('--fg-dim', at('dim')); b.setProperty('--line', at('line'));
  b.setProperty('--dim-bg', at('bg'));
  b.setProperty('--dim-op', String(t1));
  document.body.classList.toggle('dimfx', t1 >= 0.5);
}

// ------------------------------------------------------------------ wake alarm and chime
let alarm = null;                       // {base, eff, shift, snoozeUntil} while ringing or snoozed
const alarmRun = load('alarmRun', { done: 0 });
let ambientHold = 0;                    // after the alarm, ambience waits for the next sunset
function tzParts(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: state.meta?.timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, dow: wake.DAY_KEYS.indexOf(p.weekday.toUpperCase()) };
}
function nextAlarm(now = Date.now()) {
  const a = settings.alarm;
  if (!a.on || !a.days.some(Boolean)) return null;
  const [H, M] = a.time.split(':').map(Number);
  for (let i = -1; i <= 8; i++) {
    const p = tzParts(now + i * 86400e3);
    if (!a.days[p.dow]) continue;
    const base = zonedToUtc(p.y, p.mo, p.d, H, M);
    if (base <= alarmRun.done) continue;
    const shift = a.shift ? wake.weatherShift(state.hourly?.periods, base, base + 2 * 3600e3) : null;
    const eff = base - (shift ? shift.min * 60e3 : 0);
    if (eff + 30 * 60e3 < now) continue;          // missed by more than half an hour (app was closed)
    return { base, eff, shift };
  }
  return null;
}
const fmtAt = ms => fmtTime(new Date(ms).toISOString()).toUpperCase().replace(/\s?(AM|PM)$/, ' $1');
function alarmLabel() {
  if (alarm?.snoozeUntil) return `SNOOZED UNTIL ${fmtAt(alarm.snoozeUntil)}`;
  const na = nextAlarm();
  if (!na || na.eff - Date.now() > 24 * 3600e3) return null;
  return `ALARM ${fmtAt(na.eff)}${na.shift ? ` (${na.shift.label}, -${na.shift.min})` : ''}`;
}
function ringAlarm() {
  ambient.stop(1);
  ambientHold = state.loc ? sunTimes(state.loc.lat, state.loc.lon).set || Date.now() + 12 * 3600e3 : Date.now() + 12 * 3600e3;
  if (!takeoverAlerts.length) wake.ringTone(audio.context(), settings.alarm.tone);
  if (clockOn) requestWake();
  draw();
}
function alarmTick() {
  const now = Date.now();
  if (alarm) {
    if (alarm.snoozeUntil && now >= alarm.snoozeUntil) { alarm.snoozeUntil = 0; ringAlarm(); log('Alarm (snooze over)'); }
    else if (!alarm.snoozeUntil && takeoverAlerts.length && wake.toneRunning()) wake.stopTone();
    else if (!alarm.snoozeUntil && !takeoverAlerts.length && !wake.toneRunning()) {
      // the tone gives up after 10 minutes; leave the alarm handled
      if (now - alarm.eff > 10 * 60e3 + (alarm.rang || 0)) dismissAlarm(false);
      else wake.ringTone(audio.context(), settings.alarm.tone);
    }
    return;
  }
  const na = nextAlarm(now);
  if (na && now >= na.eff) {
    alarm = { ...na, snoozeUntil: 0 };
    log(`Alarm ${fmtAt(na.base)}${na.shift ? `, ${na.shift.min} min early for ${na.shift.label.toLowerCase()}` : ''}`);
    ringAlarm();
  }
}
function snoozeAlarm() {
  if (!alarm) return;
  wake.stopTone();
  alarm.snoozeUntil = Date.now() + 9 * 60e3;
  alarm.rang = (alarm.rang || 0) + 9 * 60e3;
  log(`Snoozed until ${fmtAt(alarm.snoozeUntil)}`);
  draw();
}
function dismissAlarm(brief = true) {
  if (!alarm) return;
  wake.stopTone();
  alarmRun.done = alarm.base;
  save('alarmRun', alarmRun);
  alarm = null;
  log('Alarm dismissed');
  if (brief) { if (clockOn) setClock(false); show('brief'); }
  draw();
}
function drawAlarm(G) {
  const cp = clockParts();
  const big = bigText(`${cp.h}:${cp.m}`);
  const lines = [];
  let r = Math.max(1, Math.floor((rows - big.length - 10) / 2));
  if (big[0].length <= cols - 4) big.forEach(row => { G.put(r++, Math.floor((cols - row.length) / 2), row, flash ? 'hi' : ''); });
  else G.put(r++, Math.floor((cols - 5) / 2), `${cp.h}:${cp.m}`, 'hi');
  r++;
  const ctr = (t, c) => { if (t) G.put(r++, Math.max(1, Math.floor((cols - t.length) / 2)), t.slice(0, cols - 2), c); };
  ctr(`${cp.ampm}  ${dateLine().toUpperCase()}`, 'mid');
  r++;
  ctr(alarm.shift ? `EARLY BY ${alarm.shift.min} MIN: ${alarm.shift.label}` : 'WAKE ALARM', 'hi');
  const p = state.obs?.p;
  if (p) ctr(`${fmtTempC(p.temperature)}  ${ascii(localSky(state).text)}`.trim(), 'mid');
  r += 2;
  const sn = '[ SNOOZE 9 MIN ]', ds = '[ DISMISS ]';
  const c = Math.floor((cols - sn.length - ds.length - 3) / 2);
  G.put(r, c, sn, 'inv', 'alarmsnooze');
  G.put(r, c + sn.length + 3, ds, 'hi', 'alarmdismiss');
  void lines;
}
let lastChime = '';
function chimeTick() {
  if (!clockOn || !settings.chime.on || takeoverAlerts.length || alarm) return;
  const cp = clockParts();
  const key = `${cp.h}${cp.ampm}`;
  if (cp.m !== '00') { lastChime = ''; return; }
  if (lastChime === key) return;
  lastChime = key;
  if (nye.sounding()) return;                              // not over the midnight music
  const c = audio.context();
  if (!ambient.isRunning()) { try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* iOS 17+ */ } }
  wake.chime(c);
}
setInterval(() => { alarmTick(); chimeTick(); }, 1000);

async function alarmCommand(A) {
  const a = settings.alarm;
  const m = /^(\d{1,2}):?(\d{2})\s*(AM|PM)?$/.exec(A);
  const dayMap = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
  if (A === 'ON' || A === 'OFF' || !A) a.on = A ? A === 'ON' : !a.on;
  else if (m) {
    let h = +m[1] % 12;
    if (!m[3]) h = +m[1] % 24; else if (m[3] === 'PM') h += 12;
    if (+m[2] > 59) return log('Usage: ALARM 6:30 AM');
    a.time = `${String(h).padStart(2, '0')}:${m[2]}`;
    a.on = true;
  } else if (/^SHIFT\s+[+-]?\d+$/.test(A)) {
    const [h, mm] = a.time.split(':').map(Number);
    const t = (((h * 60 + mm + +A.split(/\s+/)[1]) % 1440) + 1440) % 1440;
    a.time = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  } else if (/^TONE\s+/.test(A)) {
    const t = A.split(/\s+/)[1];
    if (!wake.TONES.includes(t)) return log(`Tones: ${wake.TONES.join(', ')}`);
    a.tone = t;
  } else if (/^WEATHER\s+(ON|OFF)$/.test(A)) a.shift = A.endsWith('ON');
  else if (/^DAYS\s+/.test(A)) {
    const d = A.replace(/^DAYS\s+/, '');
    if (d === 'ALL' || d === 'DAILY') a.days = [1, 1, 1, 1, 1, 1, 1].map(Boolean);
    else if (d === 'WEEKDAYS') a.days = [0, 1, 1, 1, 1, 1, 0].map(Boolean);
    else if (d === 'WEEKENDS') a.days = [1, 0, 0, 0, 0, 0, 1].map(Boolean);
    else {
      const ks = d.split(/[\s,]+/);
      if (!ks.every(k => k in dayMap)) return log('Usage: ALARM DAYS WEEKDAYS|WEEKENDS|ALL or ALARM DAYS MON,TUE,FRI');
      a.days = wake.DAY_KEYS.map(k => ks.includes(k));
    }
  } else if (/^DAY\s+\w{3}$/.test(A)) {
    const i = dayMap[A.slice(4)];
    if (i == null) return log('Usage: ALARM DAY MON');
    a.days[i] = !a.days[i];
  } else if (A === 'TEST') {
    if (wake.toneRunning() && !alarm) { wake.stopTone(); return log('Alarm tone test stopped'); }
    audio.unlock();
    wake.ringTone(audio.context(), a.tone, 8000);
    return log(`Alarm tone test: ${a.tone.toLowerCase()} for 8 seconds`);
  } else if (A === 'SNOOZE') return snoozeAlarm();
  else if (A === 'DISMISS' || A === 'STOP') return dismissAlarm();
  else return log('Usage: ALARM 6:30 AM, ALARM ON|OFF, ALARM TONE BEEPER|BUZZER|BELL, ALARM DAYS WEEKDAYS, ALARM WEATHER ON|OFF, ALARM TEST');
  saveSettings();
  audio.unlock();
  const na = nextAlarm();
  log(a.on ? `Alarm ${fmtClock(a.time)}, ${a.days.every(Boolean) ? 'every day' : wake.DAY_KEYS.filter((k, i) => a.days[i]).join(' ')}, ${a.tone.toLowerCase()}${a.shift ? ', earlier for bad weather' : ''}${na ? `. Next: ${new Date(na.eff).toLocaleDateString([], { weekday: 'short' })} ${fmtAt(na.eff)}` : ''}. Rings only while EET is open.` : 'Alarm off');
  invalidate();
}

// ------------------------------------------------------------------ reminders and timers
// Timers ring in the app with the alarm tone (the push server also notifies, for when EET
// is closed). The warning before a timer ends is a log line and a soft chime in the app.
let timerRing = null;
function timeTick() {
  const now = Date.now();
  for (const t of tk.items) {
    if (t.kind !== 'timer') continue;
    if (t.warn && !tk.rung[`${t.id}w`] && now >= t.at - t.warn * 60e3 && now < t.at && t.at - t.warn * 60e3 > (t.made || 0)) {
      tk.markRung(`${t.id}w`);
      log(`${t.text || 'Timer'}: ${t.warn} min left`);
      try { wake.chime(audio.context()); } catch { /* audio not ready */ }
    }
    if (!tk.rung[t.id] && now >= t.at && now - t.at < 10 * 60e3) {
      tk.markRung(t.id);
      timerRing = t;
      log(`Timer done${t.text ? `: ${t.text}` : ''}`);
      if (!takeoverAlerts.length) wake.ringTone(audio.context(), settings.alarm.tone, 120e3);
      draw();
    }
  }
  if (timerRing && !wake.toneRunning() && now - timerRing.at > 120e3) stopTimerRing();
  if (Math.floor(now / 1000) % 30 === 0) tk.prune(now);
}
function stopTimerRing() {
  wake.stopTone();
  timerRing = null;
  tk.prune();
  draw();
}
function drawTimerRing(G) {
  const label = (timerRing.text || 'TIMER').toUpperCase();
  const big = bigText('TIME');
  let r = Math.max(1, Math.floor((rows - big.length - 8) / 2));
  if (big[0].length <= cols - 4) big.forEach(row => { G.put(r++, Math.floor((cols - row.length) / 2), row, flash ? 'hi' : ''); });
  r++;
  const ctr = (t, c) => { G.put(r++, Math.max(1, Math.floor((cols - t.length) / 2)), t.slice(0, cols - 2), c); };
  ctr(`TIMER DONE: ${label}`, 'hi');
  ctr(new Date(timerRing.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'mid');
  r += 2;
  const b = '[ STOP ]';
  G.put(r, Math.floor((cols - b.length) / 2), b, 'inv', 'timerstop');
}
async function snoozeCard() {
  const c = state.remCard;
  if (!c) return;
  try {
    await tk.add('remind', { text: c.text || 'Reminder', at: Date.now() + 10 * 60e3 });
    log(`Snoozed: ${c.text || 'reminder'} at ${fmtAt(Date.now() + 10 * 60e3)}`);
  } catch (e) { log(`Snooze failed: ${e.message}`); }
  state.remCard = null;
  invalidate();
}
function openRemCard(q) {
  if (!q.get('rem')) return;
  state.remCard = { id: q.get('rem'), text: q.get('rt') || '', kind: q.get('rk') || 'remind' };
  if (state.remCard.kind === 'timer') { const t = tk.items.find(x => x.id === state.remCard.id); if (t) tk.markRung(t.id); }
  wake.stopTone();
  timerRing = null;
}
const timerLines = () => tk.items.filter(t => t.kind === 'timer' && t.at > Date.now()).slice(0, 2)
  .map(t => `${(t.text || 'TIMER').toUpperCase()} ${tk.remaining(t.at)}`);
setInterval(timeTick, 1000);
setTimeout(() => { if (push.support() === 'ok') workSync(true); }, 6000);
setTimeout(() => { nt.restore().then(r => { if (r) { log('Notes restored from backup'); invalidate(); } }).catch(() => {}); }, 7000);

async function remindCommand(kind, arg) {
  const p = tk.parse(kind, arg);
  if (p.error) return log(p.error);
  try {
    const it = await tk.add(kind, p);
    const when = new Date(it.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    if (kind === 'timer') log(`Timer${it.text ? ` "${it.text}"` : ''}: ${tk.remaining(it.at)}, ends ${when}${it.warn ? `, warning ${it.warn} min before` : ''}${it.local ? '. Push is off, so it only rings while EET is open' : ''}`);
    else log(`Reminder ${it.repeat ? `${it.repeat.type === 'weekly' ? `every ${tk.DOWS[it.repeat.dow].toLowerCase()}` : it.repeat.type} at ${fmtClock(it.repeat.hm)}, next ${when}` : when}: ${it.text}`);
  } catch (e) { log(`Could not set: ${e.message}`); }
  invalidate();
}

function feedCommand(arg, A) {
  const f = settings.news.feeds;
  const m = /^(ADD)\s+(\S+)(?:\s+(.+))?$/i.exec(arg);
  if (m) {
    const url = m[2];
    if (!/^https:\/\/\S+$/.test(url)) return log('Feeds must be https:// addresses');
    if (f.some(x => x.url === url)) return log('Already added');
    let name = m[3] || '';
    if (!name) try { name = new URL(url).hostname.replace(/^(www|feeds?|rss)\./, ''); } catch { name = 'Feed'; }
    f.push({ name: name.slice(0, 20), url, on: true });
    log(`Feed added: ${name}`);
  } else if (/^(REMOVE|DEL|DELETE)\s+\d+$/.test(A)) {
    const i = +A.split(/\s+/)[1] - 1;
    if (!f[i]) return log('No such feed. FEEDS lists them.');
    log(`Feed removed: ${f[i].name}`);
    f.splice(i, 1);
  } else if (/^(TOGGLE|ON|OFF)\s+\d+$/.test(A)) {
    const [w, n] = A.split(/\s+/);
    const x = f[+n - 1];
    if (!x) return log('No such feed. FEEDS lists them.');
    x.on = w === 'TOGGLE' ? !x.on : w === 'ON';
    log(`${x.name} ${x.on ? 'on' : 'off'}`);
  } else if (!A || A === 'LIST') {
    f.forEach((x, i) => log(`${i + 1}. ${x.on ? 'ON ' : 'OFF'} ${x.name}  ${x.url}`));
    return;
  } else return log('Usage: FEED ADD <url> [name], FEED REMOVE <n>, FEED ON|OFF <n>, FEEDS');
  saveSettings();
  state.news = null;
  state.updated.news = 0;
  tick();
  invalidate();
}

// ------------------------------------------------------------------ work shifts, rides, leave checks
let workSyncing = null;
function workSync(quiet = false) {
  const home = state.home || state.loc;
  workSyncing = (workSyncing || Promise.resolve()).then(async () => {
    try {
      const r = await wk.sync(home);
      state.workStatus = r ? null : 'Push is off on this device: no shift reminders.';
      if (r && !quiet && (r.added || r.removed)) log(`Shift reminders updated (${r.added} set, ${r.removed} removed)`);
    } catch (e) { state.workStatus = `Could not update shift reminders: ${e.message}`; }
    invalidate();
  });
  return workSyncing;
}
function workEdit(kind, arg) {
  const W = wk.work();
  const [k, which, delta] = arg.split(':');
  if (kind === 'workoff') { delete W.shifts[k]; }
  else {
    const cur = W.shifts[k] || { ...(W.last || { s: '09:00', e: '17:00' }) };
    if (kind === 'workadj') {
      const [h, m] = cur[which].split(':').map(Number);
      const t = (h * 60 + m + +delta + 1440) % 1440;
      cur[which] = wk.hm(Math.floor(t / 60), t % 60);
    }
    W.shifts[k] = cur;
    W.last = { s: cur.s, e: cur.e };
  }
  saveSettings();
  invalidate();
  clearTimeout(workEdit.t);
  workEdit.t = setTimeout(() => workSync(), 1500);       // after the taps settle
}
// SHIFT MON 9-5, SHIFT NEXT FRI 2-10 PM, SHIFT TUE OFF, SHIFT 12/22 9-5
function shiftCommand(arg) {
  const m = /^(NEXT\s+)?(\w+|\d{1,2}\/\d{1,2})\s+(.+)$/i.exec(arg.trim());
  if (!m) return log('Usage: SHIFT MON 9-5, SHIFT NEXT FRI 2-10 PM, SHIFT TUE OFF, SHIFT 12/22 9 AM-5 PM');
  const day = m[2].toUpperCase().slice(0, 3);
  let d;
  const md = /^(\d{1,2})\/(\d{1,2})$/.exec(m[2]);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (md) { d = new Date(today.getFullYear(), +md[1] - 1, +md[2]); if (d < today) d.setFullYear(d.getFullYear() + 1); }
  else if (wk.DAYS.includes(day)) {
    if (m[1]) {
      // NEXT MON: that day in next week (weeks start Monday)
      d = wk.weekStart(today);
      d.setDate(d.getDate() + 7 + ((wk.DAYS.indexOf(day) + 6) % 7));
    } else {
      d = new Date(today);
      d.setDate(d.getDate() + ((wk.DAYS.indexOf(day) - d.getDay() + 7) % 7));
    }
  } else if (day === 'TOD') d = today;
  else if (day === 'TOM') { d = new Date(today); d.setDate(d.getDate() + 1); }
  else return log('Give a day: MON..SUN, TODAY, TOMORROW or a date like 12/22');
  const k = wk.dateKey(d);
  const W = wk.work();
  if (/^OFF$/i.test(m[3].trim())) { delete W.shifts[k]; log(`${wk.DAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}: off`); }
  else {
    const r = wk.parseRange(m[3]);
    if (!r) return log('Could not read the times. Try SHIFT MON 9 AM-5 PM');
    W.shifts[k] = r; W.last = { ...r };
    log(`${wk.DAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}: ${wk.fmtHM(r.s)} - ${wk.fmtHM(r.e)} (${wk.hours(r).toFixed(1)} h)`);
  }
  saveSettings();
  workSync();
  invalidate();
}
function rideCommand(A) {
  const m = /^LIMIT\s+(MAXWIND|MINF|MAXF|MAXPOP|WIND|COLD|HEAT|RAIN)\s+(-?\d+)$/.exec(A);
  if (m) {
    const key = { MAXWIND: 'maxWind', WIND: 'maxWind', MINF: 'minF', COLD: 'minF', MAXF: 'maxF', HEAT: 'maxF', MAXPOP: 'maxPop', RAIN: 'maxPop' }[m[1]];
    const lim = wk.rideCfg().limits;
    const range = { maxWind: [5, 50], minF: [-10, 70], maxF: [70, 120], maxPop: [0, 100] }[key];
    lim[key] = Math.max(range[0], Math.min(range[1], +m[2]));
    saveSettings();
    workSync(true);
    return invalidate();
  }
  if (A) return log('Usage: RIDE, RIDE LIMIT WIND|COLD|HEAT|RAIN <n>');
  show('ride');
}
function routeCommand(arg, A) {
  const cfg = wk.rideCfg();
  const m = /^(SAVE|START|END|REMOVE|DEL)\s+(.+)$/i.exec(arg.trim());
  if (!m) return log('Usage: ROUTE SAVE <name> (start here), ROUTE END <name> (end here), ROUTE REMOVE <name>');
  const name = m[2].trim().slice(0, 20);
  let r = wk.route(name);
  const verb = m[1].toUpperCase();
  if (verb === 'REMOVE' || verb === 'DEL') {
    if (!r) return log('No such route');
    cfg.routes = cfg.routes.filter(x => x !== r);
    if (wk.work().route === r.name) wk.work().route = null;
    log(`Route removed: ${r.name}`);
  } else {
    if (!state.loc) return log('Set a location first (LOC).');
    const here = { name: state.loc.name, lat: state.loc.lat, lon: state.loc.lon };
    if (!r) { r = { name }; cfg.routes.push(r); }
    if (verb === 'END') r.b = here; else r.a = here;
    if (!wk.work().route) wk.work().route = r.name;
    log(r.a && r.b ? `Route ${r.name}: ${r.a.name} to ${r.b.name}` : `Route ${r.name} ${verb === 'END' ? 'ends' : 'starts'} at ${here.name}. Now go to the other end and ROUTE ${verb === 'END' ? 'SAVE' : 'END'} ${r.name}.`);
  }
  saveSettings();
  workSync(true);
  invalidate();
}
// LEAVE WEEKDAYS 7:40 AM class, RETURN MON 4 PM class, LEAVE REMOVE 2, LEAVE (list)
function leaveCommand(C, arg, A) {
  const ls = wk.leaves();
  if (!A) return show('ride');
  const rm = /^(REMOVE|DEL)\s+(\d+)$/.exec(A);
  if (rm) {
    const l = ls[+rm[2] - 1];
    if (!l) return log('No such leave check');
    ls.splice(+rm[2] - 1, 1);
    log('Leave check removed');
  } else {
    const words = arg.trim().split(/\s+/);
    const d = words[0].toUpperCase();
    let days;
    if (d === 'DAILY' || d === 'EVERYDAY') days = 'daily';
    else if (d === 'WEEKDAYS') days = 'weekdays';
    else if (wk.DAYS.includes(d.slice(0, 3))) days = `w:${wk.DAYS.indexOf(d.slice(0, 3))}`;
    else return log(`Usage: ${C} WEEKDAYS 7:40 AM <label or route>, ${C} MON 4 PM <label>`);
    const t = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM|A|P)?$/i.exec(`${words[1] || ''}${/^(AM|PM|A|P)$/i.test(words[2] || '') ? words[2] : ''}`);
    if (!t) return log('Give a time, like 7:40 AM');
    let h = +t[1] % 12;
    const ap = (t[3] || '').toUpperCase()[0];
    if (!ap) h = +t[1] % 24; else if (ap === 'P') h += 12;
    const rest = words.slice(/^(AM|PM|A|P)$/i.test(words[2] || '') ? 3 : 2).join(' ');
    const r = wk.route(rest);
    ls.push({ days, hm: wk.hm(h, +(t[2] || 0)), label: rest.slice(0, 30), route: r ? r.name : null, back: C === 'RETURN' });
    log(`${C === 'RETURN' ? 'Return' : 'Leave'} check ${days === 'daily' ? 'daily' : days === 'weekdays' ? 'weekdays' : wk.DAYS[+days.slice(2)].toLowerCase()} at ${wk.fmtHM(wk.hm(h, +(t[2] || 0)))}${r ? `, route ${r.name}` : rest ? ` (${rest})` : ''}. Pushes 30 min before only if the weather is bad.`);
  }
  saveSettings();
  workSync(true);
  invalidate();
}

// ------------------------------------------------------------------ notes, world clocks, calculator
let calcAns = load('calcAns', 0);
function calcOut(expr, text, value) {
  if (value != null && Number.isFinite(value)) { calcAns = value; save('calcAns', calcAns); }
  const hist = load('calcHist', []);
  const line = expr ? `${expr} = ${text}` : text;
  hist.push(line);
  save('calcHist', hist.slice(-10));
  log(line);
}
async function findZone(name) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return { name: name.split('/').pop().replace(/_/g, ' '), tz: name }; } catch { /* not a zone id */ }
  const q = new URLSearchParams({ name: name.trim(), count: '1', language: 'en', format: 'json' });
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${q}`);
  const j = await r.json();
  const p = j.results?.[0];
  if (!p?.timezone) return null;
  return { name: p.name, tz: p.timezone, where: [p.admin1, p.country].filter(Boolean).join(', ') };
}
async function notesCommand(arg, A) {
  if (A === 'CODE') {
    if (!nt.code) await nt.backup().catch(() => {});
    return log(nt.code ? `Notes backup code: ${nt.showCode(nt.code)}` : 'No backup yet');
  }
  if (A === 'RESTORE') return log('Usage: NOTES RESTORE <backup code>');
  try {
    const n = await nt.restoreFrom(arg.replace(/^restore\s+/i, ''));
    log(`Restored ${n} note${n === 1 ? '' : 's'}`);
  } catch (e) { log(`Could not restore: ${e.message}`); }
  show('notes');
}
async function worldCommand(C, arg, A) {
  const wc = settings.worldClocks || (settings.worldClocks = []);
  if (C === 'TIME') {
    const z = await findZone(arg).catch(() => null);
    if (!z) return log(`No place called ${arg}`);
    return log(`${z.name}${z.where ? `, ${z.where}` : ''}: ${P.worldTime(z.tz)} (${z.tz})`);
  }
  const rm = /^(REMOVE|DEL)\s+(\d+)$/.exec(A);
  if (rm) {
    if (!wc[+rm[2] - 1]) return log('No such clock');
    log(`Removed ${wc.splice(+rm[2] - 1, 1)[0].name}`);
  } else if (/^ADD\s+/.test(A)) {
    const z = await findZone(arg.replace(/^add\s+/i, '')).catch(() => null);
    if (!z) return log('Place not found');
    if (wc.length >= 6) return log('Up to 6 world clocks');
    wc.push({ name: z.name.slice(0, 14), tz: z.tz });
    log(`Added ${z.name}: ${P.worldTime(z.tz)}`);
  } else if (!A) return show('time');
  else return log('Usage: WORLD ADD <city>, WORLD REMOVE n, TIME <city>');
  saveSettings();
  invalidate();
}

// Night ambience: runs in clock mode between sunset and sunrise when turned on.
function ambientCond() {
  const p = state.obs?.p;
  const sky = localSky(state);
  const kmh = v => (v == null ? 0 : v / 1.609);
  const windMph = kmh(p?.windSpeed?.value), gustMph = kmh(p?.windGust?.value) || windMph;
  const tempF = p?.temperature?.value != null ? p.temperature.value * 9 / 5 + 32 : 60;
  const wetObs = sky.wx === 'rain' || sky.wx === 'storm';
  return {
    rain: wetObs ? (sky.heavy ? 1 : 0.5) : 0,
    windMph, gustMph, tempF,
    snow: sky.wx === 'snow',
    crickets: !sky.wx && sky.cover <= 2 && windMph < 8 && tempF >= 55,
    ltg: state.ltg?.nearest ? { nearest: Math.max(0.5, state.ltg.nearest.mi), count: state.ltg.count30 || 1 } : null,
  };
}
// Drone mood: darker with rain, storms and strong wind; brighter in the hour before sunrise.
function droneMood() {
  const c = ambientCond();
  const storm = Math.max(c.rain, c.ltg ? 1 : 0, Math.max(0, Math.min(1, (c.windMph - 15) / 20)));
  let dawn = 0;
  if (state.loc) {
    const now = Date.now();
    let rise = sunTimes(state.loc.lat, state.loc.lon).rise;
    if (rise && rise < now) rise = sunTimes(state.loc.lat, state.loc.lon, new Date(now + 86400e3)).rise;
    if (rise) dawn = Math.max(0, Math.min(1, 1 - (rise - now) / 3600e3));
  }
  return { storm, dawn };
}
// Sleep timer: fade everything over two minutes, then stay quiet until SOUND is tapped or
// the next sunset.
let sleepAt = 0;
function sleepNow() {
  sleepAt = 0;
  ambient.stop(120);
  let set = state.loc ? sunTimes(state.loc.lat, state.loc.lon).set : 0;
  if (!set || set < Date.now()) set = state.loc ? sunTimes(state.loc.lat, state.loc.lon, new Date(Date.now() + 86400e3)).set : Date.now() + 12 * 3600e3;
  ambientHold = set;
  log('Sleep timer: sound off');
  draw();
}
function ambientTick() {
  const want = clockOn && settings.ambient.on && isNight() && !alarm && !takeoverAlerts.length && Date.now() > ambientHold && !nye.sounding();
  if (want) {
    ambient.update(ambientCond());
    ambient.setMode(settings.ambient.mode);
    ambient.setMix(settings.ambient.mix);
    ambient.setDrone(settings.ambient.drone, settings.ambient.droneVol);
    ambient.droneMood(droneMood());
    if (!ambient.isRunning()) {
      ambient.start(audio.context(), settings.ambient.vol);
      sleepAt = settings.ambient.sleep ? Date.now() + settings.ambient.sleep * 60e3 : 0;
    }
    if (sleepAt && Date.now() >= sleepAt) return sleepNow();
    else if (ambient.stalled() && !document.hidden) ambient.resume();
  } else if (ambient.isRunning()) ambient.stop(clockOn ? 20 : 2);
}
// coming back from another app: restart the sound right away; if iOS wants a tap first,
// the clock shows TAP FOR SOUND and the next tap anywhere does it
let backAt = 0;
function ambientBack() {
  if (document.hidden) return;
  backAt = Date.now();
  ambientTick();
}
document.addEventListener('visibilitychange', ambientBack);
window.addEventListener('pageshow', ambientBack);
window.addEventListener('focus', ambientBack);
try { navigator.audioSession?.addEventListener('statechange', () => { if (navigator.audioSession.state !== 'interrupted') ambientBack(); }); } catch { /* unsupported */ }
document.addEventListener('pointerdown', () => { if (ambient.stalled()) { audio.unlock(); ambient.resume(); } }, true);
const needTap = () => clockOn && ambient.stalled() && !document.hidden && Date.now() - backAt > 1500;
setInterval(ambientTick, 2000);

// Morning brief line before noon, afternoon line after (local time at the location).
function tickerText() {
  if (!state.fc) return '';
  const metric = settings.units === 'metric';
  const temp = f => (f == null ? '--' : metric ? Math.round(((f - 32) * 5) / 9) : f);
  const unit = metric ? 'C' : 'F';
  const fmt = iso => fmtTime(iso).replace(':00', '');
  const alerts = state.alerts || [];
  const spc1 = state.spc?.days?.[0]?.cat;
  if (localHour(Date.now()) < 12) {
    return briefLine({
      dateLabel: dateLine(), o: dayOutlook(state.fc.periods, state.hourly?.periods), alerts, spc1,
      ero1: state.brief?.ero?.[0]?.cat || null, nat: state.national, fmtTime: fmt, temp, unit,
    });
  }
  return afternoonLine({ periods: state.fc.periods, hourly: state.hourly?.periods, alerts, spc1, fmtTime: fmt, temp, unit });
}
// what scrolls after the brief: countdowns within a year, then the three newest headlines
function tickerExtras() {
  const parts = [];
  for (const c of [...settings.countdowns].sort((a, b) => a.date.localeCompare(b.date))) {
    const n = tk.daysUntil(c.date);
    if (n >= 0 && n <= 366) parts.push(tk.countdownText(c));
  }
  if (settings.news.ticker && state.news) {
    for (const it of P.newsItems(state).filter(x => x.ts && Date.now() - x.ts < 12 * 3600e3).slice(0, 3)) parts.push(`${it.src}: ${ascii(it.title)}`);
  }
  return parts;
}

// ------------------------------------------------------------------ navigation
function show(panel) {
  state.panel = panel;
  const grp = groupOf(panel);
  if (panel !== 'swl' && grp && grp[1].length > 1 && lastTab[grp[0]] !== panel) { lastTab[grp[0]] = panel; save('lastTab', lastTab); }
  if (panel === 'time') tk.sync().then(ok => { if (ok) invalidate(); }).catch(() => {});
  if (panel === 'news') tick();
  if (panel === 'sys') { state.updated.health = 0; tick(); }
  if (panel === 'radar') { centerRadarOnce(); tick(); }
  if (panel === 'meteo' || panel === 'models' || panel === 'brief') tick();
  draw();
}

let centeredFor = null;
function centerRadarOnce() {
  if (!state.loc) return;
  const key = `${state.loc.lat},${state.loc.lon}`;
  if (centeredFor === key) return;
  centeredFor = key;
  radar.center(state.loc.lat, state.loc.lon, layout?.phone ? 6 : 4);
  radar.setWarnings([...(state.areaAlerts || []), ...(state.alerts || [])]);
  if (!mapEl.hidden) std.setRadarCenter(state.loc.lat, state.loc.lon, state.loc.name);
}

function setFrame(i) {
  const n = frameCount();
  frame = (i + n) % n;
  radar.frame = frame;
  std.setFrame(Math.min(frame, realCount() - 1));
  draw();
}

// Step through the archive day; the 2-hour loop window follows the shown scan.
function stepArchive(d) {
  const a = rsrc.src.archive;
  const i = Math.max(0, Math.min(a.layers.length - 1, frame + d));
  if (i > a.hi || i < a.lo) { rsrc.setWindow(Math.max(i, Math.min(a.layers.length - 1, i))); applySource(true); }
  setFrame(i);
}

function togglePlay() {
  if (playing) { clearInterval(playing); playing = null; draw(); return; }
  let held = false;
  playing = setInterval(() => {
    const a = rsrc.src.archive;
    if (a) {
      const last = frame >= a.hi;
      if (last && !held) { held = true; return; }
      held = false;
      setFrame(last ? a.lo : frame + 1);
      return;
    }
    if (frame === frameCount() - 1 && !held) { held = true; return; }
    held = false;
    setFrame(frame + 1);
  }, rsrc.src.archive ? 350 : 650);
  draw();
}

function scrollBy(n) {
  if (takeoverAlerts.length) state.scroll.takeover = (state.scroll.takeover || 0) + n;
  else state.scroll[state.panel] = (state.scroll[state.panel] || 0) + n;
  draw();
}

// Strong cells with tracks to both radars; re-run when warnings change so warned cells count.
function applyCells() {
  if (!state.cellsRaw) return;
  state.cells = parseCells(state.cellsRaw, Date.now(), allAlerts());
  const shown = state.cells.filter(c => c.strong).map(c => ({ ...c, track: track(c), big: c.tvs || c.meso || c.size >= 1 }));
  if (state.cellSel && !shown.some(c => c.id === state.cellSel)) state.cellSel = null;
  radar.setCells(shown, state.cellSel);
  miniRadar.setCells(shown, state.cellSel);
  std.setCells(shown, state.cellSel, id => act(`cell:${id}`));
  invalidate();
}

// The shortwave log's tab is under DAY only from the SWL command until the log locks.
function swlTab(on) {
  const day = GROUPS.find(g => g[0] === 'DAY')[1], i = day.indexOf('swl');
  if (on && i < 0) { day.push('swl'); TABS.push(['swl', 'SWL']); }
  if (!on && i >= 0) { day.splice(i, 1); TABS.splice(TABS.findIndex(t => t[0] === 'swl'), 1); }
}
function swlLock() {
  const done = swl.lock();
  swlTab(false);
  panelCache = { key: null, out: null };
  for (let i = logLines.length - 1; i >= 0; i--) if (/  SWL\b/.test(logLines[i])) logLines.splice(i, 1);
  if (state.panel === 'swl') { state.panel = 'now'; state.scroll.swl = 0; }
  if (layout) compose();                  // now, not on the next frame: there may not be one
  return done;
}
swl.init($('#swl'), { redraw: () => invalidate(), log: t => log(t), lock: swlLock, top: () => { state.scroll.swl = 0; }, shown: () => !document.hidden });
tune.init({ redraw: () => invalidate(), log: t => log(t), top: () => { state.scroll.tune = 0; }, go: url => window.open(url, '_blank', 'noopener'), here: () => state.loc && [state.loc.lat, state.loc.lon] });
document.addEventListener('visibilitychange', () => { if (document.hidden && swl.isOpen()) swlLock(); });
window.addEventListener('pagehide', () => { if (swl.isOpen()) swlLock(); });
setInterval(() => { if (swl.idle() && GROUPS.some(g => g[1].includes('swl'))) swlLock(); }, 5000);

function act(a) {
  audio.keyClick();
  const [kind, ...rest] = a.split(':');
  const arg = rest.join(':');
  if (kind === 'group') return openGroup(arg);
  if (kind === 'clockline') return clockLineEdit(arg);
  if (kind === 'tab') return arg === 'clock' ? setClock(true) : show(arg);
  if (kind === 'clockexit') return setClock(false);
  if (kind === 'alarmsnooze') return snoozeAlarm();
  if (kind === 'alarmdismiss') return dismissAlarm();
  if (kind === 'remcancel') { tk.cancel(arg).then(() => { log('Cancelled'); invalidate(); }).catch(e => log(`Could not cancel: ${e.message}`)); return; }
  if (kind === 'remsnooze') return snoozeCard();
  if (kind === 'remdone') { state.remCard = null; return invalidate(); }
  if (kind === 'timerstop') return stopTimerRing();
  if (kind === 'note') { const n = nt.toggle(arg); if (n) log(`${n.done ? 'Done' : 'Not done'}: ${n.text}`); return invalidate(); }
  if (kind === 'swl') return swl.action(arg);
  if (kind === 'tune') return tune.action(arg);
  if (kind === 'notedel') { nt.remove(arg); return invalidate(); }
  if (kind === 'workday') { state.workSel = state.workSel === arg ? null : arg; return invalidate(); }
  if (kind === 'workdone') { state.workSel = null; return invalidate(); }
  if (kind === 'workset' || kind === 'workoff' || kind === 'workadj') return workEdit(kind, arg);
  if (kind === 'amb') {
    exitUntil = Date.now() + 5000;
    // after the sleep timer, SOUND brings it back instead of turning it off
    if (settings.ambient.on && ambientHold > Date.now()) { ambientHold = 0; audio.unlock(); ambientTick(); log('Night ambience back on'); return draw(); }
    return exec(`AMBIENT ${settings.ambient.on ? 'OFF' : 'ON'}`);
  }
  if (kind === 'sleepcycle') {
    exitUntil = Date.now() + 5000;
    const order = [0, 30, 60, 90];
    return exec(`SLEEP ${order[(order.indexOf(settings.ambient.sleep || 0) + 1) % order.length] || 'OFF'}`);
  }
  if (kind === 'cell') {
    state.cellSel = state.cellSel === arg ? null : arg;
    applyCells();
    if (state.cellSel && state.panel !== 'radar') show('radar');
    return;
  }
  if (kind === 'cmd') return exec(arg);
  if (kind === 'toggle') {
    if (state.open.has(arg)) state.open.delete(arg); else state.open.add(arg);
    return invalidate();
  }
  if (kind === 'pick') {
    const r = state.search?.results?.[+arg];
    if (r) { state.search = null; setLocation({ name: r.name, lat: r.lat, lon: r.lon }); show('now'); }
    return;
  }
  if (kind === 'set') {
    const [k, v] = arg.split('=');
    return setOpt(k, v === 'true' ? true : v === 'false' ? false : v);
  }
  if (kind === 'jump') {
    const idx = panelOut(layout.body.w).anchors[arg];
    if (idx != null) { state.scroll[state.panel] = idx; draw(); }
    return;
  }
  if (kind === 'link') return window.open(arg, '_blank', 'noopener');
  if (kind === 'rename') { cmdEl.value = `${arg} `; cmdEl.focus(); cmdEl.setSelectionRange(cmdEl.value.length, cmdEl.value.length); return draw(); }
  if (kind === 'search') { cmdEl.value = 'LOC '; cmdEl.focus(); cmdEl.setSelectionRange(4, 4); return draw(); }
  if (kind === 'scroll') {
    const h = takeoverAlerts.length ? layout.takeoverBody.h : layout.body.h;
    return scrollBy(arg === '-page' ? -(h - 2) : h - 2);
  }
  if (kind === 'ack') return acknowledge();
  if (kind === 'mv' || kind === 'em' || kind === 'sm') {
    const field = { mv: 'view', em: 'ens', sm: 'snd' }[kind];
    state.models[field] = arg;
    if (kind === 'sm') state.models.hourOff = 0;
    save('models', { view: state.models.view, ens: state.models.ens, snd: state.models.snd });
    const job = { mv: { compare: 'mcompare', ensemble: 'mens', sounding: 'msnd' }[arg], em: 'mens', sm: 'msnd' }[kind];
    const have = job === 'mcompare' ? state.mcompare : job === 'mens' ? state.mens[state.models.ens] : state.msnd[state.models.snd];
    if (!have && state.loc) run(job);
    return invalidate();
  }
  if (kind === 'sh') {
    state.models.hourOff = arg === '0' ? 0 : Math.max(0, state.models.hourOff + Number(arg));
    return invalidate();
  }
  if (kind === 'r') {
    const ascii_ = settings.radarMode !== 'standard';
    if (arg === 'prev') { if (playing) togglePlay(); if (rsrc.src.archive) stepArchive(-1); else setFrame(frame - 1); }
    if (arg === 'next') { if (playing) togglePlay(); if (rsrc.src.archive) stepArchive(1); else setFrame(frame + 1); }
    if (arg.startsWith('p-')) setProduct(arg.slice(2));
    if (arg === 'sat') {
      const order = ['off', 'vis', 'ir', 'wv'];
      settings.sat = order[(order.indexOf(settings.sat || 'off') + 1) % order.length];
      saveSettings();
      applySource(true);
      draw();
    }
    if (arg === 'live') exec('RADAR LIVE');
    if (arg === 'play') togglePlay();
    if (arg === 'in') { if (ascii_) radar.zoom(1 / 1.6); else std.zoomBy(1); draw(); }
    if (arg === 'out') { if (ascii_) radar.zoom(1.6); else std.zoomBy(-1); draw(); }
    if (arg === 'center') { radar.recenter(); std.recenter(); draw(); }
    if (arg === 'mode') setOpt('radarMode', ascii_ ? 'standard' : 'ascii');
    if (arg === 'tint') { setOpt('radarTint', settings.radarTint === 'true' ? 'amber' : 'true'); radarCache.key = null; }
  }
}

screenEl.addEventListener('click', e => {
  if (suppressClick) { suppressClick = false; return; }
  const t = e.target.closest('[data-a]');
  if (t) act(t.dataset.a);
  else if (clockOn) revealExit();
});

// ------------------------------------------------------------------ drag, pinch, wheel
let suppressClick = false;
const pointers = new Map();
let drag = null;

function cellAt(e) {
  const r = screenEl.getBoundingClientRect();
  return { c: (e.clientX - r.left) / cw, r: (e.clientY - r.top) / lh };
}
function inRegion(p, reg) {
  return reg && p.r >= reg.r0 && p.r < reg.r0 + reg.h && p.c >= reg.c0 && p.c < reg.c0 + reg.w;
}

screenEl.addEventListener('pointerdown', e => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const p = cellAt(e);
  const onMap = state.panel === 'radar' && settings.radarMode !== 'standard' && inRegion(p, mapRegion) && !takeoverAlerts.length;
  if (pointers.size === 2 && onMap) {
    const [a, b] = [...pointers.values()];
    drag = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y) };
    return;
  }
  drag = { kind: onMap ? 'map' : 'scroll', x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, acc: 0 };
});

screenEl.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId) || !drag) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (drag.kind === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (drag.dist > 0 && Math.abs(d / drag.dist - 1) > 0.08) {
      radar.zoom(drag.dist / d);
      drag.dist = d;
      suppressClick = true;
      draw();
    }
    return;
  }
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
  drag.moved = true;
  suppressClick = true;
  if (drag.kind === 'map') {
    const dc = (e.clientX - drag.lx) / cw, dr = (e.clientY - drag.ly) / lh;
    if (Math.abs(dc) >= 1 || Math.abs(dr) >= 1) {
      const ic = Math.trunc(dc), ir = Math.trunc(dr);
      radar.pan(-ic, -ir);
      drag.lx += ic * cw;
      drag.ly += ir * lh;
      draw();
    }
  } else {
    const dr = (e.clientY - drag.ly) / lh;
    if (Math.abs(dr) >= 1) {
      const ir = Math.trunc(dr);
      scrollBy(-ir);
      drag.ly += ir * lh;
    }
  }
});

const endPointer = e => {
  pointers.delete(e.pointerId);
  if (!pointers.size) {
    if (drag && !drag.moved && drag.kind !== 'pinch') suppressClick = false;
    drag = null;
  }
};
screenEl.addEventListener('pointerup', endPointer);
screenEl.addEventListener('pointercancel', endPointer);

screenEl.addEventListener('wheel', e => {
  e.preventDefault();
  const p = cellAt(e);
  if (state.panel === 'radar' && settings.radarMode !== 'standard' && inRegion(p, mapRegion)) {
    radar.zoom(e.deltaY > 0 ? 1.25 : 0.8);
    draw();
  } else {
    scrollBy(Math.sign(e.deltaY) * 3);
  }
}, { passive: false });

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
    for (const k of ['fc', 'hourly', 'afd']) state.errors[k] = state.errors.meta;
    state.updated.meta = Date.now();
    invalidate();
    return false;
  }
}

function allAlerts() { return [...(state.areaAlerts || []), ...(state.alerts || [])]; }

const jobs = {
  async obs() {
    const { lat, lon } = state.loc;
    try {
      if (!state.stations) {
        if (!state.meta) throw new Error(state.errors.meta || 'no stations');
        state.stations = await api.getStations(state.meta.stationsUrl);
      }
      state.obs = await api.getObservation(state.stations);
    } catch (e) {
      // keep a station reading for an hour, then show the model's estimate, marked as one
      const old = state.obs;
      if (old && !old.est && Date.now() - new Date(old.p.timestamp) < 3600e3) throw e;
      const est = await api.getEstimate(lat, lon).catch(() => { throw e; });
      if (samePlace(state.loc, { lat, lon })) state.obs = est;
      state.errors.station = e.message;
      return;
    }
    delete state.errors.station;
  },
  async fc() { state.fc = await api.getForecast(state.meta.forecastUrl); },
  async hourly() { state.hourly = await api.getForecast(state.meta.hourlyUrl); },
  async alerts() {
    state.alerts = await api.getAlertsPoint(state.loc.lat, state.loc.lon);
    processAlerts();
    radar.setWarnings(allAlerts());
    miniRadar.setWarnings(allAlerts());
    applyCells();
  },
  async afd() { state.afd = await api.getAFD(state.meta.office); },
  async spc() { state.spc = await api.getSPC(state.loc.lat, state.loc.lon); },
  async areaAlerts() {
    if (!state.meta?.state) return;
    state.areaAlerts = await api.getAlertsArea(state.meta.state);
    radar.setWarnings(allAlerts());
    applyCells();
    std.setWarnings(allAlerts());
  },
  async radar() { radar.refresh(); miniRadar.refresh(); std.refreshRadar(); },
  async grid() { state.grid = await api.getGrid(state.meta.gridUrl); },
  async news() {
    const urls = settings.news.feeds.filter(f => f.on).map(f => f.url);
    state.news = urls.length ? await push.news(urls) : { feeds: [] };
  },
  async remSync() { await tk.sync(); },
  async health() { state.health = await push.health(); },
  async ride() { state.ride = await api.getRide(state.loc.lat, state.loc.lon); },
  async air() { state.air = await api.getAir(state.loc.lat, state.loc.lon); },
  async rainEst() { state.rainEst = await api.getRainEstimate(state.loc.lat, state.loc.lon); },
  async hist() {
    if (!state.stations) state.stations = await api.getStations(state.meta.stationsUrl);
    const id = (!state.obs?.est && state.obs?.station?.id) || state.stations[0]?.id;
    state.hist = await api.getObsHistory(id);
  },
  async storm() {
    radar.refresh();
    for (let i = 0; i < 20; i++) {
      const r = radar.scan(state.loc.lat, state.loc.lon);
      if (r.blocked || r.ready) { state.storm = r; return; }
      await sleep(1000);
    }
    throw new Error('radar not loaded');
  },
  async nowcast() {
    const { lat, lon } = state.loc, key = `${lat},${lon}`;
    if (soonRain.key !== key || Date.now() - soonRain.at > 15 * 60e3) {
      const rain = await api.getSoonRain(lat, lon).catch(() => null);
      soonRain = { key, at: rain ? Date.now() : Date.now() - 12 * 60e3, rain };      // failed: ask again in 3 min
    }
    const o = await nowcast.outlook(lat, lon, soonRain.rain);
    if (!state.loc || `${state.loc.lat},${state.loc.lon}` !== key) return;            // moved while loading
    state.outlook = o;
    if (o.heavyAt != null && o.heavyAt <= 60 && !o.heavyNow && Date.now() - lastHeavyLog > 3600e3) {
      lastHeavyLog = Date.now();
      log(outlookText(o));
    }
    if (o.heavyAt == null && !o.heavyNow) lastHeavyLog = 0;
    score.note(o, lat, lon);
    score.settle({ scansBetween, wasWet }).catch(() => {});
  },
  async mcompare() {
    const out = {};
    const keys = ['gfs', 'ecmwf', 'rrfs', 'hrrr', 'aifs'];
    const res = await Promise.allSettled(keys.map(k => api.getModelSeries(k, state.loc.lat, state.loc.lon)));
    res.forEach((r, i) => { if (r.status === 'fulfilled') out[keys[i]] = r.value; });
    if (!Object.keys(out).length) throw res[0].reason || new Error('no model data');
    state.mcompare = out;
  },
  async mens() { const k = state.models.ens; state.mens = { ...state.mens, [k]: await api.getEnsemble(k, state.loc.lat, state.loc.lon) }; },
  async msnd() { const k = state.models.snd; state.msnd = { ...state.msnd, [k]: await api.getSounding(k, state.loc.lat, state.loc.lon) }; },
  async brief() { state.brief = await api.getBriefLocal(state.loc.lat, state.loc.lon); },
  async hwo() { state.hwo = await api.getHWO(state.meta.office, state.meta.zone); },
  async national() { state.national = await api.getNational(push.serverUrl()); },
  async radarSrc() {
    await ensureSite();
    const atLatest = frame >= realCount() - 1;
    await rsrc.refreshLive();
    applySource(!atLatest);
  },
  async cells() {
    state.cellsRaw = await api.getCells(push.serverUrl());
    applyCells();
  },
  async ltg() { state.ltg = await api.getLightning(push.serverUrl(), state.loc.lat, state.loc.lon); },
  async ltgAll() {
    state.ltgAll = await api.getLightningAll(push.serverUrl());
    radar.setLightning(state.ltgAll.flashes);
    miniRadar.setLightning(state.ltgAll.flashes);
    std.setLightning(state.ltgAll.flashes);
  },
  async favAlerts() {
    const list = [];
    for (const fav of otherFavs()) {
      try {
        const alerts = await api.getAlertsPoint(fav.lat, fav.lon);
        list.push({ fav, alerts });
        for (const a of alerts) {
          const key = `fav:${a.id}`;
          if (seen[key]) continue;
          const refs = (a.references || []).map(r => `fav:${r.identifier || r['@id']}`);
          seen[key] = Date.now();
          if (/Warning$/.test(a.event || '') && !refs.some(r => seen[r])) {
            log(`${a.event} at ${fav.name}`);
            if (!clockOn) audio.favChime();
          }
        }
      } catch (e) {
        list.push({ fav, alerts: [], error: true });
      }
    }
    save('seen', seen);
    state.favAlerts = list;
  },
};

const samePlace = (a, b) => a && b && Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4;

// saved places to watch for alerts: home first, then favorites, minus the current location
function otherFavs() {
  const all = [...(state.home ? [state.home] : []), ...state.favs.filter(f => !samePlace(f, state.home))];
  return all.filter(f => !samePlace(f, state.loc));
}

// places drawn on the radar: H for home, 1-9 for favorites
function radarPlaces() {
  const out = [];
  if (state.home) out.push({ label: 'H', name: state.home.name, lat: state.home.lat, lon: state.home.lon });
  state.favs.slice(0, 9).forEach((f, i) => { if (!samePlace(f, state.home)) out.push({ label: String(i + 1), name: f.name, lat: f.lat, lon: f.lon }); });
  return out;
}

function syncPlaces() {
  radar.setPlaces(radarPlaces());
  std.setPlaces(radarPlaces());
  pushSync();
}

// ------------------------------------------------------------------ push notifications
const placeKey = p => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;

function pushBody() {
  const ps = settings.push;
  const places = [];
  const base = state.home || state.loc;
  if (base) places.push({ name: state.home ? state.home.name : base.name, lat: base.lat, lon: base.lon });
  for (const f of state.favs) if (ps.places[placeKey(f)] && !samePlace(f, base)) places.push({ name: f.name, lat: f.lat, lon: f.lon });
  let tz = 'UTC';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { /* keep UTC */ }
  const bp = state.home || state.loc;
  const brief = { on: !!settings.brief.on, time: settings.brief.time, units: settings.units, place: bp ? { name: bp.name, lat: bp.lat, lon: bp.lon } : null, ride: !!wk.work().ride };
  return { places, types: ps.types, quiet: ps.quiet, ltgMi: ps.ltgMi, tz, brief, aqiMax: ps.aqiMax || 101 };
}

// BRIEF ON|OFF, BRIEF TIME hh:mm, BRIEF TEST
async function briefCommand(A) {
  const b = settings.brief;
  if (A === 'ON' || A === 'OFF') {
    b.on = A === 'ON';
    savePush();
    if (b.on && !settings.push.on) log('Morning push is set, but push is off on this device. Turn push on in SYS.');
    else log(`Morning brief push ${A}${b.on ? ` at ${fmtClock(b.time)}` : ''}`);
    return;
  }
  const m = /^TIME\s+(\d{1,2}):?(\d{2})\s*(AM|PM)?$/.exec(A);
  if (m) {
    let h = +m[1] % 12;
    if (!m[3]) h = +m[1] % 24; else if (m[3] === 'PM') h += 12;
    if (+m[2] > 59) return log('Usage: BRIEF TIME 7:55 AM');
    b.time = `${String(h).padStart(2, '0')}:${m[2]}`;
    b.on = true;
    savePush();
    return log(`Morning brief push at ${fmtClock(b.time)}`);
  }
  const sh = /^SHIFT\s+([+-]?\d+)$/.exec(A);
  if (sh) {
    const [h, mm] = b.time.split(':').map(Number);
    const t = (((h * 60 + mm + +sh[1]) % 1440) + 1440) % 1440;
    b.time = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    return savePush();
  }
  if (A === 'TEST') {
    if (!settings.push.on) return log('Turn push on in SYS first.');
    log('Sending the morning brief to this device...');
    try {
      await push.update(pushBody());
      const r = await push.briefTest();
      log(r.ok ? 'Morning brief sent' : `Morning brief failed (${r.status}${r.reason ? `: ${r.reason}` : ''})`);
    } catch (e) { log(`Morning brief failed: ${e.message}`); }
    return;
  }
  log('Usage: BRIEF, BRIEF ON|OFF, BRIEF TIME 7:55 AM, BRIEF TEST');
}

function fmtClock(hm) {
  const [h, m] = hm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

let pushT = 0;
function pushSync() {
  if (!settings.push?.on) return;
  clearTimeout(pushT);
  pushT = setTimeout(async () => {
    try {
      const r = await push.update(pushBody());
      if (r) { state.pushStatus = `Watching ${r.places} place(s). Updated ${clockNow()}.`; invalidate(); }
    } catch (e) {
      state.pushStatus = `Push server update failed: ${e.message}`;
      invalidate();
    }
  }, 1200);
}

function savePush() { saveSettings(); invalidate(); pushSync(); }

async function pushCommand(A, arg) {
  const ps = settings.push;
  if (A === 'ON') {
    const s = push.support();
    if (s !== 'ok') { log(s === 'install' ? 'Add EET to your Home Screen first, then enable push there.' : s === 'noserver' ? 'Set the push server first: PUSH SERVER <address>' : 'This browser cannot receive push notifications.'); return show('sys'); }
    state.pushStatus = 'Asking for permission...';
    invalidate();
    try {
      const r = await push.enable(pushBody());
      ps.on = true;
      saveSettings();
      state.pushStatus = `Push on. Watching ${r.places} place(s).`;
      log('Push notifications on');
      state.updated.health = 0;
      workSync(true);                      // reminders go to the new subscription
      tick();
    } catch (e) {
      state.pushStatus = `Could not turn on push: ${e.message}`;
      log(state.pushStatus);
    }
    return invalidate();
  }
  if (A === 'OFF') {
    ps.on = false;
    saveSettings();
    try { await push.disable(); } catch { /* already gone */ }
    state.pushStatus = 'Push off on this device.';
    log('Push notifications off');
    return invalidate();
  }
  if (A === 'TEST') {
    try { const r = await push.test(); log(r.ok ? 'Test push sent' : `Test push failed (${r.status}${r.reason ? `: ${r.reason}` : ''})`); } catch (e) { log(`Test push failed: ${e.message}`); }
    state.updated.health = 0;
    tick();
    return;
  }
  let m = /^AQI\s+(51|101|151|201)$/.exec(A);
  if (m) { ps.aqiMax = +m[1]; log(`Air quality push at AQI ${m[1]} and up`); return savePush(); }
  m = /^TYPE\s+(WARNINGS|WATCHES|ARRIVAL|PRECIP|LIGHTNING|CELLS|FREEZE|AQI)\s+(ON|OFF)$/.exec(A);
  if (m) { ps.types[m[1].toLowerCase()] = m[2] === 'ON'; return savePush(); }
  m = /^PLACE\s+(\d+)\s+(ON|OFF)$/.exec(A);
  if (m) {
    const f = state.favs[+m[1] - 1];
    if (!f) return log(`No favorite ${m[1]}.`);
    if (m[2] === 'ON') ps.places[placeKey(f)] = true; else delete ps.places[placeKey(f)];
    return savePush();
  }
  m = /^LIGHTNING\s+(10|20|30)$/.exec(A);
  if (m) { ps.ltgMi = +m[1]; ps.types.lightning = true; log(`Lightning push within ${m[1]} mi`); return savePush(); }
  m = /^QUIET\s+(ON|OFF)$/.exec(A);
  if (m) { ps.quiet.on = m[1] === 'ON'; return savePush(); }
  m = /^QUIET\s+(\d{1,2}):?(\d{2})\s+(\d{1,2}):?(\d{2})$/.exec(A);
  if (m) {
    const t = (h, mm) => `${String(+h % 24).padStart(2, '0')}:${mm}`;
    Object.assign(ps.quiet, { on: true, start: t(m[1], m[2]), end: t(m[3], m[4]) });
    log(`Quiet hours ${ps.quiet.start}-${ps.quiet.end}`);
    return savePush();
  }
  m = /^SERVER\s+(\S+)$/i.exec(arg);
  if (m) {
    if (!/^https:\/\//.test(m[1])) return log('The push server address must start with https://');
    settings.pushServer = m[1].replace(/\/+$/, '');
    saveSettings();
    log(`Push server set: ${settings.pushServer}`);
    return invalidate();
  }
  log('Usage: PUSH ON|OFF|TEST, PUSH TYPE <warnings|watches|arrival|precip|lightning|cells|freeze|aqi> ON|OFF, PUSH AQI 51|101|151|201, PUSH LIGHTNING 10|20|30, PUSH PLACE <n> ON|OFF, PUSH QUIET ON|OFF|hh:mm hh:mm, PUSH SERVER <url>');
  show('sys');
}

function setHome(place) {
  state.home = place ? { name: place.name, lat: place.lat, lon: place.lon } : null;
  save('home', state.home);
  state.updated.favAlerts = 0;
  syncPlaces();
  invalidate();
}

function renamePlace(which, name) {
  name = name.trim();
  if (!name) return log('Give a name, e.g. FAV NAME 2 Work');
  if (which === 'home') {
    if (!state.home) return log('No home set.');
    if (samePlace(state.loc, state.home)) { state.loc.name = name; save('loc', state.loc); }
    state.home.name = name;
    save('home', state.home);
  } else {
    const f = state.favs[which];
    if (!f) return log(`No favorite ${which + 1}.`);
    if (samePlace(state.loc, f)) { state.loc.name = name; save('loc', state.loc); }
    if (samePlace(state.home, f)) { state.home.name = name; save('home', state.home); }
    f.name = name;
    save('favs', state.favs);
  }
  log(`Renamed to ${name}`);
  syncPlaces();
  invalidate();
}

// ------------------------------------------------------------------ offline snapshot
function saveSnap() {
  if (!state.loc) return;
  const snap = { lat: state.loc.lat, lon: state.loc.lon, ok: state.ok };
  for (const k of SNAP_KEYS) snap[k] = state[k];
  save('snap', snap);
}

function loadSnap() {
  const snap = load('snap', null);
  if (!snap || !state.loc || Math.abs(snap.lat - state.loc.lat) > 1e-4 || Math.abs(snap.lon - state.loc.lon) > 1e-4) return;
  for (const k of SNAP_KEYS) if (snap[k] != null) state[k] = snap[k];
  state.ok = snap.ok || {};
  if (state.meta) setTimeZone(state.meta.timeZone);
}

// When data is old because the network is down, return the time of the last good update.
function staleSince() {
  const t = state.ok.obs || state.ok.fc;
  if (!t || !state.loc) return null;
  const failing = !navigator.onLine || state.errors.obs || state.errors.fc || state.errors.meta;
  return failing && Date.now() - t > 10 * 60e3 ? t : null;
}

const inflight = {};
async function run(key) {
  if (inflight[key]) return;
  inflight[key] = true;
  const token = locToken;
  try {
    await jobs[key]();
    if (token !== locToken) return;
    delete state.errors[key];
    state.ok[key] = Date.now();
    if (SNAP_KEYS.includes(key)) saveSnap();
    if (clockOn) { noteForLog(key); ambient.seek(); }
  } catch (e) {
    if (token !== locToken) return;
    fail(key, e);
  } finally {
    inflight[key] = false;
    if (token === locToken) {
      state.updated[key] = Date.now();
      invalidate();
    }
  }
}

let metaPromise = null;
const NEEDS_META = ['fc', 'hourly', 'afd', 'areaAlerts', 'grid', 'hist', 'hwo'];
async function tick(force = false) {
  if (!state.loc) return;
  if (!state.meta) {
    // looked up alongside the rest: radar, alerts, rain and lightning only need the coordinates
    if (!metaPromise && (force || Date.now() - (state.updated.meta || 0) > 30e3)) {
      metaPromise = loadMeta().finally(() => { metaPromise = null; });
      metaPromise.then(ok => { if (ok) { if (state.obs?.est || !state.obs) state.updated.obs = 0; tick(); } });
    }
  }
  const now = Date.now();
  let obsRan = false;
  for (const key of Object.keys(EVERY)) {
    if (!state.meta && (NEEDS_META.includes(key) || (key === 'obs' && metaPromise))) continue;
    if ((key === 'areaAlerts' || key === 'radar') && state.panel !== 'radar' && !clockOn) continue;
    if (key === 'grid' && state.panel !== 'meteo') continue;
    if (key === 'hist' && state.panel !== 'meteo' && !clockOn) continue;
    if (key === 'rainEst' && !clockOn) continue;
    if (key === 'news' && !(state.panel === 'news' || (clockOn && settings.news.ticker)) ) continue;
    if (key === 'remSync' && push.support() !== 'ok') continue;
    if (key === 'health' && !(state.panel === 'sys' && settings.push.on && push.support() === 'ok')) continue;
    if (key === 'ride' && !(clockOn || ['now', 'ride', 'brief', 'work'].includes(state.panel))) continue;
    if (key === 'air' && !(clockOn || ['now', 'brief'].includes(state.panel))) continue;
    if (key === 'mcompare' && !(state.panel === 'models' && state.models.view === 'compare')) continue;
    if (key === 'mens' && !(state.panel === 'models' && state.models.view === 'ensemble')) continue;
    if (key === 'msnd' && !(state.panel === 'models' && state.models.view === 'sounding')) continue;
    if (key === 'hwo' && state.panel !== 'brief') continue;
    if ((key === 'brief' || key === 'national') && state.panel !== 'brief' && !clockOn) continue;
    if (key === 'ltg' && !(clockOn || state.panel === 'now')) continue;
    if (key === 'ltgAll' && state.panel !== 'radar' && !clockOn) continue;
    if (key === 'radarSrc' && (state.panel !== 'radar' || rsrc.src.product === 'MOSAIC' || rsrc.src.archive)) continue;
    if (key === 'cells' && !(clockOn || takeoverAlerts.length || ['now', 'radar', 'spc'].includes(state.panel))) continue;
    if ((key === 'ltg' || key === 'ltgAll' || key === 'national') && !push.serverUrl()) continue;
    if (key === 'favAlerts' && !otherFavs().length) { state.favAlerts = null; continue; }
    const last = state.updated[key] || 0;
    const wait = state.errors[key] || (key === 'obs' && state.obs?.est) ? Math.min(EVERY[key], 60e3) : EVERY[key];
    if (force || now - last >= wait) { run(key); if (key === 'obs') obsRan = true; }
  }
  if (obsRan && !force) audio.refreshTick();
}

function setLocation(loc, announce = true) {
  locToken++;
  state.loc = loc;
  save('loc', loc);
  Object.assign(state, { meta: null, stations: null, obs: null, fc: null, hourly: null, alerts: null, areaAlerts: null, afd: null, spc: null, grid: null, hist: null, rainEst: null, storm: null, favAlerts: null, outlook: null, mcompare: null, mens: {}, msnd: {}, brief: null, hwo: null, ltg: null, errors: {}, updated: {}, ok: {}, scroll: {} });
  centeredFor = null;
  if (state.panel === 'radar') centerRadarOnce();
  if (announce) log(`Location set: ${loc.name}`);
  invalidate();
  tick(true);
  if (rsrc.src.product !== 'MOSAIC' && rsrc.src.siteAuto) setProduct(rsrc.src.product);
}

// ------------------------------------------------------------------ alerts and takeover
function processAlerts() {
  const now = Date.now();
  for (const m of [ack, seen]) for (const k of Object.keys(m)) if (now - m[k] > 172800e3) delete m[k];
  const pend = [];
  for (const a of state.alerts) {
    if (a.messageType === 'Cancel') continue;
    const refs = (a.references || []).map(r => r.identifier || r['@id']);
    const isWarning = /Warning$/.test(a.event || '');
    if (isWarning && !(ack[a.id] || refs.some(r => ack[r]))) pend.push(a);
    if (!seen[a.id]) {
      const continuation = refs.some(r => seen[r]);
      seen[a.id] = now;
      if (!continuation && !isWarning) {
        log(`${a.event} in effect until ${new Date(a.ends || a.expires).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
        if (/Watch$/.test(a.event || '') && !clockOn) audio.watchChime();
      }
    }
  }
  save('seen', seen);
  save('ack', ack);
  const was = takeoverAlerts.length;
  takeoverAlerts = pend;
  if (pend.length) {
    if (!was) { state.scroll.takeover = 0; log(`${pend[0].event} issued for this location`); }
    document.title = `${pend[0].event.toUpperCase()} | EET`;
    if (ambient.isRunning()) ambient.stop(0.3);
    audio.startAlarm();
    cmdEl.blur();
  } else {
    audio.stopAlarm();
    document.title = 'Exterior Environment Terminal';
  }
  draw();
}

function acknowledge() {
  const now = Date.now();
  for (const a of takeoverAlerts) {
    ack[a.id] = now;
    for (const r of a.references || []) ack[r.identifier || r['@id']] = now;
  }
  save('ack', ack);
  takeoverAlerts = [];
  audio.stopAlarm();
  document.title = 'Exterior Environment Terminal';
  log('Warning acknowledged');
  if (clockOn) draw(); else show('alerts');
}

// ------------------------------------------------------------------ location actions
async function search(q) {
  state.panel = 'loc';
  state.search = { q, busy: true, results: [] };
  invalidate();
  try {
    const results = await api.geocode(q);
    state.search = { q, results };
    log(`${results.length} match${results.length === 1 ? '' : 'es'} for "${q}"`);
  } catch (e) {
    state.search = { q, error: `Search failed: ${e.message}`, results: [] };
  }
  invalidate();
}

async function useGPS() {
  log('Requesting device location...');
  try {
    const { lat, lon } = await api.deviceLocation();
    const loc = { name: `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon };
    setLocation(loc, false);
    const wait = setInterval(() => {
      if (state.loc !== loc || state.errors.meta) return clearInterval(wait);
      if (state.meta) {
        clearInterval(wait);
        if (state.meta.city) { loc.name = `Near ${state.meta.city}, ${state.meta.state}`; save('loc', loc); invalidate(); }
        log(`Location set: ${loc.name}`);
      }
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
  state.updated.favAlerts = 0;
  syncPlaces();
  invalidate();
}

// ------------------------------------------------------------------ commands
const PANEL_CMDS = { BRIEF: 'brief', BRF: 'brief', MODELS: 'models', MODEL: 'models', MDL: 'models', SOUNDING: 'models', METEO: 'meteo', METEOGRAM: 'meteo', GRAPH: 'meteo', NOW: 'now', HOURLY: 'hourly', FORECAST: 'week', '7DAY': 'week', '7-DAY': 'week', WEEK: 'week', RADAR: 'radar', ALERTS: 'alerts', AFD: 'afd', DISCUSSION: 'afd', SPC: 'spc', LOC: 'loc', SYS: 'sys', SETTINGS: 'sys', HELP: 'help', '?': 'help' };

function summary(panel) {
  if (panel === 'now' && state.obs) return `${fmtTempC(state.obs.p.temperature)} ${state.obs.p.textDescription || ''}, ${state.obs.est ? 'model estimate' : `station ${state.obs.station.id}`}`;
  if (panel === 'week' && state.fc?.periods?.[0]) return `${state.fc.periods[0].name}: ${state.fc.periods[0].shortForecast}`;
  if (panel === 'alerts' && state.alerts) return state.alerts.length ? `${state.alerts.length} active: ${state.alerts.map(a => a.event).join(', ')}` : 'No active alerts';
  if (panel === 'spc' && state.spc) return `Day 1: ${state.spc.days[0].cat || 'no risk area'} at this location`;
  return null;
}

function setOpt(key, val) {
  settings[key] = val;
  saveSettings();
  if (key === 'radarTint') { std.applyTint(); radarCache.key = null; }
  if (key === 'radarMode') { mapEl.hidden = true; radarCache.key = null; if (frame >= realCount()) setFrame(realCount() - 1); }
  invalidate();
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
  if (C === 'HOME') {
    if (!arg) {
      if (!state.home) { log('No home set. Use SET HOME on the place you want.'); return show('loc'); }
      return setLocation({ ...state.home });
    }
    if (A === 'CLEAR') { setHome(null); return log('Home cleared'); }
    if (A.startsWith('NAME')) return renamePlace('home', arg.slice(4));
    if (A === 'SET') return exec('SET HOME');
    return log('Usage: HOME, HOME NAME <name>, HOME CLEAR');
  }
  if (C === 'SET' && A === 'HOME') {
    if (!state.loc) return log('Set a location first.');
    setHome(state.loc);
    return log(`Home set: ${state.loc.name}`);
  }
  if (C === 'FAV' || C === 'FAVS') {
    if (!arg) return show('loc');
    const nm = /^NAME\s+(\d+)\s*(.*)$/i.exec(arg);
    if (nm) return renamePlace(+nm[1] - 1, nm[2]);
    const hm = /^HOME\s+(\d+)$/.exec(A);
    if (hm) {
      const f = state.favs[+hm[1] - 1];
      if (!f) return log(`No favorite ${hm[1]}.`);
      setHome(f);
      return log(`Home set: ${f.name}`);
    }
    const del = /^DEL(ETE)?\s+(\d+)$/.exec(A);
    if (del) {
      const i = +del[2] - 1;
      if (!state.favs[i]) return log(`No favorite ${del[2]}.`);
      const [f] = state.favs.splice(i, 1);
      save('favs', state.favs);
      log(`Deleted favorite: ${f.name}`);
      syncPlaces();
      return invalidate();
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
    if (A === 'ON' || A === 'OFF') { setOpt(C.toLowerCase(), A === 'ON'); return log(`${C} ${A}`); }
    return log(`Usage: ${C} ON or ${C} OFF`);
  }
  if (C === 'RADAR' && (A === 'ASCII' || A === 'STANDARD')) { setOpt('radarMode', A.toLowerCase()); return show('radar'); }
  if (C === 'RADAR' && ['MOSAIC', 'N0B', 'N0S'].includes(A)) { show('radar'); return setProduct(A); }
  if (C === 'RADAR' && A === 'LIVE') {
    rsrc.src.archive = null;
    if (playing) togglePlay();
    show('radar');
    rsrc.refreshLive().catch(() => {}).then(() => { applySource(); log('Radar: live'); draw(); });
    return;
  }
  if (C === 'RADAR' && /^\d{4}-\d{1,2}-\d{1,2}/.test(A)) {
    const at = pastTime(A);
    if (!at) return log('Usage: RADAR 2024-05-06 9:00 PM');
    if (!(at < Date.now()) || at < Date.UTC(2010, 0, 1)) return log('Pick a time between 2010 and now.');
    show('radar');
    log('Loading archived radar...');
    replay(at).then(() => {
      applySource();
      const a = rsrc.src.archive;
      log(`Radar archive: ${a.hi - a.lo + 1} scans in the loop, ${a.layers.length} that day`);
      togglePlay();
    }).catch(e => log(`Radar archive: ${e.message}`));
    return;
  }
  if (C === 'NOWCAST') return nowcastCommand(A);
  if (C === 'SITE') {
    if (A === 'AUTO' || !A) { rsrc.src.siteAuto = true; settings.radarSite = ''; }
    else { rsrc.src.siteAuto = false; rsrc.src.site = A.replace(/^K/, ''); settings.radarSite = rsrc.src.site; }
    saveSettings();
    if (rsrc.src.product === 'MOSAIC') { log(`Radar site ${A === 'AUTO' ? 'auto' : `K${rsrc.src.site}`}; pick N0B or N0S to use it.`); return; }
    return setProduct(rsrc.src.product);
  }
  if (C === 'ALARM') return alarmCommand(A);
  if (C === 'WORK') {
    const W = wk.work();
    if (/^LEAD\s+\d+$/.test(A)) { W.lead = Math.max(5, Math.min(180, +A.split(/\s+/)[1])); saveSettings(); workSync(true); log(`Head-out reminder ${W.lead} min before shifts`); return invalidate(); }
    if (/^RIDE\s+(ON|OFF)$/.test(A)) { W.ride = A.endsWith('ON'); saveSettings(); workSync(true); return invalidate(); }
    if (/^ROUTE\s+/.test(A)) { const r = wk.route(arg.replace(/^route\s+/i, '')); if (!r) return log('No such route'); W.route = r.name; saveSettings(); workSync(true); return invalidate(); }
    if (A === 'SYNC') return workSync();
    return show('work');
  }
  if (C === 'SHIFT') return shiftCommand(arg);
  if (C === 'RIDE') return rideCommand(A);
  if (C === 'ROUTE' || C === 'ROUTES') return arg ? routeCommand(arg, A) : show('ride');
  if (C === 'LEAVE' || C === 'RETURN') return leaveCommand(C, arg, A);
  if (C === 'REMIND' || C === 'REMINDER') return arg ? remindCommand('remind', arg) : show('time');
  if (C === 'TIMER' && /^WARN\s+\d+$/.test(A)) {
    settings.timerWarn = Math.min(120, +A.split(/\s+/)[1]);
    saveSettings();
    log(settings.timerWarn ? `New timers warn ${settings.timerWarn} min before they end (WARN n on one timer overrides)` : 'Timer warnings off');
    return invalidate();
  }
  if (C === 'TIMER') return arg ? remindCommand('timer', arg) : show('time');
  if (C === 'TIMERS' || C === 'REMINDERS' || C === 'TIME') { if (C !== 'TIME' || !arg) { tk.sync().then(() => invalidate()).catch(() => {}); return show('time'); } return worldCommand('TIME', arg, A); }
  if (C === 'WORLD' || C === 'CLOCKS') return worldCommand('WORLD', arg, A);
  if (C === 'NOTE' || C === 'TODO') {
    if (!arg) return show('notes');
    nt.add(C === 'TODO' ? 'todo' : 'note', arg);
    log(`${C === 'TODO' ? 'To-do' : 'Note'} saved`);
    return invalidate();
  }
  if (C === 'SWL') {
    if (A === 'LOCK') return void swlLock();
    swlTab(true);
    show('swl');
    return swl.command(arg);
  }
  if (C === 'TUNE') { show('tune'); return tune.command(arg); }
  if (C === 'NOTES' && (A === 'CODE' || /^RESTORE\b/.test(A))) return notesCommand(arg, A);
  if (C === 'NOTES' || C === 'TODOS') return show('notes');
  if (C === 'CLEAR' && A === 'DONE') { log(`Cleared ${nt.clearDone()} done to-do(s)`); return invalidate(); }
  if (C === 'CALC' || C === '=') {
    if (!arg) { const h = load('calcHist', []); if (!h.length) return log('Usage: CALC 14*3.5'); h.forEach(x => log(x)); return; }
    try { const v = tools.calc(arg, calcAns); calcOut(arg, tools.fmtNum(v), v); } catch (e) { log(`CALC: ${e.message}`); }
    return;
  }
  if (C === 'CONVERT' || C === 'CONV') { try { calcOut(arg, tools.convert(arg).split(' = ')[1], null); } catch (e) { log(`CONVERT: ${e.message}`); } return; }
  if (C === 'PAY') { try { const r = tools.pay(arg); calcOut(null, r.text, r.value); } catch (e) { log(e.message); } return; }
  if (C === 'HOURS') { try { const r = tools.between(arg); calcOut(null, `${r.text}`, +(r.min / 60).toFixed(4)); } catch (e) { log(e.message); } return; }
  if (C === 'TIP') { try { const r = tools.tip(arg); calcOut(null, r.text, r.value); } catch (e) { log(e.message); } return; }
  if (C === 'HOLIDAY' || C === 'HOLIDAYS') return holidayCommand(arg, A);
  if (C === 'NYE') return nyeCommand(arg, A);
  if (C === 'COUNTDOWN' || C === 'COUNTDOWNS') {
    if (!arg) return show('time');
    const rm = /^(REMOVE|DEL|DELETE)\s+(\d+)$/.exec(A);
    if (rm) {
      const c = settings.countdowns[+rm[2] - 1];
      if (!c) return log('No such countdown');
      settings.countdowns.splice(+rm[2] - 1, 1);
      saveSettings();
      log(`Countdown removed: ${c.text}`);
      return invalidate();
    }
    const c = tk.parseCountdown(arg);
    if (c.error) return log(c.error);
    settings.countdowns.push(c);
    saveSettings();
    log(tk.countdownText(c));
    return invalidate();
  }
  if (C === 'NEWS' || C === 'HEADLINES') {
    if (/^TICKER\s+(ON|OFF)$/.test(A)) { settings.news.ticker = A.endsWith('ON'); saveSettings(); log(`Headlines on the clock ticker ${settings.news.ticker ? 'on' : 'off'}`); return invalidate(); }
    if (A === 'REFRESH') { state.updated.news = 0; tick(); }
    return show('news');
  }
  if (C === 'FEED' || C === 'FEEDS') return feedCommand(C === 'FEEDS' ? '' : arg, C === 'FEEDS' ? '' : A);
  if (C === 'CHIME') {
    if (A === 'ON' || A === 'OFF' || !A) settings.chime.on = A ? A === 'ON' : !settings.chime.on;
    else if (A === 'TEST') { audio.unlock(); wake.chime(audio.context()); return log('Chime'); }
    else return log('Usage: CHIME ON|OFF|TEST');
    saveSettings();
    audio.unlock();
    log(`Hourly chime ${settings.chime.on ? 'on (clock mode)' : 'off'}`);
    return invalidate();
  }
  if (C === 'UPDATE' || C === 'RELOAD') { log('Checking for updates...'); checkUpdate(true); return; }
  if (C === 'SLEEP') {
    const n = A === 'OFF' || A === '0' ? 0 : +A;
    if (![0, 30, 60, 90].includes(n) || (!A)) return log('Usage: SLEEP 30|60|90|OFF');
    settings.ambient.sleep = n;
    saveSettings();
    sleepAt = n && ambient.isRunning() ? Date.now() + n * 60e3 : 0;
    log(n ? `Sleep timer ${n} min: everything fades out over 2 minutes${ambient.isRunning() ? '' : ' (counts from when the sound starts)'}` : 'Sleep timer off');
    return invalidate();
  }
  if (C === 'DRONE') {
    const a = settings.ambient;
    const m = /^VOL(?:UME)?\s+([1-5])$/.exec(A);
    if (A === 'ON' || A === 'OFF' || !A) a.drone = A ? A === 'ON' : !a.drone;
    else if (m) a.droneVol = +m[1];
    else if (A === 'NEXT' || A === 'SKIP') {
      if (!ambient.dronePlaying()) return log('No system playing (clock at night with SOUND on)');
      ambient.droneNext();
      return setTimeout(() => log(`Crossfading to SYSTEM ${String(ambient.dronePlaying().n).padStart(2, '0')} ${ambient.dronePlaying().name}`), 50);
    }
    else return log('Usage: DRONE ON|OFF, DRONE VOL 1-5, DRONE NEXT');
    saveSettings();
    ambient.setDrone(a.drone, a.droneVol);
    log(`Sleep systems ${a.drone ? `on, level ${a.droneVol} (under the night ambience)` : 'off'}`);
    return invalidate();
  }
  if (C === 'AMBIENT') {
    const a = settings.ambient;
    const m = /^VOL(?:UME)?\s+([1-5])$/.exec(A);
    if (A === 'ON' || A === 'OFF') a.on = A === 'ON';
    else if (A === 'INSIDE' || A === 'OUTSIDE') { a.mode = A.toLowerCase(); ambient.setMode(a.mode); }
    else if (/^MIX\s+(ON|OFF)$/.test(A)) { a.mix = A.endsWith('ON'); ambient.setMix(a.mix); }
    else if (m) a.vol = +m[1];
    else if (A === '+' || A === '-') a.vol = Math.max(1, Math.min(5, a.vol + (A === '+' ? 1 : -1)));
    else if (!A) a.on = !a.on;
    else return log('Usage: AMBIENT ON|OFF, AMBIENT INSIDE|OUTSIDE, AMBIENT MIX ON|OFF, AMBIENT VOL 1-5');
    saveSettings();
    audio.unlock();
    ambient.setVolume(a.vol);
    log(`Night ambience ${a.on ? `on, ${a.mode}, ${a.mix ? 'mixing with other audio' : 'plays on silent'}, volume ${a.vol}${clockOn ? (isNight() ? '' : ' (starts at sunset)') : ' (plays in clock mode at night)'}` : 'off'}`);
    ambientTick();
    return invalidate();
  }
  if (C === 'SAT') {
    const v = { OFF: 'off', VIS: 'vis', VISIBLE: 'vis', IR: 'ir', INFRARED: 'ir', WV: 'wv', VAPOR: 'wv' }[A];
    if (!v) return log('Usage: SAT OFF|VIS|IR|WV');
    settings.sat = v; saveSettings();
    applySource(true); show('radar');
    return;
  }
  if (C === 'TEST' && A === 'ALARM') return testAlarm();
  if (C === 'PUSH') return pushCommand(A, arg);
  if (C === 'BRIEF' && arg) return briefCommand(A);
  if (C === 'CLOCK' && /^LINES?$/.test(A)) {
    show('sys');
    const idx = P.sys(state, layout.body.w).lines.findIndex(ln => ln.some(x => x.t === 'Clock lines'));
    state.scroll.sys = Math.max(0, idx);
    return draw();
  }
  if (C === 'CLOCK') return setClock(true);
  if (C === 'WX' || C === 'DAY' || C === 'ALERT') return openGroup(C);
  if (C === 'REFRESH') { log('Refreshing all data'); return tick(true); }
  if (C === 'CLEAR' || C === 'CLS') { logLines.length = 0; return draw(); }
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

// ------------------------------------------------------------------ keyboard
const history = load('history', []);
let hIdx = history.length;
['input', 'keyup', 'click', 'focus', 'blur', 'select'].forEach(ev => cmdEl.addEventListener(ev, draw));
cmdEl.addEventListener('keydown', e => {
  if (e.key.length === 1 || e.key === 'Backspace') audio.keyClick();
  if (e.key === 'ArrowUp' && history.length) { hIdx = Math.max(0, hIdx - 1); cmdEl.value = history[hIdx]; e.preventDefault(); draw(); }
  if (e.key === 'ArrowDown' && history.length) { hIdx = Math.min(history.length, hIdx + 1); cmdEl.value = history[hIdx] || ''; e.preventDefault(); draw(); }
  if (e.key === 'Enter') {
    e.preventDefault();
    const v = cmdEl.value;
    cmdEl.value = '';
    draw();
    if (v.trim()) {
      if (!/^\s*swl\b/i.test(v)) {            // history is stored as plain text
        history.push(v.trim());
        while (history.length > 50) history.shift();
        save('history', history);
      }
      hIdx = history.length;
      exec(v);
    }
  }
});

document.addEventListener('keydown', e => {
  if (e.target.closest?.('#swl')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (takeoverAlerts.length) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); acknowledge(); }
    else if (e.key === 'PageDown' || e.key === 'ArrowDown') scrollBy(5);
    else if (e.key === 'PageUp' || e.key === 'ArrowUp') scrollBy(-5);
    return;
  }
  if (clockOn) {
    if (e.target === cmdEl) return;
    if (e.key === 'Escape' || e.key === 'Enter') setClock(false); else revealExit();
    return;
  }
  if (e.key === 'PageDown') { e.preventDefault(); return scrollBy(layout.body.h - 2); }
  if (e.key === 'PageUp') { e.preventDefault(); return scrollBy(-(layout.body.h - 2)); }
  if (e.target === cmdEl) return;
  if (e.key.length === 1) cmdEl.focus();
});

// no page zoom: Safari ignores user-scalable=no, so block its pinch here (double-tap zoom is
// off through touch-action: manipulation in the CSS).
// The radar's own pinch handling and the standard map are unaffected.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => { if (e.scale !== undefined && e.scale !== 1) e.preventDefault(); }, { passive: false });

const unlock = () => audio.unlock();
document.addEventListener('pointerdown', unlock);
document.addEventListener('keydown', unlock);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); if (clockOn) requestWake(); } });

let resizeT = 0;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(measure, 120); });

// periodic redraws: matrix flicker, header clock, takeover flash
setInterval(() => { if (!takeoverAlerts.length) draw(); }, 350);
setInterval(() => { if (takeoverAlerts.length) { flash = !flash; draw(); } }, 500);

// ------------------------------------------------------------------ start
if (state.home && !samePlace(state.loc, state.home)) { state.loc = { ...state.home }; save('loc', state.loc); }
loadSnap();
syncPlaces();
// Self-update: home-screen apps on iOS can keep running an old copy for a long time, so the
// page asks the server which version is current and reloads itself onto it.
const APP_VERSION = state.version;
async function checkUpdate(force) {
  let latest = null;
  try {
    const html = await (await fetch('./index.html?check=' + Date.now(), { cache: 'no-store' })).text();
    latest = (/main\.js\?v=(\d+)/.exec(html) || [])[1] || null;
  } catch { /* offline */ }
  if (!latest) { if (force) log('Could not reach the server to check for updates.'); return; }
  if (latest === APP_VERSION && !force) return;
  if (!force && nye.armed() && (newYear() || clockOn)) return;                      // a reload would disarm the video
  if (latest === APP_VERSION) log(`Up to date (${APP_VERSION}). Reloading anyway.`);
  if (!force && swl.isOpen()) return;       // the next check gets it
  // one automatic try per version so a stale CDN can't loop us
  if (!force && sessionStorage.getItem('eet.updTried') === latest) return;
  sessionStorage.setItem('eet.updTried', latest);
  if (!force && clockOn && ambient.isRunning()) { log(`Update ${latest} ready; it applies when you leave the clock or type UPDATE.`); return; }
  if (swl.isOpen()) await swlLock();
  try { for (const k of await caches.keys()) if (k.startsWith('eet-')) await caches.delete(k); } catch { /* no cache api */ }
  try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch { /* ignore */ }
  location.reload();
}
setTimeout(() => checkUpdate(false), 4000);
setInterval(() => { if (!document.hidden && !(clockOn && ambient.isRunning())) checkUpdate(false); }, 30 * 60e3);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // check for a new version whenever the app comes back to the front
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); checkUpdate(false); } });
  }).catch(() => {});
  // tapping a notification (e.g. the morning brief) while EET is already open
  navigator.serviceWorker.addEventListener('message', e => {
    let p = e.data?.type === 'panel' && e.data.panel;
    if (e.data?.type === 'open') {
      const q = new URL(e.data.url, location.href).searchParams;
      p = q.get('panel');
      openRemCard(q);
      version++;
    }
    if (p && p !== 'clock' && TABS.some(t => t[0] === p)) { if (clockOn) setClock(false); show(p); }
  });
}
// opened from a notification: ./?panel=brief
{
  const q0 = new URLSearchParams(location.search);
  const p = q0.get('panel');
  if (q0.get('rem')) setTimeout(() => { openRemCard(q0); invalidate(); }, 0);
  if (p && TABS.some(t => t[0] === p && p !== 'clock')) {
    state.panel = p;
    if (clockOn) { clockOn = false; save('clockOn', false); }
    window.history.replaceState(null, '', location.pathname);
  }
}
// radar product and site from last time
rsrc.src.siteAuto = !settings.radarSite;
if (settings.radarSite) rsrc.src.site = settings.radarSite;
if (settings.radarProduct && settings.radarProduct !== 'MOSAIC' && state.loc) setProduct(settings.radarProduct);
else if (settings.sat && settings.sat !== 'off') applySource();
window.addEventListener('online', () => { draw(); tick(true); });
window.addEventListener('offline', draw);

document.fonts.ready.then(() => {
  measure();
  if (state.loc) {
    log(`Location: ${state.loc.name}`);
    tick(true);
  } else {
    state.panel = 'loc';
    log('Set a location to begin. Type HELP for commands.');
  }
  setInterval(() => tick(), 15e3);
});
