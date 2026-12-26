// The shortwave log's screens. Lists are drawn on the character grid like every other panel;
// anything typed goes into real inputs laid over it, so it never reaches the command line,
// whose history is stored in plain text.

import * as swl from './swl.js?v=202612261429';
import { seg, L, blank, wrap, btn, flow, ascii } from './text.js?v=202612261429';
import { ago } from './util.js?v=202612261429';

const IDLE = 10 * 60e3;
let el = null, hooks = null;
let form = null;                         // {kind, id, day}
let day = null;                          // the day shown; null follows today
let query = null;                        // what FIND looked for, or null
let quick = null;                        // a catch typed on the command line while locked
let sure = false, busy = false, touched = Date.now();

const today = () => day || swl.utcDay();

export function init(element, h) {
  el = element; hooks = h;
  swl.onChange(() => hooks.redraw());
  el.addEventListener('submit', e => { e.preventDefault(); submit(); });
  el.addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { e.preventDefault(); formAct(b.dataset.f); } });
  for (const ev of ['pointerdown', 'keydown', 'input']) document.addEventListener(ev, () => { touched = Date.now(); }, true);
}
export const idle = () => Date.now() - touched > IDLE;
export const isOpen = swl.isOpen;

// SWL, SWL 9420 AM Voice of Greece 45444 Greek music, SWL FIND greece, SWL 2026-12-20, SWL LOCK
export function command(arg) {
  const day_ = /^\d{4}-\d\d-\d\d$/.test(arg) ? arg : null;
  if (day_) { if (!swl.validDay(day_)) return hooks.log('SWL: no such date'); day = day_; query = null; }
  else if (/^find\b/i.test(arg)) query = arg.slice(4).trim();
  else if (arg) {
    const q = swl.parseQuick(arg);
    if (!q) return hooks.log('SWL 9420 AM <station> 45444 <notes>');
    if (swl.isOpen()) addQuick(q); else quick = q;
  }
  if (!swl.isOpen()) { if (!form) begin(); }
  else if ((day_ || query != null) && !['catch', 'page', 'station'].includes(form?.kind)) closeForm();
  hooks.redraw();
}
let opening = false;
async function begin() {
  if (opening) return;
  opening = true;
  try { if (await swl.openRemembered()) opened(); else openForm(swl.exists() ? 'unlock' : 'setup'); } finally { opening = false; }
}
function addQuick(q) {
  const now = Date.now();
  swl.saveCatch({ ...swl.data.set, ...q, day: swl.utcDay(now), utc: q.utc || swl.utcTime(now) })
    .then(() => { day = null; query = null; hooks.log('SWL: catch saved'); }).catch(e => hooks.log(`SWL: ${e.message}`));
}

// ------------------------------------------------------------------ forms
const F = {
  setup: { title: 'Set a password', go: 'CREATE LOG', fields: [['user', 'Name', 'user'], ['pw', 'Password', 'password', 'new-password'], ['pw2', 'Again', 'password', 'new-password']], more: [['SHOW', 'show'], ['COPY', 'copy'], ['RESTORE A BACKUP', 'restore']],
    note: `Save the password before you tap CREATE LOG: COPY it into your Passwords app or a note. The next screen asks for it again to be sure you have it. At least ${swl.MIN_PASSWORD} characters. It encrypts the log here and in its backup, and nobody can reset it.` },
  check: { title: 'Check your password', go: 'UNLOCK', fields: [['user', 'Name', 'user'], ['pw', 'Password', 'password', 'current-password']], more: [['SHOW', 'show'], ['START OVER', 'new']],
    note: 'Get the password from wherever you saved it and enter it here. If it did not save, START OVER now, while the log is still empty.' },
  unlock: { title: 'Locked', go: 'UNLOCK', get note() { return swl.remembers() ? 'After this, SWL opens without the password on this device. Keep the password anyway: a new phone needs it.' : ''; }, fields: [['user', 'Name', 'user'], ['pw', 'Password', 'password', 'current-password']], more: [['SHOW', 'show'], ['FORGOT IT', 'forgot']] },
  forgot: { title: 'Forgot the password', go: 'START A NEW LOG', fields: [], more: [['BACK', 'locked']] },
  restore: { title: 'Restore a backup', go: 'RESTORE', fields: [['code', 'Backup code'], ['user', 'Name', 'user'], ['pw', 'Password', 'password', 'current-password']], more: [['SHOW', 'show'], ['BACK', 'back']] },
  catch: { title: 'Catch', go: 'SAVE', cancel: true, fields: [['khz', 'kHz', 'decimal'], ['station', 'Station'], ['mode', 'Mode', 'select'], ['sig', 'Signal', 'numeric'], ['lang', 'Language'], ['day', 'Date UTC'], ['utc', 'Time UTC', 'numeric'], ['notes', 'Notes', 'area'], ['ant', 'Antenna'], ['rx', 'Receiver'], ['loc', 'Location']],
    note: 'Only the frequency is required. Signal is 1-5 or SINPO (45444).' },
  page: { title: 'Day page', go: 'SAVE', cancel: true, fields: [['cond', 'Conditions'], ['text', 'Page', 'page']] },
  station: { title: 'Station', go: 'SAVE', cancel: true, fields: [['ant', 'Antenna'], ['rx', 'Receiver'], ['loc', 'Location']], note: 'Filled in on each new catch. Catches already logged keep what they had.' },
  find: { title: 'Find', go: 'FIND', cancel: true, fields: [['q', 'Look for']], note: 'Frequency, station, language or any word. Leave it empty to list every catch.' },
};
const node = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

