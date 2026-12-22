// Sleep systems: a rotation of generative pieces that drift under the night ambience, in the
// spirit of 65daysofstatic's Wreckage Systems, but synthesized and kept soft for sleep (no
// sudden hits). Each system plays 15 to 30 minutes, then crossfades over about 90 seconds
// into another. They share one key that wanders slowly through the night, so changeovers
// stay in tune. Storms push every system lower and darker; the hour before sunrise
// brightens them.
//
//   1 PAD DRIFT       detuned pad voices gliding between related chords
//   2 TAPE LOOPS      soft piano-like phrases on loops of different lengths, phasing, with wow
//   3 RADIO STATIC    slowly tuned noise with faint tones and a carrier drifting through it
//   4 GRANULAR CLOUD  tiny grains of a chord smeared into a shimmering wash
//   5 PULSE           a slow, rounded bass pulse under a faint held chord

const midiHz = m => 440 * 2 ** ((m - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const SWEET = [[0, 4, 7, 11, 14], [0, 2, 4, 7, 9], [0, 4, 7, 9, 14], [0, 2, 7, 12, 16], [0, 4, 7, 11, 18]];
const DARK = [[0, 3, 7, 10, 14], [0, 2, 7, 10, 15], [0, 5, 7, 12, 15], [0, 3, 7, 10, 17], [0, 2, 7, 12, 14]];
const PENT = [0, 2, 4, 7, 9], PENT_M = [0, 3, 5, 7, 10];

let ctx = null, bus = null, toVerb = null, timer = null, keyTimer = null, running = false;
let root = 50;                        // D3, wanders between 45 and 55
let mood = { storm: 0, dawn: 0 };
let level = 0.17;
let cur = null, curIndex = -1, lastIndex = -1;
const old = [];

const offline = () => typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
const AHEAD = () => (offline() ? 60 : 0.8);          // how far ahead the schedulers look, seconds
const scale = () => (mood.storm > 0.5 ? PENT_M : PENT);

function noise(seconds, color) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  let l = 0, b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (color === 'white') d[i] = w * 0.5;
    else if (color === 'brown') { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.5; }
    else { b0 = 0.997 * b0 + w * 0.029591; b1 = 0.985 * b1 + w * 0.032534; b2 = 0.95 * b2 + w * 0.048056; d[i] = (b0 + b1 + b2 + w * 0.05) * 0.6; }
  }
  return b;
}
function loopSrc(buf) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.loop = true; s.start();
  return s;
}
function impulse(seconds = 5) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6);
  }
  return b;
}
function panner(v) {
  if (!ctx.createStereoPanner) return ctx.createGain();
  const p = ctx.createStereoPanner(); p.pan.value = v;
  return p;
}

// ------------------------------------------------------------------ systems
// Each returns {out (GainNode), stop(), mood()}; out goes to dry and reverb.

function padDrift() {
  const out = ctx.createGain(); out.gain.value = 0;
  const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.Q.value = 0.4;
  filt.connect(out);
  let notes = [root + 7, root + 12, root + 14, root + 19, root + 24];
  const stopAll = [];
  const voices = notes.map((m, i) => {
    const g = ctx.createGain(); g.gain.value = [0.34, 0.28, 0.24, 0.2, 0.06][i];
    const oscs = [[-6, 'sine', 0.5], [5, 'triangle', 0.35], [0, 'sawtooth', 0.06]].map(([c, type, a]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = midiHz(m); o.detune.value = c;
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(g); o.start(); stopAll.push(o);
      return o;
    });
    const vg = ctx.createGain(); vg.gain.value = 0.75;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 1 / (11 + i * 4.3);
    const lg = ctx.createGain(); lg.gain.value = 0.25;
    lfo.connect(lg).connect(vg.gain); lfo.start(); stopAll.push(lfo);
    g.connect(vg).connect(panner([-0.6, 0.35, -0.2, 0.55, 0][i])).connect(filt);
    return { g, oscs };
  });
  const setMood = (ramp = 20) => {
    const t = ctx.currentTime;
    filt.frequency.setTargetAtTime(820 * (1 - 0.5 * mood.storm) * (1 + 1.6 * mood.dawn), t, ramp / 3);
    voices[4].g.gain.setTargetAtTime(Math.max(0.01, 0.05 + 0.18 * mood.dawn - 0.04 * mood.storm), t, ramp / 3);
  };
  setMood(0.1);
  let t1 = null;
  const step = (secs = rand(10, 24)) => {
    const shape = pick(Math.random() < 0.15 + 0.75 * mood.storm ? DARK : SWEET);
    const low = root - Math.round(5 * mood.storm);
    const next = shape.map((iv, i) => {
      let n = low + iv;
      while (n - notes[i] > 6) n -= 12;
      while (notes[i] - n > 6) n += 12;
      return Math.max(38, Math.min(84, n));
    }).sort((a, b) => a - b);
    const t = ctx.currentTime;
    voices.forEach((v, i) => v.oscs.forEach(o => {
      o.frequency.cancelScheduledValues(t);
      o.frequency.setValueAtTime(o.frequency.value, t);
      o.frequency.exponentialRampToValueAtTime(midiHz(next[i]), t + secs);
    }));
    notes = next;
    clearTimeout(t1);
    t1 = setTimeout(step, rand(60, 180) * 1000);
  };
  t1 = setTimeout(step, rand(20, 40) * 1000);
  return { out, mood: setMood, stop: () => { clearTimeout(t1); stopAll.forEach(o => { try { o.stop(); } catch { /* done */ } }); }, _step: step };
}

