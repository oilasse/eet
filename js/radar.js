// Radar map: Leaflet with no street tiles. Boundaries are drawn from bundled us-atlas
// TopoJSON; radar comes from the Iowa Environmental Mesonet NEXRAD composite tile cache.
// In amber mode each radar tile is recolored on a canvas by echo intensity.

/* global L, topojson */
import { settings, saveSettings } from './store.js';
import { esc, fmtTime } from './util.js';
import { getSPCPolygons } from './api.js';

const OFFSETS = [30, 25, 20, 15, 10, 5, 0];
const TILE_ROOT = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';

let map = null;
let frames = [];
let frameIdx = OFFSETS.length - 1;
let playTimer = null;
let stamp = 0;
let warnLayer = null;
let spcLayer = null;
let marker = null;
let ctlEl = null;
let headEl = null;
let lastCenter = null;
let lastSPC = 0;

function tileUrl(offset) {
  const layer = offset ? `nexrad-n0q-900913-m${String(offset).padStart(2, '0')}m` : 'nexrad-n0q-900913';
  return `${TILE_ROOT}/${layer}/{z}/{x}/{y}.png?v=${stamp}`;
}

// --- amber recolor -------------------------------------------------------
// The composite uses a blue-green-yellow-red-magenta-white scale. Hue gives the rank of
// the echo; the result is drawn as amber whose brightness and opacity rise with intensity.
const lut = new Map();
function amberFor(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  let v = lut.get(key);
  if (v) return v;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const s = max === 0 ? 0 : (max - min) / max;
  let h = 0;
  if (max !== min) {
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  let k;
  if (s < 0.2 && max > 200) k = 1.0;                 // white / extreme
  else if (s < 0.2) k = 0.12;                        // grey, weak
  else if (h >= 255 && h < 345) k = 0.9;             // magenta / purple
  else if (h >= 170 && h < 255) k = 0.12;            // blue, light echoes
  else if (h >= 90 && h < 170) k = 0.22 + 0.18 * (170 - h) / 80; // green
  else if (h >= 45 && h < 90) k = 0.5;               // yellow
  else if (h >= 15 && h < 45) k = 0.62;              // orange
  else k = 0.76;                                     // red
  const lerp = (a, b2) => Math.round(a + (b2 - a) * k);
  v = [lerp(120, 255), lerp(70, 240), lerp(10, 190), Math.round(70 + 185 * Math.min(1, k * 1.25))];
  lut.set(key, v);
  return v;
}

const AmberRadar = L.GridLayer.extend({
  createTile(coords, done) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 256;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = tile.getContext('2d');
      c.drawImage(img, 0, 0);
      try {
        const data = c.getImageData(0, 0, 256, 256);
        const d = data.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 8) { d[i + 3] = 0; continue; }
          const a = amberFor(d[i], d[i + 1], d[i + 2]);
          d[i] = a[0]; d[i + 1] = a[1]; d[i + 2] = a[2];
          d[i + 3] = Math.round((a[3] * d[i + 3]) / 255);
        }
        c.putImageData(data, 0, 0);
      } catch { /* cross-origin pixels unreadable: leave original colors */ }
      done(null, tile);
    };
    img.onerror = () => done(null, tile);
    img.src = L.Util.template(this.options.urlTemplate, { ...coords, z: coords.z });
    return tile;
  },
});

function makeFrame(offset) {
  const opts = { opacity: 0, maxNativeZoom: 10, maxZoom: 12, pane: 'radar', keepBuffer: 1, updateWhenIdle: true };
  if (settings.radarTint === 'amber') return new AmberRadar({ ...opts, urlTemplate: tileUrl(offset), className: 'radar-amber' });
  return L.tileLayer(tileUrl(offset), opts);
}

function buildFrames() {
  for (const f of frames) map.removeLayer(f);
  stamp = Math.floor(Date.now() / 300000);
  frames = OFFSETS.map(o => makeFrame(o).addTo(map));
  showFrame(frameIdx);
}

