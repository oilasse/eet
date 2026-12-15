// Storm cells from NEXRAD's own cell tracking (IEM nexrad_attr GeoJSON): which ones are strong,
// where they will be over the next hour, and whether they pass near a point. No imports, so
// the push server bundles this file too.

export const CELLS_URL = 'https://mesonet.agron.iastate.edu/geojson/nexrad_attr.geojson';
export const TRACK_MIN = 60;
export const TICK_MIN = 15;
const KM_PER_MI = 1.609344;
const KT_TO_KMH = 1.852;
const MAX_AGE_MIN = 20;
const toRad = Math.PI / 180;

const has = v => v && String(v).toUpperCase() !== 'NONE';

// Offset a lat/lon by (east, north) km.
function offset(lat, lon, ekm, nkm) {
  return [lat + nkm / 110.57, lon + ekm / (111.32 * Math.cos(lat * toRad))];
}
function enu(lat0, lon0, lat, lon) {
  return [(lon - lon0) * 111.32 * Math.cos(lat0 * toRad), (lat - lat0) * 110.57];
}
function inRing(lat, lon, ring) {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
function inGeom(lat, lon, g) {
  if (!g) return false;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some(p => inRing(lat, lon, p[0]));
}

const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = d => DIRS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];

// Threat ranking: tornado signature, then rotation, then hail, then core strength.
export function threat(c) {
  return (c.tvs ? 100 : 0) + (c.meso ? 60 : 0) + c.size * 40 + c.posh / 2 + Math.max(0, c.dbz - 45);
}

// warnings: alert features with geometry (Tornado / Severe Thunderstorm Warnings).
export function parseCells(gj, now = Date.now(), warnings = []) {
  const warnGeoms = (warnings || [])
    .filter(w => w && w.geometry && /Tornado Warning|Severe Thunderstorm Warning/.test(w.properties?.event || w.event || ''))
    .map(w => w.geometry);
  const raw = [];
  for (const f of gj?.features || []) {
    const p = f.properties || {};
    const [lon, lat] = f.geometry?.coordinates || [];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const valid = Date.parse(p.valid);
    const age = (now - valid) / 60e3;
    if (!(age <= MAX_AGE_MIN)) continue;
    const kt = +p.sknt || 0;
    const toward = ((+p.drct || 0) + 180) % 360;              // NEXRAD gives the direction it moves from
    const kmh = kt * KT_TO_KMH;
    // move the cell from its scan time to now
    const dkm = (kmh * Math.max(0, age)) / 60;
    const [la, lo] = kt ? offset(lat, lon, dkm * Math.sin(toward * toRad), dkm * Math.cos(toward * toRad)) : [lat, lon];
    const c = {
      id: `${p.nexrad}-${p.storm_id}`, radar: `K${p.nexrad}`, storm: p.storm_id,
      lat: la, lon: lo, valid, range: +p.range || 0,
      toward, kmh, mph: Math.round(kt * 1.15078),
      tvs: has(p.tvs), meso: has(p.meso), mesoText: has(p.meso) ? String(p.meso) : '',
      posh: +p.posh || 0, poh: +p.poh || 0, size: +p.max_size || 0,
      dbz: +p.max_dbz || 0, top: +p.top || 0, vil: +p.vil || 0,
    };
    c.warned = warnGeoms.some(g => inGeom(c.lat, c.lon, g));
    c.strong = c.warned || c.tvs || c.meso || c.dbz >= 50 || c.size >= 0.75 || c.posh >= 30;
    raw.push(c);
  }
  // the same storm seen by several radars: keep the closest radar's report
  raw.sort((a, b) => a.range - b.range);
  const kept = [];
  for (const c of raw) {
    if (kept.some(k => Math.hypot(...enu(k.lat, k.lon, c.lat, c.lon)) < 8)) continue;
    kept.push(c);
  }
  return kept;
}

// Positions every `step` minutes out to TRACK_MIN.
export function track(c, step = TICK_MIN) {
  const pts = [];
  for (let t = 0; t <= TRACK_MIN; t += step) {
    const d = (c.kmh * t) / 60;
    pts.push({ t, pos: offset(c.lat, c.lon, d * Math.sin(c.toward * toRad), d * Math.cos(c.toward * toRad)) });
  }
  return pts;
}

// Closest approach to a point within the next `withinMin` minutes.
// Returns {mi, side, min, distMi, bearing} or null if the cell moves away or misses by > maxMi.
export function passing(c, lat, lon, maxMi = 5, withinMin = TRACK_MIN) {
  const [x, y] = enu(lat, lon, c.lat, c.lon);                      // cell relative to the point, km
  const distKm = Math.hypot(x, y);
  const bearing = ((Math.atan2(x, y) / toRad) + 360) % 360;
  const ux = Math.sin(c.toward * toRad), uy = Math.cos(c.toward * toRad);
  if (!c.kmh) {
    return distKm / KM_PER_MI <= maxMi ? { mi: Math.round(distKm / KM_PER_MI), side: compass(bearing), min: 0, distMi: distKm / KM_PER_MI, bearing } : null;
  }
  const along = -(x * ux + y * uy);                                 // km until closest approach
  const tMin = (along / c.kmh) * 60;
  const cx = x + ux * Math.max(0, along), cy = y + uy * Math.max(0, along);
  const missKm = Math.hypot(cx, cy);
  if (tMin < -5 || tMin > withinMin || missKm / KM_PER_MI > maxMi) return null;
  const side = missKm < 0.8 ? 'over you' : compass(((Math.atan2(cx, cy) / toRad) + 360) % 360);
  return { mi: Math.round(missKm / KM_PER_MI), side, min: Math.max(0, Math.round(tMin)), distMi: distKm / KM_PER_MI, bearing };
}

export function hazardText(c) {
  const h = [];
  if (c.tvs) h.push('TVS');
  else if (c.meso) h.push('rotation');
  if (c.size >= 0.25) h.push(`${c.size.toFixed(2).replace(/0$/, '')} in hail`);
  else if (c.posh >= 30) h.push(`hail ${c.posh}%`);
  if (!h.length) h.push(`${c.dbz} dBZ`);
  return h.join(', ');
}

export function passText(c, p) {
  const where = p.side === 'over you' ? 'over you' : `${p.mi} mi ${p.side}`;
  return `Cell ${c.storm} (${hazardText(c)}) passes ${where} ${p.min ? `in ~${p.min} min` : 'now'}`;
}

// Strong cells passing within maxMi of a point in the next hour, soonest first.
export function nearPasses(cells, lat, lon, maxMi = 5, withinMin = TRACK_MIN) {
  const out = [];
  for (const c of cells) {
    if (!c.strong) continue;
    const p = passing(c, lat, lon, maxMi, withinMin);
    if (p) out.push({ c, p });
  }
  return out.sort((a, b) => a.p.min - b.p.min || threat(b.c) - threat(a.c));
}
