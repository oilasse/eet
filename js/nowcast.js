// Runs the nowcast on live radar: fetches the last half hour of national radar scans, turns
// the area around a point (or the map view) into a dBZ grid, and hands it to nowcore.js.

import { merc, dbzOf, dbzToK, OFFSETS } from './asciiradar.js?v=202612220208';
import { listScans, ridge, mosaicLayer } from './radarsrc.js?v=202612220208';
import * as core from './nowcore.js?v=202612220208';
import { legacy, legacyCall } from './nowold.js?v=202612220208';
import { sleep } from './util.js?v=202612220208';

const ROOT = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';
const EARTH_KM = 40075;
const Z = 6;                                 // one tile pixel is about 2 km here
const MIN = 60e3;
export const LEAD_MINUTES = [10, 20, 30, 45, 60];

const kmScale = lat => EARTH_KM * Math.cos((lat * Math.PI) / 180);
const latOf = y => (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

// ------------------------------------------------------------------ tiles
// Decoded tiles, half-dBZ steps in a byte (0 = no echo). null: the tile could not be read, which
// must never be mistaken for "no rain".
const tiles = new Map();
function loadTile(url) {
  return new Promise(resolve => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 20000);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, 256, 256).data;
        const out = new Uint8Array(65536);
        for (let i = 0; i < 65536; i++) {
          if (d[i * 4 + 3] < 16) continue;
          const v = dbzOf(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
          if (v > 0) out[i] = Math.min(255, v * 2);
        }
        resolve(out);
      } catch { resolve(null); }
    };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = url;
  });
}
function tile(scan, z, x, y) {
  const n = 1 << z;
  if (y < 0 || y >= n) return Promise.resolve(new Uint8Array(65536));
  const url = `${ROOT}/${scan.layer}/${z}/${((x % n) + n) % n}/${y}.png${scan.live ? `?v=${scan.t}` : ''}`;
  let p = tiles.get(url);
  if (p) { tiles.delete(url); tiles.set(url, p); return p; }
  p = loadTile(url);
  tiles.set(url, p);
  p.then(d => { if (!d) tiles.delete(url); });           // try again next time
  while (tiles.size > 260) tiles.delete(tiles.keys().next().value);
  return p;
}

// One scan over nx x ny pixels starting at world pixel (px, py). null if any tile is missing.
async function grab(scan, z, px, py, nx, ny) {
  const x0 = Math.floor(px / 256), x1 = Math.floor((px + nx - 1) / 256), y0 = Math.floor(py / 256), y1 = Math.floor((py + ny - 1) / 256);
  const jobs = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push(tile(scan, z, x, y).then(d => ({ x, y, d })));
  const out = new Float32Array(nx * ny);
  for (const { x, y, d } of await Promise.all(jobs)) {
    if (!d) return null;
    const ox = x * 256 - px, oy = y * 256 - py;
    for (let j = Math.max(0, oy); j < Math.min(ny, oy + 256); j++) {
      for (let i = Math.max(0, ox); i < Math.min(nx, ox + 256); i++) out[j * nx + i] = d[(j - oy) * 256 + (i - ox)] / 2;
    }
  }
  return out;
}

async function buildGrid(scans, z, px, py, nx, ny, km) {
  const got = await Promise.all(scans.map(s => grab(s, z, px, py, nx, ny)));
  return { nx, ny, km, frames: scans.map((s, i) => ({ t: s.t, d: got[i] })).filter(f => f.d) };
}

const stamped = times => times.map(t => ({ t, layer: ridge('USCOMP', 'N0Q', t) }));
export const scansBetween = async (a, b) => stamped((await listScans('USCOMP', 'N0Q', a, b)).sort((p, q) => p - q));

// Was it raining within about 2 km of the point in that scan? null if the scan can't be read.
export async function wasWet(scan, lat, lon) {
  const S = 256 * (1 << Z), [X, Y] = merc(lat, lon);
  const d = await grab(scan, Z, Math.floor(X * S) - 1, Math.floor(Y * S) - 1, 3, 3);
  return d && [1, 3, 4, 5, 7].some(i => d[i] >= core.WET);
}

