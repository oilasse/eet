// Holidays on the clock: a greeting, small decorations in the sky window and a few log lines.
// Works on wall time (util.wallClock): local date and time packed as if it were UTC, so dates
// follow the location's own midnight.

const DAY = 86400e3, MIN = 60e3;
const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return [Math.floor(n / 31), (n % 31) + 1];
}
const thanksgiving = y => [11, 22 + ((11 - new Date(Date.UTC(y, 10, 1)).getUTCDay()) % 7)];

// id, name, greeting, date
export const HOLIDAYS = [
  ['newyear', 'New Year\'s Day', 'HAPPY NEW YEAR', () => [1, 1]],
  ['valentine', 'Valentine\'s Day', 'HAPPY VALENTINE\'S DAY', () => [2, 14]],
  ['stpat', 'St. Patrick\'s Day', 'HAPPY ST. PATRICK\'S DAY', () => [3, 17]],
  ['easter', 'Easter', 'HAPPY EASTER', easter],
  ['july4', '4th of July', 'HAPPY 4TH OF JULY', () => [7, 4]],
  ['halloween', 'Halloween', 'HAPPY HALLOWEEN', () => [10, 31]],
  ['thanksgiving', 'Thanksgiving', 'HAPPY THANKSGIVING', thanksgiving],
  ['xmaseve', 'Christmas Eve', 'CHRISTMAS EVE', () => [12, 24]],
  ['xmas', 'Christmas', 'MERRY CHRISTMAS', () => [12, 25]],
  ['nye', 'New Year\'s Eve', 'NEW YEAR\'S EVE', () => [12, 31]],
].map(([id, name, greet, date]) => ({ id, name, greet, date }));

const all = custom => [...custom.map(c => ({ id: 'own', name: c.name, greet: c.name.toUpperCase(), date: () => [c.m, c.d] })), ...HOLIDAYS];
const dayOf = (h, y) => { const [m, d] = h.date(y); return Date.UTC(y, m - 1, d); };

