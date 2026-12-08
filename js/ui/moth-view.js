// The Codling moth view: when moth flights begin and when UC IPM's timings fall, counted in degree-days from the
// member's own first biofix. Station days are read after the weather-service numbers are already on screen.
import { addDays, daysBetween, formatShort } from '../dates.js';
import { mothRange, buildMoth, fetchMothWeather } from '../moth.js';
import { usableStation } from '../stations/days.js';
import { esc, stationNote } from './render.js';

const $ = (id) => document.getElementById(id);
const FAIL = "Couldn't get the weather just now";
const IDS = ['mtB1', 'mtB2', 'mtB3'];
const HEADINGS = ['First flight', 'Second flight', 'Third flight'];
const ESTIMATED = 'Estimated from degree-days; enter the date your trap catches rise.';
const NONE = 'not within the weather we have';
const FOOT = "Timing figures are UC IPM's for apples. This is not spray advice: follow UC IPM and the product label.";
const UC_URL = 'https://ipm.ucanr.edu/agriculture/apple/codling-moth/';

const HATCH = 'Eggs begin to hatch (160 degree-days). UC times the first spray here when trap catches are high.';
const FRUIT = 'Check fruit for stings and entries (900 to 1000 degree-days).';
const FLIGHT_SPRAY = "UC's spray timing for this flight (200 to 250 degree-days).";
export const LABELS = {
  1: {
    hatch: HATCH,
    spray: "UC's usual first-spray timing (250 degree-days).",
    spray2: "UC's second-spray timing if moths are still flying (600 to 700 degree-days).",
    fruit: FRUIT,
    next: 'Second flight expected (about 1060 degree-days).',
  },
  2: { hatch: HATCH, spray: FLIGHT_SPRAY, fruit: FRUIT, next: 'Third flight expected (about 1100 to 1200 degree-days).' },
  3: { hatch: HATCH, spray: FLIGHT_SPRAY, fruit: FRUIT },
};

/**
 * raw: the three saved dates. A second or third date that is not later than the one before it, or that is in another
 * year than the first biofix, is not used. Returns { used: [iso|null x3], messages: ['' | text x3] }.
 */
export function checkBiofix(raw) {
  const used = [raw?.[0] ?? null, null, null];
  const messages = ['', '', ''];
  if (!used[0]) return { used: [null, null, null], messages };
  const names = ['', 'second', 'third'];
  let prev = used[0];
  let prevName = 'first biofix';
  for (const i of [1, 2]) {
    const d = raw?.[i] ?? null;
    if (!d) continue;
    if (d.slice(0, 4) !== used[0].slice(0, 4)) messages[i] = 'Use dates from the same year as the first biofix.';
    else if (d <= prev) messages[i] = `The ${names[i]} flight date is before the ${prevName}.`;
    else {
      used[i] = d;
      prev = d;
      prevName = 'second flight';
    }
  }
  return { used, messages };
}

const SUFFIX = { forecast: ' (forecast)', rough: " (rough estimate from last year's weather)" };
const whole = (x) => String(Math.round(x));

function startLine(g) {
  const when = `${formatShort(g.biofix)}${SUFFIX[g.startKind] ?? ''}`;
  if (g.n === 1) return `First biofix: ${when}`;
  const name = HEADINGS[g.n - 1];
  return g.estimated ? `${name} starts about ${when}. ${ESTIMATED}` : `${name} began: ${when}`;
}

/** The timeline as plain lines: [{ heading, start, dd, points: [{ key, text }] }]. opts.past: a finished season. */
export function mothBlocks(result, { past = false } = {}) {
  return (result?.generations ?? []).map((g) => {
    const dd = g.ddSoFar == null ? 'Not started yet' : `${whole(g.ddSoFar)} degree-days${past ? '' : ' so far'}`;
    return {
      heading: HEADINGS[g.n - 1],
      start: startLine(g),
      dd,
      points: g.points.map((p) => ({
        key: p.key,
        text: `${p.date ? `${p.hi ? 'from ' : ''}${formatShort(p.date)}` : NONE}: ${LABELS[g.n][p.key]}${p.date ? SUFFIX[p.kind] ?? '' : ''}`,
      })),
    };
  });
}

/**
 * An entered second or third date that passed the form's checks but that the engine did not use (before that flight
 * could start, or outside the season's weather): that generation is absent or still estimated. [''|text x3].
 */
export function unusedDateMessages(used, result) {
  return ['', 'second', 'third'].map((name, i) => {
    if (i === 0 || !used?.[i]) return '';
    const g = (result?.generations ?? []).find((x) => x.n === i + 1);
    return !g || g.estimated
      ? `The ${name} flight date wasn't used: it is before that flight could start or outside the season's weather.` : '';
  });
}

export const stationLineText = (n, of) => `Your station supplied ${n} of ${of} days; the weather service supplied the rest.`;