function forgotNote() {
  const code = swl.showCode(swl.code());
  return `Without the password the log cannot be read. Look in the Passwords app first. A new log starts empty with a new password. The old one is not erased: it stays on this device, still encrypted, and if the password turns up, RESTORE A BACKUP opens it with this code. Write it down: ${code}`;
}
function openForm(kind, { id = null, day: d = null, values = {} } = {}) {
  const f = F[kind], note = kind === 'forgot' ? forgotNote() : f.note;
  form = { kind, id, day: d }; sure = false; busy = false;
  const rows = f.fields.map(([name, label, type, auto]) => {
    let inp;
    if (type === 'select') inp = node('select', { name }, ...['', ...swl.MODES].map(m => node('option', { value: m, textContent: m || '--' })));
    else if (type === 'area' || type === 'page') inp = node('textarea', { name, rows: type === 'page' ? 9 : 3 });
    else {
      inp = node('input', { name, type: type === 'password' ? 'password' : 'text', autocomplete: auto || 'off', spellcheck: false });
      // iPhones save a password only with a name to file it under
      if (type === 'user') { inp.autocomplete = 'username'; inp.readOnly = true; values = { user: 'EET shortwave log', ...values }; }
      if (type === 'user' || type === 'password') inp.id = `swl-${name}`;
      if (type === 'decimal' || type === 'numeric') inp.inputMode = type;
      if (type === 'password' || name === 'code') inp.autocapitalize = 'none';
    }
    inp.value = values[name] ?? '';
    return node('label', { className: type === 'page' ? 'tall' : '' }, node('span', { textContent: label }), inp);
  });
  const b = (text, act) => { const x = node('button', { type: act ? 'button' : 'submit', textContent: `[ ${text} ]` }); if (act) x.dataset.f = act; return x; };
  const buttons = node('div', { className: 'go' }, b(f.go), ...(f.cancel ? [b('CANCEL', 'cancel')] : []), ...(kind === 'catch' && id ? [b('DELETE', 'delete')] : []), ...(f.more || []).map(([t, a]) => b(t, a)));
  const title = kind === 'catch' ? (id ? 'Edit catch' : 'New catch') : kind === 'page' ? `Day page, ${d} UTC` : f.title;
  const err = node('p', { className: 'err' });
  // the catch form is taller than a phone, so its buttons go first
  el.replaceChildren(node('h1', { textContent: `Form EET-SWL: ${title}` }), ...(kind === 'catch' ? [buttons, err, ...rows] : [...rows, err, buttons]), ...(note ? [node('p', { textContent: note })] : []));
  el.scrollTop = 0;
  hooks.redraw();
  setTimeout(() => el.querySelector('input:not([readonly])')?.focus({ preventScroll: true }), 0);
}
function closeForm() { form = null; el.replaceChildren(); el.hidden = true; hooks.redraw(); }
const values = () => Object.fromEntries([...el.elements].filter(x => x.name).map(x => [x.name, x.value]));
function fail(t) { const p = el.querySelector('.err'); if (p) p.textContent = t; }

