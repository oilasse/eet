// Wake alarm and hourly chime. The alarm moves earlier when the forecast for the two hours
// after it calls for rain, storms, snow or ice, by an amount scaled to how bad it looks.
// Tones are synthesized: a digital beeper, an electromechanical buzzer and a striker bell.

export const TONES = ['BEEPER', 'BUZZER', 'BELL'];
export const DAY_KEYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

// ------------------------------------------------------------------ weather shift
// Worst weather in the NWS hourly periods between `from` and `to` (ms).
// Returns {min, label} or null.
export function weatherShift(periods, from, to) {
  let best = null;
  for (const p of periods || []) {
    const s = new Date(p.startTime).getTime(), e = new Date(p.endTime).getTime();
    if (e <= from || s >= to) continue;
    const pop = p.probabilityOfPrecipitation?.value ?? 0;
    const txt = (p.shortForecast || '').toLowerCase();
    if (pop < 30 && !/thunder|freezing|sleet|ice|snow/.test(txt)) continue;
    if (pop < 20) continue;
    const tempF = p.temperatureUnit === 'C' ? p.temperature * 9 / 5 + 32 : p.temperature;
    let hit = null;
    if (/freezing|sleet|ice|wintry/.test(txt) || (/rain|drizzle|shower/.test(txt) && tempF <= 32)) hit = { min: 30, label: 'ICE' };
    else if (/snow|flurr|blizzard/.test(txt)) hit = { min: 25, label: 'SNOW' };
    else if (/thunder|t-storm|heavy rain/.test(txt)) hit = { min: 20, label: 'STORMS' };
    else if (/rain|shower|drizzle/.test(txt)) hit = /light|drizzle|slight/.test(txt) || pop < 50 ? { min: 5, label: 'LT RAIN' } : { min: 10, label: 'RAIN' };
    if (hit && (!best || hit.min > best.min)) best = hit;
  }
  return best;
}

// ------------------------------------------------------------------ tones
let ctx = null, out = null, timer = null, until = 0, started = 0;

function bus(c) {
  if (ctx !== c) {
    ctx = c;
    out = ctx.createGain();
    out.gain.value = 0;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -8; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.2;
    out.connect(lim).connect(ctx.destination);
  }
  return out;
}

function env(g, t, a, dur, atk = 0.004, rel = 0.02) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(a, t + atk);
  g.gain.setValueAtTime(a, Math.max(t + atk, t + dur - rel));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

// digital clock beeper: piezo near 2.9 kHz, four quick beeps per group
function beeperCycle(t) {
  for (let k = 0; k < 4; k++) {
    const s = t + k * 0.13;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 2900;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2900; bp.Q.value = 3;
    const g = ctx.createGain(); env(g, s, 0.5, 0.07, 0.002, 0.01);
    o.connect(bp).connect(g).connect(out);
    o.start(s); o.stop(s + 0.08);
  }
  return 1.0;
}

// electromechanical buzzer: a rough, gritty 120 Hz rasp in half-second bursts
function buzzerCycle(t) {
  for (let k = 0; k < 2; k++) {
    const s = t + k * 0.9;
    const g = ctx.createGain(); env(g, s, 0.35, 0.55, 0.01, 0.03);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 900; pk.gain.value = 9; pk.Q.value = 1.5;
    lp.connect(pk).connect(g).connect(out);
    for (const [f, type, v] of [[120, 'sawtooth', 0.6], [240.7, 'square', 0.25], [361, 'sawtooth', 0.15]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const og = ctx.createGain(); og.gain.value = v;
      o.connect(og).connect(lp);
      o.start(s); o.stop(s + 0.6);
    }
  }
  return 1.8;
}

// striker bell: a hammer hitting a steel bell about 18 times a second, with inharmonic partials
function bellCycle(t) {
  const f0 = 1180, ring = 2.0, rate = 18;
  for (let k = 0; k < ring * rate; k++) {
    const s = t + k / rate + (Math.random() - 0.5) * 0.004;
    const a = 0.12 * (0.85 + Math.random() * 0.3);
    [[1, 1], [2.76, 0.5], [5.4, 0.25], [8.93, 0.12]].forEach(([m, v]) => {
      const o = ctx.createOscillator(); o.frequency.value = f0 * m * (1 + (Math.random() - 0.5) * 0.002);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(a * v, s + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.25 / m + 0.05);
      o.connect(g).connect(out);
      o.start(s); o.stop(s + 0.35);
    });
  }
  return ring + 1.4;
}

const CYCLE = { BEEPER: beeperCycle, BUZZER: buzzerCycle, BELL: bellCycle };

function loop(tone) {
  if (!timer) return;
  if (Date.now() > until) return stopTone();
  // starts at 30% and reaches full volume after 30 s
  const ramp = Math.min(1, 0.3 + 0.7 * (Date.now() - started) / 30e3);
  out.gain.setTargetAtTime(ramp, ctx.currentTime, 0.2);
  const len = (CYCLE[tone] || beeperCycle)(ctx.currentTime + 0.05);
  timer = setTimeout(() => loop(tone), len * 1000);
}

// ring until stopTone() or maxMs
export function ringTone(c, tone, maxMs = 600e3) {
  if (!c) return;
  stopTone();
  bus(c);
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS 17+ only */ }
  if (c.state !== 'running') c.resume().catch(() => {});
  started = Date.now();
  until = started + maxMs;
  timer = -1;
  loop(tone);
}
export function stopTone() {
  if (timer && timer !== -1) clearTimeout(timer);
  timer = null;
  if (out) out.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
}
export const toneRunning = () => !!timer;

// two soft beeps on the hour
export function chime(c) {
  if (!c || c.state !== 'running') return;
  bus(c);
  out.gain.cancelScheduledValues(c.currentTime);
  out.gain.setValueAtTime(1, c.currentTime);
  const t = c.currentTime + 0.05;
  for (const s of [t, t + 0.22]) {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 1568;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = 3136;
    const g = c.createGain(); env(g, s, 0.07, 0.11, 0.004, 0.06);
    const g2 = c.createGain(); g2.gain.value = 0.15;
    o.connect(g); o2.connect(g2).connect(g); g.connect(out);
    o.start(s); o2.start(s); o.stop(s + 0.13); o2.stop(s + 0.13);
  }
}
