// Pure HTML-string builders for the page. Every piece of interpolated text goes through esc().
import { addDays, formatDay, formatShort } from '../dates.js';
import { MET, NOT_MET } from '../season.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const DASHED = '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="3 4"/>';

// Each rating: word, colour variable, text colour on that fill, and a shape (never colour alone).
// none = bloom is over; na = no rating (no weather yet, or bloom not started).
export const RISK = {
  none: { w: 'No blossoms', c: '--none', on: '#161412', i: DASHED },
  na: { w: 'No rating', c: '--none', on: '#161412', i: DASHED },
  low: { w: 'Low', c: '--low', on: '#161412', i: '<circle cx="12" cy="12" r="9" fill="currentColor"/>' },
  mod: { w: 'Moderate', c: '--mod', on: '#161412', i: '<path d="M12 3 22 20H2Z" fill="currentColor"/>' },
  high: { w: 'High', c: '--high', on: '#ffffff', i: '<path d="M12 2 22 12 12 22 2 12Z" fill="currentColor"/>' },
  inf: { w: 'Infection', c: '--inf', on: '#ffffff', i: '<path d="M12 1.5l2.6 6.2 6.7.6-5.1 4.4 1.6 6.6L12 15.7l-5.8 3.6 1.6-6.6-5.1-4.4 6.7-.6Z" fill="currentColor"/>' },
};

const ico = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${RISK[k].i}</svg>`;
const fill = (k) => `--r:var(${RISK[k].c});--on:${RISK[k].on}`;
const rateWord = (k) => (['none', 'na', 'low'].includes(k) ? RISK[k].w : `${RISK[k].w} risk`);

function dayLabel(day) {
  if (day.isToday) return `Today, ${formatDay(day.date)}`;
  if (day.isForecast) return `${formatDay(day.date)} · forecast`;
  return formatDay(day.date);
}

// The spray marker (the chart uses the same triangle).
const SPRAY_ICO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16L12 19Z" fill="currentColor"/></svg>';
const sprayWord = (s) => (s.planned ? `Planned spray ${s.efficacy}%` : `Sprayed ${s.efficacy}%`);

// Today's (or any day's) card. link: false for the day view, where the card is not a button.
export function card(day, { label, link = true } = {}) {
  const k = RISK[day.risk] ? day.risk : 'none';
  const checks = day.checks
    ? `<ul class="checks">${day.checks.map((ok, i) =>
      `<li class="${ok ? 'yes' : 'no'}"><span class="mk">${ok ? '✓' : '✕'}</span>${esc(ok ? MET[i] : NOT_MET[i])}</li>`).join('')}</ul>`
    : '';
  const inner = `<div class="day">${esc(label ?? dayLabel(day))}</div>`
    + `<div class="rate">${ico(k)}<span>${esc(rateWord(k))}</span></div>`
    + (day.cond ? `<p class="cond">${esc(day.cond)}</p>` : '')
    + (day.spray ? `<p class="spr">${SPRAY_ICO}${esc(sprayWord(day.spray))}</p>` : '')
    + checks
    + (day.uc ? `<div class="uc">${esc(day.uc)}</div>` : '');
  return link
    ? `<a class="card" href="#day/${esc(day.date)}" style="${fill(k)}">${inner}</a>`
    : `<div class="card" style="${fill(k)}">${inner}</div>`;
}

// The Day view's reasons: one line per check (tick or cross), then any further line (the spray line) in its
// own box. Outside bloom there are no checks, so every line goes in the box.
export function reasonsHtml(day) {
  if (!day.reasons) return '';
  const n = day.checks ? Math.min(day.checks.length, day.reasons.length) : 0;
  const checked = day.reasons.slice(0, n).map((txt, i) => {
    const ok = day.checks[i];
    return `<li class="${ok ? 'yes' : 'no'}"><span class="mk" aria-hidden="true">${ok ? '✓' : '✕'}</span><span>${esc(txt)}</span></li>`;
  }).join('');
  const rest = day.reasons.slice(n).map((txt) => `<p class="msg spray">${SPRAY_ICO}<span>${esc(txt)}</span></p>`).join('');
  return (checked ? `<ul class="help">${checked}</ul>` : '') + rest;
}

const SOURCE = { station: 'your station', service: 'the weather service', you: 'you' };
export const sourceLine = (day) => `Numbers from: ${SOURCE[day.source] ?? SOURCE.service}`;

// The measured run, shown only in the day detail and on the chart. Only when there is a number to show.
export function measuredLine(day) {
  if (typeof day.eipMeasured !== 'number') return '';
  if (day.measured === 'measured') {
    return `Measured from your station: EIP ${day.eipMeasured} (${RISK[day.riskMeasured]?.w ?? 'No rating'})`;
  }
  if (day.measured === 'estimated') {
    const own = day.weather?.own;
    // The season model drops the station's heat when the member corrected the high or low.
    if (own?.max || own?.min) {
      return `Measured line: estimated for this day because you corrected its high or low, from the standard daily curve: EIP ${day.eipMeasured}`;
    }
    const why = day.isForecast ? 'a forecast day' : 'no full day of station readings';
    return `Measured line: estimated for this day (${why}), from the standard daily curve: EIP ${day.eipMeasured}`;
  }
  return '';
}

// A line about the weather station under Today: setup not finished (gentle), or the station couldn't be read.
export function stationNote(note) {
  if (note?.kind === 'setup') {
    return '<p class="note">Your weather station isn\'t set up yet: <a href="#setup">finish it in Setup</a>. Until then the page uses the weather service.</p>';
  }
  if (note?.kind === 'clash') {
    return '<p class="msg stn">Using the weather service: a day you corrected has a low above your station\'s high<small>Check the days you corrected.</small></p>';
  }
  if (note?.kind === 'error') {
    return `<p class="msg stn">Couldn't reach your station; using the weather service for those days<small>${esc(note.message)}</small></p>`;
  }
  return '';
}

