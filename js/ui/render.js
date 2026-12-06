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
    + checks
    + (day.uc ? `<div class="uc">${esc(day.uc)}</div>` : '');
  return link
    ? `<a class="card" href="#day/${esc(day.date)}" style="${fill(k)}">${inner}</a>`
    : `<div class="card" style="${fill(k)}">${inner}</div>`;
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
