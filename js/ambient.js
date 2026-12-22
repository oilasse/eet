// Night ambience for the clock, synthesized from the current weather: rain on the roof,
// wind that follows the real speed and gusts, thunder for nearby lightning (rumble shaped by
// distance, arriving about 5 seconds per mile after the flash), and crickets on calm, clear,
// warm nights, chirping at the rate the temperature implies (Dolbear's law).
// Inside mode puts all of that behind a window (muffled, with rain tapping the glass and
// strong gusts rattling the pane) and adds the terminal itself: a cooling fan, faint mains
// hum, drive seeks when data comes in and relay clicks when the log prints.

import * as drone from './drone.js?v=202612212207';

let ctx = null;
let out = null;
let nodes = null;
let timers = [];
let cond = null;
let running = false;
let mode = 'outside';
let mix = false;
let droneOn = true, droneVol = 3;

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
  drone.build(ctx, out);

  // weather bus: wide open outside, a closed window inside
  const wall = ctx.createBiquadFilter(); wall.type = 'lowpass'; wall.frequency.value = 20000; wall.Q.value = 0.5;
  const wx = ctx.createGain(); wx.gain.value = 1;
  wx.connect(wall).connect(out);
  // things that happen at the glass itself (taps, rattles) and the machine room
  const glass = ctx.createGain(); glass.gain.value = 0; glass.connect(out);
  const mach = ctx.createGain(); mach.gain.value = 0; mach.connect(out);

  // fan: low broadband air with a faint blade tone, slowly wavering
  const fanSrc = loop(brown);
  const fhp = ctx.createBiquadFilter(); fhp.type = 'highpass'; fhp.frequency.value = 60;
  const flp = ctx.createBiquadFilter(); flp.type = 'lowpass'; flp.frequency.value = 380;
  const fan = ctx.createGain(); fan.gain.value = 0.055;
  fanSrc.connect(fhp).connect(flp).connect(fan).connect(mach);
  const fanAir = loop(pink);
  const fabp = ctx.createBiquadFilter(); fabp.type = 'bandpass'; fabp.frequency.value = 900; fabp.Q.value = 0.7;
  const fanAirG = ctx.createGain(); fanAirG.gain.value = 0.02;
  fanAir.connect(fabp).connect(fanAirG).connect(mach);
  const blade = ctx.createOscillator(); blade.type = 'triangle'; blade.frequency.value = 97;
  const bladeG = ctx.createGain(); bladeG.gain.value = 0.004;
  blade.connect(bladeG).connect(mach); blade.start();
  const wob = ctx.createOscillator(); wob.frequency.value = 0.07;
  const wobG = ctx.createGain(); wobG.gain.value = 0.01;
  wob.connect(wobG).connect(fan.gain); wob.start();
  // mains hum: 60 Hz and a couple of harmonics, barely there
  const hums = [[60, 0.006], [120, 0.004], [180, 0.0015]].map(([f, a]) => {
    const o = ctx.createOscillator(); o.frequency.value = f;
    const g = ctx.createGain(); g.gain.value = a;
    o.connect(g).connect(mach); o.start();
    return o;
  });

  // rain bed: pink noise, band-limited like rain on a roof
  const rainSrc = loop(pink);
  const rhp = ctx.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 350;
  const rlp = ctx.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 5200;
  const rain = ctx.createGain(); rain.gain.value = 0;
  rainSrc.connect(rhp).connect(rlp).connect(rain).connect(wx);

  // wind: brown noise through a moving band-pass
  const windSrc = loop(brown);
  const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 420; wbp.Q.value = 0.9;
  const wind = ctx.createGain(); wind.gain.value = 0;
  windSrc.connect(wbp).connect(wind).connect(wx);

  // crickets and thunder are scheduled one-shots
  const fx = ctx.createGain(); fx.gain.value = 1; fx.connect(wx);
  nodes = { rain, wind, wbp, rlp, fx, wx, wall, glass, mach, srcs: [rainSrc, windSrc, fanSrc, fanAir, blade, wob, ...hums] };
  applyMode(0);
}

