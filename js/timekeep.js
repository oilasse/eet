// Reminders, timers and countdowns. Reminders and timers are kept by the push server, which
// sends them as notifications even with EET closed; this module parses the commands, keeps a
// local copy for display (and for ringing timers while EET is open) and syncs with the server.
// Countdowns are local only.

import { load, save, settings } from './store.js?v=202612230157';
import * as push from './push.js?v=202612230157';

export const DOWS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DOW_ALIASES = { SUNDAY: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6, TUES: 2, WEDS: 3, THUR: 4, THURS: 4 };
const dowOf = t => (DOWS.includes(t) ? DOWS.indexOf(t) : DOW_ALIASES[t] ?? -1);
export const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export let items = load('rems', []);          // [{id, kind, text, at, repeat, warn, local}]
export const rung = load('remsRung', {});     // id -> true once rung or warned in the app
const persist = () => { save('rems', items); };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ------------------------------------------------------------------ parsing
const UNIT = { H: 60, HR: 60, HRS: 60, HOUR: 60, HOURS: 60, M: 1, MIN: 1, MINS: 1, MINUTE: 1, MINUTES: 1, S: 1 / 60, SEC: 1 / 60, SECS: 1 / 60, SECOND: 1 / 60, SECONDS: 1 / 60 };

// "1 HR 30 MIN", "90MIN", "2H", "45" (bare number: minutes) -> {min, n tokens used}
function duration(T, i, bareOk) {
  let min = 0, j = i;
  for (;;) {
    const t = T[j];
    if (!t) break;
    let m = /^(\d+(?:\.\d+)?)(H|HR|HRS|HOURS?|M|MINS?|MINUTES?|S|SECS?|SECONDS?)$/.exec(t);
    if (m) { min += +m[1] * UNIT[m[2]]; j++; continue; }
    if (/^\d+(\.\d+)?$/.test(t) && UNIT[T[j + 1]] !== undefined) { min += +t * UNIT[T[j + 1]]; j += 2; continue; }
    m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(t);
    if (m && j === i && bareOk === 'hms' && !/^(AM|PM|A|P)$/.test(T[j + 1] || '')) { min += +m[1] * 60 + +m[2] + (m[3] ? +m[3] / 60 : 0); j++; break; }
    if (/^\d+$/.test(t) && j === i && bareOk && !/^(AM|PM|A|P)$/.test(T[j + 1] || '') && !/^\d/.test(T[j + 1] || '')) { min += +t; j++; break; }
    break;
  }
  return j > i && min > 0 ? { min, n: j - i } : null;
}

// "8 PM", "8:30PM", "20:00", "8:30 A" -> {h, m, n}
function clock(T, i) {
  const t = T[i] || '';
  let m = /^(\d{1,2})(?::(\d{2}))?(AM|PM|A|P)$/.exec(t);
  if (m) return fix(+m[1], +(m[2] || 0), m[3][0], 1);
  m = /^(\d{1,2})(?::(\d{2}))?$/.exec(t);
  if (m && /^(AM|PM|A|P)$/.test(T[i + 1] || '')) return fix(+m[1], +(m[2] || 0), T[i + 1][0], 2);
  m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m && +m[1] < 24) return { h: +m[1], m: +m[2], n: 1 };
  if (t === 'NOON') return { h: 12, m: 0, n: 1 };
  if (t === 'MIDNIGHT') return { h: 0, m: 0, n: 1 };
  return null;
  function fix(h, mi, ap, n) {
    if (h < 1 || h > 12 || mi > 59) return null;
    return { h: (h % 12) + (ap === 'P' ? 12 : 0), m: mi, n };
  }
}