function showFrame(i) {
  frameIdx = (i + frames.length) % frames.length;
  frames.forEach((f, j) => f.setOpacity(j === frameIdx ? 0.92 : 0));
  const off = OFFSETS[frameIdx];
  const lbl = ctlEl?.querySelector('.lbl');
  if (lbl) lbl.textContent = off ? `-${off} min` : 'Latest';
}

function play(on) {
  clearInterval(playTimer);
  playTimer = null;
  if (on) {
    let held = false;
    playTimer = setInterval(() => {
      // hold on the latest frame for an extra step each loop
      if (frameIdx === frames.length - 1 && !held) { held = true; return; }
      held = false;
      showFrame(frameIdx + 1);
    }, 650);
  }
  const b = ctlEl?.querySelector('[data-a="play"]');
  if (b) b.textContent = on ? 'Pause' : 'Play';
}

async function loadBoundaries() {
  const r = await fetch('data/us-10m.json');
  const us = await r.json();
  const renderer = L.canvas({ pane: 'lines', padding: 0.3 });
  const counties = topojson.mesh(us, us.objects.counties, (a, b) => a !== b && ((a.id / 1000) | 0) === ((b.id / 1000) | 0));
  const states = topojson.mesh(us, us.objects.states, (a, b) => a !== b);
  const nation = topojson.mesh(us, us.objects.nation);
  const countyLayer = L.geoJSON(counties, { renderer, interactive: false, style: { color: '#8a6a22', weight: 0.6, opacity: 0.55 } });
  L.geoJSON(states, { renderer, interactive: false, style: { color: '#c39d38', weight: 1.2, opacity: 0.85 } }).addTo(map);
  L.geoJSON(nation, { renderer, interactive: false, style: { color: '#c39d38', weight: 1.4, opacity: 0.9 } }).addTo(map);
  const syncCounties = () => {
    if (map.getZoom() >= 6.5) countyLayer.addTo(map);
    else countyLayer.remove();
  };
  map.on('zoomend', syncCounties);
  syncCounties();
}

function renderControls() {
  ctlEl.innerHTML = `
    <button class="btn" data-a="prev" type="button">&lt;</button>
    <button class="btn" data-a="play" type="button">Play</button>
    <button class="btn" data-a="next" type="button">&gt;</button>
    <span class="lbl"></span>
    <button class="btn" data-a="in" type="button">+</button>
    <button class="btn" data-a="out" type="button">-</button>
    <button class="btn" data-a="home" type="button">Center</button>
    <button class="btn" data-a="tint" type="button">Color: ${settings.radarTint === 'amber' ? 'Amber' : 'Radar'}</button>
    <button class="btn ${settings.spcOverlay ? 'on' : ''}" data-a="spc" type="button">SPC ${settings.spcOverlay ? 'On' : 'Off'}</button>`;
  showFrame(frameIdx);
  play(!!playTimer);
}

export function initRadar(container, controls, head) {
  if (map) return;
  ctlEl = controls;
  headEl = head;
  map = L.map(container, {
    zoomControl: false, minZoom: 3, maxZoom: 12, zoomSnap: 0.5, worldCopyJump: false,
    attributionControl: true, preferCanvas: false,
  });
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('Radar: <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">IEM</a>/NWS · <a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  map.createPane('radar').style.zIndex = 300;
  map.createPane('spc').style.zIndex = 350;
  map.createPane('lines').style.zIndex = 400;
  map.createPane('warn').style.zIndex = 450;
  map.setView([39, -97], 4);
  loadBoundaries().catch(() => {});
  buildFrames();
  renderControls();
  controls.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'prev') { play(false); showFrame(frameIdx - 1); }
    if (a === 'next') { play(false); showFrame(frameIdx + 1); }
    if (a === 'play') play(!playTimer);
    if (a === 'in') map.zoomIn(1);
    if (a === 'out') map.zoomOut(1);
    if (a === 'home' && lastCenter) map.setView(lastCenter, 8);
    if (a === 'tint') {
      settings.radarTint = settings.radarTint === 'amber' ? 'true' : 'amber';
      saveSettings();
      buildFrames();
      renderControls();
    }
    if (a === 'spc') {
      settings.spcOverlay = !settings.spcOverlay;
      saveSettings();
      refreshSPC(true);
      renderControls();
    }
  });
}

