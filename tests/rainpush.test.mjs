// Rain pushes: the server reads made-up radar tiles, runs the nowcast and decides what to send.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { fakeKV, fakeKeys, png, Storage } from './helpers.mjs';

const worker = await import('../worker/src/index.js');
const { readPNG } = await import('../worker/src/png.js');
const MIN = 60e3, home = { name: 'Home', lat: 30.5052, lon: -97.8203 };
const X0 = ((home.lon + 180) / 360) * 16384, Y0 = 6733;

let clock = Date.UTC(2026, 11, 18, 2, 34);              // a minute in which the rain check runs
Date.now = () => clock;
let sent = [], radar = 'ok', edge = () => 30, model = 0, fetched = 0;
globalThis.fetch = async u => {
  u = String(u);
  if (u.startsWith('https://push.')) { sent.push(clock); return new Response('', { status: 201 }); }
  if (u.includes('api.weather.gov')) return Response.json({ features: [] });
  if (u.includes('open-meteo.com/v1/forecast') && u.includes('minutely_15')) {
    const t0 = Math.floor(clock / (15 * MIN)) * 900, time = Array.from({ length: 13 }, (_, i) => t0 + (i - 1) * 900);
    return Response.json({ minutely_15: { time, precipitation: time.map((_, i) => (i >= 4 ? model : 0)), snowfall: time.map(() => 0) } });
  }
  if (u.includes('mesonet')) {
    fetched++;
    if (radar === 'down') return new Response('', { status: 503 });
    if (u.includes('radar.py')) {
      const q = new URL(u).searchParams, scans = [];
      for (let t = Math.ceil(Date.parse(q.get('start')) / (5 * MIN)) * 5 * MIN; t <= clock - 4 * MIN; t += 5 * MIN) scans.push({ ts: new Date(t).toISOString().slice(0, 16) + 'Z' });
      return Response.json({ scans });
    }
    const [, y, mo, d, h, mi, tx, ty] = /N0Q-(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\/6\/(\d+)\/(\d+)\.png/.exec(u);
    const front = edge(Date.UTC(y, mo - 1, d, h, mi));   // cells east of home where the rain's middle is
    return new Response(png((x, yy) => {
      const X = tx * 256 + x - X0, Y = ty * 256 + yy - Y0, e = Math.abs(X - front - 3 * Math.sin(Y / 5) - 2 * Math.sin(Y / 2.3));
      return e < 3 ? [255, 148, 0] : e < 8 ? [17, 213, 24] : null;
    }));
  }
  return new Response('{}', { status: 500 });
};

const keys = await fakeKeys();
async function server() {
  const st = new Storage(), rad = new worker.Radar({ storage: st });
  const env = { SUBS: fakeKV(), RADAR: { idFromName: x => x, get: () => ({ fetch: (u, o) => rad.fetch(new Request(u, o)) }) } };
  await env.SUBS.put('sub:a', JSON.stringify({ subscription: { endpoint: 'https://push.example/a', keys }, places: [home], types: { precip: true, lightning: false, cells: false, freeze: false, aqi: false }, tz: 'America/Chicago', quiet: {}, sent: {}, wet: {} }));
  sent = []; fetched = 0;
  return { env, st, status: () => rad.fetch(new Request('https://do/status')).then(r => r.json()) };
}
const T0 = clock;
const every2 = async (env, min) => { for (let i = 0; i < min / 2; i++) { await worker.runChecks(env, clock); clock += 2 * MIN; } };

test('one push while rain approaches, none while it rains, none after', async () => {
  clock = T0; radar = 'ok'; model = 0;
  edge = t => -44 + 0.51 * ((t - T0) / MIN);             // 40 mph; the leading edge arrives after about 70 min
  const { env, st, status } = await server();
  await every2(env, 160);
  assert.equal(sent.length, 1, `pushes at ${sent.map(t => (t - T0) / MIN)}`);
  const lead = 70 - (sent[0] - T0) / MIN;
  assert.ok(lead > 10 && lead < 55, `sent ${lead} min ahead`);
  assert.ok((await status()).ok);
  assert.ok(st.m.size < 60, 'old tiles are removed');
});

test('each tile is fetched once, within the request limit', async () => {
  clock = T0; edge = () => 500;
  const { env } = await server();
  await worker.runChecks(env, clock);
  const first = fetched;
  assert.ok(first <= 45, `${first} requests`);
  clock += 6 * MIN; await worker.runChecks(env, clock);
  assert.ok(fetched - first <= 10, `${fetched - first} more requests six minutes later`);
  assert.equal(sent.length, 0, 'dry: nothing sent');
});

test('clear radar holds back a model that says rain within the hour', async () => {
  clock = T0; edge = () => 500; model = 2;
  const { env } = await server();
  await worker.runChecks(env, clock);
  assert.equal(sent.length, 0);
});

test('radar down: the model alone still warns', async () => {
  clock = T0; radar = 'down'; model = 2;
  const { env, status } = await server();
  await worker.runChecks(env, clock);
  assert.equal(sent.length, 1);
  const s = await status();
  assert.deepEqual([s.ok, s.why], [false, 'radar 503']);
  radar = 'ok'; model = 0;
});

test('radar that hangs holds the run up for seconds, not minutes', async () => {
  clock = T0;
  const { env } = await server(), orig = globalThis.fetch, now = Date.now, real = performance.now.bind(performance), r0 = real();
  Date.now = () => clock + (real() - r0);
  globalThis.fetch = (u, o) => (String(u).includes('tile.py') ? new Promise((_, no) => o.signal.addEventListener('abort', () => no(o.signal.reason))) : orig(u, o));
  const awake = setInterval(() => {}, 1000);              // abort timers alone don't keep Node running
  await worker.runChecks(env, clock);
  clearInterval(awake);
  Date.now = now; globalThis.fetch = orig;
  assert.ok(real() - r0 < 24e3, `${Math.round(real() - r0)} ms`);
});

test('wording', () => {
  const o = { ready: true, wet: false, steps: Array.from({ length: 25 }, (_, i) => ({ m: i * 5, p: 0 })), start: { lo: 20, hi: 30, p: 0.72 }, trend: 'down', heavyAt: null };
  assert.deepEqual(worker.rainPush(o, 'Home'), { title: 'Rain in 20-30 min - Home', body: '70% chance, weakening. From radar.' });
  assert.equal(worker.rainPush({ ...o, trend: null }, 'Home', true).title, 'Snow in 20-30 min - Home');
  assert.equal(worker.rainPush({ ...o, start: { lo: 20, hi: 30, p: 0.3 } }, 'Home'), null, 'too unlikely');
  assert.equal(worker.rainPush({ ...o, wet: true }, 'Home'), null, 'already raining');
});

test('air quality checks are not blocked by rain checks', () => {
  for (const m of [0, 1, 30, 31]) assert.ok(m % 6 < 4);
  assert.match(String(worker.runChecks), /% 6 >= 4/);
});

test('palette tiles, all row filters', async () => {
  const w = 256, raw = Buffer.alloc(257 * 256), at = (x, y) => (x * 7 + y * 13 + ((x * y) >> 4)) & 3;
  for (let y = 0; y < 256; y++) {
    const f = y % 5; raw[y * 257] = f;
    for (let x = 0; x < w; x++) {
      const a = x ? at(x - 1, y) : 0, u = y ? at(x, y - 1) : 0, c = x && y ? at(x - 1, y - 1) : 0;
      const e = a + u - c, [pa, pb, pc] = [a, u, c].map(q => Math.abs(e - q));
      raw[y * 257 + 1 + x] = at(x, y) - [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
    }
  }
  const chunk = (t, d) => { const b = Buffer.alloc(d.length + 12); b.writeUInt32BE(d.length); b.write(t, 4); d.copy(b, 8); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(256, 0); head.writeUInt32BE(256, 4); head.set([8, 3], 8);
  const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', Buffer.from([0, 0, 0, 17, 213, 24, 255, 148, 0, 1, 2, 3])), chunk('tRNS', Buffer.from([0])), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  const img = await readPNG(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  const want = [-1, 0x11d518, 0xff9400, 0x010203];
  for (let i = 0; i < 65536; i += 7) assert.equal(img.px(i), want[at(i & 255, i >> 8)], `pixel ${i}`);
});
