// Reminders and timers. One Durable Object ("rem") keeps every device's items and wakes on an
// alarm set to the next thing due, so a reminder goes out within seconds of its time even
// when EET is closed. Items:
//   { id, kind: 'remind'|'timer', text, at, repeat: null|{type:'daily'|'weekdays'|'weekly', hm, dow},
//     tz, warn (minutes ahead, timers), warned }
// A repeating reminder moves to its next time after it fires; one-off items are removed.
//
// Requests (from the worker, JSON body with dev = hash of the push endpoint):
//   /list     {dev}                     -> {items}
//   /add      {dev, subscription, item} -> {item}
//   /cancel   {dev, id}                 -> {ok}
//   /health   {dev}                     -> {log, beat, queued, next, retrying}
//   /note     {dev, title, ok, why}     a send made elsewhere in the worker (not public)
//   /beat     {}                        the cron ran (not public)
//   /notes-get, /notes-put  {dev}       notes backup; dev = hash of the backup code
//   /swl-get, /swl-put  {dev, blob, rev}  encrypted log backup, filed the same way

import { sendPush } from './webpush.js';
import { omRideUrl, rideHours, hourAt, tripCheck, DEFAULT_LIMITS } from '../../js/ride.js';

const SUBJECT = 'https://github.com/oilasse/eet';
const MAX_ITEMS = 60;
const DAY = 86400e3;

// UTC ms for a wall-clock time in a time zone
export function zoned(y, mo, d, h, mi, tz) {
  let t = Date.UTC(y, mo - 1, d, h, mi);
  for (let k = 0; k < 2; k++) {
    const p = parts(t, tz);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    t += Date.UTC(y, mo - 1, d, h, mi) - shown;
  }
  return t;
}
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export function parts(ms, tz) {
  const o = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, dow: WD[o.weekday] };
}

// Next time a repeating item is due after `after`.
export function nextRepeat(rep, tz, after) {
  const [H, M] = rep.hm.split(':').map(Number);
  for (let i = 0; i <= 8; i++) {
    const p = parts(after + i * DAY, tz);
    if (rep.type === 'weekdays' && (p.dow === 0 || p.dow === 6)) continue;
    if (rep.type === 'weekly' && p.dow !== rep.dow) continue;
    const t = zoned(p.y, p.mo, p.d, H, M, tz);
    if (t > after) return t;
  }
  return null;
}

export function cleanItem(it, now = Date.now()) {
  if (!it || typeof it !== 'object') return null;
  const id = String(it.id || '').replace(/[^\w-]/g, '').slice(0, 24);
  if (!id) return null;
  let tz = String(it.tz || 'UTC').slice(0, 64);
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = 'UTC'; }
  let repeat = null;
  if (it.repeat && ['daily', 'weekdays', 'weekly'].includes(it.repeat.type) && /^\d{2}:\d{2}$/.test(it.repeat.hm)) {
    repeat = { type: it.repeat.type, hm: it.repeat.hm, dow: Math.max(0, Math.min(6, +it.repeat.dow || 0)) };
  }
  let at = +it.at;
  if (repeat && !(at > now)) at = nextRepeat(repeat, tz, now);
  if (!(at > now - 60e3) || at > now + 400 * DAY) return null;
  const kind = it.kind === 'timer' ? 'timer' : 'remind';
  // weather check for a trip: lead = minutes from this push to the trip
  let check = null;
  const c = it.check;
  if (c && Number.isFinite(+c.lat) && Number.isFinite(+c.lon)) {
    const lim = {};
    for (const k of Object.keys(DEFAULT_LIMITS)) lim[k] = Number.isFinite(+c.lim?.[k]) ? +c.lim[k] : DEFAULT_LIMITS[k];
    check = {
      lat: +(+c.lat).toFixed(4), lon: +(+c.lon).toFixed(4), lim, lead: Math.max(0, Math.min(240, Math.round(+c.lead || 0))),
      travel: Number.isFinite(+c.travel) && c.travel !== null ? ((+c.travel % 360) + 360) % 360 : null,
      ride: c.ride !== false, onlyBad: !!c.onlyBad, label: String(c.label || '').slice(0, 40),
    };
  }
  return {
    id, kind, text: String(it.text || '').slice(0, 140), at, repeat, tz, check,
    warn: kind === 'timer' ? Math.max(0, Math.min(720, Math.round(+it.warn || 0))) : 0,
    warned: false, made: now,
  };
}

