// Work shifts and trip checks. Shifts are kept per date in settings.work.shifts
// ({'2026-12-18': {s:'09:00', e:'17:00'}}, an end before the start runs past midnight). From
// them come push-server reminders (head out, clock in, clock out), each with the ride weather,
// and the clock-out countdown. LEAVE times are repeating trip checks that only push when the
// weather breaks your ride limits.

import { settings, saveSettings } from './store.js?v=202612220157';
import * as tk from './timekeep.js?v=202612220157';
import { bearing, DEFAULT_LIMITS } from './ride.js?v=202612220157';

export const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const pad = n => String(n).padStart(2, '0');
export const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function fromKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export const hm = (h, m) => `${pad(h)}:${pad(m)}`;
export function fmtHM(s) {
  const [h, m] = s.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

export function work() {
  const w = settings.work || (settings.work = {});
  w.shifts = w.shifts || {};
  if (w.lead == null) w.lead = 30;
  if (w.ride == null) w.ride = true;
  w.synced = w.synced || {};
  return w;
}
export function rideCfg() {
  const r = settings.ride || (settings.ride = {});
  r.limits = Object.assign({ ...DEFAULT_LIMITS }, r.limits || {});
  r.routes = r.routes || [];
  return r;
}
export const leaves = () => settings.leave || (settings.leave = []);

// Monday of the week containing d
export function weekStart(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

// start and end ms of the shift on date key k
export function shiftSpan(k, sh) {
  const d = fromKey(k);
  const [sh1, sm1] = sh.s.split(':').map(Number), [eh, em] = sh.e.split(':').map(Number);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), sh1, sm1).getTime();
  let end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), eh, em).getTime();
  if (end <= start) end += 86400e3;
  return { start, end };
}
export const hours = sh => { const { start, end } = shiftSpan('2000-01-03', sh); return (end - start) / 3600e3; };

export function current(now = Date.now()) {
  for (const [k, sh] of Object.entries(work().shifts)) {
    const sp = shiftSpan(k, sh);
    if (now >= sp.start && now < sp.end) return { k, ...sh, ...sp };
  }
  return null;
}
export function next(now = Date.now()) {
  let best = null;
  for (const [k, sh] of Object.entries(work().shifts)) {
    const sp = shiftSpan(k, sh);
    if (sp.start > now && (!best || sp.start < best.start)) best = { k, ...sh, ...sp };
  }
  return best;
}

export function route(name) {
  if (!name) return null;
  return rideCfg().routes.find(r => r.name.toLowerCase() === String(name).toLowerCase()) || null;
}
export function routeBearing(r, back = false) {
  if (!r || !r.a || !r.b) return null;
  return back ? bearing(r.b, r.a) : bearing(r.a, r.b);
}

// trip check settings for the push server
function check(place, lead, travel, onlyBad, label) {
  return { lat: place.lat, lon: place.lon, lim: rideCfg().limits, lead, travel, ride: work().ride, onlyBad, label };
}

// What the server should hold: id -> item
export function desired(home, now = Date.now()) {
  const out = {};
  const w = work();
  const r = route(w.route);
  const there = r?.b || home;
  for (const [k, sh] of Object.entries(w.shifts)) {
    const { start, end } = shiftSpan(k, sh);
    if (end < now) continue;
    const id = `wk${k.replace(/-/g, '')}`;
    const when = fmtHM(sh.s);
    if (home && start - w.lead * 60e3 > now) out[`${id}h`] = { kind: 'remind', text: `Head out for your ${when} shift`, at: start - w.lead * 60e3, check: check(home, w.lead, w.ride ? routeBearing(r) : null, false, '') };
    if (start > now) out[`${id}i`] = { kind: 'remind', text: 'Clock in', at: start };
    if (end > now) out[`${id}o`] = { kind: 'remind', text: 'Clock out', at: end, check: there ? check(there, 0, w.ride ? routeBearing(r, true) : null, false, '') : null };
  }
  leaves().forEach((l, i) => {
    const r2 = route(l.route);
    const place = (l.back ? r2?.b : r2?.a) || home;
    if (!place) return;
    const [H, M] = l.hm.split(':').map(Number);
    const t = (H * 60 + M - 30 + 1440) % 1440;
    out[`lv${i}${l.hm.replace(':', '')}${l.days.replace(':', '')}`] = {
      kind: 'remind', text: l.label || 'Trip', repeat: { type: l.days === 'daily' ? 'daily' : l.days === 'weekdays' ? 'weekdays' : 'weekly', hm: hm(Math.floor(t / 60), t % 60), dow: l.days.startsWith('w:') ? +l.days.slice(2) : 0 },
      check: check(place, 30, r2 ? routeBearing(r2, !!l.back) : null, true, l.label || ''),
    };
  });
  return out;
}

const sig = it => JSON.stringify([it.text, it.at || null, it.repeat || null, it.check || null]);

// Bring the server in line with the schedule, going by what the server really holds: anything
// missing there is set again, anything left over from an old shift or leave check is cancelled.
// Returns {added, removed} or null without push.
export async function sync(home) {
  if (!(await tk.sync())) return null;
  const w = work();
  const want = desired(home);
  const now = Date.now();
  const have = new Set();
  let added = 0, removed = 0;
  for (const x of tk.items.filter(y => tk.isManaged(y.id) && !y.local)) {
    // an item whose time has passed is being sent (or retried) right now: leave it
    if (want[x.id] || (!x.repeat && x.at <= now)) { have.add(x.id); continue; }
    await tk.cancel(x.id);
    removed++;
  }
  for (const id of Object.keys(w.synced)) if (!want[id] || !have.has(id)) delete w.synced[id];
  for (const [id, it] of Object.entries(want)) {
    if (w.synced[id] === sig(it)) continue;
    if (!it.repeat && it.at <= now) continue;
    await tk.add(it.kind, { ...it, id, warn: 0 });
    w.synced[id] = sig(it);
    added++;
  }
  // forget shifts that ended more than two weeks ago
  for (const k of Object.keys(w.shifts)) if (shiftSpan(k, w.shifts[k]).end < now - 14 * 86400e3) delete w.shifts[k];
  saveSettings();
  return { added, removed };
}

// "9 AM-5 PM", "9-5", "2-10 PM", "14:00-22:00", "9:30a - 6p"
export function parseRange(s) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM|A|P)?\s*(?:-|TO)\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM|A|P)?$/i.exec(s.trim());
  if (!m) return null;
  const opts = (h, mi, ap) => {
    h = +h; mi = +(mi || 0);
    if (h > 23 || mi > 59) return [];
    ap = (ap || '').toUpperCase()[0];
    if (h > 12 || h === 0) return ap ? [] : [h * 60 + mi];
    if (ap === 'A') return [(h % 12) * 60 + mi];
    if (ap === 'P') return [((h % 12) + 12) * 60 + mi];
    return [(h % 12) * 60 + mi, ((h % 12) + 12) * 60 + mi];
  };
  let best = null;
  for (const a of opts(m[1], m[2], m[3])) {
    for (const b of opts(m[4], m[5], m[6])) {
      const dur = (b - a + 1440) % 1440;
      if (dur < 60 || dur > 16 * 60) continue;
      // prefer a daytime start and a shorter shift
      const cost = (a >= 5 * 60 && a <= 15 * 60 ? 0 : 1000) + dur;
      if (!best || cost < best.cost) best = { a, b, cost };
    }
  }
  if (!best) return null;
  return { s: hm(Math.floor(best.a / 60), best.a % 60), e: hm(Math.floor(best.b / 60), best.b % 60) };
}
