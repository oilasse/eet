// Radar map: Leaflet with no street tiles. Boundaries are drawn from bundled us-atlas
// TopoJSON; radar comes from the Iowa Environmental Mesonet NEXRAD composite tile cache.
// In amber mode each radar tile is recolored on a canvas by echo intensity.

/* global L, topojson */
import { settings } from './store.js?v=202612150018';
import { esc, fmtTime } from './util.js?v=202612150018';
import { getSPCPolygons } from './api.js?v=202612150018';

const OFFSETS = [30, 25, 20, 15, 10, 5, 0];
const TILE_ROOT = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0';

let map = null;
let frames = [];
let frameIdx = OFFSETS.length - 1;
let stamp = 0;
let warnLayer = null;
let spcLayer = null;
let marker = null;
let lastCenter = null;
let lastSPC = 0;

// Frames: tile layer names from radarsrc (null = live mosaic). decodeKind 'vel' keeps the
// velocity colors (amber can't show inbound vs outbound).
let layerList = null;
let decodeKind = 'refl';
let satLayer = null;
let satName = null;
const mosaicLayer = off => (off ? `nexrad-n0q-900913-m${String(off).padStart(2, '0')}m` : 'nexrad-n0q-900913');
function tileUrl(layer) {
  const live = /^nexrad-|-0$|^goes/.test(layer);
  return `${TILE_ROOT}/${layer}/{z}/{x}/{y}.png${live ? `?v=${stamp}` : ''}`;
}
const currentLayers = () => layerList || OFFSETS.map(mosaicLayer);

export function setSource(layers, kind, sat) {
  const same = JSON.stringify(layers) === JSON.stringify(layerList) && kind === decodeKind;
  layerList = layers;
  decodeKind = kind;
  if (map && !same) buildFrames();
  setSatellite(sat);
}