async function submit() {
  if (busy || !form) return;
  const { kind, id, day: d } = form, v = values();
  busy = true;
  fail(v.pw != null ? 'Working...' : '');
  try {
    if (kind === 'setup') { if (v.pw !== v.pw2) throw new Error('The two do not match'); await swl.create(v.pw); await swl.lock(); openForm('check'); }
    else if (kind === 'forgot') { swl.setAside(); openForm('setup'); }
    else if (kind === 'unlock' || kind === 'check') { await swl.unlock(v.pw); opened(); }
    else if (kind === 'restore') { await swl.restore(v.code, v.pw); opened(); }
    else if (kind === 'catch') { const c = await swl.saveCatch(v, id || (form.nid ??= swl.newId())); day = c.day === swl.utcDay() ? null : c.day; closeForm(); }
    else if (kind === 'page') { await swl.savePage(d, v); closeForm(); }
    else if (kind === 'station') { await swl.saveSet(v); closeForm(); }
    else if (kind === 'find') { query = v.q.trim(); closeForm(); hooks.top(); }
  } catch (e) { fail(e.message); } finally { busy = false; }
}
function opened() {
  touched = Date.now();
  closeForm();
  if (!hooks.shown()) { lock(); return; }                // left the app while it was unlocking
  if (quick) { addQuick(quick); quick = null; }
  const dr = swl.data.draft;
  if (dr && F[dr.kind]) { openForm(dr.kind, dr); hooks.log('SWL: unsaved form reopened'); }
}
function formAct(a) {
  if (busy) return;
  if (a === 'cancel') { closeForm(); swl.dropDraft().catch(() => {}); }
  else if (a === 'restore') openForm('restore');
  else if (a === 'back') openForm('setup');
  else if (a === 'forgot') openForm('forgot');
  else if (a === 'locked') openForm('unlock');
  else if (a === 'new') { swl.setAside(); openForm('setup'); }
  else if (a === 'show') {
    const ps = [...el.querySelectorAll('[name=pw], [name=pw2]')], hide = ps[0].type === 'text';
    for (const p of ps) p.type = hide ? 'password' : 'text';
    el.querySelector('[data-f=show]').textContent = hide ? '[ SHOW ]' : '[ HIDE ]';
  }
  else if (a === 'copy') {
    const pw = el.elements.pw.value;
    if (!pw) return fail('Type or generate a password first');
    navigator.clipboard.writeText(pw).then(() => fail('Copied. Paste it somewhere safe now.')).catch(() => fail('Could not copy. Tap SHOW and write it down.'));
  }
  else if (a === 'delete') {
    if (!sure) { sure = true; el.querySelector('[data-f=delete]').textContent = '[ SURE? DELETE ]'; return; }
    swl.removeCatch(form.id).catch(() => {});
    closeForm();
  }
}

// Lay the form over the panel's area, or hide it (a warning, the clock and alarms cover it).
export function place(r) {
  el.hidden = !r || !form;
  if (!el.hidden) Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
}
export function lock() {
  const keep = form && ['catch', 'page', 'station'].includes(form.kind) ? { ...form, values: values() } : null;
  form = null; day = null; query = null; quick = null;
  el.replaceChildren(); el.hidden = true;
  return swl.lock(keep);
}

