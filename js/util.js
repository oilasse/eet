export const $ = (sel, root = document) => root.querySelector(sel);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

const DIRS16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function dir16(deg) {
  if (deg == null || isNaN(deg)) return '';
  return DIRS16[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}

let tz;
export function setTimeZone(zone) { tz = zone || undefined; }

function df(opts) {
  let f;
  try { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }); }
  catch { f = new Intl.DateTimeFormat('en-US', opts); }
  // newer engines put narrow no-break spaces before AM/PM; keep output plain ASCII
  return { format: d => f.format(d).replace(/[\u202F\u00A0]/g, ' ') };
}

export function fmtTime(iso, withZone = false) {
  if (!iso) return '--';
  const d = new Date(iso);
  if (isNaN(d)) return '--';
  return df({ hour: 'numeric', minute: '2-digit', ...(withZone ? { timeZoneName: 'short' } : {}) }).format(d);
}

export function fmtDayTime(iso) {
  if (!iso) return '--';
  const d = new Date(iso);
  if (isNaN(d)) return '--';
  return df({ weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d);
}

export function fmtHour(iso) {
  const d = new Date(iso);
  return df({ hour: 'numeric' }).format(d).replace(' ', '').toLowerCase();
}

export function ago(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} hr ${m % 60} min ago`;
}

export function clockNow() {
  return df({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date());
}

export function localHour(ms) {
  return Number(df({ hour: '2-digit', hour12: false }).format(new Date(ms))) % 24;
}

export function dayName(ms) {
  return df({ weekday: 'short' }).format(new Date(ms));
}

const DIRS8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function dir8(deg) {
  if (deg == null || isNaN(deg)) return '';
  return DIRS8[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
}

// Sunrise and sunset for the given day (sunrise equation, about 1-2 minute accuracy).
export function sunTimes(lat, lon, date = new Date()) {
  const rad = Math.PI / 180;
  const J = date.getTime() / 86400000 + 2440587.5;
  const n = Math.round(J - 2451545.0 - 0.0009 + lon / 360);   // lon: east positive
  const Js = n + 0.0009 - lon / 360;
  const M = (357.5291 + 0.98560028 * Js) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lam = (M + C + 180 + 102.9372) % 360;
  const Jt = 2451545 + Js + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lam * rad);
  const dec = Math.asin(Math.sin(lam * rad) * Math.sin(23.4397 * rad));
  const cosw = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
  if (cosw > 1) return { rise: null, set: null, polar: 'night' };
  if (cosw < -1) return { rise: null, set: null, polar: 'day' };
  const w = Math.acos(cosw) / rad;
  const ms = j => (j - 2440587.5) * 86400000;
  return { rise: ms(Jt - w / 360), set: ms(Jt + w / 360) };
}

// Sun altitude in degrees above the horizon (negative below), for brightness by twilight.
export function sunAltitude(lat, lon, ms = Date.now()) {
  const rad = Math.PI / 180;
  const d = ms / 86400000 + 2440587.5 - 2451545;
  const M = (357.5291 + 0.98560028 * d) * rad;
  const C = (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) * rad;
  const L = M + C + 102.9372 * rad + Math.PI;
  const e = 23.4397 * rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const sid = (280.16 + 360.9856235 * d) * rad + lon * rad;
  const H = sid - ra;
  const phi = lat * rad;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / rad;
}

export function clockParts(ms = Date.now()) {
  const p = {};
  for (const x of df({ hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).format(new Date(ms)).split(/[: ]/)) p[Object.keys(p).length] = x;
  return { h: p[0], m: p[1], s: p[2], ampm: p[3] };
}

// Local date and time at the location, packed as if it were UTC
export function wallClock(ms = Date.now()) {
  const p = Object.fromEntries(partsOf(ms).map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}
function partsOf(ms) {
  const o = { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).formatToParts(new Date(ms)); }
  catch { return new Intl.DateTimeFormat('en-US', o).formatToParts(new Date(ms)); }
}

export function dateLine(ms = Date.now()) {
  return df({ weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(ms)).replace(',', '');
}