// The warning time of an item that still has one to send, or null.
const warnTime = it => (it.warn && !it.warned && it.at - it.warn * 60e3 > it.made ? it.at - it.warn * 60e3 : null);

// When an item next needs attention: its warning, its time, or the next try after a failed send.
export function dueAt(it) {
  const w = warnTime(it);
  if (w != null) return Math.min(it.at, Math.max(w, it.retryAt || 0));
  return Math.max(it.at, it.retryAt || 0);
}

// A failed send is tried again after 30 s, 1, 2, 5, 10 and then every 15 minutes, for up to
// two hours (15 minutes for a leave check, which is useless once you have left).
const RETRY = [30e3, 60e3, 120e3, 300e3, 600e3, 900e3];
export function retryIn(tries) { return RETRY[Math.min(tries, RETRY.length - 1)]; }
const giveUpAfter = it => (it.check?.onlyBad ? 15 * 60e3 : 2 * 3600e3);
const LOG_MAX = 12;

const fmtHM = (ms, tz) => new Date(ms).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
const left = min => (min >= 60 ? `${Math.floor(min / 60)} hr${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`);

// The push for an item that is due now.
export function payload(it, warning) {
  const label = it.text || (it.kind === 'timer' ? 'Timer' : 'Reminder');
  const q = new URLSearchParams({ panel: 'time', rem: it.id, rt: label, rk: it.kind });
  if (warning) return { title: it.kind === 'timer' ? 'Timer' : 'Reminder', body: `${label}: ${left(it.warn)} left (${fmtHM(it.at, it.tz)})`, tag: `remw-${it.id}`, url: `./?panel=time` };
  if (it.kind === 'timer') return { title: 'Timer done', body: label, tag: `rem-${it.id}`, renotify: true, sticky: true, url: `./?${q}` };
  return { title: 'Reminder', body: label, tag: `rem-${it.id}`, renotify: true, sticky: true, url: `./?${q}` };
}

// Weather for a trip item: {bad, line, wear} or null when the forecast can't be had.
export async function tripWeather(it) {
  const c = it.check;
  const r = await fetch(omRideUrl(c.lat, c.lon, 2), { headers: { 'User-Agent': 'EET push server (github.com/oilasse/eet)' } });
  if (!r.ok) return null;
  const h = hourAt(rideHours(await r.json()), it.at + c.lead * 60e3);
  return h ? tripCheck(h, c.lim, c.travel, c.ride) : null;
}

// The push for a trip item, or null to stay quiet (a leave check with nothing wrong).
export function tripPayload(it, w) {
  const c = it.check;
  const when = fmtHM(it.at + c.lead * 60e3, it.tz);
  const q = new URLSearchParams({ panel: 'time' });
  if (c.onlyBad) {
    if (!w || !w.bad) return null;
    return { title: `Leaving ${when}${c.label ? ` - ${c.label}` : ''}`, body: `${w.line}. ${w.wear || ''}`.trim(), tag: `rem-${it.id}`, renotify: true, url: `./?${q}` };
  }
  const label = it.text || 'Reminder';
  return { title: label, body: w ? `${w.line}. ${w.wear || ''}`.trim() : when, tag: `rem-${it.id}`, renotify: true, url: `./?${q}` };
}

export class Reminders {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async items(dev) {
    const m = await this.state.storage.list({ prefix: `i:${dev}:` });
    return [...m.values()];
  }

