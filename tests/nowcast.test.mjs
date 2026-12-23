// The nowcast: made-up storms with known motion, what gets said about them, and scorekeeping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage, stormGrid } from './helpers.mjs';

fakeLocalStorage();
globalThis.document ??= { createElement: () => ({ getContext: () => null }) };
const C = await app('nowcore');
const MIN = 60e3;
const call = (opts, x, y = 100, now = 0, model = null) => C.outlook(C.analyze(stormGrid(opts)), x, y, now, model);

test('finds the motion, slow and fast', () => {
  for (const [vx, vy] of [[0.4, 0], [-0.3, 0], [0.9, 0]]) {               // 0.9 cells/min: 67 mph
    const f = C.motion(stormGrid({ vx, vy, x0: 100 }));
    const [px] = C.trace(f, 100, 100, 30);
    assert.ok(Math.abs(100 - px - vx * 30) < 4, `${vx} cells/min: moved ${100 - px} in 30 min`);
  }
});

test('rain on the way: time and wording', () => {
  const o = call({}, 84);                                  // edge at about x = 67, 0.4 cells a minute
  assert.ok(!o.wet && o.start, 'a start is called');
  assert.ok(o.start.lo <= 45 && o.start.hi >= 25 && o.start.hi - o.start.lo <= 25, JSON.stringify(o.start));
  assert.match(C.outlookText(o), /^(Heavy r|R)ain in .*min.*, \d+%$/);
  const later = call({}, 84, 100, 10 * MIN);               // the same scan, read 10 minutes later
  const mid = q => (q.start.lo + q.start.hi) / 2;
  assert.ok(Math.abs(mid(o) - mid(later) - 10) <= 5, 'times count from now, not from the scan');
});

test('raining now: when it stops', () => {
  const o = call({}, 58);
  assert.ok(o.wet && o.stop >= 10 && o.stop <= 40, `stop ${o.stop}`);
  assert.match(C.outlookText(o), /rain now.*stopping in ~\d+ min/i);
});

test('dry and nothing coming, even with old echo behind it', () => {
  assert.match(C.outlookText(call({}, 20)), /^No rain expected in the next/);
  const empty = stormGrid({ strength: () => 0 });
  assert.match(C.outlookText(C.outlook(C.analyze(empty), 100, 100, 0)), /^No rain/);
});

test('strengthening and weakening', () => {
  assert.equal(call({ strength: m => 34 - m * 0.45 }, 84).trend, 'down');
  assert.equal(call({ strength: m => 36 + m * 0.45 }, 76).trend, 'up');
  assert.equal(call({}, 76).trend, null);
});

test('the model takes over late, not early', () => {
  const steps = mm => Array.from({ length: 12 }, (_, i) => ({ t: (i - 1) * 15 * MIN, mm: mm(i) }));
  const empty = C.analyze(stormGrid({ strength: () => 0 }));
  const o = C.outlook(empty, 100, 100, 0, steps(i => (i >= 7 ? 2 : 0)));       // model rain from 90 min on
  assert.ok(o.start && o.start.lo >= 85, 'late model rain is mentioned');
  assert.match(C.outlookText(o), /^Rain possible in about/);
  const now = C.outlook(empty, 100, 100, 0, steps(i => (i <= 2 ? 2 : 0)));     // model rain now, radar clear
  assert.ok(!now.wet && !now.start, 'clear radar beats the model for the next 30 minutes');
});

test('the old method still runs, for comparison', async () => {
  const { legacy, legacyCall } = await app('nowold');
  const r = legacyCall(legacy(stormGrid({})), 76, 100, 2);
  assert.ok(!r.wet && r.rainAt >= 10 && r.rainAt <= 30, JSON.stringify(r));
});

test('replay scores a steady storm well and a fast one better than before', async () => {
  const { scoreFrames } = await app('nowcast');
  const run = opts => { const it = scoreFrames(stormGrid({ frames: 32, from: -30, ...opts }), 0); let r; while (!(r = it.next()).done); return r.value; };
  const steady = run({ x0: 40 });
  assert.equal(steady.starts, 5);
  assert.ok(steady.new[1] >= 70, JSON.stringify(steady));
  const fast = run({ vx: 1, x0: 30, n: 220 });              // 75 mph: past what the old search could follow
  assert.ok(fast.new[0] > fast.old[0] + 15, JSON.stringify(fast));
});

