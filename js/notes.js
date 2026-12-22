// Notes and to-dos, kept on the phone and backed up to the push server (newest copy wins).
// The backup is filed under a 16-character code made on the phone. After the app or its data
// has been deleted, NOTES RESTORE <code> brings them back.

import { load, save } from './store.js?v=202612212142';
import * as push from './push.js?v=202612212142';

export let notes = load('notes', []);      // [{id, kind: 'note'|'todo', text, done, t}]
let at = load('notesAt', 0);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

function changed() {
  at = Date.now();
  save('notes', notes);
  save('notesAt', at);
  clearTimeout(changed.t);
  changed.t = setTimeout(() => backup().catch(() => {}), 3000);
}

export function add(kind, text) {
  const n = { id: newId(), kind, text: text.slice(0, 500), done: false, t: Date.now() };
  notes.push(n);
  changed();
  return n;
}
export function toggle(id) { const n = notes.find(x => x.id === id); if (n) { n.done = !n.done; changed(); } return n; }
export function remove(id) { notes = notes.filter(x => x.id !== id); changed(); }
export function clearDone() { const k = notes.length; notes = notes.filter(x => !(x.kind === 'todo' && x.done)); changed(); return k - notes.length; }

// list order: open to-dos, done to-dos, notes (newest first)
export function ordered() {
  const todo = notes.filter(n => n.kind === 'todo');
  return [...todo.filter(n => !n.done), ...todo.filter(n => n.done), ...notes.filter(n => n.kind === 'note').sort((a, b) => b.t - a.t)];
}
export const openTodos = () => notes.filter(n => n.kind === 'todo' && !n.done);

// ------------------------------------------------------------------ backup
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';          // no I, O, 0 or 1
export const cleanCode = t => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const showCode = c => c.replace(/(.{4})(?=.)/g, '$1-');
export let code = load('notesCode', '');
export let backedUp = load('notesBackedUp', 0);          // when the last backup went through
function useCode(c) { code = c; save('notesCode', c); }
function newCode() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => ABC[b % 32]).join(''); }

export async function backup() {
  if (!push.serverUrl()) return false;
  if (!code) useCode(newCode());
  const r = await push.remCall('/notes/put', { code, notes, at });
  if (!r.ok) return false;                               // the server has a newer copy
  backedUp = Date.now();
  save('notesBackedUp', backedUp);
  return true;
}
// On start: take the server copy when it is newer, or send ours. Returns true if restored.
export async function restore() {
  if (!push.serverUrl() || (!code && !notes.length)) return false;
  if (!code) { await backup(); return false; }
  const r = await push.remCall('/notes/get', { code });
  if (r.at > at && Array.isArray(r.notes)) {
    notes = r.notes; at = r.at;
    save('notes', notes); save('notesAt', at);
    return true;
  }
  if (at && r.at < at) await backup();
  return false;
}
// NOTES RESTORE <code>: add the backup's notes to whatever is here and keep using that code.
export async function restoreFrom(text) {
  const c = cleanCode(text);
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(c)) throw new Error('a backup code is 16 letters and numbers');
  const r = await push.remCall('/notes/get', { code: c });
  if (!r.at) throw new Error('no backup under that code');
  const mine = new Set(notes.map(n => n.id));
  const extra = r.notes.filter(n => !mine.has(n.id));
  notes = [...extra, ...notes];
  useCode(c);
  changed();
  return extra.length;
}
