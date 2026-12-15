// Night ambience for the clock, synthesized from the current weather: rain on the roof,
// wind that follows the real speed and gusts, thunder for nearby lightning (rumble shaped by
// distance, arriving about 5 seconds per mile after the flash), and crickets on calm, clear,
// warm nights, chirping at the rate the temperature implies (Dolbear's law).

let ctx = null;
let out = null;
let nodes = null;
let timers = [];
let cond = null;
let running = false;

function noiseBuffer(seconds, color) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0, b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (color === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    else if (color === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11;
    } else d[i] = w;
  }
  return buf;
}

function loop(buf) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.loop = true;
  s.loopStart = 0; s.loopEnd = buf.duration;
  s.start(0, Math.random() * buf.duration);
  return s;
}

function build() {
  out = ctx.createGain();
  out.gain.value = 0;
  // a gentle limiter so close thunder at high volume doesn't clip
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -10; lim.knee.value = 6; lim.ratio.value = 8; lim.attack.value = 0.005; lim.release.value = 0.3;
  out.connect(lim).connect(ctx.destination);
  const pink = noiseBuffer(4, 'pink'), brown = noiseBuffer(6, 'brown');

  // rain bed: pink noise, band-limited like rain on a roof
  const rainSrc = loop(pink);
  const rhp = ctx.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 350;
  const rlp = ctx.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 5200;
  const rain = ctx.createGain(); rain.gain.value = 0;
  rainSrc.connect(rhp).connect(rlp).connect(rain).connect(out);

  // wind: brown noise through a moving band-pass
  const windSrc = loop(brown);
  const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 420; wbp.Q.value = 0.9;
  const wind = ctx.createGain(); wind.gain.value = 0;
  windSrc.connect(wbp).connect(wind).connect(out);

  // crickets and thunder are scheduled one-shots
  const fx = ctx.createGain(); fx.gain.value = 1; fx.connect(out);
  nodes = { rain, wind, wbp, rlp, fx, srcs: [rainSrc, windSrc] };
}

// one raindrop tick
function drop(level) {
  const t = ctx.currentTime;
  const s = ctx.createBufferSource();
  s.buffer = nodes.click || (nodes.click = noiseBuffer(0.04, 'white'));
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
  bp.frequency.value = 1800 + Math.random() * 4200; bp.Q.value = 6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.05 + 0.12 * Math.random() * level, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.04);
  s.connect(bp).connect(g).connect(nodes.fx);
  s.start(t); s.stop(t + 0.08);
}

// a cricket chirp: a few short pulses of a ~4.5 kHz tone
function chirp(pitch, pan) {
  const t = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = pitch;
  const g = ctx.createGain(); g.gain.value = 0;
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (p) p.pan.value = pan;
  for (let k = 0; k < 3; k++) {
    const s = t + k * 0.045;
    g.gain.setValueAtTime(0, s);
    g.gain.linearRampToValueAtTime(0.035, s + 0.006);
    g.gain.linearRampToValueAtTime(0, s + 0.03);
  }
  o.connect(g);
  (p ? g.connect(p) : g).connect(nodes.fx);
  o.start(t); o.stop(t + 0.2);
}

// thunder from a strike `mi` miles away: closer is louder, sharper and brighter
function thunder(mi) {
  const t = ctx.currentTime;
  const dur = 4 + Math.min(6, mi / 3);
  const s = ctx.createBufferSource();
  s.buffer = nodes.boom || (nodes.boom = noiseBuffer(12, 'brown'));
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.value = Math.max(90, 900 - mi * 28);
  const g = ctx.createGain();
  const peak = Math.min(0.9, 0.12 + 2.5 / Math.max(1, mi));
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak * (mi < 3 ? 1 : 0.5), t + (mi < 3 ? 0.03 : 0.4));
  // a few rolls on the way down
  let at = t + 0.5;
  for (let k = 0; k < 3 + Math.floor(Math.random() * 3); k++) {
    at += 0.4 + Math.random() * (dur / 5);
    g.gain.exponentialRampToValueAtTime(peak * (0.3 + Math.random() * 0.6), at);
  }
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(lp).connect(g).connect(nodes.fx);
  s.start(t, Math.random() * 4); s.stop(t + dur + 0.1);
}

