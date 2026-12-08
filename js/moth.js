// Codling moth view model: the days to fetch, and the weather (station, service, last year) turned into a timeline.
import { addDays, daysBetween } from './dates.js';
import { mothTimeline } from './engine/moth.js';
import { stationFor } from './season.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Dates to fetch for a first biofix: the biofix day through the earlier of the last forecast day and October 31 of
 * the biofix's year (a past year runs to its October 31). start > end means the biofix is still ahead.
 */
export function mothRange(biofix1, today, forecastDays = 7) {
  const year = biofix1.slice(0, 4);
  const oct = `${year}-10-31`;
  const lastForecast = addDays(today, forecastDays - 1);
  if (year < today.slice(0, 4)) return { start: biofix1, end: oct };
  return { start: biofix1, end: lastForecast < oct ? lastForecast : oct };
}

// Daily weather for a range. A range that starts more than 92 days back and reaches today is asked for in two parts
// (the finished days from the archive, today onward from the forecast), as the forecast service cannot go back that far.
export async function fetchMothWeather(getWeather, loc, range, today) {
  const base = { lat: loc.lat, lon: loc.lon, today };
  if (daysBetween(range.start, today) > 92 && range.end >= today) {
    const [a, b] = await Promise.all([
      getWeather({ ...base, start: range.start, end: addDays(today, -1) }),
      getWeather({ ...base, start: today, end: range.end }),
    ]);
    return { days: a.days.concat(b.days), stale: Boolean(a.stale || b.stale) };
  }
  return getWeather({ ...base, ...range });
}

/**
 * weather, lastYear: [{ date, max, min }] (lastYear is optional, the same calendar days a year earlier);
 * station: Map of day -> station day, or undefined; biofix: [iso, iso|null, iso|null].
 * A finished day with good station coverage uses the station's high and low, else the service's. Days after today
 * are 'forecast'; days after the weather ends take last year's high and low for the same month and day ('rough').
 * Returns mothTimeline's result plus `through` (the last measured day) and each generation's `ddSoFar` (degree-days
 * counted from measured days only; null when the generation has not started by then).
 */
export function buildMoth({ weather, station, lastYear, biofix, today }) {
  const days = [];
  let stationDays = 0;
  for (const w of weather ?? []) {
    if (!isNum(w.max) || !isNum(w.min)) break; // the series ends at the first day without temperatures
    let { max, min } = w;
    if (w.date < today) {
      const s = stationFor(station, w.date, today);
      if (s && isNum(s.max) && isNum(s.min)) { ({ max, min } = s); stationDays++; }
    }
    days.push({ date: w.date, max, min, kind: w.date > today ? 'forecast' : 'data' });
  }
  const last = days.length ? days[days.length - 1].date : null;
  const first = biofix?.[0];
  if (last && first && last >= today && lastYear?.length) {
    const prev = new Map(lastYear.filter((d) => isNum(d.max) && isNum(d.min)).map((d) => [d.date.slice(5), d]));
    const stop = `${first.slice(0, 4)}-10-31`;
    for (let d = addDays(last, 1); d <= stop; d = addDays(d, 1)) {
      const md = d.slice(5);
      const p = prev.get(md) ?? (md === '02-29' ? prev.get('02-28') : undefined); // a leap day borrows Feb 28
      if (!p) break;
      days.push({ date: d, max: p.max, min: p.min, kind: 'rough' });
    }
  }
  const measured = days.filter((d) => d.kind === 'data');
  const full = mothTimeline(days, biofix);
  const soFar = mothTimeline(measured, biofix);
  const kindOf = new Map(days.map((d) => [d.date, d.kind]));
  const generations = full.generations.map((g) => {
    const m = soFar.generations.find((x) => x.n === g.n);
    return { ...g, ddSoFar: m ? m.dd : null, startKind: kindOf.get(g.biofix) ?? 'data' };
  });
  return { generations, through: measured.length ? measured[measured.length - 1].date : null, stationDays, measuredDays: measured.length };
}
