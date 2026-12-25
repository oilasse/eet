// The clock's sky window: a small ASCII view of the sky at the location, driven by real data.
// Sun or moon on its arc (real time of day, real moon phase), stars on clear nights, clouds
// by observed cover drifting with the wind, falling rain or snow, fog banks, and a lightning
// flash when lightning is within 30 miles. Returns an array of rows of {t, c} segments.

import { seg } from './text.js?v=202612250415';
import { decorate, drawBehind } from './holidays.js?v=202612250415';

const SYNODIC = 29.530588853;
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const DAY = 86400e3;

// 0 new .. 0.5 full .. 1 new
export function moonPhase(ms = Date.now()) {
  const d = (ms - NEW_MOON) / DAY;
  return ((d % SYNODIC) + SYNODIC) % SYNODIC / SYNODIC;
}
export function moonName(p) {
  const n = ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'];
  return n[Math.round(p * 8) % 8];
}
export const moonLit = p => Math.round(((1 - Math.cos(p * 2 * Math.PI)) / 2) * 100);

// Cloud cover 0..4 and weather from an NWS observation
export function skyFromObs(p) {
  if (!p) return { cover: 1, wx: null, heavy: false };
  const order = { SKC: 0, CLR: 0, FEW: 1, SCT: 2, BKN: 3, OVC: 4, VV: 4 };
  let cover = -1;
  for (const l of p.cloudLayers || []) cover = Math.max(cover, order[l.amount] ?? -1);
  const t = String(p.textDescription || '');
  if (cover < 0) {
    cover = /overcast|^cloudy/i.test(t) ? 4 : /mostly cloudy/i.test(t) ? 3 : /partly/i.test(t) ? 2 : /mostly (clear|sunny)/i.test(t) ? 1 : /clear|sunny|fair/i.test(t) ? 0 : 2;
  }
  const pw = (p.presentWeather || []).map(x => `${x.intensity || ''} ${x.weather || ''}`).join(' ') + ' ' + t;
  let wx = null;
  if (/snow|flurr/i.test(pw)) wx = 'snow';
  else if (/thunder/i.test(pw)) wx = 'storm';
  else if (/rain|drizzle|shower/i.test(pw)) wx = 'rain';
  else if (/fog|mist|haze|smoke/i.test(pw)) wx = 'fog';
  return { cover, wx, heavy: /heavy/i.test(pw) || wx === 'storm' };
}

// The sky at the location itself. The station can be miles away, an hour old or not report the
// sky at all, so radar over the location decides whether it is raining. `text` is a short
// description: the station's own words unless radar disagrees with them or they are blank.
export function localSky(state, now = Date.now()) {
  const p = state.obs?.p, o = state.outlook, sky = skyFromObs(p), said = p?.textDescription || '';
  const obsWet = sky.wx === 'rain' || sky.wx === 'storm';
  const res = { ...sky, text: said };
  if (!o?.steps?.length || now - o.at > 12 * 60e3) return res;
  if (o.wet || (o.start && o.start.hi <= 5 && o.start.p >= 0.5)) {
    const mi = state.ltg?.nearest?.mi, thunder = mi != null && mi <= 10;
    const cold = sky.wx === 'snow' || (p?.temperature?.value != null && p.temperature.value <= 0);
    res.wx = cold ? 'snow' : thunder ? 'storm' : 'rain';
    res.heavy = !!(o.heavyNow || (!o.wet && o.heavyAt != null && o.heavyAt <= 5));
    res.cover = 4;
    if (!obsWet && sky.wx !== 'snow') res.text = cold ? 'Snow' : thunder ? 'Thunderstorm' : res.heavy ? 'Heavy Rain' : 'Rain';
  } else if (obsWet && Math.max(...o.steps.slice(0, 2).map(q => q.p)) < 0.1 && now - Date.parse(p.timestamp) > 20 * 60e3) {
    res.wx = null; res.heavy = false; res.cover = Math.max(3, sky.cover); res.text = 'Cloudy';      // it has moved on
  }
  return res;
}

// small deterministic noise
const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const CLOUDS = [
  ['   .--.    ', ' .(    ).  ', '(___.__)__)'],
  ['  .-.   ', ' (   ). ', '(___(__)'],
  ['    .--.  ', ' .-(    ) ', '(___.__)_)'],
  [' .-~~-.  ', '(  ~~  ) ', ' `-..-`  '],
];