test('scorekeeping: right, wrong, missed, unreadable', async () => {
  fakeLocalStorage();
  const S = await app('nowscore');
  const T = 1e12, dry = { wet: false, steps: [] };
  const say = (lo, hi) => ({ ...dry, start: { lo, hi, p: 0.7 }, old: { wet: false, rainAt: 10 } });
  S.note(say(15, 25), 30.5, -97.8, T);
  S.note(say(10, 20), 30.5, -97.8, T + 5 * MIN);                              // the same rain, not a second call
  assert.equal(S.summary('new').open, 1);
  const scansBetween = async (a, b) => { const out = []; for (let t = Math.ceil(a / (5 * MIN)) * 5 * MIN; t <= b; t += 5 * MIN) out.push({ t }); return out; };
  assert.equal(await S.settle({ scansBetween, wasWet: async () => true }, T + 20 * MIN), 0, 'too early to judge');
  await S.settle({ scansBetween, wasWet: async () => null }, T + 90 * MIN);
  assert.equal(S.summary('new').calls, 0, 'unreadable radar decides nothing');
  await S.settle({ scansBetween, wasWet: async s => s.t >= T + 26 * MIN }, T + 90 * MIN);
  let q = S.summary('new');
  assert.deepEqual([q.calls, q.right, q.missed], [1, 1, 0]);
  assert.ok(q.err <= 11, `err ${q.err}`);
  S.note(say(15, 25), 30.5, -97.8, T + 200 * MIN);
  await S.settle({ scansBetween, wasWet: async () => false }, T + 300 * MIN);
  q = S.summary('new');
  assert.deepEqual([q.calls, q.right], [2, 1], 'no rain came: wrong');
  S.note({ ...dry, start: null }, 30.5, -97.8, T + 400 * MIN);
  S.note({ wet: true, steps: [] }, 30.5, -97.8, T + 405 * MIN);
  assert.equal(S.summary('new').missed, 1);
  S.note({ ...dry, start: null }, 30.5, -97.8, T + 500 * MIN);
  S.note({ wet: true, steps: [] }, 30.5, -97.8, T + 560 * MIN);
  assert.equal(S.summary('new').missed, 1, 'rain while EET was closed is not a miss');
  assert.match(S.scoreText('new'), /^50% right \(1 of 2\)/);
});

test('the clock follows the rain over the location, not only the station', async () => {
  const { localSky } = await app('clockscene');
  const now = 1e12, obs = (textDescription, min = 5, c = 17) => ({ p: { textDescription, timestamp: new Date(now - min * MIN).toISOString(), temperature: { value: c } } });
  const radar = (p, x = {}) => ({ at: now, wet: p >= 0.5, steps: [{ m: 0, p }, { m: 5, p }], start: null, heavyNow: false, heavyAt: null, ...x });
  const sky = (o, r, ltg) => { const q = localSky({ obs: o, outlook: r, ltg }, now); return [q.wx, q.heavy, q.text]; };
  assert.deepEqual(sky(obs(''), radar(0.9)), ['rain', false, 'Rain'], 'station blank, raining on radar');
  assert.deepEqual(sky(obs('Cloudy'), radar(0.9, { heavyNow: true })), ['rain', true, 'Heavy Rain']);
  assert.deepEqual(sky(obs(''), radar(0.2, { start: { lo: 0, hi: 5, p: 0.8 } })), ['rain', false, 'Rain'], 'starting now');
  assert.equal(sky(obs(''), radar(0.9), { nearest: { mi: 4 } })[0], 'storm');
  assert.equal(sky(obs('', 5, -2), radar(0.9))[0], 'snow');
  assert.equal(sky(obs('Rain', 50), radar(0))[0], null, 'old station rain, clear radar');
  assert.equal(sky(obs('Light Drizzle', 5), radar(0))[0], 'rain', 'fresh drizzle that radar misses stays');
  assert.equal(sky(obs(''), { ...radar(0.9), at: now - 20 * MIN })[0], null, 'old radar is not used');
  assert.equal(sky(obs('Rain'), null)[0], 'rain');
  assert.equal(localSky({}, now).wx, null);
});
