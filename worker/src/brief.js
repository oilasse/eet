// National and tropical data for the morning brief, gathered server-side because several of
// these sources do not allow requests from a web page. Also builds the morning push.
//
//   SPC outlooks D1-3, D4-8      NWS GIS  outlooks/SPC_wx_outlks
//   WPC excessive rainfall D1-3  NWS GIS  hazards/wpc_precip_hazards
//   Watches                      api.weather.gov active Tornado/Severe Thunderstorm Watch alerts
//   NHC storms                   nhc.noaa.gov CurrentStorms.json
//   NHC outlooks (Atl, E Pac)    tgftp.nws.noaa.gov raw TWO text
//   JTWC                         metoc.navy.mil JTWC RSS

import { omRideUrl, rideHours, hourAt, wear } from '../../js/ride.js';
import { GRID, CODES, RLE } from './states-grid.js';
import { CAT_RANK, ERO_CATS, dayOutlook, briefLine } from '../../js/briefline.js';

const UA = 'EET push server (github.com/oilasse/eet)';
const SPC_GIS = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer';
const WPC_GIS = 'https://mapservices.weather.noaa.gov/vector/rest/services/hazards/wpc_precip_hazards/MapServer';
const CACHE_MS = 10 * 60e3;

async function get(url, type = 'json') {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: type === 'json' ? 'application/json, application/geo+json' : '*/*' } });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return type === 'json' ? r.json() : r.text();
}

// ------------------------------------------------------------------ polygon -> states
let grid = null;
function stateGrid() {
  if (grid) return grid;
  grid = RLE.trim().split('\n').map(line => {
    const row = [];
    for (const m of line.matchAll(/(\d*)(.)/g)) {
      const n = m[1] ? +m[1] : 1, ch = m[2];
      const v = ch === '.' ? -1 : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.indexOf(ch);
      for (let i = 0; i < n; i++) row.push(v);
    }
    return row;
  });
  return grid;
}

export function stateAt(lat, lon) {
  const g = stateGrid();
  const r = Math.floor((lat - GRID.lat0) / GRID.step), c = Math.floor((lon - GRID.lon0) / GRID.step);
  const v = g[r]?.[c];
  return v == null || v < 0 ? null : CODES[v];
}

// States covered by a GeoJSON Polygon/MultiPolygon, largest share first. Scanline fill on the
// 0.25-degree grid; a polygon smaller than a cell falls back to its first vertex.
export function statesIn(geom) {
  if (!geom) return [];
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  const g = stateGrid();
  const count = new Map();
  for (const rings of polys) {
    let hit = false;
    let lat0 = Infinity, lat1 = -Infinity;
    for (const ring of rings) for (const [, y] of ring) { if (y < lat0) lat0 = y; if (y > lat1) lat1 = y; }
    const r0 = Math.max(0, Math.floor((lat0 - GRID.lat0) / GRID.step)), r1 = Math.min(GRID.rows - 1, Math.ceil((lat1 - GRID.lat0) / GRID.step));
    for (let r = r0; r <= r1; r++) {
      const y = GRID.lat0 + (r + 0.5) * GRID.step;
      const xs = [];
      for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x1, y1] = ring[i], [x2, y2] = ring[j];
        if ((y1 <= y) !== (y2 <= y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - GRID.lon0) / GRID.step - 0.5));
        const c1 = Math.min(GRID.cols - 1, Math.floor((xs[k + 1] - GRID.lon0) / GRID.step - 0.5));
        for (let c = c0; c <= c1; c++) {
          const v = g[r][c];
          if (v >= 0) { count.set(v, (count.get(v) || 0) + 1); hit = true; }
        }
      }
    }
    if (!hit && rings[0]?.[0]) {
      const s = stateAt(rings[0][0][1], rings[0][0][0]);
      if (s) count.set(CODES.indexOf(s), (count.get(CODES.indexOf(s)) || 0) + 1);
    }
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => CODES[v]);
}

// Group states by the highest category each one is in. feats: [{rank, cat, states}]
function byHighest(feats, order) {
  const best = new Map();
  for (const f of feats) for (const s of f.states) {
    const cur = best.get(s);
    if (!cur || f.rank > cur.rank) best.set(s, f);
  }
  const cats = {};
  for (const c of order) cats[c] = [];
  for (const f of feats) for (const s of f.states) if (best.get(s) === f && !cats[f.cat].includes(s)) cats[f.cat].push(s);
  let max = null;
  for (const c of order) if (cats[c].length) max = c;
  return { max, cats };
}