export function setSatellite(name) {
  satName = name || null;
  if (!map) return;
  if (satLayer) { satLayer.remove(); satLayer = null; }
  if (!satName) return;
  satLayer = L.tileLayer(tileUrl(satName), { pane: 'sat', opacity: 0.75, maxNativeZoom: 8, maxZoom: 12, className: settings.radarTint === 'true' ? '' : 'sat-amber' });
  satLayer.addTo(map);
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

function makeFrame(layer) {
  const opts = { opacity: 0, maxNativeZoom: 10, maxZoom: 12, pane: 'radar', keepBuffer: 1, updateWhenIdle: true };
  if (settings.radarTint === 'amber' && decodeKind === 'refl') return new AmberRadar({ ...opts, urlTemplate: tileUrl(layer), className: 'radar-amber' });
  return L.tileLayer(tileUrl(layer), opts);
}

// Only the frames near the shown one exist as layers (an archive day can have 300 scans).
let built = new Map();
function buildFrames() {
  for (const f of built.values()) map.removeLayer(f);
  built = new Map();
  frames = [];
  stamp = Math.floor(Date.now() / 300000);
  showFrame(Math.min(frameIdx, currentLayers().length - 1));
}

function frameLayer(i) {
  const name = currentLayers()[i];
  if (!name) return null;
  let f = built.get(name);
  if (!f) {
    f = makeFrame(name).addTo(map);
    built.set(name, f);
    if (built.size > 40) { const [k, old] = built.entries().next().value; map.removeLayer(old); built.delete(k); }
  }
  return f;
}

function showFrame(i) {
  const n = currentLayers().length;
  if (!n) return;
  frameIdx = ((i % n) + n) % n;
  const cur = frameLayer(frameIdx);
  // keep the next few frames loaded so the loop plays smoothly
  for (let k = 1; k <= 3; k++) frameLayer((frameIdx + k) % n);
  for (const f of built.values()) f.setOpacity(f === cur ? 0.92 : 0);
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

export function initRadar(container) {
  if (map) return;
  map = L.map(container, {
    zoomControl: false, minZoom: 3, maxZoom: 12, zoomSnap: 0.5, worldCopyJump: false,
    attributionControl: true, preferCanvas: false,
  });
  map.attributionControl.setPrefix(false);
  container.addEventListener('pointerdown', e => e.stopPropagation());
  map.attributionControl.addAttribution('Radar: <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener">IEM</a>/NWS · <a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  map.createPane('sat').style.zIndex = 250;
  map.createPane('radar').style.zIndex = 300;
  map.createPane('spc').style.zIndex = 350;
  map.createPane('lines').style.zIndex = 400;
  map.createPane('warn').style.zIndex = 450;
  map.setView([39, -97], 4);
  setPlaces(places);
  if (ltgData.length) setLightning(ltgData);
  if (cellData.length) setCells(cellData, cellSel);
  map.attributionControl.addAttribution('Lightning: NOAA GOES GLM');
  loadBoundaries().catch(() => {});
  buildFrames();
  if (satName) setSatellite(satName);
}

// lightning: one canvas layer of small marks, newest brightest
let ltgLayer = null;
let ltgData = [];
const LtgCanvas = () => L.Layer.extend({
  onAdd(m) {
    this._c = L.DomUtil.create('canvas', 'eet-ltg');
    this._c.style.position = 'absolute';
    this._c.style.pointerEvents = 'none';
    m.getPane('warn').appendChild(this._c);
    m.on('moveend zoomend resize viewreset', this._draw, this);
    this._draw();
  },
  onRemove(m) { m.off('moveend zoomend resize viewreset', this._draw, this); this._c.remove(); },
  _draw() {
    const m = this._map;
    if (!m) return;
    const size = m.getSize();
    const tl = m.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(this._c, tl);
    const dpr = window.devicePixelRatio || 1;
    this._c.width = size.x * dpr; this._c.height = size.y * dpr;
    this._c.style.width = `${size.x}px`; this._c.style.height = `${size.y}px`;
    const g = this._c.getContext('2d');
    g.scale(dpr, dpr);
    const b = m.getBounds().pad(0.05);
    const list = ltgData.filter(f => b.contains([f.lat, f.lon])).sort((a, z) => z.age - a.age);
    for (const f of list) {
      const p = m.latLngToContainerPoint([f.lat, f.lon]);
      g.fillStyle = f.age < 5 ? '#fff6d8' : f.age < 10 ? '#e6c464' : '#8a6a22';
      const s = f.age < 5 ? 3 : 2;
      g.fillRect(p.x - s / 2 - 0.5, p.y - 0.5, s + 1, 1);
      g.fillRect(p.x - 0.5, p.y - s / 2 - 0.5, 1, s + 1);
    }
  },
});

export function setLightning(list) {
  ltgData = list || [];
  if (!map) return;
  if (!ltgLayer) { ltgLayer = new (LtgCanvas())(); ltgLayer.addTo(map); }
  else ltgLayer._draw();
}

// storm cells: dashed 60-minute tracks with 15-minute ticks, tap a cell to select it
let cellLayer = null;
let cellData = [];
let cellSel = null;
let onCellPick = null;
export function setCells(cells, sel, pick) {
  cellData = cells || [];
  cellSel = sel || null;
  if (pick) onCellPick = pick;
  if (!map) return;
  if (!cellLayer) cellLayer = L.layerGroup().addTo(map);
  cellLayer.clearLayers();
  for (const c of cellData) {
    const pts = c.track.map(k => k.pos);
    const col = c.id === cellSel ? '#fff6d8' : c.big ? '#f2c14e' : '#d9a53a';
    L.polyline(pts, { color: col, weight: c.id === cellSel ? 2.5 : 1.5, dashArray: '4 4', interactive: false }).addTo(cellLayer);
    c.track.slice(1).forEach(k => {
      L.circleMarker(k.pos, { radius: 2, color: col, weight: 1, fillOpacity: 1, interactive: false }).addTo(cellLayer);
      L.marker(k.pos, { interactive: false, icon: L.divIcon({ className: 'eet-tick', html: String(k.t), iconSize: [18, 12], iconAnchor: [-3, 6] }) }).addTo(cellLayer);
    });
    const m = L.circleMarker([c.lat, c.lon], { radius: c.big ? 6 : 5, color: col, weight: 2, fillColor: c.big ? col : '#2a1906', fillOpacity: 0.9 });
    m.on('click', () => onCellPick && onCellPick(c.id));
    m.addTo(cellLayer);
  }
}

let placeLayer = null;
let places = [];
export function setPlaces(list) {
  places = list;
  if (!map) return;
  if (placeLayer) placeLayer.remove();
  placeLayer = L.layerGroup(list.map(p => L.marker([p.lat, p.lon], {
    pane: 'warn',
    interactive: false,
    icon: L.divIcon({ className: 'eet-place', html: `<b>${esc(p.label)}</b> ${esc(p.name.split(',')[0])}`, iconSize: null, iconAnchor: [7, 9] }),
  }))).addTo(map);
}

export function applyTint() {
  if (!map) return;
  buildFrames();
  setSatellite(satName);
}

export function setFrame(i) {
  if (map) showFrame(i);
}

export function zoomBy(d) {
  if (map) map.setZoom(map.getZoom() + d);
}

export function recenter() {
  if (map && lastCenter) map.setView(lastCenter, 8);
}

export function setSPC(on) {
  if (!map) return;
  if (!on) { if (spcLayer) { spcLayer.remove(); spcLayer = null; } return; }
  refreshSPC(true);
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
}

export function refreshRadar() {
  if (!map) return;
  const s = Math.floor(Date.now() / 300000);
  if (s === stamp) return;
  stamp = s;
  buildFrames();
  if (satName) setSatellite(satName);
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
