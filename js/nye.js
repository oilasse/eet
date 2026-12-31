// New Year's Eve media: a YouTube video or an audio file lined up so that a chosen moment falls
// on midnight. Everything works from "when is midnight" (ms), so a rehearsal is the same code.
//
// A video from a post on X, or from the camera roll, is saved on the phone first (a "clip") and
// plays from there: nothing to load at midnight.
//
// iPhones only let sound start after a tap, so the video is "armed" beforehand: it plays for a
// few seconds (which also gets an ad at the start out of the way), is paused, and waits.

import { settings, saveSettings } from './store.js?v=202612311310';

const MAX_LEAD = 300;                 // start at most five minutes before midnight
const LATE = 20e3;                    // nothing new starts later than this after midnight

export const cfg = () => settings.nye;
export const has = () => !!(cfg().video || cfg().file);

// ------------------------------------------------------------------ parsing and timing
export function parseTime(s) {
  s = String(s || '').trim().toLowerCase();
  let m = /^(?:(\d+):)?(\d{1,3}):(\d{2}(?:\.\d+)?)$/.exec(s);
  if (m) return (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3];
  m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/.exec(s);
  return s && m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null;
}
export function fmtPos(t) {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = +(t % 60).toFixed(1);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${s < 10 ? '0' : ''}${s}`;
}
const POST = /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:twitter|x|fxtwitter|vxtwitter|fixupx|fixvx|twittpr)\.com\/(?:[^\s?#]*\/)?status(?:es)?\/(\d{1,20})(?:\.mp4|\/video\/(\d))?/i;
// "<link> 2:35 [START]" -> {id, at, start} (YouTube), {post, n, at, start} (X) or {error}
export function parseVideo(arg) {
  const words = String(arg || '').trim().split(/\s+/).filter(Boolean);
  const start = /^start$/i.test(words[words.length - 1] || '') && !!words.pop();
  const link = words.shift() || '';
  const post = POST.exec(link);
  if (post) {
    const at = parseTime(words[0]);
    return at == null ? { error: 'Add the moment for midnight, like NYE VIDEO <link> 0:42' } : { post: post[1], n: +post[2] || 1, at, start };
  }
  const id = (/(?:youtu\.be\/|[?&]v=|\/(?:shorts|live|embed|v)\/)([\w-]{11})(?![\w-])/i.exec(link) || /^([\w-]{11})$/.exec(link) || [])[1];
  if (!id) return { error: 'That is not a YouTube or X link. Usage: NYE VIDEO <link> 2:35' };
  const inLink = /[?&#]t=([\dhms]+)/i.exec(link);
  const at = words.length ? parseTime(words[0]) : inLink ? parseTime(inLink[1]) : null;
  if (at == null) return { error: 'Add the moment for midnight, like NYE VIDEO <link> 2:35' };
  return { id, at, start };
}
export function parseFile(arg) {
  const words = String(arg || '').trim().split(/\s+/).filter(Boolean);
  const start = /^start$/i.test(words[words.length - 1] || '') && !!words.pop();
  const at = parseTime(words[0]);
  return at == null ? { error: 'Add the moment for midnight, like NYE FILE 2:35' } : { at, start };
}
// When to begin and where: {startAt (ms), from (s)}. `start` begins at the moment on midnight.
export function plan(m, midnight) {
  const lead = m.start ? 0 : Math.min(m.at, MAX_LEAD);
  return { startAt: midnight - lead * 1000, from: m.at - lead };
}
export const posAt = (m, midnight, now) => m.at + (now - midnight) / 1000;

// ------------------------------------------------------------------ the audio file (IndexedDB)
function db() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('eet-nye', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('f');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function idb(mode, fn) {
  const d = await db();
  try {
    return await new Promise((ok, no) => { const t = d.transaction('f', mode), q = fn(t.objectStore('f')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
  } finally { d.close(); }
}

let ctxOf = () => null, log = () => {}, changed = () => {};
export function init(o) { ctxOf = o.context; log = o.log; changed = o.changed; }

// ------------------------------------------------------------------ clips: saving a video
const MAX_MB = 120;
// The best file for a phone out of what the post offers: up to 720 lines, highest bitrate.
// Their API: github.com/FxEmbed/FxEmbed. A "tag" on the address makes X's server refuse it.
export function pickVideo(j, n = 1) {
  const p = j?.status || j?.tweet;
  const list = [p, p?.quote].map(q => q?.media?.videos || []).find(l => l.length);
  const v = list?.[Math.min(n, list.length) - 1];
  if (!v) return null;
  const f = (v.formats || v.variants || []).filter(q => q.url && (q.container === 'mp4' || /\.mp4(\?|$)/.test(q.url)) && (!q.codec || q.codec === 'h264'));
  const lines = q => { const m = /\/(\d+)x(\d+)\//.exec(q.url); return Math.min(q.width || (m ? +m[1] : 0), q.height || (m ? +m[2] : 0)) || (q.bitrate > 3e6 ? 1080 : 0); };
  const ok = f.filter(q => lines(q) <= 720);
  const best = (ok.length ? ok : f).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] || (/\.mp4(\?|$)/.test(v.url || '') ? v : null);
  if (!best) return null;
  const u = new URL(best.url);
  u.searchParams.delete('tag');
  return { url: u.href, duration: v.duration || null, silent: v.type === 'gif', name: `${p.author?.screen_name ? `@${p.author.screen_name}: ` : ''}${p.text || 'video'}` };
}
const clean = s => String(s).replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 60) || 'video';
async function timedFetch(url, ms, opt) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...opt, signal: c.signal }); }
  catch (e) { throw new Error(c.signal.aborted ? 'no answer' : 'could not connect'); }
  finally { clearTimeout(t); }
}
export async function fetchPost(m, progress = () => {}) {
  const r = await timedFetch(`https://api.fxtwitter.com/2/status/${m.post}`, 20e3, { referrerPolicy: 'no-referrer' });
  const j = await r.json().catch(() => null);
  const v = pickVideo(j, m.n);
  if (!v) throw new Error(r.status === 401 ? 'that account is private' : r.status === 404 ? 'the post is gone or private' : r.ok ? 'that post has no video' : `the lookup failed (${r.status})`);
  if (v.duration && m.at >= v.duration) throw new Error(`it is only ${fmtPos(Math.floor(v.duration))} long`);
  // X's video server refuses requests that name another site
  const f = await timedFetch(v.url, 30e3, { referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!f.ok) throw new Error(`X refused the download (${f.status})`);
  const total = +f.headers.get('content-length') || 0;
  if (total > MAX_MB * 1048576) throw new Error(`it is too big (${Math.round(total / 1048576)} MB)`);
  const parts = [], rd = f.body.getReader();
  let got = 0;
  for (;;) {
    const t = await Promise.race([rd.read(), new Promise((_, no) => setTimeout(() => no(new Error('the download stopped')), 30e3))]);
    if (t.done) break;
    parts.push(t.value); got += t.value.length;
    if (got > MAX_MB * 1048576) { rd.cancel(); throw new Error('it is too big'); }
    if (total) progress(got / total);
  }
  await saveClip(new Blob(parts, { type: 'video/mp4' }), m, v.name, { post: m.post, silent: v.silent });
}
// Check that this phone can play it, then keep it.
export async function saveClip(blob, m, name, extra = {}) {
  if (blob.size > MAX_MB * 1048576) throw new Error(`it is too big (${Math.round(blob.size / 1048576)} MB, the limit is ${MAX_MB})`);
  const d = await probe(blob);
  if (m.at >= d) throw new Error(`it is only ${fmtPos(Math.floor(d))} long`);
  const data = await blob.arrayBuffer();
  await idb('readwrite', s => s.put({ data, type: blob.type || 'video/mp4' }, 'video')).catch(() => { throw new Error('there is no room to save it'); });
  removeVideo();
  cfg().video = { kind: 'clip', id: `clip-${Date.now()}`, at: m.at, start: m.start, dur: d, name: clean(name), ...extra };
  saveSettings();
  navigator.storage?.persist?.().catch(() => {});
}
function probe(blob) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(blob), el = document.createElement('video');
    const end = fn => { clearTimeout(t); el.removeAttribute('src'); URL.revokeObjectURL(url); fn(); };
    const t = setTimeout(() => end(() => no(new Error('this phone could not open it'))), 20e3);
    el.preload = 'metadata'; el.muted = true; el.playsInline = true;
    el.onloadedmetadata = () => { const d = el.duration; end(() => (d > 0 && d < 1e6 ? ok(d) : no(new Error('its length is unknown')))); };
    el.onerror = () => end(() => no(new Error('this phone cannot play it')));
    el.src = url;
  });
}
// Drops the saved copy too
export function forgetClip() { idb('readwrite', s => s.delete('video')).catch(() => {}); }

