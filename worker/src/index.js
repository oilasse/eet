// EET push server (Cloudflare Worker).
//
// HTTP:  GET /vapid          public VAPID key for the browser to subscribe with
//        POST /subscribe     save or update a subscription and its preferences
//        POST /unsubscribe   remove a subscription
//        POST /test          send a test notification
//        GET /brief          national + tropical data for the BRIEF panel (cached 10 minutes)
//        POST /brief-test    send this device's morning brief now
//        GET /lightning      nearest GOES lightning within 30 mi of ?lat=&lon=
//        GET /lightning.bin  all flashes of the last 15 minutes (for the radar)
//        GET /cells          NEXRAD storm-cell tracking, passed through from IEM
//        GET /news?u=&u=     headlines from RSS/Atom feeds (cached 10 minutes)
//        GET /nowcast        when the radar nowcast last ran, and whether it worked
//        POST /rem/list|add|cancel   reminders and timers, kept by the Reminders Durable Object
// Cron:  every 2 minutes, check NWS alerts for every subscribed place; every 6 minutes,
//        nowcast rain at each place from radar (radar.js), falling back to the 15-minute model
//        when radar can't be read, for "rain/snow soon"; once a day at each
//        subscription's chosen time, send the morning brief.
//
// Storage (KV namespace bound as SUBS): "vapid" holds the server's own key pair, created on
// first use; "sub:<id>" holds one subscription record; "brief:national" caches /brief.

import { generateVapid, sendPush } from './webpush.js';
import { national, briefDue, briefPush } from './brief.js';
export { Lightning } from './lightning.js';
export { Reminders } from './reminders.js';
export { Radar } from './radar.js';
import { outlookText } from '../../js/nowcore.js';
import { news } from './news.js';
import { omRideUrl, rideHours, omAirUrl, airHours, airSummary, aqiCat } from '../../js/ride.js';
import { CELLS_URL, parseCells, nearPasses, passText } from '../../js/cells.js';

const UA = 'EET push server (github.com/oilasse/eet)';
const SUBJECT = 'https://github.com/oilasse/eet';
const MAX_PLACES = 10;
const DAY = 86400e3;
const LTG_MI = [10, 20, 30];
const ltgStub = env => env.LTG.get(env.LTG.idFromName('glm'));

// ------------------------------------------------------------------ helpers
function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || 'https://oilasse.github.io').split(',').map(s => s.trim());
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function getVapid(env) {
  let v = await env.SUBS.get('vapid', 'json');
  if (!v) {
    v = await generateVapid();
    await env.SUBS.put('vapid', JSON.stringify(v));
  }
  return v;
}

const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = deg => DIRS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

