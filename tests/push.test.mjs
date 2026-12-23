// The push server and the phone's reminder code together: the real worker routes against fake
// storage and a push service that can fail, go away or see a new subscription.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeKV, fakeKeys, fakeLocalStorage, Storage } from './helpers.mjs';

const worker = await import('../worker/src/index.js');
const st = new Storage(), kv = fakeKV();
const env = { SUBS: kv };
const rem = new worker.Reminders({ storage: st }, env);
env.REM = { idFromName: x => x, get: () => ({ fetch: (u, o) => rem.fetch(new Request(u, o)) }) };

let push = 201, delivered = [], offline = false, alerts = { features: [] };
globalThis.fetch = async (u, o = {}) => {
  u = String(u);
  if (u.startsWith('https://srv')) { if (offline) throw new Error('offline'); return worker.default.fetch(new Request(u, o), env, { waitUntil() {} }); }
  if (u.startsWith('https://push.')) {
    if (push === 'down') throw new Error('unreachable');
    if (push < 300) delivered.push(u);
    return new Response('', { status: push });
  }
  if (u.includes('api.weather.gov')) return Response.json(alerts);
  return new Response('{}', { status: 500 });
};

const keys = await fakeKeys();
let endpoint = 'https://push.example/one';
const sub = () => ({ endpoint, toJSON: () => ({ endpoint, keys }) });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', platform: 'test', maxTouchPoints: 0, serviceWorker: { getRegistration: async () => ({}), ready: Promise.resolve({ pushManager: { getSubscription: async () => sub() } }) } } });
globalThis.window = { PushManager: 1, Notification: 1 };
globalThis.matchMedia = () => ({ matches: false });
fakeLocalStorage({ 'eet.settings': JSON.stringify({ pushServer: 'https://srv' }) });

const tk = await app('timekeep'), wk = await app('work'), nt = await app('notes'), P = await app('push');
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const home = { name: 'Home', lat: 30.5, lon: -97.8 };
const prefs = { places: [home], types: {}, tz: 'America/Chicago', quiet: {} };
const queued = () => [...st.m.keys()].filter(k => k.startsWith('i:')).map(k => k.split(':')[2]).sort();
const skip = async ms => { ahead += ms; await rem.alarm(); };
await fetch('https://srv/vapid');
await P.update(prefs);

test('a reminder that fails to send is retried, then sent once', async () => {
  await tk.add('remind', { text: 'Clock in', at: Date.now() + 60e3 });
  push = 503; await skip(61e3);
  assert.equal(queued().length, 1, 'kept');
  assert.ok(Math.abs(st.alarm - Date.now() - 30e3) < 2000, 'tried again in 30 s');
  const h = await P.health();
  assert.equal(h.retrying, 1);
  assert.equal(h.log.at(-1).ok, false);
  push = 'down'; await skip(31e3);
  assert.equal(queued().length, 1, 'kept when unreachable');
  push = 201; delivered = []; await skip(61e3);
  assert.equal(delivered.length, 1);
  assert.equal(queued().length, 0);
});

test('a reminder that can never be sent is given up on', async () => {
  await tk.add('remind', { text: 'never', at: Date.now() + 1000 });
  push = 500;
  let n = 0;
  while (queued().length && n++ < 40) { ahead = st.alarm - realNow() + 10; await rem.alarm(); }
  push = 201;
  assert.equal(queued().length, 0);
  assert.ok(n < 20, `${n} tries`);
});

test('a timer sends its warning and its end once each', async () => {
  await tk.add('timer', { text: 't', at: Date.now() + 20 * 60e3, warn: 10 });
  delivered = [];
  await skip(10 * 60e3 + 50);
  assert.equal(delivered.length, 1);
  await skip(10 * 60e3);
  assert.equal(delivered.length, 2);
  assert.equal(queued().length, 0);
});

test('shifts and leave checks match the server', async () => {
  const d = new Date(Date.now() + 86400e3);
  wk.work().shifts[wk.dateKey(d)] = { s: '09:00', e: '17:00' };
  wk.leaves().push({ days: 'w:1', hm: '07:40', label: 'class' }, { days: 'weekdays', hm: '08:00', label: 'x' });
  await wk.sync(home);
  assert.equal(queued().length, 5, 'head out, clock in, clock out, two leave checks');
  assert.deepEqual(await wk.sync(home), { added: 0, removed: 0 });
  wk.leaves().splice(0, 1);
  await wk.sync(home);
  assert.ok(!queued().some(id => id.endsWith('w1')), 'a removed single-day check stops');
});

test('cancelling while offline keeps the item', async () => {
  const it = await tk.add('remind', { text: 'own', at: Date.now() + 5 * 3600e3 });
  offline = true;
  await assert.rejects(tk.cancel(it.id));
  offline = false;
  assert.ok(tk.items.some(x => x.id === it.id));
});

test('everything comes back after the push subscription changes', async () => {
  const before = tk.items.length;
  endpoint = 'https://push.example/two';
  await wk.sync(home);
  assert.equal((await P.health()).queued, before);
});

test('notes can be restored by code from a fresh install', async () => {
  nt.add('todo', 'bike lights');
  await nt.backup();
  const code = nt.code;
  nt.remove(nt.notes[0].id);
  endpoint = 'https://push.example/three';
  assert.equal(await nt.restoreFrom(nt.showCode(code).toLowerCase()), 1);
  assert.equal(nt.notes[0].text, 'bike lights');
  await assert.rejects(nt.restoreFrom('AAAABBBBCCCCDDDD'), /no backup/);
});

test('internal routes are not public', async () => {
  for (const x of ['note', 'beat', 'notes-put']) assert.equal((await fetch(`https://srv/rem/${x}`, { method: 'POST', body: JSON.stringify({ endpoint }) })).status, 404, x);
});

test('a warning that fails to send goes out at the next check, once', async () => {
  for (const k of [...kv.m.keys()]) if (k.startsWith('sub:')) kv.m.delete(k);
  await P.update(prefs);
  alerts = { features: [{ properties: { id: 'a1', event: 'Tornado Warning', messageType: 'Alert', expires: new Date(Date.now() + 3e6).toISOString() }, geometry: null }] };
  delivered = [];
  push = 503; await worker.runChecks(env, Date.now());
  push = 201;
  await worker.runChecks(env, Date.now() + 120e3);
  await worker.runChecks(env, Date.now() + 240e3);
  assert.equal(delivered.length, 1);
  const h = await P.health();
  assert.ok(h.beat > 0, 'heartbeat');
  assert.ok(h.nws > 0, 'warnings were read');
});

test('a dead subscription is dropped', async () => {
  await tk.add('remind', { text: 'x', at: Date.now() + 1000 });
  const mine = queued().length;
  push = 410; await skip(2000); push = 201;
  assert.ok(queued().length < mine);
});