function tapeLoops() {
  const out = ctx.createGain(); out.gain.value = 0;
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.Q.value = 0.3;
  tone.connect(out);
  // wow and flutter: one slow wobble shared by every note
  const wow = ctx.createOscillator(); wow.frequency.value = 0.33;
  const wowG = ctx.createGain(); wowG.gain.value = 9;          // cents
  const flut = ctx.createOscillator(); flut.frequency.value = 5.7;
  const flutG = ctx.createGain(); flutG.gain.value = 2;
  wow.connect(wowG); flut.connect(flutG); wow.start(); flut.start();
  // hiss
  const hiss = loopSrc(noise(3, 'pink'));
  const hhp = ctx.createBiquadFilter(); hhp.type = 'highpass'; hhp.frequency.value = 3500;
  const hg = ctx.createGain(); hg.gain.value = 0.018;
  hiss.connect(hhp).connect(hg).connect(out);
  const LENS = [7.0, 9.3, 11.7, 13.1];
  const loops = LENS.map((len, i) => ({
    len, next: ctx.currentTime + rand(0.5, 4) + i * 1.3, pan: [-0.5, 0.4, -0.15, 0.6][i],
    phrase: Array.from({ length: 1 + (i % 2) + Math.floor(Math.random() * 2) }, () => ({ at: rand(0, len * 0.8), deg: Math.floor(rand(0, 5)), oct: pick([0, 12, 12, 24]), vel: rand(0.5, 1) })),
    cycles: 0,
  }));
  const note = (t, m, vel, pan) => {
    const f = midiHz(m);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.09 * vel, t + 0.035);
    g.gain.setTargetAtTime(0.0001, t + 0.05, 1.1);
    g.connect(panner(pan)).connect(tone);
    [[1, 1], [2, 0.32], [3, 0.08]].forEach(([h, a]) => {
      const o = ctx.createOscillator(); o.frequency.value = f * h;
      wowG.connect(o.detune); flutG.connect(o.detune);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(g);
      o.start(t); o.stop(t + 6);
      o.onended = () => { try { wowG.disconnect(o.detune); flutG.disconnect(o.detune); } catch { /* gone */ } };
    });
  };
  let t1 = null;
  const run = () => {
    const horizon = ctx.currentTime + AHEAD();
    for (const L of loops) {
      while (L.next < horizon) {
        const sc = scale();
        for (const n of L.phrase) note(L.next + n.at, root + 12 + n.oct + sc[n.deg % sc.length] - Math.round(5 * mood.storm), n.vel, L.pan);
        L.next += L.len;
        // the phrase changes very slowly: one note every few passes
        if (++L.cycles % 5 === 0) { const n = pick(L.phrase); n.deg = Math.max(0, Math.min(4, n.deg + pick([-1, 1]))); }
      }
    }
    t1 = setTimeout(run, 250);
  };
  const setMood = (ramp = 20) => tone.frequency.setTargetAtTime(1800 * (1 - 0.45 * mood.storm) * (1 + 1.2 * mood.dawn), ctx.currentTime, ramp / 3);
  setMood(0.1);
  run();
  return { out, mood: setMood, stop: () => { clearTimeout(t1); [wow, flut, hiss].forEach(o => { try { o.stop(); } catch { /* done */ } }); } };
}

