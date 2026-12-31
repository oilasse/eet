// TUNE: what a shortwave signal probably is, from its frequency and the time, and what is on
// the air now. The schedule is EiBi's (data/shortwave.json, built by tools/mkschedule.py) and
// is kept for offline use. A match is only ever probable: the station's own ID settles it.

import { parseFreq } from './swl.js?v=202612310725';
import { seg, L, blank, wrap, btn, flow, ascii } from './text.js?v=202612310725';
import { fmtTime, sunAltitude } from './util.js?v=202612310725';
import { load, save } from './store.js?v=202612310725';

let S = null, failed = '', loading = null, hooks = { redraw() {}, log() {}, top() {}, go() {} };
let view = 'freq';                       // 'freq', 'now' or 'find'
let typed = '', khz = null, query = '', pick = null;
let ear = null;                          // LISTEN open: {khz, name, mode, rx, heard}
let opt = { win: 10, lang: '', kind: '', ...load('tune', {}) };

export function init(h) { hooks = h; }
export function use(schedule) { S = schedule; }             // for the tests
export function open() {
  if (S || loading) return loading;
  failed = '';
  loading = fetch('./data/shortwave.json').then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(d => { S = d; }).catch(e => { failed = e.message || 'no connection'; }).finally(() => { loading = null; hooks.redraw(); });
  return loading;
}

