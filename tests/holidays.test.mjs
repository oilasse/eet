// Holidays: dates, the New Year countdown, the user's own dates, previews and the drawings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage } from './helpers.mjs';

fakeLocalStorage();
const H = await app('holidays');
const at = (y, m, d, h = 12, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s);
const id = (...a) => H.holidayAt(at(...a))?.id ?? null;

test('fixed and moving dates', () => {
  assert.deepEqual([id(2026, 12, 24), id(2026, 12, 25), id(2026, 12, 26), id(2027, 1, 1)], ['xmaseve', 'xmas', null, 'newyear']);
  for (const [y, m, d] of [[2026, 4, 5], [2027, 3, 28], [2028, 4, 16], [2029, 4, 1], [2030, 4, 21]]) assert.equal(id(y, m, d), 'easter', `Easter ${y}`);
  for (const [y, d] of [[2026, 26], [2027, 25], [2028, 23], [2029, 22], [2030, 28]]) assert.equal(id(y, 11, d), 'thanksgiving', `Thanksgiving ${y}`);
  assert.deepEqual(H.nextHoliday(at(2026, 12, 25)), { name: "New Year's Eve", days: 6 });
});

test('New Year countdown and the turn of the year', () => {
  assert.equal(H.holidayAt(at(2026, 12, 31, 22, 59)).greet, "NEW YEAR'S EVE");
  assert.equal(H.holidayAt(at(2026, 12, 31, 23, 0)).greet, 'NEW YEAR IN 60:00');
  assert.equal(H.holidayAt(at(2026, 12, 31, 23, 59, 50)).greet, 'NEW YEAR IN 0:10');
  assert.equal(H.holidayAt(at(2027, 1, 1, 0)).greet, 'HAPPY NEW YEAR');
});

test('own dates', () => {
  const own = [H.parseHoliday('3/14 Pi Day'), H.parseHoliday('2/29 Leap Day'), H.parseHoliday('12/25 My Birthday')];
  assert.deepEqual(own[0], { m: 3, d: 14, name: 'Pi Day' });
  assert.equal(H.holidayAt(at(2027, 3, 14), own).greet, 'PI DAY');
  assert.equal(H.holidayAt(at(2027, 12, 25), own).name, 'My Birthday', 'wins over a built-in one');
  assert.equal(H.holidayAt(at(2028, 2, 29), own).name, 'Leap Day');
  assert.equal(H.holidayAt(at(2027, 3, 1), own), null, 'February 29 does not slide into March');
  for (const bad of ['2/30 nope', '13/1 nope', 'someday', '3/14']) assert.ok(H.parseHoliday(bad).error, bad);
});

test('previews by name', () => {
  for (const [q, want] of [['HALLOWEEN', 'halloween'], ['Christmas', 'xmas'], ['christmas eve', 'xmaseve'], ['NEW YEARS EVE', 'nye'], ["New Year's Day", 'newyear'], ['july 4', 'july4'], ['4TH', 'july4'], ['st patricks', 'stpat'], ['valentines', 'valentine']]) {
    assert.equal(H.holidayAt(H.previewStart(q, at(2026, 6, 1)))?.id, want, q);
  }
  assert.equal(H.previewStart('blah', at(2026, 6, 1)), null);
  assert.equal(H.previewStart('', at(2026, 6, 1)), null);
});

test('the date follows the location, not the device', async () => {
  const U = await app('util');
  U.setTimeZone('Pacific/Auckland');
  assert.equal(H.holidayAt(U.wallClock(Date.UTC(2026, 11, 24, 12)))?.id, 'xmas');
  U.setTimeZone('America/Chicago');
  assert.equal(H.holidayAt(U.wallClock(Date.UTC(2026, 11, 25, 5)))?.id, 'xmaseve');
});

test('every scene draws in small and tall windows, in any weather, in plain ASCII', async () => {
  const { skyScene } = await app('clockscene');
  const own = [H.parseHoliday('3/14 Pi Day')];
  const names = [...H.HOLIDAYS.map(h => h.name), 'Pi Day'];
  for (const name of names) for (const [w, h] of [[36, 4], [36, 7], [16, 18], [50, 12], [8, 3]]) for (const wx of [null, 'rain', 'snow']) for (let k = 0; k < 40; k++) {
    const wall = H.previewStart(name, at(2026, 6, 1), own) + k * 1700, now = 1.7e12 + k * 1700;
    const fest = { ...H.holidayAt(wall, own), preview: true };
    const rows = skyScene({ w, h, now, night: false, sun: { rise: now - 5e7, set: now - 1e7 }, sky: { cover: k % 5, wx, heavy: true }, windFrom: 200, windMph: 12, fest });
    assert.equal(rows.length, h);
    for (const r of rows) { const s = r.map(x => x.t).join(''); assert.equal(s.length, w, name); assert.match(s, /^[\x20-\x7e]*$/, name); }
    if (process.env.ART && !wx && k === 12 && (h === 7 || h === 18)) console.log(`${name}\n${rows.map(r => `|${r.map(x => x.t).join('')}|`).join('\n')}`);
  }
});

test('firework sounds match the picture', () => {
  for (const w of [50, 16]) {
    const ev = H.fireworkEvents(w, 1000, 1045), b = ev.filter(e => e.kind === 'burst');
    assert.equal(b.length, w >= 30 ? 30 : 20);
    assert.equal(new Set(ev.map(e => e.key)).size, ev.length);
    for (const e of b) {                                   // the flash appears at the burst, not before
      const flash = t => { let n = 0; H.fireworks((r, c, s) => { if (s === '@') n++; }, w, 12, t); return n; };
      assert.ok(flash(e.t + 0.05) > flash(e.t - 0.05), `burst at ${e.t}`);
    }
  }
});
