// The nowcast itself: radar grids in, rain chances out. No imports and no page code, so the
// app, the tests and the push server can all run it.
//
// A grid is {nx, ny, km (cell size), frames: [{t (ms), d: Float32Array of dBZ}] oldest first}.
//   1. motion: windows of the newest frame are matched against frames about 10, 20 and 30
//      minutes back at once, assuming steady movement, so a match must hold over the whole
//      half hour. Speeds up to about 90 mph.
//   2. trend: each area of rain is followed back along that motion to see whether it has been
//      strengthening or weakening; the change is carried forward, damped and capped.
//   3. chance: the share of radar cells that would be raining around the point the air comes
//      from. The circle widens with lead time as the forecast gets less certain.
// The settings in TUNE were fitted on four radar sequences from pySTEPS's public test data
// (Finland, Switzerland, Netherlands, Australia) and checked on five others; only `fade` was
// nudged after seeing those.

export const WET = 20;                 // dBZ that counts as rain reaching the ground
export const HEAVY = 40;
export const MAX_KMH = 145;
export const TUNE = { win: 12, step: 8, smooth: 1.2, tau: 25, gain: 0.6, capUp: 5, capDown: 14, r0: 2.2, rk: 0.22, fade: 0.003 };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// frame nearest to `min` minutes before the newest one, within 4 minutes
function back(frames, min) {
  const t = frames[frames.length - 1].t - min * 60e3;
  let best = null;
  for (const f of frames) if (Math.abs(f.t - t) <= 4 * 60e3 && (!best || Math.abs(f.t - t) < Math.abs(best.t - t))) best = f;
  return best === frames[frames.length - 1] ? null : best;
}

// Motion field: velocity (cells per minute) at window centres every `step` cells.
export function motion(grid, P = TUNE) {
  const { nx, ny, km, frames } = grid;
  const now = frames[frames.length - 1];
  const past = [10, 20, 30].map(m => back(frames, m)).filter((f, i, a) => f && a.indexOf(f) === i).map(f => ({ d: f.d, dt: (now.t - f.t) / 60e3 }));
  const bx = Math.max(1, Math.floor(nx / P.step)), by = Math.max(1, Math.floor(ny / P.step));
  const field = { bx, by, step: P.step, nx, ny, vx: new Float32Array(bx * by), vy: new Float32Array(bx * by), known: 0 };
  if (!past.length) return field;
  const cap = v => (v < 15 ? 0 : v > 50 ? 50 : v);
  const A = Float32Array.from(now.d, cap);
  const B = past.map(p => Float32Array.from(p.d, cap));
  const vmax = MAX_KMH / 60 / km;                          // cells per minute
  // mismatch of one window for velocity (vx, vy), averaged over the past frames
  const cost = (cx, cy, r, sub, vx, vy, limit) => {
    let sum = 0;
    for (let f = 0; f < past.length; f++) {
      const ox = Math.round(vx * past[f].dt), oy = Math.round(vy * past[f].dt), b = B[f];
      let s = 0, n = 0;
      for (let y = cy - r; y <= cy + r; y += sub) {
        if (y < 0 || y >= ny) continue;
        const py = y - oy;
        for (let x = cx - r; x <= cx + r; x += sub) {
          if (x < 0 || x >= nx) continue;
          const px = x - ox;
          n++;
          if (py < 0 || py >= ny || px < 0 || px >= nx) { s += 8; continue; }
          const e = A[y * nx + x] - b[py * nx + px];
          s += e < 0 ? -e : e;
        }
      }
      sum += n ? s / n : 0;
      if (sum > limit * past.length) return Infinity;
    }
    return sum / past.length;
  };
  // whole-area motion first: a coarse search over every speed, then finer
  const search = (cx, cy, r, sub, v0x, v0y, reach, dv, pull) => {
    let best = Infinity, bvx = v0x, bvy = v0y;
    const k = Math.round(reach / dv);
    for (let j = -k; j <= k; j++) {
      for (let i = -k; i <= k; i++) {
        const vx = v0x + i * dv, vy = v0y + j * dv;
        if (vx * vx + vy * vy > vmax * vmax) continue;
        const pen = pull * ((i * dv) ** 2 + (j * dv) ** 2);
        const c = cost(cx, cy, r, sub, vx, vy, best - pen) + pen;
        if (c < best) { best = c; bvx = vx; bvy = vy; }
      }
    }
    return [bvx, bvy, best];
  };
  const R = Math.floor(Math.max(nx, ny) / 2), cx0 = nx >> 1, cy0 = ny >> 1;
  const coarse = Math.max(3, Math.round(R / 35));
  let [gx, gy] = search(cx0, cy0, R, coarse, 0, 0, vmax, 0.15, 0.02);
  [gx, gy] = search(cx0, cy0, R, coarse, gx, gy, 0.15, 0.05, 0);
  // then each window, starting from its neighbourhood's likely motion
  const w = new Float32Array(bx * by), ux = new Float32Array(bx * by), uy = new Float32Array(bx * by);
  for (let j = 0; j < by; j++) {
    for (let i = 0; i < bx; i++) {
      const cx = Math.floor((i + 0.5) * P.step), cy = Math.floor((j + 0.5) * P.step);
      let wet = 0, n = 0;
      for (let y = Math.max(0, cy - P.win); y < Math.min(ny, cy + P.win); y += 2) for (let x = Math.max(0, cx - P.win); x < Math.min(nx, cx + P.win); x += 2) { n++; if (A[y * nx + x]) wet++; }
      if (wet < 10) continue;
      let v = search(cx, cy, P.win, 2, gx, gy, 0.6, 0.1, 0.8);
      v = search(cx, cy, P.win, 2, v[0], v[1], 0.05, 0.05, 0);
      const still = cost(cx, cy, P.win, 2, v[0] + 0.4, v[1], Infinity) + cost(cx, cy, P.win, 2, v[0] - 0.4, v[1], Infinity) + cost(cx, cy, P.win, 2, v[0], v[1] + 0.4, Infinity) + cost(cx, cy, P.win, 2, v[0], v[1] - 0.4, Infinity);
      const sharp = clamp((still / 4 - v[2]) / (still / 4 + 0.5), 0.02, 1);       // a clear match counts for more
      const k = j * bx + i;
      ux[k] = v[0]; uy[k] = v[1]; w[k] = sharp * Math.sqrt(wet / n);
      field.known++;
    }
  }
  // spread over the empty areas and smooth
  const s2 = 2 * P.smooth * P.smooth, reach = Math.ceil(P.smooth * 3);
  for (let j = 0; j < by; j++) {
    for (let i = 0; i < bx; i++) {
      let sx = gx * 0.02, sy = gy * 0.02, sw = 0.02;
      for (let b = Math.max(0, j - reach); b <= Math.min(by - 1, j + reach); b++) {
        for (let a = Math.max(0, i - reach); a <= Math.min(bx - 1, i + reach); a++) {
          const q = w[b * bx + a];
          if (!q) continue;
          const g = q * Math.exp(-((a - i) ** 2 + (b - j) ** 2) / s2);
          sx += ux[b * bx + a] * g; sy += uy[b * bx + a] * g; sw += g;
        }
      }
      field.vx[j * bx + i] = sx / sw; field.vy[j * bx + i] = sy / sw;
    }
  }
  return field;
}

