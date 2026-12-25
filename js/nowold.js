// The nowcast EET used until December 2026, kept only so its successor can be measured against
// it: one 15-minute step back, block matching up to about 60 mph, no strengthening or weakening.
// Same settings as it ran with (12 x 12 cells of about 2 km, searched 12 cells each way).
import { dbzToK } from './asciiradar.js?v=202612250415';

const L = 12, SEARCH = 12;

// Returns (x, y, minutes) => projected dBZ, NaN when it comes from outside the grid.
export function legacy({ nx, ny, frames }) {
  const now = frames[frames.length - 1], t = now.t - 15 * 60e3;
  const prev = frames.reduce((b, f) => (Math.abs(f.t - t) < Math.abs(b.t - t) ? f : b), frames[0]);
  const A = Float32Array.from(now.d, dbzToK), B = Float32Array.from(prev.d, dbzToK);
  const bx = Math.ceil(nx / L), by = Math.ceil(ny / L), mx = new Float32Array(bx * by), my = new Float32Array(bx * by), ok = new Uint8Array(bx * by);
  let sx = 0, sy = 0, sn = 0;
  for (let bj = 0; bj < by; bj++) {
    for (let bi = 0; bi < bx; bi++) {
      const i0 = bi * L, j0 = bj * L;
      let echo = 0;
      for (let j = j0; j < Math.min(ny, j0 + L); j++) for (let i = i0; i < Math.min(nx, i0 + L); i++) if (A[j * nx + i] > 0.1) echo++;
      if (echo < 12) continue;
      let best = Infinity, bo = [0, 0];
      for (let oy = -SEARCH; oy <= SEARCH; oy++) {
        for (let ox = -SEARCH; ox <= SEARCH; ox++) {
          let sad = 0;
          for (let j = j0; j < j0 + L; j += 2) {
            const pj = j - oy;
            if (j >= ny || pj < 0 || pj >= ny) { sad += 4; continue; }
            for (let i = i0; i < i0 + L; i += 2) {
              const pi = i - ox;
              if (i >= nx || pi < 0 || pi >= nx) { sad += 1; continue; }
              sad += Math.abs(A[j * nx + i] - B[pj * nx + pi]);
            }
            if (sad >= best) break;
          }
          sad += 0.002 * (ox * ox + oy * oy);
          if (sad < best) { best = sad; bo = [ox, oy]; }
        }
      }
      const q = bj * bx + bi;
      mx[q] = bo[0]; my[q] = bo[1]; ok[q] = 1;
      sx += bo[0]; sy += bo[1]; sn++;
    }
  }
  for (let q = 0; q < ok.length; q++) if (!ok[q]) { mx[q] = sn ? sx / sn : 0; my[q] = sn ? sy / sn : 0; }
  const vx = new Float32Array(ok.length), vy = new Float32Array(ok.length);
  for (let bj = 0; bj < by; bj++) {
    for (let bi = 0; bi < bx; bi++) {
      let a = 0, b = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const u = bi + di, v = bj + dj;
        if (u < 0 || v < 0 || u >= bx || v >= by) continue;
        const w = ok[v * bx + u] ? 2 : 1;
        a += mx[v * bx + u] * w; b += my[v * bx + u] * w; n += w;
      }
      vx[bj * bx + bi] = a / n; vy[bj * bx + bi] = b / n;
    }
  }
  return (x, y, min) => {
    for (let s = 0; s < 2 && min; s++) {
      const q = Math.min(by - 1, Math.max(0, Math.floor(y / L))) * bx + Math.min(bx - 1, Math.max(0, Math.floor(x / L)));
      x -= (vx[q] * min) / 30; y -= (vy[q] * min) / 30;
    }
    const i = Math.round(x), j = Math.round(y);
    return i < 0 || j < 0 || i >= nx || j >= ny ? NaN : now.d[j * nx + i];
  };
}

// Its call for one point: minutes until rain within 30 minutes, or null; wet if already raining.
export function legacyCall(at, x, y, km) {
  const d = 3 / km;
  const near = m => Math.max(...[[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]].map(([i, j]) => at(x + i, y + j, m) || 0));
  if (near(0) >= 15) return { wet: true, rainAt: null };
  for (let m = 5; m <= 30; m += 5) if (near(m) >= 15) return { wet: false, rainAt: m };
  return { wet: false, rainAt: null };
}
