// What the radar shows: the national mosaic or one radar site's product, live or from the
// archive. Both radar modes ask this module for the list of frames (IEM tile layer names).
//
//   MOSAIC  IEM national composite (n0q), live frames every 5 min for 30 min
//   N0B     single-site super-res base reflectivity
//   N0S     single-site storm-relative velocity
// Archive: IEM keeps the composite and single-site images; radar.py lists the scan times.

import { OFFSETS } from './asciiradar.js?v=202612230157';

const IEM = 'https://mesonet.agron.iastate.edu';
export const PRODUCTS = ['MOSAIC', 'N0B', 'N0S'];
export const PRODUCT_NAME = { MOSAIC: 'Base Reflectivity', N0B: 'Base Reflectivity (Super Res)', N0S: 'Storm Relative Velocity' };
export const LOOP_MIN = 120;

export const src = {
  product: 'MOSAIC',
  site: null,            // e.g. 'EWX'
  siteAuto: true,
  live: null,            // site product: {layers, times}
  archive: null,         // {layers, times, lo, hi, at}
};

export const mosaicLayer = off => (off ? `nexrad-n0q-900913-m${String(off).padStart(2, '0')}m` : 'nexrad-n0q-900913');
const stampOf = ms => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 12);
export const ridge = (site, prod, ms) => `ridge::${site}-${prod}-${ms ? stampOf(ms) : '0'}`;

export const decoder = () => (src.product === 'N0S' ? 'vel' : 'refl');
export const isLiveMosaic = () => src.product === 'MOSAIC' && !src.archive;

// Frame list for the current view: [{layer, time (ms|null), off (minutes, live mosaic)}]
export function frames() {
  if (src.archive) return src.archive.layers.map((layer, i) => ({ layer, time: src.archive.times[i] }));
  if (src.product === 'MOSAIC') return OFFSETS.map(off => ({ layer: mosaicLayer(off), time: null, off }));
  if (src.live && src.live.layers.length) return src.live.layers.map((layer, i) => ({ layer, time: src.live.times[i] }));
  return src.site ? [{ layer: ridge(src.site, src.product, 0), time: null }] : [];
}

export async function listScans(radar, product, start, end) {
  const q = new URLSearchParams({ operation: 'list', radar, product, start: new Date(start).toISOString().slice(0, 19) + 'Z', end: new Date(end).toISOString().slice(0, 19) + 'Z' });
  const r = await fetch(`${IEM}/json/radar.py?${q}`, { signal: AbortSignal.timeout(12e3) });
  if (!r.ok) throw new Error(`radar list ${r.status}`);
  const j = await r.json();
  return (j.scans || []).map(s => Date.parse(s.ts.length === 17 ? s.ts.replace('Z', ':00Z') : s.ts)).filter(Number.isFinite);
}

// Nearest NEXRAD that has the product.
export async function nearestSite(lat, lon, product) {
  const q = new URLSearchParams({ operation: 'available', lat: String(lat), lon: String(lon) });
  const r = await fetch(`${IEM}/json/radar.py?${q}`, { signal: AbortSignal.timeout(12e3) });
  if (!r.ok) throw new Error(`radar sites ${r.status}`);
  const j = await r.json();
  const sites = (j.radars || []).filter(s => s.type === 'NEXRAD' && Number.isFinite(+s.lat))
    .map(s => ({ id: s.id, name: s.name, d: Math.hypot(+s.lat - lat, (+s.lon - lon) * Math.cos(lat * Math.PI / 180)) }))
    .sort((a, b) => a.d - b.d);
  for (const s of sites.slice(0, 4)) {
    const scans = await listScans(s.id, product, Date.now() - 40 * 60e3, Date.now() + 5 * 60e3).catch(() => []);
    if (scans.length) return s.id;
  }
  return sites[0]?.id || null;
}

// Live site frames: the scans of the last 30 minutes.
export async function refreshLive() {
  if (src.product === 'MOSAIC' || !src.site) { src.live = null; return; }
  const times = await listScans(src.site, src.product, Date.now() - 32 * 60e3, Date.now() + 5 * 60e3);
  const keep = times.slice(-8);
  src.live = { layers: keep.map(t => ridge(src.site, src.product, t)), times: keep };
}

// Archive: every scan of that local day; the loop window is the 2 hours ending at `at`.
export async function loadArchive(at, dayStart, dayEnd) {
  const radar = src.product === 'MOSAIC' ? 'USCOMP' : src.site;
  const product = src.product === 'MOSAIC' ? 'N0Q' : src.product;
  if (!radar) throw new Error('No radar site');
  const times = await listScans(radar, product, dayStart, dayEnd);
  if (!times.length) throw new Error('No archived scans for that day');
  const layers = times.map(t => ridge(radar, product, t));
  let hi = times.findIndex(t => t > at) - 1;
  if (hi < 0) hi = times[times.length - 1] <= at ? times.length - 1 : 0;
  src.archive = { layers, times, at, hi, lo: 0 };
  setWindow(hi);
  return src.archive;
}

// Loop window: the 2 hours ending at frame i.
export function setWindow(i) {
  const a = src.archive;
  if (!a) return;
  a.hi = i;
  let lo = i;
  while (lo > 0 && a.times[i] - a.times[lo - 1] <= LOOP_MIN * 60e3) lo--;
  a.lo = lo;
}
