// The shortwave log: what is typed, the encrypted store, and its backup through the real
// push server routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage, Storage } from './helpers.mjs';

const worker = await import('../worker/src/index.js');
const st = new Storage(), env = {};
const rem = new worker.Reminders({ storage: st }, env);
env.REM = { idFromName: x => x, get: () => ({ fetch: (u, o) => rem.fetch(new Request(u, o)) }) };
let offline = false;
globalThis.fetch = async (u, o) => { if (offline) throw new Error('offline'); return worker.default.fetch(new Request(u, o), env, { waitUntil() {} }); };
let disk = fakeLocalStorage({ 'eet.settings': JSON.stringify({ pushServer: 'https://srv' }) });
const swl = await app('swl');
const PW = 'numbers station at dusk';
const base = { day: '2026-12-27', utc: '0130', khz: '9420', station: 'Voice of Greece', mode: 'AM', sig: '45444', lang: 'Greek', notes: 'Music, "live"', ant: 'Long wire', rx: 'R75', loc: 'Porch' };

test('frequencies', () => {
  for (const [t, v] of [['9420', 9420], ['9,420', 9420], ['9420 kHz', 9420], ['9.42 MHz', 9420], ['9.42', 9420], ['4625.5', 4625.5], ['17.2 kHz', 17.2], ['15', 15]]) assert.equal(swl.parseFreq(t), v, t);
  for (const t of ['', 'abc', '0', '9420 am', '1.2.3']) assert.equal(swl.parseFreq(t), null, t);
});

test('a catch on the command line', () => {
  const q = swl.parseQuick('9420 AM Voice of Greece 45444 Greek music');
  assert.deepEqual([q.khz, q.mode, q.station, q.sig, q.notes], ['9420', 'AM', 'Voice of Greece', '45444', 'Greek music']);
  const b = swl.parseQuick('4.625 MHz 0130Z usb The Buzzer');
  assert.deepEqual([swl.parseFreq(b.khz), b.utc, b.mode, b.station, b.sig], [4625, '0130', 'USB', 'The Buzzer', '']);
  assert.equal(swl.parseQuick('5000').station, '');
  assert.equal(swl.parseQuick('lock me'), null);
});

