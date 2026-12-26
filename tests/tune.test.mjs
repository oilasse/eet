// TUNE: the shortwave schedule, checked against stations really heard near Austin on
// Dec 26, 2026, plus the calendar rules in EiBi's days column.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage, read } from './helpers.mjs';

process.env.TZ = 'America/Chicago';
fakeLocalStorage();
const tune = await app('tune');
const real = JSON.parse(read('data/shortwave.json'));
const HERE = [30.5, -97.8], at = s => Date.parse(s);

// The stored season moves on, so the ranking is tested on rows copied from B26.
const places = [['Greenville, NC', 35.5, -77.2], ['Nashville, TN', 36.2, -86.9], ['Lebanon, TN', 36.3, -86.1], ['Fort Collins, CO', 40.7, -105], ['Kekaha, HI', 22, -159.8], ['Tiganesti, Romania', 44.8, 26.1], ['Bauta, Cuba', 23, -82.6], ['Ouargla, Algeria', 31.9, 5.1], ['The Netherlands', 52, 5]];
const stations = ['Radio Marti', 'WWCR 2 Nashville, TN', 'WTWW Lebanon, TN', 'WWV Colorado', 'WWVH Hawaii', 'Radio Romania Int.', 'Radio Habana Cuba', 'Ifrikya FM', 'SunDance Radio', 'Test'];
const rows = [
  [9930, 1300, 130, 0, 2, 'E', 'NAm', 2], [10000, 0, 2400, 0, 3, '-TS', 'USA', 3], [10000, 0, 2400, 0, 4, '-TS', 'USA', 4],
  [11930, 0, 100, 0, 5, 'S', 'SAm', 5], [11930, 1300, 2400, 0, 0, 'S', 'CUB', 0], [12160, 1600, 2100, 0, 1, 'E', 'NAm', 1],
  [15140, 700, 1900, 0, 7, 'A', 'WAf', 7], [15140, 1830, 1900, 0, 6, 'CR', 'NAm', 6], [15145, 0, 2400, 0, 8, 'NL', 'Eu', 8], [15160, 1500, 2300, 0, 0, 'S', 'CUB', 0],
];
const book = (list = rows) => ({ season: 'B26', updated: '2026-12-20', langs: { E: 'English', S: 'Spanish', A: 'Arabic', CR: 'Creole', NL: 'Dutch' }, countries: { CUB: 'Cuba' }, stations, places, rows: list });
const top = (f, when) => { tune.use(book()); const h = tune.lookup(f, at(when), HERE).on[0]; return h && [h.word, stations[h.r[4]], h.r[0]]; };

test('names what was really heard, off-dial readings included', () => {
  assert.deepEqual(top(9930, '2026-12-26T18:15Z'), ['Probable', 'WTWW Lebanon, TN', 9930]);
  assert.deepEqual(top(10000, '2026-12-26T18:16Z'), ['Probable', 'WWV Colorado', 10000]);
  assert.deepEqual(top(12150, '2026-12-26T18:31Z'), ['Probable', 'WWCR 2 Nashville, TN', 12160]);
  assert.deepEqual(top(15155, '2026-12-26T18:53Z'), ['Probable', 'Radio Marti', 15160]);
  assert.equal(top(15140, '2026-12-26T18:50Z')[1], 'Radio Habana Cuba', 'not Algeria');
  assert.equal(top(11930, '2026-12-27T00:05Z')[1], 'Radio Romania Int.', 'after Marti signs off');
  tune.use(book());
  const r = tune.lookup(12160, at('2026-12-26T22:00Z'), HERE);
  assert.equal(r.on.length, 0);
  assert.equal(stations[r.off[0].r[4]], 'WWCR 2 Nashville, TN', 'listed for later');
});

test('days, dates and hours past midnight', () => {
  const on = (row, when) => { tune.use(book([row])); return !!tune.airing(row, at(when)); };
  const R = (a, b, bits = 0, ...more) => [6000, a, b, bits, 9, 'E', 'NAm', 0, ...more];
  assert.ok(on(R(2300, 100), '2026-12-26T00:30Z') && on(R(2300, 100), '2026-12-26T23:30Z') && !on(R(2300, 100), '2026-12-26T01:00Z'));
  assert.ok(on(R(2300, 100, 32), '2026-12-27T00:30Z'), 'a Saturday program runs into Sunday');
  assert.ok(!on(R(2300, 100, 32), '2026-12-26T00:30Z'));
  assert.ok(on(R(1200, 1300, 32, 'n1'), '2026-12-05T12:30Z') && !on(R(1200, 1300, 32, 'n1'), '2026-12-12T12:30Z'), 'first Saturday');
  assert.ok(on(R(1200, 1300, 64, 'nL'), '2026-12-27T12:30Z') && !on(R(1200, 1300, 64, 'nL'), '2026-12-20T12:30Z'), 'last Sunday');
  assert.ok(on(R(1200, 1300, 0, 'd1224'), '2026-12-24T12:30Z') && !on(R(1200, 1300, 0, 'd1224'), '2026-12-25T12:30Z'), 'one date');
  assert.ok(on(R(1200, 1300, 0, '', 1220, 115), '2027-01-10T12:30Z') && !on(R(1200, 1300, 0, '', 1220, 115), '2027-01-20T12:30Z'), 'dates across New Year');
  assert.ok(!on(R(1200, 1300, 0, '', 110), '2026-12-26T12:30Z') && on(R(1200, 1300, 0, '', 110), '2027-01-11T12:30Z'), 'starts in January');
});