export function chip(risk) {
  const k = RISK[risk] ? risk : 'none';
  return `<span class="chip" style="${fill(k)}">${ico(k)}</span>`;
}

// One line under "Next days": weekday, chip, rating word and the main reason.
export function row(day, i) {
  const k = RISK[day.risk] ? day.risk : 'none';
  const why = day.cond || (day.reasons ? day.reasons[2] : '');
  const [wd, ...rest] = formatDay(day.date).split(' ');
  return `<li><button class="row" type="button" data-i="${esc(i)}" data-date="${esc(day.date)}">`
    + `<span class="d">${esc(wd)}<small>${esc(rest.join(' '))}</small></span>${chip(k)}`
    + `<span><span class="w">${esc(RISK[k].w)}</span><span class="why">${esc(why)}</span></span>`
    + '<span class="go" aria-hidden="true">›</span></button></li>';
}

export function legend() {
  return ['low', 'mod', 'high', 'inf'].map((k) => `<span>${chip(k)}${esc(RISK[k].w)}</span>`).join('');
}

// A group's name inside a sentence ("your apples"): the built-in names in lower case, a member's own name as typed.
export const groupWord = (name) => (['Apples', 'Pears'].includes(name) ? name.toLowerCase() : String(name ?? ''));

// Header line: where the trees are and which bloom group is shown.
export function whereLine(location, group) {
  if (!location) return 'Set your spot in Setup';
  return `${esc(location.label)} · your ${esc(String(group?.name ?? '').toLowerCase())}`;
}

const LOOK_LINES = 3;
const LOOK_KEEP_DAYS = 7; // a symptom date stays listed this many days after it passes
const forecastNote = (inf) => (inf.isForecast ? ' (if the forecast holds)' : '');
const lookFor = (inf, lastDataDate) => (inf.symptomsDate
  ? `Look for blossom blight around ${formatShort(inf.symptomsDate)}`
  : `Look for blossom blight after ${formatShort(lastDataDate)}`);

// The Day view's line under an infection day's card. Plain text: the caller escapes it.
export function symptomLine(inf, lastDataDate) {
  return `${lookFor(inf, lastDataDate)}${forecastNote(inf)}`;
}

// "Apr 3", "Apr 3 and Apr 4", "Apr 3, Apr 4 and Apr 5".
const dateList = (dates) => {
  const d = dates.map(formatShort);
  return d.length === 1 ? d[0] : `${d.slice(0, -1).join(', ')} and ${d[d.length - 1]}`;
};

