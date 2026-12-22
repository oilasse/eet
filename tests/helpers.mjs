// Shared by the tests: paths, the current ?v= tag, and a stand-in for the push server's
// surroundings (Cloudflare storage, a push service that can be made to fail, a phone).
import { readFileSync } from 'node:fs';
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
  async list({ prefix }) { return new Map([...this.m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])); }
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
