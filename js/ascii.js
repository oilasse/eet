// ASCII icons and text graphs.

import { esc } from './util.js';

const ICONS = {
  clearDay: [
    '   \\  |  /   ',
    '    .---.    ',
    ' --(     )-- ',
    "    `---'    ",
    '   /  |  \\   ',
  ],
  clearNight: [
    '     _..     ',
    "   .' .'     ",
    '  |  |    *  ',
    "   '. '.__   ",
    "     `'''    ",
  ],
  partlyDay: [
    '  \\  |       ',
    ' --.-.  .-.  ',
    '  (  .-(   ).',
    '  /(___(____)',
    '             ',
  ],
  partlyNight: [
    "   .'        ",
    '  |  | .-.   ',
    "   '.-(   ). ",
    '    (___(__) ',
    '             ',
  ],
  cloudy: [
    '             ',
    '     .--.    ',
    '  .-(    ).  ',
    ' (___.__)__) ',
    '             ',
  ],
  rain: [
    '     .-.     ',
    '    (   ).   ',
    '   (___(__)  ',
    "    ' ' ' '  ",
    "   ' ' ' '   ",
  ],
  thunder: [
    '     .-.     ',
    '    (   ).   ',
    '   (___(__)  ',
    "    ' /_ '   ",
    "   '  /' '   ",
  ],
  snow: [
    '     .-.     ',
    '    (   ).   ',
    '   (___(__)  ',
    '    *  *  *  ',
    '   *  *  *   ',
  ],
  mix: [
    '     .-.     ',
    '    (   ).   ',
    '   (___(__)  ',
    "    ' * ' *  ",
    "   * ' * '   ",
  ],
  fog: [
    '             ',
    ' _ - _ - _ - ',
    '  _ - _ - _  ',
    ' _ - _ - _ - ',
    '             ',
  ],
  wind: [
    '      __     ',
    '  ~~~~  \\    ',
    ' ~~~~~~~~/   ',
    '  ~~~~~~~\\   ',
    '        _/   ',
  ],
  unknown: [
    '             ',
    '    .---.    ',
    '    | ? |    ',
    "    '---'    ",
    '             ',
  ],
};

export function iconFor(text, isDay = true) {
  const t = (text || '').toLowerCase();
  if (!t) return ICONS.unknown;
  if (/thunder|t-storm|tstm/.test(t)) return ICONS.thunder;
  if (/sleet|freezing|ice|wintry/.test(t)) return ICONS.mix;
  if (/snow|flurr|blizzard/.test(t)) return ICONS.snow;
  if (/rain|shower|drizzle|precip/.test(t)) return ICONS.rain;
  if (/fog|haze|smoke|mist|dust/.test(t)) return ICONS.fog;
  if (/windy|breezy|blustery/.test(t) && !/cloud|overcast/.test(t)) return ICONS.wind;
  if (/partly|mostly sunny|mostly clear|few clouds|scattered clouds/.test(t)) return isDay ? ICONS.partlyDay : ICONS.partlyNight;
  if (/cloud|overcast/.test(t)) return ICONS.cloudy;
  if (/sunny|clear|fair/.test(t)) return isDay ? ICONS.clearDay : ICONS.clearNight;
  return ICONS.unknown;
}

export function iconHTML(text, isDay) {
  return `<pre class="icon">${esc(iconFor(text, isDay).join('\n'))}</pre>`;
}

// Temperature chart: one column per hour, half-block resolution.
export function tempChart(values, rows = 6) {
  const nums = values.filter(v => v != null);
  if (!nums.length) return '';
  const lo = Math.min(...nums), hi = Math.max(...nums);
  const span = Math.max(hi - lo, 1);
  const steps = rows * 2;
  const levels = values.map(v => (v == null ? 0 : 1 + Math.round(((v - lo) / span) * (steps - 1))));
  const lines = [];
  for (let r = rows - 1; r >= 0; r--) {
    let line = '';
    for (const lv of levels) {
      const full = r * 2 + 2, half = r * 2 + 1;
      line += lv >= full ? '█' : lv >= half ? '▄' : ' ';
    }
    lines.push(line);
  }
  return { lines, lo, hi };
}

const BARS = ' ▁▂▃▄▅▆▇█';
export function precipBars(values) {
  return values.map(v => (v == null || v <= 0 ? '·' : BARS[Math.max(1, Math.round((v / 100) * 8))])).join('');
}

// Compass rose, highlighting the spoke the wind blows from.
export function compassHTML(deg) {
  const grid = [
    '    N    '.split(''),
    '  \\ | /  '.split(''),
    'W - + - E'.split(''),
    '  / | \\  '.split(''),
    '    S    '.split(''),
  ];
  const spokes = [[1, 4], [1, 6], [2, 6], [3, 6], [3, 4], [3, 2], [2, 2], [1, 2]];
  let on = null;
  if (deg != null && !isNaN(deg)) on = spokes[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  return '<pre class="compass">' + grid.map((row, r) =>
    row.map((ch, c) => (on && on[0] === r && on[1] === c ? `<span class="on">${esc(ch)}</span>` : esc(ch))).join('')
  ).join('\n') + '</pre>';
}
