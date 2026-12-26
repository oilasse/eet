// Shortwave log: an encrypted store, unlocked with a password. What is kept on the device and
// on the push server is AES-256-GCM ciphertext; the key is derived from the password (PBKDF2)
// and lives in memory only while the log is open. There is no way in without the password.
//
// Stored blob: {v, salt, iter, iv, z (gzipped), ct}, base64. Inside it:
//   catches: [{id, day 'YYYY-MM-DD' (UTC), utc 'HHMM' or '', khz, station, mode, sig, lang, notes, ant, rx, loc, u}]
//   pages:   {day: {cond, text, u}}      set: {ant, rx, loc, u}
//   gone:    {id: when deleted}          draft: a form left open when the log locked
// u is when an entry last changed; merging two copies keeps the newest of each entry.

import * as push from './push.js?v=202612261429';
import { load, save } from './store.js?v=202612261429';

export const MODES = ['AM', 'USB', 'LSB', 'CW', 'DIGITAL'];
export const MIN_PASSWORD = 8;
const ITER = 600000, STORE = 'eet.swl', ASIDE = 'eet.swlAside';

// ------------------------------------------------------------------ encoding
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const pipe = async (u8, tr) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(tr)).arrayBuffer());

async function derive(password, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(k, d) {
  let u8 = new TextEncoder().encode(JSON.stringify(d));
  const z = typeof CompressionStream === 'function';
  if (z) u8 = await pipe(u8, new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k.key, u8));
  return { v: 1, salt: k.salt, iter: k.iter, iv: b64(iv), z, ct: b64(ct) };
}
async function unseal(key, blob) {
  let u8;
  try { u8 = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.ct))); } catch { throw new Error('Wrong password'); }
  if (blob.z) u8 = await pipe(u8, new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(u8));
}

// ------------------------------------------------------------------ state
let k = null;                            // {key, salt, iter} while open
export let data = null;                  // the log while open
let lastIv = null;                       // the stored copy this window last read or wrote
let chain = Promise.resolve();
export const info = { error: '', syncError: '', backedUp: load('swlBackedUp', 0) };
let changed = () => {};
export const onChange = f => { changed = f; };

const fresh = () => ({ v: 1, catches: [], pages: {}, set: { ant: '', rx: '', loc: '', u: 0 }, gone: {}, draft: null });
function readBlob() { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } }
function asides() { try { return JSON.parse(localStorage.getItem(ASIDE)) || []; } catch { return []; } }
export const exists = () => !!readBlob();
export const isOpen = () => !!data;
export const code = () => load('swlCode', '');

// Bring b's newer entries into a.
export function merge(a, b) {
  for (const [id, u] of Object.entries(b.gone || {})) a.gone[id] = Math.max(a.gone[id] || 0, u);
  const by = new Map(a.catches.map(c => [c.id, c]));
  for (const c of b.catches || []) if (!by.has(c.id) || by.get(c.id).u < c.u) by.set(c.id, c);
  a.catches = [...by.values()].filter(c => !(a.gone[c.id] >= c.u));
  for (const [day, p] of Object.entries(b.pages || {})) if (!a.pages[day] || a.pages[day].u < p.u) a.pages[day] = p;
  if ((b.set?.u || 0) > (a.set.u || 0)) a.set = b.set;
  return a;
}

// Encrypt and store, one write at a time. Another window's newer copy is merged in first.
function persist(kk = k, d = data) {
  chain = chain.catch(() => {}).then(async () => {
    try {
      const there = readBlob();
      if (there && there.iv !== lastIv && there.salt === kk.salt) merge(d, await unseal(kk.key, there));
      const blob = await seal(kk, d);
      localStorage.setItem(STORE, JSON.stringify(blob));
      lastIv = blob.iv;
      info.error = '';
    } catch (e) {
      info.error = `NOT SAVED on this device: ${e.name === 'QuotaExceededError' ? 'storage is full' : e.message}. Export the log before closing EET.`;
      throw e;
    } finally { changed(); }
  });
  return chain;
}
let syncT = 0;
async function commit() {
  await persist();
  clearTimeout(syncT);
  syncT = setTimeout(() => sync().catch(() => {}), 3000);
}

