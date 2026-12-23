// Rain nowcast for the push server: the same method as the app (js/nowcore.js) on the same IEM
// radar tiles. One Durable Object ("conus") reads the tiles, because it may use more processor
// time than the cron run, and keeps them for the next run so each tile is fetched once.
//   /outlook (POST {points: [{lat, lon, model}]})  -> {outlooks: [outlook or null]}
//   /status                                       -> {at, ok, why, scan}
import { analyze, outlook } from '../../js/nowcore.js';
import { dbzOf } from '../../js/n0q.js';
import { readPNG } from './png.js';

const IEM = 'https://mesonet.agron.iastate.edu';
const UA = 'EET push server (github.com/oilasse/eet)';
const Z = 6, S = 256 * (1 << Z), HALF_KM = 200, MIN = 60e3;
const MAX_FETCH = 44;                         // the free plan allows 50 requests per call
const stamp = t => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 12);

function merc(lat, lon) {
  const s = Math.sin((lat * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

export class Radar {
  constructor(state) {
    this.store = state.storage;
    this.mem = new Map();                     // "stamp|x|y" -> Uint8Array of half-dBZ steps
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/status') return Response.json((await this.store.get('status')) || {});
    if (path !== '/outlook') return Response.json({ error: 'not found' }, { status: 404 });
    const { points } = await req.json(), now = Date.now(), outlooks = [];
    const job = { left: MAX_FETCH, until: now + 20e3 };        // warnings wait for this, so never long
    let why = '', scan = null;
    try {
      const scans = await this.scans(now, job);
      await this.prune(scans[0]);
      for (const p of points) {
        try { const o = await this.point(p, scans, job); outlooks.push(o); scan = o.scan; } catch (e) { why = e.message; outlooks.push(null); }
      }
    } catch (e) { why = e.message; }
    await this.store.put('status', { at: now, ok: outlooks.some(Boolean), why, scan });
    return Response.json({ outlooks });
  }

  async get(url, job) {
    const ms = Math.min(8e3, job.until - Date.now());
    if (ms < 200) throw new Error('radar too slow');
    if (job.left-- <= 0) throw new Error('request limit');
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`radar ${r.status}`);
    return r;
  }

  // Times of the last half hour of national scans, oldest first.
  async scans(now, job) {
    const iso = t => new Date(t).toISOString().slice(0, 19) + 'Z';
    const q = new URLSearchParams({ operation: 'list', radar: 'USCOMP', product: 'N0Q', start: iso(now - 50 * MIN), end: iso(now + MIN) });
    const j = await (await this.get(`${IEM}/json/radar.py?${q}`, job)).json();
    const all = (j.scans || []).map(s => Date.parse(s.ts.length === 17 ? s.ts.replace('Z', ':00Z') : s.ts)).filter(Number.isFinite).sort((a, b) => a - b);
    const list = all.filter(t => t >= all[all.length - 1] - 31 * MIN);
    if (list.length < 3) throw new Error('too few radar scans');
    return list;
  }

  async prune(oldest) {
    const cut = stamp(oldest);
    for (const k of this.mem.keys()) if (k < cut) this.mem.delete(k);
    const old = [...(await this.store.list({ prefix: 't:', end: `t:${cut}` })).keys()];
    for (let i = 0; i < old.length; i += 100) await this.store.delete(old.slice(i, i + 100));
  }

  async tile(t, x, y, job) {
    const key = `${stamp(t)}|${x}|${y}`;
    let d = this.mem.get(key);
    if (d) return d;
    d = await this.store.get(`t:${key}`);
    if (!d) {
      const img = await readPNG(await (await this.get(`${IEM}/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-${stamp(t)}/${Z}/${x}/${y}.png`, job)).arrayBuffer());
      if (img.w !== 256 || img.h !== 256) throw new Error('odd radar tile');
      d = new Uint8Array(65536);
      for (let i = 0; i < 65536; i++) {
        const c = img.px(i);
        if (c < 0) continue;
        const v = dbzOf(c >> 16, (c >> 8) & 255, c & 255);
        if (v > 0) d[i] = Math.min(255, v * 2);
      }
      await this.store.put(`t:${key}`, d);
    }
    this.mem.set(key, d);
    while (this.mem.size > 150) this.mem.delete(this.mem.keys().next().value);
    return d;
  }

  async point({ lat, lon, model }, scans, job) {
    const [X, Y] = merc(lat, lon), km = (40075 * Math.cos((lat * Math.PI) / 180)) / S, R = Math.ceil(HALF_KM / km), n = 2 * R + 1;
    const cx = Math.floor(X * S), cy = Math.floor(Y * S), px = cx - R, py = cy - R;
    const frames = [];
    let bad = '';
    for (const t of [...scans].reverse()) {                 // newest first, in case the limit is hit
      try {
        const tiles = [];
        for (let ty = Math.floor(py / 256); ty <= Math.floor((py + n - 1) / 256); ty++) for (let tx = Math.floor(px / 256); tx <= Math.floor((px + n - 1) / 256); tx++) tiles.push(this.tile(t, tx, ty, job).then(d => ({ tx, ty, d })));
        const d = new Float32Array(n * n);
        for (const { tx, ty, d: q } of await Promise.all(tiles)) {
          const ox = tx * 256 - px, oy = ty * 256 - py;
          for (let j = Math.max(0, oy); j < Math.min(n, oy + 256); j++) for (let i = Math.max(0, ox); i < Math.min(n, ox + 256); i++) d[j * n + i] = q[(j - oy) * 256 + i - ox] / 2;
        }
        frames.unshift({ t, d });
      } catch (e) { bad = e.message; }                      // an unreadable scan is left out, never read as dry
    }
    if (frames.length < 3) throw new Error(bad || 'radar not readable');
    const now = Date.now();
    if (now - frames[frames.length - 1].t > 25 * MIN) throw new Error('radar out of date');
    return outlook(analyze({ nx: n, ny: n, km, frames }), R, R, now, model);
  }
}
