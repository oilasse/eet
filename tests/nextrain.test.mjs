// NEXT RAIN on NOW: the hourly forecast past the nowcast's reach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { app, fakeLocalStorage } from './helpers.mjs';

process.env.TZ = 'America/Chicago';
fakeLocalStorage();
const { nextRain, nextRainText } = await app('nextrain');
const NOW = new Date(2026, 11, 26, 12, 20).getTime();        // a Saturday
const H = 3600e3, T0 = new Date(2026, 11, 26, 12).getTime();
const hours = (rain, n = 156, text = 'Chance Rain Showers') => Array.from({ length: n }, (_, i) => ({ startTime: new Date(T0 + i * H).toISOString(), endTime: new Date(T0 + (i + 1) * H).toISOString(), shortForecast: text, probabilityOfPrecipitation: { value: i in rain ? rain[i] : 5 } }));
const steps = Array.from({ length: 25 }, (_, i) => ({ m: i * 5, p: 0 }));
const dry = { ready: true, at: NOW, steps, wet: false, start: null };
const say = (ps, o = dry, okAt = NOW) => nextRainText(nextRain(ps, o, okAt, NOW), NOW);

test('counts down to the first hour at 30%', () => {
  assert.equal(say(hours({ 10: 29, 14: 30 })), 'NEXT RAIN in ~14 hr (Sun 2 AM), 30%');
  assert.equal(say(hours({ 14: 30, 15: 60, 22: 90 })), 'NEXT RAIN in ~14 hr (Sun 2 AM), up to 60%', 'the peak of that spell only');
  assert.equal(say(hours({ 8: 40 })), 'NEXT RAIN in ~8 hr (8 PM), 40%', 'no day name today');
});

test('names the day and part of day past 48 hours', () => {
  assert.equal(say(hours({ 74: 40 })), 'NEXT RAIN Tue afternoon, 40%');
});

test('leaves the next two hours to the nowcast', () => {
  assert.equal(say(hours({ 14: 30 }), { ...dry, start: { lo: 20, hi: 30, p: 0.6 } }), null);
  assert.equal(say(hours({ 0: 60, 1: 60, 20: 50 })), 'NEXT RAIN in ~20 hr (Sun 8 AM), 50%', 'radar says dry until 2:20');
  assert.equal(say(hours({ 1: 40, 2: 40, 3: 40 })), 'NEXT RAIN in ~2 hr, 40%');
  assert.equal(say(hours({ 0: 60 }), null), 'NEXT RAIN possible now, 60%', 'no nowcast');
  assert.equal(say(hours({ 1: 60 }), { ...dry, at: NOW - H }), 'NEXT RAIN in ~40 min (1 PM), 60%', 'an old nowcast is ignored');
});

test('while raining: the next spell, after three dry hours', () => {
  const wet = { ...dry, wet: true };
  assert.equal(say(hours({ 0: 80, 1: 70, 3: 50, 12: 40 }), wet), 'NEXT RAIN in ~12 hr (Sun 12 AM), 40%');
  assert.equal(say(hours({ 0: 80 }), wet), 'NEXT RAIN none after this in the next 6 days');
  assert.equal(say(hours({ 0: 80, 1: 80, 2: 80 }, 4), wet), null, 'no end in sight');
});

test('never a false "none"', () => {
  assert.equal(say(hours({})), 'NEXT RAIN none in the next 6 days');
  assert.equal(say(hours({}, 30)), 'NEXT RAIN none in the next 29 hr');
  assert.equal(say(hours({ 30: null, 40: 80 })), 'NEXT RAIN none in the next 29 hr', 'unknown hours are not dry');
  assert.equal(say(hours({ 0: null })), null);
  assert.equal(say(hours({}), dry, NOW - 4 * H), null, 'fetched four hours ago');
  assert.equal(say(hours({}), dry, 0), null, 'never fetched');
  assert.equal(say(null), null);
});

test('names what is falling', () => {
  for (const [text, kind] of [['Chance Showers And Thunderstorms', 'STORMS'], ['Light Snow Likely', 'SNOW'], ['Rain And Snow', 'WINTRY MIX'], ['Chance Freezing Rain', 'WINTRY MIX'], ['Slight Chance Snow Showers', 'SNOW'], ['Drizzle', 'RAIN']]) assert.match(say(hours({ 9: 50 }, 156, text)), new RegExp(`^NEXT ${kind} in`), text);
});

test('NOW shows it under the nowcast', async () => {
  const { now } = await app('panels');
  const real = Date.now;
  Date.now = () => NOW;
  try {
    const state = { loc: { lat: 30.5, lon: -97.8 }, errors: {}, ok: { hourly: NOW, alerts: NOW }, updated: {}, hourly: { periods: hours({ 14: 60 }) }, outlook: dry };
    const t = now(state, 44).lines.map(l => l.map(s => s.t).join(''));
    const i = t.findIndex(l => /No rain expected/.test(l));
    assert.ok(i >= 0);
    assert.match(t[i + 1], /^NEXT RAIN in ~14 hr/);
    assert.ok(t.every(l => l.length <= 44));
  } finally { Date.now = real; }
});