// The holiday at wall time `wall`, or null. The user's own dates win over the built-in ones.
export function holidayAt(wall, custom = []) {
  const t = new Date(wall), y = t.getUTCFullYear(), day = Math.floor(wall / DAY) * DAY;
  const h = all(custom).find(q => dayOf(q, y) === day && new Date(day).getUTCDate() === q.date(y)[1]);
  if (!h) return null;
  const res = { id: h.id, name: h.name, greet: h.greet, hour: t.getUTCHours() + t.getUTCMinutes() / 60, wall };
  if (h.id === 'nye' && wall >= day + 23 * 3600e3) {
    const s = Math.ceil((day + DAY - wall) / 1000);
    res.greet = `NEW YEAR IN ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  return res;
}

// Milliseconds until the new year: on New Year's Eve, and negative for three hours after. Else null.
export function newYearIn(wall) {
  const t = new Date(wall), y = t.getUTCFullYear(), m = t.getUTCMonth(), d = t.getUTCDate();
  if (m === 11 && d === 31) return Date.UTC(y + 1, 0, 1) - wall;
  if (m === 0 && d === 1 && t.getUTCHours() < 3) return Date.UTC(y, 0, 1) - wall;
  return null;
}

// The next one after today: {name, days}
export function nextHoliday(wall, custom = []) {
  const day = Math.floor(wall / DAY) * DAY, y = new Date(wall).getUTCFullYear();
  let best = null;
  for (const h of all(custom)) for (const yy of [y, y + 1]) {
    const days = Math.round((dayOf(h, yy) - day) / DAY);
    if (days > 0 && (!best || days < best.days)) best = { name: h.name, days };
  }
  return best;
}

// "3/14 Pi Day" -> {m, d, name} or {error}
export function parseHoliday(arg) {
  const m = /^(\d{1,2})[/-](\d{1,2})\s+(.+)$/.exec(String(arg || '').trim());
  if (!m) return { error: 'Usage: HOLIDAY ADD 3/14 Pi Day' };
  const mo = +m[1], d = +m[2], t = new Date(Date.UTC(2028, mo - 1, d));
  if (mo < 1 || mo > 12 || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return { error: 'No such date' };
  return { m: mo, d, name: m[3].replace(/[^\x20-\x7e]/g, '').trim().slice(0, 30) || 'Holiday' };
}

// What HOLIDAY TEST shows: the wall time to pretend it is, or null if the name is unknown.
export function previewStart(name, wall, custom = []) {
  const key = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const q = key(name), y = new Date(wall).getUTCFullYear();
  if (!q) return null;
  const list = all(custom), alias = { newyears: 'newyear', newyearsday: 'newyear', newyearseve: 'nye', stpatricks: 'stpat', julyfourth: 'july4', fourthofjuly: 'july4', christmas: 'xmas' };
  const h = list.find(x => key(x.name) === q) || list.find(x => x.id === (alias[q] || q)) || list.find(x => key(x.name).startsWith(q));
  if (!h) return null;
  const day = dayOf(h, y);
  if (h.id === 'nye') return day + DAY - 30e3;            // the last half minute, then midnight
  if (h.id === 'newyear') return day + 5 * MIN;
  return day + 21 * 3600e3;
}

// Extra entries for the clock log
export function logLines(h, next) {
  const out = [`DATE ${h.name}`];
  if (next) out.push(`NEXT ${next.name} in ${next.days} day${next.days === 1 ? '' : 's'}`);
  if (h.id === 'xmaseve' || h.id === 'xmas') out.push('LIGHTS on', 'TREE lit');
  if (sleighUp(h) && h.id === 'xmaseve') out.push('SLEIGH airborne, heading E');
  if (h.id === 'july4') out.push('FIREWORKS after dark');
  if (h.id === 'halloween') out.push('PUMPKIN lit');
  if (h.id === 'thanksgiving') out.push('LEAVES falling');
  return out;
}

const sleighUp = h => (h.id === 'xmaseve' && h.hour >= 18) || (h.id === 'xmas' && h.hour < 6);
export const lightsOn = h => !!h && (h.id === 'xmaseve' || h.id === 'xmas');
// Bulb at position i of a light string: {ch, on}, or null for bare wire
export function bulb(i, now) {
  if (i % 3 !== 1) return null;
  const on = (Math.floor(i / 3) + Math.floor(now / 1200)) % 3 !== 0;
  return { ch: on ? '*' : 'o', on };
}

// ------------------------------------------------------------------ drawing
const TREE = ['    *    ', '   /o\\   ', '  /.*o\\  ', ' /o.*.o\\ ', '   |_|   '];
const TREE_S = ['  *  ', ' /o\\ ', '/*.o\\'];
const SLEIGH = '\\__o/--~Y~Y';
const PUMPKIN = ['   ,   ', ' .-"-. ', '( ^ ^ )', " '-w-' "];
const MOON = [' .@@@@. ', '@@@@@@@@', "'@@@@@@'", "  '@@'  "];

function faller(put, w, skyH, t, n, chars, v, cls) {
  for (let i = 0; i < n; i++) {
    const y = Math.floor((hash(i) * skyH + t * v * (0.7 + hash(i * 4.1) * 0.6)) % skyH);
    const x = Math.floor((((hash(i * 2.7) * w + Math.sin(t * 0.7 + i) * 2) % w) + w) % w);
    put(y, x, chars[i % chars.length], cls[i % cls.length]);
  }
}

const SHELL = 4.5;                       // seconds from one launch to the next in a slot; it bursts at a quarter
export const fireworksShown = { at: 0, w: 0 };
// Launches and bursts between t0 and t1 (s), for the sounds: [{t, kind, key, pan, r}]
export function fireworkEvents(w, t0, t1) {
  const n = w >= 30 ? 3 : 2, out = [];
  for (let s = 0; s < n; s++) {
    const off = s * (SHELL / n);
    for (let c = Math.floor((t0 + off) / SHELL); c <= Math.floor((t1 + off) / SHELL); c++) {
      const k = c * 7 + s;
      for (const [kind, f] of [['launch', 0], ['burst', 0.25]]) {
        const t = (c + f) * SHELL - off;
        if (t > t0 && t <= t1) out.push({ t, kind, key: `${kind}${k}`, pan: hash(k * 3.7) * 2 - 1, r: hash(k * 8.3) });
      }
    }
  }
  return out.sort((a, b) => a.t - b.t);
}
export function fireworks(put, w, skyH, t) {
  fireworksShown.at = Date.now(); fireworksShown.w = w;
  const n = w >= 30 ? 3 : 2, len = SHELL;
  for (let s = 0; s < n; s++) {
    const tt = t + s * (len / n), k = Math.floor(tt / len) * 7 + s, f = (tt % len) / len;
    const x = Math.round(3 + hash(k * 3.7) * (w - 7)), top = Math.round(1 + hash(k * 5.9) * Math.max(0, skyH * 0.45 - 1));
    if (f < 0.25) { put(Math.round(skyH - 1 - (f / 0.25) * (skyH - 1 - top)), x, '|', 'mid'); continue; }
    const age = (f - 0.25) / 0.75, R = Math.min(5, skyH * 0.55) * Math.sqrt(Math.min(1, age * 1.6));
    if (age > 0.9) continue;
    if (age < 0.12) put(top, x, '@', 'hi');
    for (let a = 0; a < 12; a++) {
      const an = (a / 12) * 2 * Math.PI;
      for (const [q, ch] of [[1, age < 0.45 ? '*' : '.'], [0.55, age < 0.45 ? '+' : ' ']]) {
        put(Math.round(top + Math.sin(an) * R * q + age * age * 1.5), Math.round(x + Math.cos(an) * R * q * 2), ch, age < 0.55 ? 'hi' : 'dim');
      }
    }
  }
}

// Behind the clouds: Halloween's big moon. Returns true when it replaces the real one.
export function drawBehind(put, { w, h, fest, dark }) {
  if (fest?.id !== 'halloween' || !dark || h < 6 || w < 16) return false;
  MOON.forEach((s, i) => put(i + (h > 7 ? 1 : 0), w - 10, s, i % 2 ? 'hi' : 'mid'));
  return true;
}

// In front of the sky. `solid` also writes spaces, so weather doesn't show through objects.
export function decorate(put, solid, { w, h, now, fest, dark }) {
  const t = now / 1000, skyH = h - 1, id = fest.id;
  const stand = (art, x, cls) => art.forEach((row, i) => {
    const a = row.search(/\S/), b = row.trimEnd();
    solid(skyH - art.length + i, x + a, b.slice(a), cls);
  });
  if (id === 'xmaseve' || id === 'xmas') {
    if (sleighUp(fest)) {                                    // across every minute and a half
      const x = Math.floor((t % 90) * 2.5) - SLEIGH.length;
      if (x < w) solid(1 + Math.round(Math.sin(x / 6) * 0.6 + 0.4), x, SLEIGH, 'hi');
    }
    const art = skyH >= 6 ? TREE : TREE_S, x = w >= 30 ? w - art[0].length - 2 : Math.max(0, w - art[0].length - 1);
    stand(art, x, 'mid');
    art.forEach((row, i) => [...row].forEach((ch, c) => {    // star and ornaments
      if (ch === '*' && !i) put(skyH - art.length, x + c, Math.floor(t / 1.5) % 2 ? '*' : '+', 'hi');
      else if ('o*.'.includes(ch) && hash(c * 3 + i * 17 + Math.floor(t / 1.8)) > 0.5) put(skyH - art.length + i, x + c, ch === '.' ? 'o' : ch, 'hi');
    }));
  } else if (id === 'newyear') {
    if (fest.hour < 0.5) fireworks(put, w, skyH, t);
    else faller(put, w, skyH, t, Math.round(w * 0.2), ['.', '*', '+', "'"], 0.8, ['mid', 'hi', 'dim']);
  } else if (id === 'july4') {
    if (dark) fireworks(put, w, skyH, t);
  } else if (id === 'valentine') {
    for (let i = 0; i < Math.max(3, Math.round(w / 7)); i++) {
      const y = skyH - 1 - Math.floor((hash(i) * skyH + t * (0.3 + hash(i * 4.1) * 0.3)) % skyH);
      put(y, Math.round(hash(i * 2.7) * (w - 3) + Math.sin(t * 0.5 + i) * 1.4), '<3', i % 3 ? 'mid' : 'hi');
    }
  } else if (id === 'stpat') {
    for (let x = 1, i = 0; x < w - 3; x += 5 + Math.floor(hash(i * 3.3) * 4), i++) stand([' o ', 'o8o', ' | '], x, i % 2 ? 'mid' : 'hi');
  } else if (id === 'easter') {
    for (let x = 0; x < w; x++) if (hash(x * 1.9) > 0.45) put(skyH - 1, x, hash(x) > 0.5 ? ',' : '"', 'dim');
    ['(~)', '(=)', '(:)', '(%)'].forEach((s, i) => { const x = Math.round((w * (i + 0.5)) / 4) - 1; solid(skyH - 1, x, s, i % 2 ? 'hi' : 'mid'); });
  } else if (id === 'halloween') {
    if (dark) {
      for (let i = 0; i < 3; i++) {
        const x = Math.floor((t * (1.6 + i * 0.5) + hash(i * 9) * w * 2) % (w + 8)) - 4;
        put(1 + Math.round(hash(i * 5) * (skyH * 0.4) + Math.sin(t * 1.3 + i * 2) * 0.8), x, Math.floor(t * 2 + i) % 2 ? '^v^' : '-v-', 'mid');
      }
    }
    if (skyH >= 5) {
      stand(PUMPKIN, 1, 'mid');
      if (dark && hash(Math.floor(t * 2)) > 0.15) { put(skyH - 2, 3, '^', 'hi'); put(skyH - 2, 5, '^', 'hi'); put(skyH - 1, 4, 'w', 'hi'); }
    }
  } else if (id === 'thanksgiving') {
    faller(put, w, skyH, t, Math.round(w * 0.22), ['&', '%', '~', ','], 0.55, ['mid', '', 'hi']);
  } else {
    faller(put, w, skyH, t, Math.round(w * 0.25), ['.', '*', '+', "'", 'o'], 0.8, ['mid', 'hi', 'dim']);
  }
}
