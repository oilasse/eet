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