function radioStatic() {
  const out = ctx.createGain(); out.gain.value = 0;
  const radio = ctx.createBiquadFilter(); radio.type = 'bandpass'; radio.frequency.value = 1200; radio.Q.value = 0.7;   // the set's small speaker
  const top = ctx.createBiquadFilter(); top.type = 'lowpass'; top.frequency.value = 3200;
  radio.connect(top).connect(out);
  // static, tuned by a slowly wandering band
  const st = loopSrc(noise(4, 'white'));
  const tune = ctx.createBiquadFilter(); tune.type = 'bandpass'; tune.Q.value = 3; tune.frequency.value = 900;
  const sg = ctx.createGain(); sg.gain.value = 0.2;
  st.connect(tune).connect(sg).connect(radio);
  // a low rumble under it
  const rb = loopSrc(noise(6, 'brown'));
  const rlp = ctx.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 220;
  const rg = ctx.createGain(); rg.gain.value = 0.12;
  rb.connect(rlp).connect(rg).connect(out);
  // a weak carrier that hums now and then
  const car = ctx.createOscillator(); car.frequency.value = midiHz(root + 24);
  const cg = ctx.createGain(); cg.gain.value = 0;
  car.connect(cg).connect(radio); car.start();
  let t1 = null, t2 = null, t3 = null;
  const retune = () => {
    const t = ctx.currentTime, secs = rand(8, 20);
    tune.frequency.setTargetAtTime(rand(350, 2600) * (1 - 0.3 * mood.storm), t, secs / 3);
    tune.Q.setTargetAtTime(rand(1.5, 6), t, secs / 3);
    sg.gain.setTargetAtTime(rand(0.12, 0.28), t, secs / 3);
    t1 = setTimeout(retune, secs * 1000);
  };
  // faint tones fading in and out of the static
  const voice = (again = true) => {
    const t = ctx.currentTime, len = rand(8, 18);
    const sc = scale();
    const m = root + 24 + sc[Math.floor(rand(0, sc.length))] - Math.round(5 * mood.storm);
    const o = ctx.createOscillator(); o.frequency.value = midiHz(m);
    const vib = ctx.createOscillator(); vib.frequency.value = rand(3, 5);
    const vg = ctx.createGain(); vg.gain.value = rand(4, 10);
    vib.connect(vg).connect(o.detune);
    const trem = ctx.createOscillator(); trem.frequency.value = rand(0.2, 0.6);
    const tg = ctx.createGain(); tg.gain.value = 0.4;
    const g = ctx.createGain(); g.gain.value = 0;
    const amp = ctx.createGain(); amp.gain.value = 0.6;
    trem.connect(tg).connect(amp.gain);
    o.connect(amp).connect(g).connect(panner(rand(-0.6, 0.6))).connect(radio);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(rand(0.05, 0.1), t + len * 0.4);
    g.gain.linearRampToValueAtTime(0, t + len);
    [o, vib, trem].forEach(x => { x.start(t); x.stop(t + len + 0.1); });
    if (again) t2 = setTimeout(voice, rand(10, 30) * 1000);
  };
  const carrier = () => {
    const t = ctx.currentTime, len = rand(15, 40);
    car.frequency.setTargetAtTime(midiHz(root + 24) * rand(0.995, 1.005), t, 2);
    cg.gain.setValueAtTime(0, t);
    cg.gain.linearRampToValueAtTime(0.025, t + len / 2);
    cg.gain.linearRampToValueAtTime(0, t + len);
    t3 = setTimeout(carrier, rand(60, 150) * 1000);
  };
  retune();
  t2 = setTimeout(voice, rand(2, 8) * 1000);
  if (offline()) voice(false);
  t3 = setTimeout(carrier, rand(20, 60) * 1000);
  const setMood = (ramp = 20) => top.frequency.setTargetAtTime(3200 * (1 - 0.4 * mood.storm) * (1 + 0.6 * mood.dawn), ctx.currentTime, ramp / 3);
  setMood(0.1);
  return { out, mood: setMood, stop: () => { [t1, t2, t3].forEach(clearTimeout); [st, rb, car].forEach(o => { try { o.stop(); } catch { /* done */ } }); } };
}