// A <video> with the few calls of YouTube's player that are used here
class Clip {
  constructor(blob, from, ready, error) {
    this.url = URL.createObjectURL(blob);
    const el = this.el = document.createElement('video');
    Object.assign(el, { playsInline: true, preload: 'auto', controls: true });
    el.setAttribute('playsinline', '');
    el.addEventListener('loadeddata', () => { if (from) el.currentTime = from; ready(); }, { once: true });
    el.addEventListener('error', () => { if (this.el) error('this phone cannot play it'); });
    document.querySelector('#yt').replaceChildren(el);
    el.src = this.url;
    el.load();
  }
  playVideo() { this.el.play()?.catch(() => {}); }                 // refused without a tap: the message says so
  pauseVideo() { this.el.pause(); }
  seekTo(t) { this.el.currentTime = Math.max(0, t); }
  getCurrentTime() { return this.el.currentTime; }
  getPlayerState() { const e = this.el; return e.ended ? 0 : e.paused ? 2 : e.seeking || e.readyState < 3 ? 3 : 1; }
  destroy() { const e = this.el; this.el = null; e.pause(); e.removeAttribute('src'); e.remove(); URL.revokeObjectURL(this.url); }
}

let buffer = null, bufState = '', src = null;            // bufState: '', 'loading', 'ready', 'bad'
export async function setFile(file, m) {
  const data = await file.arrayBuffer();
  const buf = await decode(data.slice(0));               // refuse it now, not at midnight
  if (m.at >= buf.duration) throw new Error(`it is only ${fmtPos(Math.floor(buf.duration))} long`);
  await idb('readwrite', s => s.put(data, 'audio'));
  buffer = buf; bufState = 'ready';
  cfg().file = { name: String(file.name || 'audio').replace(/[^\x20-\x7e]/g, '?').slice(0, 40), at: m.at, start: m.start };
  saveSettings();
}
function decode(data) {
  const c = ctxOf();
  if (!c) return Promise.reject(new Error('sound is not available'));
  return new Promise((ok, no) => { c.decodeAudioData(data, ok, () => no(new Error('this file type cannot be played'))); });
}
function loadFile() {
  if (bufState || !cfg().file) return;
  bufState = 'loading';
  idb('readonly', s => s.get('audio')).then(d => { if (!d) throw new Error('the file is gone, choose it again'); return decode(d); })
    .then(b => { buffer = b; bufState = 'ready'; changed(); })
    .catch(e => { bufState = 'bad'; log(`Midnight audio: ${e.message}`); });
}
function stopFile() { if (src) { try { src.stop(); } catch { /* already over */ } src = null; } }
function playFile(midnight, now) {
  const c = ctxOf(), m = cfg().file;
  if (src || bufState !== 'ready' || !c || c.state !== 'running') return false;
  const p = plan(m, midnight), wait = Math.max(0, (p.startAt - now) / 1000);
  const from = wait ? p.from : posAt(m, midnight, now);
  if (from >= buffer.duration) return false;
  src = c.createBufferSource();
  src.buffer = buffer;
  src.connect(c.destination);
  const mine = src;
  src.onended = () => { if (src === mine) { src = null; fileDone = true; changed(); } };
  loud();
  src.start(c.currentTime + wait, Math.max(0, from));
  return true;
}
let fileDone = false;

