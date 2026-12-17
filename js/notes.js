// Notes and to-dos, kept on the phone and backed up to the push server (newest copy wins).

import { load, save } from './store.js?v=202612171415';
import * as push from './push.js?v=202612171415';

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

async function sub() {
  try { return push.support() === 'ok' ? await push.subscription() : null; } catch { return null; }
}
export async function backup() {
  const s = await sub();
  if (!s) return false;
  await push.remCall('/rem/notes-put', { endpoint: s.endpoint, notes, at });
  return true;
}
// take the server copy when it is newer (or the phone has none); returns true if restored
export async function restore() {
  const s = await sub();
  if (!s) return false;
  const r = await push.remCall('/rem/notes-get', { endpoint: s.endpoint });
  if (r && r.at > at && Array.isArray(r.notes)) {
    notes = r.notes;
    at = r.at;
    save('notes', notes);
    save('notesAt', at);
    return true;
  }
  if (notes.length && (!r || r.at < at)) await backup();
  return false;
}
