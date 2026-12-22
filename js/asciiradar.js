// ASCII radar. Reads the IEM NEXRAD composite tiles pixel by pixel and redraws them as
// characters on the screen grid, with state and county lines, warning outlines and the
// selected location. Coordinates are normalized Web Mercator (0..1 across the world).

/* global topojson */
import { seg } from './text.js?v=202612220157';

export const OFFSETS = [30, 25, 20, 15, 10, 5, 0];
const ROOT = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';
// four levels: light, moderate, heavy (about 40 dBZ and up), intense (hail cores)
export const LEVELS = [['.', 'light'], ['+', 'moderate'], ['#', 'heavy'], ['@', 'intense']];
const EARTH_KM = 40075;
const RAD = Math.PI / 180;

export function merc(lat, lon) {
  const s = Math.sin(lat * RAD);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}
function latOf(y) {
  return (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;
}

// Echo intensity 0..1. The IEM N0Q mosaic colors each 0.5 dBZ step from -32 to +95 dBZ
// with a known palette (pyIEM's composite_n0q ramp), so a pixel maps back to an exact dBZ.
// Weak returns below 15 dBZ (clear air, insects, ground clutter) count as nothing; that
// palette draws them in pale greys and yellows that a hue guess would read as heavy.
// Colors not in that palette (single-site RIDGE products) fall back to a hue reading of
// the usual NWS scale.
const N0Q_HEX = '85718f85728f86738d87758b87768b887789897987897a878a7b858b7d848b7e848c7f828d81808d82808e837e8f847c8f857c90877b918879918979928b77938d759691539894579b975b9d9a60a09d64a3a068a5a36da8a671aaa976adac7ab0af7eb2b283b7b88cbabb90bdbe94bfc199c2c49dc4c7a2c7caa6cacdaaccd0afd2d4b4cfd2b4c9ccb4c6c9b4c3c7b4c0c4b4bdc1b4b9beb4b6bbb4b3b9b4b0b6b4adb3b4aab0b4a4abb4a0a8b49da5b49aa2b497a0b4949db4919ab4949bb59098b48c95b38892b2808cb07c89af7886ae7483ac7080ab6c7daa6779a96376a85f73a75b70a6576da44f67a24b64a14761a0435e9f415b9e4361a24568a6486faa4a76ae4d7db24f84b6518bbb5699c3599fc75ba6cb5eadcf60b4d462bbd865c2dc67c9e06ad0e46fd6e868d6d759d6b352d6a24bd69043d67e3cd66d35d65b11d51811d11710cd1710c81610c4160fbc150fb7140eb3140eaf130eab130da6120da2120d9e110c99110c95100c91100b880f0b840e0a800e0a7c0d0a770d09730c096f0c096b0b08660b08620a095e09327308467d085b88076f9207849d0698a806adb205c1bd05d6c704ead204ffe200ffd800ffd300ffce00ffc900ffc400ffc000ffbb00ffb600ffb100ffac00ffa700ffa200ff9900ff9400ff8f00ff8a00ff8500ff8000ff0000f80000f10000ea0000e30000d50000cd0000c60000bf0000b80000b10000aa0000a300009b00009400008d00007f0000780000710000fffffffff5ffffeaffffdfffffd4ffffc9ffffbeffffb3ffff9dffff92ffff75fffc6bfdf960faf656f7f34bf4f040f1ed36efea2bece720e9e10be3b200ffac00fca400f79b00f49300ef8800ea8300e87900e27200dd6900db05ecf005ebf005eaf005dde005dce005dbe005cdd005ccd004bdc004bcc004bbc004aeb004adb0049ea0049da0049ca0038e90038d90038c90037e80037d80036f70036e70036d70025f60025e60024f50024e50024d50023f40023e40023d40013030012f30012020011f20011e203a67b53a66b53a65b53a64b53a63b53a62b5';
const N0Q = new Map();
for (let i = 0; i < N0Q_HEX.length / 6; i++) N0Q.set(parseInt(N0Q_HEX.slice(i * 6, i * 6 + 6), 16), -32 + i * 0.5);
const N0Q_RGB = [...N0Q.keys()].map(k => [k >> 16, (k >> 8) & 255, k & 255, N0Q.get(k)]);
const K_PTS = [[15, 0.12], [20, 0.2], [30, 0.35], [40, 0.5], [50, 0.7], [55, 0.8], [60, 0.9], [65, 1]];
export function dbzToK(dbz) {
  if (!(dbz >= 15)) return 0;
  const pts = K_PTS;
  for (let i = 1; i < pts.length; i++) {
    if (dbz <= pts[i][0]) { const [a, ka] = pts[i - 1], [b, kb] = pts[i]; return ka + (kb - ka) * (dbz - a) / (b - a); }
  }
  return 1;
}
function mosaicDbz(r, g, b) {
  const exact = N0Q.get((r << 16) | (g << 8) | b);
  if (exact !== undefined) return exact;
  let best = null, bd = 13;
  for (const [R, G, B, d] of N0Q_RGB) {
    const e = Math.abs(R - r) + Math.abs(G - g) + Math.abs(B - b);
    if (e < bd) { bd = e; best = d; }
  }
  return best;
}
// dBZ of a mosaic pixel, 0 when the color is not in the palette
const dCache = new Map();
export function dbzOf(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  let d = dCache.get(key);
  if (d === undefined) { d = mosaicDbz(r, g, b) ?? 0; dCache.set(key, d); }
  return d;
}
const kCache = new Map();
export function intensity(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  let k = kCache.get(key);
  if (k !== undefined) return k;
  const dbz = mosaicDbz(r, g, b);
  if (dbz !== null) { k = dbzToK(dbz); kCache.set(key, k); return k; }
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const s = max === 0 ? 0 : (max - min) / max;
  let h = 0;
  if (max !== min) {
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  if (s < 0.2 && max > 200) k = 1.0;
  else if (s < 0.2) k = 0;
  else if (h >= 255 && h < 345) k = 0.9;
  else if (h >= 170 && h < 255) k = 0.12;
  else if (h >= 90 && h < 170) k = 0.22 + 0.18 * (170 - h) / 80;
  else if (h >= 45 && h < 90) k = 0.5;
  else if (h >= 15 && h < 45) k = 0.62;
  else k = 0.76;
  kCache.set(key, k);
  return k;
}

// true-color buckets, following the usual reflectivity scale
export const COLOR_LEGEND = [['rc0', 'light'], ['rc1', ''], ['rc2', ''], ['rc3', 'heavy'], ['rc4', ''], ['rc5', ''], ['rc6', 'intense']];
function colorFor(k) {
  return k < 0.18 ? 'rc0' : k < 0.31 ? 'rc1' : k < 0.45 ? 'rc2' : k < 0.56 ? 'rc3' : k < 0.69 ? 'rc4' : k < 0.85 ? 'rc5' : 'rc6';
}

// Storm-relative velocity from the RIDGE color scale: greens/blues are inbound, reds/oranges
// outbound, brighter is stronger, grey is near zero, purple is range folding (dropped).
// Returns -1..1 (negative inbound), 0 for nothing, or NaN for near-zero echo.
const vCache = new Map();
function velocity(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  let v = vCache.get(key);
  if (v !== undefined) return v;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const s = max === 0 ? 0 : (max - min) / max;
  let h = 0;
  if (max !== min) {
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255;
  if (s < 0.22) v = NaN;                                   // grey: near-zero wind
  else if (h >= 255 && h < 330) v = 0;                     // purple: range folded
  else if (h >= 70 && h < 255) v = -Math.min(1, 0.25 + lum);   // inbound
  else v = Math.min(1, 0.25 + lum);                        // outbound
  vCache.set(key, v);
  return v;
}

// Satellite brightness 0..1 (visible: reflectance, IR/WV: colder is brighter in IEM's grey ramps)
function bright(r, g, b) { return (0.3 * r + 0.59 * g + 0.11 * b) / 255; }

export const VEL_LEGEND = [['i', 'inbound'], ['I', 'strong in'], ['o', 'outbound'], ['O', 'strong out']];

function levelFor(k) {
  return k < 0.3 ? 0 : k < 0.5 ? 1 : k < 0.85 ? 2 : 3;
}

function slopeChar(dx, dy) {
  const a = Math.abs(Math.atan2(dy, dx) / RAD);
  if (a < 22.5 || a > 157.5) return '-';
  if (a > 67.5 && a < 112.5) return '|';
  return (dx > 0) === (dy > 0) ? '\\' : '/';
}

export class AsciiRadar {
  constructor(onChange) {
    this.onChange = onChange;
    this.cx = 0.25; this.cy = 0.4;
    this.cw = 1e-4;           // cell width in world units
    this.aspect = 2.08;       // cell height / cell width in screen pixels
    this.frame = OFFSETS.length - 1;
    this.stamp = Math.floor(Date.now() / 300000);
    this.tiles = new Map();
    this.pending = 0;
    this.blocked = false;
    this.lines = { states: [], counties: [], nation: [] };
    this.warnings = [];
    this.loc = null;
    this.notify = 0;
    this.nowcast = null;      // set by main
    this.color = false;       // true: solid colored blocks instead of characters
    this.places = [];         // [{label, name, X, Y}]
    this.leads = [];          // nowcast lead times in minutes, set by main
    this.frameLayers = null;  // tile layers per frame when not showing the live mosaic
    this.decode = 'refl';     // 'refl' or 'vel'
    this.satLayer = null;     // GOES underlay layer, or null
    this.loadBoundaries();
  }

  async loadBoundaries() {
    try {
      const us = await (await fetch('data/us-10m.json')).json();
      const conv = mesh => mesh.coordinates.map(line => {
        const a = new Float64Array(line.length * 2);
        let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
        line.forEach(([lon, lat], i) => {
          const [x, y] = merc(lat, lon);
          a[i * 2] = x; a[i * 2 + 1] = y;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        });
        return { a, x0, y0, x1, y1 };
      });
      this.lines.counties = conv(topojson.mesh(us, us.objects.counties, (a, b) => a !== b && ((a.id / 1000) | 0) === ((b.id / 1000) | 0)));
      this.lines.states = conv(topojson.mesh(us, us.objects.states, (a, b) => a !== b));
      this.lines.nation = conv(topojson.mesh(us, us.objects.nation));
      this.changed();
    } catch { /* boundaries optional */ }
  }

  changed() {
    if (this.notify) return;
    this.notify = requestAnimationFrame(() => { this.notify = 0; this.onChange(); });
  }

  kmPerCell(lat = latOf(this.cy)) {
    return this.cw * EARTH_KM * Math.cos(lat * RAD);
  }

  center(lat, lon, km = null) {
    [this.cx, this.cy] = merc(lat, lon);
    if (km) this.cw = km / (EARTH_KM * Math.cos(lat * RAD));
    this.loc = merc(lat, lon);
    this.locCenter = [this.cx, this.cy];
  }

  recenter() {
    if (this.locCenter) [this.cx, this.cy] = this.locCenter;
  }

  pan(dCols, dRows) {
    this.cx += dCols * this.cw;
    this.cy += dRows * this.cw * this.aspect;
  }

  zoom(f) {
    const km = this.kmPerCell();
    const next = Math.min(40, Math.max(0.6, km * f));
    this.cw *= next / km;
  }

  refresh() {
    const s = Math.floor(Date.now() / 300000);
    if (s !== this.stamp) {
      this.stamp = s;
      this.tiles.clear();
      this.changed();
    }
  }

  setPlaces(list) {
    this.places = list.map(p => { const [X, Y] = merc(p.lat, p.lon); return { ...p, X, Y }; });
    this.changed();
  }

  // strong storm cells with 60-minute tracks: [{id, lat, lon, track:[{t, pos:[lat,lon]}], big}]
  setCells(cells, sel) {
    this.cells = (cells || []).map(c => ({ ...c, XY: merc(c.lat, c.lon), T: c.track.map(k => ({ t: k.t, XY: merc(k.pos[0], k.pos[1]) })) }));
    this.cellSel = sel || null;
    this.changed();
  }

  // lightning flashes [{lat, lon, age}] -> drawn as '*', newest brightest
  setLightning(list) {
    this.ltg = (list || []).map(f => { const [X, Y] = merc(f.lat, f.lon); return { X, Y, age: f.age }; });
    this.changed();
  }

  setWarnings(alerts) {
    const rings = [];
    for (const a of alerts) {
      if (!a.geometry || !/Warning$/.test(a.event || '')) continue;
      const tor = /Tornado/.test(a.event);
      const polys = a.geometry.type === 'Polygon' ? [a.geometry.coordinates] : a.geometry.type === 'MultiPolygon' ? a.geometry.coordinates : [];
      for (const poly of polys) for (const ring of poly) rings.push({ tor, pts: ring.map(([lon, lat]) => merc(lat, lon)) });
    }
    this.warnings = rings;
    this.changed();
  }

  tileZoom() {
    return Math.max(3, Math.min(9, Math.round(Math.log2(2.5 / (256 * this.cw)))));
  }

  // frame: an index into the live mosaic frames, or a tile layer name
  tile(frame, z, x, y) {
    const n = 1 << z;
    x = ((x % n) + n) % n;
    if (y < 0 || y >= n) return null;
    const live = typeof frame === 'number';
    const layer = live ? (OFFSETS[frame] ? `nexrad-n0q-900913-m${String(OFFSETS[frame]).padStart(2, '0')}m` : 'nexrad-n0q-900913') : frame;
    const key = `${layer}|${z}|${x}|${y}`;
    let t = this.tiles.get(key);
    if (t) {
      this.tiles.delete(key);
      this.tiles.set(key, t);
      return t.data;
    }
    t = { data: null };
    this.tiles.set(key, t);
    if (this.tiles.size > 400) this.tiles.delete(this.tiles.keys().next().value);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    this.pending++;
    img.onload = () => {
      this.pending--;
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        t.data = g.getImageData(0, 0, 256, 256).data;
      } catch {
        this.blocked = true;
      }
      this.changed();
    };
    img.onerror = () => { this.pending--; t.data = new Uint8ClampedArray(0); this.changed(); };
    // live layers change every 5 minutes; timestamped (archive) layers never do
    img.src = `${ROOT}/${layer}/${z}/${x}/${y}.png${live || /-0$/.test(layer) || /^goes/.test(layer) ? `?v=${this.stamp}` : ''}`;
    return null;
  }

  sample(frame, z, X, Y, fn = intensity) {
    const scale = 256 * (1 << z);
    const px = X * scale, py = Y * scale;
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const d = this.tile(frame, z, tx, ty);
    if (!d || !d.length) return 0;
    const ix = Math.floor(px) - tx * 256, iy = Math.floor(py) - ty * 256;
    const i = (iy * 256 + ix) * 4;
    if (d[i + 3] < 16) return 0;
    return fn(d[i], d[i + 1], d[i + 2]);
  }

  // Pixel sample in world pixels at zoom z. undefined while the tile is still loading.
  samplePx(frame, z, px, py) {
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const d = this.tile(frame, z, tx, ty);
    if (d === null) return undefined;
    if (!d.length) return 0;
    const i = ((Math.floor(py) - ty * 256) * 256 + (Math.floor(px) - tx * 256)) * 4;
    if (d[i + 3] < 16) return 0;
    return intensity(d[i], d[i + 1], d[i + 2]);
  }

  // Nearest heavy echo (about 40 dBZ and up) within radiusKm of a point, with motion
  // estimated from the frame 15 minutes earlier. Returns {ready:false} while tiles load.
  scan(lat, lon, radiusKm = 96.6) {
    if (this.blocked) return { blocked: true };
    const z = 7, S = 256 * (1 << z);
    const [X, Y] = merc(lat, lon);
    const px0 = X * S, py0 = Y * S;
    const kmPx = (EARTH_KM * Math.cos(lat * RAD)) / S;
    const R = Math.ceil(radiusKm / kmPx);
    const HEAVY = 0.5;
    const collect = (frame, cx = 0, cy = 0, rad = R) => {
      const pts = [];
      let missing = false;
      for (let dy = -rad; dy <= rad; dy += 2) {
        for (let dx = -rad; dx <= rad; dx += 2) {
          if (dx * dx + dy * dy > rad * rad) continue;
          const v = this.samplePx(frame, z, px0 + cx + dx, py0 + cy + dy);
          if (v === undefined) { missing = true; continue; }
          if (v >= HEAVY) pts.push([cx + dx, cy + dy]);
        }
      }
      return { pts, missing };
    };
    const latest = OFFSETS.length - 1;
    const now = collect(latest);
    if (now.missing) return { ready: false };
    if (!now.pts.length) return { ready: true, none: true };
    // nearest heavy echo that is part of a real cell (at least 3 heavy samples within about
    // 5 km), so a stray pixel of clutter or a speckle can't count as a storm
    const r5 = (5 / kmPx) ** 2;
    const byDist = now.pts.map(p => [p, p[0] * p[0] + p[1] * p[1]]).sort((a, b) => a[1] - b[1]);
    let best = null, bd = Infinity;
    for (const [p, d] of byDist) {
      let n = 0;
      for (const q of now.pts) if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 <= r5 && ++n >= 3) break;
      if (n >= 3) { best = p; bd = d; break; }
    }
    if (!best) return { ready: true, none: true };
    const centroid = (pts, c, rad) => {
      let sx = 0, sy = 0, n = 0;
      for (const p of pts) if ((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 <= rad * rad) { sx += p[0]; sy += p[1]; n++; }
      return n ? [sx / n, sy / n] : null;
    };
    const near = Math.ceil(15 / kmPx);
    const c1 = centroid(now.pts, best, near);
    const res = {
      ready: true, none: false,
      distKm: Math.sqrt(bd) * kmPx,
      bearing: (Math.atan2(best[0], -best[1]) / RAD + 360) % 360,
      speedKmh: null, moveDeg: null,
    };
    const prevIdx = OFFSETS.indexOf(15);
    const far = Math.ceil(30 / kmPx);
    const prev = collect(prevIdx, Math.round(c1[0]), Math.round(c1[1]), far);
    if (prev.missing) return { ready: false };
    const c0 = centroid(prev.pts, c1, far);
    if (c0) {
      const dx = c1[0] - c0[0], dy = c1[1] - c0[1];
      const km = Math.hypot(dx, dy) * kmPx;
      if (km < 40) {
        res.speedKmh = km / 0.25;
        res.moveDeg = (Math.atan2(dx, -dy) / RAD + 360) % 360;
      }
    }
    return res;
  }

  // Render w x h cells. Returns {lines, pending, blocked}.
  render(w, h) {
    const ch = Array.from({ length: h }, () => new Array(w).fill(' '));
    const cl = Array.from({ length: h }, () => new Array(w).fill(''));
    const cw = this.cw, chh = this.cw * this.aspect;
    const x0 = this.cx - (w / 2) * cw, y0 = this.cy - (h / 2) * chh;
    const z = this.tileZoom();

    // echoes; frames past the real ones are nowcast projections
    const SX = 3, SY = 4;
    let echo = 0;
    const lead = !this.frameLayers && this.frame >= OFFSETS.length ? this.leads[this.frame - OFFSETS.length] : 0;
    let field = null;
    let projecting = false;
    if (lead) {
      field = this.nowcast && this.nowcast.ahead(x0, y0, x0 + w * cw, y0 + h * chh, lead);
      if (!field || field.failed) {
        return { lines: [], pending: this.pending, blocked: this.blocked, projection: field ? 'failed' : 'loading' };
      }
      projecting = true;
    }
    const layer = this.frameLayers ? this.frameLayers[Math.min(this.frame, this.frameLayers.length - 1)] : this.frame;
    const at = (X, Y) => (projecting
      ? field.k(X, Y)
      : this.sample(layer, z, X, Y));
    if (this.decode === 'vel' && !projecting) {
      // velocity: the strongest sample in each cell wins; letters i/I inbound, o/O outbound
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          let v = 0, calm = false;
          for (let i = 0; i < SX; i++) {
            for (let j = 0; j < SY; j++) {
              const s = this.sample(layer, z, x0 + (c + (i + 0.5) / SX) * cw, y0 + (r + (j + 0.5) / SY) * chh, velocity);
              if (Number.isNaN(s)) calm = true;
              else if (Math.abs(s) > Math.abs(v)) v = s;
            }
          }
          if (v) {
            echo++;
            const strong = Math.abs(v) >= 0.7;
            if (this.color) cl[r][c] = v < 0 ? (strong ? 'vi2' : 'vi1') : (strong ? 'vo2' : 'vo1');
            else { ch[r][c] = v < 0 ? (strong ? 'I' : 'i') : (strong ? 'O' : 'o'); cl[r][c] = strong ? 'hi' : ''; }
          } else if (calm && (r + c) % 2 === 0 && !this.color) {
            ch[r][c] = '.'; cl[r][c] = 'dim';
          }
        }
      }
    } else for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        let k = 0;
        for (let i = 0; i < SX; i++) {
          for (let j = 0; j < SY; j++) {
            const v = at(x0 + (c + (i + 0.5) / SX) * cw, y0 + (r + (j + 0.5) / SY) * chh);
            if (v > k) k = v;
          }
        }
        if (k >= 0.22) echo++;
        if (k > 0 && this.color) {
          cl[r][c] = colorFor(k);
        } else if (k > 0) {
          const lv = levelFor(k);
          if (lv === 0 && (r + c) % 2) continue; // light rain on alternate cells only
          ch[r][c] = LEVELS[lv][0];
          cl[r][c] = lv === 0 ? 'mid' : lv === 1 ? '' : 'hi';
        }
      }
    }
    // warm the other frames for this view
    const all = this.frameLayers || OFFSETS.map((_, i) => i);
    const lo = this.warmLo ?? 0, hi = this.warmHi ?? all.length - 1;     // archive: just the loop window
    for (let fi = lo; fi <= hi && fi < all.length; fi++) {
      if (projecting) break;
      const f = all[fi];
      if (fi === this.frame) continue;
      for (const [X, Y] of [[x0, y0], [x0 + w * cw, y0], [x0, y0 + h * chh], [x0 + w * cw, y0 + h * chh], [this.cx, this.cy]]) {
        const s = 256 * (1 << z);
        this.tile(f, z, Math.floor(X * s / 256), Math.floor(Y * s / 256));
      }
    }

    // boundaries (only into empty cells)
    const drawSet = (set, cls) => {
      const vx1 = x0 + w * cw, vy1 = y0 + h * chh;
      for (const ln of set) {
        if (ln.x1 < x0 || ln.x0 > vx1 || ln.y1 < y0 || ln.y0 > vy1) continue;
        const a = ln.a;
        for (let i = 0; i + 3 < a.length; i += 2) {
          this.raster((a[i] - x0) / cw, (a[i + 1] - y0) / chh, (a[i + 2] - x0) / cw, (a[i + 3] - y0) / chh, w, h, (r, c, sc) => {
            if (ch[r][c] === ' ' && !cl[r][c]) { ch[r][c] = sc; cl[r][c] = cls; }
          });
        }
      }
    };
    if (this.kmPerCell() < 2.5) drawSet(this.lines.counties, 'dim');
    drawSet(this.lines.states, 'line');
    drawSet(this.lines.nation, 'line');

    // warning outlines in inverse video
    for (const ring of this.warnings) {
      const p = ring.pts;
      for (let i = 0; i + 1 < p.length; i++) {
        this.raster((p[i][0] - x0) / cw, (p[i][1] - y0) / chh, (p[i + 1][0] - x0) / cw, (p[i + 1][1] - y0) / chh, w, h, (r, c) => {
          cl[r][c] = ring.tor ? 'inv' : 'invd';
        });
      }
    }

    // lightning, oldest first so the newest flash in a cell wins
    if (this.ltg && this.ltg.length) {
      const vx1 = x0 + w * cw, vy1 = y0 + h * chh;
      const list = this.ltg.filter(f => f.X >= x0 && f.X < vx1 && f.Y >= y0 && f.Y < vy1).sort((a, b) => b.age - a.age);
      for (const f of list) {
        const c = Math.floor((f.X - x0) / cw), r = Math.floor((f.Y - y0) / chh);
        ch[r][c] = '*';
        cl[r][c] = f.age < 5 ? 'ltg' : f.age < 10 ? 'ltg2' : 'ltg3';
      }
    }

    // storm tracks: ':' line with minute labels, the cell itself as 'O' (tap for details)
    const ac = ch.map(row => row.map(() => ''));
    if (this.cells && this.cells.length) {
      const cellAt = (X, Y) => [Math.floor((Y - y0) / chh), Math.floor((X - x0) / cw)];
      const free = (r, c) => r >= 0 && r < h && c >= 0 && c < w && ch[r][c] === ' ' && !cl[r][c];
      for (const s of this.cells) {
        const act = `cell:${s.id}`;
        for (let k = 1; k < s.T.length; k++) {
          const [r1, c1] = cellAt(...s.T[k - 1].XY), [r2, c2] = cellAt(...s.T[k].XY);
          const n = Math.max(Math.abs(r2 - r1), Math.abs(c2 - c1), 1);
          for (let i = 1; i <= n; i++) {
            const r = Math.round(r1 + ((r2 - r1) * i) / n), c = Math.round(c1 + ((c2 - c1) * i) / n);
            if (r >= 0 && r < h && c >= 0 && c < w && (free(r, c) || ch[r][c] === '.' || ch[r][c] === '-' || ch[r][c] === '|' || ch[r][c] === '/' || ch[r][c] === '\\')) {
              ch[r][c] = ':'; cl[r][c] = s.id === this.cellSel ? 'hi' : 'mid'; ac[r][c] = act;
            }
          }
          // minute label beside the tick
          const lab = String(s.T[k].t);
          for (const dc of [1, -lab.length]) {
            if ([...lab].every((_, j) => free(r2, c2 + dc + j))) {
              [...lab].forEach((d, j) => { ch[r2][c2 + dc + j] = d; cl[r2][c2 + dc + j] = 'dim'; ac[r2][c2 + dc + j] = act; });
              break;
            }
          }
        }
        const [r, c] = cellAt(...s.XY);
        if (r >= 0 && r < h && c >= 0 && c < w) {
          ch[r][c] = 'O';
          cl[r][c] = s.id === this.cellSel ? 'inv' : s.big ? 'inv' : 'hi';
          ac[r][c] = act;
          // a wider tap target around the cell
          for (const [dr, dc] of [[0, -1], [0, 1]]) if (r + dr >= 0 && r + dr < h && c + dc >= 0 && c + dc < w && !ac[r + dr][c + dc]) ac[r + dr][c + dc] = act;
        }
      }
    }

    // saved places: inverse label with the name beside it where the cells are clear
    for (const p of this.places) {
      const c = Math.floor((p.X - x0) / cw), r = Math.floor((p.Y - y0) / chh);
      if (r < 0 || r >= h || c < 0 || c >= w) continue;
      ch[r][c] = p.label; cl[r][c] = 'inv';
      const name = p.name.split(',')[0].slice(0, 12);
      let clear = c + 1 + name.length < w;
      for (let i = 0; clear && i <= name.length; i++) if (ch[r][c + 1 + i] !== ' ' || cl[r][c + 1 + i]) clear = false;
      if (clear) for (let i = 0; i < name.length; i++) { ch[r][c + 2 + i] = name[i]; cl[r][c + 2 + i] = 'mid'; }
    }

    // location
    if (this.loc) {
      const c = Math.floor((this.loc[0] - x0) / cw), r = Math.floor((this.loc[1] - y0) / chh);
      if (r >= 0 && r < h && c >= 0 && c < w) { ch[r][c] = 'X'; cl[r][c] = 'inv'; }
    }

    // satellite underlay: shade the background of cells that show no echo color
    if (this.satLayer) {
      const sz = Math.min(z, 7);
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          if (/\b(rc\d|vi\d|vo\d|inv)\b/.test(cl[r][c])) continue;
          const b = this.sample(this.satLayer, sz, x0 + (c + 0.5) * cw, y0 + (r + 0.5) * chh, bright);
          const lv = b > 0.72 ? 3 : b > 0.5 ? 2 : b > 0.3 ? 1 : 0;
          if (lv) cl[r][c] = `${cl[r][c]} sat${lv}`.trim();
        }
      }
    }

    const lines = ch.map((row, r) => {
      const out = [];
      let c = 0;
      while (c < w) {
        const k = cl[r][c], a = ac[r][c];
        let s = '';
        while (c < w && cl[r][c] === k && ac[r][c] === a) s += row[c++];
        out.push(seg(s, k, a));
      }
      return out;
    });
    return { lines, pending: this.pending, blocked: this.blocked, echo };
  }

  // walk a segment in cell space, calling fn(row, col, slopeChar) for each cell it crosses
  raster(ax, ay, bx, by, w, h, fn) {
    if ((ax < 0 && bx < 0) || (ay < 0 && by < 0) || (ax >= w && bx >= w) || (ay >= h && by >= h)) return;
    const dx = bx - ax, dy = by - ay;
    const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * 2) + 1;
    if (steps > 4000) return;
    const sc = slopeChar(dx, dy * this.aspect);
    let last = -1;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const c = Math.floor(ax + dx * t), r = Math.floor(ay + dy * t);
      if (r < 0 || r >= h || c < 0 || c >= w) continue;
      const id = r * w + c;
      if (id === last) continue;
      last = id;
      fn(r, c, sc);
    }
  }
}
