// Unit handling. NWS observations arrive as {value, unitCode} objects in SI-ish units;
// forecast periods arrive in Fahrenheit with wind speeds as strings like "5 to 10 mph".

import { settings } from './store.js?v=202612141234';

const metric = () => settings.units === 'metric';

function val(q) {
  if (q == null) return null;
  if (typeof q === 'number') return q;
  return q.value ?? null;
}
function code(q) { return (q && q.unitCode) || ''; }

export function tempC(q) {
  const v = val(q);
  if (v == null) return null;
  return code(q).endsWith('degF') ? (v - 32) * 5 / 9 : v;
}

export function fmtTempC(q, withUnit = true) {
  const c = tempC(q);
  if (c == null) return '--';
  const n = metric() ? Math.round(c) : Math.round(c * 9 / 5 + 32);
  return withUnit ? `${n}${metric() ? 'C' : 'F'}` : `${n}`;
}

export function fmtTempF(f, withUnit = true) {
  if (f == null) return '--';
  const n = metric() ? Math.round((f - 32) * 5 / 9) : Math.round(f);
  return withUnit ? `${n}${metric() ? 'C' : 'F'}` : `${n}`;
}

// forecast temperature with its stated unit
export function fmtFcTemp(t, unit, withUnit = true) {
  if (t == null) return '--';
  return unit === 'C' ? fmtTempC({ value: t, unitCode: 'degC' }, withUnit) : fmtTempF(t, withUnit);
}

function speedKmh(q) {
  const v = val(q);
  if (v == null) return null;
  const c = code(q);
  if (c.endsWith('m_s-1')) return v * 3.6;
  if (c.endsWith('kn')) return v * 1.852;
  return v; // km_h-1
}

export function fmtSpeed(q) {
  const k = speedKmh(q);
  if (k == null) return '--';
  return metric() ? `${Math.round(k)} km/h` : `${Math.round(k / 1.609344)} mph`;
}

export function speedNum(q) {
  const k = speedKmh(q);
  if (k == null) return null;
  return metric() ? Math.round(k) : Math.round(k / 1.609344);
}

export function fmtPressure(q) {
  const v = val(q);
  if (v == null) return '--';
  return metric() ? `${(v / 100).toFixed(0)} hPa` : `${(v / 3386.389).toFixed(2)} inHg`;
}

export function pressureNum(q) {
  const v = val(q);
  if (v == null) return '--';
  return metric() ? (v / 100).toFixed(0) : (v / 3386.389).toFixed(2);
}

export function fmtDistance(q) {
  const v = val(q);
  if (v == null) return '--';
  return metric() ? `${(v / 1000).toFixed(1)} km` : `${(v / 1609.344).toFixed(1)} mi`;
}

// "5 to 10 mph" -> "8 to 16 km/h" in metric
export function fmtWindText(s) {
  if (!s) return '';
  if (!metric()) return s;
  return s.replace(/(\d+)/g, n => Math.round(Number(n) * 1.609344)).replace(/mph/g, 'km/h');
}

export function fmtPct(q) {
  const v = val(q);
  return v == null ? '--' : `${Math.round(v)}%`;
}
