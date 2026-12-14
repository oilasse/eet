// Lightning from the GOES-East Geostationary Lightning Mapper (GLM).
//
// NOAA publishes a GLM Level 2 file every 20 seconds to a public AWS bucket. A Durable
// Object (one instance, "glm") wakes on an alarm every 20 seconds, reads any new files,
// keeps each flash's position (0.01 degree) for 45 minutes in its own storage, and answers:
//   /summary?lat=&lon=    nearest flash within 30 mi, counts (for NOW and the clock)
//   /bin                  every flash of the last 15 minutes over North America (for radar)
//   /near (POST)          per-place nearest flash and episode start (for push alerts)

import { File as H5File } from './vendor/jsfive.mjs';

const BUCKET = 'https://noaa-goes19.s3.amazonaws.com';
const PRODUCT = 'GLM-L2-LCFA';
const KEEP_MS = 45 * 60e3;
const SHOW_MS = 15 * 60e3;
const BOX = { lat0: 10, lat1: 60, lon0: -135, lon1: -55 };
const MAX_FILES_PER_WAKE = 2;
const KM_PER_MI = 1.609344;

// "OR_GLM-L2-LCFA_G19_s20263481930000_e..." -> ms
export function keyTime(key) {
  const m = /_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})(\d)/.exec(key);
  if (!m) return null;
  return Date.UTC(+m[1], 0, 1, +m[3], +m[4], +m[5], +m[6] * 100) + (+m[2] - 1) * 86400e3;
}

function hourPrefix(ms) {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const doy = Math.floor((ms - Date.UTC(y, 0, 1)) / 86400e3) + 1;
  return `${PRODUCT}/${y}/${String(doy).padStart(3, '0')}/${String(d.getUTCHours()).padStart(2, '0')}/`;
}

// Flash positions from one GLM file, packed as Int16 pairs (lat*100, lon*100), North America only.
export function parseGLM(ab) {
  const f = new H5File(ab, 'glm.nc');
  const lat = f.get('flash_lat').value;
  const lon = f.get('flash_lon').value;
  const out = new Int16Array(lat.length * 2);
  let n = 0;
  for (let i = 0; i < lat.length; i++) {
    const a = lat[i], o = lon[i];
    if (!(a >= BOX.lat0 && a <= BOX.lat1 && o >= BOX.lon0 && o <= BOX.lon1)) continue;
    out[n++] = Math.round(a * 100);
    out[n++] = Math.round(o * 100);
  }
  return out.slice(0, n);
}

const toRad = Math.PI / 180;
function distBearing(lat0, lon0, lat, lon) {
  const kx = 111.32 * Math.cos(lat0 * toRad), ky = 110.57;
  const x = (lon - lon0) * kx, y = (lat - lat0) * ky;
  return { km: Math.hypot(x, y), deg: ((Math.atan2(x, y) / toRad) + 360) % 360 };
}

