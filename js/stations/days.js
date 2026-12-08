// Turns any station's readings into local-day summaries (see the plan, Task 3).
// Reading: { t: UTC ms, tempF: number|null, tempHiF?, tempLoF?, rainIn? (since previous reading; absent without a rain gauge), leafWet? (0-100) }.
import { roundHalfEven } from '../engine/heat.js';

export const GOOD_COVERAGE = 0.8;

// How many of a station's days are good enough to use (coverage at least GOOD_COVERAGE).
export function goodDayCount(days) {
  let n = 0;
  for (const d of days?.values() ?? []) if (d.coverage >= GOOD_COVERAGE) n += 1;
  return n;
}

// The station's days, or undefined when none is good enough: then the page runs on the weather service alone
// (no measured line, no "estimated" notes).
export const usableStation = (days) => (goodDayCount(days) > 0 ? days : undefined);

const MAX_GAP_MS = 2 * 3600000;
const HOUR_MS = 3600000;
const DAY_PARTS = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' };
const BASES = { dd40: 40, dd65: 65, dd55: 55 };
const CAP = 90;
const WET_AT = 50;

const formatters = new Map();
function formatterFor(timeZone) {
  if (!formatters.has(timeZone)) formatters.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, ...DAY_PARTS }));
  return formatters.get(timeZone);
}

function localParts(ms, timeZone) {
  const p = {};
  for (const { type, value } of formatterFor(timeZone).formatToParts(new Date(ms))) p[type] = Number(value);
  return p;
}

const pad = (n) => String(n).padStart(2, '0');

export function localDate(ms, timeZone) {
  const p = localParts(ms, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

// Offset of the zone from UTC at an instant, in ms.
function offsetAt(ms, timeZone) {
  const p = localParts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// UTC ms of local midnight at the start of YYYY-MM-DD in the zone.
export function localDayStart(iso, timeZone) {
  const [y, m, d] = iso.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let guess = wall - offsetAt(wall, timeZone);
  guess = wall - offsetAt(guess, timeZone);
  return guess;
}

// UTC ms of a wall-clock time (YYYY-MM-DD plus h:m:s) in the zone, DST-aware.
// Fall-back: the repeated hour resolves to its first occurrence (the earlier instant).
// Spring-forward: a time inside the skipped hour resolves forward by the gap (02:30 becomes 03:30).
export function localWallToUtc(iso, h, m, s, timeZone) {
  const [y, mo, d] = iso.split('-').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, m, s);
  const before = offsetAt(wall - 86400000, timeZone);
  const after = offsetAt(wall + 86400000, timeZone);
  const valid = [...new Set([before, after])].map((o) => wall - o).filter((t) => wall - t === offsetAt(t, timeZone));
  if (valid.length) return Math.min(...valid);
  return wall - before;
}

function nextDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

const usableTemp = (r) => (Number.isFinite(r.tempF) ? r.tempF : Number.isFinite(r.tempHiF) && Number.isFinite(r.tempLoF) ? (r.tempHiF + r.tempLoF) / 2 : null);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const num = (x) => (Number.isFinite(x) ? x : null);

// Degree-hours above a base (temperature capped at 90F) over a linear piece from (t0,T0) to (t1,T1).
const deg = (T, base) => Math.max(0, Math.min(T, CAP) - base);

export function toDays(readings, timeZone) {
  const sorted = [...readings].filter((r) => Number.isFinite(r.t)).sort((a, b) => a.t - b.t);
  const acc = new Map();
  const get = (date) => {
    if (!acc.has(date)) acc.set(date, { date, max: -Infinity, min: Infinity, rain: 0, hasRain: false, wetMs: 0, hasWet: false, intMs: 0, hourly: Array.from({ length: 24 }, () => []), dh: { dd40: 0, dd65: 0, dd55: 0 }, n: 0 });
    return acc.get(date);
  };
  const keys = sorted.map((r) => localDate(r.t, timeZone));

  sorted.forEach((r, i) => {
    const a = get(keys[i]);
    a.n += 1;
    const temp = usableTemp(r);
    // Clock-change days: the repeated hour is averaged into one slot, and the skipped hour stays null for the weather service.
    if (temp != null) a.hourly[localParts(r.t, timeZone).hour].push(temp);
    if (Number.isFinite(r.rainIn)) { a.rain += r.rainIn; a.hasRain = true; }
    const hi = num(r.tempHiF) ?? num(r.tempF);
    const lo = num(r.tempLoF) ?? num(r.tempF);
    if (hi != null) a.max = Math.max(a.max, hi);
    if (lo != null) a.min = Math.min(a.min, lo);
    if (Number.isFinite(r.leafWet)) a.hasWet = true;
  });

  // Integrate each interval of at most 2 h, splitting it at local midnight so each day gets its own share.
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1];
    const q = sorted[i];
    const span = q.t - p.t;
    if (span <= 0 || span > MAX_GAP_MS) continue;
    const Tp = usableTemp(p);
    const Tq = usableTemp(q);
    const wet = Number.isFinite(p.leafWet) && Number.isFinite(q.leafWet) && p.leafWet >= WET_AT && q.leafWet >= WET_AT;
    const at = (t) => (Tp == null || Tq == null ? null : Tp + ((Tq - Tp) * (t - p.t)) / span);
    const pieces = [];
    if (keys[i - 1] === keys[i]) pieces.push([keys[i], p.t, q.t]);
    else {
      const cut = localDayStart(keys[i], timeZone);
      pieces.push([keys[i - 1], p.t, cut], [keys[i], cut, q.t]);
    }
    for (const [date, t0, t1] of pieces) {
      if (t1 <= t0) continue;
      const a = get(date);
      if (wet) a.wetMs += t1 - t0;
      const T0 = at(t0);
      const T1 = at(t1);
      if (T0 == null || T1 == null) continue;
      a.intMs += t1 - t0;
      const hours = (t1 - t0) / HOUR_MS;
      for (const [k, base] of Object.entries(BASES)) a.dh[k] += ((deg(T0, base) + deg(T1, base)) / 2) * hours;
    }
  }

  const days = new Map();
  for (const a of acc.values()) {
    if (a.n === 0) continue;
    const dayMs = localDayStart(nextDate(a.date), timeZone) - localDayStart(a.date, timeZone);
    days.set(a.date, {
      date: a.date,
      max: Number.isFinite(a.max) ? a.max : null,
      min: Number.isFinite(a.min) ? a.min : null,
      // null without a rain gauge (no reading carried rainIn): the weather service's rain is used instead.
      rain: a.hasRain ? roundHalfEven(a.rain * 100) / 100 : null,
      dew: a.hasWet && a.wetMs >= HOUR_MS,
      coverage: Math.min(1, a.intMs / dayMs),
      heat: { dd40: roundHalfEven(a.dh.dd40 / 24), dd65: roundHalfEven(a.dh.dd65 / 24), dd55: roundHalfEven(a.dh.dd55 / 24) },
      n: a.n,
      // Mean usable temperature of each local hour (index = hour 0-23), null where nothing was read.
      hours: a.hourly.map((v) => (v.length ? mean(v) : null)),
    });
  }
  return days;
}
