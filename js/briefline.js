// The one-line morning summary, shared by the BRIEF panel and the push server so both say
// the same thing. No imports: the worker bundles this file directly.

export const CAT_RANK = { TSTM: 1, MRGL: 2, SLGT: 3, ENH: 4, MDT: 5, HIGH: 6 };
export const ERO_CATS = [null, 'MRGL', 'SLGT', 'MDT', 'HIGH'];
const ERO_RANK = { MRGL: 1, SLGT: 2, MDT: 3, HIGH: 4 };

const CLS = { HU: 'Hurricane', MH: 'Hurricane', TS: 'TS', TD: 'TD', STS: 'STS', SD: 'SD', PTC: 'PTC', PC: 'PTC', TY: 'Typhoon', PT: 'Post-tropical' };
export const stormLabel = s => `${CLS[s.cls] || s.cls || 'Storm'} ${s.name || ''}`.trim();

function precipKind(text) {
  const t = String(text || '');
  if (/snow/i.test(t)) return 'snow';
  if (/sleet|freezing|ice|wintry/i.test(t)) return 'wintry mix';
  if (/thunder|t-storm/i.test(t)) return 'storms';
  return 'rain';
}

// periods: NWS 12-hour forecast periods; hourly: NWS hourly periods.
// Returns the day's high/low, the peak chance of precipitation and when it starts.
export function dayOutlook(periods, hourly, now = Date.now()) {
  if (!periods || !periods.length) return null;
  const p0 = periods[0], p1 = periods[1];
  const day = p0.isDaytime ? p0 : p1;
  const night = p0.isDaytime ? p1 : p0;
  const end = Date.parse((p0.isDaytime ? (p1 || p0) : (p1 || p0)).endTime);
  let pop = 0, at = null, kind = null;
  const hrs = (hourly || []).filter(h => Date.parse(h.endTime) > now && Date.parse(h.startTime) < end);
  for (const h of hrs) pop = Math.max(pop, h.probabilityOfPrecipitation?.value ?? 0);
  if (!hrs.length) for (const p of [p0, p1]) if (p) pop = Math.max(pop, p.probabilityOfPrecipitation?.value ?? 0);
  if (pop >= 20) {
    const first = hrs.find(h => (h.probabilityOfPrecipitation?.value ?? 0) >= Math.max(20, pop - 10));
    if (first) {
      kind = precipKind(first.shortForecast);
      if (Date.parse(first.startTime) - now > 90 * 60e3) at = first.startTime;
    } else kind = precipKind(day?.shortForecast);
  }
  return {
    night: !p0.isDaytime,
    hi: day ? day.temperature : null,
    lo: night ? night.temperature : null,
    dayName: day?.name || '',
    pop, at, kind,
  };
}

// spc: { days: [{day, cat}] }  nat: national data from the push server
export function tropicsSummary(nat) {
  const t = nat?.tropics;
  if (!t) return null;
  const parts = [];
  const storms = (t.nhc || []).map(stormLabel);
  if (storms.length) parts.push(storms.join(', '));
  const areas = ['at', 'ep'].flatMap(b => t.two?.[b]?.areas || []);
  if (areas.length) {
    const hi = Math.max(...areas.map(a => a.d7 || 0));
    parts.push(`${areas.length} area${areas.length > 1 ? 's' : ''} to watch (up to ${hi}% 7-day)`);
  }
  const jt = t.jtwc || [];
  if (jt.length) parts.push(`${jt.length} JTWC system${jt.length > 1 ? 's' : ''}`);
  return parts.length ? `Tropics: ${parts.join('; ')}.` : 'Tropics quiet.';
}

export function conusSummary(nat) {
  const d1 = nat?.spc?.days?.[0];
  if (!d1 || !d1.max || (CAT_RANK[d1.max] || 0) < CAT_RANK.SLGT) return null;
  const top = d1.cats[d1.max] || [];
  return `CONUS D1 ${d1.max}: ${top.slice(0, 5).join(' ')}${top.length > 5 ? ' +' : ''}.`;
}