// What to look for and when: one line per look-for date (infections that share it, observed or
// forecast, are merged), for symptom dates ahead, at most 7 days past, or not known yet; soonest
// first, at most three lines. lastDataDate falls back to today when unknown.
export function watch(infections, today, lastDataDate) {
  const after = lastDataDate ?? today;
  const cutoff = addDays(today, -LOOK_KEEP_DAYS);
  const last = '9999-12-31'; // unknown dates are after the last weather day, so they sort last
  const list = (infections ?? [])
    .filter((inf) => !inf.symptomsDate || inf.symptomsDate >= cutoff)
    .sort((a, b) => (a.symptomsDate ?? last).localeCompare(b.symptomsDate ?? last) || a.date.localeCompare(b.date));
  const groups = new Map(); // in sorted order: soonest look-for date first, observed before forecast within it
  for (const inf of list) {
    const key = `${inf.symptomsDate ?? last}|${inf.isForecast ? 1 : 0}`;
    if (!groups.has(key)) groups.set(key, { first: inf, dates: [] });
    groups.get(key).dates.push(inf.date);
  }
  const merged = [...groups.values()];
  if (merged.length === 0) return '';
  const more = merged.length - LOOK_LINES;
  const text = ({ first, dates }) => `${lookFor(first, after)} (from the ${dateList(dates)} `
    + `infection${dates.length > 1 ? 's' : ''}${first.isForecast ? ', if the forecast holds' : ''})`;
  return '<ul class="look">'
    + merged.slice(0, LOOK_LINES).map((g) => `<li>${esc(text(g))}</li>`).join('')
    + '</ul>'
    + (more > 0 ? `<p class="more">${esc(`And ${more} more.`)}</p>` : '')
    + '<p class="tip">Wilting, browning blossom clusters.</p>';
}

// Canker and shoot blight timing. `symptoms` is season.symptoms (or null without a usable green tip).
// replay: the season is over, so say "would have shown" and never "if the forecast holds".
export function symptomsHtml(symptoms, { today, replay = false } = {}) {
  const head = '<h3>Canker and shoot blight</h3>';
  if (!symptoms) {
    return `${head}<p>${replay
      ? 'Enter a green tip date to see canker and shoot blight timing.'
      : 'Add a green tip date in Setup to see when canker blight and shoot blight are likely to show.'}</p>`
      + (replay ? '' : '<p><a class="btn" href="#setup">Go to Setup</a></p>');
  }
  const { greenTip, through, canker, shoot, station } = symptoms;
  const D = (x) => formatShort(x);
  const dated = (x) => `${D(x)}${!replay && x > today ? ' (if the forecast holds)' : ''}`;
  const by = replay ? ` by ${D(through)}` : '';
  const lines = [];
  if (canker.date) {
    lines.push(replay
      ? `Canker blight would have shown around ${D(canker.date)}.`
      : `Look for canker blight around ${dated(canker.date)}: shoots wilting next to old cankers, the tip turning yellow to orange first.`);
  } else if (canker.marginDate && (replay || canker.marginDate <= today)) {
    lines.push(`Old cankers became active around ${dated(canker.marginDate)}. Canker blight on nearby shoots: ${canker.pct ?? 0}% of the way${by}.`);
  } else {
    lines.push(`Old cankers: ${canker.pct ?? 0}% of the warmth they need to become active again${by} (counted from green tip, ${D(greenTip)}).${canker.marginDate ? ` Expected around ${dated(canker.marginDate)}.` : ''}`);
  }
  if (shoot.date) {
    lines.push(replay
      ? `The first shoot blight would have shown around ${D(shoot.date)}.`
      : `Look for the first shoot blight around ${dated(shoot.date)}: shoot tips that wilt and bend over like a shepherd's crook.`);
  } else if (shoot.fromDate && shoot.pct !== null && (replay || shoot.fromDate <= today)) {
    lines.push(`Shoot blight: ${shoot.pct}% of the way to the first symptoms${by} (counting since ${D(shoot.fromDate)}).`);
  } else {
    lines.push('Shoot blight: not counting yet. It starts after the first blossom or canker blight symptoms, once the insects that spread it are out.');
  }
  if (station && (station.cankerDate !== canker.date || station.shootDate !== shoot.date)) {
    const d = (x) => (x ? dated(x) : 'not yet');
    lines.push(`From your station's readings: canker blight ${d(station.cankerDate)}, shoot blight ${d(station.shootDate)}.`);
  }
  return head + lines.map((t) => `<p>${esc(t)}</p>`).join('')
    + `<p class="tip">${esc("These are the standard model's CMS, CBS and SBS counts. Shoot blight timing assumes leafhoppers carry it.")}</p>`;
}