function lerp(f, a, x, y) {
  const u = clamp(x / f.step - 0.5, 0, f.bx - 1), v = clamp(y / f.step - 0.5, 0, f.by - 1);
  const i = Math.min(f.bx - 1, u | 0), j = Math.min(f.by - 1, v | 0), i1 = Math.min(f.bx - 1, i + 1), j1 = Math.min(f.by - 1, j + 1);
  const fu = u - i, fv = v - j;
  return (a[j * f.bx + i] * (1 - fu) + a[j * f.bx + i1] * fu) * (1 - fv) + (a[j1 * f.bx + i] * (1 - fu) + a[j1 * f.bx + i1] * fu) * fv;
}

// Where the air over cell (x, y) was `min` minutes earlier.
export function trace(f, x, y, min) {
  const n = Math.max(1, Math.ceil(Math.abs(min) / 15)), h = min / n;
  for (let s = 0; s < n; s++) {
    const mx = x - lerp(f, f.vx, x, y) * h / 2, my = y - lerp(f, f.vy, x, y) * h / 2;
    x -= lerp(f, f.vx, mx, my) * h; y -= lerp(f, f.vy, mx, my) * h;
  }
  return [x, y];
}

// Strengthening (+) or weakening (-) of the rain in each window, dBZ per minute.
export function trends(grid, field, P = TUNE) {
  const { nx, ny, frames } = grid;
  const now = frames[frames.length - 1];
  const out = new Float32Array(field.bx * field.by);
  const r = P.win;
  const list = [0, 5, 10, 15, 20, 25, 30].map(m => (m ? back(frames, m) : now)).filter((f, i, a) => f && a.indexOf(f) === i);
  if (list.length < 3) return out;
  for (let j = 0; j < field.by; j++) {
    for (let i = 0; i < field.bx; i++) {
      const cx = (i + 0.5) * P.step, cy = (j + 0.5) * P.step;
      let sw = 0, st = 0, sv = 0, stt = 0, stv = 0, n0 = 0;
      for (const f of list) {
        const age = (now.t - f.t) / 60e3;
        const [px, py] = trace(field, cx, cy, age);
        let sum = 0, wet = 0, n = 0;
        for (let y = -r; y <= r; y += 2) for (let x = -r; x <= r; x += 2) {
          const qx = Math.round(px + x), qy = Math.round(py + y);
          if (qx < 0 || qy < 0 || qx >= nx || qy >= ny) continue;
          n++;
          const v = f.d[qy * nx + qx];
          if (v >= 15) { sum += v - 10; wet++; }
        }
        if (n < 60) continue;
        if (f === now) n0 = wet / n;
        const v = Math.log(sum / n + 0.3), t = -age;          // log: a halving counts the same at any size
        sw++; st += t; sv += v; stt += t * t; stv += t * v;
      }
      if (sw < 3 || n0 < 0.02) continue;
      const slope = (sw * stv - st * sv) / (sw * stt - st * st);
      out[j * field.bx + i] = clamp(slope * 14, -0.9, 0.9);
    }
  }
  return out;
}

