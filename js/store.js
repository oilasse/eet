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

export function saveSettings() {
  save('settings', settings);
}