// one raindrop tick
function drop(level) {
  if (mode === 'inside') return tap(level);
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

// a raindrop on the window: a tiny bright tick with a short glassy ring
function tap(level) {
  const t = ctx.currentTime;
  const s = ctx.createBufferSource();
  s.buffer = nodes.click || (nodes.click = noiseBuffer(0.04, 'white'));
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
  bp.frequency.value = 2600 + Math.random() * 3400; bp.Q.value = 14;
  const g = ctx.createGain();
  const a = (0.04 + 0.08 * Math.random() * level) * (Math.random() < 0.15 ? 1.8 : 1);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(a, t + 0.001);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.02 + Math.random() * 0.03);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (p) p.pan.value = Math.random() * 1.4 - 0.7;
  s.connect(bp).connect(g);
  (p ? g.connect(p) : g).connect(nodes.glass);
  s.start(t); s.stop(t + 0.06);
}

// a gust against the window: the pane buzzes in its frame for a moment
function rattle(strength) {
  const t = ctx.currentTime;
  const n = 6 + Math.floor(strength * 14 + Math.random() * 6);
  const rate = 16 + Math.random() * 10;
  for (let k = 0; k < n; k++) {
    const at = t + k / rate + Math.random() * 0.012;
    const env = Math.sin(Math.PI * (k + 0.5) / n);
    const s = ctx.createBufferSource();
    s.buffer = nodes.click || (nodes.click = noiseBuffer(0.04, 'white'));
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 260 + Math.random() * 220; bp.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.0002 + 0.12 * strength * env, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.025);
    s.connect(bp).connect(g).connect(nodes.glass);
    s.start(at); s.stop(at + 0.05);
  }
}

// a drive seek burst: a run of short head ticks with a little whirr under it
function seekBurst(count) {
  const t = ctx.currentTime;
  const n = count || 4 + Math.floor(Math.random() * 9);
  let at = t;
  const whirr = ctx.createOscillator(); whirr.type = 'sawtooth'; whirr.frequency.value = 180 + Math.random() * 60;
  const wlp = ctx.createBiquadFilter(); wlp.type = 'lowpass'; wlp.frequency.value = 500;
  const wg = ctx.createGain(); wg.gain.value = 0;
  for (let k = 0; k < n; k++) {
    at += 0.018 + Math.random() * (Math.random() < 0.2 ? 0.12 : 0.04);
    const s = ctx.createBufferSource();
    s.buffer = nodes.click || (nodes.click = noiseBuffer(0.04, 'white'));
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 1400 + Math.random() * 1400; bp.Q.value = 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.035 + Math.random() * 0.03, at + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.012);
    s.connect(bp).connect(g).connect(nodes.mach);
    s.start(at); s.stop(at + 0.03);
  }
  wg.gain.setValueAtTime(0, t);
  wg.gain.linearRampToValueAtTime(0.006, t + 0.03);
  wg.gain.setValueAtTime(0.006, at);
  wg.gain.linearRampToValueAtTime(0, at + 0.08);
  whirr.connect(wlp).connect(wg).connect(nodes.mach);
  whirr.start(t); whirr.stop(at + 0.1);
}

// a relay: the armature closing, then a small bounce
function relayClick() {
  const t = ctx.currentTime;
  [[0, 1], [0.006 + Math.random() * 0.004, 0.35]].forEach(([d, a]) => {
    const s = ctx.createBufferSource();
    s.buffer = nodes.click || (nodes.click = noiseBuffer(0.04, 'white'));
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 2200 + Math.random() * 600; bp.Q.value = 1.5;
    const lo = ctx.createBiquadFilter(); lo.type = 'peaking'; lo.frequency.value = 700; lo.gain.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(0.05 * a, t + d + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.018);
    s.connect(bp).connect(lo).connect(g).connect(nodes.mach);
    s.start(t + d); s.stop(t + d + 0.04);
  });
}

