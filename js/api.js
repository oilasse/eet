// Data sources. Everything here is called directly from the browser, so every source
// must allow cross-origin requests and need no key.
//   api.weather.gov            NWS: points, forecasts, observations, alerts, text products
//   mapservices.weather.noaa.gov  NWS GIS: SPC convective outlooks (current issuance only)
//   mesonet.agron.iastate.edu  Iowa Environmental Mesonet: SPC outlook fallback, radar tiles
//   geocoding-api.open-meteo.com  place and ZIP search
//   the EET push server        national and tropical summary for BRIEF (sources without CORS)

import { sleep } from './util.js?v=202612250415';

const NWS = 'https://api.weather.gov';
const SPC_GIS = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer';
const IEM = 'https://mesonet.agron.iastate.edu';
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';

export class HttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status}`);
    this.status = status;
    this.url = url;
  }
}

export async function getRide(lat, lon) {
  const { omRideUrl, rideHours } = await import('./ride.js?v=202612250415');
  return { hours: rideHours(await getJSON(omRideUrl(lat, lon, 2))) };
}
export async function getAir(lat, lon) {
  const { omAirUrl, airHours } = await import('./ride.js?v=202612250415');
  return { hours: airHours(await getJSON(omAirUrl(lat, lon))) };
}

// A source that never answers must not hold anything up: every request gives up after 12 s.
const LIMIT = 12e3;
async function timed(url) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), LIMIT);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new HttpError(r.status, url);
    return await r.arrayBuffer();
  } catch (e) {
    if (c.signal.aborted) throw new Error('no answer');
    throw e;
  } finally { clearTimeout(t); }
}

async function getJSON(url, { retries = 1 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return JSON.parse(new TextDecoder().decode(await timed(url)));
    } catch (e) {
      const permanent = e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429;
      if (permanent || attempt >= retries) throw e;
      await sleep(1500 * (attempt + 1));
    }
  }
}

const r4 = n => Number(n.toFixed(4));

// ---------- NWS ----------

export async function getPoint(lat, lon) {
  const j = await getJSON(`${NWS}/points/${r4(lat)},${r4(lon)}`);
  const p = j.properties;
  const rel = p.relativeLocation?.properties || {};
  return {
    office: p.gridId || p.cwa,
    gridX: p.gridX,
    gridY: p.gridY,
    forecastUrl: p.forecast,
    hourlyUrl: p.forecastHourly,
    gridUrl: p.forecastGridData,
    stationsUrl: p.observationStations,
    city: rel.city || '',
    state: rel.state || '',
    timeZone: p.timeZone,
    radar: p.radarStation || '',
    zone: (p.forecastZone || '').split('/').pop(),
    county: (p.county || '').split('/').pop(),
  };
}

export async function getStations(url) {
  const j = await getJSON(url);
  return (j.features || []).slice(0, 5).map(f => ({
    id: f.properties.stationIdentifier,
    name: f.properties.name,
  }));
}

// Latest observation from the nearest station that has a recent temperature. The stations are
// asked together, so one that hangs doesn't delay the others.
export async function getObservation(stations) {
  const got = await Promise.all(stations.slice(0, 4).map(st => getJSON(`${NWS}/stations/${st.id}/observations/latest`, { retries: 0 })
    .then(j => ({ station: st, p: j.properties }), () => null)));
  const age = o => Date.now() - new Date(o.p.timestamp).getTime();
  const best = got.find(o => o && o.p.temperature?.value != null && age(o) < 2 * 3600e3);
  if (best) return best;
  throw new Error('no station reporting');
}

// Conditions now from Open-Meteo's models, in the shape of an NWS observation, for when no
// station can be read. `est` marks it as an estimate.
const WMO = [[0, 'Clear'], [1, 'Mostly Clear'], [2, 'Partly Cloudy'], [3, 'Overcast'], [48, 'Fog'], [57, 'Drizzle'], [61, 'Light Rain'], [63, 'Rain'], [65, 'Heavy Rain'], [67, 'Freezing Rain'], [77, 'Snow'], [80, 'Light Rain Showers'], [81, 'Rain Showers'], [82, 'Heavy Rain Showers'], [86, 'Snow Showers'], [99, 'Thunderstorms']];
export async function getEstimate(lat, lon) {
  const c = (await getJSON(omUrl(OM, lat, lon, { current: 'temperature_2m,relative_humidity_2m,dew_point_2m,weather_code,is_day,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m' }))).current;
  const q = v => ({ value: v ?? null }), kmh = v => ({ value: v ?? null, unitCode: 'wmoUnit:km_h-1' }), pa = v => ({ value: v == null ? null : v * 100, unitCode: 'wmoUnit:Pa' }), none = { value: null };
  if (c?.temperature_2m == null) throw new Error('no estimate');
  return { est: true, station: { id: 'MODEL', name: 'Open-Meteo' }, p: {
    timestamp: new Date(c.time * 1000).toISOString(),
    textDescription: (WMO.find(([k]) => c.weather_code <= k) || [0, ''])[1],
    icon: c.is_day ? '/day/' : '/night/',
    temperature: { value: c.temperature_2m, unitCode: 'wmoUnit:degC' }, dewpoint: { value: c.dew_point_2m ?? null, unitCode: 'wmoUnit:degC' },
    relativeHumidity: q(c.relative_humidity_2m), windDirection: q(c.wind_direction_10m), windSpeed: kmh(c.wind_speed_10m), windGust: kmh(c.wind_gusts_10m),
    barometricPressure: pa(c.pressure_msl), seaLevelPressure: pa(c.pressure_msl), visibility: none, heatIndex: none, windChill: none,
  } };
}

// Observations from one station over the past 24 hours, oldest first.
export async function getObsHistory(stationId) {
  const start = new Date(Date.now() - 25 * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
  const j = await getJSON(`${NWS}/stations/${stationId}/observations?start=${encodeURIComponent(start)}&limit=200`);
  return (j.features || []).map(f => f.properties).filter(p => p.timestamp)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
}

export async function getForecast(url) {
  const j = await getJSON(url, { retries: 2 });
  return { updated: j.properties.updateTime || j.properties.updated, periods: j.properties.periods || [] };
}

// ISO 8601 duration (P1DT6H, PT1H) in hours
function durHours(s) {
  const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(s || '');
  return m ? (+m[1] || 0) * 24 + (+m[2] || 0) + (+m[3] || 0) / 60 : 1;
}

// Raw gridpoint forecast, expanded to 168 hourly values from the current hour.
// Units out: temperatures degC, speeds km/h, amounts mm, percentages 0-100.
export const GRID_HOURS = 168;
export async function getGrid(url) {
  const j = await getJSON(url, { retries: 2 });
  const p = j.properties;
  const t0 = new Date();
  t0.setMinutes(0, 0, 0);
  const base = t0.getTime();
  const series = (name, sum = false) => {
    const arr = new Array(GRID_HOURS).fill(null);
    const q = p[name];
    if (!q?.values) return arr;
    const f = /degF/.test(q.uom || '') ? v => (v - 32) * 5 / 9 : /m_s-1/.test(q.uom || '') ? v => v * 3.6 : v => v;
    for (const v of q.values) {
      const [ts, dur] = v.validTime.split('/');
      const h = Math.max(1, Math.round(durHours(dur)));
      const s0 = Math.round((new Date(ts).getTime() - base) / 3600e3);
      for (let i = 0; i < h; i++) {
        const idx = s0 + i;
        if (idx < 0 || idx >= GRID_HOURS || v.value == null) continue;
        arr[idx] = sum ? f(v.value) / h : f(v.value);
      }
    }
    return arr;
  };
  return {
    updated: p.updateTime,
    t0: base,
    temp: series('temperature'),
    dew: series('dewpoint'),
    pop: series('probabilityOfPrecipitation'),
    qpf: series('quantitativePrecipitation', true),
    snow: series('snowfallAmount', true),
    wind: series('windSpeed'),
    gust: series('windGust'),
    sky: series('skyCover'),
  };
}

export async function getAlertsPoint(lat, lon) {
  const j = await getJSON(`${NWS}/alerts/active?point=${r4(lat)},${r4(lon)}`);
  return (j.features || []).map(f => ({ ...f.properties, geometry: f.geometry }));
}

export async function getAlertsArea(state) {
  const j = await getJSON(`${NWS}/alerts/active?area=${encodeURIComponent(state)}`);
  return (j.features || []).filter(f => f.geometry).map(f => ({ ...f.properties, geometry: f.geometry }));
}

export async function getAFD(office) {
  const list = await getJSON(`${NWS}/products/types/AFD/locations/${office}`);
  const first = (list['@graph'] || [])[0];
  if (!first) throw new Error('No discussion on file');
  const prod = await getJSON(`${NWS}/products/${first.id}`);
  return { id: first.id, issued: prod.issuanceTime || first.issuanceTime, office: prod.issuingOffice || office, text: prod.productText || '' };
}

// ---------- SPC outlooks ----------

const CAT_RANK = { TSTM: 1, MRGL: 2, SLGT: 3, ENH: 4, MDT: 5, HIGH: 6 };
export const CAT_ORDER = ['TSTM', 'MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH'];

let layerIds = null;
async function spcLayers() {
  if (layerIds) return layerIds;
  const j = await getJSON(`${SPC_GIS}/layers?f=json`);
  layerIds = {};
  for (const l of j.layers || []) layerIds[l.name.trim().toLowerCase()] = l.id;
  return layerIds;
}

async function spcQuery(layerName, lat, lon) {
  const ids = await spcLayers();
  const id = ids[layerName.toLowerCase()];
  if (id == null) return null;
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: 'dn,label,label2,valid,expire,issue',
    returnGeometry: 'false', f: 'json',
  });
  const j = await getJSON(`${SPC_GIS}/${id}/query?${q}`);
  if (j.error) throw new Error(j.error.message || 'SPC query failed');
  const feats = (j.features || []).map(f => f.attributes);
  feats.sort((a, b) => (b.dn || 0) - (a.dn || 0));
  return feats[0] || { label: null };
}

export async function getSPC(lat, lon) {
  try {
    const [d1, d2, d3, tor, wind, hail] = await Promise.all([
      spcQuery('Day 1 Categorical Outlook', lat, lon),
      spcQuery('Day 2 Categorical Outlook', lat, lon),
      spcQuery('Day 3 Categorical Outlook', lat, lon),
      spcQuery('Day 1 Probabilistic Tornado Outlook', lat, lon),
      spcQuery('Day 1 Probabilistic Wind Outlook', lat, lon),
      spcQuery('Day 1 Probabilistic Hail Outlook', lat, lon),
    ]);
    const cat = a => (a && a.label && CAT_RANK[a.label.toUpperCase()] ? a.label.toUpperCase() : null);
    return {
      source: 'NWS/SPC',
      days: [
        { day: 1, cat: cat(d1), label2: d1?.label2 || '', valid: d1?.valid, expire: d1?.expire },
        { day: 2, cat: cat(d2), label2: d2?.label2 || '' },
        { day: 3, cat: cat(d3), label2: d3?.label2 || '' },
      ],
      probs: { tornado: probText(tor), wind: probText(wind), hail: probText(hail) },
    };
  } catch (e) {
    return getSPCFromIEM(lat, lon);
  }
}

function probText(a) {
  if (!a || !a.label) return null;
  const l = String(a.label);
  if (/^0?\.\d+$/.test(l)) return `${Math.round(parseFloat(l) * 100)}%`;
  return l.toUpperCase().replace('SIGN', 'SIG');
}

// Fallback: IEM's archive of outlook polygons. It returns the last outlook of each risk
// level at the point, so the current one is taken as the newest product still in effect.
async function getSPCFromIEM(lat, lon) {
  const now = Date.now();
  const days = [];
  for (const day of [1, 2, 3]) {
    const j = await getJSON(`${IEM}/json/spcoutlook.py?lat=${r4(lat)}&lon=${r4(lon)}&last=1&day=${day}&cat=categorical`);
    const live = (j.outlooks || []).filter(o => new Date(o.utc_expire).getTime() > now);
    let cat = null;
    if (live.length) {
      const newest = Math.max(...live.map(o => new Date(o.utc_product_issue).getTime()));
      const cur = live.filter(o => new Date(o.utc_product_issue).getTime() === newest);
      cur.sort((a, b) => (CAT_RANK[b.threshold] || 0) - (CAT_RANK[a.threshold] || 0));
      cat = cur[0]?.threshold || null;
    }
    days.push({ day, cat, label2: '' });
  }
  return { source: 'IEM', days, probs: null };
}

// Current categorical outlook polygons for the map overlay.
export async function getSPCPolygons() {
  const ids = await spcLayers();
  const id = ids['day 1 categorical outlook'];
  if (id == null) return null;
  const q = new URLSearchParams({ where: '1=1', outFields: 'dn,label,label2', returnGeometry: 'true', outSR: '4326', f: 'geojson' });
  return getJSON(`${SPC_GIS}/${id}/query?${q}`);
}

// ---------- morning brief ----------
const WPC_GIS = 'https://mapservices.weather.noaa.gov/vector/rest/services/hazards/wpc_precip_hazards/MapServer';
const ERO_CATS = [null, 'MRGL', 'SLGT', 'MDT', 'HIGH'];

async function pointMax(base, id, lat, lon) {
  if (id == null) return null;
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: '*', returnGeometry: 'false', f: 'json',
  });
  const j = await getJSON(`${base}/${id}/query?${q}`);
  if (j.error) throw new Error(j.error.message || 'GIS query failed');
  return (j.features || []).map(f => f.attributes);
}

// Expand a UGC line like "TXZ171>173-175-150000-" into zone ids.
export function ugcZones(line) {
  const out = [];
  let prefix = '';
  for (const part of line.split('-')) {
    let m = /^([A-Z]{2}[ZC])(\d{3})(?:>(\d{3}))?$/.exec(part);
    if (m) prefix = m[1];
    else if ((m = /^()(\d{3})(?:>(\d{3}))?$/.exec(part)) && prefix) { /* continues prefix */ }
    else continue;
    const a = +m[2], b = m[3] ? +m[3] : a;
    for (let n = a; n <= b && n - a < 500; n++) out.push(`${prefix}${String(n).padStart(3, '0')}`);
  }
  return out;
}

// Pull the day-one and days-two-through-seven sections for one zone out of an HWO.
export function parseHWO(text, zone) {
  const segs = text.split(/\n\$\$/);
  let seg = segs[0];
  for (const s of segs) {
    const ugc = /^([A-Z]{2}[ZC]\d{3}[\d>\-A-Z]*-)\s*$/m.exec(s.replace(/-\n(?=[A-Z]{2}[ZC]\d|\d)/g, '-'));
    if (ugc && zone && ugcZones(ugc[1]).includes(zone)) { seg = s; break; }
  }
  const sec = name => {
    const m = new RegExp(`^\\.${name}\\.\\.\\.([^\\n]*)\\n([\\s\\S]*?)(?=^\\.[A-Z][A-Z ]+\\.\\.\\.|$(?![\\s\\S]))`, 'm').exec(seg);
    if (!m) return null;
    const body = m[2].replace(/\n(?!\n)/g, ' ').replace(/\n+/g, '\n').replace(/ +/g, ' ').trim();
    return { when: m[1].replace(/\.$/, '').trim(), text: body };
  };
  return { day1: sec('DAY ONE'), days2to7: sec('DAYS? TWO THROUGH SEVEN') };
}

export async function getHWO(office, zone) {
  const list = await getJSON(`${NWS}/products/types/HWO/locations/${office}`);
  const first = (list['@graph'] || [])[0];
  if (!first) return null;
  const prod = await getJSON(`${NWS}/products/${first.id}`);
  return { issued: prod.issuanceTime || first.issuanceTime, ...parseHWO(prod.productText || '', zone) };
}

// Local outlook extras for BRIEF: SPC day 2-3 hazards, day 4-8, WPC excessive rainfall.
export async function getBriefLocal(lat, lon) {
  const ids = await spcLayers();
  const id = n => ids[n.toLowerCase()];
  const maxDn = rows => (rows && rows.length ? Math.max(...rows.map(a => +a.dn || 0)) : 0);
  const probs = rows => {
    if (!rows || !rows.length) return null;
    rows.sort((a, b) => (b.dn || 0) - (a.dn || 0));
    return probText(rows[0]);
  };
  const q = n => pointMax(SPC_GIS, id(n), lat, lon).catch(() => null);
  const [t2, w2, h2, p3, ...rest] = await Promise.all([
    q('Day 2 Probabilistic Tornado Outlook'), q('Day 2 Probabilistic Wind Outlook'), q('Day 2 Probabilistic Hail Outlook'),
    q('Day 3 Probabilistic Outlook'),
    ...[4, 5, 6, 7, 8].map(d => q(`Day ${d} Probabilistic Outlook`)),
    ...[0, 1, 2].map(i => pointMax(WPC_GIS, i, lat, lon).catch(() => null)),
  ]);
  const d48 = rest.slice(0, 5).map((r, i) => ({ day: i + 4, pct: maxDn(r) >= 15 ? maxDn(r) : null }));
  const ero = rest.slice(5).map((r, i) => ({ day: i + 1, cat: r == null ? undefined : ERO_CATS[maxDn(r)] || null }));
  return {
    d2: { tornado: probs(t2), wind: probs(w2), hail: probs(h2) },
    d3: { any: probs(p3) },
    d48, ero,
  };
}

// Lightning from the push server (GOES GLM). Summary near a point, or every flash of the
// last 15 minutes as {lat, lon, age} (age in minutes).
export async function getLightning(server, lat, lon) {
  if (!server) throw new Error('no push server set');
  return getJSON(`${server}/lightning?lat=${r4(lat)}&lon=${r4(lon)}`);
}

export async function getLightningAll(server) {
  if (!server) throw new Error('no push server set');
  const dv = new DataView(await timed(`${server}/lightning.bin`));
  const n = dv.getUint32(0, true);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = { lat: dv.getInt16(8 + i * 4, true) / 100, lon: dv.getInt16(10 + i * 4, true) / 100, age: dv.getUint8(8 + n * 4 + i) };
  }
  return { updated: dv.getUint32(4, true) * 1000, flashes: out };
}

// NEXRAD storm-cell tracking from IEM; through the push server if IEM can't be reached directly.
export async function getCells(server) {
  try {
    return await getJSON('https://mesonet.agron.iastate.edu/geojson/nexrad_attr.geojson');
  } catch (e) {
    if (!server) throw e;
    return getJSON(`${server}/cells`);
  }
}

export async function getNational(server) {
  if (!server) throw new Error('no push server set');
  return getJSON(`${server}/brief`);
}

// ---------- Open-Meteo model data ----------

const OM = 'https://api.open-meteo.com/v1/forecast';
const OM_ENS = 'https://ensemble-api.open-meteo.com/v1/ensemble';
export const MODEL_IDS = { gfs: 'gfs_seamless', ecmwf: 'ecmwf_ifs025', rrfs: 'ncep_rrfs_seamless', hrrr: 'ncep_hrrr_conus', aifs: 'ecmwf_aifs025_single' };
export const ENS_IDS = { gefs: 'ncep_gefs025', ecmwf: 'ecmwf_ifs025_ensemble' };
export const SND_LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200];

function omUrl(base, lat, lon, extra) {
  const q = new URLSearchParams({
    latitude: r4(lat), longitude: r4(lon), timeformat: 'unixtime', timezone: 'GMT', ...extra,
  });
  return `${base}?${q}`;
}

// Model rain for the next three hours in 15-minute steps: [{t (ms, start of the step), mm}].
// Open-Meteo stamps each step with its end. It picks the best model for the place itself.
export async function getSoonRain(lat, lon) {
  const j = await getJSON(omUrl(OM, lat, lon, { minutely_15: 'precipitation', forecast_minutely_15: '14', past_minutely_15: '2' }));
  const m = j.minutely_15;
  return m.time.map((t, i) => ({ t: t * 1000 - 15 * 60e3, mm: m.precipitation[i] ?? 0 }));
}

// Hourly precipitation (mm, the hour ending at each time) from yesterday through today,
// for an estimate of rain so far today where the station doesn't report it.
export async function getRainEstimate(lat, lon) {
  const j = await getJSON(omUrl(OM, lat, lon, { hourly: 'precipitation', past_days: '1', forecast_days: '1' }));
  return { time: j.hourly.time.map(t => t * 1000), precip: j.hourly.precipitation };
}

// 2 m temperature (C) and precipitation (mm) for one deterministic model.
export async function getModelSeries(key, lat, lon) {
  const j = await getJSON(omUrl(OM, lat, lon, { hourly: 'temperature_2m,precipitation', models: MODEL_IDS[key], forecast_days: key === 'hrrr' ? '2' : '7' }));
  return { time: j.hourly.time.map(t => t * 1000), temp: j.hourly.temperature_2m, precip: j.hourly.precipitation };
}

// All ensemble members: arrays of series for temperature (C) and precipitation (mm).
export async function getEnsemble(key, lat, lon) {
  const j = await getJSON(omUrl(OM_ENS, lat, lon, { hourly: 'temperature_2m,precipitation', models: ENS_IDS[key], forecast_days: '7' }));
  const h = j.hourly;
  const pick = name => Object.keys(h).filter(k => k === name || k.startsWith(`${name}_member`)).map(k => h[k]);
  return { time: h.time.map(t => t * 1000), temp: pick('temperature_2m'), precip: pick('precipitation') };
}

// Vertical profile data for a sounding.
export async function getSounding(key, lat, lon) {
  const vars = ['temperature_2m', 'dew_point_2m', 'surface_pressure', 'wind_speed_10m', 'wind_direction_10m'];
  for (const L of SND_LEVELS) for (const v of ['temperature', 'dew_point', 'geopotential_height', 'wind_speed', 'wind_direction']) vars.push(`${v}_${L}hPa`);
  const j = await getJSON(omUrl(OM, lat, lon, { hourly: vars.join(','), models: MODEL_IDS[key], forecast_days: key === 'rrfs' ? '3' : key === 'hrrr' ? '2' : '5' }));
  return { model: key, elevation: j.elevation, time: j.hourly.time.map(t => t * 1000), h: j.hourly };
}

// ---------- geocoding ----------

export async function geocode(query) {
  const q = new URLSearchParams({ name: query.trim(), count: '8', language: 'en', countryCode: 'US', format: 'json' });
  const j = await getJSON(`${GEOCODE}?${q}`);
  return (j.results || []).map(r => ({
    name: [r.name, r.admin1].filter(Boolean).join(', '),
    detail: [r.admin2, r.postcodes?.[0]].filter(Boolean).join('  '),
    lat: r.latitude,
    lon: r.longitude,
  }));
}

export function deviceLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location not supported by this browser'));
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      e => reject(new Error(e.code === 1 ? 'Location permission denied' : 'Location unavailable')),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 }
    );
  });
}
