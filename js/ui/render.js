// Pure HTML-string builders for the page. Every piece of interpolated text goes through esc().
import { formatDay, formatShort } from '../dates.js';
import { MET, NOT_MET } from '../season.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// Each rating: word, colour variable, text colour on that fill, and a shape (never colour alone).
export const RISK = {
  none: { w: 'No blossoms', c: '--none', on: '#161412', i: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="3 4"/>' },
  low: { w: 'Low', c: '--low', on: '#161412', i: '<circle cx="12" cy="12" r="9" fill="currentColor"/>' },
  mod: { w: 'Moderate', c: '--mod', on: '#161412', i: '<path d="M12 3 22 20H2Z" fill="currentColor"/>' },
  high: { w: 'High', c: '--high', on: '#ffffff', i: '<path d="M12 2 22 12 12 22 2 12Z" fill="currentColor"/>' },
  inf: { w: 'Infection', c: '--inf', on: '#ffffff', i: '<path d="M12 1.5l2.6 6.2 6.7.6-5.1 4.4 1.6 6.6L12 15.7l-5.8 3.6 1.6-6.6-5.1-4.4 6.7-.6Z" fill="currentColor"/>' },
};

const ico = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${RISK[k].i}</svg>`;
const fill = (k) => `--r:var(${RISK[k].c});--on:${RISK[k].on}`;
const rateWord = (k) => (k === 'none' || k === 'low' ? RISK[k].w : `${RISK[k].w} risk`);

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

// What to look for, from the latest infection. lastDataDate falls back to today when unknown.
export function watch(infections, today, lastDataDate) {
  if (!infections || infections.length === 0) return '';
  const inf = infections[infections.length - 1];
  const from = `From the ${esc(formatShort(inf.date))} infection${inf.isForecast ? ' (if the forecast holds)' : ''}`;
  if (inf.symptomsDate) {
    return `<b>Look for blossom blight around ${esc(formatShort(inf.symptomsDate))}</b><br>${from}. Wilting, browning blossom clusters.`;
  }
  return `<b>Look for blossom blight after ${esc(formatShort(lastDataDate ?? today))}</b><br>${from}; check back for a date.`;
}