function atClock(c, dayShift = 0, dow = -1, now = new Date()) {
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setHours(c.h, c.m);
  if (dow >= 0) {
    let add = (dow - now.getDay() + 7) % 7;
    if (add === 0 && d <= now) add = 7;
    d.setDate(d.getDate() + add);
  } else {
    d.setDate(d.getDate() + dayShift);
    if (!dayShift && d <= now) d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

export function nextRepeatLocal(rep, after = Date.now()) {
  const [H, M] = rep.hm.split(':').map(Number);
  for (let i = 0; i <= 8; i++) {
    const d = new Date(after);
    d.setDate(d.getDate() + i);
    d.setHours(H, M, 0, 0);
    const w = d.getDay();
    if (rep.type === 'weekdays' && (w === 0 || w === 6)) continue;
    if (rep.type === 'weekly' && w !== rep.dow) continue;
    if (d.getTime() > after) return d.getTime();
  }
  return null;
}

// Parse what follows REMIND or TIMER. Returns {at, repeat, text, warn, minutes} or {error}.
export function parse(kind, raw, now = new Date()) {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  const T = words.map(w => w.toUpperCase());
  let i = 0, at = null, repeat = null, minutes = null;
  if (T[i] === 'IN') i++;
  if (T[i] === 'AT') i++;
  const rep = { DAILY: 'daily', EVERYDAY: 'daily', WEEKDAYS: 'weekdays', WEEKLY: 'weekly', EVERY: 'every' }[T[i]];
  if (rep && kind === 'remind') {
    i++;
    let type = rep, dow = 0;
    if (rep === 'every') {
      if (T[i] === 'DAY') { type = 'daily'; i++; } else if (T[i] === 'WEEKDAY') { type = 'weekdays'; i++; } else if (dowOf(T[i]) >= 0) { type = 'weekly'; dow = dowOf(T[i]); i++; } else return { error: 'Usage: REMIND EVERY MON 6 PM text' };
    } else if (type === 'weekly') {
      dow = dowOf(T[i]);
      if (dow < 0) return { error: 'Usage: REMIND WEEKLY MON 6 PM text' };
      i++;
    }
    if (T[i] === 'AT') i++;
    const c = clock(T, i);
    if (!c) return { error: 'Give a time, like REMIND DAILY 8 AM take meds' };
    i += c.n;
    repeat = { type, hm: `${String(c.h).padStart(2, '0')}:${String(c.m).padStart(2, '0')}`, dow };
    at = nextRepeatLocal(repeat, now.getTime());
  } else {
    let day = 0, dow = -1;
    if (T[i] === 'TOMORROW' || T[i] === 'TMRW') { day = 1; i++; } else if (T[i] === 'TODAY' || T[i] === 'TONIGHT') { i++; } else if (dowOf(T[i]) >= 0 && clock(T, i + 1)) { dow = dowOf(T[i]); i++; }
    if (T[i] === 'AT') i++;
    // for timers a bare 1:30 is a length, not a time of day
    const hmsTimer = kind === 'timer' && !day && dow < 0 && /^\d+:\d{2}(:\d{2})?$/.test(T[i] || '') && !/^(AM|PM|A|P)$/.test(T[i + 1] || '') && T[i - 1] !== 'AT';
    const c = hmsTimer ? null : clock(T, i);
    if (c) {
      i += c.n;
      at = atClock(c, day, dow, now);
    } else if (!day && dow < 0) {
      const d = duration(T, i, kind === 'timer' ? 'hms' : true);
      if (!d) return { error: kind === 'timer' ? 'Usage: TIMER 25 MIN, TIMER 1 HR 30 MIN, TIMER 8 PM clock out' : 'Usage: REMIND 3:30 PM text, REMIND 20 MIN text, REMIND TOMORROW 9 AM text, REMIND DAILY 8 AM text' };
      i += d.n;
      minutes = d.min;
      at = now.getTime() + d.min * 60e3;
    } else return { error: 'Give a time, like REMIND TOMORROW 9 AM text' };
  }
  // WARN n anywhere after the time (timers)
  let warn = null;
  const rest = [];
  for (let j = i; j < words.length; j++) {
    if (kind === 'timer' && T[j] === 'WARN' && /^\d+$/.test(T[j + 1] || '')) { warn = +T[j + 1]; j++; continue; }
    if (kind === 'timer' && T[j] === 'NOWARN') { warn = 0; continue; }
    rest.push(words[j]);
  }
  const text = rest.join(' ').replace(/^(TO|THAT)\s+/i, '').slice(0, 140);
  if (kind === 'remind' && !text) return { error: 'What should the reminder say? REMIND 3:30 PM call the clinic' };
  if (kind === 'timer' && warn == null) {
    const len = (at - now.getTime()) / 60e3;
    const def = settings.timerWarn || 0;
    warn = def && len >= def * 2 ? def : 0;     // only when the timer is long enough for it to mean something
  }
  return { at, repeat, text, warn: warn || 0, minutes };
}

// ------------------------------------------------------------------ list + server
async function sub() {
  try { return push.support() === 'ok' ? await push.subscription() : null; } catch { return null; }
}

export async function add(kind, p) {
  const it = { id: p.id || newId(), kind, text: p.text, at: p.at, repeat: p.repeat || null, warn: p.warn || 0, tz: tz(), made: Date.now(), ...(p.check ? { check: p.check } : {}) };
  const s = await sub();
  if (s) {
    try {
      const r = await push.remCall('/rem/add', { subscription: s.toJSON(), item: it });
      Object.assign(it, { at: r.item.at, repeat: r.item.repeat, warn: r.item.warn });
    } catch (e) {
      if (kind === 'remind') throw e;
      it.local = true;
    }
  } else {
    if (kind === 'remind') throw new Error('Reminders are sent as notifications. Turn on push in SYS first.');
    it.local = true;
  }
  items = [...items.filter(x => x.id !== it.id), it].sort((a, b) => a.at - b.at);
  persist();
  return it;
}

// Throws when the server can't be told, so the item stays listed and can be tried again.
export async function cancel(id) {
  const s = await sub();
  const it = items.find(x => x.id === id);
  if (s && !it?.local) await push.remCall('/rem/cancel', { endpoint: s.endpoint, id });
  items = items.filter(x => x.id !== id);
  persist();
}

export const isManaged = id => /^(wk|lv)/.test(id);     // made from shifts and leave checks (work.js)

// Pull the server's list (repeats advance and fired items leave there). The server files items
// under the push subscription, so when that has changed since last time (push turned off and
// on, or renewed by iOS) the phone's own reminders are sent up again first.
export async function sync() {
  const s = await sub();
  if (!s) return false;
  const last = load('remsEp', '');
  if (last && last !== s.endpoint) {
    for (const it of items) {
      if (it.local || isManaged(it.id) || (!it.repeat && it.at <= Date.now())) continue;
      await push.remCall('/rem/add', { subscription: s.toJSON(), item: it });
    }
  }
  const r = await push.remCall('/rem/list', { endpoint: s.endpoint });
  if (last !== s.endpoint) save('remsEp', s.endpoint);
  const local = items.filter(x => x.local && x.at > Date.now() - 60e3);
  items = [...(r.items || []), ...local].sort((a, b) => a.at - b.at);
  persist();
  return true;
}

// drop one-offs that have passed (the server removes them too), advance local repeats
export function prune(now = Date.now()) {
  let changed = false;
  items = items.flatMap(x => {
    if (x.at > now - 5 * 60e3) return [x];
    changed = true;
    if (x.repeat) { const at = nextRepeatLocal(x.repeat, now); return at ? [{ ...x, at }] : []; }
    return [];
  });
  for (const k of Object.keys(rung)) if (!items.some(x => k.startsWith(x.id))) delete rung[k];
  if (changed) { persist(); save('remsRung', rung); }
}

export function markRung(key) { rung[key] = true; save('remsRung', rung); }

// ------------------------------------------------------------------ countdowns (local)
export function countdowns() { return settings.countdowns || (settings.countdowns = []); }

// "1/8 road test", "2027-01-08 road test", "JAN 8 road test"
export function parseCountdown(raw, now = new Date()) {
  const words = raw.trim().split(/\s+/);
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  let y, mo, d, n = 1;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(words[0]);
  if (m) { [y, mo, d] = [+m[1], +m[2], +m[3]]; } else if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(words[0]))) {
    [mo, d] = [+m[1], +m[2]];
    if (m[3]) y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
  } else if (MON.includes((words[0] || '').slice(0, 3).toUpperCase()) && /^\d{1,2}$/.test(words[1] || '')) {
    mo = MON.indexOf(words[0].slice(0, 3).toUpperCase()) + 1; d = +words[1]; n = 2;
    if (/^\d{4}$/.test(words[2] || '')) { y = +words[2]; n = 3; }
  } else return { error: 'Usage: COUNTDOWN 1/8 road test, COUNTDOWN 2027-01-08 text' };
  if (!y) {
    y = now.getFullYear();
    if (new Date(y, mo - 1, d, 23, 59) < now) y++;
  }
  const date = new Date(y, mo - 1, d);
  if (date.getMonth() !== mo - 1) return { error: 'That date does not exist' };
  const text = words.slice(n).join(' ').slice(0, 80);
  if (!text) return { error: 'What is it for? COUNTDOWN 1/8 road test' };
  return { date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, text };
}

export function daysUntil(date, now = new Date()) {
  const [y, mo, d] = date.split('-').map(Number);
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(y, mo - 1, d) - a) / 86400e3);
}
export function countdownText(c) {
  const n = daysUntil(c.date);
  const name = c.text.charAt(0).toUpperCase() + c.text.slice(1);
  return n === 0 ? `${name} today` : n === 1 ? `${name} tomorrow` : n > 1 ? `${name} in ${n} days` : `${name} was ${-n} day${n === -1 ? '' : 's'} ago`;
}

// h:mm:ss or m:ss until a time
export function remaining(at, now = Date.now()) {
  const s = Math.max(0, Math.round((at - now) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}
