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
import { ROOT } from './helpers.mjs';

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

        const groups = { WX: ['hourly', 'week', 'meteo', 'models', 'afd'], ALERT: ['alerts', 'spc'], DAY: ['time', 'work', 'ride', 'notes'], SYS: ['sys', 'loc', 'help'] };
        for (const [g, tabs] of Object.entries(groups)) { await tap(`group:${g}`); for (const x of tabs) await tap(`tab:${x}`); }
        for (const x of ['now', 'brief', 'radar', 'news']) await tap(`tab:${x}`);
        assert.deepEqual(errors, [], 'errors while opening tabs');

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
  } finally { await browser.close(); srv.close(); }
});