function granularCloud() {
  const out = ctx.createGain(); out.gain.value = 0;
  const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.Q.value = 0.3;
  filt.connect(out);
  let src = null;
  // the source: a few seconds of a soft chord, made once per chord
  const makeSource = () => {
    const secs = 4, n = Math.floor(ctx.sampleRate * secs);
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    const shape = pick(Math.random() < 0.15 + 0.75 * mood.storm ? DARK : SWEET);
    const low = root + 12 - Math.round(5 * mood.storm);
    const sr = ctx.sampleRate;
    shape.forEach((iv, k) => {
      const w = 2 * Math.PI * midiHz(low + iv) / sr, a = 0.18 / (1 + k * 0.3), dt = 1 + rand(-0.003, 0.003);
      for (let i = 0; i < n; i++) d[i] += a * (Math.sin(w * i) + 0.3 * Math.sin(w * dt * 2 * i));
    });
    src = b;
  };
  makeSource();
  const t0 = ctx.currentTime;
  let nextT = t0 + 0.1, t1 = null, t2 = null;
  const run = () => {
    const horizon = ctx.currentTime + AHEAD();
    while (nextT < horizon) {
      // density breathes over minutes: 8 to 30 grains a second
      const dens = 8 + 22 * (0.5 + 0.5 * Math.sin((nextT - t0) / 47));
      const dur = rand(0.08, 0.32);
      const s = ctx.createBufferSource();
      s.buffer = src;
      s.playbackRate.value = pick([1, 1, 1, 2, 0.5, 1.4983]);       // unison, octaves, a fifth
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, nextT);
      g.gain.linearRampToValueAtTime(rand(0.06, 0.12), nextT + dur / 2);
      g.gain.linearRampToValueAtTime(0, nextT + dur);
      s.connect(g).connect(panner(rand(-0.8, 0.8))).connect(filt);
      s.start(nextT, rand(0, src.duration - 0.8), dur + 0.02);
      nextT += (1 / dens) * rand(0.5, 1.5);
    }
    t1 = setTimeout(run, 120);
  };
  const reChord = () => { makeSource(); t2 = setTimeout(reChord, rand(90, 200) * 1000); };
  t2 = setTimeout(reChord, rand(90, 200) * 1000);
  const setMood = (ramp = 20) => filt.frequency.setTargetAtTime(2400 * (1 - 0.5 * mood.storm) * (1 + 1.2 * mood.dawn), ctx.currentTime, ramp / 3);
  setMood(0.1);
  run();
  return { out, mood: setMood, stop: () => { clearTimeout(t1); clearTimeout(t2); } };
}

function pulse() {
  const out = ctx.createGain(); out.gain.value = 0;
  const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.Q.value = 0.5;
  filt.connect(out);
  // faint held chord
  const pad = ctx.createGain(); pad.gain.value = 0.05;
  const plp = ctx.createBiquadFilter(); plp.type = 'lowpass'; plp.frequency.value = 600;
  pad.connect(plp).connect(filt);
  const held = [0, 7, 16].map((iv, i) => {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midiHz(root + 12 + iv); o.detune.value = [-4, 3, 6][i];
    o.connect(pad); o.start();
    return { o, iv };
  });
  const t0 = ctx.currentTime;
  let nextT = t0 + 0.5, t1 = null, t2 = null;
  const run = () => {
    const horizon = ctx.currentTime + AHEAD();
    while (nextT < horizon) {
      // about 50 beats a minute, easing toward 44 over an hour
      const bpm = 50 - 6 * Math.min(1, (nextT - t0) / 3600);
      const m = root - 12 + (Math.random() < 0.12 ? 7 : 0) - Math.round(5 * mood.storm);
      const f = midiHz(Math.max(33, m));
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, nextT);
      g.gain.linearRampToValueAtTime(0.22, nextT + 0.22);          // rounded, no attack click
      g.gain.setTargetAtTime(0.0001, nextT + 0.25, 0.35);
      [[1, 1, 'sine'], [2, 0.45, 'sine'], [3, 0.15, 'triangle']].forEach(([h, a, type]) => {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f * h;
        const og = ctx.createGain(); og.gain.value = a;
        o.connect(og).connect(g);
        o.start(nextT); o.stop(nextT + 2.2);
      });
      g.connect(filt);
      nextT += 60 / bpm;
    }
    t1 = setTimeout(run, 250);
  };
  const reKey = () => {
    const t = ctx.currentTime;
    held.forEach(h => h.o.frequency.setTargetAtTime(midiHz(root + 12 + h.iv + (mood.storm > 0.5 && h.iv === 16 ? -1 : 0)), t, 6));
    t2 = setTimeout(reKey, 30e3);
  };
  t2 = setTimeout(reKey, 30e3);
  const setMood = (ramp = 20) => filt.frequency.setTargetAtTime(900 * (1 - 0.4 * mood.storm) * (1 + 1.0 * mood.dawn), ctx.currentTime, ramp / 3);
  setMood(0.1);
  run();
  return { out, mood: setMood, stop: () => { clearTimeout(t1); clearTimeout(t2); held.forEach(h => { try { h.o.stop(); } catch { /* done */ } }); } };
}

