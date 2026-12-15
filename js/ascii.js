// ASCII art: sky icons, block-letter font, charts, compass, logo, dot matrix.
// Everything here is printable 7-bit ASCII.

import { seg } from './text.js?v=202612150104';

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
export const ICON_W = 13;

export function icon(text, isDay = true) {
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

// 5-row block font
const FONT = {
  '0': [' ### ', '#   #', '#   #', '#   #', ' ### '],
  '1': ['  #  ', ' ##  ', '  #  ', '  #  ', ' ### '],
  '2': [' ### ', '#   #', '  ## ', ' #   ', '#####'],
  '3': ['#### ', '    #', ' ### ', '    #', '#### '],
  '4': ['#   #', '#   #', '#####', '    #', '    #'],
  '5': ['#####', '#    ', '#### ', '    #', '#### '],
  '6': [' ### ', '#    ', '#### ', '#   #', ' ### '],
  '7': ['#####', '    #', '   # ', '  #  ', '  #  '],
  '8': [' ### ', '#   #', ' ### ', '#   #', ' ### '],
  '9': [' ### ', '#   #', ' ####', '    #', ' ### '],
  'F': ['#####', '#    ', '#### ', '#    ', '#    '],
  'C': [' ####', '#    ', '#    ', '#    ', ' ####'],
  '-': ['    ', '    ', '### ', '    ', '    '],
  'W': ['#   #', '#   #', '# # #', '## ##', '#   #'],
  'A': [' ### ', '#   #', '#####', '#   #', '#   #'],
  'R': ['#### ', '#   #', '#### ', '#  # ', '#   #'],
  'N': ['#   #', '##  #', '# # #', '#  ##', '#   #'],
  'I': ['#####', '  #  ', '  #  ', '  #  ', '#####'],
  'G': [' ####', '#    ', '#  ##', '#   #', ' ####'],
  '?': [' ### ', '#   #', '  ## ', '     ', '  #  '],
  ':': ['   ', ' # ', '   ', ' # ', '   '],
  ' ': ['   ', '   ', '   ', '   ', '   '],
};

// Block text at an integer scale (each cell becomes s x s).
export function bigTextScaled(str, s = 1) {
  const rows = bigText(str);
  if (s === 1) return rows;
  const out = [];
  for (const r of rows) {
    const wide = [...r].map(ch => ch.repeat(s)).join('');
    for (let i = 0; i < s; i++) out.push(wide);
  }
  return out;
}

export function bigText(s) {
  const rows = ['', '', '', '', ''];
  [...String(s).toUpperCase()].forEach((ch, i) => {
    const g = FONT[ch] || FONT['?'];
    for (let r = 0; r < 5; r++) rows[r] += (i ? ' ' : '') + g[r];
  });
  return rows;
}

// Temperature chart: one column per hour; '#' full cell, ':' half cell.
export function tempChart(values, rows = 6) {
  const nums = values.filter(v => v != null);
  if (!nums.length) return null;
  const lo = Math.min(...nums), hi = Math.max(...nums);
  const span = Math.max(hi - lo, 1);
  const steps = rows * 2;
  const levels = values.map(v => (v == null ? 0 : 1 + Math.round(((v - lo) / span) * (steps - 1))));
  const lines = [];
  for (let r = rows - 1; r >= 0; r--) {
    let line = '';
    for (const lv of levels) line += lv >= r * 2 + 2 ? '#' : lv >= r * 2 + 1 ? ':' : ' ';
    lines.push(line);
  }
  return { lines, lo, hi };
}

export function precipBars(values) {
  return values.map(v => {
    if (v == null || v <= 0) return '_';
    if (v <= 20) return '.';
    if (v <= 40) return '-';
    if (v <= 60) return '=';
    return '#';
  }).join('');
}

// Compass rose as lines, with the spoke the wind blows from highlighted.
export function compass(deg) {
  const grid = ['    N    ', '  \\ | /  ', 'W - + - E', '  / | \\  ', '    S    '];
  const spokes = [[1, 4], [1, 6], [2, 6], [3, 6], [3, 4], [3, 2], [2, 2], [1, 2]];
  let on = null;
  if (deg != null && !isNaN(deg)) on = spokes[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  return grid.map((row, r) => {
    if (!on || on[0] !== r) return [seg(row, 'mid')];
    return [seg(row.slice(0, on[1]), 'mid'), seg(row[on[1]], 'hi'), seg(row.slice(on[1] + 1), 'mid')];
  });
}

// Shutter mark for the header: 5 rows x 10 columns of custom sub-cell glyphs (U+E000-U+E0FF,
// 2 x 4 solid sub-cells each, added to vendor/fonts/DejaVuSansMono.woff2 by tools/mkfont.py).
export const LOGO = [
  '\uE000\uE080\uE0F0\uE040\uE02F\uE0FF\uE0FC\uE000\uE000\uE000',
  '\uE028\uE03F\uE01F\uE02F\uE014\uE00A\uE007\uE000\uE0FF\uE054',
  '\uE0F0\uE0F8\uE07C\uE000\uE000\uE000\uE000\uE03E\uE01F\uE00F',
  '\uE02A\uE0FF\uE000\uE0E0\uE050\uE028\uE0F4\uE0F8\uE0FC\uE014',
  '\uE000\uE000\uE000\uE03F\uE0FF\uE0F4\uE002\uE00F\uE001\uE000',
];