// ------------------------------------------------------------------ the video
// yt: '' | loading | tap (waiting for the user to press play) | armed | live | done | error
let yt = '', player = null, isReady = false, playerId = null, why = '', apiWait = null;
let armFrom = null, armSince = 0, lastSeek = 0, bias = 0, tries = 0, held = false, nagged = false, playedAt = 0;
export const armed = () => yt === 'armed' || yt === 'live' || (!cfg().video && bufState === 'ready');
export const videoState = () => yt;
export const videoVisible = () => ['loading', 'tap', 'live'].includes(yt);
export const sounding = () => yt === 'live' || ['loading', 'tap'].includes(yt) || !!src;

function api() {
  if (window.YT?.Player) return Promise.resolve();
  return apiWait ||= new Promise((ok, no) => {
    const s = document.createElement('script');
    const t = setTimeout(() => fail('YouTube did not load'), 20e3);
    const fail = m => { clearTimeout(t); apiWait = null; s.remove(); no(new Error(m)); };
    window.onYouTubeIframeAPIReady = () => { clearTimeout(t); ok(); };
    s.onerror = () => fail('YouTube did not load');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.append(s);
  });
}
// Loaded ahead of time, so that the tap on ARM is itself the tap that starts it
let clipBusy = false, clipThen = () => {};
function loadClip(then) {
  clipThen = then;
  if (clipBusy || player) return;
  const v = cfg().video;
  clipBusy = true;
  idb('readonly', s => s.get('video')).then(d => {
    if (cfg().video !== v) return;
    if (!d) throw new Error('the saved copy is gone, add it again');
    playerId = v.id;
    player = new Clip(new Blob([d.data], { type: d.type }), plan(v, 0).from, () => { isReady = true; clipThen(); }, m => { const id = playerId; removeVideo(); playerId = id; failed(m); });
  }).catch(e => { if (cfg().video === v) failed(e.message); }).finally(() => { clipBusy = false; });
}
const isClip = () => cfg().video?.kind === 'clip';
// Play over the silent switch, unlike the background sounds
function loud() { try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS 17+ */ } }
const ERRORS = { 2: 'the link is not valid', 5: 'the player had an error', 100: 'the video is private or gone', 101: 'its owner does not allow playing it on other sites', 150: 'its owner does not allow playing it on other sites', 153: 'YouTube refused the player' };
function failed(m) { why = m; yt = 'error'; log(`Midnight video: ${m}`); changed(); }
const cur = () => { try { return player.getCurrentTime() || 0; } catch { return 0; } };
const playing = () => { try { return player.getPlayerState() === 1; } catch { return false; } };

