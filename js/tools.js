// Calculator, unit converter and pay math for the command line. Pure functions.

// ------------------------------------------------------------------ calculator
// + - * / ^ ( ), postfix % (divide by 100), sqrt(), abs(), round(), pi, ANS
export function calc(expr, ans = 0) {
  const src = expr.replace(/\s+/g, '').replace(/[xX×]/g, '*').replace(/÷/g, '/').replace(/,/g, '');
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    let m;
    if ((m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(src.slice(i)))) { toks.push({ n: +m[0] }); i += m[0].length; continue; }
    if ((m = /^(sqrt|abs|round|floor|ceil|pi|ans)/i.exec(src.slice(i)))) {
      const w = m[0].toLowerCase();
      if (w === 'pi') toks.push({ n: Math.PI }); else if (w === 'ans') toks.push({ n: ans }); else toks.push({ f: w });
      i += m[0].length; continue;
    }
    if ('+-*/^()%'.includes(c)) { toks.push({ o: c }); i++; continue; }
    throw new Error(`can't read "${c}"`);
  }
  let p = 0;
  const peek = () => toks[p], take = () => toks[p++];
  const F = { sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil };
  function atom() {
    const t = take();
    if (!t) throw new Error('incomplete');
    if (t.n !== undefined) return t.n;
    if (t.f) { if (peek()?.o !== '(') throw new Error(`${t.f} needs ( )`); take(); const v = expr0(); if (take()?.o !== ')') throw new Error('missing )'); return F[t.f](v); }
    if (t.o === '(') { const v = expr0(); if (take()?.o !== ')') throw new Error('missing )'); return v; }
    if (t.o === '-') return -factor();
    if (t.o === '+') return factor();
    throw new Error(`unexpected ${t.o}`);
  }
  function postfix() {
    let v = atom();
    while (peek()?.o === '%') { take(); v /= 100; }
    // implied multiplication: 2(3), 2pi
    while (peek() && (peek().n !== undefined || peek().f || peek().o === '(')) v *= atom();
    return v;
  }
  function factor() {
    const b = postfix();
    if (peek()?.o === '^') { take(); return b ** factor(); }
    return b;
  }
  function term() {
    let v = factor();
    while (peek()?.o === '*' || peek()?.o === '/') { const o = take().o; const r = factor(); v = o === '*' ? v * r : v / r; }
    return v;
  }
  function expr0() {
    let v = term();
    while (peek()?.o === '+' || peek()?.o === '-') {
      const o = take().o;
      // a + b% means a plus b percent of a
      const save = p;
      const r = term();
      const pct = toks[p - 1]?.o === '%' && toks.slice(save, p).filter(t => t.o && t.o !== '%').length === 0;
      const rr = pct ? v * r : r;
      v = o === '+' ? v + rr : v - rr;
    }
    return v;
  }
  const v = expr0();
  if (p < toks.length) throw new Error('extra input');
  if (!Number.isFinite(v)) throw new Error('no finite answer');
  return v;
}
export function fmtNum(v) {
  if (Math.abs(v) >= 1e15 || (Math.abs(v) < 1e-6 && v !== 0)) return v.toExponential(6);
  return String(+v.toPrecision(12)).replace(/\B(?=(\d{3})+(?!\d))/g, m => m);
}

