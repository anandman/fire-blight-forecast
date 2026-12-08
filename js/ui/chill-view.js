// The Chill view: chill portions since the winter's start date, with last winter alongside. Settings change only
// the start date. Station days are read after the weather-service numbers are already on screen.
import { addDays, daysBetween, formatShort } from '../dates.js';
import { chillSeason, buildChill } from '../chill.js';
import { usableStation } from '../stations/days.js';
import { esc, stationNote } from './render.js';

const $ = (id) => document.getElementById(id);
const FAIL = "Couldn't get the weather just now";
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const START_MONTHS = [8, 9, 10, 11, 12]; // the store only keeps a start from August to December

const p1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const whole = (x) => String(Math.round(x));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Days in a start month (August to December), else 0.
export const startDays = (month) => (START_MONTHS.includes(Number(month)) ? DAYS_IN[Number(month) - 1] : 0);

// 'MM-DD' for a real day from August to December, else null.
export function parseStart(month, day) {
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(m) || !Number.isInteger(d) || d < 1 || d > startDays(m)) return null;
  return `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// The current local hour in `zone`, as 'YYYY-MM-DDTHH:00'.
export function throughHour(now, zone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:00`;
}

// The winter before `season` (same start date a year earlier).
export function previousSeason(season, startMD) {
  return chillSeason(addDays(season.start, -1), startMD);
}

/**
 * The view's sentences. result: buildChill's output for this winter; last: buildChill's output for the winter
 * before, or none. opts.station: true when the member has a station set.
 */
export function chillSummary(result, season, { last = null, station = false } = {}) {
  const t = result.totals;
  const start = formatShort(season.start);
  const headline = season.finished
    ? `Chill portions last winter (${start} to ${formatShort(season.lastDay)}): ${p1(t.portions)}`
    : `Chill portions since ${start}: ${p1(t.portions)}`;
  const units = `Chill hours (32 to 45°F): ${whole(t.hours)} · Utah units: ${whole(t.utah)}`;
  const n = result.stationDays + result.serviceDays;
  const source = station
    ? `Your station supplied ${result.stationDays} of ${n} days; the weather service the rest.`
    : "From the weather service's hourly temperatures for your spot.";
  let compare = '';
  if (last && last.daily?.length) {
    const parts = [];
    if (!season.finished) {
      const at = last.daily[daysBetween(season.start, season.end)];
      if (at && isNum(at.portions)) parts.push(`Last winter by this date: ${p1(at.portions)}.`);
    }
    const total = last.totals?.portions;
    if (isNum(total)) parts.push((season.finished ? `The winter before, total: ${p1(total)}.` : `Last winter's total: ${p1(total)}.`));
    if (parts.length) parts.push(season.finished ? 'The winter before comes from the weather service only.' : 'Last winter comes from the weather service only.');
    compare = parts.join(' ');
  }
  return { headline, units, source, compare };
}

// ---- chart (same inline-SVG style as the risk score chart: x in percent, y in pixels) ----
const H = 220;
const TOP = 16;
const BASE = 186;
const DATE_Y = 210;
const LEFT = 3;
const SPAN = 94;
const FONT = 15;
const r1 = (x) => Math.round(x * 10) / 10;

const swatch = (inner) => `<svg viewBox="0 0 28 16" width="28" height="16" aria-hidden="true">${inner}</svg>`;

function path(list, xp, y, cls, dash) {
  let d = '';
  list.forEach((p, i) => { if (isNum(p.portions)) d += `${d ? 'L' : 'M'}${r1(xp(i) * 10)},${r1(y(p.portions))}`; });
  return d ? `<path class="${cls}" d="${d}"${dash ? ` stroke-dasharray="${dash}"` : ''} vector-effect="non-scaling-stroke"/>` : '';
}

function peakOf(list) {
  let best = null;
  for (const p of list) if (isNum(p.portions) && (!best || p.portions > best.portions)) best = p;
  return best;
}

/**
 * thisWinter, lastWinter: buildChill's `daily` lists. x is days since each winter's start date; y is chill portions.
 * labels: names for the solid and the dashed line.
 */