// ------------------------------------------------------------------ taps
export function action(arg) {
  const [what, ...rest] = arg.split(':'), v = rest.join(':');
  if (what === 'lock') return hooks.lock();
  if (!swl.isOpen()) return;
  if (what === 'step') { const d = swl.addDays(today(), +v); day = d === swl.utcDay() ? null : d; hooks.top(); }
  else if (what === 'day') { day = v === swl.utcDay() ? null : v; query = null; hooks.top(); }
  else if (what === 'today') { day = null; query = null; hooks.top(); }
  else if (what === 'add') openForm('catch', { values: { ...swl.data.set, day: today(), utc: day ? '' : swl.utcTime() } });
  else if (what === 'edit') { const c = swl.data.catches.find(x => x.id === v); if (c) openForm('catch', { id: v, values: c }); }
  else if (what === 'page') openForm('page', { day: today(), values: swl.data.pages[today()] || {} });
  else if (what === 'station') openForm('station', { values: swl.data.set });
  else if (what === 'find') openForm('find', { values: { q: query || '' } });
  else if (what === 'remember') swl.setRemember(v === 'on');
  else if (what === 'export') return save(v);
  hooks.redraw();
}
async function save(kind) {
  const name = `shortwave-log-${swl.utcDay()}.${kind}`;
  const file = new File([kind === 'csv' ? '\uFEFF' + swl.toCSV() : swl.toText()], name, { type: kind === 'csv' ? 'text/csv' : 'text/plain' });
  // a home-screen app on iPhone has no downloads; its share sheet can save to Files
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = node('a', { href: URL.createObjectURL(file), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}

// ------------------------------------------------------------------ the panel
const dayLabel = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).replace(/,/g, '');
const count = n => `${n} catch${n === 1 ? '' : 'es'}`;

function catchLines(c, w, withDay) {
  const act = withDay ? `swl:day:${c.day}` : `swl:edit:${c.id}`;
  const lines = [[seg(String(c.khz).padStart(6), 'hi', act), seg(' kHz', 'mid', act), seg(` ${c.mode}`.trimEnd(), '', act), seg(c.sig ? `  ${c.sig.length === 5 ? 'SINPO' : 'signal'} ${c.sig}` : '', 'mid', act)]];
  const when = c.utc ? `${c.utc}Z (${swl.central(c.day, c.utc)})` : 'no time';
  const add = (t, cls) => { for (const ln of wrap(t, w - 2, cls, act)) lines.push([seg('  ', '', act), ...ln]); };
  add(`${withDay ? `${c.day}  ` : ''}${when}`, 'mid');
  add(`${c.station || 'Unknown'}${c.lang ? `, ${c.lang}` : ''}`, 'hi');
  if (c.notes) add(c.notes, '');
  const s = swl.data.set;
  const kit = [c.rx !== s.rx && c.rx, c.ant !== s.ant && c.ant, c.loc !== s.loc && c.loc].filter(Boolean);   // only when unlike the usual
  if (kit.length) add(`On ${kit.join(', ')}`, 'dim');
  lines.push(blank());
  return lines;
}

export function panel(state, w) {
  if (form || !swl.isOpen()) return { lines: [], anchors: {} };
  const lines = [L('Form EET-SWL:'), L('Shortwave Log'), blank()];
  if (swl.info.error) lines.push(...wrap(swl.info.error, w, 'inv'), blank());
  if (query != null) {
    const hits = swl.find(query);
    lines.push(...wrap(query ? `${count(hits.length)} matching ${ascii(query)}` : `All ${count(hits.length)}`, w, 'mid'), ...flow([btn('FIND', 'swl:find'), btn('BACK TO DAY', `swl:day:${today()}`)], w), blank());
    for (const c of hits.slice(0, 200)) lines.push(...catchLines(c, w, true));
    if (hits.length > 200) lines.push(...wrap('Showing the newest 200. Add a word to narrow it.', w, 'dim'));
    return { lines, anchors: {} };
  }
  const d = today(), now = Date.now(), list = swl.onDay(d), pg = swl.data.pages[d];
  lines.push(...flow([btn('<', 'swl:step:-1'), seg(`${dayLabel(d)} UTC`, 'hi'), btn('>', 'swl:step:1'), ...(day ? [btn('TODAY', 'swl:today')] : [])], w));
  lines.push(...wrap(`Now ${swl.utcTime(now)}Z (${swl.central(swl.utcDay(now), swl.utcTime(now))}). ${count(list.length)} this day.`, w, 'mid'));
  lines.push(...flow([btn('+ CATCH', 'swl:add'), btn('DAY PAGE', 'swl:page'), btn('FIND', 'swl:find')], w), blank());
  if (pg?.cond) lines.push(...wrap(`Conditions: ${pg.cond}`, w, 'mid', 'swl:page'), blank());
  for (const c of list) lines.push(...catchLines(c, w, false));
  if (!list.length) lines.push(...wrap('No catches this day.', w, 'dim'), blank());
  if (pg?.text) lines.push(L(seg('DAY PAGE', 'mid')), ...wrap(pg.text, w, '', 'swl:page'), blank());
  const s = swl.data.set;
  lines.push(...wrap(s.ant || s.rx || s.loc ? `Antenna: ${s.ant || '--'}\nReceiver: ${s.rx || '--'}\nLocation: ${s.loc || '--'}` : 'Set your antenna, receiver and location once with STATION.', w, 'dim'));
  lines.push(...flow([btn('STATION', 'swl:station'), btn('SAVE CSV', 'swl:export:csv'), btn('SAVE TXT', 'swl:export:txt'), btn('LOCK', 'swl:lock')], w), blank());
  const on = swl.remembers();
  lines.push(...wrap(on ? 'This device is remembered: SWL opens the log without the password, for anyone using it.' : 'The password is asked for every time.', w, 'dim'), L(btn(on ? 'ASK FOR PASSWORD' : 'REMEMBER THIS DEVICE', `swl:remember:${on ? 'off' : 'on'}`)), blank());
  const i = swl.info;
  lines.push(...wrap(`Backup code ${swl.showCode(swl.code())}`, w, 'mid'));
  lines.push(...wrap(`${i.syncError ? `Backup problem: ${i.syncError}. ` : ''}${i.backedUp ? `Backed up ${ago(i.backedUp)}.` : 'Not backed up yet.'} On a new device, SWL then RESTORE A BACKUP needs this code and your password. Saved CSV and TXT files are not encrypted.`, w, i.syncError ? 'hi' : 'dim'));
  return { lines, anchors: {} };
}