// ------------------------------------------------------------------ units
const U = {};
const def = (dim, factor, ...names) => { for (const n of names) U[n.toLowerCase()] = { dim, f: factor, name: names[0] }; };
// length (m)
def('len', 0.001, 'mm', 'millimeter', 'millimeters'); def('len', 0.01, 'cm', 'centimeter', 'centimeters'); def('len', 1, 'm', 'meter', 'meters', 'metre', 'metres');
def('len', 1000, 'km', 'kilometer', 'kilometers'); def('len', 0.0254, 'in', 'inch', 'inches', '"'); def('len', 0.3048, 'ft', 'foot', 'feet', "'");
def('len', 0.9144, 'yd', 'yard', 'yards'); def('len', 1609.344, 'mi', 'mile', 'miles'); def('len', 1852, 'nmi', 'nauticalmile');
// mass (kg)
def('mass', 0.001, 'g', 'gram', 'grams'); def('mass', 1, 'kg', 'kilogram', 'kilograms', 'kilo', 'kilos'); def('mass', 0.028349523125, 'oz', 'ounce', 'ounces');
def('mass', 0.45359237, 'lb', 'lbs', 'pound', 'pounds'); def('mass', 6.35029318, 'st', 'stone'); def('mass', 1000, 't', 'tonne', 'tonnes'); def('mass', 907.18474, 'ton', 'tons');
// volume (l)
def('vol', 0.001, 'ml', 'milliliter', 'milliliters'); def('vol', 1, 'l', 'liter', 'liters', 'litre', 'litres'); def('vol', 0.00492892, 'tsp', 'teaspoon', 'teaspoons');
def('vol', 0.0147868, 'tbsp', 'tablespoon', 'tablespoons'); def('vol', 0.0295735, 'floz', 'fl.oz'); def('vol', 0.236588, 'cup', 'cups');
def('vol', 0.473176, 'pt', 'pint', 'pints'); def('vol', 0.946353, 'qt', 'quart', 'quarts'); def('vol', 3.78541, 'gal', 'gallon', 'gallons');
// speed (m/s)
def('spd', 1, 'm/s', 'mps'); def('spd', 1 / 3.6, 'km/h', 'kmh', 'kph'); def('spd', 0.44704, 'mph'); def('spd', 0.514444, 'kt', 'kts', 'knot', 'knots');
// time (s)
def('time', 1, 's', 'sec', 'secs', 'second', 'seconds'); def('time', 60, 'min', 'mins', 'minute', 'minutes'); def('time', 3600, 'h', 'hr', 'hrs', 'hour', 'hours');
def('time', 86400, 'day', 'days'); def('time', 604800, 'wk', 'week', 'weeks');
// data (bytes)
def('data', 1, 'b', 'byte', 'bytes'); def('data', 1e3, 'kb'); def('data', 1e6, 'mb'); def('data', 1e9, 'gb'); def('data', 1e12, 'tb');
// area (m2)
def('area', 1, 'm2', 'sqm'); def('area', 0.092903, 'ft2', 'sqft'); def('area', 4046.86, 'acre', 'acres'); def('area', 10000, 'ha', 'hectare', 'hectares'); def('area', 1e6, 'km2'); def('area', 2589988, 'mi2', 'sqmi');
// energy / power / pressure
def('pow', 1, 'w', 'watt', 'watts'); def('pow', 1000, 'kw'); def('pow', 745.7, 'hp');
def('pres', 1, 'hpa', 'mb', 'mbar'); def('pres', 33.8639, 'inhg'); def('pres', 68.9476, 'psi'); def('pres', 1013.25, 'atm'); def('pres', 10, 'kpa');
const TEMP = { f: 'F', c: 'C', k: 'K', fahrenheit: 'F', celsius: 'C', kelvin: 'K', degf: 'F', degc: 'C' };

function toC(v, u) { return u === 'C' ? v : u === 'F' ? (v - 32) * 5 / 9 : v - 273.15; }
function fromC(v, u) { return u === 'C' ? v : u === 'F' ? v * 9 / 5 + 32 : v + 273.15; }