// ------------------------------------------------------------------ live
export class Nowcast {
  constructor(changed) {
    this.changed = changed;           // called when a projection for the map is ready
    this.scans = []; this.listed = 0;
    this.views = [];                  // analysed areas for the current scans
    this.busy = false; this.failed = 0;
  }

  // The last half hour of scans, oldest first, with their exact times.
  async refresh(now = Date.now()) {
    const newest = this.scans[this.scans.length - 1]?.t || 0;
    if (now - this.listed < 45e3 || (now - newest < 5 * MIN && !this.scans[0]?.live)) return this.scans;
    let list;
    try {
      const all = await scansBetween(now - 50 * MIN, now + MIN);
      list = all.filter(s => s.t >= all[all.length - 1].t - 31 * MIN);
      if (list.length < 3) throw new Error('too few scans');
    } catch {
      // the list is down: use the rolling layers and take their nominal times
      const t0 = Math.floor((now - 2 * MIN) / (5 * MIN)) * 5 * MIN;
      list = OFFSETS.map(off => ({ t: t0 - off * MIN, layer: mosaicLayer(off), live: true }));
    }
    this.listed = now;
    if (list[list.length - 1].t !== newest) { this.scans = list; this.views = []; }
    return this.scans;
  }

  // Analysis covering a box in world units, with room around it for rain moving in.
  async analyse(X0, Y0, X1, Y1, padKm) {
    const scans = this.scans, km1 = kmScale(latOf((Y0 + Y1) / 2));
    const hit = this.views.find(v => v.z >= 0 && X0 >= v.X0 && Y0 >= v.Y0 && X1 <= v.X1 && Y1 <= v.Y1 && v.pad >= padKm);
    if (hit) return hit;
    const pad = padKm / km1;
    let z = Z;
    while (z > 3 && Math.max(X1 - X0, Y1 - Y0) + 2 * pad > 280 / (256 * (1 << z))) z--;
    const S = 256 * (1 << z);
    const px = Math.floor((X0 - pad) * S), py = Math.floor((Y0 - pad) * S);
    const nx = Math.ceil((X1 + pad) * S) - px, ny = Math.ceil((Y1 + pad) * S) - py;
    const grid = await buildGrid(scans, z, px, py, nx, ny, km1 / S);
    if (grid.frames.length < 3) throw new Error('radar not loaded');
    await sleep(0);
    const v = { z, S, px, py, X0, Y0, X1, Y1, pad: padKm, grid, an: core.analyze(grid), leads: new Map() };
    if (scans === this.scans) { this.views.push(v); if (this.views.length > 4) this.views.splice(1, 1); }
    return v;
  }

  // The next two hours at a point. Also what the method EET used before would say, for scoring.
  async outlook(lat, lon, model = null) {
    await this.refresh();
    const [X, Y] = merc(lat, lon), r = 100 / kmScale(lat);
    const v = await this.analyse(X - r, Y - r, X + r, Y + r, 170);
    const now = Date.now(), f = v.grid.frames;
    if (now - f[f.length - 1].t > 25 * MIN) throw new Error('radar is out of date');
    const x = Math.floor(X * v.S) - v.px, y = Math.floor(Y * v.S) - v.py;
    const o = core.outlook(v.an, x, y, now, model);
    o.old = v.old ??= legacyCall(legacy(v.grid), x, y, v.grid.km);
    return o;
  }

