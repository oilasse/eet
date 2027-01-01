// NEXT RAIN on NOW: the first rain past the radar nowcast's two hours, from the NWS hourly
// forecast. Within the nowcast's reach its own line answers instead.
import { fmtTime, dayName, localHour } from './util.js?v=202612312318';

export const RAIN_POP = 30;            // chance (%) that counts as rain
const HOUR = 3600e3, GAP = 3;          // hours under RAIN_POP that end a spell
const STALE = 3 * HOUR;                // a forecast fetched longer ago than this says nothing

function kindOf(text) {
  const t = String(text || '');
  if (/sleet|freezing|\bice\b|wintry/i.test(t) || (/snow/i.test(t) && /rain|showers and/i.test(t))) return 'WINTRY MIX';
  if (/snow|flurries|blizzard/i.test(t)) return 'SNOW';
  if (/thunder|t-storm/i.test(t)) return 'STORMS';
  return 'RAIN';
}

// periods: NWS hourly periods; o: the nowcast's outlook, or null; okAt: when periods were fetched.
// Returns {at, inMin, pop, kind}, {none: true, hours} for how far the forecast is dry, or null
// when the nowcast already has it or the forecast can't say.
export function nextRain(periods, o, okAt, now = Date.now()) {
  if (!periods?.length || !(now - okAt < STALE)) return null;
  const hrs = [];
  for (const p of periods) {
    if (Date.parse(p.endTime) <= now) continue;
    const pop = p.probabilityOfPrecipitation?.value;
    if (pop == null) break;                              // unknown is not dry: stop there
    hrs.push({ s: Date.parse(p.startTime), e: Date.parse(p.endTime), pop, text: p.shortForecast });
  }
  if (!hrs.length || hrs[0].s > now + HOUR) return null;
  const live = o?.ready && o.steps?.length && now - o.at < 15 * 60e3 ? o : null;
  if (live?.start) return null;
  let from = now, i = 0;
  if (live?.wet) {
    // raining: look past this spell, to rain after at least GAP dry hours
    let dry = 0;
    while (i < hrs.length && dry < GAP) dry = hrs[i++].pop < RAIN_POP ? dry + 1 : 0;
    if (dry < GAP) return null;
  } else if (live) from = live.at + live.steps[live.steps.length - 1].m * 60e3;
  const k = hrs.findIndex((h, j) => j >= i && h.e > from && h.pop >= RAIN_POP);
  if (k < 0) {
    const hours = Math.floor((hrs[hrs.length - 1].e - now) / HOUR);
    return hours >= 1 ? { none: true, hours, again: !!live?.wet } : null;
  }
  let pop = 0;
  for (let j = k, dry = 0; j < hrs.length && dry < GAP; j++) {
    pop = Math.max(pop, hrs[j].pop);
    dry = hrs[j].pop < RAIN_POP ? dry + 1 : 0;
  }
  const at = Math.max(hrs[k].s, from);
  return { at, onHour: at === hrs[k].s, inMin: Math.round((at - now) / 60e3), first: hrs[k].pop, pop, kind: kindOf(hrs[k].text) };
}

const partOfDay = h => (h < 5 ? 'overnight' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night');

export function nextRainText(r, now = Date.now()) {
  if (!r) return null;
  if (r.none) return `NEXT RAIN none ${r.again ? 'after this ' : ''}in the next ${r.hours >= 48 ? `${Math.floor(r.hours / 24)} days` : `${r.hours} hr`}`;
  const chance = r.pop > r.first ? `up to ${r.pop}%` : `${r.pop}%`;
  let when;
  if (r.inMin >= 48 * 60) when = `${dayName(r.at)} ${partOfDay(localHour(r.at))}`;     // no false precision that far out
  else if (r.inMin < 5) when = 'possible now';
  else {
    const day = dayName(r.at) === dayName(now) ? '' : `${dayName(r.at)} `;
    when = `in ${r.inMin < 60 ? `~${r.inMin} min` : `~${Math.round(r.inMin / 60)} hr`}${r.onHour ? ` (${day}${fmtTime(new Date(r.at).toISOString()).replace(':00', '')})` : ''}`;
  }
  return `NEXT ${r.kind} ${when}, ${chance}`;
}