export function removeVideo() {
  try { player?.destroy(); } catch { /* gone */ }
  player = null; playerId = null; isReady = false; yt = ''; why = '';
}
// Load the player and wait for a tap on it. On most computers it starts by itself.
export async function arm() {
  if (cfg().file) loadFile();
  const v = cfg().video;
  if (!v) return;
  if (player && playerId !== v.id) removeVideo();
  yt = 'loading'; why = ''; armFrom = null; armSince = Date.now(); nagged = false;
  changed();
  loud();
  const from = Math.floor(plan(v, 0).from);
  const go = () => { yt = 'tap'; try { player.playVideo(); } catch { /* the tap will do it */ } changed(); };
  if (isClip() && !player) return loadClip(() => { if (yt === 'loading') go(); });
  if (player) { if (!isReady) { clipThen = () => { if (yt === 'loading') go(); }; return; } player.seekTo(from, true); return go(); }      // not ready yet: onReady goes on
  try {
    await api();
    if (yt !== 'loading') return;
    const el = document.createElement('div');
    document.querySelector('#yt').replaceChildren(el);
    playerId = v.id;
    player = new window.YT.Player(el, {
      width: '100%', height: '100%', videoId: v.id,
      playerVars: { playsinline: 1, controls: 1, rel: 0, start: from, origin: location.origin },
      events: { onReady: () => { if (playerId !== v.id) return; isReady = true; if (yt === 'loading') go(); }, onError: e => { const id = playerId; removeVideo(); playerId = id; failed(ERRORS[e.data] || `error ${e.data}`); } },
    });
  } catch (e) { failed(e.message); }
}
export function stop() {
  stopFile();
  fileDone = false;
  if (['loading', 'tap'].includes(yt)) { try { player?.pauseVideo(); } catch { /* not ready */ } yt = ''; }
  if (yt === 'live' || yt === 'done') park();
}
// Paused at the start position, ready to go again
function park() {
  try { player.pauseVideo(); player.seekTo(plan(cfg().video, 0).from, true); player.pauseVideo(); yt = 'armed'; } catch { yt = ''; }
  bias = 0; tries = 0; held = false; nagged = false; playedAt = 0;
  // seeking a finished video can start it again
  setTimeout(() => { if (yt === 'armed') try { player.pauseVideo(); } catch { /* gone */ } }, 600);
}

// The moment was changed: an armed video goes to its new start
export function repark() { if (yt === 'armed') park(); else if (player && isReady && !yt) player.seekTo(plan(cfg().video, 0).from, true), player.pauseVideo(); }