export function applyTint() {
  if (!map) return;
  buildFrames();
  renderControls();
}

export function radarVisible() {
  if (!map) return;
  map.invalidateSize();
  refreshSPC(false);
}

export function setRadarCenter(lat, lon, label) {
  lastCenter = [lat, lon];
  if (!map) return;
  map.setView(lastCenter, 8);
  if (marker) marker.remove();
  marker = L.marker(lastCenter, {
    pane: 'warn',
    interactive: false,
    icon: L.divIcon({ className: 'eet-marker', html: '+', iconSize: [22, 22], iconAnchor: [11, 11] }),
  }).addTo(map);
  if (headEl) headEl.innerHTML = `<span class="mid">Display EET-RDR-N0Q:</span> Base Reflectivity, composite. <span class="dim">${esc(label || '')}</span>`;
}

export function refreshRadar() {
  if (!map) return;
  const s = Math.floor(Date.now() / 300000);
  if (s === stamp) return;
  stamp = s;
  frames.forEach((f, i) => {
    if (f.setUrl) f.setUrl(tileUrl(OFFSETS[i]));
    else { f.options.urlTemplate = tileUrl(OFFSETS[i]); f.redraw(); }
  });
}

const RANK_STYLE = {
  TSTM: { color: '#7a5a22', weight: 1, dashArray: '4 4' },
  MRGL: { color: '#9a7a2c', weight: 1.2 },
  SLGT: { color: '#c39d38', weight: 1.6 },
  ENH: { color: '#e6c464', weight: 2 },
  MDT: { color: '#f2d98a', weight: 2.6 },
  HIGH: { color: '#fff1c4', weight: 3.2 },
};

async function refreshSPC(force) {
  if (!map) return;
  if (!settings.spcOverlay) {
    if (spcLayer) { spcLayer.remove(); spcLayer = null; }
    return;
  }
  if (!force && spcLayer && Date.now() - lastSPC < 15 * 60e3) return;
  try {
    const gj = await getSPCPolygons();
    if (!gj) return;
    lastSPC = Date.now();
    if (spcLayer) spcLayer.remove();
    spcLayer = L.geoJSON(gj, {
      pane: 'spc',
      interactive: false,
      style: f => ({ ...(RANK_STYLE[(f.properties.label || '').toUpperCase()] || RANK_STYLE.TSTM), fill: true, fillOpacity: 0.04, opacity: 0.9 }),
    });
    if (settings.spcOverlay) spcLayer.addTo(map);
  } catch { /* overlay is optional */ }
}

export function setWarnings(alerts) {
  if (!map) return;
  if (warnLayer) warnLayer.remove();
  const feats = alerts
    .filter(a => a.geometry && /Warning$/.test(a.event || ''))
    .map(a => ({ type: 'Feature', geometry: a.geometry, properties: { event: a.event, ends: a.ends || a.expires } }));
  warnLayer = L.geoJSON({ type: 'FeatureCollection', features: feats }, {
    pane: 'warn',
    style: f => {
      const ev = f.properties.event;
      const tor = /Tornado/.test(ev);
      const svr = /Severe Thunderstorm/.test(ev);
      return { color: tor ? '#fff1c4' : svr ? '#e6c464' : '#c39d38', weight: tor ? 3 : 2, fill: true, fillOpacity: tor ? 0.12 : 0.06, dashArray: tor || svr ? null : '6 4' };
    },
    onEachFeature: (f, layer) => layer.bindPopup(`${esc(f.properties.event)}<br>Until ${esc(fmtTime(f.properties.ends, true))}`),
  }).addTo(map);
}