  // The map `min` minutes from now over a box: {k(X, Y)}, {failed}, or null while it is prepared.
  ahead(X0, Y0, X1, Y1, min) {
    const v = this.views.find(q => X0 >= q.X0 && Y0 >= q.Y0 && X1 <= q.X1 && Y1 <= q.Y1);
    if (!v) {
      if (Date.now() - this.failed < 30e3) return { failed: true };
      if (!this.busy) {
        this.busy = true;
        // a little wider than the view, so small pans don't start over
        const mx = (X1 - X0) * 0.15, my = (Y1 - Y0) * 0.15;
        this.refresh().then(() => this.analyse(X0 - mx, Y0 - my, X1 + mx, Y1 + my, 60))
          .catch(() => { this.failed = Date.now(); })
          .finally(() => { this.busy = false; this.changed(); });
      }
      return null;
    }
    const { nx, ny, frames } = v.grid;
    const age = Math.max(0, Math.min(30, (Date.now() - frames[frames.length - 1].t) / MIN));
    const lead = Math.round(min + age);
    let d = v.leads.get(lead);
    if (!d) {
      d = new Float32Array(nx * ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) d[j * nx + i] = dbzToK(core.dbzAt(v.an, i, j, lead) || 0);
      if (v.leads.size > 12) v.leads.clear();
      v.leads.set(lead, d);
    }
    return { k: (X, Y) => {
      const i = Math.floor(X * v.S) - v.px, j = Math.floor(Y * v.S) - v.py;
      return i < 0 || j < 0 || i >= nx || j >= ny ? 0 : d[j * nx + i];
    } };
  }
}

export const outlookText = (o, now = Date.now()) => (o && now - o.at < 15 * MIN ? core.outlookText(o) : null);

// ------------------------------------------------------------------ replay
// Run the old and the new method on an hour of past radar around a point and compare both with
// what the radar showed 15, 30 and 60 minutes later. The score is the usual one for radar
// forecasts (CSI): of all cells that had rain or were forecast to, the share that had both.
export const REPLAY_LEADS = [15, 30, 60];
export async function replayTest(lat, lon, at, progress = () => {}) {
  const scans = await scansBetween(at - 33 * MIN, at + 123 * MIN);
  if (scans.length < 20) throw new Error('not enough radar scans at that time');
  const S = 256 * (1 << Z), [X, Y] = merc(lat, lon), km = kmScale(lat) / S, R = Math.round(200 / km), n = 2 * R + 1;
  const px = Math.floor(X * S) - R, py = Math.floor(Y * S) - R;
  const frames = [];
  for (let i = 0; i < scans.length; i += 4) {
    progress(Math.round((i / scans.length) * 70));
    frames.push(...(await buildGrid(scans.slice(i, i + 4), Z, px, py, n, n, km)).frames);
  }
  const res = scoreFrames({ nx: n, ny: n, km, frames }, at);
  let step, k = 0;
  while (!(step = res.next()).done) { progress(70 + 6 * ++k); await sleep(0); }
  return { at, ...step.value };
}

export function* scoreFrames({ nx, ny, km, frames }, at) {
  const sum = () => REPLAY_LEADS.map(() => [0, 0]);
  const tally = { old: sum(), new: sum() };
  let starts = 0, wetCells = 0;
  const nearest = t => frames.reduce((b, f) => (Math.abs(f.t - t) < Math.abs(b.t - t) ? f : b), frames[0]);
  for (let s = 0; s < 5; s++) {
    if (!frames.length) break;
    const now = nearest(at + s * 15 * MIN);
    if (Math.abs(now.t - at - s * 15 * MIN) > 4 * MIN) continue;
    const grid = { nx, ny, km, frames: frames.filter(f => f.t <= now.t && f.t >= now.t - 31 * MIN) };
    if (grid.frames.length < 4) continue;
    const an = core.analyze(grid), old = legacy(grid);
    starts++;
    REPLAY_LEADS.forEach((lead, q) => {
      const truth = nearest(now.t + lead * MIN);
      if (Math.abs(truth.t - now.t - lead * MIN) > 3 * MIN) return;
      for (let y = 10; y < ny - 10; y += 2) for (let x = 10; x < nx - 10; x += 2) {
        const a = core.dbzAt(an, x, y, lead), b = old(x, y, lead);
        if (Number.isNaN(a) || Number.isNaN(b)) continue;      // came from outside the area
        const w = truth.d[y * nx + x] >= core.WET;
        if (w) wetCells++;
        for (const [m, f] of [['new', a >= core.WET], ['old', b >= core.WET]]) {
          if (w || f) tally[m][q][1]++;
          if (w && f) tally[m][q][0]++;
        }
      }
    });
    yield starts;
  }
  const pct = m => tally[m].map(([hit, all]) => (all >= 100 ? Math.round((hit / all) * 100) : null));
  return { starts, rain: wetCells, new: pct('new'), old: pct('old') };
}