// Called several times a second while the clock is up. `midnight` in ms or null; `blocked` while
// a warning fills the screen.
export function tick(midnight, blocked, now = Date.now()) {
  const v = cfg().video, f = cfg().file;
  if (v && isClip() && !yt && !player && midnight != null && midnight - now < 6 * 3600e3 && midnight > now) loadClip(() => {});
  if (yt === 'tap' && player) {
    // an ad does not move the video's own time, so three seconds of it means the ad is over
    const inWindow = midnight != null && now >= plan(v, midnight).startAt && midnight - now > -LATE;
    if (playing()) {
      if (armFrom == null) armFrom = cur();
      else if (inWindow && cur() > armFrom) {                // armed late: no pause, straight to the right place
        yt = 'live'; bias = 0.3; tries = 0; playedAt = lastSeek = now;
        player.seekTo(posAt(v, midnight, now) + bias, true);
        changed();
      } else if (cur() - armFrom >= (isClip() ? 0.7 : 3)) { park(); log('Midnight video armed. Leave the clock open.'); changed(); }
    }
    if (!inWindow || yt === 'live') return;                  // else the audio file may step in below
  }
  if (midnight == null) { if (yt === 'live' || yt === 'done' || src || fileDone) stop(); return; }
  const left = midnight - now;

  if (v && (yt === 'armed' || yt === 'live')) {
    const p = plan(v, midnight);
    if (yt === 'armed' && now >= p.startAt - 300 && left > -LATE && !blocked) {
      yt = 'live'; bias = 0.3; tries = 0; playedAt = now; loud();
      if (now - p.startAt > 1500) { player.seekTo(posAt(v, midnight, now) + bias, true); lastSeek = now; } else lastSeek = now - 1000;
      player.playVideo();
      changed();
    } else if (yt === 'live') {
      if (blocked) { if (!held) { held = true; player.pauseVideo(); } return; }
      if (held) { held = false; tries = 0; lastSeek = now; player.seekTo(posAt(v, midnight, now) + 0.3, true); player.playVideo(); return; }
      let st = -1;
      try { st = player.getPlayerState(); } catch { /* keep -1 */ }
      if (st === 0 || (st === 2 && left < -5000)) { yt = 'done'; changed(); }       // over, or paused by hand
      else if (st === 1) {
        nagged = false;
        // nudge it onto the clock while there is time; each try learns how long a seek takes
        const off = cur() - posAt(v, midnight, now);
        if (Math.abs(off) > 0.25 && now - lastSeek > 2500 && tries < 4 && (left > 5000 || Math.abs(off) > 3) && now > p.startAt) {
          bias = Math.max(-1, Math.min(4, bias - off));
          player.seekTo(posAt(v, midnight, now) + bias, true);
          lastSeek = now; tries++;
        }
      } else if (now - playedAt > 4000 && !nagged) { nagged = true; try { player.playVideo(); } catch { /* shown on screen */ } changed(); }
    }
  }

  // The file plays when there is no video, or when the video isn't running
  if (f && !fileDone) {
    const pf = plan(f, midnight);
    if (now > pf.startAt - 15 * 60e3) loadFile();
    const videoOk = v && ((yt === 'armed' && now < plan(v, midnight).startAt + 5000) || (yt === 'live' && !nagged) || yt === 'done');
    if (blocked || (yt === 'live' && playing())) stopFile();
    else if (!videoOk && !src && now >= pf.startAt - 1500 && left > -LATE) playFile(midnight, now);
  }
}

// What the clock says about it: {t, a (action), c} or null
export function message(midnight, now = Date.now()) {
  if (yt === 'loading') return { t: 'LOADING VIDEO' };
  if (yt === 'tap') return { t: playing() ? 'ARMING, LET IT PLAY' : now - armSince > 1500 ? 'TAP PLAY ON THE VIDEO' : 'STARTING VIDEO' };
  if (yt === 'live' && nagged) return { t: 'TAP PLAY ON THE VIDEO' };
  if (midnight == null) return null;
  const left = midnight - now;
  if (left < -LATE || left > 6 * 3600e3 || yt === 'live' || src) return null;
  if (cfg().video && yt !== 'armed' && yt !== 'done') return { t: yt === 'error' ? '[ VIDEO FAILED, TRY AGAIN ]' : '[ ARM VIDEO FOR MIDNIGHT ]', a: 'cmd:NYE ARM' };
  if (cfg().file && !cfg().video && ctxOf.peek && ctxOf.peek() !== 'running') return { t: 'TAP FOR SOUND AT MIDNIGHT' };
  return null;
}
export const problem = () => why;
