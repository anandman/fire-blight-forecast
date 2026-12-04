// Season view model: weather + bloom group + the member's overrides -> what the page shows per day.
import { predict } from './engine/model.js';
import { ucDegreeHours, ucLine } from './engine/uc-rule.js';
import { roundHalfEven1 } from './engine/heat.js';
import { addDays, daysBetween, formatShort } from './dates.js';

const RISK = ['low', 'mod', 'high', 'inf'];
// Short labels for the four checks, met and not met (shown on the day card).
export const MET = ['Blossoms open', 'Warm for bacteria', 'Rain or dew', 'Warm to infect'];
export const NOT_MET = ['No blossoms', 'Not warm for bacteria', 'No rain or dew', 'Not warm to infect'];

const has = (v) => v !== null && v !== undefined && !Number.isNaN(v);
const fmtF = (x) => String(roundHalfEven1(x));
const inches = (x) => x.toFixed(2);

/**
 * Dates to fetch for a group: the day before first bloom through the last forecast day.
 * Returns null when the group has no first-bloom date. When first bloom is more than
 * forecastDays - 1 days after today, start > end: callers treat that as "not started" and don't fetch.
 */
export function weatherRange(group, today, forecastDays = 7) {
  if (!group.firstBloom) return null;
  return { start: addDays(group.firstBloom, -1), end: addDays(today, forecastDays - 1) };
}

const STALE_DAYS = 60;

/**
 * Whether Today can rate this group's season, before any weather is fetched:
 * 'no-bloom-date', 'not-started', 'last-year' (first bloom is in an earlier year than today),
 * 'stale' (petal fall blank and first bloom more than 60 days ago) or 'ok'. Only 'ok' fetches weather.
 */
export function seasonState(group, today) {
  const first = group?.firstBloom;
  if (!first) return 'no-bloom-date';
  if (first.slice(0, 4) < today.slice(0, 4)) return 'last-year';
  if (first > today) return 'not-started';
  if (!group.petalFall && daysBetween(first, today) > STALE_DAYS) return 'stale';
  return 'ok';
}

// Past days of this bloom (first bloom up to yesterday, not after petal fall), newest first.
export function earlierDays(days, today, firstBloom) {
  return days.filter((d) => d.date >= firstBloom && d.date < today && d.stage !== 'after' && d.stage !== 'before').reverse();
}

function merge(w, o = {}) {
  const pick = (k) => (has(o[k]) ? o[k] : w[k]);
  return {
    date: w.date,
    max: pick('max'), min: pick('min'), rain: pick('rain'),
    dew: o.dew === true,
    own: { max: has(o.max), min: has(o.min), rain: has(o.rain) },
  };
}

function stageOf(date, group) {
  if (date < group.firstBloom) return 'before';
  if (group.petalFall && date >= group.petalFall) return 'after';
  return 'bloom';
}

function reasonsFor(m, w, prevRain, isForecast) {
  const { flags } = m;
  const eip = m.eip;
  const reasons = ['Blossoms open'];
  if (flags.h) reasons.push(`Warm enough for bacteria to build up (${eip}% of the level that allows infection)`);
  else if (m.kill) reasons.push(`Hard freeze (${fmtF(w.min)}°F) set the bacteria count back to zero; it starts again tomorrow`);
  else if (m.freeze) reasons.push(`Freezing night (${fmtF(w.min)}°F) knocked the bacteria back to zero`);
  else if (m.cool) reasons.push(`Cool day (high ${fmtF(w.max)}°F) knocked the bacteria back: ${eip}% of the level that allows infection`);
  else reasons.push(`Not warm enough yet for bacteria to build up: ${eip}% of the level that allows infection`);

  const rain = w.rain ?? 0;
  if (flags.w) {
    if (rain >= 0.01) reasons.push(`Rain${isForecast ? ' forecast' : ''}: ${inches(rain)} in`);
    else if (w.dew) reasons.push('Dew or fog you ticked');
    else reasons.push(`Yesterday's rain (${inches(prevRain)} in) still counts`);
  } else {
    reasons.push(isForecast
      ? "No rain forecast; dew can't be forecast"
      : "No rain, and dew can't be seen in weather data. Tick dew if you saw it.");
  }
  reasons.push(flags.t
    ? `Warm enough to infect: average ${fmtF(m.avg)}°F`
    : `Too cool to infect: average ${fmtF(m.avg)}°F (needs 60°F)`);
  return reasons;
}

export function buildSeason({ weather, group, overrides = {}, today }) {
  const eff = weather.map((w) => merge(w, overrides[w.date]));
  let n = 0;
  while (n < eff.length && has(eff[n].max) && has(eff[n].min)) n++;
  const lastDataDate = n > 0 ? eff[n - 1].date : null;

  if (!group.firstBloom) {
    return { days: [], infections: [], lastDataDate, status: 'no-bloom-date' };
  }
  const status = group.firstBloom > today ? 'not-started' : 'ok';

  const stages = eff.map((w, i) => (i >= n ? 'nodata' : stageOf(w.date, group)));
  const wet = (w) => (w.dew ? Math.max(w.rain ?? 0, 0.01) : (w.rain ?? 0));
  const input = eff.slice(0, n).map((w, i) => ({
    max: w.max, min: w.min, wet: wet(w),
    stage: stages[i] === 'bloom' ? 'bloom' : stages[i] === 'after' ? 'petal-fall' : 'none',
  }));
  const model = predict(input, group.crop);
  let start = eff.findIndex((w) => w.date >= group.firstBloom);
  if (start < 0 || start > n) start = n;
  const dh = ucDegreeHours(input, start);

  const days = eff.map((w, i) => {
    const stage = stages[i];
    const isForecast = w.date > today;
    const view = {
      date: w.date, isToday: w.date === today, isForecast, stage,
      risk: 'none', checks: null, cond: '', reasons: null,
      weather: { max: w.max, min: w.min, rain: w.rain, dew: w.dew, own: w.own },
      eip: null, uc: null,
    };
    // No weather, or before bloom: no rating at all ('na'). 'none' is kept for "bloom is over".
    if (stage === 'nodata') { view.risk = 'na'; view.cond = 'No weather yet'; return view; }
    if (stage === 'before') { view.risk = 'na'; view.cond = "Bloom hasn't started"; return view; }
    if (stage === 'after') { view.cond = `Bloom ended ${formatShort(group.petalFall)}`; return view; }
    const m = model.days[i];
    if (m.risk === null) return view;
    const f = m.flags;
    view.risk = RISK[m.risk];
    view.checks = [f.b, f.h, f.w, f.t];
    view.eip = m.eip;
    view.reasons = reasonsFor(m, w, i > 0 ? wet(eff[i - 1]) : 0, isForecast);
    view.uc = ucLine(dh[i]);
    if (m.risk === 2 && f.b && f.h && !f.w && f.t) view.cond = "Infection if there's dew or drizzle";
    return view;
  });

  const infections = model.infections.map((inf) => ({
    date: eff[inf.day].date,
    isForecast: eff[inf.day].date > today,
    symptomsDate: inf.symptomsDay === null ? null : eff[inf.symptomsDay].date,
  }));
  return { days, infections, lastDataDate, status };
}