export async function create(password) {
  if (exists()) throw new Error('There is already a log here');
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const kk = { key: await derive(password, salt, ITER), salt, iter: ITER }, d = fresh();
  await persist(kk, d);
  save('swlCode', newCode()); save('swlRev', 0); save('swlSynced', '');
  k = kk; data = d;
  await commit();
}
// Start again without the password: the locked log is kept, encrypted, under its backup code,
// where restore() finds it.
export function setAside() {
  const blob = readBlob();
  if (!blob || data) return;
  localStorage.setItem(ASIDE, JSON.stringify([...asides(), { code: code(), rev: load('swlRev', 0), blob }]));      // throws if it can't be kept
  localStorage.removeItem(STORE);
  drop();
  save('swlCode', ''); save('swlRev', 0); save('swlSynced', ''); save('swlBackedUp', 0);
  lastIv = null; info.backedUp = 0; info.error = ''; info.syncError = '';
}
async function openWith(kk) {
  await chain.catch(() => {});                           // a draft may still be being stored
  const now = readBlob(), d = Object.assign(fresh(), await unseal(kk.key, now));
  k = kk; data = d; lastIv = now.iv;
  sync().catch(() => {});
}
export async function unlock(password) {
  const blob = readBlob();
  if (!blob) throw new Error('No log on this device');
  await openWith({ key: await derive(password, blob.salt, blob.iter), salt: blob.salt, iter: blob.iter });
  if (remembers()) await keep(k);
}

// Remembering this device: the key (which the browser won't hand out, only use) is kept in
// IndexedDB, so SWL opens the log without the password. Anyone using this device can too.
export const remembers = () => load('swlRemember', true);
function idb(mode, f) {
  return new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('no storage for keys'));
    const o = indexedDB.open('eet-swl', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('keys');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const t = o.result.transaction('keys', mode), q = f(t.objectStore('keys'));
      t.oncomplete = () => { o.result.close(); res(q.result); };
      t.onerror = t.onabort = () => { o.result.close(); rej(t.error); };
    };
  });
}
const keep = kk => idb('readwrite', s => s.put(kk, 'device')).catch(() => {});      // failing just means asking next time
const drop = () => idb('readwrite', s => s.delete('device')).catch(() => {});
export async function setRemember(on) { save('swlRemember', on); await (on && k ? keep(k) : drop()); changed(); }
// Open with the remembered key; false when the password is needed.
export async function openRemembered() {
  if (data) return true;
  const blob = readBlob(), kk = blob && remembers() ? await idb('readonly', s => s.get('device')).catch(() => null) : null;
  if (!kk || kk.salt !== blob.salt) return false;
  try { await openWith(kk); return true; } catch { return false; }
}
// Forget the key and the log. A form left open is stored, encrypted, for the next unlock.
export function lock(draft = null) {
  if (!data) return Promise.resolve();
  const kk = k, d = data;
  clearTimeout(syncT);
  k = null; data = null;
  const had = d.draft;
  d.draft = draft;
  return (draft || had ? persist(kk, d) : chain).then(() => sync()).catch(() => {});
}
export async function dropDraft() { if (data?.draft) { data.draft = null; await persist(); } }

// ------------------------------------------------------------------ entries
const text = (v, n) => String(v ?? '').trim().slice(0, n);
export const newId = () => b64(crypto.getRandomValues(new Uint8Array(9))).replace(/[+/]/g, 'x');

// f: form values as text. Returns the catch, or throws with what is wrong.
export function cleanCatch(f) {
  const khz = parseFreq(f.khz);
  if (!khz) throw new Error('Frequency: kHz, like 9420, or 9.42 MHz');
  const day = text(f.day, 10);
  if (!validDay(day)) throw new Error('Date: like 2026-12-26 (UTC)');
  const utc = text(f.utc, 8).replace(/[:\sZzUTCutc]/g, '');
  if (utc && !/^([01]\d|2[0-3])[0-5]\d$/.test(utc)) throw new Error('Time: UTC, 24-hour, like 0130');
  const sig = text(f.sig, 5);
  if (sig && !/^([1-5]|[1-5]{5})$/.test(sig)) throw new Error('Signal: 1-5, or five SINPO digits like 45444');
  return { day, utc, khz, station: text(f.station, 120), mode: MODES.includes(f.mode) ? f.mode : '', sig, lang: text(f.lang, 40), notes: text(f.notes, 4000), ant: text(f.ant, 120), rx: text(f.rx, 120), loc: text(f.loc, 120) };
}
export function saveCatch(f, id = null) {
  const c = { id: id || newId(), ...cleanCatch(f), u: Date.now() };
  data.catches = [...data.catches.filter(x => x.id !== c.id), c];
  data.draft = null;
  return commit().then(() => c);
}
export function removeCatch(id) {
  data.catches = data.catches.filter(c => c.id !== id);
  data.gone[id] = Date.now();
  data.draft = null;
  return commit();
}
export function savePage(day, f) { data.pages[day] = { cond: text(f.cond, 300), text: text(f.text, 20000), u: Date.now() }; data.draft = null; return commit(); }
export function saveSet(f) { data.set = { ant: text(f.ant, 120), rx: text(f.rx, 120), loc: text(f.loc, 120), u: Date.now() }; data.draft = null; return commit(); }