export function analyze(grid, P = TUNE) {
  const field = motion(grid, P);
  return { grid, field, trend: trends(grid, field, P), P };
}

// Expected change in dBZ over `min` minutes for rain now at (x, y).
export function change(an, x, y, min) {
  const g = lerp(an.field, an.trend, x, y), P = an.P;
  return clamp(g * P.gain * P.tau * (1 - Math.exp(-min / P.tau)), -P.capDown, P.capUp);
}

// Projected dBZ at cell (x, y), `min` minutes after the newest frame. NaN outside the grid.
export function dbzAt(an, x, y, min) {
  const { nx, ny, frames } = an.grid, d = frames[frames.length - 1].d;
  const [px, py] = min ? trace(an.field, x, y, min) : [x, y];
  const i = Math.round(px), j = Math.round(py);
  if (i < 0 || j < 0 || i >= nx || j >= ny) return NaN;
  const v = d[j * nx + i];
  return v > 0 && min ? Math.max(0, v + change(an, px, py, min)) : v;
}

// {p: chance of rain (0..1), heavy: chance of heavy rain, dbz: typical strength of the rain}
export function chance(an, x, y, min) {
  const { nx, ny, km, frames } = an.grid, d = frames[frames.length - 1].d, P = an.P;
  const [px, py] = min ? trace(an.field, x, y, min) : [x, y];
  const dv = min ? change(an, clamp(px, 0, nx - 1), clamp(py, 0, ny - 1), min) : 0;
  const r = Math.max(1, (P.r0 + P.rk * min) / km), R = Math.ceil(r);
  let n = 0, wet = 0, heavy = 0, sum = 0, all = 0;
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    const q = (i * i + j * j) / (r * r);
    if (q > 1) continue;
    const w = 1 - 0.7 * q;
    all += w;
    const a = Math.round(px + i), b = Math.round(py + j);
    if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
    n += w;
    const v = d[b * nx + a] + dv;
    if (d[b * nx + a] >= 15 && v >= WET) { wet += w; sum += v * w; if (v >= HEAVY) heavy += w; }
  }
  if (n < all * 0.5) return null;                       // the air comes from outside the grid
  const keep = Math.max(0.4, 1 - P.fade * min);         // later calls verify less often than the raw share says
  return { p: (wet / n) * keep, heavy: (heavy / n) * keep, dbz: wet ? sum / wet : 0 };
}

// ------------------------------------------------------------------ the outlook for one point
export const HORIZON = 120, STEP = 5;
export const CALL = { rain: 0.25, peak: 0.3, dry: 0.35 };   // chance that counts as rain, and that a call must reach

// Chance of rain from a model's 15-minute amounts: [{t (ms, start), mm}]
function modelChance(model, t) {
  const i = model.findIndex(q => t >= q.t && t < q.t + 15 * 60e3);
  if (i < 0) return null;
  const mm = model[i].mm;
  if (mm >= 1) return 0.75;
  if (mm >= 0.25) return 0.65;
  if (mm >= 0.1) return 0.5;
  return Math.max(model[i - 1]?.mm || 0, model[i + 1]?.mm || 0) >= 0.1 ? 0.25 : 0.06;
}

