// Small localStorage wrapper. Storage can be unavailable (private modes, embedded views),
// so every access is guarded and falls back to in-memory values.

const PREFIX = 'eet.';

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

export const settings = Object.assign(
  { units: 'us', crt: true, sound: true, radarTint: 'amber', spcOverlay: true },
  load('settings', {})
);
settings.push = Object.assign(
  { on: false, types: { warnings: true, watches: true, arrival: true, precip: true, lightning: true, cells: true }, places: {}, quiet: { on: false, start: '22:00', end: '07:00' }, ltgMi: 10 },
  settings.push || {}
);
if (settings.push.types.lightning === undefined) settings.push.types.lightning = true;
if (settings.push.types.cells === undefined) settings.push.types.cells = true;
if (![10, 20, 30].includes(settings.push.ltgMi)) settings.push.ltgMi = 10;

if (!['off', 'vis', 'ir', 'wv'].includes(settings.sat)) settings.sat = 'off';
if (!['MOSAIC', 'N0B', 'N0S'].includes(settings.radarProduct)) settings.radarProduct = 'MOSAIC';
settings.alarm = Object.assign({ on: false, time: '06:30', days: [true, true, true, true, true, true, true], tone: 'BEEPER', shift: true }, settings.alarm || {});
export const FEED_PRESETS = [
  { name: 'AP', url: 'https://flipboard.com/@associatedpress/top-stories-u7govdf1z.rss', on: true },
  { name: 'NPR', url: 'https://feeds.npr.org/1001/rss.xml', on: true },
  { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', on: false },
  { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', on: false },
  { name: 'Hacker News', url: 'https://hnrss.org/frontpage', on: false },
];
settings.news = Object.assign({ feeds: FEED_PRESETS.map(f => ({ ...f })), ticker: true }, settings.news || {});
if (settings.timerWarn == null) settings.timerWarn = 15;
if (!Array.isArray(settings.countdowns)) settings.countdowns = [];
settings.holidays = Object.assign({ on: true, sound: true, own: [] }, settings.holidays || {});
settings.nye = Object.assign({ video: null, file: null }, settings.nye || {});
settings.chime = Object.assign({ on: false }, settings.chime || {});
// Lines under the conditions on the clock, in order. 'run' (work): only during a shift.
export const CLOCK_LINES = [
  ['work', 'Work', 'run'], ['timers', 'Running timers', true], ['hours', 'Next hours', true], ['rain', 'Rain today', true], ['tomorrow', 'Tomorrow, evenings', true],
  ['wear', 'What to wear', false], ['ride', 'Ride window', false], ['todos', 'To-dos', false], ['world', 'World clocks', false], ['system', 'Sleep system', false],
];
settings.clockLines = (Array.isArray(settings.clockLines) ? settings.clockLines : []).filter(x => CLOCK_LINES.some(c => c[0] === x.id));
for (const [id, , on] of CLOCK_LINES) if (!settings.clockLines.some(x => x.id === id)) settings.clockLines.push({ id, on });
settings.ambient = Object.assign({ on: false, vol: 3, mode: 'outside', mix: false, drone: true, droneVol: 3, sleep: 0 }, settings.ambient || {});
settings.brief = Object.assign({ on: false, time: '07:55' }, settings.brief || {});

export function saveSettings() {
  save('settings', settings);
}