function applyMode(ramp = 3) {
  if (!nodes) return;
  const t = ctx.currentTime, inside = mode === 'inside';
  const set = (p, v) => ramp ? p.setTargetAtTime(v, t, ramp / 3) : p.setValueAtTime(v, t);
  set(nodes.wall.frequency, inside ? 750 : 20000);
  set(nodes.wx.gain, inside ? 0.75 : 1);
  set(nodes.glass.gain, inside ? 1 : 0);
  set(nodes.mach.gain, inside ? 1 : 0);
}

// idle machine noises on their own, between real data updates
function idleLoop() {
  if (!running || mode !== 'inside') return;
  if (Math.random() < 0.5) seekBurst(2 + Math.floor(Math.random() * 4));
  else relayClick();
  timers.push(setTimeout(idleLoop, 25e3 + Math.random() * 65e3));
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
  if (mode === 'inside') timers.push(setTimeout(idleLoop, 8e3 + Math.random() * 20e3));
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
  const gustMph = cond.gustMph || cond.windMph || 0;
  if (mode === 'inside' && swell > 0 && gustMph >= 20 && Date.now() > (gustTick.rattleAt || 0)) {
    rattle(Math.min(1, (gustMph - 15) / 35));
    gustTick.rattleAt = Date.now() + 6e3 + Math.random() * 10e3;
  }
  const level = cond.snow ? 0.04 + base * 0.08 : base * 0.22 + swell * 0.18;
  nodes.wind.gain.setTargetAtTime(level * (0.7 + Math.random() * 0.6), t, 0.8);
  nodes.wbp.frequency.setTargetAtTime(280 + base * 380 + swell * 300 + Math.random() * 80, t, 0.8);
  timers.push(setTimeout(gustTick, 400 + Math.random() * 500));
}

export function start(audioCtx, volume) {
  if (running) return setVolume(volume);
  ctx = audioCtx;
  if (!ctx) return;
  sessionType();
  if (!nodes) build();
  applyMode(0);
  running = true;
  out.gain.cancelScheduledValues(ctx.currentTime);
  out.gain.setTargetAtTime(gainFor(volume), ctx.currentTime, 4);    // slow fade in
  const c = cond;
  cond = null;
  if (droneOn) drone.start(droneVol);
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
  drone.stop(fadeSec);
}

// 'playback' plays with the silent switch on but stops other audio; 'ambient' mixes with
// other audio (YouTube, music) but the silent switch mutes it. iOS 17+ only.
function sessionType() {
  try { if (navigator.audioSession) navigator.audioSession.type = mix ? 'ambient' : 'playback'; } catch { /* unsupported */ }
}
export function setMix(m) {
  m = !!m;
  if (m === mix) return;
  mix = m;
  if (running) sessionType();
}
// true when the sound should be playing but iOS has it paused (after an app switch)
export const stalled = () => running && ctx && ctx.state !== 'running';
export function resume() { if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); }

export function setMode(m) {
  m = m === 'inside' ? 'inside' : 'outside';
  if (m === mode) return;
  mode = m;
  if (!running) return;
  applyMode();
  schedule();
}
// hooks for the clock: data arrived, a log line printed
export function seek() { if (running && mode === 'inside') seekBurst(); }
export function relay() { if (running && mode === 'inside') relayClick(); }

const gainFor = v => [0, 0.3, 0.6, 1, 1.5, 2.2][Math.max(0, Math.min(5, v | 0))];
export function setVolume(v) { if (running) out.gain.setTargetAtTime(gainFor(v), ctx.currentTime, 0.5); }
export const isRunning = () => running;
// the pad under the weather: on/off, level 1-5, and mood {storm, dawn} 0..1
export function setDrone(on, vol) {
  droneOn = !!on; droneVol = vol;
  if (!running) return;
  if (droneOn) drone.start(droneVol); else drone.stop(3);
}
export function droneMood(m) { drone.setMood(m); }
export const dronePlaying = () => drone.playing();
export function droneNext() { drone.next(); }