function schedule() {
  timers.forEach(clearTimeout);
  timers = [];
  const c = cond;
  if (!c) return;
  // rain drops
  const wet = c.rain > 0;
  const dropLoop = () => {
    if (!running || !cond || cond.rain <= 0) return;
    drop(cond.rain);
    timers.push(setTimeout(dropLoop, (40 + Math.random() * 260) / Math.max(0.3, cond.rain)));
  };
  if (wet) dropLoop();
  // crickets: Dolbear's law, chirps per minute = 4 * (F - 40)
  if (c.crickets) {
    const perMin = Math.max(20, Math.min(220, 4 * (c.tempF - 40)));
    [[4400, -0.5], [4700, 0.4], [4250, 0.1]].forEach(([pitch, pan], i) => {
      const go = () => {
        if (!running || !cond || !cond.crickets) return;
        chirp(pitch + Math.random() * 60, pan);
        timers.push(setTimeout(go, (60000 / perMin) * (0.85 + Math.random() * 0.3)));
      };
      timers.push(setTimeout(go, 400 * i + Math.random() * 900));
    });
  }
  // thunder: strikes at the observed rate, sound delayed by distance
  if (c.ltg) {
    const next = () => {
      if (!running || !cond || !cond.ltg) return;
      const L = cond.ltg;
      const mi = L.nearest + Math.random() * Math.max(0, Math.min(30, L.nearest + 12) - L.nearest);
      timers.push(setTimeout(() => running && thunder(mi), mi * 4700));
      const perMin = Math.max(0.3, Math.min(6, L.count / 15));
      timers.push(setTimeout(next, (60000 / perMin) * (0.5 + Math.random())));
    };
    timers.push(setTimeout(next, 2000 + Math.random() * 6000));
  }
}

// c: {rain 0..1, windMph, gustMph, snow, crickets, tempF, ltg:{nearest, count}|null}
export function update(c) {
  const prev = cond;
  cond = c;
  if (!running) return;
  const t = ctx.currentTime;
  nodes.rain.gain.setTargetAtTime(c.rain ? 0.08 + 0.25 * c.rain : 0, t, 2);
  nodes.rlp.frequency.setTargetAtTime(3500 + 3000 * c.rain, t, 2);
  const sig = (a, b) => JSON.stringify([a?.rain > 0, a?.crickets, !!a?.ltg, Math.round((a?.tempF || 0) / 5)]) !== JSON.stringify([b?.rain > 0, b?.crickets, !!b?.ltg, Math.round((b?.tempF || 0) / 5)]);
  if (sig(prev, c)) schedule();
}

// wind gusts: re-aimed a few times a second
function gustTick() {
  if (!running || !cond) return;
  const t = ctx.currentTime;
  const base = Math.min(1, (cond.windMph || 0) / 30);
  const gust = Math.min(1, ((cond.gustMph || cond.windMph || 0) - (cond.windMph || 0)) / 20);
  const swell = Math.random() < 0.15 ? gust : 0;
  const level = cond.snow ? 0.04 + base * 0.08 : base * 0.22 + swell * 0.18;
  nodes.wind.gain.setTargetAtTime(level * (0.7 + Math.random() * 0.6), t, 0.8);
  nodes.wbp.frequency.setTargetAtTime(280 + base * 380 + swell * 300 + Math.random() * 80, t, 0.8);
  timers.push(setTimeout(gustTick, 400 + Math.random() * 500));
}

export function start(audioCtx, volume) {
  if (running) return setVolume(volume);
  ctx = audioCtx;
  if (!ctx) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS 17+ only */ }
  if (!nodes) build();
  running = true;
  out.gain.cancelScheduledValues(ctx.currentTime);
  out.gain.setTargetAtTime(gainFor(volume), ctx.currentTime, 4);    // slow fade in
  const c = cond;
  cond = null;
  if (c) update(c);                  // apply levels now; also schedules drops, crickets, thunder
  else schedule();
  gustTick();
}

export function stop(fadeSec = 4) {
  if (!running) return;
  running = false;
  timers.forEach(clearTimeout);
  timers = [];
  out.gain.setTargetAtTime(0, ctx.currentTime, fadeSec / 3);
}

const gainFor = v => [0, 0.3, 0.6, 1, 1.5, 2.2][Math.max(0, Math.min(5, v | 0))];
export function setVolume(v) { if (running) out.gain.setTargetAtTime(gainFor(v), ctx.currentTime, 0.5); }
export const isRunning = () => running;
