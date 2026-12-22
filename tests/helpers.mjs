// Shared by the tests: paths, the current ?v= tag, and a stand-in for the push server's
// surroundings (Cloudflare storage, a push service that can be made to fail, a phone).
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const read = p => readFileSync(ROOT + p, 'utf8');
export const VERSION = /main\.js\?v=(\d+)/.exec(read('index.html'))[1];
// Load an app module the way the page does, so its imports share the same copies.
export const app = name => import(`../js/${name}.js?v=${VERSION}`);

export function fakeLocalStorage(init = {}) {
  const m = { ...init };
  globalThis.localStorage = { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } };
  return m;
}

// Durable Object storage
export class Storage {
  m = new Map(); alarm = null;
  async list({ prefix, end }) { return new Map([...this.m].filter(([k]) => k.startsWith(prefix) && (!end || k < end)).map(([k, v]) => [k, structuredClone(v)])); }
  async get(k) { return structuredClone(this.m.get(k)); }
  async put(k, v) { for (const [a, b] of typeof k === 'object' ? Object.entries(k) : [[k, v]]) this.m.set(a, structuredClone(b)); }
  async delete(k) { for (const x of [].concat(k)) this.m.delete(x); }
  async setAlarm(t) { this.alarm = t; }
  async deleteAlarm() { this.alarm = null; }
}

// KV namespace
export function fakeKV() {
  const m = new Map();
  return {
    m,
    get: async (k, type) => { const v = m.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, v); },
    delete: async k => { m.delete(k); },
    list: async ({ prefix }) => ({ keys: [...m.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }),
  };
}

export async function fakeKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const b64 = b => Buffer.from(b).toString('base64url');
  return { p256dh: b64(await crypto.subtle.exportKey('raw', pair.publicKey)), auth: b64(crypto.getRandomValues(new Uint8Array(16))) };
}

// A storm for the nowcast tests: a line of rain crossing (x, y) cells at a steady speed.
// strength(t) in dBZ, t in minutes. Returns grids like the ones the app builds from radar.
export function stormGrid({ n = 200, km = 2, vx = 0.4, vy = 0, x0 = 60, strength = () => 38, frames = 7, t0 = 0, half = 6, from = -30, step = 5 }) {
  const list = [];
  for (let f = 0; f < frames; f++) {
    const m = from + f * step, d = new Float32Array(n * n), cx = x0 + vx * m;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      // ragged along its length, so there is something to match
      const yy = y - vy * m, bump = 3 * Math.sin(yy / 5) + 2 * Math.sin(yy / 2.3), e = (x - cx - bump) / half;
      const v = strength(m) + 4 * Math.sin(yy / 4) - 14 * e * e;
      if (v >= 15) d[y * n + x] = v;
    }
    list.push({ t: t0 + m * 60e3, d });
  }
  return { nx: n, ny: n, km, frames: list };
}

// A 256 x 256 PNG from a function (x, y) => [r, g, b] or null for transparent
export function png(at) {
  const raw = Buffer.alloc(256 * 1025);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const c = at(x, y); if (c) raw.set([...c, 255], y * 1025 + 1 + x * 4); }
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(b.length + 8);
    out.writeUInt32BE(data.length, 0); b.copy(out, 4); out.writeUInt32BE(crc32(b), b.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(256, 0); head.writeUInt32BE(256, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
