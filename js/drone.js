// A warm pad that drifts under the night ambience. Five voices, each a few slightly detuned
// oscillators, glide from chord to chord over many seconds (no hard changes, so no clicks),
// breathe with slow amplitude swells and go through a soft lowpass and a long reverb.
// The chord wanders through related chords every one to three minutes and slowly through
// nearby keys. Storms push it lower, darker and toward minor and suspended chords; the last
// hour before sunrise opens the filter and brings in a high voice.

const SWEET = [[0, 4, 7, 11, 14], [0, 2, 4, 7, 9], [0, 4, 7, 9, 14], [0, 2, 7, 12, 16], [0, 4, 7, 11, 18]];   // maj9, 6/9, 6add9, add9 open, maj7#11
const DARK = [[0, 3, 7, 10, 14], [0, 2, 7, 10, 15], [0, 5, 7, 12, 15], [0, 3, 7, 10, 17], [0, 2, 7, 12, 14]];   // m9, sus2 b7, sus4/m, m11, sus2
const midiHz = m => 440 * 2 ** ((m - 69) / 12);

let ctx = null, bus = null, filt = null, voices = [], timer = null, running = false;
let root = 50;                       // D3; wanders between 45 and 55
let mood = { storm: 0, dawn: 0 };
let level = 0.2;
let notes = [57, 62, 64, 69, 74];

function impulse(seconds = 4.5) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6);
  }
  return b;
}

// build once on the ambience's audio context; output goes into `dest`
export function build(audioCtx, dest) {
  ctx = audioCtx;
  bus = ctx.createGain();
  bus.gain.value = 0;
  filt = ctx.createBiquadFilter();
  filt.type = 'lowpass'; filt.frequency.value = 800; filt.Q.value = 0.4;
  const dry = ctx.createGain(); dry.gain.value = 0.45;
  const wet = ctx.createGain(); wet.gain.value = 0.75;
  const verb = ctx.createConvolver(); verb.buffer = impulse();
  filt.connect(dry).connect(bus);
  filt.connect(verb).connect(wet).connect(bus);
  bus.connect(dest);
  voices = notes.map((m, i) => {
    const g = ctx.createGain(); g.gain.value = 0;            // the voice's level (mood)
    const oscs = [[-6, 'sine', 0.5], [5, 'triangle', 0.35], [0, 'sawtooth', 0.06]].map(([cents, type, amp]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = midiHz(m); o.detune.value = cents;
      const og = ctx.createGain(); og.gain.value = amp;
      o.connect(og).connect(g); o.start();
      return o;
    });
    // slow swell, each voice at its own rate: gain = 0.75 + 0.25 * sin
    const vg = ctx.createGain(); vg.gain.value = 0.75;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 1 / (11 + i * 4.3);
    const lg = ctx.createGain(); lg.gain.value = 0.25;
    lfo.connect(lg).connect(vg.gain); lfo.start();
    g.connect(vg);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) { pan.pan.value = [-0.6, 0.35, -0.2, 0.55, 0][i]; vg.connect(pan).connect(filt); } else vg.connect(filt);
    return { g, oscs };
  });
}

// choose the next chord's notes, voice-led close to the current ones
function nextChord() {
  // drift the key: mostly stay, sometimes step by a fourth or fifth, rarely a whole step
  const r = Math.random();
  if (r < 0.35) root += [5, -5, 7, -7][Math.floor(Math.random() * 4)];
  else if (r < 0.45) root += Math.random() < 0.5 ? 2 : -2;
  while (root > 55) root -= 12;
  while (root < 45) root += 12;
  const dark = Math.random() < 0.15 + 0.75 * mood.storm;
  const pool = dark ? DARK : SWEET;
  const shape = pool[Math.floor(Math.random() * pool.length)];
  const low = root - Math.round(5 * mood.storm);         // storms sit lower
  const target = shape.map(iv => low + iv);
  // voice-lead: move each target note by octaves toward the current voice
  return target.map((t, i) => {
    let n = t;
    while (n - notes[i] > 6) n -= 12;
    while (notes[i] - n > 6) n += 12;
    return Math.max(38, Math.min(84, n));
  }).sort((a, b) => a - b);
}

function glideTo(next, seconds) {
  const t = ctx.currentTime;
  voices.forEach((v, i) => {
    v.oscs.forEach(o => {
      o.frequency.cancelScheduledValues(t);
      o.frequency.setValueAtTime(o.frequency.value, t);
      o.frequency.exponentialRampToValueAtTime(midiHz(next[i]), t + seconds);
    });
  });
  notes = next;
}

function applyMood(ramp = 20) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const cut = 820 * (1 - 0.5 * mood.storm) * (1 + 1.6 * mood.dawn);
  filt.frequency.setTargetAtTime(cut, t, ramp / 3);
  // voice levels: lowest strongest; the top voice is the dawn voice
  const lv = [0.34, 0.28, 0.24, 0.2, 0.05 + 0.18 * mood.dawn - 0.04 * mood.storm];
  voices.forEach((v, i) => v.g.gain.setTargetAtTime(Math.max(0.01, lv[i]), t, ramp / 3));
}

function step() {
  if (!running) return;
  glideTo(nextChord(), 10 + Math.random() * 14);
  timer = setTimeout(step, (60 + Math.random() * 120) * 1000);
}

export function start(vol) {
  if (!ctx) return;
  setLevel(vol);
  if (running) return;
  running = true;
  applyMood(0.5);
  bus.gain.cancelScheduledValues(ctx.currentTime);
  bus.gain.setTargetAtTime(level, ctx.currentTime, 6);
  clearTimeout(timer);
  timer = setTimeout(step, (40 + Math.random() * 40) * 1000);
}
export function stop(fadeSec = 4) {
  if (!running) return;
  running = false;
  clearTimeout(timer);
  bus.gain.setTargetAtTime(0, ctx.currentTime, fadeSec / 3);
}
const LEVELS = [0, 0.07, 0.11, 0.17, 0.24, 0.34];
export function setLevel(v) {
  level = LEVELS[Math.max(0, Math.min(5, v | 0))];
  if (running) bus.gain.setTargetAtTime(level, ctx.currentTime, 1);
}
// storm 0..1, dawn 0..1
export function setMood(m) {
  const changed = Math.abs((m.storm || 0) - mood.storm) > 0.05 || Math.abs((m.dawn || 0) - mood.dawn) > 0.05;
  mood = { storm: m.storm || 0, dawn: m.dawn || 0 };
  if (changed && running) applyMood();
}
export const isRunning = () => running;
// for tests: change chord now with a short glide
export function _glide(seconds = 2) { glideTo(nextChord(), seconds); }