export function chillChart(thisWinter, lastWinter, { labels = ['This winter', 'Last winter'] } = {}) {
  const mine = Array.isArray(thisWinter) ? thisWinter : [];
  const prev = Array.isArray(lastWinter) ? lastWinter : [];
  if (!mine.length) return '<p class="note">No chill days yet.</p>';
  const n = Math.max(mine.length, prev.length);
  const top = Math.max(10, ...mine.concat(prev).map((p) => (isNum(p.portions) ? p.portions : 0))) * 1.1;
  const y = (v) => BASE - (v / top) * (BASE - TOP);
  const xp = (i) => (n > 1 ? LEFT + (SPAN * i) / (n - 1) : 50);
  const lines = `<svg x="0" y="0" width="100%" height="${H}" viewBox="0 0 1000 ${H}" preserveAspectRatio="none" overflow="visible">`
    + path(prev, xp, y, 'prev', '7 5') + path(mine, xp, y, 'std') + '</svg>';
  // A one-day series has no line to see: mark the point.
  const dot = (list, cls) => (list.length === 1 && isNum(list[0].portions)
    ? `<circle class="${cls}" cx="${r1(xp(0))}%" cy="${r1(y(list[0].portions))}" r="5"/>` : '');
  const dots = dot(prev, 'dotprev') + dot(mine, 'dot');
  const first = mine[0].date;
  const lastLabel = formatShort(addDays(first, n - 1));
  const axis = n > 1
    ? `<text class="lbl" x="0" y="${DATE_Y}">${esc(formatShort(first))}</text><text class="lbl" x="100%" y="${DATE_Y}" text-anchor="end">${esc(lastLabel)}</text>`
    : `<text class="lbl" x="50%" y="${DATE_Y}" text-anchor="middle">${esc(formatShort(first))}</text>`;
  const topLabel = `<text class="lbl" x="2" y="${TOP - 2}">${esc(`${whole(top)} portions`)}</text><text class="lbl" x="2" y="${BASE - 5}">0</text>`;
  const svg = `<svg class="plot" role="img" width="100%" height="${H}" font-size="${FONT}" overflow="hidden">`
    + '<title>Chill portions for each day of the winter</title>'
    + `<line class="axis" x1="0" x2="100%" y1="${BASE}" y2="${BASE}"/>`
    + lines + dots + topLabel + axis + '</svg>';

  const bits = [`Chill portions each day, ${formatShort(first)} to ${formatShort(mine[mine.length - 1].date)}.`];
  const pk = peakOf(mine);
  if (pk) bits.push(`${labels[0]} reaches ${p1(pk.portions)} on ${formatShort(pk.date)}.`);
  const pp = peakOf(prev);
  if (pp) bits.push(`${labels[1]} reaches ${p1(pp.portions)} on ${formatShort(pp.date)}.`);
  const key = [[swatch('<line class="std" x1="1" y1="8" x2="27" y2="8"/>'), labels[0]]]
    .concat(prev.length ? [[swatch('<line class="prev" x1="1" y1="8" x2="27" y2="8" stroke-dasharray="6 4"/>'), `${labels[1]} (dashed)`]] : []);
  return `<figure class="chart">${svg}<p class="sr">${esc(bits.join(' '))}</p>`
    + `<ul class="key">${key.map(([s, t]) => `<li>${s}<span>${esc(t)}</span></li>`).join('')}</ul></figure>`;
}

// ---- the view ----
let run = 0;
let ready = false;
let current = null;

const explain = '<p>Chill is the cold a tree needs over winter before it will bloom well in spring.</p>'
  + '<p>Chill portions lead because they cope better with warm winter days than chill hours do.</p>'
  + "<p>This page doesn't know each variety's need.</p>";

function fillControl(settings) {
  const [m, d] = settings.chill.start.split('-').map(Number);
  $('chMonth').innerHTML = START_MONTHS.map((k) => `<option value="${k}">${MONTHS[k - 1]}</option>`).join('');
  $('chMonth').value = String(m);
  fillDays(m, d);
}