  async rearm() {
    const all = await this.state.storage.list({ prefix: 'i:' });
    let next = Infinity;
    for (const it of all.values()) next = Math.min(next, dueAt(it));
    if (next === Infinity) await this.state.storage.deleteAlarm();
    else await this.state.storage.setAlarm(Math.max(Date.now() + 500, next));
  }

  // recent sends to a device, for the push health lines in SYS
  async note(dev, entry) {
    const log = (await this.state.storage.get(`h:${dev}`)) || [];
    log.push({ t: Date.now(), title: String(entry.title || '').slice(0, 60), ok: !!entry.ok, why: String(entry.why || '').slice(0, 120) });
    await this.state.storage.put(`h:${dev}`, log.slice(-LOG_MAX));
  }

  async fetch(req) {
    const url = new URL(req.url);
    const b = await req.json().catch(() => ({}));
    if (url.pathname === '/beat') {                 // the two-minute weather check ran
      await this.state.storage.put('beat', Date.now());
      if (b.nws) await this.state.storage.put('nws', Date.now());      // every place's warnings were read
      return Response.json({ ok: true });
    }
    const dev = String(b.dev || '').replace(/[^\w]/g, '');
    if (!dev) return Response.json({ error: 'missing device' }, { status: 400 });
    if (url.pathname === '/note') {
      await this.note(dev, b);
      return Response.json({ ok: true });
    }
    if (url.pathname === '/health') {
      const items = await this.items(dev);
      return Response.json({
        log: (await this.state.storage.get(`h:${dev}`)) || [],
        beat: (await this.state.storage.get('beat')) || 0,
        nws: (await this.state.storage.get('nws')) || 0,
        queued: items.length,
        next: items.length ? Math.min(...items.map(dueAt)) : 0,
        retrying: items.filter(x => x.tries).length,
      });
    }
    if (url.pathname === '/list') {
      const items = (await this.items(dev)).sort((a, c) => a.at - c.at);
      return Response.json({ items });
    }
    if (url.pathname === '/add') {
      const s = b.subscription;
      if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth) return Response.json({ error: 'push is not set up on this device' }, { status: 400 });
      const it = cleanItem(b.item);
      if (!it) return Response.json({ error: 'bad reminder' }, { status: 400 });
      const have = await this.items(dev);
      if (have.length >= MAX_ITEMS && !have.some(x => x.id === it.id)) return Response.json({ error: `limit of ${MAX_ITEMS} reminders` }, { status: 400 });
      await this.state.storage.put({ [`d:${dev}`]: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, [`i:${dev}:${it.id}`]: it });
      await this.rearm();
      return Response.json({ item: it });
    }
    // notes and to-dos backup: the newest copy wins
    if (url.pathname === '/notes-get') {
      return Response.json((await this.state.storage.get(`n:${dev}`)) || { notes: [], at: 0 });
    }
    if (url.pathname === '/notes-put') {
      const notes = (Array.isArray(b.notes) ? b.notes : []).slice(0, 300).map(n => ({
        id: String(n.id || '').replace(/[^\w-]/g, '').slice(0, 24), kind: n.kind === 'todo' ? 'todo' : 'note',
        text: String(n.text || '').slice(0, 500), done: !!n.done, t: +n.t || 0,
      })).filter(n => n.id && n.text);
      const at = +b.at || Date.now();
      const old = await this.state.storage.get(`n:${dev}`);
      if (old && old.at > at) return Response.json(old);
      await this.state.storage.put(`n:${dev}`, { notes, at });
      return Response.json({ ok: true, at });
    }
    // encrypted log backup. A put must name the revision it replaces; otherwise it gets back
    // the copy that is here, to merge and try again.
    if (url.pathname === '/swl-get') {
      return Response.json((await this.state.storage.get(`s:${dev}`)) || { blob: null, rev: 0 });
    }
    if (url.pathname === '/swl-put') {
      const x = b.blob || {}, b64 = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
      if (!b64(x.salt, 64) || !b64(x.iv, 32) || !(x.iter > 0)) return Response.json({ error: 'bad backup' }, { status: 400 });
      if (typeof x.ct === 'string' && x.ct.length > 1.8e6) return Response.json({ error: 'the log is too big to back up' }, { status: 413 });
      if (!b64(x.ct, 1.8e6)) return Response.json({ error: 'bad backup' }, { status: 400 });
      const old = await this.state.storage.get(`s:${dev}`);
      if (old && old.rev !== +b.rev) return Response.json({ ok: false, ...old });
      const rev = (old?.rev || 0) + 1;
      await this.state.storage.put(`s:${dev}`, { blob: { v: 1, salt: x.salt, iter: +x.iter, iv: x.iv, z: !!x.z, ct: x.ct }, rev });
      return Response.json({ ok: true, rev });
    }
    if (url.pathname === '/cancel') {
      await this.state.storage.delete(`i:${dev}:${String(b.id || '').replace(/[^\w-]/g, '')}`);
      await this.rearm();
      return Response.json({ ok: true });
    }
    return Response.json({ error: 'not found' }, { status: 404 });
  }

  async alarm() {
    const now = Date.now();
    const all = await this.state.storage.list({ prefix: 'i:' });
    const due = [...all].filter(([, it]) => dueAt(it) <= now + 1000);
    const gone = new Set();
    let vapid = null;
    for (const [key, it] of due) {
      const dev = key.split(':')[1];
      if (gone.has(dev)) continue;
      const sub = await this.state.storage.get(`d:${dev}`);
      const warning = warnTime(it) != null && now + 1000 < it.at;
      let msg = payload(it, warning), fail = '';
      if (sub && now - it.at < 6 * 3600e3) {
        try {
          vapid = vapid || await this.env.SUBS.get('vapid', 'json');
          if (!vapid) throw new Error('no server key');
          if (it.check && !warning) {
            let w = null;
            try { w = await tripWeather(it); } catch { /* below */ }
            if (!w && it.check.onlyBad) throw new Error('no forecast');
            msg = tripPayload(it, w);               // null: a leave check with nothing wrong
          }
          if (msg) {
            const status = await sendPush(sub, msg, vapid, SUBJECT, { urgency: 'high' });
            if (status === 404 || status === 410) {
              // the device unsubscribed: drop everything of its
              gone.add(dev);
              await this.state.storage.delete([...[...all.keys()].filter(x => x.startsWith(`i:${dev}:`)), `d:${dev}`, `h:${dev}`]);
              continue;
            }
            if (!(status >= 200 && status < 300)) fail = `push service ${status}`;
          }
        } catch (e) { fail = String(e.message || e) || 'send failed'; }
      }
      // cancelled or changed while the send was under way: leave it alone
      const cur = await this.state.storage.get(key);
      if (!cur || cur.at !== it.at || cur.made !== it.made) continue;
      if (fail) {
        const tries = (it.tries || 0) + 1;
        const retryAt = Date.now() + retryIn(tries - 1);
        const again = warning || retryAt - it.at < giveUpAfter(it);
        await this.note(dev, { title: msg?.title === 'Reminder' ? msg.body : msg?.title || it.text, ok: false, why: again ? `${fail}, trying again` : `${fail}, gave up` });
        if (again) { await this.state.storage.put(key, { ...it, tries, retryAt }); continue; }
      } else if (sub && msg) await this.note(dev, { title: msg.title === 'Reminder' ? msg.body : msg.title, ok: true });
      const { tries: _t, retryAt: _r, ...rest } = it;
      if (warning) await this.state.storage.put(key, { ...rest, warned: true });
      else if (it.repeat) {
        const at = nextRepeat(it.repeat, it.tz, Math.max(now, it.at));
        if (at) await this.state.storage.put(key, { ...rest, at, warned: false });
        else await this.state.storage.delete(key);
      } else await this.state.storage.delete(key);
    }
    await this.rearm();
  }
}
