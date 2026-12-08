// Season view model: weather + bloom group + the member's overrides (+ station days and sprays)
// -> what the page shows per day.
import { predict } from './engine/model.js';
import { GOOD_COVERAGE } from './stations/days.js';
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

export const GREEN_TIP_MAX_DAYS = 120;

// The group's green tip date when it can drive the canker and shoot blight clocks: first bloom is set, green tip is
// not after it and at most 120 days before it (an older date is last season's). Otherwise null.
export function usableGreenTip(group) {
  const gt = group?.greenTip, fb = group?.firstBloom;
  if (!gt || !fb || gt > fb || daysBetween(gt, fb) > GREEN_TIP_MAX_DAYS) return null;
  return gt;
}

// True when a saved green tip is being left out because it is more than 120 days before first bloom.
export function greenTipIgnored(group) {
  const gt = group?.greenTip, fb = group?.firstBloom;
  return Boolean(gt && fb && gt <= fb && daysBetween(gt, fb) > GREEN_TIP_MAX_DAYS);
}

/**
 * Dates to fetch for a group: the day before first bloom (or the green tip day, when earlier) through the last
 * forecast day. Returns null when the group has no first-bloom date. When first bloom is more than
 * forecastDays - 1 days after today, start > end: callers treat that as "not started" and don't fetch.
 */