export class Lightning {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.files = null;            // Map key -> {t, pts: Int16Array}
    this.last = null;             // newest key read
    this.binCache = null;
  }

  async load() {
    if (this.files) return;
    this.files = new Map();
    const rows = await this.state.storage.list({ prefix: 'f:' });
    for (const [k, v] of rows) this.files.set(k.slice(2), { t: v.t, pts: new Int16Array(v.pts) });
    this.last = (await this.state.storage.get('last')) || null;
  }

  async ensureAlarm() {
    const a = await this.state.storage.getAlarm();
    if (a == null) await this.state.storage.setAlarm(Date.now() + 1000);
  }

  async alarm() {
    let more = false;
    try { more = await this.ingest(); } catch { /* try again next wake */ }
    await this.state.storage.setAlarm(Date.now() + (more ? 5e3 : 20e3));
  }

  async listNew(now) {
    const prefixes = [hourPrefix(now - SHOW_MS), hourPrefix(now)];
    const keys = [];
    for (const p of [...new Set(prefixes)]) {
      const q = new URLSearchParams({ 'list-type': '2', prefix: p });
      if (this.last && this.last > p) q.set('start-after', this.last);
      const r = await fetch(`${BUCKET}/?${q}`);
      if (!r.ok) throw new Error(`S3 list ${r.status}`);
      const xml = await r.text();
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1]);
    }
    return keys.filter(k => (!this.last || k > this.last) && (keyTime(k) || 0) > now - SHOW_MS).sort();
  }

  // Read up to MAX_FILES_PER_WAKE new files. Returns true if more are waiting.
  async ingest(now = Date.now()) {
    await this.load();
    const keys = await this.listNew(now);
    for (const key of keys.slice(0, MAX_FILES_PER_WAKE)) {
      const r = await fetch(`${BUCKET}/${key}`);
      if (!r.ok) throw new Error(`S3 get ${r.status}`);
      const pts = parseGLM(await r.arrayBuffer());
      const t = keyTime(key);
      this.files.set(key, { t, pts });
      this.last = key;
      await this.state.storage.put({ [`f:${key}`]: { t, pts: pts.buffer }, last: key });
    }
    const old = [...this.files].filter(([, v]) => v.t < now - KEEP_MS).map(([k]) => k);
    if (old.length) {
      for (const k of old) this.files.delete(k);
      await this.state.storage.delete(old.map(k => `f:${k}`));
    }
    this.binCache = null;
    return keys.length > MAX_FILES_PER_WAKE;
  }

  *flashes(since) {
    for (const v of this.files.values()) {
      if (v.t < since) continue;
      const p = v.pts;
      for (let i = 0; i < p.length; i += 2) yield [p[i] / 100, p[i + 1] / 100, v.t];
    }
  }

  newest() {
    let t = 0;
    for (const v of this.files.values()) if (v.t > t) t = v.t;
    return t || null;
  }

  summary(lat, lon, now = Date.now()) {
    const R = 30 * KM_PER_MI;
    let best = null, n30 = 0, n10 = 0;
    for (const [a, o, t] of this.flashes(now - SHOW_MS)) {
      if (Math.abs(a - lat) > 0.6 || Math.abs(o - lon) > 0.8) continue;
      const d = distBearing(lat, lon, a, o);
      if (d.km > R) continue;
      n30++;
      if (d.km <= 10 * KM_PER_MI) n10++;
      if (!best || d.km < best.km || (Math.abs(d.km - best.km) < 1 && t > best.t)) best = { ...d, t };
    }
    return {
      updated: this.newest(),
      count30: n30, count10: n10,
      nearest: best && { mi: Math.round((best.km / KM_PER_MI) * 10) / 10, bearing: Math.round(best.deg), ageMin: Math.max(0, Math.round((now - best.t) / 60e3)) },
    };
  }

  // For push: newest flash within r miles and when the current episode began
  // (an episode ends after 30 minutes with no flash inside r).
  near(lat, lon, mi, now = Date.now()) {
    const R = mi * KM_PER_MI;
    const times = [];
    let best = null;
    for (const [a, o, t] of this.flashes(now - KEEP_MS)) {
      if (Math.abs(a - lat) > 0.6 || Math.abs(o - lon) > 0.8) continue;
      const d = distBearing(lat, lon, a, o);
      if (d.km > R) continue;
      times.push(t);
      if (t >= now - 5 * 60e3 && (!best || d.km < best.km)) best = d;
    }
    if (!times.length) return { newest: null };
    times.sort((x, y) => y - x);
    let start = times[0];
    for (const t of times) { if (start - t > 30 * 60e3) break; start = t; }
    const covered = (this.oldest() || now) <= start - 30 * 60e3;
    return {
      newest: times[0], start, sure: covered,
      mi: best ? Math.round(best.km / KM_PER_MI) : null, bearing: best ? Math.round(best.deg) : null,
      count: times.filter(t => t >= now - SHOW_MS).length,
    };
  }

  oldest() {
    let t = Infinity;
    for (const v of this.files.values()) if (v.t < t) t = v.t;
    return t === Infinity ? null : t;
  }

  bin(now = Date.now()) {
    if (this.binCache && now - this.binCache.at < 20e3) return this.binCache.buf;
    const list = [...this.flashes(now - SHOW_MS)];
    const n = list.length;
    const buf = new ArrayBuffer(8 + n * 5 + 8);
    const dv = new DataView(buf);
    dv.setUint32(0, n, true);
    dv.setUint32(4, Math.floor((this.newest() || now) / 1000), true);
    for (let i = 0; i < n; i++) {
      const [a, o, t] = list[i];
      dv.setInt16(8 + i * 4, Math.round(a * 100), true);
      dv.setInt16(8 + i * 4 + 2, Math.round(o * 100), true);
      dv.setUint8(8 + n * 4 + i, Math.min(255, Math.max(0, Math.round((now - t) / 60e3))));
    }
    this.binCache = { at: now, buf };
    return buf;
  }

  async fetch(req) {
    await this.load();
    await this.ensureAlarm();
    const url = new URL(req.url);
    const now = Date.now();
    if (url.pathname === '/summary') {
      const lat = +url.searchParams.get('lat'), lon = +url.searchParams.get('lon');
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return Response.json({ error: 'lat/lon' }, { status: 400 });
      return Response.json(this.summary(lat, lon, now));
    }
    if (url.pathname === '/bin') {
      return new Response(this.bin(now), { headers: { 'Content-Type': 'application/octet-stream' } });
    }
    if (url.pathname === '/near' && req.method === 'POST') {
      const { points } = await req.json();
      return Response.json({ updated: this.newest(), points: (points || []).map(p => this.near(p.lat, p.lon, p.mi, now)) });
    }
    if (url.pathname === '/ping') return Response.json({ ok: true, files: this.files.size, newest: this.newest(), last: this.last });
    return Response.json({ error: 'not found' }, { status: 404 });
  }
}
