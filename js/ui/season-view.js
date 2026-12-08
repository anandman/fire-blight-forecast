// Past years: replay a season with the chosen bloom dates. Nothing here is saved to settings.
import { addDays, daysBetween, formatShort, todayIn } from '../dates.js';
import { buildSeason, usableGreenTip, GREEN_TIP_MAX_DAYS } from '../season.js';
import { esc, row, legend, stationNote, symptomsHtml } from './render.js';
import { eipChart } from './chart.js';
import { goodDayCount, usableStation } from '../stations/days.js';

const $ = (id) => document.getElementById(id);
const FIRST_YEAR = 2016; // the historical-forecast API starts 2016-01-01

// Same month and day in `year`. Feb 29 becomes Feb 28 in a non-leap year.
function inYear(iso, year) {
  if (!iso) return null;
  const mmdd = iso.slice(5);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${mmdd === '02-29' && !leap ? '02-28' : mmdd}`;
}

export function replayInputs(group, year) {
  return { firstBloom: inYear(group.firstBloom, year), petalFall: inYear(group.petalFall, year) };
}

// "A", "A and B", "A, B and C"; more than 6 items shows the first 5 and "and N more".
function joinList(xs) {
  if (xs.length > 6) return `${xs.slice(0, 5).join(', ')} and ${xs.length - 5} more`;
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

// Newest year first: this year once July 1 has passed, else last year; down to 2016.
export function replayYears(today) {
  const y = Number(today.slice(0, 4));
  const top = today >= `${y}-07-01` ? y : y - 1;
  const years = [];
  for (let k = top; k >= FIRST_YEAR; k--) years.push(k);
  return years;
}

export function replaySummary(infections, year, groupName) {
  const n = infections.length;
  const head = `${year}, ${String(groupName).toLowerCase()}: ${n} infection day${n === 1 ? '' : 's'}`;
  if (!n) return `${head}.`;
  const days = joinList(infections.map((i) => formatShort(i.date)));
  const sym = infections.filter((i) => i.symptomsDate).map((i) => formatShort(i.symptomsDate));
  return `${head} (${days}).${sym.length ? ` Blossom blight would have shown around ${joinList(sym)}.` : ''}`;
}

// A row that looks the same but does nothing when tapped.
const staticRow = (day, i) => row(day, i)
  .replace('<button class="row" type="button"', '<div class="row"')
  .replace('</button>', '</div>')
  .replace('<span class="go" aria-hidden="true">›</span>', '');

// Weather dates for a replay: a day before first bloom to 30 days after petal fall, never past the forecast reach.
// With a usable green tip (see usableGreenTip) the range starts there instead.
export function replayRange(first, petal, today, green = null) {
  const gt = usableGreenTip({ greenTip: green, firstBloom: first });
  const dayBefore = addDays(first, -1);
  return { start: gt && gt < dayBefore ? gt : dayBefore, end: [addDays(petal, 30), addDays(today, 15)].sort()[0] };
}

const defaultFirst = (group, year) => `${year}-${group.crop === 'pear' ? '03-20' : '04-01'}`;

let run = 0;
let ready = false;

function fillDates(ctx) {
  const g = ctx.state.settings.groups.find((x) => x.id === $('rpGroup').value);
  const year = Number($('rpYear').value);
  if (!g) return;
  const inp = replayInputs(g, year);
  const first = inp.firstBloom ?? defaultFirst(g, year);
  $('rpFirst').value = first;
  $('rpPetal').value = inp.petalFall ?? addDays(first, 21);
  const gt = inYear(g.greenTip, year);
  $('rpGreen').value = gt && gt <= first && daysBetween(gt, first) <= GREEN_TIP_MAX_DAYS ? gt : '';
}

function fillPickers(ctx) {
  const s = ctx.state.settings;
  const years = replayYears(ctx.getToday());
  const prevY = $('rpYear').value;
  const prevG = $('rpGroup').value;
  $('rpYear').innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
  $('rpGroup').innerHTML = s.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
  const had = prevY && years.includes(Number(prevY)) && s.groups.some((g) => g.id === prevG);
  if (had) { $('rpYear').value = prevY; $('rpGroup').value = prevG; } else {
    $('rpGroup').value = s.groups.some((g) => g.id === s.selectedGroupId) ? s.selectedGroupId : s.groups[0].id;
    fillDates(ctx);
  }
}

async function go(ctx) {
  const my = ++run;
  const out = $('rpOut');
  const s = ctx.state.settings;
  const loc = s.location;
  if (!loc) {
    out.innerHTML = '<p class="msg">Set your spot in Setup first.</p><a class="btn main" href="#setup">Go to Setup</a>';
    return;
  }
  const g = s.groups.find((x) => x.id === $('rpGroup').value);
  const first = $('rpFirst').value;
  const petal = $('rpPetal').value;
  if (!g || !first || !petal) { out.innerHTML = '<p class="msg">Pick a first bloom and a petal fall date.</p>'; return; }
  if (petal < first) { out.innerHTML = '<p class="msg">Petal fall is before first bloom.</p>'; return; }
  const green = $('rpGreen').value || null;
  if (green && green > first) { out.innerHTML = '<p class="msg">Green tip is after first bloom.</p>'; return; }
  if (green && daysBetween(green, first) > GREEN_TIP_MAX_DAYS) { out.innerHTML = `<p class="msg">Green tip is more than ${GREEN_TIP_MAX_DAYS} days before first bloom.</p>`; return; }
  const today = todayIn(ctx.zone());
  const { start, end } = replayRange(first, petal, today, green);
  if (start > end) { out.innerHTML = "<p class=\"msg\">That bloom hasn't happened yet.</p>"; return; }
  out.innerHTML = '<p class="msg">Getting the weather…</p>';
  try {
    const w = await ctx.getWeather({ lat: loc.lat, lon: loc.lon, start, end, today });
    if (my !== run) return;
    // The station's days for that range, where it has them (cached on the device, or still kept by the vendor).
    const stn = s.station
      ? await ctx.getStation({ start, end }, today, (done, total) => {
        if (my === run) out.innerHTML = `<p class="msg">${esc(`Reading your station… ${done} of ${total}`)}</p>`;
      })
      : { days: null, note: null };
    if (my !== run) return;
    const station = usableStation(stn.days);
    const good = goodDayCount(stn.days);
    const group = { ...g, greenTip: green, firstBloom: first, petalFall: petal };
    const build = (st) => buildSeason({ weather: w.days, group, overrides: {}, today: addDays(end, 1), station: st });
    let season;
    try {
      season = build(station);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      season = build(undefined); // cannot happen without overrides, but never blank the page
    }
    const bloom = season.days.filter((d) => d.stage === 'bloom');
    out.innerHTML = `<p class="sum" role="status">${esc(replaySummary(season.infections, Number(first.slice(0, 4)), g.name))}</p>`
      + `<div class="watch" id="rpSymptoms">${symptomsHtml(season.symptoms, { today: addDays(end, 1), replay: true })}</div>`
      + (w.stale ? '<p class="note">These are saved numbers; the weather service could not be reached just now.</p>' : '')
      + stationNote(stn.note)
      + (station ? `<p class="note">Your station's readings are used for ${good} of these days.</p>` : '')
      + `<h3>Risk score that bloom</h3>${eipChart(season.series, { measured: Boolean(station) })}`
      + `<div class="legend" aria-hidden="true">${legend()}</div>`
      + `<ul class="rows">${bloom.map((d, i) => staticRow(d, i)).join('')}</ul>`;
  } catch (e) {
    if (my !== run) return;
    out.innerHTML = `<p class="msg">${esc(e?.name === 'WeatherError' && e.message ? e.message : "Couldn't get the weather just now")}.</p>`;
  }
}

// ctx: { state, getToday, zone, getWeather, getStation }
export function showSeason(ctx) {
  fillPickers(ctx);
  if (ready) return;
  ready = true;
  const changed = () => { run++; $('rpOut').innerHTML = ''; fillDates(ctx); };
  $('rpYear').addEventListener('change', changed);
  $('rpGroup').addEventListener('change', changed);
  $('rpForm').addEventListener('submit', (e) => { e.preventDefault(); go(ctx); });
}