const order = (a, b) => a.day.localeCompare(b.day) || (a.utc || '9999').localeCompare(b.utc || '9999') || a.u - b.u;
export const onDay = day => data.catches.filter(c => c.day === day).sort(order);
// every word must appear somewhere in the catch; newest first; nothing typed lists them all
export function find(q) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  return data.catches.filter(c => { const hay = [c.khz, c.station, c.lang, c.mode, c.notes, c.day].join(' ').toLowerCase(); return words.every(w => hay.includes(w)); }).sort((a, b) => order(b, a));
}

// ------------------------------------------------------------------ reading what was typed
// kHz from "9420", "9,420", "9420 kHz", "9.42 MHz" or a bare "9.42"
export function parseFreq(v) {
  const m = /^([\d,]*\.?\d+|\d[\d,]*\.?)\s*(k|khz|m|mhz)?$/i.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  const mhz = m[2] ? /^m/i.test(m[2]) : n < 30 && m[1].includes('.');
  const khz = Math.round(n * (mhz ? 1000 : 1) * 1000) / 1000;
  return khz > 0 && khz < 1e7 ? khz : null;
}
// SWL 9420 [kHz|MHz] [0130Z] [AM] station [45444] [notes]
export function parseQuick(line) {
  const m = /^([\d.,]+)\s*(khz|mhz)?(?:\s+|$)(.*)$/i.exec(line.trim());
  if (!m || !parseFreq(m[1] + (m[2] || ''))) return null;
  const f = { khz: m[1] + (m[2] || ''), utc: '', mode: '', station: '', sig: '', notes: '' };
  let words = m[3].split(/\s+/).filter(Boolean);
  for (let i = 0; i < 2 && words.length; i++) {
    const w = words[0].toUpperCase();
    if (!f.utc && /^\d{4}(Z|UTC)$/.test(w)) f.utc = w.slice(0, 4);
    else if (!f.mode && (MODES.includes(w) || w === 'DIGI')) f.mode = w === 'DIGI' ? 'DIGITAL' : w;
    else break;
    words = words.slice(1);
  }
  const s = words.findIndex(w => /^[1-5]{5}$/.test(w));
  f.station = (s < 0 ? words : words.slice(0, s)).join(' ');
  if (s >= 0) { f.sig = words[s]; f.notes = words.slice(s + 1).join(' '); }
  return f;
}