function fillDays(month, day) {
  const n = startDays(month);
  $('chDay').innerHTML = Array.from({ length: n }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  $('chDay').value = String(Math.min(day, n));
}

function onStartChange(e) {
  const ctx = current;
  const s = ctx.state.settings;
  if (e.target.id === 'chMonth') fillDays($('chMonth').value, Number($('chDay').value)); // days follow the month
  const next = parseStart($('chMonth').value, $('chDay').value);
  if (!next) {
    fillControl(s);
    $('chStartNote').textContent = `That isn't a date a chill winter can start on. The start stays ${formatShort(`2027-${s.chill.start}`)}.`;
    return;
  }
  $('chStartNote').textContent = '';
  if (next === s.chill.start) return;
  s.chill.start = next;
  ctx.save();
  showChill(ctx);
}

async function buildFor(ctx, loc, season) {
  const w = await ctx.getHourly({ lat: loc.lat, lon: loc.lon, start: season.start, end: season.end });
  return { w, build: (st) => buildChill({ hours: w.hours, station: st, season, through: throughHour(new Date(), ctx.zone()) }) };
}

// ctx: { state, getToday, zone, getHourly, getStation, save }
export async function showChill(ctx) {
  const my = ++run;
  current = ctx;
  const s = ctx.state.settings;
  const out = $('chOut');
  fillControl(s);
  if (!ready) {
    ready = true;
    $('chMonth').addEventListener('change', onStartChange);
    $('chDay').addEventListener('change', onStartChange);
    $('chForm').addEventListener('submit', (e) => e.preventDefault());
  }
  const loc = s.location;
  if (!loc) {
    out.innerHTML = '<p class="msg">Set your spot in Setup first.</p><a class="btn main" href="#setup">Go to Setup</a>';
    return;
  }
  const today = ctx.getToday();
  const season = chillSeason(today, s.chill.start);
  const prev = previousSeason(season, s.chill.start);
  out.innerHTML = '<p class="msg">Getting the weather…</p>';
  let cur;
  let lastRes = null;
  try {
    const [c, l] = await Promise.all([
      buildFor(ctx, loc, season),
      buildFor(ctx, loc, prev).then((b) => b.build(undefined)).catch(() => null), // last winter is optional
    ]);
    cur = c;
    lastRes = l;
  } catch (e) {
    if (my !== run) return;
    out.innerHTML = `<p class="msg">${esc(e?.name === 'WeatherError' && e.message ? e.message : FAIL)}.</p>`;
    return;
  }
  if (my !== run) return;

  const hasStation = Boolean(s.station);
  const draw = (result, stn, progress) => {
    const sum = chillSummary(result, season, { last: lastRes, station: hasStation });
    const labels = season.finished ? ['That winter', 'The winter before'] : ['This winter', 'Last winter'];
    out.innerHTML = `<p class="big">${esc(sum.headline)}</p>`
      + `<p>${esc(sum.units)}</p>`
      + (cur.w.stale ? '<p class="note">These are saved numbers; the weather service could not be reached just now.</p>' : '')
      + `<p class="note">${esc(sum.source)}</p>`
      + `<p class="note" id="chProgress">${esc(progress || '')}</p>`
      + (stn ? stationNote(stn.note) : '')
      + chillChart(result.daily, lastRes?.daily, { labels })
      + (sum.compare ? `<p>${esc(sum.compare)}</p>` : '')
      + explain;
    if (!progress) $('chProgress').hidden = true;
  };
  const fromService = cur.build(undefined);
  draw(fromService, null, hasStation ? 'Reading your station…' : '');
  if (!hasStation) return;

  const cb = (done, total) => {
    const el = $('chProgress');
    if (my === run && el) el.textContent = `Reading your station… ${done} of ${total}`;
  };
  ctx.state.onStationProgress = cb;
  let stn;
  try {
    stn = await ctx.getStation({ start: season.start, end: season.end }, today);
  } finally {
    if (ctx.state.onStationProgress === cb) ctx.state.onStationProgress = null; // never clear another view's callback
  }
  if (my !== run) return;
  let result = fromService;
  try {
    const st = usableStation(stn.days);
    if (st) result = cur.build(st);
  } catch { /* keep the weather-service numbers */ }
  draw(result, stn, '');
}

// Called when the route leaves Chill: a run still loading must not draw or touch shared state.
export function leaveChill() {
  run++;
}