// ------------------------------------------------------------------ the schedule
// Row: [kHz, start, end, weekday bits (Monday 1; 0 is daily), station, language, target, site,
//       note, valid from MMDD, valid to MMDD, last heard YYMM]
const DAY = 86400e3;
const hhmm = t => Math.floor(t / 100) * 3600e3 + (t % 100) * 60e3;
const mmdd = ms => { const d = new Date(ms); return (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };

// Does a broadcast that starts on this UTC day run? (Days in the list are those of the start.)
function runs(r, day0) {
  const d = new Date(day0), wd = (d.getUTCDay() + 6) % 7, note = r[8] || '', md = mmdd(day0), from = r[9] || 0, to = r[10] || 0;
  if (r[3] && !(r[3] >> wd & 1)) return false;
  if (note[0] === 'd') return +note.slice(1) === md;
  if (note[0] === 'n') { const n = d.getUTCDate(); if (note[1] === 'L' ? mmdd(day0 + 7 * DAY) > 100 && new Date(day0 + 7 * DAY).getUTCMonth() === d.getUTCMonth() : Math.ceil(n / 7) !== +note[1]) return false; }
  if (from && to) return from <= to ? md >= from && md <= to : md >= from || md <= to;
  if (from) return season(md) >= season(from);
  if (to) return season(md) <= season(to);
  return true;
}
// Winter seasons cross New Year, so count from July then; summer ones count from January.
const season = md => (S.season[0] === 'B' && md < 700 ? md + 1200 : md);

// The run under way at this moment, or the next to start within ahead ms: {start, end} or null.
export function airing(r, ms, ahead = 0) {
  const today = Math.floor(ms / DAY) * DAY, a = hhmm(r[1]), b = hhmm(r[2]) + (r[2] <= r[1] ? DAY : 0);
  for (const day0 of [today - DAY, today, today + DAY]) {
    const start = day0 + a, end = day0 + b;
    if (end > ms && start <= ms + ahead && runs(r, day0)) return { start, end, always: b - a >= DAY };
  }
  return null;
}

const RELIGIOUS = /\b(WWCR|WTWW|WEWN|WHRI|WMLK|WJHR|WINB|WTJC|KVOH|KJES|KNLS|WWRB|TWR|KTWR|AWR|FEBA|FEBC|HCJB|Trans World|Adventist|Vatican|Reach Beyond|Bible|eBible|Gospel|Hope Radio|World Harvest|Martyrs|Maria|Fellowship|Church|Christian|Mission|Missionary|Overcomer|Bro\.? Stair|Family Radio|Madagascar World Voice)\b/i;
const NEWS = /\b(Marti|Habana|BBC|VOA|Voice of (America|Korea|Vietnam|Turkey|Greece|Iran|Mongolia|Nigeria)|Radio Free|Farda|Liberty|China Radio|CRI|CNR\d*|Romania Int|RFI|France Int|KBS|NHK|Taiwan Int|All India|Exterior|Slovakia|Prague|Deutsche Welle|DW|TRT|New Zealand|RNZ|Rebelde|Progreso)\b/i;
const MUSIC = /\b(Music|Musik|Oldies)\b/i;
const VOICE = /volmet|\bUSCG\b|coast ?guard|air force|military|\bnavy\b|maritime|weather|\bmeteo|\bfax\b|trading|\bLDOC\b|\bCEP\b|^(New York|San Francisco|Gander|Shanwick|Shannon|Piarco|Santa Maria|Arinc|Stockholm) R\w*|^[VNKW][A-Z]{2}\b/i;
export function kindOf(r) {
  const name = S.stations[r[4]], lang = r[5];
  if (lang === '-TS') return 'Time signal';
  if (/jammer|firedrake/i.test(name)) return 'Jamming';
  if (lang === '-MX' || MUSIC.test(name)) return 'Music';
  if (!lang || /^-(CW|HF|TY)/.test(lang) || VOICE.test(name)) return 'Utility';
  return RELIGIOUS.test(name) ? 'Religious' : NEWS.test(name) ? 'News/Talk' : 'Unknown';
}
export const KINDS = ['News/Talk', 'Religious', 'Music', 'Time signal', 'Utility'];
export const LANGS = [['E', 'English'], ['S', 'Spanish'], ['F', 'French'], ['A', 'Arabic'], ['M', 'Mandarin'], ['R', 'Russian'], ['P', 'Portuguese'], ['*', 'Other']];
const NOSPEECH = { '-CW': 'Morse', '-HF': 'Data', '-TY': 'Data', '-MX': 'Music', '-TS': 'Time signal', '-EC': 'Carrier only' };
const langName = r => r[5].split(',').map(c => NOSPEECH[c] || S.langs[c] || '').filter(Boolean).join('/');
const TARGETS = { Af: 'Africa', Am: 'the Americas', As: 'Asia', Car: 'the Caribbean', Cau: 'the Caucasus', CIS: 'the former USSR', Eu: 'Europe', FE: 'the Far East', Glo: 'the world', LAm: 'Latin America', ME: 'the Middle East', NAO: 'the North Atlantic', Oc: 'Oceania', SEA: 'Southeast Asia', SEE: 'Southeast Europe', Sib: 'Siberia', Tib: 'Tibet',
  NAm: 'North America', ENA: 'eastern North America', CNA: 'central North America', WNA: 'western North America', CAm: 'Central America', SAm: 'South America', WEu: 'western Europe', EEu: 'eastern Europe', CEu: 'central Europe', NEu: 'northern Europe', SEu: 'southern Europe', WAf: 'West Africa', EAf: 'East Africa', CAf: 'Central Africa', NAf: 'North Africa', SAf: 'southern Africa', SAs: 'South Asia', CAs: 'Central Asia', EAs: 'East Asia', USA: 'the USA' };
const targetName = t => TARGETS[t] || S.countries[t] || '';

// ------------------------------------------------------------------ how likely
const RAD = Math.PI / 180;
export function distance(a, b) {                               // km
  const h = Math.sin((b[0] - a[0]) * RAD / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin((b[1] - a[1]) * RAD / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function midpoint(a, b) {
  const bx = Math.cos(b[0] * RAD) * Math.cos((b[1] - a[1]) * RAD), by = Math.cos(b[0] * RAD) * Math.sin((b[1] - a[1]) * RAD), ca = Math.cos(a[0] * RAD);
  return [Math.atan2(Math.sin(a[0] * RAD) + Math.sin(b[0] * RAD), Math.hypot(ca + bx, by)) / RAD, a[1] + Math.atan2(by, ca + bx) / RAD];
}
// Which target areas take in a place in North America. Elsewhere only distance and light count.
function covers(t, [lat, lon]) {
  if (lat < 14 || lat > 72 || lon > -52 || lon < -170) return t === 'Glo';
  return ['NAm', 'Am', 'Glo'].includes(t) || (t === 'USA' && lat > 24 && lat < 50) || (t === 'CAN' && lat > 42) || (t === 'MEX' && lat < 33) || (t === 'ENA' && lon > -100) || (t === 'CNA' && lon < -85 && lon > -110) || (t === 'WNA' && lon < -95);
}
// Rough odds of the path being open: high bands want daylight along it, low ones darkness.
function closed(mhz, km, from, to, ms) {
  const lit = [from, midpoint(from, to), to].filter(p => sunAltitude(p[0], p[1], ms) > -3).length / 3;
  if (mhz < 3) return km < 150 ? 0 : lit * 80 + (km > 2500 ? 40 : 0);
  if (km < 300) return mhz > 10 ? 25 : 0;
  if (mhz < 5.7) return lit * 50;
  if (mhz < 9) return lit * 25;
  if (mhz < 12) return km > 4000 ? lit * 15 : 0;
  return (1 - lit) * (mhz < 14.5 ? 25 : 45);
}
const HERE = [39, -97];                                        // the middle of the US, until a location is set
// A score, from which the words come. Nothing here is measured: it is a ranking.
export function score(r, off, here, ms) {
  const [, lat, lon] = S.places[r[7]], note = r[8] || '';
  let s = 100 - 3 * off;
  if (lat != null) {
    const at = [lat, lon], km = distance(at, here);
    s -= Math.min(80, km / 1000 * 8) + closed(r[0] / 1000, km, at, here, ms);
  } else s -= 60;
  if (covers(r[6], here)) s += 40;
  const kind = kindOf(r);
  if (kind === 'Utility') s -= 45;                             // most need SSB or a decoder
  if (/pirate/i.test(S.stations[r[4]])) s -= 60;               // whole ranges are listed for them
  if (note && !/^[dn]/.test(note)) s -= 20;                    // irregular, alternative, test
  const heard = r[11], now = new Date(ms), age = heard ? (now.getUTCFullYear() % 100 - Math.floor(heard / 100)) * 12 + now.getUTCMonth() + 1 - heard % 100 : 0;
  if (age > 14) s -= 15;
  return s;
}
const word = (s, best) => (s >= 60 && s >= best - 45 ? 'Probable' : s >= 20 ? 'Possible' : 'Unlikely');

const langFits = r => !opt.lang || !r[5] || r[5][0] === '-' || r[5].split(',').some(c => (opt.lang === '*' ? !LANGS.some(l => l[0] === c) : c === opt.lang));
const kindFits = r => { if (!opt.kind) return true; const k = kindOf(r); return k === 'Unknown' || k === opt.kind; };

// What is on within win kHz of a dial reading: best first, one entry per station and frequency.
export function lookup(f, ms, here = HERE, win = opt.win) {
  const on = [], off = [];
  for (const r of S.rows) {
    const d = Math.abs(r[0] - f);
    if (d > win || !langFits(r) || !kindFits(r)) continue;
    const air = airing(r, ms);
    if (air) on.push({ r, air, off: r[0] - f, s: score(r, d, here, ms) });
    else { const next = airing(r, ms, DAY); if (next) off.push({ r, air: next, off: r[0] - f, s: score(r, d, here, next.start) }); }
  }
  const once = list => { const seen = new Set(); return list.filter(x => { const k = `${x.r[0]}|${x.r[4]}`; return !seen.has(k) && seen.add(k); }); };
  const hits = once(on.sort((a, b) => b.s - a.s)), best = hits[0]?.s ?? 0;
  for (const h of hits) h.word = word(h.s, best);
  return { on: hits, off: once(off.filter(x => x.s >= 20).sort((a, b) => a.air.start - b.air.start)) };
}

const BANDS = [[2300, 2500, '120 m'], [3200, 3400, '90 m'], [3900, 4000, '75 m'], [4750, 5100, '60 m'], [5101, 6300, '49 m'], [6800, 7800, '41 m'], [9200, 10000, '31 m'], [11500, 12200, '25 m'], [13500, 13900, '22 m'], [14990, 15900, '19 m'], [17400, 18000, '16 m'], [18900, 19100, '15 m'], [21400, 21900, '13 m'], [25600, 26100, '11 m']];
// Broadcasters worth trying at this moment, by band, and those that start within the hour.
export function onNow(ms, here = HERE) {
  const seen = new Set(), now = [], soon = [];
  for (const r of S.rows) {
    if (r[0] < 2300 || r[0] > 26100 || !langFits(r) || !kindFits(r) || ['Utility', 'Jamming'].includes(kindOf(r))) continue;
    const air = airing(r, ms, 3600e3);
    if (!air) continue;
    const s = score(r, 0, here, Math.max(ms, air.start));
    if (s < 60) continue;
    (air.start > ms ? soon : now).push({ r, air, s });
  }
  const once = l => l.sort((a, b) => b.s - a.s).filter(x => { const k = `${x.r[0]}|${x.r[4]}`; return !seen.has(k) && seen.add(k); });
  const live = once(now), next = once(soon);
  const bands = BANDS.map(([a, b, name]) => ({ name, list: live.filter(x => x.r[0] >= a && x.r[0] <= b).sort((x, y) => x.r[0] - y.r[0]) })).filter(b => b.list.length);
  const rest = live.filter(x => kindOf(x.r) === 'Time signal' && !BANDS.some(([a, b]) => x.r[0] >= a && x.r[0] <= b));
  if (rest.length) bands.push({ name: 'Other', list: rest.sort((x, y) => x.r[0] - y.r[0]) });
  return { bands, soon: next.filter(x => BANDS.some(([a, b]) => x.r[0] >= a && x.r[0] <= b)).sort((a, b) => a.air.start - b.air.start || a.r[0] - b.r[0]) };
}

export function find(q) {
  const words = ascii(q).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const names = S.stations.map(n => words.every(w => n.toLowerCase().includes(w)));
  return S.rows.filter(r => names[r[4]]);
}

// ------------------------------------------------------------------ online receivers
// Other people's receivers, opened on their own page: they are plain http, so a player inside
// EET is not possible. Volunteers run them; any one can be full or gone, hence several.
// [name, address, lat, lon]; WebSDRs (as opposed to KiwiSDRs) take the frequency differently.
export const RECEIVERS = [
  ['Austin, TX (AG5RT 1)', 'http://ctxsdr.proxy.kiwisdr.com', 30.43, -97.70],
  ['Austin, TX (AG5RT 2)', 'http://22733.proxy.kiwisdr.com', 30.43, -97.69],
  ['New Braunfels, TX (N5SNT)', 'http://home.jeffreyrandow.org:8075', 29.67, -98.12],
  ['Houston, TX', 'http://22156.proxy.kiwisdr.com:8073', 29.43, -95.27],
  ['Fuquay-Varina, NC (NE4DX)', 'http://ne4dx.proxy.kiwisdr.com', 35.58, -78.78],
  ['Rochester, NY', 'http://jimlill.com:8073', 43.13, -77.58],
  ['Twente, Netherlands (WebSDR)', 'http://websdr.ewi.utwente.nl:8901', 52.24, 6.85],
];
const MAP = 'http://rx.kiwisdr.com';
export function receivers(here = HERE) {
  const gone = opt.rxOff || [];
  return [...(opt.rx || []).map(([name, url]) => ({ name, url, mine: true })),
    ...RECEIVERS.filter(r => !gone.includes(r[1])).map(([name, url, lat, lon]) => ({ name, url, km: distance([lat, lon], here) })).sort((a, b) => a.km - b.km)];
}
// KiwiSDRs usually ask for a name or callsign; u= answers it. Others on the receiver see it.
export function link(url, f, mode, who = opt.who || '') {
  const base = url.replace(/\/+$/, ''), m = mode.toLowerCase();
  return /websdr/i.test(url) || /:890\d$/.test(base) ? `${base}/?tune=${f}${m}` : `${base}/?f=${f}${m}z8${who ? `&u=${encodeURIComponent(who)}` : ''}`;
}
function nameCommand(a) {
  const who = ascii(a).replace(/[^\w .\/-]/g, '').trim().slice(0, 16).trim();
  if (/^off$/i.test(a)) { delete opt.who; hooks.log('No name sent to receivers'); }
  else if (who.length > 1) { opt.who = who; hooks.log(`Receivers will be told: ${who}`); }
  else return hooks.log(opt.who ? `Receivers are told: ${opt.who}. TUNE NAME OFF to stop` : 'TUNE NAME <name or callsign>');
  keep();
}
// TUNE RX, TUNE RX ADD <address> [name], TUNE RX REMOVE <n>, TUNE RX RESET
function rxCommand(a) {
  const add = /^add\s+(\S+)\s*(.*)$/i.exec(a), del = /^remove\s+(\d+)$/i.exec(a);
  if (add) {
    let u;
    try { u = new URL(/^https?:\/\//i.test(add[1]) ? add[1] : `http://${add[1]}`); } catch { return hooks.log('TUNE RX ADD <address> [name]'); }
    if (!u.hostname.includes('.')) return hooks.log('TUNE RX ADD <address> [name]');
    const at = u.origin.toLowerCase();
    opt.rx = [...(opt.rx || []).filter(r => r[1] !== at), [ascii(add[2]).slice(0, 40) || u.host, at]];
    hooks.log('Receiver added');
  } else if (del) {
    const r = receivers(hooks.here?.() || HERE)[del[1] - 1];
    if (!r) return hooks.log('TUNE RX: no such number');
    if (r.mine) opt.rx = opt.rx.filter(x => x[1] !== r.url); else opt.rxOff = [...(opt.rxOff || []), r.url];
    hooks.log(`Removed ${r.name}`);
  } else if (/^reset$/i.test(a)) { delete opt.rx; delete opt.rxOff; hooks.log('Receiver list reset'); }
  else if (a) return hooks.log('TUNE RX ADD <address> [name], REMOVE <n> or RESET');
  keep();
  ear ??= { khz: khz || 10000, name: khz ? '' : 'WWV', mode: 'AM', rx: '', heard: '' };
  view = 'freq';
}

// ------------------------------------------------------------------ commands and taps
export function command(arg) {
  const a = arg.trim();
  if (/^name\b/i.test(a)) { nameCommand(a.slice(4).trim()); return hooks.redraw(); }
  if (!/^rx\b/i.test(a)) ear = null;
  if (/^now$/i.test(a)) view = 'now';
  else if (/^rx\b/i.test(a)) rxCommand(a.slice(2).trim());
  else if (/^find\b/i.test(a)) { query = a.slice(4).trim(); view = 'find'; }
  else if (a) {
    const f = parseFreq(a);
    if (!f) return hooks.log('TUNE 15155, TUNE NOW or TUNE FIND <station>');
    set(f);
  }
  pick = null;
  hooks.top();
  hooks.redraw();
}
function set(f) { khz = f; typed = ''; view = 'freq'; pick = null; }
const keep = () => save('tune', opt);

export function action(arg) {
  const [what, ...rest] = arg.split(':'), v = rest.join(':');
  if (what === 'listen') { const [f, mode, ...n] = rest; ear = { khz: +f, mode, name: n.join(':'), rx: '', heard: '' }; hooks.top(); return hooks.redraw(); }
  if (what === 'mode') { if (ear) ear.mode = v; return hooks.redraw(); }
  if (what === 'rx') { const r = receivers(hooks.here?.() || HERE)[+v]; if (ear && r) { ear.rx = r.name; ear.heard = ''; hooks.go(link(r.url, ear.khz, ear.mode)); } return hooks.redraw(); }
  if (what === 'map') return hooks.go(MAP);
  if (what === 'heard') { if (ear) ear.heard = v; return hooks.redraw(); }
  if (what !== 'pick') ear = null;
  if (what === 'back') { hooks.top(); return hooks.redraw(); }
  if (what === 'key') {
    pick = null;
    if (v === 'clr') { typed = ''; khz = null; }
    else if (v === 'go') { const f = parseFreq(typed); if (f) { set(f); hooks.top(); } else if (typed) hooks.log('TUNE: not a frequency'); }
    else if (typed.length < 8 && !(v === '.' && typed.includes('.'))) { typed += v; khz = null; }
  } else if (what === 'edit') { typed = ''; khz = null; hooks.top(); }
  else if (what === 'step') khz = Math.max(1, Math.round((khz + +v) * 10) / 10);
  else if (what === 'to') { set(+v); hooks.top(); }
  else if (what === 'view') { view = v; pick = null; hooks.top(); }
  else if (what === 'find') { query = v; view = 'find'; hooks.top(); }
  else if (what === 'win') { opt.win = opt.win === 5 ? 10 : opt.win === 10 ? 20 : 5; keep(); }
  else if (what === 'pick') pick = pick === v ? null : v;
  else if (what === 'lang' || what === 'kind') { opt[what] = v; pick = null; keep(); }
  else if (what === 'retry') open();
  hooks.redraw();
}

// ------------------------------------------------------------------ the panel
const z = ms => { const s = new Date(ms).toISOString(); return s.slice(11, 13) + s.slice(14, 16); };
const local = ms => fmtTime(new Date(ms).toISOString());
const miles = (r, here) => { const [, lat, lon] = S.places[r[7]]; return lat == null ? '' : `, ${(Math.round(distance([lat, lon], here) / 16.09) * 10).toLocaleString('en-US')} mi`; };
const NOTES = { irr: 'Irregular.', alt: 'Alternative frequency, not usually in use.', test: 'Test transmission.', tent: 'Schedule not certain.', LSB: 'LSB.', USB: 'USB.' };

const modeOf = r => (r[8] === 'LSB' ? 'LSB' : r[8] === 'USB' || /\(USB\)/.test(S.stations[r[4]]) || (kindOf(r) === 'Utility' && r[5] && r[5][0] !== '-') ? 'USB' : 'AM');
const VERDICT = {
  same: 'Both hear it. This is a real signal, not an image or local noise.',
  diff: 'Two different programs. Yours may be an image or leakage from a strong local station, or a neighboring frequency. Lift the antenna off any metal and check the AM band for the same audio.',
  none: 'Not heard there. It may be an image, local noise, or a path open only to you. Try a second receiver before deciding.',
};
function listenLines(here, w) {
  const lines = [], list = receivers(here);
  lines.push(...flow([seg(`${ear.khz} kHz`, 'hi'), ...['AM', 'USB', 'LSB'].map(m => btn(m, `tune:mode:${m}`, ear.mode === m)), btn('BACK', 'tune:back')], w));
  if (ear.name) lines.push(...wrap(ear.name, w, 'mid'));
  lines.push(blank());
  if (ear.rx) {
    lines.push(L(seg('IMAGE TEST', 'mid')), ...wrap(`Your radio against ${ear.rx}:`, w));
    lines.push(...flow([['same', 'SAME'], ['diff', 'DIFFERENT'], ['none', 'NOT HEARD']].map(([k, t]) => btn(t, `tune:heard:${k}`, ear.heard === k)), w));
    if (ear.heard) lines.push(...wrap(VERDICT[ear.heard], w, 'hi'));
    lines.push(blank());
  }
  lines.push(...wrap(opt.who ? `Name given to receivers: ${opt.who}. Other listeners there can see it. TUNE NAME <name> changes it.` : 'Most ask for a name or callsign. Type TUNE NAME <name> once and EET fills it in. Any nickname will do; other listeners there can see it.', w, opt.who ? 'dim' : 'hi'), blank());
  lines.push(L(seg('ONLINE RECEIVERS', 'mid')));
  list.forEach((r, i) => {
    const a = `tune:rx:${i}`, n = `${i + 1}. `, far = r.km == null ? 'yours' : `${Math.round(r.km / 1.609).toLocaleString('en-US')} mi`;
    wrap(`${r.name}, ${far}`, w - n.length, r.name === ear.rx ? 'hi' : '', a).forEach((ln, k) => lines.push([seg(k ? '   ' : n, 'mid', a), ...ln]));
    lines.push(blank());
  });
  lines.push(L(btn('MAP OF ALL RECEIVERS', 'tune:map')), blank());
  lines.push(...wrap('Each opens its own page, already tuned. It needs a connection and runs a few seconds behind the air. Volunteers run these, so one may be full or off: try the next. Change the list with TUNE RX ADD <address> <name> and TUNE RX REMOVE <n>.', w, 'dim'));
  return lines;
}
function entry(x, here, w, isOn) {
  const { r, air } = x, act = `tune:find:${S.stations[r[4]]}`, lines = [];
  const add = (t, c = '') => { for (const ln of wrap(t, w - 2, c, act)) lines.push([seg('  ', '', act), ...ln]); };
  const f = `${r[0]}  `;
  wrap(S.stations[r[4]], w - f.length, 'hi', act).forEach((ln, i) => lines.push([seg(i ? ' '.repeat(f.length) : f, 'hi', act), ...ln]));
  const lang = langName(r), to = targetName(r[6]), kind = kindOf(r);
  add([lang || 'Language not listed', to && `to ${to}`].filter(Boolean).join(' ') + (kind === 'Unknown' || kind === lang ? '' : `, ${kind.toLowerCase()}`));
  add(`From ${S.places[r[7]][0]}${miles(r, here)}`, 'mid');
  add(air.always ? 'On all day' : isOn ? `On until ${z(air.end)}Z (${local(air.end)})` : `On ${z(air.start)}-${z(air.end)}Z (from ${local(air.start)})`, 'mid');
  if (NOTES[r[8]]) add(NOTES[r[8]], 'dim');
  if (isOn) lines.push([seg('  '), btn('LISTEN', `tune:listen:${r[0]}:${modeOf(r)}:${S.stations[r[4]]}`)]);
  lines.push(blank());
  return lines;
}
function keypad(w) {
  if (w > 60) return flow([...'1234567890.'].map(t => btn(t, `tune:key:${t}`)).concat(btn('CLR', 'tune:key:clr'), btn('TUNE', 'tune:key:go')), w);   // big keys are for thumbs
  const lines = [], k = Math.min(12, Math.floor((w - 2) / 3)), keys = [['7', '8', '9'], ['4', '5', '6'], ['1', '2', '3'], ['.', '0', 'CLR']];
  const mid = t => { const l = Math.floor((k - 2 - t.length) / 2); return `|${' '.repeat(l)}${t}${' '.repeat(k - 2 - t.length - l)}|`; };
  const edge = `+${'-'.repeat(k - 2)}+`;
  for (const row of keys) for (const part of [() => edge, mid, () => edge]) lines.push(row.flatMap((t, i) => [...(i ? [seg(' ')] : []), seg(part(t), 'btn', `tune:key:${t.toLowerCase()}`)]));
  const wide = k * 3 + 2, l = Math.floor((wide - 6) / 2);
  for (const t of [`+${'-'.repeat(wide - 2)}+`, `|${' '.repeat(l)}TUNE${' '.repeat(wide - 6 - l)}|`, `+${'-'.repeat(wide - 2)}+`]) lines.push([seg(t, typed ? 'hi' : 'btn', 'tune:key:go')]);
  return lines;
}
function filters(w, withWin) {
  const lines = flow([
    btn(`LANGUAGE ${(LANGS.find(l => l[0] === opt.lang)?.[1] || 'any').toUpperCase()}`, 'tune:pick:lang', pick === 'lang'),
    btn(`CONTENT ${(opt.kind || 'any').toUpperCase()}`, 'tune:pick:kind', pick === 'kind'),
    ...(withWin ? [btn(`+/-${opt.win} KHZ`, 'tune:win')] : [])], w);
  if (pick) lines.push(...flow([['', 'Any'], ...(pick === 'lang' ? LANGS : KINDS.map(k => [k, k]))].map(([v, t]) => btn(t.toUpperCase(), `tune:${pick}:${v}`, opt[pick] === v)), w));
  return [...lines, blank()];
}

export function panel(state, w) {
  const now = Date.now(), here = state.loc ? [state.loc.lat, state.loc.lon] : HERE;
  const lines = [L('Form EET-TUNE:'), L('Shortwave Schedule'), blank()];
  const done = () => ({ lines, anchors: {} });
  lines.push(...flow([btn('FREQUENCY', 'tune:view:freq', view === 'freq' && !ear), btn('ON NOW', 'tune:view:now', view === 'now' && !ear)], w), blank());
  if (!S) {
    if (failed) lines.push(...wrap(`The schedule could not be loaded (${failed}). Open EET once with a connection to keep a copy.`, w, 'inv'), L(btn('RETRY', 'tune:retry')));
    else { open(); lines.push(L(seg('Loading the schedule...', 'dim'))); }
    return done();
  }
  lines.push(...wrap(`${z(now)}Z (${fmtTime(new Date(now).toISOString(), true)})`, w, 'mid'));

  if (ear) lines.push(...listenLines(here, w));
  else if (view === 'now') {
    lines.push(...filters(w, false));
    const { bands, soon } = onNow(now, here);
    const row = (x, t) => { const a = `tune:to:${x.r[0]}`, name = `  ${S.stations[x.r[4]]}`, tail = `  ${t || langName(x.r)}`, room = w - 7 - (t ? tail.length : 0), n = name.slice(0, room); return [seg(String(x.r[0]).padStart(7), 'hi', a), seg(n, '', a), ...(7 + n.length + tail.length <= w ? [seg(tail, 'mid', a)] : [])]; };
    for (const b of bands) lines.push(L(seg(b.name, 'mid')), ...b.list.map(x => row(x)), blank());
    if (!bands.length) lines.push(...wrap('Nothing likely to reach here with these filters.', w, 'dim'), blank());
    if (soon.length) lines.push(L(seg('STARTING WITHIN THE HOUR', 'mid')), ...soon.map(x => row(x, local(x.air.start))), blank());
    lines.push(...wrap('Chosen by distance, target area and daylight along the path. Tap one for details.', w, 'dim'));
  } else if (view === 'find') {
    const hits = find(query);
    lines.push(...wrap(query ? `${hits.length} listing${hits.length === 1 ? '' : 's'} matching ${ascii(query)}` : 'TUNE FIND <station>', w, 'mid'), blank());
    const DN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
    for (const r of hits.slice(0, 150)) {
      const a = `tune:to:${r[0]}`, on = airing(r, now), t = n => String(n).padStart(4, '0');
      lines.push([seg(String(r[0]).padStart(7), on ? 'hi' : '', a), seg(`  ${t(r[1])}-${t(r[2])}Z`, on ? 'hi' : '', a), seg(r[3] ? ` ${DN.filter((_, i) => r[3] >> i & 1).join('')}` : ' daily', 'mid', a), seg(on ? '  ON NOW' : '', 'hi', a)]);
      for (const ln of wrap([S.stations[r[4]], langName(r), targetName(r[6]) && `to ${targetName(r[6])}`].filter(Boolean).join(', '), w - 9, 'dim', a)) lines.push([seg(' '.repeat(9), '', a), ...ln]);
    }
    if (hits.length > 150) lines.push(...wrap('Showing the first 150. Add a word to narrow it.', w, 'dim'));
  } else if (khz == null) {
    lines.push(blank(), L(seg(typed || '-----', 'hi'), seg('  kHz, or MHz with a point (15.155)', 'dim')), blank(), ...keypad(w), blank());
  } else {
    lines.push(...flow([seg(`${khz} kHz`, 'hi'), btn('-5', 'tune:step:-5'), btn('+5', 'tune:step:5'), btn('NEW', 'tune:edit'), btn('LISTEN', `tune:listen:${khz}:AM:`)], w), blank(), ...filters(w, true));
    const { on, off } = lookup(khz, now, here);
    if (khz >= 520 && khz <= 1710) lines.push(...wrap('US and Canadian stations on the AM broadcast band are not in this schedule.', w, 'hi'), blank());
    let last = '';
    for (const x of on.slice(0, 12)) { if (x.word !== last) { last = x.word; lines.push(L(seg(last.toUpperCase(), 'mid'))); } lines.push(...entry(x, here, w, true)); }
    if (!on.length) lines.push(...wrap(`Nothing is listed within ${opt.win} kHz at this hour${opt.lang || opt.kind ? ' with these filters' : ''}.`, w), blank());
    if (off.length) { lines.push(L(seg('LATER ON THIS FREQUENCY', 'mid'))); for (const x of off.slice(0, 4)) lines.push(...entry(x, here, w, false)); }
    lines.push(...wrap('A match is not an ID. Confirm it by ear, or by the same program on another listed frequency. Tap a station for all of its frequencies.', w, 'dim'));
  }
  lines.push(blank(), ...wrap(`Schedule: EiBi ${S.season}, ${S.updated}`, w, 'dim'));
  return done();
}