// ------------------------------------------------------------------ days and times
export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
export const utcTime = (ms = Date.now()) => new Date(ms).toISOString().slice(11, 16).replace(':', '');
export const addDays = (day, n) => utcDay(Date.parse(`${day}T00:00:00Z`) + n * 86400e3);
export function validDay(d) { const t = /^\d{4}-\d\d-\d\d$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN; return !isNaN(t) && utcDay(t) === d; }
// "7:30 PM CST", with the weekday first when it is a different day there
export function central(day, utc) {
  if (!utc) return '';
  const t = Date.parse(`${day}T${utc.slice(0, 2)}:${utc.slice(2)}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).formatToParts(t).map(x => [x.type, x.value]));
  return `${+p.day === +day.slice(8) ? '' : `${p.weekday} `}${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`;
}

// ------------------------------------------------------------------ export (not encrypted)
export function toCSV() {
  const q = v => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [...data.catches].sort(order).map(c => [c.day, c.utc, central(c.day, c.utc), c.khz, c.mode, c.station, c.sig, c.lang, c.notes, c.ant, c.rx, c.loc]);
  return [['date_utc', 'time_utc', 'central', 'khz', 'mode', 'station', 'signal', 'language', 'notes', 'antenna', 'receiver', 'location'], ...rows].map(r => r.map(v => q(String(v))).join(',')).join('\r\n') + '\r\n';
}
export function toText() {
  const days = [...new Set([...data.catches.map(c => c.day), ...Object.keys(data.pages).filter(d => data.pages[d].cond || data.pages[d].text)])].sort();
  return days.map(d => {
    const p = data.pages[d] || {}, out = [`== ${d} UTC ==`];
    if (p.cond) out.push(`Conditions: ${p.cond}`);
    for (const c of onDay(d)) {
      out.push(`${c.utc ? `${c.utc}Z (${central(c.day, c.utc)})` : 'no time'}  ${c.khz} kHz${c.mode ? ` ${c.mode}` : ''}  ${c.station || 'unknown'}${c.lang ? `, ${c.lang}` : ''}${c.sig ? `  signal ${c.sig}` : ''}`);
      if (c.notes) out.push(...c.notes.split('\n').map(l => `    ${l}`));
      const kit = [c.rx, c.ant, c.loc].filter(Boolean).join(' / ');
      if (kit) out.push(`    [${kit}]`);
    }
    if (p.text) out.push('', p.text);
    return out.join('\n');
  }).join('\n\n') + '\n';
}

// ------------------------------------------------------------------ backup on the push server
// Filed under a code made here. The server sees only ciphertext. Each copy has a revision
// number; if another device stored one since, it is merged in before ours replaces it.
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => ABC[b % 32]).join('');
export const showCode = c => c.replace(/(.{4})(?=.)/g, '$1-');

let syncing = null;
export function sync() {
  syncing = (syncing || Promise.resolve()).catch(() => {}).then(async () => {
    try { await syncOnce(); info.syncError = ''; } catch (e) { info.syncError = e.message; throw e; } finally { changed(); }
  });
  return syncing;
}
async function syncOnce() {
  if (!push.serverUrl() || !code()) return;
  let reached = false;
  if (data) {                                            // open: look for another device's changes
    const r = await push.remCall('/swl/get', { code: code() });
    reached = true;
    if (r.blob && r.rev !== load('swlRev', 0)) await takeIn(r);
  }
  for (let i = 0; i < 3; i++) {
    const blob = readBlob();
    if (!blob || blob.iv === load('swlSynced', '')) { if (blob && reached) done(); return; }
    const r = await push.remCall('/swl/put', { code: code(), rev: load('swlRev', 0), blob });
    if (r.ok) { save('swlRev', r.rev); save('swlSynced', blob.iv); done(); return; }
    await takeIn(r);
  }
  throw new Error('the backup keeps changing');
}
function done() { info.backedUp = Date.now(); save('swlBackedUp', info.backedUp); }
async function takeIn(r) {
  if (!data) throw new Error('newer copy in the backup; it is merged at the next unlock');
  if (r.blob.salt !== k.salt) throw new Error('the backup belongs to a different log');
  const theirs = await unseal(k.key, r.blob);
  if (!data) throw new Error('locked');
  merge(data, theirs);
  await persist();
  save('swlRev', r.rev);
}
export async function restore(typed, password) {
  if (exists()) throw new Error('There is already a log here');
  const c = String(typed).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(c)) throw new Error('A backup code is 16 letters and numbers');
  const kept = asides().find(x => x.code === c);
  let r;
  try { r = await push.remCall('/swl/get', { code: c }); } catch (e) { if (!kept) throw e; }
  // a copy set aside here is at least as new, unless another device has backed up since
  const mine = kept && (!r?.blob || r.rev <= kept.rev);
  if (mine) r = kept;
  if (!r.blob) throw new Error('No backup under that code');
  const key = await derive(password, r.blob.salt, r.blob.iter);
  const d = Object.assign(fresh(), await unseal(key, r.blob));
  localStorage.setItem(STORE, JSON.stringify(r.blob));
  save('swlCode', c); save('swlRev', r.rev); save('swlSynced', mine ? '' : r.blob.iv);
  if (kept) localStorage.setItem(ASIDE, JSON.stringify(asides().filter(x => x.code !== c)));
  k = { key, salt: r.blob.salt, iter: r.blob.iter }; data = d; lastIv = r.blob.iv;
  if (mine) sync().catch(() => {}); else done();
  if (remembers()) await keep(k);
}
