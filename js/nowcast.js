// Radar nowcast. Estimates a motion field by block matching the radar frame from 15
// minutes ago against the latest one, then projects the latest frame forward along that
// field (backward trajectories). It moves existing echoes only; it cannot predict storms
// forming, growing or decaying.

import { merc, OFFSETS } from './asciiradar.js?v=202612141316';

const Z = 7;                      // tile zoom used for motion (about 1 km per pixel)
const S = 256 * (1 << Z);         // world size in pixels at that zoom
const G = 2;                      // grid spacing in pixels
const BLOCK = 12;                 // block size in grid cells (about 25 km)
const SEARCH = 12;                // search radius in grid cells per 15 min (about 100 km/h)
const LATEST = OFFSETS.length - 1;
const PREV = OFFSETS.indexOf(15);
export const LEAD_MINUTES = [10, 20, 30];

export class Nowcast {
  constructor(radar) {
    this.radar = radar;
    this.cache = [];               // fields computed for the current radar time
    this.stamp = null;
  }

  // Motion field covering a world-coordinate box. Returns null while tiles load.
  field(X0, Y0, X1, Y1) {
    if (this.stamp !== this.radar.stamp) { this.cache = []; this.stamp = this.radar.stamp; }
    for (const f of this.cache) if (X0 >= f.X0 && Y0 >= f.Y0 && X1 <= f.X1 && Y1 <= f.Y1) return f;
    // pad by the search distance so blocks near the edge can still match
    const pad = ((SEARCH + BLOCK) * G) / S;
    const bx0 = X0 - pad, by0 = Y0 - pad, bx1 = X1 + pad, by1 = Y1 + pad;
    const nx = Math.ceil(((bx1 - bx0) * S) / G), ny = Math.ceil(((by1 - by0) * S) / G);
    if (nx * ny > 250000) return { tooBig: true };
    const grab = frame => {
      const a = new Float32Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const v = this.radar.samplePx(frame, Z, bx0 * S + i * G, by0 * S + j * G);
          if (v === undefined) return null;
          a[j * nx + i] = v;
        }
      }
      return a;
    };
    const now = grab(LATEST);
    if (!now) return null;
    const prev = grab(PREV);
    if (!prev) return null;

    // block matching: for each block in the latest frame, find where it was 15 min ago
    const nbx = Math.ceil(nx / BLOCK), nby = Math.ceil(ny / BLOCK);
    const mvx = new Float32Array(nbx * nby), mvy = new Float32Array(nbx * nby);
    const ok = new Uint8Array(nbx * nby);
    let sx = 0, sy = 0, sn = 0;
    for (let bj = 0; bj < nby; bj++) {
      for (let bi = 0; bi < nbx; bi++) {
        const i0 = bi * BLOCK, j0 = bj * BLOCK;
        let echo = 0;
        for (let j = j0; j < Math.min(ny, j0 + BLOCK); j++) for (let i = i0; i < Math.min(nx, i0 + BLOCK); i++) if (now[j * nx + i] > 0.1) echo++;
        if (echo < 12) continue;
        let best = Infinity, bo = [0, 0];
        for (let oy = -SEARCH; oy <= SEARCH; oy++) {
          for (let ox = -SEARCH; ox <= SEARCH; ox++) {
            let sad = 0;
            for (let j = j0; j < j0 + BLOCK; j += 2) {
              const pj = j - oy;
              if (j >= ny || pj < 0 || pj >= ny) { sad += 4; continue; }
              for (let i = i0; i < i0 + BLOCK; i += 2) {
                const pi = i - ox;
                if (i >= nx || pi < 0 || pi >= nx) { sad += 1; continue; }
                sad += Math.abs(now[j * nx + i] - prev[pj * nx + pi]);
              }
              if (sad >= best) break;
            }
            // slight preference for smaller motion when matches tie
            sad += 0.002 * (ox * ox + oy * oy);
            if (sad < best) { best = sad; bo = [ox, oy]; }
          }
        }
        const k = bj * nbx + bi;
        mvx[k] = bo[0]; mvy[k] = bo[1]; ok[k] = 1;
        sx += bo[0]; sy += bo[1]; sn++;
      }
    }
    // fill empty blocks with the mean, then smooth with neighbours
    const mx = sn ? sx / sn : 0, my = sn ? sy / sn : 0;
    for (let k = 0; k < ok.length; k++) if (!ok[k]) { mvx[k] = mx; mvy[k] = my; }
    const smx = new Float32Array(mvx.length), smy = new Float32Array(mvy.length);
    for (let bj = 0; bj < nby; bj++) {
      for (let bi = 0; bi < nbx; bi++) {
        let ax = 0, ay = 0, n = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const a = bi + di, b = bj + dj;
          if (a < 0 || b < 0 || a >= nbx || b >= nby) continue;
          const w = ok[b * nbx + a] ? 2 : 1;
          ax += mvx[b * nbx + a] * w; ay += mvy[b * nbx + a] * w; n += w;
        }
        smx[bj * nbx + bi] = ax / n; smy[bj * nbx + bi] = ay / n;
      }
    }
    const f = { X0, Y0, X1, Y1, bx0, by0, nbx, nby, mvx: smx, mvy: smy, blocks: sn };
    this.cache.push(f);
    if (this.cache.length > 4) this.cache.shift();
    return f;
  }

  // Displacement in world units after `minutes`, at world point (X, Y).
  displacement(f, X, Y, minutes) {
    const bi = Math.min(f.nbx - 1, Math.max(0, Math.floor(((X - f.bx0) * S) / G / BLOCK)));
    const bj = Math.min(f.nby - 1, Math.max(0, Math.floor(((Y - f.by0) * S) / G / BLOCK)));
    const k = bj * f.nbx + bi;
    const scale = (G / S) * (minutes / 15);
    return [f.mvx[k] * scale, f.mvy[k] * scale];
  }

  // Projected intensity at a world point `minutes` ahead, sampled at zoom z.
  sampleAhead(f, X, Y, minutes, z) {
    // two half steps so curved motion fields are followed a little better
    let x = X, y = Y;
    for (let s = 0; s < 2; s++) {
      const [dx, dy] = this.displacement(f, x, y, minutes / 2);
      x -= dx; y -= dy;
    }
    const sc = 256 * (1 << z);
    return this.radar.samplePx(LATEST, z, x * sc, y * sc);
  }

  // What the projection says for one point over the next 30 minutes.
  outlook(lat, lon) {
    const [X, Y] = merc(lat, lon);
    const r = 60 / 40075 / Math.cos((lat * Math.PI) / 180); // about 60 km in world units
    const f = this.field(X - r, Y - r, X + r, Y + r);
    if (!f) return { ready: false };
    if (f.tooBig) return { ready: false };
    const near = m => {
      // strongest echo within ~3 km of the point, m minutes ahead
      let k = 0;
      const d = 3 / 40075 / Math.cos((lat * Math.PI) / 180);
      for (const [ox, oy] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]]) {
        const v = m === 0
          ? this.radar.samplePx(LATEST, Z, (X + ox) * S, (Y + oy) * S)
          : this.sampleAhead(f, X + ox, Y + oy, m, Z);
        if (v === undefined) return undefined;
        if (v > k) k = v;
      }
      return k;
    };
    const now = near(0);
    if (now === undefined) return { ready: false };
    let rainAt = null, heavyAt = null;
    for (let m = 5; m <= 30; m += 5) {
      const k = near(m);
      if (k === undefined) return { ready: false };
      if (rainAt == null && k >= 0.12) rainAt = m;
      if (heavyAt == null && k >= 0.5) heavyAt = m;
    }
    return { ready: true, nowK: now, rainAt, heavyAt, moving: f.blocks > 0 };
  }
}

export function outlookText(o) {
  if (!o || !o.ready) return null;
  if (o.nowK >= 0.5) return 'Heavy rain now';
  if (o.nowK >= 0.12) return o.heavyAt != null ? `Rain now, heavy in ~${o.heavyAt} min` : 'Rain now';
  if (o.heavyAt != null) return `Heavy rain expected in ~${o.heavyAt} min`;
  if (o.rainAt != null) return `Rain likely in ~${o.rainAt} min`;
  return 'No rain expected in the next 30 min';
}