/** The output panel. opts: { messages: [..], through, today, season (a past year), stationLine } */
export function mothHtml(result, { messages = [], through = result?.through, today = '', season = '', stationLine = '' } = {}) {
  const msgs = messages.filter(Boolean).map((m) => `<p class="msg">${esc(m)}</p>`).join('');
  const blocks = mothBlocks(result, { past: Boolean(season) }).map((b) => `<section class="gen"><h3>${esc(b.heading)}</h3>`
    + `<p>${esc(b.start)}</p><p class="big">${esc(b.dd)}</p>`
    + `<ul class="pts">${b.points.map((p) => `<li>${esc(p.text)}</li>`).join('')}</ul></section>`).join('');
  const thru = through
    ? `<p class="note">Counted through ${esc(formatShort(through))}.${through === today ? " Today's high and low are still the forecast." : ''}</p>` : '';
  const head = season ? `<h3 class="season">${esc(season)} season</h3>` : '';
  const src = stationLine ? `<p class="note">${esc(stationLine)}</p>` : '';
  return `${msgs}${head}${blocks}${thru}${src}<p class="note">${esc(FOOT)} <a href="${UC_URL}">UC IPM codling moth guide</a></p>`;
}

// ---- the view ----
let run = 0;
let ready = false;
let current = null;

const HINT = 'This count starts from your own trap catches. UC IPM says to hang traps in mid-March.';

function fillForm(s) {
  IDS.forEach((id, i) => { $(id).value = s.moth.biofix[i] ?? ''; });
}

function onSave(e) {
  e.preventDefault();
  const ctx = current;
  ctx.state.settings.moth.biofix = IDS.map((id) => $(id).value || null);
  ctx.save();
  showMoth(ctx);
}

function onClear() {
  const ctx = current;
  ctx.state.settings.moth.biofix = [null, null, null];
  ctx.save();
  showMoth(ctx);
}

const shiftYear = (iso, n) => {
  const [y, m, d] = iso.split('-');
  return `${Number(y) + n}-${m}-${m === '02' && d === '29' ? '28' : d}`;
};

// ctx: { state, getToday, zone, getWeather, getStation, save }
export async function showMoth(ctx) {
  const my = ++run;
  current = ctx;
  const s = ctx.state.settings;
  const out = $('mtOut');
  fillForm(s);
  if (!ready) {
    ready = true;
    $('mtForm').addEventListener('submit', onSave);
    $('mtClear').addEventListener('click', onClear);
  }
  const loc = s.location;
  if (!loc) {
    out.innerHTML = '<p class="msg">Set your spot in Setup first.</p><a class="btn main" href="#setup">Go to Setup</a>';
    return;
  }
  const { used, messages } = checkBiofix(s.moth.biofix);
  const msgs = messages.map((m) => (m ? `<p class="msg">${esc(m)}</p>` : '')).join('');
  if (!used[0]) {
    out.innerHTML = `${msgs}<p class="msg">${esc(HINT)}</p>`;
    return;
  }
  const today = ctx.getToday();
  const range = mothRange(used[0], today);
  if (range.start > range.end) {
    const after = used[0] > today;
    out.innerHTML = `${msgs}<p class="msg">${after ? 'That date is still ahead.' : 'That date is after the end of the moth season (October 31).'}</p>`;
    return;
  }
  out.innerHTML = `${msgs}<p class="msg">Getting the weather…</p>`;

  const needLast = used[0].slice(0, 4) === today.slice(0, 4) && range.end < `${today.slice(0, 4)}-10-31`;
  const lastRange = needLast ? { start: shiftYear(addDays(range.end, 1), -1), end: shiftYear(`${used[0].slice(0, 4)}-10-31`, -1) } : null;
  let w;
  let lastYear = null;
  try {
    [w, lastYear] = await Promise.all([
      fetchMothWeather(ctx.getWeather, loc, range, today),
      lastRange ? fetchMothWeather(ctx.getWeather, loc, lastRange, today).then((r) => r.days).catch(() => null) : null, // rough days are optional
    ]);
  } catch (e) {
    if (my !== run) return;
    out.innerHTML = `${msgs}<p class="msg">${esc(e?.name === 'WeatherError' && e.message ? e.message : FAIL)}.</p>`;
    return;
  }
  if (my !== run) return;

  const hasStation = Boolean(s.station);
  const build = (station) => buildMoth({ weather: w.days, station, lastYear, biofix: used, today });
  const draw = (result, stn, progress) => {
    out.innerHTML = (w.stale ? '<p class="note">These are saved numbers; the weather service could not be reached just now.</p>' : '')
      + `<p class="note" id="mtProgress">${esc(progress || '')}</p>`
      + (stn ? stationNote(stn.note) : '')
      + mothHtml(result, {
        messages: messages.map((m, i) => m || unusedDateMessages(used, result)[i]),
        today,
        season: used[0].slice(0, 4) === today.slice(0, 4) ? '' : used[0].slice(0, 4),
        stationLine: stn && result.stationDays > 0 ? stationLineText(result.stationDays, result.measuredDays) : '',
      });
    if (!progress) $('mtProgress').hidden = true;
  };
  const fromService = build(undefined);
  draw(fromService, null, hasStation ? 'Reading your station…' : '');
  if (!hasStation) return;

  const cb = (done, total) => {
    const el = $('mtProgress');
    if (my === run && el) el.textContent = `Reading your station… ${done} of ${total}`;
  };
  const stn = await ctx.getStation({ start: range.start, end: range.end < today ? range.end : today }, today, cb);
  if (my !== run) return;
  let result = fromService;
  try {
    const st = usableStation(stn.days);
    if (st) result = build(st);
  } catch { /* keep the weather-service numbers */ }
  draw(result, stn, '');
}

// Called when the route leaves Codling moth: a run still loading must not draw or touch shared state.
export function leaveMoth() {
  run++;
}
