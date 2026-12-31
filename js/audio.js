// All sounds are synthesized with Web Audio; the repo ships no audio files.
// Browsers (iOS in particular) keep audio locked until the first tap or key press.

import { settings } from './store.js?v=202612311310';

let ctx = null;
let master = null;

export function unlock() {
  if (!ctx) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(ctx.destination);
    } catch { return; }
  }
  // 'interrupted' is Safari's state after an app switch or a call
  if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
}

export const contextState = () => (ctx ? ctx.state : 'none');
// the shared context, created on first use (needs a prior tap on iOS to actually run)
export function context() { unlock(); return ctx; }

const ready = () => ctx && settings.sound && ctx.state === 'running';

let noise = null;
function noiseBuffer() {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}

export function keyClick() {
  if (!ready()) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer();
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2600 + Math.random() * 600;
  bp.Q.value = 2.5;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.22, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  src.connect(bp).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.05);
}

function tone(freq, start, dur, type = 'sine', vol = 0.1) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.01);
  g.gain.setValueAtTime(vol, start + dur - 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(master);
  o.start(start);
  o.stop(start + dur + 0.02);
}

export function refreshTick() {
  if (!ready()) return;
  tone(1760, ctx.currentTime, 0.035, 'square', 0.015);
}

export function watchChime() {
  if (!ready()) return;
  const t = ctx.currentTime;
  tone(784, t, 0.35, 'triangle', 0.16);
  tone(587, t + 0.4, 0.55, 'triangle', 0.16);
}

// Warning at a saved place (not the current location): three falling notes.
export function favChime() {
  if (!ready()) return;
  const t = ctx.currentTime;
  tone(988, t, 0.18, 'triangle', 0.16);
  tone(784, t + 0.22, 0.18, 'triangle', 0.16);
  tone(659, t + 0.44, 0.4, 'triangle', 0.16);
}

// Warning alarm: an electromechanical-style horn in the temporal-three pattern
// (three 0.5 s blasts separated by 0.5 s, then 1.5 s of silence).
let alarmTimer = null;
let alarmStop = 0;

function hornBlast(start, dur) {
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, start);
  out.gain.exponentialRampToValueAtTime(0.32, start + 0.015);
  out.gain.setValueAtTime(0.32, start + dur - 0.02);
  out.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3200;
  const peak = ctx.createBiquadFilter();
  peak.type = 'peaking';
  peak.frequency.value = 1500;
  peak.gain.value = 8;
  peak.Q.value = 1.2;
  lp.connect(peak).connect(out).connect(master);
  for (const [f, type, v] of [[523, 'sawtooth', 0.5], [526.5, 'sawtooth', 0.4], [1046, 'square', 0.12]]) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.value = v;
    o.connect(g).connect(lp);
    o.start(start);
    o.stop(start + dur + 0.03);
  }
}

function scheduleCycle() {
  const t = ctx.currentTime + 0.05;
  for (let i = 0; i < 3; i++) hornBlast(t + i, 0.5);
}

export function startAlarm(maxMs = 180000) {
  if (alarmTimer || !ready()) return;
  alarmStop = Date.now() + maxMs;
  scheduleCycle();
  alarmTimer = setInterval(() => {
    if (Date.now() > alarmStop || !ready()) return stopAlarm();
    scheduleCycle();
  }, 4000);
}

export function stopAlarm() {
  clearInterval(alarmTimer);
  alarmTimer = null;
}

export function alarmRunning() { return !!alarmTimer; }
