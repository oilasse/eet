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
settings.chime = Object.assign({ on: false }, settings.chime || {});
settings.ambient = Object.assign({ on: false, vol: 3, mode: 'outside', mix: false }, settings.ambient || {});
settings.brief = Object.assign({ on: false, time: '07:55' }, settings.brief || {});

export function saveSettings() {
  save('settings', settings);
}
