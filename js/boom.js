// Firework sounds for the clock's fireworks, made with Web Audio. Each one is timed to the burst
// drawn on screen (holidays.js, fireworkEvents) and panned to where it is.

let bus = null, busCtx = null, noise = null;

function output(c) {
  if (busCtx === c) return bus;
  busCtx = c;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 8; comp.attack.value = 0.002; comp.release.value = 0.25;
  bus = c.createGain();
  bus.connect(comp); comp.connect(c.destination);
  noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return bus;
}
function env(c, t, peak, attack, len) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + len);
  return g;
}
function hiss(c, to, t, peak, attack, len, type, f0, f1) {
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = env(c, t, peak, attack, len);
  s.buffer = noise; s.loop = true;
  f.type = type; f.Q.value = 0.7;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + attack + len);
  s.connect(f); f.connect(g); g.connect(to);
  s.start(t, Math.random()); s.stop(t + attack + len + 0.05);
}
function tone(c, to, t, peak, attack, len, f0, f1) {
  const o = c.createOscillator(), g = env(c, t, peak, attack, len);
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + attack + len);
  o.connect(g); g.connect(to);
  o.start(t); o.stop(t + attack + len + 0.05);
}
function place(c, vol, pan) {
  const g = c.createGain();
  g.gain.value = vol;
  if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan * 0.7; g.connect(p); p.connect(output(c)); } else g.connect(output(c));
  return g;
}

// The shell going up: a soft thump, and a whistle on some
export function launch(c, t, vol, pan, r) {
  output(c);
  const to = place(c, vol, pan);
  tone(c, to, t, 0.25, 0.005, 0.18, 150, 60);
  hiss(c, to, t, 0.1, 0.005, 0.15, 'lowpass', 900, 200);
  if (r < 0.45) tone(c, to, t + 0.05, 0.035, 0.25, 0.7, 700 + r * 600, 1700 + r * 900);
}
// The burst: crack, boom, an echo off the surroundings, and sometimes crackle as it falls
export function burst(c, t, vol, pan, r) {
  output(c);
  const to = place(c, vol * (0.75 + r * 0.25), pan), deep = 0.8 + r * 0.5;
  hiss(c, to, t, 0.55, 0.002, 0.07, 'highpass', 1800, 900);
  hiss(c, to, t, 0.9, 0.004, 0.95 * deep, 'lowpass', 1500, 130);
  tone(c, to, t, 0.9, 0.004, 0.8 * deep, 130 / deep, 38);
  hiss(c, to, t + 0.16 + r * 0.1, 0.5, 0.05, 2.8, 'lowpass', 700, 110);
  if (r > 0.5) for (let i = 0; i < 26; i++) hiss(c, to, t + 0.35 + Math.random() * 1.3, 0.12 + Math.random() * 0.2, 0.001, 0.02 + Math.random() * 0.02, 'highpass', 2500, 2400);
}
