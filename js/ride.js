// Riding and dressing for the weather. Shared by the app and the push server, so it has no
// imports. Hours come from Open-Meteo in F and mph.

export const DEFAULT_LIMITS = { maxWind: 20, minF: 35, maxF: 98, maxPop: 40 };
export const RIDE_MPH = 12;              // typical riding speed, for wind chill on the bike

export function omRideUrl(lat, lon, days = 2) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: 'auto', forecast_days: String(days),
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', timeformat: 'unixtime',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code,is_day',
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

// Open-Meteo JSON -> [{t, tempF, feelsF, pop, mm, wind, gust, dir, code, isDay}]
export function rideHours(j) {
  const h = j.hourly;
  return h.time.map((t, i) => ({
    t: t * 1000, tempF: h.temperature_2m[i], feelsF: h.apparent_temperature[i], pop: h.precipitation_probability[i] ?? 0,
    mm: h.precipitation[i] ?? 0, wind: h.wind_speed_10m[i] ?? 0, gust: h.wind_gusts_10m[i] ?? 0, dir: h.wind_direction_10m[i] ?? 0,
    code: h.weather_code[i] ?? 0, isDay: !!h.is_day[i],
  }));
}

export const storm = code => code >= 95;

// 0..10 for riding in this hour. Anything past a limit is 0.
export function scoreHour(h, lim = DEFAULT_LIMITS, bearing = null) {
  if (h.tempF == null) return null;
  if (storm(h.code) || h.pop > lim.maxPop || h.wind > lim.maxWind || h.gust > lim.maxWind * 1.6 || h.tempF < lim.minF || h.feelsF > lim.maxF) return 0;
  let s = 10;
  s -= (h.pop / Math.max(1, lim.maxPop)) * 4;
  if (h.mm > 0.2) s -= 2;
  const wind = bearing == null ? h.wind : Math.max(0, headwind(h.wind, h.dir, bearing));
  s -= (wind / Math.max(1, lim.maxWind)) * 3;
  const comfy = h.feelsF >= 55 && h.feelsF <= 82 ? 0 : h.feelsF < 55 ? (55 - h.feelsF) / Math.max(1, 55 - lim.minF) : (h.feelsF - 82) / Math.max(1, lim.maxF - 82);
  s -= Math.min(1, comfy) * 3;
  if (!h.isDay) s -= 2;
  return Math.max(0, Math.min(10, Math.round(s)));
}

// Best run of `len` hours between from and to (ms): {start, end, score} or null.
export function bestWindow(hours, lim, from, to, len = 2) {
  let best = null;
  const hs = hours.filter(h => h.t + 3600e3 > from && h.t < to);
  for (let i = 0; i + len <= hs.length; i++) {
    const run = hs.slice(i, i + len);
    if (run.some((h, k) => k && h.t - run[k - 1].t !== 3600e3)) continue;
    const sc = run.map(h => scoreHour(h, lim));
    if (sc.some(x => !x)) continue;
    const avg = sc.reduce((a, b) => a + b, 0) / len;
    if (!best || avg > best.score) best = { start: run[0].t, end: run[len - 1].t + 3600e3, score: Math.round(avg) };
  }
  return best;
}