export const SYSTEMS = [
  { name: 'PAD DRIFT', make: padDrift, trim: 0.5 },
  { name: 'TAPE LOOPS', make: tapeLoops, trim: 4.5 },
  { name: 'RADIO STATIC', make: radioStatic, trim: 3.6 },
  { name: 'GRANULAR CLOUD', make: granularCloud, trim: 5.5 },
  { name: 'PULSE', make: pulse, trim: 1 },
];

// ------------------------------------------------------------------ rotation
export function build(audioCtx, dest) {
  ctx = audioCtx;
  bus = ctx.createGain(); bus.gain.value = 0;
  const dry = ctx.createGain(); dry.gain.value = 0.5;
  const wet = ctx.createGain(); wet.gain.value = 0.7;
  const verb = ctx.createConvolver(); verb.buffer = impulse();
  toVerb = ctx.createGain();
  toVerb.connect(dry).connect(bus);
  toVerb.connect(verb).connect(wet).connect(bus);
  bus.connect(dest);
}

const XFADE = 90;
function switchTo(i, fade = XFADE) {
  const t = ctx.currentTime;
  if (cur) {
    const o = cur;
    o.out.gain.cancelScheduledValues(t);
    o.out.gain.setValueAtTime(o.out.gain.value, t);
    o.out.gain.linearRampToValueAtTime(0, t + fade);
    old.push(o);
    setTimeout(() => { o.stop(); try { o.out.disconnect(); } catch { /* gone */ } old.splice(old.indexOf(o), 1); }, (fade + 2) * 1000);
  }
  lastIndex = curIndex;
  curIndex = i;
  cur = SYSTEMS[i].make();
  cur.out.connect(toVerb);
  cur.out.gain.setValueAtTime(0, t);
  cur.out.gain.linearRampToValueAtTime(SYSTEMS[i].trim, t + fade);
}
function rotate() {
  if (!running) return;
  let i;
  do i = Math.floor(Math.random() * SYSTEMS.length); while (i === curIndex || (SYSTEMS.length > 2 && i === lastIndex));
  switchTo(i);
  clearTimeout(timer);
  timer = setTimeout(rotate, rand(15, 30) * 60e3);
}
// the shared key drifts: mostly stays, sometimes a fourth or fifth, rarely a whole step
function keyDrift() {
  const r = Math.random();
  if (r < 0.4) root += pick([5, -5, 7, -7]);
  else if (r < 0.5) root += pick([2, -2]);
  while (root > 55) root -= 12;
  while (root < 45) root += 12;
  keyTimer = setTimeout(keyDrift, rand(180, 420) * 1000);
}

export function start(vol, index = null) {
  if (!ctx) return;
  setLevel(vol);
  if (running) return;
  running = true;
  bus.gain.cancelScheduledValues(ctx.currentTime);
  bus.gain.setTargetAtTime(level, ctx.currentTime, 6);
  switchTo(index ?? Math.floor(Math.random() * SYSTEMS.length), 8);
  clearTimeout(timer);
  timer = setTimeout(rotate, rand(15, 30) * 60e3);
  clearTimeout(keyTimer);
  keyTimer = setTimeout(keyDrift, rand(180, 420) * 1000);
}
export function stop(fadeSec = 4) {
  if (!running) return;
  running = false;
  clearTimeout(timer);
  clearTimeout(keyTimer);
  bus.gain.setTargetAtTime(0, ctx.currentTime, fadeSec / 3);
  const c = cur;
  cur = null; curIndex = -1;
  setTimeout(() => { if (c) { c.stop(); try { c.out.disconnect(); } catch { /* gone */ } } }, (fadeSec + 2) * 1000);
}
export function next() { if (running) rotate(); }
const LEVELS = [0, 0.07, 0.11, 0.17, 0.24, 0.34];
export function setLevel(v) {
  level = LEVELS[Math.max(0, Math.min(5, v | 0))];
  if (running) bus.gain.setTargetAtTime(level, ctx.currentTime, 1);
}
export function setMood(m) {
  const changed = Math.abs((m.storm || 0) - mood.storm) > 0.05 || Math.abs((m.dawn || 0) - mood.dawn) > 0.05;
  mood = { storm: m.storm || 0, dawn: m.dawn || 0 };
  if (changed && running) { cur?.mood(); old.forEach(o => o.mood()); }
}
export const isRunning = () => running;
export const playing = () => (running && curIndex >= 0 ? { n: curIndex + 1, name: SYSTEMS[curIndex].name } : null);
// for tests: change the pad's chord now
export function _glide() { cur?._step?.(3); }
export function _force(i) { if (running) switchTo(i, 0.5); }