function localParts(ms, tz) {
  const o = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${o.year}-${o.month}-${o.day}`, h: +o.hour % 24, mi: +o.minute };
}

// Sources that hang must not hold up warnings: every read gives up after 10 s.
const soon = () => AbortSignal.timeout(10e3);

async function get(url) {
  const r = await fetch(url, { signal: soon(), headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

function localTime(ms, tz) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(ms)).replace(/ /g, ' ');
  } catch {
    return new Date(ms).toISOString().slice(11, 16) + ' UTC';
  }
}

export function inQuiet(rec, now = Date.now()) {
  const q = rec.quiet;
  if (!q || !q.on) return false;
  let hm;
  try {
    hm = new Intl.DateTimeFormat('en-GB', { timeZone: rec.tz || 'UTC', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now));
  } catch { return false; }
  const mins = s => { const [h, m] = s.split(':').map(Number); return (h % 24) * 60 + (m || 0); };
  const t = mins(hm), a = mins(q.start || '22:00'), b = mins(q.end || '07:00');
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

// ------------------------------------------------------------------ storm arrival
// NWS warnings carry "time...mot...loc": e.g.
// "2026-12-14T21:58:00-00:00...storm...238DEG...27KT...30.43,-97.95"
// The direction is where the storm is moving FROM. Returns the storm's present position
// relative to the place, its motion and, if it is heading at the place, an arrival time.
export function arrival(alert, place, now = Date.now()) {
  const d = alert.parameters?.eventMotionDescription?.[0];
  if (!d) return null;
  const m = /^(.+?)\.\.\..*?\.\.\.(\d+)DEG\.\.\.(\d+)KT\.\.\.(.+)$/.exec(d.trim());
  if (!m) return null;
  const t0 = Date.parse(m[1]);
  const from = +m[2], kt = +m[3];
  const pts = m[4].trim().split(/\s+/).map(p => p.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
  if (!pts.length || !Number.isFinite(t0)) return null;
  const lat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const lon = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const kx = 111.32 * Math.cos((place.lat * Math.PI) / 180), ky = 110.57;
  const kmh = kt * 1.852;
  const toward = ((from + 180) % 360) * (Math.PI / 180);
  const vx = kmh * Math.sin(toward), vy = kmh * Math.cos(toward);
  const hrs = Math.max(0, (now - t0) / 3600e3);
  const sx = (lon - place.lon) * kx + vx * hrs, sy = (lat - place.lat) * ky + vy * hrs;   // storm now, km
  const dist = Math.hypot(sx, sy);
  const res = { distKm: dist, bearing: (Math.atan2(sx, sy) * 180) / Math.PI, toward: (from + 180) % 360, kmh, etaMin: null };
  if (kmh > 1) {
    const ux = vx / kmh, uy = vy / kmh;
    const along = -(sx * ux + sy * uy);              // distance still to travel toward the place
    const cross = Math.abs(sx * uy - sy * ux);
    if (along > 0 && cross < 8) res.etaMin = Math.round((along / kmh) * 60);
  }
  if (dist < 3) res.etaMin = 0;
  return res;
}

export function warningBody(alert, place, now = Date.now(), tz) {
  const parts = [];
  const a = arrival(alert, place, now);
  if (a) {
    const mi = Math.round(a.distKm / 1.609);
    const pos = a.etaMin === 0 ? 'Storm at your location' : `Storm ${mi} mi ${compass(a.bearing)}`;
    let s = `${pos}, moving ${compass(a.toward)} ${Math.round(a.kmh / 1.609)} mph`;
    if (a.etaMin) s += `, arriving ~${a.etaMin} min`;
    parts.push(s);
  }
  const p = alert.parameters || {};
  if (p.tornadoDetection?.[0]) parts.push(`Tornado ${p.tornadoDetection[0].toLowerCase()}`);
  if (p.maxHailSize?.[0] && Number(p.maxHailSize[0]) > 0) parts.push(`Hail up to ${p.maxHailSize[0]} in`);
  if (p.maxWindGust?.[0]) parts.push(`Gusts to ${p.maxWindGust[0].replace('MPH', ' mph')}`);
  const end = alert.ends || alert.expires;
  if (end) parts.push(`Until ${localTime(Date.parse(end), tz)}`);
  return { body: parts.join('. '), arrival: a };
}

// ------------------------------------------------------------------ data
async function nwsAlerts(place) {
  const url = `https://api.weather.gov/alerts/active?point=${place.lat.toFixed(4)},${place.lon.toFixed(4)}`;
  const ask = () => fetch(url, { signal: soon(), headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
  let r = await ask().catch(() => null);
  if (!r || r.status >= 500) r = await ask();               // one more try, warnings matter most
  if (!r.ok) throw new Error(`NWS ${r.status}`);
  const j = await r.json();
  return (j.features || []).map(f => f.properties);
}

async function soonPrecip(place) {
  const q = new URLSearchParams({
    latitude: place.lat.toFixed(4), longitude: place.lon.toFixed(4),
    minutely_15: 'precipitation,snowfall', forecast_minutely_15: '12', past_minutely_15: '1',
    timeformat: 'unixtime', timezone: 'GMT',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: soon(), headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  const j = await r.json();
  return j.minutely_15;
}

// Decide whether rain or snow is about to start. Returns {kind, minutes} or {dry: true}.
export function precipSoon(m, now = Date.now()) {
  if (!m || !m.time) return null;
  const t = m.time.map(x => x * 1000);
  let i0 = t.findIndex(x => x + 15 * 60e3 > now);
  if (i0 < 0) return null;
  const pr = m.precipitation || [], sn = m.snowfall || [];
  const wetNow = (pr[i0] ?? 0) >= 0.1;
  for (let i = i0 + 1; i < Math.min(t.length, i0 + 5); i++) {     // next hour
    if ((pr[i] ?? 0) >= 0.2) {
      if (wetNow) return { wetNow: true };
      return { kind: (sn[i] ?? 0) > 0.05 ? 'Snow' : 'Rain', minutes: Math.max(5, Math.round((t[i] - now) / 60e3 / 5) * 5) };
    }
  }
  const anySoon = pr.slice(i0, i0 + 9).some(v => (v ?? 0) >= 0.1);  // next two hours
  return wetNow ? { wetNow: true } : anySoon ? { later: true } : { dry: true };
}

// The push for a radar outlook, or null. The bar is a 40% chance within 45 minutes: on nine test
// storms, about 7 to 9 in 10 such pushes were followed by rain, typically 24 minutes later.
export function rainPush(o, name, snow = false) {
  if (!o || o.wet || !o.start || o.start.p < 0.4 || o.start.hi > 45) return null;
  let text = outlookText(o);
  if (snow) text = text.replace(/^Heavy rain/, 'Heavy snow').replace(/^Rain/, 'Snow');
  const [head, ...rest] = text.split(', ');
  const chance = `${rest.pop()} chance`;
  const trend = rest.join(', ');
  return { title: `${head} - ${name}`, body: `${chance}${trend ? `, ${trend}` : ''}. From radar.` };
}
async function radarOutlooks(env, points) {
  if (!env.RADAR) return [];
  const r = await env.RADAR.get(env.RADAR.idFromName('conus')).fetch('https://do/outlook', { method: 'POST', body: JSON.stringify({ points }) });
  return r.ok ? (await r.json()).outlooks : [];
}

// ------------------------------------------------------------------ reminders object
const remStub = env => (env.REM ? env.REM.get(env.REM.idFromName('rem')) : null);
async function remNote(env, dev, entry) {
  try { await remStub(env)?.fetch('https://do/note', { method: 'POST', body: JSON.stringify({ dev, ...entry }) }); } catch { /* health only */ }
}
const REM_PUBLIC = ['/list', '/add', '/cancel', '/notes-get'];

// ------------------------------------------------------------------ cron
export async function runChecks(env, now = Date.now()) {
  const vapid = await getVapid(env);
  const subs = [];
  let cursor;
  do {
    const page = await env.SUBS.list({ prefix: 'sub:', cursor });
    for (const k of page.keys) subs.push(k.name);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  if (!subs.length) return { subs: 0 };

  const records = (await Promise.all(subs.map(k => env.SUBS.get(k, 'json').then(r => r && { key: k, rec: r })))).filter(Boolean);
  const pkey = p => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
  const places = new Map();
  for (const { rec } of records) for (const p of rec.places || []) places.set(pkey(p), p);
  const list = [...places.values()].slice(0, 20);              // stay well under per-run request limits

  const alerts = new Map();
  await Promise.all(list.map(async p => { try { alerts.set(pkey(p), await nwsAlerts(p)); } catch { /* try next run */ } }));
  // minutes 4, 10, 16... : clear of the half hours, when air quality is checked
  const doPrecip = Math.floor(now / 60e3) % 6 >= 4 && records.some(({ rec }) => rec.types?.precip);
  const precip = new Map();
  if (doPrecip) await Promise.all(list.map(async p => { try { precip.set(pkey(p), await soonPrecip(p)); } catch { /* skip */ } }));
  const rain = new Map();
  if (doPrecip) {
    const model = p => { const m = precip.get(pkey(p)); return m?.time ? m.time.map((t, i) => ({ t: t * 1000 - 15 * 60e3, mm: m.precipitation?.[i] ?? 0 })) : null; };
    try { (await radarOutlooks(env, list.map(p => ({ lat: p.lat, lon: p.lon, model: model(p) })))).forEach((o, i) => { if (o) rain.set(pkey(list[i]), o); }); } catch { /* the model alone, below */ }
  }

  // strong cells headed for a place (every 4 minutes; the cell data updates about every 5)
  let cells = null;
  if (Math.floor(now / 60e3) % 4 < 2 && records.some(({ rec }) => rec.types?.cells)) {
    try { cells = parseCells(await getCellsJSON(), now); } catch { /* try next time */ }
  }

  // lightning near each place, at each subscription's alert distance
  const ltgPts = [];
  const ltgIdx = new Map();
  if (env.LTG) {
    for (const { rec } of records) {
      if (!rec.types?.lightning) continue;
      const mi = LTG_MI.includes(rec.ltgMi) ? rec.ltgMi : 10;
      for (const p of rec.places || []) {
        const k = `${pkey(p)}|${mi}`;
        if (!ltgIdx.has(k)) { ltgIdx.set(k, ltgPts.length); ltgPts.push({ lat: p.lat, lon: p.lon, mi }); }
      }
    }
  }
  let ltg = null;
  if (env.LTG) {
    try {
      const r = await ltgStub(env).fetch(ltgPts.length ? 'https://do/near' : 'https://do/ping', ltgPts.length ? { method: 'POST', body: JSON.stringify({ points: ltgPts }) } : {});
      if (ltgPts.length && r.ok) ltg = (await r.json()).points;
    } catch { /* lightning is best effort */ }
  }

  let sent = 0;
  for (const { key, rec } of records) {
    let changed = false;
    rec.sent = rec.sent || {};
    rec.wet = rec.wet || {};
    for (const id of Object.keys(rec.sent)) if (now - rec.sent[id] > 2 * DAY) { delete rec.sent[id]; changed = true; }
    const quiet = inQuiet(rec, now);
    const types = rec.types || {};
    const send = async payload => {
      let status = 0, why = '';
      try { status = await sendPush(rec.subscription, payload, vapid, SUBJECT, { urgency: 'high', topic: payload.tag }); } catch (e) { why = e.message; }
      if (status === 404 || status === 410) throw Object.assign(new Error('gone'), { gone: true });
      const ok = status >= 200 && status < 300;
      // a busy or unreachable push service: stop here so nothing is marked sent; the next run
      // (two minutes) tries again. Other refusals would fail every time, so they are not repeated.
      const retry = !status || status === 429 || status >= 500;
      await remNote(env, key.slice(4), { title: payload.title, ok, why: ok ? '' : `${why || `push service ${status}`}${retry ? ', trying again' : ''}` });
      if (retry) throw new Error(why || `push service ${status}`);
      if (ok) sent++;
      return status;
    };
    try {
      for (const place of rec.places || []) {
        const k = pkey(place);
        for (const a of alerts.get(k) || []) {
          if (a.messageType === 'Cancel') continue;
          const isWarn = /Warning$/.test(a.event || ''), isWatch = /Watch$/.test(a.event || '');
          if (!(isWarn && types.warnings !== false) && !(isWatch && types.watches !== false)) continue;
          const id = `${k}|${a.id}`;
          const refs = (a.references || []).map(r => `${k}|${r.identifier || r['@id']}`);
          const known = rec.sent[id] || refs.some(r => rec.sent[r]);
          if (known) {
            // one follow-up when a warned storm is about to arrive
            if (isWarn && types.arrival !== false && !rec.sent[`${id}|near`]) {
              const a2 = arrival(a, place, now);
              if (a2 && a2.etaMin != null && a2.etaMin <= 10) {
                await send({ title: `${a.event} - ${place.name}`, body: a2.etaMin === 0 ? 'Storm at your location now' : `Storm arriving ~${a2.etaMin} min from the ${compass(a2.bearing)}`, tag: `near-${a.id}`.slice(-60), renotify: true });
                rec.sent[`${id}|near`] = now; changed = true;
              }
            }
            if (!rec.sent[id]) { rec.sent[id] = now; changed = true; }
            continue;
          }
          if (!isWarn && quiet) continue;                     // held until quiet hours end
          const { body } = isWarn && types.arrival !== false
            ? warningBody(a, place, now, rec.tz)
            : { body: `Until ${localTime(Date.parse(a.ends || a.expires), rec.tz)}` };
          await send({ title: `${a.event} - ${place.name}`, body, tag: a.id.slice(-60), renotify: true, sticky: isWarn });
          rec.sent[id] = now; changed = true;
        }
        if (cells && types.cells && !quiet) {
          rec.cells = rec.cells || {};
          for (const id of Object.keys(rec.cells)) if (now - rec.cells[id] > 90 * 60e3) { delete rec.cells[id]; changed = true; }
          // a warning for this place already covers the storm
          const warned = (alerts.get(k) || []).some(a => /Tornado Warning|Severe Thunderstorm Warning/.test(a.event || '') && a.messageType !== 'Cancel');
          if (!warned) {
            for (const { c, p } of nearPasses(cells, place.lat, place.lon, 5, 30)) {
              const cid = `${k}|${c.id}`;
              if (rec.cells[cid]) continue;
              await send({ title: `Strong cell approaching - ${place.name}`, body: `${passText(c, p)}, moving ${compass(c.toward)} ${c.mph} mph`, tag: `cell-${c.id}`, renotify: true });
              rec.cells[cid] = now; changed = true;
              break;                                           // one cell per place per run
            }
          }
        }
        if (ltg && types.lightning && !quiet) {
          const mi = LTG_MI.includes(rec.ltgMi) ? rec.ltgMi : 10;
          const n = ltg[ltgIdx.get(`${k}|${mi}`)];
          rec.ltg = rec.ltg || {};
          if (n && n.newest && now - n.newest <= 6 * 60e3 && !(rec.ltg[k] >= n.start)) {
            const where = n.mi != null ? `${n.mi} mi ${compass(n.bearing)}` : `within ${mi} mi`;
            await send({ title: `Lightning ${where} - ${place.name}`, body: `${n.count} flash${n.count === 1 ? '' : 'es'} within ${mi} mi in the last 15 min`, tag: `ltg-${k}`, renotify: true });
            rec.ltg[k] = now; changed = true;
          }
        }
        if (doPrecip && types.precip && !quiet) {
          // rec.wet[k]: when it last rained or was about to; no new push until an hour after
          const s = precipSoon(precip.get(k), now), o = rain.get(k);
          let msg = null, wet, dry;
          if (o) {
            const snow = (precip.get(k)?.snowfall || []).slice(0, 6).some(v => (v ?? 0) > 0.05);
            msg = rainPush(o, place.name, snow);
            wet = o.wet || !!msg; dry = !o.wet && !o.start;
          } else if (s) {                                      // no radar: the model alone
            if (s.kind) msg = { title: `${s.kind} likely in ~${s.minutes} min - ${place.name}`, body: 'From the 15-minute model forecast (no radar)' };
            wet = !!s.kind || !!s.wetNow; dry = !!s.dry;
          }
          if (msg && !rec.wet[k]) await send({ ...msg, tag: `precip-${k}` });
          if (wet && !(now - rec.wet[k] < 20 * 60e3)) { rec.wet[k] = now; changed = true; }
          else if (dry && rec.wet[k] && now - rec.wet[k] > 60 * 60e3) { delete rec.wet[k]; changed = true; }
        }
      }
      // morning brief (not in precipitation runs, to stay under the per-run request limit)
      const day = !doPrecip && briefDue(rec, now);
      if (day) {
        try {
          const msg = await briefPush(rec, env, now);
          await send(msg);
          rec.briefDay = day; changed = true;
        } catch (e) {
          if (e.gone) throw e;                              // data trouble: try again next run
        }
      }
      // freeze the evening before, drip reminder at 10 PM, air quality during the day (home place)
      const home = (rec.places || [])[0];
      if (home && !doPrecip) {
        const lt = localParts(now, rec.tz);
        if (types.freeze !== false && lt.h === 18 && rec.freezeDay !== lt.date) {
          try {
            const hrs = rideHours(await get(omRideUrl(home.lat, home.lon, 2)));
            const tonight = hrs.filter(x => x.t >= now && x.t < now + 18 * 3600e3);
            const low = Math.min(...tonight.map(x => x.tempF));
            const below = tonight.filter(x => x.tempF <= 32).length;
            if (low <= 32) {
              const hard = low <= 28;
              const lowAt = tonight.find(x => x.tempF === low);
              await send({
                title: `${hard ? 'Hard freeze' : 'Freeze'} tonight - ${home.name}`,
                body: `Low ${Math.round(low)}F around ${localTime(lowAt.t, rec.tz)}, below 32F about ${below} hour${below === 1 ? '' : 's'}.${hard ? ' Cover plants, protect outdoor pipes, bring pets in.' : ' Cover tender plants.'}`,
                tag: 'freeze', renotify: true,
              });
              if (hard) rec.dripDay = lt.date;
            }
            rec.freezeDay = lt.date; changed = true;
          } catch (e) { if (e.gone) throw e; }
        }
        if (types.freeze !== false && lt.h === 22 && rec.dripDay === lt.date && rec.dripSent !== lt.date) {
          await send({ title: 'Hard freeze tonight', body: 'Drip faucets on outside walls and open the cabinet doors under sinks.', tag: 'freeze-drip', renotify: true });
          rec.dripSent = lt.date; changed = true;
        }
        if (types.aqi !== false && lt.h >= 8 && lt.h < 20 && lt.mi % 30 < 2 && rec.aqiDay !== lt.date) {
          try {
            const sum = airSummary(airHours(await get(omAirUrl(home.lat, home.lon))), now, now + 6 * 3600e3);
            const max = +rec.aqiMax || 101;
            const w = sum.worst;
            if (w && w.aqi >= max) {
              await send({ title: `Air quality ${aqiCat(w.aqi)} - ${home.name}`, body: `AQI ${Math.round(w.aqi)}${w.main ? ` (${w.main})` : ''}${w.t > now + 3600e3 ? ` around ${localTime(w.t, rec.tz)}` : ' now'}. Limit time outdoors if you're sensitive.`, tag: 'aqi', renotify: true });
              rec.aqiDay = lt.date; changed = true;
            }
          } catch (e) { if (e.gone) throw e; }
        }
      }
    } catch (e) {
      if (e.gone) { await env.SUBS.delete(key); continue; }
    }
    if (changed) await env.SUBS.put(key, JSON.stringify(rec));
  }
  try { await remStub(env)?.fetch('https://do/beat', { method: 'POST', body: JSON.stringify({ nws: list.length > 0 && alerts.size === list.length }) }); } catch { /* health only */ }
  return { subs: records.length, places: list.length, sent };
}

// ------------------------------------------------------------------ HTTP
function cleanPlaces(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_PLACES)
    .filter(p => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lon))
    .map(p => ({ name: String(p.name || 'Place').slice(0, 40), lat: +(+p.lat).toFixed(4), lon: +(+p.lon).toFixed(4) }));
}

let cellsMem = null;
async function getCellsJSON() {
  if (cellsMem && Date.now() - cellsMem.at < 60e3) return cellsMem.data;
  const r = await fetch(CELLS_URL, { signal: soon(), headers: { 'User-Agent': 'EET push server (github.com/oilasse/eet)' } });
  if (!r.ok) throw new Error(`IEM ${r.status}`);
  const data = await r.json();
  cellsMem = { at: Date.now(), data };
  return data;
}

function cleanBrief(b) {
  if (!b || typeof b !== 'object') return { on: false };
  const [p] = cleanPlaces(b.place ? [b.place] : []);
  const time = /^\d{1,2}:\d{2}$/.test(String(b.time)) ? String(b.time).padStart(5, '0') : '07:55';
  return { on: !!b.on, time, place: p || null, units: b.units === 'metric' ? 'metric' : 'us', ride: !!b.ride };
}

export default {
  async fetch(req, env, ctx) {
    const headers = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const url = new URL(req.url);
    try {
      if (url.pathname === '/vapid' && req.method === 'GET') {
        const v = await getVapid(env);
        return json({ publicKey: v.publicKey }, 200, headers);
      }
      if ((url.pathname === '/lightning' || url.pathname === '/lightning.bin') && req.method === 'GET') {
        if (!env.LTG) return json({ error: 'lightning not configured' }, 503, headers);
        const target = url.pathname === '/lightning' ? `https://do/summary${url.search}` : 'https://do/bin';
        const r = await ltgStub(env).fetch(target);
        return new Response(r.body, { status: r.status, headers: { ...headers, 'Content-Type': r.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'public, max-age=30' } });
      }
      if (url.pathname === '/cells' && req.method === 'GET') {
        return json(await getCellsJSON(), 200, { ...headers, 'Cache-Control': 'public, max-age=60' });
      }
      if (url.pathname === '/nowcast' && req.method === 'GET') {
        if (!env.RADAR) return json({ error: 'nowcast not configured' }, 503, headers);
        return json(await (await env.RADAR.get(env.RADAR.idFromName('conus')).fetch('https://do/status')).json(), 200, headers);
      }
      if (url.pathname === '/news' && req.method === 'GET') {
        return json(await news(url.searchParams.getAll('u'), ctx), 200, { ...headers, 'Cache-Control': 'public, max-age=300' });
      }
      if (url.pathname === '/brief' && req.method === 'GET') {
        return json(await national(env), 200, { ...headers, 'Cache-Control': 'public, max-age=300' });
      }
      if (req.method !== 'POST') return json({ error: 'not found' }, 404, headers);
      const body = await req.json().catch(() => ({}));
      // notes backup, filed under a code that the phone makes and shows, so it can be reached
      // again from a fresh install
      if (url.pathname === '/notes/get' || url.pathname === '/notes/put') {
        if (!env.REM) return json({ error: 'backup not configured' }, 503, headers);
        const code = String(body.code || '');
        if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code)) return json({ error: 'bad backup code' }, 400, headers);
        const r = await remStub(env).fetch(`https://do/notes-${url.pathname.slice(7)}`, { method: 'POST', body: JSON.stringify({ dev: await sha(`notes:${code}`), notes: body.notes, at: body.at }) });
        return new Response(r.body, { status: r.status, headers: { ...headers, 'Content-Type': 'application/json' } });
      }
      // an encrypted log's backup, filed the same way; only its owner's password can read it
      if (url.pathname === '/swl/get' || url.pathname === '/swl/put') {
        if (!env.REM) return json({ error: 'backup not configured' }, 503, headers);
        const code = String(body.code || '');
        if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code)) return json({ error: 'bad backup code' }, 400, headers);
        const r = await remStub(env).fetch(`https://do/swl-${url.pathname.slice(5)}`, { method: 'POST', body: JSON.stringify({ dev: await sha(`swl:${code}`), blob: body.blob, rev: body.rev }) });
        return new Response(r.body, { status: r.status, headers: { ...headers, 'Content-Type': 'application/json' } });
      }
      const endpoint = body.subscription?.endpoint || body.endpoint;
      if (!endpoint || !/^https:\/\//.test(endpoint)) return json({ error: 'missing subscription' }, 400, headers);
      const dev = await sha(endpoint);
      const key = `sub:${dev}`;
      if (url.pathname.startsWith('/rem/')) {
        if (!env.REM) return json({ error: 'reminders not configured' }, 503, headers);
        if (!REM_PUBLIC.includes(url.pathname.slice(4))) return json({ error: 'not found' }, 404, headers);
        const r = await remStub(env).fetch(`https://do/${url.pathname.slice(5)}`, { method: 'POST', body: JSON.stringify({ dev, subscription: body.subscription, item: body.item, id: body.id, notes: body.notes, at: body.at }) });
        return new Response(r.body, { status: r.status, headers: { ...headers, 'Content-Type': 'application/json' } });
      }
      if (url.pathname === '/health') {
        const rec = await env.SUBS.get(key, 'json');
        const r = env.REM ? await (await remStub(env).fetch('https://do/health', { method: 'POST', body: JSON.stringify({ dev }) })).json() : {};
        const rain = env.RADAR ? await env.RADAR.get(env.RADAR.idFromName('conus')).fetch('https://do/status').then(q => q.json()).catch(() => null) : null;
        return json({ registered: !!rec, places: rec?.places?.length || 0, rain, ...r }, 200, headers);
      }
      if (url.pathname === '/subscribe') {
        const s = body.subscription;
        if (!s?.keys?.p256dh || !s?.keys?.auth) return json({ error: 'bad subscription' }, 400, headers);
        const old = (await env.SUBS.get(key, 'json')) || {};
        const rec = {
          subscription: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } },
          places: cleanPlaces(body.places),
          types: {
            warnings: body.types?.warnings !== false, watches: body.types?.watches !== false,
            arrival: body.types?.arrival !== false, precip: body.types?.precip !== false,
            lightning: body.types?.lightning !== false,
            cells: body.types?.cells !== false,
            freeze: body.types?.freeze !== false,
            aqi: body.types?.aqi !== false,
          },
          aqiMax: [51, 101, 151, 201].includes(+body.aqiMax) ? +body.aqiMax : 101,
          freezeDay: old.freezeDay, dripDay: old.dripDay, dripSent: old.dripSent, aqiDay: old.aqiDay,
          ltgMi: LTG_MI.includes(+body.ltgMi) ? +body.ltgMi : 10,
          ltg: old.ltg || {},
          cells: old.cells || {},
          quiet: { on: !!body.quiet?.on, start: String(body.quiet?.start || '22:00').slice(0, 5), end: String(body.quiet?.end || '07:00').slice(0, 5) },
          tz: String(body.tz || 'UTC').slice(0, 64),
          brief: cleanBrief(body.brief),
          briefDay: old.briefDay,
          briefMeta: old.briefMeta,
          sent: old.sent || {},
          wet: old.wet || {},
          updated: Date.now(),
        };
        await env.SUBS.put(key, JSON.stringify(rec));
        return json({ ok: true, places: rec.places.length }, 200, headers);
      }
      if (url.pathname === '/brief-test') {
        const rec = await env.SUBS.get(key, 'json');
        if (!rec) return json({ error: 'not subscribed' }, 404, headers);
        if (!rec.brief?.place) return json({ error: 'no place for the brief' }, 400, headers);
        const msg = await briefPush(rec, env);
        const status = await sendPush(rec.subscription, msg, await getVapid(env), SUBJECT, { urgency: 'normal', topic: 'brief' });
        await env.SUBS.put(key, JSON.stringify(rec));          // keeps the cached NWS point lookup
        await remNote(env, dev, { title: msg.title, ok: status < 300, why: status < 300 ? '' : `push service ${status}` });
        return json({ ok: status < 300, status, reason: sendPush.lastReason, body: msg.body }, 200, headers);
      }
      if (url.pathname === '/unsubscribe') {
        await env.SUBS.delete(key);
        return json({ ok: true }, 200, headers);
      }
      if (url.pathname === '/test') {
        const rec = await env.SUBS.get(key, 'json');
        if (!rec) return json({ error: 'not subscribed' }, 404, headers);
        const status = await sendPush(rec.subscription, { title: 'EET test', body: `Push is working. Watching ${rec.places.length} place(s).`, tag: 'test' }, await getVapid(env), SUBJECT, { urgency: 'normal' });
        await remNote(env, dev, { title: 'EET test', ok: status < 300, why: status < 300 ? '' : `push service ${status}` });
        return json({ ok: status < 300, status, reason: sendPush.lastReason }, 200, headers);
      }
      return json({ error: 'not found' }, 404, headers);
    } catch (e) {
      return json({ error: e.message }, 500, headers);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runChecks(env, event.scheduledTime || Date.now()));
  },
};