test('UTC days with Central beside', () => {
  assert.equal(swl.central('2026-12-27', '0130'), 'Sat 7:30 PM CST');
  assert.equal(swl.central('2026-12-27', '1829'), '12:29 PM CST');
  assert.equal(swl.central('2026-07-04', '0030'), 'Fri 7:30 PM CDT');
  assert.equal(swl.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(swl.validDay('2026-02-30'), false);
});

test('stored encrypted, opened only by the password', async () => {
  await assert.rejects(swl.create('short'), /at least/);
  await swl.create(PW);
  await swl.saveCatch(base);
  await swl.savePage('2026-12-27', { cond: 'SFI 150', text: 'Quiet night' });
  await assert.rejects(async () => swl.saveCatch({ ...base, khz: 'x' }), /Frequency/);
  await assert.rejects(async () => swl.saveCatch({ ...base, sig: '9' }), /Signal/);
  await assert.rejects(async () => swl.saveCatch({ ...base, utc: '2530' }), /Time/);
  await swl.lock({ kind: 'catch', values: { khz: '6070', notes: 'half typed' } });
  assert.equal(swl.data, null);
  for (const store of [JSON.stringify(disk), JSON.stringify([...st.m.values()])]) assert.doesNotMatch(store, /Greece|9420|Quiet|SFI|half typed|numbers station/);
  await assert.rejects(swl.unlock('wrong password'), /Wrong password/);
  assert.equal(swl.data, null);
  await swl.unlock(PW);
  assert.equal(swl.data.catches[0].station, 'Voice of Greece');
  assert.equal(swl.data.pages['2026-12-27'].text, 'Quiet night');
  assert.equal(swl.data.draft.values.notes, 'half typed');
});

test('find and export', async () => {
  await swl.saveCatch({ ...base, day: '2026-12-20', khz: '5000', station: 'WWV', lang: 'English', notes: '' });
  assert.deepEqual(swl.find('').map(c => c.khz), [9420, 5000], 'newest first');
  assert.deepEqual(swl.find('greek 9420').map(c => c.khz), [9420]);
  assert.match(swl.toCSV(), /2026-12-27,0130,Sat 7:30 PM CST,9420,AM,Voice of Greece,45444,Greek,"Music, ""live""",Long wire,R75,Porch/);
  assert.match(swl.toText(), /== 2026-12-20 UTC ==[\s\S]*== 2026-12-27 UTC ==\nConditions: SFI 150/);
});

test('backup: restored by code and password; two devices are merged', async () => {
  await swl.sync();
  assert.equal(swl.info.syncError, '');
  const code = swl.code(), one = { ...disk };
  await swl.lock();

  disk = fakeLocalStorage({ 'eet.settings': one['eet.settings'] });              // a new phone
  await assert.rejects(swl.restore(code, 'wrong password'), /Wrong password/);
  assert.equal(swl.exists(), false);
  await assert.rejects(swl.restore('AAAABBBBCCCCDDDD', PW), /No backup/);
  await swl.restore(swl.showCode(code).toLowerCase(), PW);
  assert.equal(swl.data.catches.length, 2);
  await swl.saveCatch({ ...base, khz: '7490', station: 'WBCQ' });
  await swl.removeCatch(swl.find('WWV')[0].id);
  await swl.lock();

  disk = fakeLocalStorage(one);                          // the first one, with its own new catch
  offline = true;
  await swl.unlock(PW);
  await swl.saveCatch({ ...base, khz: '11780', station: 'Radio Nacional' });
  await swl.sync().catch(() => {});
  assert.match(swl.info.syncError, /offline/);
  offline = false;
  await swl.sync();
  assert.deepEqual(swl.data.catches.map(c => c.khz).sort((a, b) => a - b), [7490, 9420, 11780]);
  await swl.lock();
  const r = await (await fetch('https://srv/swl/get', { method: 'POST', body: JSON.stringify({ code }) })).json();
  assert.equal(r.blob.iv, JSON.parse(disk['eet.swl']).iv, 'the server has the merged copy');
});

test('a forgotten password: start again, and the old log is kept', async () => {
  const old = swl.code();
  offline = true;                                        // a change that never reached the server
  await swl.unlock(PW);
  await swl.saveCatch({ ...base, khz: '6070', station: 'CFRX' });
  await swl.lock();
  swl.setAside();
  assert.equal(swl.exists(), false);
  assert.doesNotMatch(JSON.stringify(disk), /CFRX/);
  await swl.create('a different password');
  assert.notEqual(swl.code(), old);
  assert.equal(swl.data.catches.length, 0);
  await swl.lock();
  swl.setAside();
  await assert.rejects(swl.restore(old, 'wrong password'), /Wrong password/);
  await swl.restore(old, PW);
  assert.ok(swl.find('CFRX').length, 'the kept copy opens, unsynced changes and all');
  offline = false;
  await swl.sync();
  assert.equal(swl.info.syncError, '');
  await swl.lock();
  assert.equal(JSON.parse(disk['eet.swlAside']).length, 1, 'only the other one is still set aside');
});

test('the server refuses junk', async () => {
  const put = blob => fetch('https://srv/swl/put', { method: 'POST', body: JSON.stringify({ code: 'AAAABBBBCCCCDDDD', rev: 0, blob }) }).then(r => r.status);
  assert.equal(await put(null), 400);
  assert.equal(await put({ salt: 'AA==', iv: 'AA==', iter: 1, ct: '<b>' }), 400);
  assert.equal(await put({ salt: 'AA==', iv: 'AA==', iter: 1, ct: 'A'.repeat(1.9e6) }), 413);
});