// What happens at cell (x, y) over the next two hours. Times are minutes from `now`, not from
// the radar scan. Radar alone for the first 45 minutes, then the model gains weight.
//   steps: [{m, p, heavy, dbz}]          chance every 5 minutes
//   wet, stop, start: {lo, hi, p}, heavyAt, trend ('up'|'down'|null), near (rain that may miss)
export function outlook(an, x, y, now, model = null) {
  const scan = an.grid.frames[an.grid.frames.length - 1].t;
  const age = clamp((now - scan) / 60e3, 0, 30);
  const steps = [];
  for (let m = 0; m <= HORIZON; m += STEP) {
    const lead = m + age;
    const c = chance(an, x, y, lead);
    const pm = model ? modelChance(model, now + m * 60e3) : null;
    if (!c && pm == null) break;
    if (!pm && lead > 95) break;                         // radar alone says little past here
    const w = pm == null ? 0 : c ? clamp((lead - 45) / 100, 0, 0.6) : 1;
    steps.push({ m, p: (c ? c.p * (1 - w) : 0) + (pm || 0) * w, heavy: c ? c.heavy * (1 - w) : 0, dbz: c ? c.dbz : 0 });
  }
  const o = { ready: true, at: now, scan, age, steps, wet: false, start: null, stop: null, heavyNow: false, heavyAt: null, trend: null, near: 0, model: !!model };
  if (!steps.length) return o;
  o.wet = steps[0].p >= 0.5;
  o.heavyNow = o.wet && steps[0].heavy >= 0.4;
  let from = 0;
  if (o.wet) {
    for (let i = 1; i < steps.length; i++) {
      if (steps.slice(i, i + 3).every(s => s.p < CALL.dry)) { o.stop = steps[i].m; break; }
    }
  } else {
    let i = steps.findIndex(s => s.p >= CALL.rain);
    while (i >= 0) {
      let end = i, peak = 0;
      while (end < steps.length && steps[end].p >= CALL.rain) { peak = Math.max(peak, steps[end].p); end++; }
      if (peak >= CALL.peak) {
        const hi = steps.findIndex((s, k) => k >= i && s.p >= peak * 0.8);
        o.start = { lo: steps[i].m, hi: steps[hi].m, p: Math.min(0.95, peak) };
        from = steps[hi].m;
        break;
      }
      i = steps.findIndex((s, k) => k > end && s.p >= CALL.rain);
    }
    if (!o.start) o.near = Math.max(...steps.map(s => s.p));
  }
  const hv = steps.find(s => s.m > 0 && s.heavy >= 0.3);
  if (hv && !o.heavyNow) o.heavyAt = hv.m;
  if (o.wet || o.start) {
    const [px, py] = trace(an.field, x, y, from + age);
    const d = change(an, clamp(px, 0, an.grid.nx - 1), clamp(py, 0, an.grid.ny - 1), 30);
    // On the test storms, rain flagged 'down' did weaken about 4 times in 5; 'up' held a
    // little over half the time, hence 'may strengthen'.
    o.trend = d >= 3.5 ? 'up' : d <= -2.5 ? 'down' : null;
  }
  return o;
}

const about = m => (m >= 90 ? `${m >= 105 ? '2 hr' : '1.5 hr'}` : `${m} min`);
const TREND = { up: ', may strengthen', down: ', weakening' };
export function outlookText(o) {
  if (!o || !o.ready || !o.steps?.length) return null;
  const pct = p => `${Math.round(p * 10) * 10}%`;
  const tr = TREND[o.trend] || '';
  if (o.wet) {
    const last = o.steps[o.steps.length - 1].m;
    const head = o.heavyNow ? 'Heavy rain now' : 'Rain now';
    const tail = o.stop != null ? `, stopping in ~${about(o.stop)}` : last >= 90 ? ', lasting past the next 1.5 hr' : '';
    return `${head}${tr}${o.heavyAt != null && o.heavyAt <= 60 && (o.stop == null || o.heavyAt < o.stop) ? `, heavy in ~${o.heavyAt} min` : ''}${tail}`;
  }
  if (o.start) {
    const { lo, hi, p } = o.start;
    const kind = o.heavyAt != null && o.heavyAt <= hi + 15 ? 'Heavy rain' : 'Rain';
    const maybe = p < 0.45 ? ' possible' : '';
    const when = hi >= 75 ? `possible in about ${about(hi)}` : hi <= 5 ? (maybe ? 'possible any minute' : 'starting now') : `${maybe.trim()}${maybe ? ' ' : ''}in ${hi - lo <= 5 ? `~${hi}` : `${Math.max(5, lo)}-${hi}`} min`;
    return `${kind} ${when}${tr}, ${pct(p)}`;
  }
  const span = o.steps[o.steps.length - 1].m;
  if (o.near >= 0.15) return `Rain nearby, may miss you (${pct(o.near)})`;
  return `No rain expected in the next ${span >= 120 ? '2 hr' : span >= 90 ? '1.5 hr' : `${span} min`}`;
}
