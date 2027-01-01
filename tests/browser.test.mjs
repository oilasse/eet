// The app in a real browser, against made-up weather: every tab opens, commands work, and the
// clock draws at phone, landscape and desktop sizes without errors. Data sources that are not
// faked here answer 503, so this also checks that the app copes with them being down.
// Needs Chrome and playwright-core (npm install in tests/); skipped when either is missing,
// unless CI is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { ROOT, png } from './helpers.mjs';

const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
const pw = await import('playwright-core').catch(() => null);
const skip = pw && chrome ? false : process.env.CI ? false : 'needs Chrome and playwright-core';

const NOW = Date.UTC(2026, 11, 18, 2, 30);          // Thu Dec 17, 8:30 PM in Texas
const iso = h => new Date(NOW + h * 3600e3).toISOString();
const NWS = 'https://api.weather.gov', GP = `${NWS}/gridpoints/EWX/150,105`;
const val = value => ({ value, unitCode: '' });
const period = (i, len, extra) => ({ number: i + 1, startTime: iso(i * len - 0.5), endTime: iso((i + 1) * len - 0.5), isDaytime: i % 2 === 1, temperature: 50 + (i % 9), temperatureUnit: 'F', probabilityOfPrecipitation: { value: 20 }, windSpeed: '10 mph', windDirection: 'S', shortForecast: 'Partly Cloudy', detailedForecast: 'Partly cloudy.', ...extra });
const DATA = [
  [/\/points\//, { properties: { gridId: 'EWX', cwa: 'EWX', gridX: 150, gridY: 105, forecast: `${GP}/forecast`, forecastHourly: `${GP}/forecast/hourly`, forecastGridData: GP, observationStations: `${GP}/stations`, timeZone: 'America/Chicago', radarStation: 'KGRK', forecastZone: `${NWS}/zones/forecast/TXZ173`, county: `${NWS}/zones/county/TXC491`, relativeLocation: { properties: { city: 'Cedar Park', state: 'TX' } } } }],
  [/\/forecast\/hourly/, { properties: { updateTime: iso(0), periods: Array.from({ length: 48 }, (_, i) => period(i, 1)) } }],
  [/\/forecast(\?|$)/, { properties: { updateTime: iso(0), periods: Array.from({ length: 14 }, (_, i) => period(i, 12, { name: `Period ${i + 1}` })) } }],
  [/150,105\/stations/, { features: [{ properties: { stationIdentifier: 'KATT', name: 'Camp Mabry' }, geometry: { coordinates: [-97.76, 30.32] } }] }],
  [/observations\/latest/, { properties: { timestamp: iso(-0.2), textDescription: 'Partly Cloudy', temperature: val(18), dewpoint: val(9), windDirection: val(170), windSpeed: val(15), windGust: val(null), barometricPressure: val(101660), seaLevelPressure: val(101600), visibility: val(16090), relativeHumidity: val(55), heatIndex: val(null), windChill: val(null) } }],
  [/\/observations\?/, { features: [] }],
  [/\/alerts\/active/, { features: [] }],
];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

// Radar: a line of 45 dBZ rain west of Cedar Park moving east at about 40 mph, as national
// mosaic tiles. Pixel positions are for zoom 6; other zooms are scaled from it.
const RADAR_LIST = u => {
  const q = new URL(u).searchParams, a = Date.parse(q.get('start')), b = Date.parse(q.get('end')), step = 300e3;
  if (q.get('radar') !== 'USCOMP') return { scans: [] };
  const scans = [];
  for (let t = Math.ceil(a / step) * step; t <= Math.min(b, Date.UTC(2026, 11, 18, 2, 25)); t += step) scans.push({ ts: new Date(t).toISOString().slice(0, 16) + 'Z' });
  return { scans };
};
const tileCache = new Map();
function radarTile(u) {
  const [, layer, z, tx, ty] = /1\.0\.0\/([^/]+)\/(\d+)\/(-?\d+)\/(\d+)\.png/.exec(u);
  const st = /N0Q-(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(layer), m = /-m(\d\d)m/.exec(layer);
  let t = st ? (Date.UTC(+st[1], st[2] - 1, +st[3], +st[4], +st[5]) - NOW) / 60e3 : -(m ? +m[1] : 0) - 5;
  if (t < -100) t += 210;                                   // the same storm at 5 PM, for the replay
  const key = `${t}|${z}|${tx}|${ty}`;
  if (!tileCache.has(key)) {
    const f = 2 ** (6 - z), X0 = ((-97.8203 + 180) / 360) * 16384, Y0 = 6721;       // Cedar Park at zoom 6
    tileCache.set(key, png((x, y) => {
      const X = (tx * 256 + x) * f - X0, Y = (ty * 256 + y) * f - Y0, e = Math.abs(X + 26 - t * 0.51 - 3 * Math.sin(Y / 5) - 2 * Math.sin(Y / 2.3));
      return e < 3 ? [255, 148, 0] : e < 8 ? [17, 213, 24] : null;
    }));
  }
  return tileCache.get(key);
}

test('the app in a browser', { skip }, async t => {
  assert.ok(pw && chrome, 'Chrome and playwright-core are required in CI');
  const srv = createServer(async (req, res) => {
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    try { const b = await readFile(ROOT + (p === '/' ? 'index.html' : p.slice(1))); res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || (p === '/' ? 'text/html' : 'application/octet-stream') }); res.end(b); } catch { res.writeHead(404); res.end(); }
  }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await pw.chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  try {
    for (const [name, width, height] of [['phone', 390, 760], ['desktop', 1280, 800]]) {
      await t.test(`shortwave schedule, ${name}`, async () => {
        const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
        await ctx.route(u => !u.href.startsWith(base), r => r.fulfill({ status: 503, body: '{}', headers: { 'Access-Control-Allow-Origin': '*' } }));
        // a schedule that will not go out of date
        await ctx.route('**/data/shortwave.json', r => r.fulfill({ json: { season: 'B26', updated: '2026-12-20', langs: { S: 'Spanish', E: 'English', NL: 'Dutch' }, countries: { CUB: 'Cuba' }, stations: ['Radio Marti', 'WWV Colorado (male voice)', 'SunDance Radio', 'WWCR 3 Nashville, TN'], places: [['Greenville, NC', 35.5, -77.2], ['Fort Collins, CO', 40.7, -105], ['The Netherlands', 52, 5], ['Nashville, TN', 36.2, -86.9]],
          rows: [[4840, 100, 1300, 0, 3, 'E', 'NAm', 3], [5000, 0, 2400, 0, 1, '-TS', 'USA', 1], [6030, 0, 1300, 0, 0, 'S', 'CUB', 0], [6035, 0, 2400, 0, 2, 'NL', 'Eu', 2], [7435, 300, 1000, 0, 0, 'S', 'CUB', 0]] } }));
        const pg = await ctx.newPage(), errors = [];
        pg.on('pageerror', e => errors.push(e.stack || String(e)));
        await pg.clock.install({ time: NOW });
        await ctx.addInitScript(() => { localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })); });
        await pg.goto(base); await pg.clock.runFor(2500);
        const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
        const until = async (re, what) => { for (let i = 0; i < 80 && !re.test(await text()); i++) { await pg.clock.runFor(100); await new Promise(z => setTimeout(z, 50)); } assert.match(await text(), re, what); };
        const tap = async a => { await pg.locator(`[data-a="${a}"]`).first().click(); await pg.clock.runFor(300); };
        const shot = async n => { if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/${name}-tune-${n}.png` }); };
        await tap('group:DAY'); await tap('tab:tune');
        await until(/CLR/, 'the keypad');
        for (const k of '6025') await tap(`tune:key:${k}`);
        await shot('keypad');
        await tap('tune:key:go');
        await until(/PROBABLE[\s\S]*6030 {2}Radio Marti[\s\S]*Spanish to Cuba/, 'the station 5 kHz up');
        await shot('result');
        await tap('tune:listen:6030:AM:Radio Marti');
        await until(/ONLINE RECEIVERS[\s\S]*Austin/, 'the receivers');
        await pg.evaluate(() => { window.open = u => { window.opened = u; }; });
        await tap('tune:rx:0');
        assert.match(await pg.evaluate(() => window.opened), /\?f=6030amz8$/);
        await shot('listen');
        await pg.fill('#cmd', 'tune now'); await pg.press('#cmd', 'Enter'); await pg.clock.runFor(400);
        await until(/49 m[\s\S]*Radio Marti/, 'on now');
        await until(/STARTING WITHIN THE HOUR[\s\S]*7435/, 'and soon');
        await shot('now');
        await pg.fill('#cmd', 'tune find marti'); await pg.press('#cmd', 'Enter'); await pg.clock.runFor(400);
        await until(/2 listings matching marti/, 'find');
        assert.deepEqual(errors, []);
        await ctx.close();
      });
      await t.test(`shortwave log, ${name}`, async () => {
        const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
        await ctx.route(u => !u.href.startsWith(base), r => {
          const hit = DATA.find(([re]) => re.test(r.request().url()));
          return r.fulfill({ status: hit ? 200 : 503, body: JSON.stringify(hit ? hit[1] : {}), headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
        });
        const pg = await ctx.newPage(), errors = [];
        pg.on('pageerror', e => errors.push(e.stack || String(e)));
        await pg.clock.install({ time: NOW });
        await ctx.addInitScript(() => { if (!localStorage.getItem('eet.loc')) localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })); });
        const open = async () => { await pg.goto(base); await pg.clock.runFor(2500); };
        const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
        const until = async (re, what) => { for (let i = 0; i < 80 && !re.test(await text()); i++) { await pg.clock.runFor(100); await new Promise(z => setTimeout(z, 50)); } assert.match(await text(), re, what); };
        const tap = async a => { for (let i = 0; i < 9 && !(await pg.locator(`[data-a="${a}"]`).count()); i++) { await pg.evaluate(key => { document.dispatchEvent(new KeyboardEvent('keydown', { key })); }, i < 5 ? 'PageDown' : 'PageUp'); await pg.clock.runFor(100); } await pg.locator(`[data-a="${a}"]`).first().click({ timeout: 5000 }); await pg.clock.runFor(400); };
        const cmd = async c => { await pg.fill('#cmd', c); await pg.press('#cmd', 'Enter'); await pg.clock.runFor(400); };
        const fill = async v => { for (const [k, x] of Object.entries(v)) await (k === 'mode' ? pg.selectOption('#swl [name=mode]', x) : pg.fill(`#swl [name=${k}]`, x)); };
        const go = async () => { await pg.click('#swl button[type=submit]'); await pg.clock.runFor(200); };
        const shot = async n => { if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/${name}-swl-${n}.png` }); };
        await open();
        await tap('group:DAY');
        assert.doesNotMatch(await text(), /SWL/, 'no tab until the command');
        await cmd('swl');
        assert.match(await text(), /SWL/);
        await shot('setup');
        await fill({ pw: 'long wire at dusk', pw2: 'long wire at dawn' });
        await go();
        await pg.waitForFunction(() => /do not match/.test(document.querySelector('#swl .err').textContent));
        await pg.click('#swl [data-f=show]');
        assert.equal(await pg.getAttribute('#swl [name=pw]', 'type'), 'text');
        assert.equal(await pg.getAttribute('#swl [name=user]', 'autocomplete'), 'username');
        await shot('setup');
        await fill({ pw2: 'long wire at dusk' });
        await go();
        const form = re => pg.waitForFunction(r => new RegExp(r).test(document.querySelector('#swl h1')?.textContent), re);
        // the password has to be entered again before the log is used; starting over is possible
        await form('Check your password');
        await shot('check');
        await pg.click('#swl [data-f=new]');
        await form('Set a password');
        await fill({ pw: 'long wire at dusk', pw2: 'long wire at dusk' });
        await go();
        await form('Check your password');
        await fill({ pw: 'long wire at dusk' });
        await go();
        await until(/Shortwave Log/, 'open');
        await tap('swl:station');
        await fill({ ant: '40 ft wire', rx: 'R75', loc: 'Back porch' });
        await go();
        await until(/Receiver: R75/, 'the station is kept');
        await tap('swl:add');
        assert.equal(await pg.inputValue('#swl [name=ant]'), '40 ft wire', 'and filled in');
        assert.equal(await pg.inputValue('#swl [name=utc]'), '0230');
        await pg.locator('#swl [name=station]').pressSequentially('Voice of Greece');
        assert.equal(await pg.inputValue('#cmd'), '', 'typing stays in the form');
        await fill({ khz: '9420', mode: 'AM', sig: '45444', lang: 'Greek', notes: 'Folk music, slow fades' });
        await shot('form');
        await go();
        await until(/9420 kHz AM/, 'the catch is listed');
        assert.match(await text(), /0230Z \(Thu 8:30 PM CST\)/);
        await cmd('swl 4625 usb the buzzer 34333');
        await until(/2 catches/, 'and one from the command line');
        await tap('swl:page');
        await fill({ cond: 'SFI 150, K 2', text: 'Quiet band until 0200.' });
        await go();
        await until(/Conditions: SFI 150/, 'the day page');
        await shot('day');
        await cmd('swl find greece');
        await until(/1 catch matching/, 'find');
        await cmd('swl 2026-12-18');

        // locks when the app is left, keeping a half-typed form, and nothing readable is stored
        await tap('swl:add');
        await fill({ khz: '6070', notes: 'half typed' });
        await pg.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
        assert.doesNotMatch(await text(), /SWL|Greece/, 'gone at once');
        assert.equal(await pg.evaluate(() => document.querySelector('#swl').childElementCount), 0);
        await new Promise(z => setTimeout(z, 300));
        const stored = await pg.evaluate(() => JSON.stringify({ ...localStorage }));
        assert.match(stored, /eet\.swl/);
        assert.doesNotMatch(stored, /Greece|buzzer|half typed|40 ft|Quiet band|dusk|swl find/i);
        await open();
        assert.doesNotMatch(await text(), /SWL/);
        await cmd('swl');
        await pg.waitForFunction(() => document.querySelector('#swl [name=khz]')?.value === '6070', null, { timeout: 5000 });      // remembered: no password
        await pg.click('#swl [data-f=cancel]');
        await until(/Voice of Greece/, 'opens by itself');
        await tap('swl:remember:off');
        await until(/asked for every time/, 'until told not to');
        await tap('swl:add');
        await fill({ khz: '6070', notes: 'half typed' });
        await cmd('swl lock');
        await new Promise(z => setTimeout(z, 300));
        await cmd('swl');
        await form('Locked');
        await fill({ pw: 'not the password' });
        await go();
        await pg.waitForFunction(() => /Wrong password/.test(document.querySelector('#swl .err').textContent));
        await shot('locked');
        await pg.click('#swl [data-f=forgot]');
        await form('Forgot the password');
        await shot('forgot');
        await pg.click('#swl [data-f=locked]');
        await fill({ pw: 'long wire at dusk' });
        await go();
        await pg.waitForFunction(() => document.querySelector('#swl [name=khz]')?.value === '6070');
        assert.equal(await pg.inputValue('#swl [name=notes]'), 'half typed');
        await pg.click('#swl [data-f=cancel]');
        await until(/Voice of Greece/, 'still there');

        // idle for ten minutes
        await pg.clock.fastForward(11 * 60e3);
        await pg.clock.runFor(6000);
        assert.doesNotMatch(await text(), /SWL|Greece/, 'idle lock');
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
    for (const [name, width, height] of [['phone', 390, 760], ['landscape', 844, 390], ['desktop', 1280, 800]]) {
      await t.test(name, async () => {
        const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
        await ctx.route(u => !u.href.startsWith(base), r => {
          const u = r.request().url(), cors = { 'Access-Control-Allow-Origin': '*' };
          if (u.includes('/json/radar.py')) return r.fulfill({ body: JSON.stringify(RADAR_LIST(u)), headers: { 'Content-Type': 'application/json', ...cors } });
          if (/tile\.py\/1\.0\.0\/(ridge::USCOMP|nexrad-n0q)/.test(u)) return r.fulfill({ body: radarTile(u), headers: { 'Content-Type': 'image/png', ...cors } });
          const hit = DATA.find(([re]) => re.test(r.request().url()));
          return r.fulfill({ status: hit ? 200 : 503, body: JSON.stringify(hit ? hit[1] : {}), headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
        });
        const pg = await ctx.newPage();
        const errors = [];
        pg.on('pageerror', e => errors.push(e.stack || String(e)));
        await pg.clock.install({ time: NOW });
        await ctx.addInitScript(() => localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })));
        await pg.goto(base);
        await pg.clock.runFor(4000);
        const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
        const tap = async a => { await pg.locator(`[data-a="${a}"]`).first().click({ timeout: 5000 }); await pg.clock.runFor(700); };
        const cmd = async c => { await pg.fill('#cmd', c); await pg.press('#cmd', 'Enter'); await pg.clock.runFor(400); };
        assert.deepEqual(errors, [], 'errors while loading');
        assert.match(await text(), /64F/, 'the observation shows');

        for (let i = 0; i < 20 && !/RAIN \|/.test(await text()); i++) { await pg.clock.runFor(300); await new Promise(z => setTimeout(z, 100)); }
        assert.match(await text(), /(Heavy r|R)ain (possible )?in [\d~-]+ min.*%/i, 'the nowcast sees the rain coming');
        if (name !== 'landscape') assert.match(await text(), /RAIN \|[ .+#]+\|/, 'and draws the next two hours');

        const groups = { WX: ['hourly', 'week', 'meteo', 'models', 'afd'], ALERT: ['alerts', 'spc'], DAY: ['time', 'work', 'ride', 'notes'], SYS: ['sys', 'loc', 'help'] };
        for (const [g, tabs] of Object.entries(groups)) { await tap(`group:${g}`); for (const x of tabs) await tap(`tab:${x}`); }
        for (const x of ['now', 'brief', 'radar', 'news']) await tap(`tab:${x}`);
        assert.deepEqual(errors, [], 'errors while opening tabs');

        // the radar loop runs an hour ahead
        await tap('tab:radar');
        await tap('r:next');
        for (let i = 0; i < 30 && /Projecting|loading/i.test(await text()); i++) { await pg.clock.runFor(200); await new Promise(z => setTimeout(z, 100)); }
        assert.match(await text(), /\+10 MIN FORECAST/);
        for (let i = 0; i < 4; i++) await tap('r:next');
        assert.match(await text(), /\+60 MIN FORECAST/);
        assert.match(await text(), /#{2}/, 'the projected storm is drawn');
        if (process.env.SHOTS) { await pg.screenshot({ path: `${process.env.SHOTS}/${name}-radar.png` }); await tap('tab:now'); await pg.screenshot({ path: `${process.env.SHOTS}/${name}-now.png` }); }
        assert.deepEqual(errors, [], 'errors on the projected radar');

        // both nowcasts on a past storm
        await cmd('nowcast test 2026-12-17 5:00 pm');
        for (let i = 0; i < 200 && !/This version +\d+%/.test(await text()); i++) { await pg.clock.runFor(200); await new Promise(z => setTimeout(z, 60)); }
        if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/${name}-score.png` });
        assert.match(await text(), /This version +\d+% +\d+%/, 'the replay gives both versions a score');
        if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/${name}-score.png` });

        for (const c of ['shift today 9 am-11 pm', 'timer 30 min laundry', 'todo buy bike lights', 'countdown 1/8 road test', 'calc 14*3.5']) await cmd(c);
        assert.match(await text(), /14\*3\.5 = 49/);
        await cmd('clock');
        await pg.clock.runFor(5000);
        const clock = await text();
        assert.match(clock, /OFF WORK 2:\d\d:\d\d/, 'the shift countdown fits on the clock');
        assert.match(clock, /LAUNDRY \d\d:\d\d/, 'the timer fits on the clock');
        assert.deepEqual(errors, [], 'errors on the clock');
        await ctx.close();
      });
    }
    // The NWS stops answering during a storm: radar, rain and lightning must carry on, the
    // conditions fall back to an estimate, and EET must not imply that there are no warnings.
    for (const how of ['hangs', 'errors']) {
      await t.test(`NWS ${how}`, async () => {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
        await ctx.route(u => !u.href.startsWith(base), r => {
          const u = r.request().url(), headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
          if (u.includes('api.weather.gov')) return how === 'hangs' ? undefined : r.fulfill({ status: 503, body: '{}', headers });
          if (u.includes('/json/radar.py')) return r.fulfill({ body: JSON.stringify(RADAR_LIST(u)), headers });
          if (/tile\.py\/1\.0\.0\/(ridge::USCOMP|nexrad-n0q)/.test(u)) return r.fulfill({ body: radarTile(u), headers: { ...headers, 'Content-Type': 'image/png' } });
          if (u.includes('current=')) return r.fulfill({ body: JSON.stringify({ current: { time: NOW / 1000, temperature_2m: 15, relative_humidity_2m: 93, dew_point_2m: 14, weather_code: 95, is_day: 0, pressure_msl: 1009, wind_speed_10m: 30, wind_direction_10m: 200, wind_gusts_10m: 55 } }), headers });
          return r.fulfill({ status: 503, body: '{}', headers });
        });
        const pg = await ctx.newPage(), errors = [];
        pg.on('pageerror', e => errors.push(e.stack || String(e)));
        await pg.clock.install({ time: NOW });
        await ctx.addInitScript(() => localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })));
        await pg.goto(base);
        const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
        for (let i = 0; i < 30 && !/ain (possible )?in/.test(await text()); i++) { await pg.clock.runFor(300); await new Promise(z => setTimeout(z, 100)); }
        assert.match(await text(), /ain (possible )?in [\d~-]+ min/, 'the rain forecast does not wait for the NWS');
        for (let i = 0; i < 60 && !(/WARNINGS NOT/.test(await text()) && /59F/.test(await text())); i++) { await pg.clock.runFor(2000); await new Promise(z => setTimeout(z, 30)); }
        if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/nws-${how}.png` });
        const now = await text();
        assert.match(now, /WARNINGS NOT UPDATING/);
        assert.match(now, /Model estimate/);
        assert.match(now, /59F/);
        await pg.locator('[data-a="group:ALERT"]').first().click();
        await pg.clock.runFor(700);
        assert.doesNotMatch(await text(), /No active alerts/);
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
    for (const [name, width, height] of [['phone', 390, 760], ['landscape', 844, 390]]) {
      await t.test(`holidays, ${name}`, async () => {
        const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
        await ctx.route(u => !u.href.startsWith(base), r => {
          const hit = DATA.find(([re]) => re.test(r.request().url()));
          return r.fulfill({ status: hit ? 200 : 503, body: JSON.stringify(hit ? hit[1] : {}), headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });
        });
        const pg = await ctx.newPage(), errors = [];
        pg.on('pageerror', e => errors.push(e.stack || String(e)));
        await pg.clock.install({ time: Date.UTC(2026, 11, 25, 10, 11) });
        await ctx.addInitScript(() => localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })));
        const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
        const open = async () => { await pg.goto(base); await pg.clock.runFor(4000); };
        const cmd = async c => { await pg.fill('#cmd', c); await pg.press('#cmd', 'Enter'); await pg.clock.runFor(1500); };
        const shot = async n => { if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/hol-${name}-${n}.png` }); };
        const leave = async () => { await pg.evaluate(() => localStorage.setItem('eet.clockOn', 'false')); await open(); };
        await open();
        await cmd('clock');
        for (let i = 0; i < 6; i++) await pg.clock.runFor(1000);
        await shot('xmas');
        assert.match(await text(), /MERRY CHRISTMAS/);
        assert.match(await text(), /\/[*o.]{3,5}\\/, 'the tree');
        await leave();
        await cmd('holiday add 3/14 Pi Day');
        await cmd('time');
        const p = await text();
        assert.match(p, /Reminders, Timers/);
        for (const [q, re] of [['new years eve', /NEW YEAR'S EVE/], ['halloween', /HAPPY HALLOWEEN/], ['pi day', /PI DAY/]]) {
          await cmd(`holiday test ${q}`);
          assert.match(await text(), re);
          await shot(q.replace(/ /g, ''));
          if (q === 'new years eve') { await pg.clock.runFor(33e3); assert.match(await text(), /HAPPY NEW YEAR/); await shot('newyear'); }
          await leave();
        }
        await cmd('holidays off');
        await cmd('clock');
        assert.doesNotMatch(await text(), /CHRISTMAS/);
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
    // The midnight video, with a stand-in for YouTube's player: it needs a tap, shows an ad
    // first, takes 0.8 s to start and seek, and records what it was told.
    const FAKE_YT = `window.YT = { Player: class {
      constructor(el, o) { this.st = 5; this.pos = 0; this.at = 0; this.o = o; this.tapped = false; window.yt = this; const d = document.createElement('iframe'); el.replaceWith(d);
        setTimeout(() => { window.BADVIDEO ? o.events.onError({ data: 150 }) : o.events.onReady({}); }, 300); }
      now() { return this.st === 1 ? this.pos + (Date.now() - this.at) / 1000 : this.pos; }
      run(ms) { this.st = 3; clearTimeout(this.t); this.t = setTimeout(() => { this.st = 1; this.at = Date.now(); }, ms); }
      playVideo() { if (this.tapped && this.st !== 1 && this.st !== 3) this.run(800); }
      tap() { this.tapped = true; this.run(6000); }
      pauseVideo() { clearTimeout(this.t); this.pos = this.now(); this.st = 2; }
      seekTo(t) { const was = this.st; this.pos = t; if (was === 1 || was === 3) this.run(800); }
      getCurrentTime() { return this.now(); } getPlayerState() { return this.st; } destroy() {} } };
      window.onYouTubeIframeAPIReady();`;
    for (const [name, width, height] of [['phone', 390, 760], ['landscape', 844, 390]]) {
      await t.test(`New Year, ${name}`, async () => {
        const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
        await ctx.route(u => !u.href.startsWith(base), r => (r.request().url().includes('iframe_api')
          ? r.fulfill({ body: FAKE_YT, contentType: 'text/javascript' })
          : r.fulfill({ status: 503, body: '{}', headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } })));
        const pg = await ctx.newPage(), errors = [];
        pg.on('pageerror', e => errors.push(e.stack || String(e)));
        const MID = Date.UTC(2027, 0, 1, 6);
        await pg.clock.install({ time: MID - 65 * 60e3 });
        await ctx.addInitScript(() => { localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })); sessionStorage.setItem('eet.updTried', 'x'); });
        await pg.goto(base);
        await pg.clock.runFor(3000);
        const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
        const cmd = async c => { await pg.fill('#cmd', c); await pg.press('#cmd', 'Enter'); await pg.clock.runFor(500); };
        const shot = async n => { if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/nye-${name}-${n}.png` }); };
        const box = () => pg.evaluate(() => { const b = document.querySelector('#yt').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; });
        const goTo = async left => pg.clock.runFor(MID - left * 1000 - await pg.evaluate(() => Date.now()));
        const seen = b => b.w >= 200 && b.h >= 200 && b.x >= 0 && b.y >= 0 && b.r <= width + 1 && b.b <= height + 1;

        await cmd('nye video https://youtu.be/dQw4w9WgXcQ 2:35');
        assert.match(await text(), /2:35 lands on\s+midnight/);
        await cmd('clock');
        assert.match(await text(), /ARM VIDEO FOR MIDNIGHT/);
        await pg.locator('[data-a="cmd:NYE ARM"]').first().click();
        for (let i = 0; i < 20 && !/TAP PLAY/.test(await text()); i++) { await pg.clock.runFor(500); await new Promise(z => setTimeout(z, 50)); }
        assert.match(await text(), /TAP PLAY ON THE VIDEO/);
        assert.ok(seen(await box()), `player ${JSON.stringify(await box())}`);
        await shot('arm');
        await pg.evaluate(() => window.yt.tap());
        await pg.clock.runFor(8000);
        assert.ok(!(await box()).x || (await box()).x >= 0, 'still arming: the ad has only just ended');
        await pg.clock.runFor(4000);
        assert.ok((await box()).x < -1000, 'armed: out of the way');
        assert.equal(await pg.evaluate(() => window.yt.st), 2, 'and paused');

        await goTo(58 * 60 + 20);
        assert.match(await text(), /11:01:\d\d PM/, 'the real time stays in small');
        await shot('hour');
        await goTo(160);
        assert.equal(await pg.evaluate(() => window.yt.st), 2, 'not before its time');
        await goTo(100);
        assert.ok(seen(await box()), 'the player shows while it plays');
        await shot('playing');
        await goTo(5.4);
        await pg.clock.runFor(100);
        await shot('ten');
        assert.ok(seen(await box()), 'and during the last ten seconds');
        await goTo(0);
        const off = await pg.evaluate(() => window.yt.now() - 155);
        assert.ok(Math.abs(off) < 0.35, `at midnight the video is ${off.toFixed(2)} s off`);
        await pg.evaluate(() => { window.booms = 0; const o = AudioContext.prototype.createDynamicsCompressor; AudioContext.prototype.createDynamicsCompressor = function () { window.booms++; return o.call(this); }; });
        for (let i = 0; i < 20; i++) { await pg.clock.runFor(100); await new Promise(z => setTimeout(z, 20)); }
        assert.equal(await pg.evaluate(() => window.booms), 1, 'the fireworks are heard');
        await goTo(-3);
        assert.match(await text(), /HAPPY NEW YEAR/);
        await shot('midnight');
        await goTo(-60);
        assert.match(await text(), /HAPPY NEW YEAR/);
        assert.equal(await pg.evaluate(() => window.yt.st), 1, 'it plays on');

        // leaving the clock pauses it; a rehearsal runs without arming again
        await pg.evaluate(() => { window.yt.pauseVideo(); });
        await pg.clock.runFor(1000);
        assert.ok((await box()).x < -1000, 'paused by hand: put away');
        assert.deepEqual(errors, []);

        // a video that can't be embedded says so, and the countdown still runs
        await pg.evaluate(() => localStorage.setItem('eet.clockOn', 'false'));
        await ctx.addInitScript(() => { window.BADVIDEO = true; });
        await pg.goto(base);
        await pg.clock.runFor(3000);
        await cmd('nye test');
        for (let i = 0; i < 10 && !/FAILED/.test(await text()); i++) { await pg.clock.runFor(500); await new Promise(z => setTimeout(z, 50)); }
        await pg.evaluate(() => localStorage.setItem('eet.clockOn', 'false'));
        await pg.goto(base);
        await pg.clock.runFor(3000);
        await cmd('nye video off');
        const choose = pg.waitForEvent('filechooser');
        await cmd('nye file 0:01');
        const wav = Buffer.alloc(44 + 16000 * 2);
        wav.write('RIFF', 0); wav.writeUInt32LE(36 + 32000, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(32000, 40);
        await (await choose).setFiles({ name: 'song.wav', mimeType: 'audio/wav', buffer: wav });
        for (let i = 0; i < 20 && !/song.wav/.test(await text()); i++) { await pg.clock.runFor(300); await new Promise(z => setTimeout(z, 50)); }
        assert.match(await text(), /song\.wav/i);
        await cmd('nye test');
        await pg.clock.runFor(1000);
        assert.match(await text(), /NEW YEAR'S EVE/);
        await pg.clock.runFor(32e3);
        assert.match(await text(), /HAPPY NEW YEAR/, 'the rehearsal reaches midnight');
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
    // A video from a post on X: looked up, saved, armed with one tap and played in real time.
    await t.test('New Year, video from X', async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, timezoneId: 'America/Chicago', serviceWorkers: 'block' });
      const clip = readFileSync(join(ROOT, 'tests/fixtures/clip.webm')), asked = [];
      let refuse = false;
      await ctx.route(u => !u.href.startsWith(base), r => {
        const q = r.request(), u = q.url(), cors = { 'Access-Control-Allow-Origin': '*' };
        if (u.startsWith('https://api.fxtwitter.com/2/status/1548602399862013953')) return r.fulfill({ body: JSON.stringify({ code: 200, status: { text: 'Shooting Hoops', author: { screen_name: 'racer' }, media: { videos: [{ type: 'video', duration: 14, url: 'https://video.twimg.com/a/vid/720x1280/a.mp4?tag=14', formats: [{ container: 'mp4', codec: 'h264', bitrate: 2e6, url: 'https://video.twimg.com/a/vid/720x1280/a.mp4?tag=14' }] }] } } }), headers: { 'Content-Type': 'application/json', ...cors } });
        if (u.includes('video.twimg.com')) {
          asked.push(u);
          // like X's server: no tag, no referer from another site
          const no = refuse || u.includes('tag=') || q.headers().referer;
          return r.fulfill({ status: no ? 403 : 200, body: no ? 'no' : clip, headers: { 'Content-Type': 'video/mp4', ...cors } });
        }
        return r.fulfill({ status: 503, body: '{}', headers: { 'Content-Type': 'application/json', ...cors } });
      });
      const pg = await ctx.newPage(), errors = [];
      pg.on('pageerror', e => errors.push(e.stack || String(e)));
      const MID = Date.UTC(2027, 0, 1, 6);
      await pg.clock.install({ time: MID - 60e3 });
      await ctx.addInitScript(() => { localStorage.setItem('eet.loc', JSON.stringify({ name: 'Cedar Park, Texas', lat: 30.5052, lon: -97.8203 })); sessionStorage.setItem('eet.updTried', 'x'); });
      await pg.goto(base);
      const text = () => pg.evaluate(() => document.querySelector('#screen').innerText);
      const cmd = async c => { await pg.fill('#cmd', c); await pg.press('#cmd', 'Enter'); };
      const until = async (re, ms = 12e3) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (re.test(await text())) return; await new Promise(z => setTimeout(z, 100)); } assert.match(await text(), re); };
      const video = () => pg.evaluate(() => { const v = document.querySelector('#yt video'), b = document.querySelector('#yt').getBoundingClientRect(); return v && { t: v.currentTime, paused: v.paused, x: b.x, left: Date.UTC(2027, 0, 1, 6) - Date.now(), src: v.src.slice(0, 5) }; });

      await cmd('nye video https://x.com/racer/status/1548602399862013953?s=46&t=5h 0:09');
      await until(/0:09 lands on midnight/);
      assert.match(await text(), /@racer: Shooting Hoops/);
      assert.deepEqual(asked, ['https://video.twimg.com/a/vid/720x1280/a.mp4']);
      refuse = true;                                          // from here on only the saved copy can work
      await cmd('nye time 0:08.5');
      await until(/0:08\.5 lands on midnight/);
      await pg.reload();
      await until(/\[/);
      await cmd('clock');
      await until(/ARM VIDEO FOR MIDNIGHT/);
      await new Promise(z => setTimeout(z, 800));
      await pg.locator('[data-a="cmd:NYE ARM"]').first().click();
      for (let i = 0; i < 50 && !((await video())?.x < -1000 && (await video()).t < 0.2 && i > 10); i++) await new Promise(z => setTimeout(z, 100));
      let v = await video();
      assert.ok(v.paused && v.t < 0.2 && v.x < -1000 && v.src === 'blob:', `armed ${JSON.stringify(v)}`);
      await pg.clock.fastForward(Math.max(0, v.left - 11e3));
      for (let i = 0; i < 150 && (await video()).left > 3500; i++) await new Promise(z => setTimeout(z, 100));
      v = await video();
      assert.ok(!v.paused && v.x >= 0, `playing ${JSON.stringify(v)}`);
      assert.ok(Math.abs(v.t - (8.5 - v.left / 1000)) < 0.35, `lined up ${JSON.stringify(v)}`);
      if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/nye-x.png` });
      await until(/HAPPY NEW YEAR/, 8000);
      assert.deepEqual(errors, []);

      // refused by X: say so, and take the file from the phone instead
      await pg.evaluate(() => localStorage.setItem('eet.clockOn', 'false'));
      await pg.goto(base);
      await until(/\[/);
      await cmd('nye video off');
      await cmd('nye video https://x.com/racer/status/1548602399862013953 0:09');
      await until(/X refused the\s+download/);
      const choose = pg.waitForEvent('filechooser');
      await cmd('nye file 0:05');
      await (await choose).setFiles({ name: 'IMG_1234.mov', mimeType: 'video/quicktime', buffer: clip });
      await until(/IMG_1234\.mov/i);
      await until(/0:05 lands on midnight/);
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  } finally { await browser.close(); srv.close(); }
});