test('filters keep what is not known', () => {
  tune.use(book());
  tune.action('lang:S');
  assert.deepEqual(tune.lookup(15150, at('2026-12-26T18:50Z'), HERE).on.map(x => stations[x.r[4]]), ['Radio Marti']);
  tune.action('lang:');
  tune.action('kind:Religious');
  const names = tune.lookup(15140, at('2026-12-26T18:50Z'), HERE).on.map(x => stations[x.r[4]]);
  assert.ok(names.includes('Ifrikya FM') && !names.includes('Radio Habana Cuba'), 'untagged stays, News/Talk goes');
  tune.action('kind:');
});

test('online receivers: nearest first, links already tuned, and a list of your own', () => {
  tune.use(book());
  const opened = [], said = [];
  tune.init({ redraw() {}, top() {}, log: t => said.push(t), go: u => opened.push(u), here: () => HERE });
  assert.match(tune.receivers(HERE)[0].name, /^Austin/);
  assert.equal(tune.link('http://a.proxy.kiwisdr.com', 15160, 'AM'), 'http://a.proxy.kiwisdr.com/?f=15160amz8');
  assert.equal(tune.link('http://websdr.ewi.utwente.nl:8901', 14250.5, 'USB'), 'http://websdr.ewi.utwente.nl:8901/?tune=14250.5usb');
  tune.command('rx add sdr.example.net:8073 Porch');
  assert.deepEqual([tune.receivers(HERE)[0].name, tune.receivers(HERE)[0].url], ['Porch', 'http://sdr.example.net:8073']);
  tune.command('rx add javascript:alert(1)');
  assert.ok(tune.receivers(HERE).every(r => /^https?:/.test(r.url)));
  tune.action('listen:15160:AM:Radio Marti');
  tune.action('rx:0');
  assert.deepEqual(opened, ['http://sdr.example.net:8073/?f=15160amz8']);
  tune.action('heard:none');
  const text = tune.panel({ loc: { lat: 30.5, lon: -97.8 } }, 40).lines.map(l => l.map(s => s.t).join('')).join(' ');
  assert.match(text, /second receiver/);
  tune.command('name Night Owl <b>');
  tune.action('rx:0');
  assert.equal(opened.at(-1), 'http://sdr.example.net:8073/?f=15160amz8&u=Night%20Owl%20b');
  assert.doesNotMatch(tune.link('http://websdr.ewi.utwente.nl:8901', 5000, 'AM'), /Owl/, 'WebSDRs do not ask');
  tune.command('name off');
  assert.doesNotMatch(tune.link('http://a.b', 5000, 'AM'), /u=/);
  tune.command('rx remove 1');
  assert.match(tune.receivers(HERE)[0].name, /^Austin/);
  tune.command('rx reset');
  tune.command('');
});

test('the stored schedule is whole', () => {
  assert.match(real.season, /^[AB]\d\d$/);
  assert.ok(real.rows.length > 3000);
  for (const r of real.rows) assert.ok(r[0] > 0 && r[1] <= 2400 && r[2] <= 2400 && r[3] < 128 && real.stations[r[4]] && real.places[r[7]], JSON.stringify(r));
  assert.ok(!/[^\x20-\x7e\n]/.test(JSON.stringify(real)), 'printable ASCII only');
});

test('ON NOW and FIND, from the stored schedule', () => {
  tune.use(real);
  const { bands } = tune.onNow(Date.now(), HERE), all = bands.flatMap(b => b.list);
  assert.ok(all.length >= 5 && all.length < 120, `${all.length} stations`);
  assert.ok(all.some(x => /^WWV /.test(real.stations[x.r[4]])));
  assert.ok(!all.some(x => /pirate|fax|New York Radio/i.test(real.stations[x.r[4]])));
  assert.ok(tune.find('wwv').length >= 5);
});

test('the panel fits a phone', () => {
  tune.use(real);
  for (const c of ['', '15155', '9.93', 'now', 'find marti', 'find zzzz', '1040', 'rx']) for (const w of [40, 100]) {
    tune.command(c);
    const { lines } = tune.panel({ loc: { lat: 30.5, lon: -97.8 } }, w);
    for (const ln of lines) assert.ok(ln.reduce((n, s) => n + s.t.length, 0) <= w, `${c}: ${ln.map(s => s.t).join('')}`);
  }
});
