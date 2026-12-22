// Keeps score of the nowcast. Each "rain in N minutes" call is stored and later checked against
// the radar scans that followed. The old method's calls are kept next to it for comparison.
import { load, save } from './store.js?v=202612220208';

const MIN = 60e3, DAY = 86400e3;
const GRACE = 20;                       // a call is right if rain comes by its latest time + 20 min
const KEEP = 30 * DAY, CAP = 400;
const near = (a, b) => Math.abs(a.lat - b.lat) < 0.02 && Math.abs(a.lon - b.lon) < 0.02;

function read() {
  const s = load('nowscore', null) || {};
  return { open: s.open || [], done: s.done || [], miss: s.miss || [], last: s.last || null };
}
function write(s, now) {
  for (const k of ['done', 'miss']) s[k] = s[k].filter(x => now - x.t < KEEP).slice(-CAP);
  s.open = s.open.filter(x => now - x.t < 3 * DAY).slice(-40);
  save('nowscore', s);
}

// Note what both methods say right now. o: an outlook from nowcast.js
export function note(o, lat, lon, now = Date.now()) {
  const s = read(), here = { lat, lon };
  const active = v => s.open.some(c => c.v === v && near(c, here) && now <= c.t + (c.hi + GRACE) * MIN);
  const calls = {
    new: !o.wet && o.start && o.start.hi >= 5 && o.start.hi <= 60 ? { lo: o.start.lo, hi: o.start.hi } : null,
    old: !o.old?.wet && o.old?.rainAt ? { lo: o.old.rainAt, hi: o.old.rainAt } : null,
  };
  // rain that began while EET was watching and nothing had been said
  const began = o.wet && s.last && !s.last.wet && near(s.last, here) && now - s.last.t < 15 * MIN;
  for (const v of ['new', 'old']) {
    if (began && !active(v)) s.miss.push({ v, t: now });
    if (!o.wet && calls[v] && !active(v)) s.open.push({ v, lat, lon, t: now, ...calls[v] });
  }
  s.last = { t: now, wet: o.wet, lat, lon };
  write(s, now);
}

// Check calls whose time has passed. scansBetween(a, b) -> [{t, layer}], wasWet(scan, lat, lon)
// -> true, false or null (unreadable). A few per run, so a backlog never loads all at once.
export async function settle({ scansBetween, wasWet }, now = Date.now(), max = 4) {
  const due = read().open.filter(c => now > c.t + (c.hi + GRACE + 7) * MIN).slice(0, max);
  for (const c of due) {
    const scans = await scansBetween(c.t - 2 * MIN, c.t + (c.hi + GRACE) * MIN);
    const seen = (await Promise.all(scans.map(async q => ({ t: q.t, wet: await wasWet(q, c.lat, c.lon) })))).filter(q => q.wet !== null);
    if (seen.length < (c.hi + GRACE) / 10) continue;            // radar gap: try again later
    const first = seen.find(q => q.wet), s = read();
    const min = first ? (first.t - c.t) / MIN : null;
    s.open = s.open.filter(x => !(x.v === c.v && x.t === c.t));
    s.done.push({ v: c.v, t: c.t, ok: !!first, err: first ? Math.round(Math.abs(min - (c.lo + c.hi) / 2)) : null });
    write(s, now);
  }
  return due.length;
}

export function summary(v = 'new') {
  const s = read(), done = s.done.filter(x => x.v === v), ok = done.filter(x => x.ok);
  const errs = ok.map(x => x.err).sort((a, b) => a - b);
  return { calls: done.length, right: ok.length, err: errs.length ? errs[errs.length >> 1] : null, missed: s.miss.filter(x => x.v === v).length, open: s.open.filter(x => x.v === v).length };
}
export function scoreText(v = 'new') {
  const q = summary(v);
  const miss = q.missed ? `, ${q.missed} missed` : '';
  if (!q.calls) return `no rain calls checked yet${miss}`;
  return `${Math.round((q.right / q.calls) * 100)}% right (${q.right} of ${q.calls})${q.err != null ? `, usually within ${Math.max(1, q.err)} min` : ''}${miss}`;
}