// ------------------------------------------------------------------ GIS
let spcIds = null;
async function spcLayer(name) {
  if (!spcIds) {
    const j = await get(`${SPC_GIS}?f=json`);
    spcIds = {};
    for (const l of j.layers || []) spcIds[l.name.trim().toLowerCase()] = l.id;
  }
  return spcIds[name.toLowerCase()];
}

async function gisPolys(base, id, outFields) {
  const q = new URLSearchParams({ where: '1=1', outFields, returnGeometry: 'true', outSR: '4326', maxAllowableOffset: '0.05', geometryPrecision: '2', f: 'geojson' });
  const j = await get(`${base}/${id}/query?${q}`);
  if (j.error) throw new Error(j.error.message || 'GIS query failed');
  return j.features || [];
}

export async function spcNational() {
  const order = ['MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH'];
  const days = await Promise.all([1, 2, 3].map(async day => {
    const id = await spcLayer(`Day ${day} Categorical Outlook`);
    if (id == null) return { day, max: null, cats: {} };
    const feats = (await gisPolys(SPC_GIS, id, 'dn,label'))
      .map(f => ({ cat: String(f.properties?.label || '').toUpperCase(), geom: f.geometry }))
      .filter(f => CAT_RANK[f.cat] >= CAT_RANK.MRGL)
      .map(f => ({ cat: f.cat, rank: CAT_RANK[f.cat], states: statesIn(f.geom) }));
    return { day, ...byHighest(feats, order) };
  }));
  const d48 = await Promise.all([4, 5, 6, 7, 8].map(async day => {
    const id = await spcLayer(`Day ${day} Probabilistic Outlook`);
    if (id == null) return { day, max: null, cats: {} };
    const feats = (await gisPolys(SPC_GIS, id, 'dn'))
      .map(f => ({ p: +(f.properties?.dn || 0), geom: f.geometry }))
      .filter(f => f.p >= 15)
      .map(f => ({ cat: f.p >= 30 ? '30%' : '15%', rank: f.p, states: statesIn(f.geom) }));
    return { day, ...byHighest(feats, ['15%', '30%']) };
  }));
  return { days, d48 };
}

export async function eroNational() {
  const order = ['MRGL', 'SLGT', 'MDT', 'HIGH'];
  return Promise.all([0, 1, 2].map(async id => {
    const feats = (await gisPolys(WPC_GIS, id, 'dn,outlook'))
      .map(f => ({ dn: +(f.properties?.dn || 0), geom: f.geometry }))
      .filter(f => ERO_CATS[f.dn])
      .map(f => ({ cat: ERO_CATS[f.dn], rank: f.dn, states: statesIn(f.geom) }));
    return { day: id + 1, ...byHighest(feats, order) };
  }));
}

const LAND = new Set([...CODES, 'AK', 'HI', 'PR', 'VI', 'GU', 'AS', 'MP']);

export async function watches() {
  const j = await get('https://api.weather.gov/alerts/active?event=Tornado%20Watch,Severe%20Thunderstorm%20Watch');
  const map = new Map();
  for (const f of j.features || []) {
    const p = f.properties || {};
    if (p.messageType === 'Cancel') continue;
    const vtec = (p.parameters?.VTEC || [])[0] || '';
    const m = /\.(TO|SV)\.A\.(\d{4})\./.exec(vtec);
    const type = m ? (m[1] === 'TO' ? 'TOR' : 'SVR') : /Tornado/.test(p.event) ? 'TOR' : 'SVR';
    const num = m ? +m[2] : 0;
    const k = `${type}${num}`;
    const w = map.get(k) || { type, num, states: [], ends: null };
    for (const u of p.geocode?.UGC || []) {
      const s = u.slice(0, 2);
      if (LAND.has(s) && !w.states.includes(s)) w.states.push(s);      // skip marine zones (GM, AM, ...)
    }
    const end = p.ends || p.expires;
    if (end && (!w.ends || Date.parse(end) > Date.parse(w.ends))) w.ends = end;
    map.set(k, w);
  }
  return [...map.values()].sort((a, b) => (a.type === b.type ? a.num - b.num : a.type === 'TOR' ? -1 : 1));
}

