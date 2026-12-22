// Parsing and arithmetic: commands, shifts, ride scores, alarm shift, radar colors, the
// calculator and feeds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage } from './helpers.mjs';

process.env.TZ = 'America/Chicago';
fakeLocalStorage();
const NOW = new Date(2026, 11, 17, 13, 30);       // a Thursday
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();

test('REMIND', async () => {
  const { parse } = await app('timekeep');
  const cases = [
    ['3:30 PM call the clinic', at(17, 15, 30), 'call the clinic'], ['20 min take laundry out', at(17, 13, 50), 'take laundry out'], ['in 1 hr 30 min stretch', at(17, 15), 'stretch'],
    ['tomorrow 9 am dentist', at(18, 9), 'dentist'], ['fri 5 pm bus', at(18, 17), 'bus'], ['8 AM early', at(18, 8), 'early'],
  ];
  for (const [text, when, label] of cases) { const p = parse('remind', text, NOW); assert.equal(p.at, when, text); assert.equal(p.text, label, text); }
  assert.deepEqual(parse('remind', 'weekly mon 6pm trash', NOW).repeat, { type: 'weekly', hm: '18:00', dow: 1 });
  assert.equal(parse('remind', 'weekdays 7:40 AM bus', NOW).repeat.type, 'weekdays');
  assert.ok(parse('remind', '8 pm', NOW).error);
});

test('TIMER', async () => {
  const { parse } = await app('timekeep');
  assert.equal(parse('timer', '25 min', NOW).at, at(17, 13, 55));
  assert.equal(parse('timer', '1:30', NOW).at, at(17, 15), 'a bare 1:30 is a length');
  const out = parse('timer', '8 PM clock out warn 10', NOW);
  assert.deepEqual([out.at, out.text, out.warn], [at(17, 20), 'clock out', 10]);
  assert.equal(parse('timer', '20 min', NOW).warn, 0, 'too short for the default warning');
});

test('COUNTDOWN', async () => {
  const { parseCountdown, daysUntil } = await app('timekeep');
  assert.equal(parseCountdown('1/8 road test', NOW).date, '2027-01-08');
  assert.equal(daysUntil('2027-01-08', NOW), 22);
  assert.ok(parseCountdown('2/30 nope', NOW).error);
});

test('SHIFT times', async () => {
  const { parseRange, shiftSpan } = await app('work');
  const cases = { '9-5': '09:00 17:00', '9 AM-5 PM': '09:00 17:00', '2-10 PM': '14:00 22:00', '14:00-22:00': '14:00 22:00', '10 PM-6 AM': '22:00 06:00', '5 PM - 1 AM': '17:00 01:00' };
  for (const [text, want] of Object.entries(cases)) { const r = parseRange(text); assert.equal(`${r.s} ${r.e}`, want, text); }
  assert.equal(parseRange('whenever'), null);
  const night = shiftSpan('2026-12-18', { s: '22:00', e: '06:00' });
  assert.equal(night.end - night.start, 8 * 3600e3);
});

test('ride scores', async () => {
  const { scoreHour, windWord, DEFAULT_LIMITS } = await app('ride');
  const h = { tempF: 68, feelsF: 68, pop: 0, mm: 0, wind: 4, gust: 8, dir: 90, code: 1, isDay: true };
  assert.ok(scoreHour(h, DEFAULT_LIMITS) >= 9);
  assert.equal(scoreHour({ ...h, code: 95 }, DEFAULT_LIMITS), 0, 'storms');
  assert.equal(scoreHour({ ...h, pop: 80 }, DEFAULT_LIMITS), 0, 'rain past the limit');
  assert.match(windWord(15, 90, 90), /15 mph headwind/);
  assert.match(windWord(15, 90, 270), /15 mph tailwind/);
});

test('the alarm moves earlier for bad weather', async () => {
  const { weatherShift } = await app('wake');
  const p = (shortForecast, pop, temperature = 50) => [{ startTime: new Date(at(18, 6)).toISOString(), endTime: new Date(at(18, 7)).toISOString(), shortForecast, probabilityOfPrecipitation: { value: pop }, temperature, temperatureUnit: 'F' }];
  const shift = ps => weatherShift(ps, at(18, 6, 30), at(18, 8, 30))?.min ?? 0;
  assert.equal(shift(p('Sunny', 0)), 0);
  assert.equal(shift(p('Showers And Thunderstorms', 60)), 20);
  assert.equal(shift(p('Freezing Rain', 40, 31)), 30);
});

test('radar colors: clear-air clutter is not rain', async () => {
  globalThis.document ??= { createElement: () => ({ getContext: () => null }) };
  const { intensity } = await app('asciiradar');
  assert.equal(intensity(155, 151, 91), 0, '-20 dBZ clutter');
  assert.equal(intensity(199, 202, 166), 0, '-12 dBZ clutter');
  assert.ok(intensity(255, 226, 0) >= 0.5, '40 dBZ is heavy');
});

test('CALC, CONVERT, HOURS, PAY, TIP', async () => {
  const { calc, convert, between, pay, tip } = await app('tools');
  for (const [e, v] of [['14*3.5', 49], ['(2+3)^2', 25], ['100+15%', 115], ['-3^2', -9], ['2^3^2', 512], ['ans*2', 20]]) assert.equal(calc(e, 10), v, e);
  assert.throws(() => calc('5+'));
  assert.throws(() => calc('7/0'));
  assert.match(convert('5 ft 10 in cm'), /= 177\.8 cm/);
  assert.match(convert('72F C'), /= 22\.22C/);
  assert.throws(() => convert('30 kg mi'));
  assert.equal(between('8:55 AM 5:30 PM BREAK 30').min, 485);
  assert.equal(between('10 PM 6 AM').min, 480);
  assert.equal(pay('44 h 15 OT').value, 690);
  assert.equal(tip('50 20%').value, 60);
});

test('news feeds: RSS and Atom', async () => {
  const { parseFeed } = await import('../worker/src/news.js');
  const [a] = parseFeed('<rss><channel><item><title><![CDATA[Bill &amp; more]]></title><link>https://x.org/a?x=1&amp;y=2</link><pubDate>Thu, 17 Dec 2026 18:00:00 -0500</pubDate></item></channel></rss>');
  assert.deepEqual([a.title, a.link], ['Bill & more', 'https://x.org/a?x=1&y=2']);
  const [b] = parseFeed('<feed><entry><title type="html">Phones &amp;amp; things</title><link rel="alternate" href="https://v.com/x"/><published>2026-12-17T15:00:00Z</published></entry></feed>');
  assert.deepEqual([b.title, b.link], ['Phones & things', 'https://v.com/x']);
});