// After noon: the rest of today (until local midnight) and tonight.
export function afternoonLine({ periods, hourly, alerts = [], spc1, fmtTime, temp, unit = 'F', now = Date.now() }) {
  const s = [];
  const live = alerts.filter(a => a.messageType !== 'Cancel');
  if (live.length) s.push(live.slice(0, 2).map(a => `${a.event}${a.ends || a.expires ? ` until ${fmtTime(a.ends || a.expires)}` : ''}`).join('; ') + (live.length > 2 ? ` (+${live.length - 2} more)` : '') + '.');
  const hrs = (hourly || []).filter(h => Date.parse(h.endTime) > now);
  const today = hrs.length ? hrs.filter(h => h.startTime.slice(0, 10) === hrs[0].startTime.slice(0, 10)) : [];
  if (today.length) {
    const pop = Math.max(...today.map(h => h.probabilityOfPrecipitation?.value ?? 0));
    if (pop >= 20) {
      const wet = today.filter(h => (h.probabilityOfPrecipitation?.value ?? 0) >= 20);
      const peak = today.find(h => (h.probabilityOfPrecipitation?.value ?? 0) === pop);
      const first = wet[0], last = wet[wet.length - 1];
      const startsNow = Date.parse(first.startTime) <= now + 30 * 60e3;
      const end = fmtTime(last.endTime);
      const when = startsNow ? `until ${end}` : `${fmtTime(first.startTime)}-${end}`;
      s.push(`Rest of today: ${precipKind(peak.shortForecast)} ${pop}% ${when}.`);
    } else {
      s.push('Rest of today: rain under 20%.');
    }
  }
  if (spc1 && CAT_RANK[spc1]) s.push(`SPC D1 ${spc1}.`);
  const ps = periods || [];
  const night = ps[0] && !ps[0].isDaytime ? ps[0] : ps[1] && !ps[1].isDaytime ? ps[1] : null;
  if (night) s.push(`${night.name}: low ${temp(night.temperature)}${unit}, ${String(night.shortForecast || '').toLowerCase()}${(night.probabilityOfPrecipitation?.value ?? 0) >= 20 ? ` (${night.probabilityOfPrecipitation.value}%)` : ''}.`);
  return s.join(' ');
}

// o: dayOutlook(); fmtTime: ms|iso -> "3 PM"; temp: degrees F -> number in display units
export function briefLine({ dateLabel, o, alerts = [], spc1, ero1, nat, fmtTime, temp, unit = 'F' }) {
  const s = [];
  const live = alerts.filter(a => a.messageType !== 'Cancel');
  if (live.length) {
    s.push(live.slice(0, 2).map(a => `${a.event}${a.ends || a.expires ? ` until ${fmtTime(a.ends || a.expires)}` : ''}`).join('; ') + (live.length > 2 ? ` (+${live.length - 2} more)` : '') + '.');
  }
  if (o) {
    let t = o.night
      ? `${dateLabel}: low ${temp(o.lo)}${unit} tonight, ${o.dayName} ${temp(o.hi)}${unit}`
      : `${dateLabel}: ${temp(o.hi)}/${temp(o.lo)}${unit}`;
    t += o.pop >= 20 ? `, ${o.kind || 'rain'} ${o.pop}%${o.at ? ` after ${fmtTime(o.at)}` : ''}` : ', rain under 20%';
    s.push(t + '.');
  }
  s.push(spc1 && CAT_RANK[spc1] ? `SPC D1 ${spc1}.` : 'SPC D1 none.');
  if (ero1 && ERO_RANK[ero1] >= ERO_RANK.SLGT) s.push(`Flood risk D1 ${ero1}.`);
  const tr = tropicsSummary(nat);
  if (tr) s.push(tr);
  const cn = conusSummary(nat);
  if (cn) s.push(cn);
  return s.join(' ');
}