// ------------------------------------------------------------------ tropics
export async function nhcStorms() {
  const j = await get('https://www.nhc.noaa.gov/CurrentStorms.json');
  return (j.activeStorms || []).map(s => ({
    id: s.id, name: s.name, cls: s.classification,
    basin: String(s.id || '').slice(0, 2).toUpperCase(),
    kt: +s.intensity || null, mb: +s.pressure || null,
    lat: s.latitudeNumeric, lon: s.longitudeNumeric,
    dir: s.movementDir, mph: s.movementSpeed, updated: s.lastUpdate,
  }));
}

const TZ = { EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, HST: -10, AST: -4, UTC: 0, GMT: 0 };
const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

// "700 PM EST Mon Nov 30 2026" -> ms
export function nwsTime(text) {
  const m = /(\d{3,4}) (AM|PM) ([A-Z]{3}) [A-Za-z]{3} ([A-Za-z]{3}) (\d{1,2}) (\d{4})/.exec(text);
  if (!m) return null;
  let h = Math.floor(+m[1] / 100) % 12;
  const min = +m[1] % 100;
  if (m[2] === 'PM') h += 12;
  const off = TZ[m[3]] ?? 0;
  const mon = MON[m[4].toUpperCase()];
  if (mon == null) return null;
  return Date.UTC(+m[6], mon, +m[5], h - off, min);
}

export function parseTWO(text, now = Date.now()) {
  const issued = nwsTime(text);
  const stale = !issued || now - issued > 36 * 3600e3;
  const areas = [];
  if (!stale) {
    for (const block of text.split(/\n(?=\d\.\s)/)) {
      const head = /^(\d)\.\s+([^\n]+)/.exec(block);
      if (!head) continue;
      const d2 = /48 hours\.*\s*(?:low|medium|high)?\.*\s*(\d+)\s*percent/i.exec(block.replace(/\s+/g, ' '));
      const d7 = /7 days\.*\s*(?:low|medium|high)?\.*\s*(\d+)\s*percent/i.exec(block.replace(/\s+/g, ' '));
      if (!d2 && !d7) continue;
      areas.push({ name: head[2].replace(/:\s*$/, '').trim(), d2: d2 ? +d2[1] : null, d7: d7 ? +d7[1] : null });
    }
  }
  const quiet = /formation is not expected/i.test(text);
  return { issued, stale, quiet, areas };
}

export function parseJTWC(xml) {
  const out = [];
  for (const item of xml.split(/<item>/i).slice(1)) {
    const title = (/<title>([\s\S]*?)<\/title>/i.exec(item)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    if (/advisor/i.test(title)) continue;
    const basin = /Southern/i.test(title) ? 'SH' : /Central|Eastern/i.test(title) ? 'CPAC' : 'WPAC/IO';
    const text = (/<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] || '')
      .replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
    const re = /(Super Typhoon|Typhoon|Tropical Storm|Tropical Depression|Tropical Cyclone|Subtropical Storm|Hurricane)\s+(\d{2}[A-Z])\s*(?:\(([^)]+)\))?\s*Warning\s*#?\s*(\d+)/gi;
    for (const m of text.matchAll(re)) {
      if (out.some(o => o.id === m[2])) continue;
      out.push({ basin, kind: m[1], id: m[2], name: (m[3] || '').trim(), warning: +m[4] });
    }
  }
  return out;
}

// ------------------------------------------------------------------ assemble + cache
let mem = null;

export async function national(env, now = Date.now()) {
  if (mem && now - mem.updated < CACHE_MS) return mem;
  if (env?.SUBS) {
    const k = await env.SUBS.get('brief:national', 'json').catch(() => null);
    if (k && now - k.updated < CACHE_MS) { mem = k; return k; }
  }
  const errors = {};
  const safe = async (name, fn) => { try { return await fn(); } catch (e) { errors[name] = e.message; return null; } };
  const [spc, ero, wat, nhc, twoAt, twoEp, jtwc] = await Promise.all([
    safe('spc', spcNational),
    safe('ero', eroNational),
    safe('watches', watches),
    safe('nhc', nhcStorms),
    safe('twoAt', async () => parseTWO(await get('https://tgftp.nws.noaa.gov/data/raw/ab/abnt20.knhc.two.at.txt', 'text'), now)),
    safe('twoEp', async () => parseTWO(await get('https://tgftp.nws.noaa.gov/data/raw/ab/abpz20.knhc.two.ep.txt', 'text'), now)),
    safe('jtwc', async () => parseJTWC(await get('https://www.metoc.navy.mil/jtwc/rss/jtwc.rss', 'text'))),
  ]);
  const out = { updated: now, spc, ero, watches: wat, tropics: { nhc, two: { at: twoAt, ep: twoEp }, jtwc }, errors };
  mem = out;
  if (env?.SUBS) await env.SUBS.put('brief:national', JSON.stringify(out)).catch(() => {});
  return out;
}