// "30 km mi", "72F C", "5 ft 10 in cm", "3 cups to ml"
export function convert(text) {
  const t = text.trim().toLowerCase().replace(/\s+to\s+|(?<=[a-z'"])\s+in\s+(?=[a-z/'"]+\s*$)/, ' ').replace(/(\d)([a-z'"])/g, '$1 $2');
  const words = t.split(/\s+/);
  const target = words.pop();
  const pairs = [];
  for (let i = 0; i < words.length; i += 2) {
    const v = +words[i];
    if (!Number.isFinite(v) || words[i + 1] == null) throw new Error('Usage: CONVERT 30 km mi, CONVERT 72F C, CONVERT 5 ft 10 in cm');
    pairs.push([v, words[i + 1]]);
  }
  if (!pairs.length) throw new Error('Usage: CONVERT 30 km mi');
  if (TEMP[target] || TEMP[pairs[0][1]]) {
    const from = TEMP[pairs[0][1]], to = TEMP[target];
    if (!from || !to || pairs.length > 1) throw new Error('Temperature: CONVERT 72F C');
    const r = fromC(toC(pairs[0][0], from), to);
    return `${pairs[0][0]}${from} = ${+r.toFixed(2)}${to}`;
  }
  const tu = U[target];
  if (!tu) throw new Error(`unknown unit "${target}"`);
  let base = 0;
  for (const [v, u] of pairs) {
    const uu = U[u];
    if (!uu) throw new Error(`unknown unit "${u}"`);
    if (uu.dim !== tu.dim) throw new Error(`can't turn ${uu.name} into ${tu.name}`);
    base += v * uu.f;
  }
  const r = base / tu.f;
  // feet and inches together for lengths in ft
  let extra = '';
  if (tu.name === 'ft' && r % 1) extra = ` (${Math.floor(r)} ft ${+((r % 1) * 12).toFixed(1)} in)`;
  return `${pairs.map(([v, u]) => `${v} ${U[u].name}`).join(' ')} = ${+r.toPrecision(6)} ${tu.name}${extra}`;
}

// ------------------------------------------------------------------ pay and time
// "8:55 AM 5:30 PM [BREAK 30]" -> {min, text}
export function between(text) {
  const t = text.trim().toUpperCase().replace(/\s*(AM|PM|A|P)\b/g, '$1');
  const m = /^(\d{1,2})(?::(\d{2}))?(AM|PM|A|P)?\s+(?:TO\s+|-\s*)?(\d{1,2})(?::(\d{2}))?(AM|PM|A|P)?(?:\s+BREAK\s+(\d+))?$/.exec(t);
  if (!m) throw new Error('Usage: HOURS 8:55 AM 5:30 PM, HOURS 9 AM 5 PM BREAK 30');
  const tm = (h, mi, ap) => { h = +h % 12 + (ap && ap[0] === 'P' ? 12 : 0); if (!ap) h = +h; return h * 60 + +(mi || 0); };
  const a = tm(m[1], m[2], m[3]);
  let b = tm(m[4], m[5], m[6]);
  // no AM/PM on the end time: take the reading that makes the shorter span
  if (!m[6] && +m[4] <= 12 && b <= a && b + 720 > a) b += 720;
  let min = (b - a + 1440) % 1440;
  const brk = +(m[7] || 0);
  min -= brk;
  if (min <= 0) throw new Error('That span is empty');
  return { min, text: `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} (${(min / 60).toFixed(2)} h)${brk ? ` after a ${brk} min break` : ''}` };
}

// "23.5 h 15.25", "23.5 15.25", "23.5h $15.25" -> text
export function pay(text) {
  const nums = text.replace(/[$,]/g, '').match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) throw new Error('Usage: PAY 23.5 h 15.25 (hours, hourly rate)');
  const h = +nums[0], r = +nums[1];
  const ot = /\bOT\b|OVERTIME/i.test(text) && h > 40 ? (h - 40) * r * 0.5 : 0;
  return { value: h * r + ot, text: `${h} h x $${r.toFixed(2)} = $${(h * r + ot).toFixed(2)}${ot ? ` (incl. $${ot.toFixed(2)} overtime over 40 h)` : ''} before taxes` };
}

// "42.80 20%", "42.80 18 SPLIT 3"
export function tip(text) {
  const t = text.replace(/[$,]/g, '').toUpperCase();
  const m = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%?(?:\s+SPLIT\s+(\d+))?$/.exec(t.trim());
  if (!m) throw new Error('Usage: TIP 42.80 20%, TIP 42.80 18% SPLIT 3');
  const bill = +m[1], pct = +m[2], n = +(m[3] || 1);
  const tp = bill * pct / 100, tot = bill + tp;
  return { value: tot, text: `Tip $${tp.toFixed(2)}, total $${tot.toFixed(2)}${n > 1 ? `, $${(tot / n).toFixed(2)} each for ${n}` : ''}` };
}