// initial bearing from a to b, degrees
export function bearing(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

// wind component against you (mph, negative = tailwind); dirFrom is where the wind comes from
export function headwind(speed, dirFrom, travel) {
  return speed * Math.cos(((dirFrom - travel) * Math.PI) / 180);
}

export function windWord(speed, dirFrom, travel) {
  const h = Math.round(headwind(speed, dirFrom, travel));
  if (Math.abs(h) < 3) return speed >= 8 ? `${Math.round(speed)} mph crosswind` : 'little wind';
  return h > 0 ? `${h} mph headwind` : `${-h} mph tailwind`;
}

// NWS wind chill (F, mph)
export function windChill(tF, mph) {
  if (tF > 50 || mph < 3) return tF;
  const v = Math.pow(mph, 0.16);
  return Math.round(35.74 + 0.6215 * tF - 35.75 * v + 0.4275 * tF * v);
}

// one line of what to wear
export function wear(h, ride = false) {
  if (!h || h.tempF == null) return null;
  const feel = ride ? Math.min(h.feelsF, windChill(h.tempF, h.wind + RIDE_MPH)) : h.feelsF;
  let w;
  if (feel < 25) w = 'Heavy coat, hat and gloves';
  else if (feel < 38) w = 'Coat and gloves';
  else if (feel < 50) w = 'Jacket';
  else if (feel < 62) w = 'Light jacket or hoodie';
  else if (feel < 80) w = 'T-shirt weather';
  else if (feel < 92) w = 'Light clothes, bring water';
  else w = 'Light clothes, water, avoid midday sun';
  const extras = [];
  if (h.pop >= 40 || h.mm > 0.3) extras.push(h.tempF <= 34 ? 'waterproof layer, roads may ice' : 'rain shell');
  const t = Math.round(h.tempF);
  const fl = Math.round(feel);
  return `${w}${extras.length ? `, ${extras.join(', ')}` : ''}. ${t}F${Math.abs(fl - t) >= 3 ? `, feels like ${fl}F${ride ? ' on the bike' : ''}` : ''}`;
}

// A trip at hour h: {bad, line}. bad when a limit is broken or storms are forecast.
export function tripCheck(h, lim = DEFAULT_LIMITS, travel = null, ride = true) {
  const why = [];
  if (storm(h.code)) why.push('thunderstorms');
  if (h.pop > lim.maxPop) why.push(`rain ${Math.round(h.pop)}%`);
  if (h.tempF < lim.minF) why.push(`${Math.round(h.tempF)}F`);
  if (h.feelsF > lim.maxF) why.push(`heat index ${Math.round(h.feelsF)}F`);
  let wind = h.wind;
  if (travel != null) wind = headwind(h.wind, h.dir, travel);
  if (h.wind > lim.maxWind || (travel != null && wind > lim.maxWind * 0.75)) why.push(travel != null ? windWord(h.wind, h.dir, travel) : `wind ${Math.round(h.wind)} mph`);
  const parts = [`${Math.round(h.tempF)}F`, h.pop >= 10 ? `rain ${Math.round(h.pop)}%` : 'dry', travel != null ? windWord(h.wind, h.dir, travel) : `wind ${Math.round(h.wind)} mph`];
  if (storm(h.code)) parts.unshift('storms');
  return { bad: why.length > 0, why, line: why.length ? why.join(', ') : parts.join(', '), wear: wear(h, ride) };
}

export function hourAt(hours, ms) {
  return hours.find(h => ms >= h.t && ms < h.t + 3600e3) || null;
}

// ------------------------------------------------------------------ air quality and UV
export function omAirUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: 'auto', forecast_days: '2', timeformat: 'unixtime',
    hourly: 'us_aqi,us_aqi_pm2_5,us_aqi_pm10,us_aqi_ozone,us_aqi_nitrogen_dioxide,us_aqi_sulphur_dioxide,us_aqi_carbon_monoxide,uv_index',
  });
  return `https://air-quality-api.open-meteo.com/v1/air-quality?${q}`;
}
export function aqiCat(v) {
  return v <= 50 ? 'good' : v <= 100 ? 'moderate' : v <= 150 ? 'unhealthy for sensitive groups' : v <= 200 ? 'unhealthy' : v <= 300 ? 'very unhealthy' : 'hazardous';
}
const POLL = { us_aqi_pm2_5: 'PM2.5', us_aqi_pm10: 'PM10', us_aqi_ozone: 'ozone', us_aqi_nitrogen_dioxide: 'NO2', us_aqi_sulphur_dioxide: 'SO2', us_aqi_carbon_monoxide: 'CO' };
// -> {hours:[{t, aqi, main, uv}]}
export function airHours(j) {
  const h = j.hourly;
  return h.time.map((t, i) => {
    let main = null, mv = -1;
    for (const k of Object.keys(POLL)) if ((h[k]?.[i] ?? -1) > mv) { mv = h[k][i]; main = POLL[k]; }
    return { t: t * 1000, aqi: h.us_aqi?.[i] ?? null, main, uv: h.uv_index?.[i] ?? null };
  });
}
// now, and the worst AQI / peak UV over the rest of the local day (dayEnd ms)
export function airSummary(hours, now, dayEnd) {
  const cur = hours.find(x => now >= x.t && now < x.t + 3600e3) || null;
  const rest = hours.filter(x => x.t + 3600e3 > now && x.t < dayEnd);
  let worst = null, uv = null;
  for (const x of rest) {
    if (x.aqi != null && (!worst || x.aqi > worst.aqi)) worst = x;
    if (x.uv != null && (!uv || x.uv > uv.uv)) uv = x;
  }
  return { cur, worst, uv };
}
export function uvWord(u) { return u < 3 ? 'low' : u < 6 ? 'moderate' : u < 8 ? 'high' : u < 11 ? 'very high' : 'extreme'; }