export function resetCache() { mem = null; spcIds = null; }

// ------------------------------------------------------------------ morning push
function localParts(now, tz) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
    const p = Object.fromEntries(f.formatToParts(new Date(now)).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, mins: (+p.hour % 24) * 60 + +p.minute };
  } catch { return null; }
}

// Due once per local day, from the set time until two hours after it. Returns the local
// date when due, else false.
export function briefDue(rec, now = Date.now()) {
  const b = rec.brief;
  if (!b || !b.on || !b.place) return false;
  const lp = localParts(now, rec.tz || 'UTC');
  if (!lp || rec.briefDay === lp.date) return false;
  const [h, m] = String(b.time || '07:55').split(':').map(Number);
  const t = (h % 24) * 60 + (m || 0);
  return lp.mins >= t && lp.mins < t + 120 ? lp.date : false;
}

async function pointQuery(base, id, lat, lon, outFields) {
  const q = new URLSearchParams({ geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields, returnGeometry: 'false', f: 'json' });
  const j = await get(`${base}/${id}/query?${q}`);
  if (j.error) throw new Error(j.error.message || 'GIS query failed');
  return (j.features || []).map(f => f.attributes);
}

// Everything the push needs for one place. meta (NWS points) is cached on the record.
export async function briefPush(rec, env, now = Date.now()) {
  const place = rec.brief.place;
  const key = `${place.lat.toFixed(4)},${place.lon.toFixed(4)}`;
  if (!rec.briefMeta || rec.briefMeta.key !== key) {
    const p = await get(`https://api.weather.gov/points/${place.lat.toFixed(4)},${place.lon.toFixed(4)}`);
    rec.briefMeta = { key, forecast: p.properties.forecast, hourly: p.properties.forecastHourly, tz: p.properties.timeZone };
  }
  const meta = rec.briefMeta;
  const tz = meta.tz || rec.tz || 'UTC';
  const soft = p => p.catch(() => null);
  const [fc, hr, al, spc, ero, nat, rh] = await Promise.all([
    get(meta.forecast),
    soft(get(meta.hourly)),
    soft(get(`https://api.weather.gov/alerts/active?point=${key}`)),
    soft(spcLayer('Day 1 Categorical Outlook').then(id => (id == null ? [] : pointQuery(SPC_GIS, id, place.lat, place.lon, 'dn,label')))),
    soft(pointQuery(WPC_GIS, 0, place.lat, place.lon, 'dn')),
    soft(national(env, now)),
    soft(get(omRideUrl(place.lat, place.lon, 1))),
  ]);
  const o = dayOutlook(fc.properties?.periods, hr?.properties?.periods, now);
  let spc1 = null;
  for (const a of spc || []) { const c = String(a.label || '').toUpperCase(); if ((CAT_RANK[c] || 0) > (CAT_RANK[spc1] || 0)) spc1 = c; }
  const eroDn = Math.max(0, ...(ero || []).map(a => +a.dn || 0));
  const metric = rec.brief.units === 'metric';
  const fmtTime = t => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(t)).replace(/ /g, ' ').replace(':00', '');
  const dateLabel = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(now)).replace(',', '');
  const body = briefLine({
    dateLabel, o, spc1, ero1: ERO_CATS[eroDn] || null, nat,
    alerts: (al?.features || []).map(f => f.properties),
    fmtTime,
    temp: f => (f == null ? '--' : metric ? Math.round(((f - 32) * 5) / 9) : f),
    unit: metric ? 'C' : 'F',
  });
  let wearLine = '';
  try { if (rh) { const h = hourAt(rideHours(rh), now + 3600e3); const w = wear(h, !!rec.brief.ride); if (w) wearLine = ` Wear: ${w}.`; } } catch { /* no wear line */ }
  return { title: `EET morning brief - ${place.name}`, body: body + wearLine, tag: 'brief', url: './?panel=brief' };
}
