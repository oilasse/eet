// The app in a real browser, against made-up weather: every tab opens, commands work, and the
// clock draws at phone, landscape and desktop sizes without errors. Data sources that are not
// faked here answer 503, so this also checks that the app copes with them being down.
// Needs Chrome and playwright-core (npm install in tests/); skipped when either is missing,
// unless CI is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, normalize } from 'node:path';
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
        for (const [q, re] of [['new years eve', /NEW YEAR IN 0:/], ['halloween', /HAPPY HALLOWEEN/], ['pi day', /PI DAY/]]) {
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
  } finally { await browser.close(); srv.close(); }
});