export function weatherRange(group, today, forecastDays = 7) {
  if (!group.firstBloom) return null;
  const dayBefore = addDays(group.firstBloom, -1);
  const gt = usableGreenTip(group);
  return { start: gt && gt < dayBefore ? gt : dayBefore, end: addDays(today, forecastDays - 1) };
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

// The station day used for a date, or null: a past day with good coverage, or today with any readings.
// Forecast days never use the station.
export function stationFor(station, date, today) {
  const s = station?.get(date);
  if (!s) return null;
  if (date < today) return s.coverage >= GOOD_COVERAGE ? s : null;
  if (date === today) return s.n > 0 ? s : null;
  return null;
}

const or = (a, b) => (has(a) ? a : b);
// Either value when only one is a number; else f of both.
const both = (f, a, b) => (has(a) && has(b) ? f(a, b) : or(a, b));

// Per field: the member's override > station day > weather service. Today mixes station and forecast:
// the higher high, the lower low and the larger rain (the forecast can't be split into "rest of the day").
function merge(w, o = {}, st, isToday) {
  const base = !st ? w
    : isToday ? { max: both(Math.max, st.max, w.max), min: both(Math.min, st.min, w.min), rain: both(Math.max, st.rain, w.rain) }
      : { max: or(st.max, w.max), min: or(st.min, w.min), rain: or(st.rain, w.rain) };
  const pick = (k) => (has(o[k]) ? o[k] : base[k]);
  const ownDew = typeof o.dew === 'boolean';
  const dew = ownDew ? o.dew : st?.dew === true;
  const own = { max: has(o.max), min: has(o.min), rain: has(o.rain) };
  return {
    date: w.date,
    max: pick('max'), min: pick('min'), rain: pick('rain'),
    dew,
    dewFrom: !dew ? null : ownDew ? 'you' : 'station',
    own,
    source: own.max || own.min || own.rain || ownDew ? 'you' : st ? 'station' : 'service',
    // Measured heat only from finished days with good coverage (today is never complete),
    // and not when the member corrected the high or low: then the sine of their numbers.
    heat: st && !isToday && !own.max && !own.min ? st.heat : null,
  };
}

function stageOf(date, group) {
  if (date < group.firstBloom) return 'before';
  if (group.petalFall && date >= group.petalFall) return 'after';
  return 'bloom';
}

function reasonsFor(m, w, prevRain, isForecast, sprayed) {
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
    else if (w.dew) reasons.push(w.dewFrom === 'station' ? "Dew: your station's leaf-wetness sensor read wet" : 'Dew or fog you ticked');
    else if (sprayed && prevRain < 0.1) reasons.push('Sprayed: a spray day counts as wet');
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

// The spray line in the day detail. In bloom, with the EIP before and after when the model applied the spray.
function sprayLine(spray, eip) {
  const e = spray.efficacy;
  if (!spray.effective) return `Sprayed (${e}%): no effect on blossom risk outside bloom`;
  const head = spray.planned ? `Planned spray (${e}%)` : `Sprayed (${e}%)`;
  const change = spray.eipBefore === undefined ? '' : `EIP ${spray.eipBefore} → ${eip}; `;
  return `${head}: ${change}the count starts again tomorrow`;
}

// The canker and shoot blight view: dates from the model's symptoms and the day numbers on the last day with weather.
function symptomsView(eff, n, greenTip, model, measured, today) {
  const date = (i) => (i === null ? null : eff[i].date);
  const sy = model.symptoms;
  // The percentages are as of today (or the last day with weather, when that is earlier); dates come from the whole series.
  let k = 0;
  for (let i = 0; i < n; i++) if (eff[i].date <= today) k = i;
  const last = model.days[k];
  const shootPct = sy.sbsFrom === k ? 0 : typeof last.sbs === 'number' && sy.sbsDay !== k ? last.sbs : null;
  return {
    greenTip,
    through: eff[k].date,
    canker: { marginDate: date(sy.cmsDay), date: date(sy.cbsDay), pct: typeof last.cbs === 'number' ? last.cbs : null },
    shoot: { fromDate: date(sy.sbsFrom), date: date(sy.sbsDay), pct: shootPct },
    station: measured ? { cankerDate: date(measured.symptoms.cbsDay), shootDate: date(measured.symptoms.sbsDay) } : null,
  };
}

/**
 * `station` (optional): Map<date, StationDay> from js/stations/days.js. With it, the model runs a second
 * time with each good station day's measured heat (eipMeasured, riskMeasured); the standard run stays *the* rating.
 * Sprays come from group.sprays ([{date, efficacy}]); both runs apply them.
 */
export function buildSeason({ weather, group, overrides = {}, today, station }) {
  const eff = weather.map((w) => merge(w, overrides[w.date], stationFor(station, w.date, today), w.date === today));
  let n = 0;
  while (n < eff.length && has(eff[n].max) && has(eff[n].min)) n++;
  const lastDataDate = n > 0 ? eff[n - 1].date : null;

  if (!group.firstBloom) {
    return { days: [], infections: [], lastDataDate, status: 'no-bloom-date', series: [], symptoms: null };
  }
  const status = group.firstBloom > today ? 'not-started' : 'ok';

  const stages = eff.map((w, i) => (i >= n ? 'nodata' : stageOf(w.date, group)));
  const wet = (w) => (w.dew ? Math.max(w.rain ?? 0, 0.01) : (w.rain ?? 0));
  const sprays = new Map((group.sprays ?? []).map((s) => [s.date, s.efficacy]));
  const input = eff.slice(0, n).map((w, i) => ({
    max: w.max, min: w.min, wet: wet(w),
    stage: stages[i] === 'bloom' ? 'bloom' : stages[i] === 'after' ? 'petal-fall' : 'none',
    ...(sprays.has(w.date) ? { spray: sprays.get(w.date) } : {}),
  }));
  const gtDate = usableGreenTip(group);
  const gtIndex = gtDate ? eff.findIndex((w, i) => i < n && w.date === gtDate) : -1;
  const opts = gtIndex >= 0 ? { greenTip: gtIndex } : {};
  const model = predict(input, group.crop, opts);
  // Measured run: station heat on good station days, the sine curve on every other day.
  const measured = station ? predict(input.map((d, i) => (eff[i].heat ? { ...d, heat: eff[i].heat } : d)), group.crop, opts) : null;
  let start = eff.findIndex((w) => w.date >= group.firstBloom);
  if (start < 0 || start > n) start = n;
  const dh = ucDegreeHours(input, start);

  const days = eff.map((w, i) => {
    const stage = stages[i];
    const isForecast = w.date > today;
    const efficacy = sprays.get(w.date);
    const view = {
      date: w.date, isToday: w.date === today, isForecast, stage,
      risk: 'none', checks: null, cond: '', reasons: null,
      weather: { max: w.max, min: w.min, rain: w.rain, dew: w.dew, own: w.own },
      eip: null, uc: null,
      source: w.source,
      eipMeasured: null, riskMeasured: null,
      measured: measured && i < n ? (w.heat ? 'measured' : 'estimated') : null,
      spray: efficacy === undefined ? null : { efficacy, planned: isForecast, effective: stage === 'bloom' },
    };
    // No weather, or before bloom: no rating at all ('na'). 'none' is kept for "bloom is over".
    if (stage === 'nodata') { view.risk = 'na'; view.cond = 'No weather yet'; return view; }
    if (stage === 'before' || stage === 'after') {
      if (stage === 'before') { view.risk = 'na'; view.cond = "Bloom hasn't started"; }
      else view.cond = `Bloom ended ${formatShort(group.petalFall)}`;
      if (view.spray) view.reasons = [sprayLine(view.spray, null)];
      return view;
    }
    const m = model.days[i];
    if (m.risk === null) return view;
    const f = m.flags;
    view.risk = RISK[m.risk];
    view.checks = [f.b, f.h, f.w, f.t];
    view.eip = m.eip;
    view.reasons = reasonsFor(m, w, i > 0 ? wet(eff[i - 1]) : 0, isForecast, view.spray !== null);
    if (view.spray && m.sprayed) view.spray.eipBefore = m.eipBefore;
    if (view.spray) view.reasons.push(sprayLine(view.spray, m.eip));
    if (measured) {
      view.eipMeasured = measured.days[i].eip;
      view.riskMeasured = RISK[measured.days[i].risk];
    }
    view.uc = ucLine(dh[i]);
    if (m.risk === 2 && f.b && f.h && !f.w && f.t) view.cond = "Infection if there's dew or drizzle";
    return view;
  });

  const infections = model.infections.map((inf) => ({
    date: eff[inf.day].date,
    isForecast: eff[inf.day].date > today,
    symptomsDate: inf.symptomsDay === null ? null : eff[inf.symptomsDay].date,
  }));
  // Chart points: every rated bloom day, first bloom to the day before petal fall (or the last day with weather).
  const series = days.filter((d) => d.stage === 'bloom' && d.eip !== null).map((d) => ({
    date: d.date, eip: d.eip, eipMeasured: d.eipMeasured,
    spray: d.spray !== null, infection: d.risk === 'inf', forecast: d.isForecast,
  }));
  const symptoms = gtIndex < 0 ? null : symptomsView(eff, n, gtDate, model, measured, today);
  return { days, infections, lastDataDate, status, series, symptoms };
}