// opts: {w, h, now, sun:{rise,set}, sky:{cover, wx, heavy}, windFrom (deg|null), windMph,
//        ltgNear (bool), night (bool, dim+slow)}
export function skyScene(o) {
  const { w, h } = o;
  const ch = Array.from({ length: h }, () => new Array(w).fill(' '));
  const cl = Array.from({ length: h }, () => new Array(w).fill(''));
  const put = (r, c, s, k) => {
    for (let i = 0; i < s.length; i++) {
      const x = c + i;
      if (r < 0 || r >= h || x < 0 || x >= w || s[i] === ' ') continue;
      ch[r][x] = s[i]; cl[r][x] = k;
    }
  };
  const solid = (r, c, s, k) => {
    for (let i = 0; i < s.length; i++) if (r >= 0 && r < h && c + i >= 0 && c + i < w) { ch[r][c + i] = s[i]; cl[r][c + i] = k; }
  };
  const t = o.now / 1000 * (o.night ? 0.4 : 1);
  const ground = h - 1;
  const skyH = ground;                                  // rows above the ground line
  const rise = o.sun?.rise, set = o.sun?.set;
  const sunUp = rise && set ? o.now > rise && o.now < set : o.sun?.polar === 'day';

  const fest = o.fest && { w, h, now: o.now, fest: o.fest, dark: !sunUp || !!o.fest.preview };

  // stars on clear-ish nights
  if (!sunUp && o.sky.cover <= 2) {
    const n = Math.round(w * skyH * 0.035);
    for (let i = 0; i < n; i++) {
      const r = Math.floor(hash(i * 3.1) * (skyH - 1)), c = Math.floor(hash(i * 7.7) * w);
      const tw = hash(i + Math.floor(t / 2.5));
      put(r, c, tw > 0.85 ? '*' : tw > 0.5 ? '+' : '.', tw > 0.85 ? 'hi' : 'dim');
    }
  }

  // sun or moon on an arc across the window
  const arc = f => {
    const x = Math.round(f * (w - 6));
    const y = Math.round((1 - Math.sin(Math.PI * f)) * Math.max(1, skyH - 4));
    return [y, x];
  };
  // the sun's path for the day, dotted, under everything else
  if (rise && set && w >= 14) {
    for (let cx = 2; cx <= w - 4; cx += 2) {
      const f = (cx - 2) / Math.max(1, w - 6);
      const [y] = arc(f);
      put(y + 1, cx, '.', sunUp ? 'dim' : 'dim');
    }
  }
  if (sunUp && rise && set) {
    const [y, x] = arc((o.now - rise) / (set - rise));
    put(y, x, ' \\|/ ', 'mid');
    put(y + 1, x, '-(O)-', 'hi');
    put(y + 2, x, ' /|\\ ', 'mid');
  } else if (!(fest && drawBehind(put, fest))) {
    // moon transits near noon at new moon and near midnight at full; up about 12.4 hours
    const ph = moonPhase(o.now);
    const noon = rise && set ? (rise + set) / 2 : o.now;
    let transit = noon + ph * 24.84 * 3600e3;
    while (transit - o.now > 12.42 * 3600e3) transit -= 24.84 * 3600e3;
    while (o.now - transit > 12.42 * 3600e3) transit += 24.84 * 3600e3;
    const f = (o.now - (transit - 6.21 * 3600e3)) / (12.42 * 3600e3);
    if (f > 0 && f < 1 && ph > 0.03 && ph < 0.97) {
      const [y, x] = arc(f);
      // 2 x 4 disk; the lit side follows the phase
      const lit = (1 - Math.cos(ph * 2 * Math.PI)) / 2;
      const cells = [[0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [1, 3]];
      for (const [r, c] of cells) {
        const fx = (c + 0.5) / 4;                      // 0 left .. 1 right
        const on = ph < 0.5 ? fx > 1 - lit : fx < lit; // waxing: lit on the right
        put(y + r, x + 1 + c, on ? '@' : '.', on ? 'hi' : 'dim');
      }
    }
  }

  // clouds by cover, drifting with the wind
  const nClouds = [0, 1, 2, 3, 5][o.sky.cover] || 0;
  const toward = o.windFrom == null ? 90 : (o.windFrom + 180) % 360;
  const dir = Math.sin(toward * Math.PI / 180) >= 0 ? 1 : -1;
  const speed = 0.25 + Math.min(30, o.windMph || 5) / 12;          // cells per second
  for (let i = 0; i < nClouds; i++) {
    const art = CLOUDS[i % CLOUDS.length];
    const span = w + art[0].length;
    const x0 = hash(i * 5.3) * span;
    let x = ((x0 + dir * speed * t * (0.7 + hash(i) * 0.6)) % span + span) % span - art[0].length;
    const y = Math.min(skyH - 3, Math.floor(hash(i * 9.1) * Math.max(1, skyH - 4)));
    art.forEach((row, k) => put(y + k, Math.round(x), row, o.sky.cover >= 3 ? 'mid' : ''));
  }
  if (o.sky.cover === 4) for (let c = 0; c < w; c++) if (ch[0][c] === ' ') put(0, c, (c + Math.floor(t)) % 3 ? '~' : '-', 'dim');

  // precipitation
  if (o.sky.wx === 'rain' || o.sky.wx === 'storm') {
    const n = Math.round(w * (o.sky.heavy ? 0.5 : 0.25));
    const slant = dir * Math.min(1, (o.windMph || 0) / 25);
    for (let i = 0; i < n; i++) {
      const c0 = hash(i * 2.7) * w, v = 6 + hash(i * 4.1) * 4;
      const y = Math.floor(((hash(i) * skyH + t * v) % skyH));
      const c = Math.floor(((c0 + slant * y) % w + w) % w);
      put(y + 1, c, o.sky.heavy ? (slant > 0.3 ? '/' : slant < -0.3 ? '\\' : '|') : "'", 'mid');
    }
  } else if (o.sky.wx === 'snow') {
    const n = Math.round(w * 0.3);
    for (let i = 0; i < n; i++) {
      const v = 1.2 + hash(i * 4.1);
      const y = Math.floor(((hash(i) * skyH + t * v) % skyH));
      const c = Math.floor(((hash(i * 2.7) * w + Math.sin(t * 0.8 + i) * 1.5 + dir * t * 0.3) % w + w) % w);
      put(y + 1, c, i % 3 ? '*' : '.', 'hi');
    }
  } else if (o.sky.wx === 'fog') {
    for (let r = Math.max(0, skyH - 3); r < skyH; r++) {
      for (let c = 0; c < w; c++) if (ch[r][c] === ' ' && hash(c * 1.3 + r + Math.floor(t / 3)) > 0.35) put(r, c, '~', 'dim');
    }
  }

  if (fest) decorate(put, solid, fest);

  // lightning: a bolt now and then when lightning is near
  const cycle = 9;
  const k = Math.floor(t / cycle);
  if (o.ltgNear && (t % cycle) < 0.45 && hash(k) > 0.3) {
    let c = 3 + Math.floor(hash(k * 3.3) * (w - 6));
    for (let r = 1; r < ground; r++) {
      const step = hash(k * 13 + r) > 0.5 ? 1 : -1;
      put(r, c, step > 0 ? '\\' : '/', 'ltg');
      c += step;
    }
  }

  // ground
  for (let c = 0; c < w; c++) put(ground, c, hash(c * 0.7) > 0.86 ? (hash(c) > 0.5 ? '^' : '.') : '_', 'dim');
  // rise and set times at the ends of the path, day length change in the middle
  if (o.arc && w >= 14) {
    const { left, right, mid } = o.arc;
    const lab = (c, t) => { for (let i = 0; i < t.length; i++) { const x = c + i; if (x >= 0 && x < w) { ch[ground][x] = t[i]; cl[ground][x] = sunUp ? 'mid' : 'dim'; } } };
    if (left) lab(0, left);
    if (right) lab(w - right.length, right);
    if (mid && (left || '').length + (right || '').length + mid.length + 4 <= w) lab(Math.floor((w - mid.length) / 2), mid);
  }

  return ch.map((row, r) => {
    const out = [];
    let c = 0;
    while (c < w) {
      const kk = cl[r][c];
      let s = '';
      while (c < w && cl[r][c] === kk) s += row[c++];
      out.push(seg(s, kk));
    }
    return out;
  });
}
