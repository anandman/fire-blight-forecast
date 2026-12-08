import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chillSummary, chillChart, parseStart, startDays, START_MONTHS, throughHour, previousSeason } from '../js/ui/chill-view.js';

const daily = (start, n, f = (i) => i * 0.5) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(...start.split('-').map((x, k) => (k === 1 ? Number(x) - 1 : Number(x))), 0));
  d.setUTCDate(d.getUTCDate() + i);
  return { date: d.toISOString().slice(0, 10), portions: f(i), hours: i * 10, utah: i * 7 };
});
const result = (over = {}) => ({
  totals: { portions: 41.26, hours: 612.4, utah: 805.6 }, daily: daily('2026-11-01', 5), stationDays: 3, serviceDays: 2, ...over,
});
const season = { start: '2026-11-01', end: '2026-11-05', lastDay: '2027-02-28', finished: false };
const count = (s, re) => (s.match(re) || []).length;

test('chillSummary: headline, units, source with a station', () => {
  const s = chillSummary(result(), season, { station: true });
  assert.equal(s.headline, 'Chill portions since Nov 1: 41.3');
  assert.equal(s.units, 'Chill hours (32 to 45°F): 612 · Utah units: 806');
  assert.equal(s.source, 'Your station supplied 3 of 5 days; the weather service the rest.');
});

test('chillSummary: no station gives the weather service line', () => {
  assert.equal(chillSummary(result(), season, { station: false }).source,
    "From the weather service's hourly temperatures for your spot.");
});

test('chillSummary: finished winter uses the last winter wording and drops the by-this-date sentence', () => {
  const fin = { start: '2026-11-01', end: '2027-02-28', lastDay: '2027-02-28', finished: true };
  const last = result({ totals: { portions: 70, hours: 1, utah: 1 }, daily: daily('2025-11-01', 120, (i) => i) });
  const s = chillSummary(result(), fin, { last });
  assert.equal(s.headline, 'Chill portions last winter (Nov 1 to Feb 28): 41.3');
  assert.ok(!s.compare.includes('by this date'));
  assert.ok(s.compare.includes('The winter before, total: 70.0.'), s.compare);
});

test('chillSummary: last winter by this date uses the same number of days since the start', () => {
  const last = result({ totals: { portions: 70.04, hours: 1, utah: 1 }, daily: daily('2025-11-01', 120, (i) => i) });
  const s = chillSummary(result(), season, { last });
  assert.ok(s.compare.startsWith('Last winter by this date: 4.0.'), s.compare); // season.end is day 4
  assert.ok(s.compare.includes("Last winter's total: 70.0."));
  assert.ok(/weather service/.test(s.compare));
});

test('chillSummary: no last winter, no comparison sentences', () => {
  assert.equal(chillSummary(result(), season, {}).compare, '');
});

test('chillChart: both lines when last winter is given, one without', () => {
  const mine = daily('2026-11-01', 30);
  const both = chillChart(mine, daily('2025-11-01', 120));
  assert.equal(count(both, /<path\b/g), 2);
  assert.match(both, /<path class="prev"[^>]*stroke-dasharray/);
  assert.match(both, /<path class="std"/);
  assert.equal(count(chillChart(mine, null), /<path\b/g), 1);
  assert.equal(count(chillChart(mine, []), /<path\b/g), 1);
});

test('chillChart: text summary for screen readers, empty series', () => {
  const html = chillChart(daily('2026-11-01', 30), daily('2025-11-01', 120));
  assert.match(html, /<p class="sr">[^<]*Nov 1[^<]*<\/p>/);
  assert.match(chillChart([], null), /No chill days yet/);
  assert.match(chillChart(undefined, undefined), /No chill days yet/);
});

test('chillChart: one day does not divide by zero', () => {
  const html = chillChart(daily('2026-11-01', 1), null);
  assert.ok(!html.includes('NaN'));
});

test('parseStart: real days from August to December only', () => {
  assert.equal(parseStart('11', '1'), '11-01');
  assert.equal(parseStart(10, 15), '10-15');
  assert.equal(parseStart(8, 1), '08-01');
  assert.equal(parseStart(12, 31), '12-31');
  assert.equal(parseStart(7, 31), null);
  assert.equal(parseStart(1, 1), null);
  assert.equal(parseStart(2, 29), null);
  assert.equal(parseStart(9, 31), null);
  assert.equal(parseStart(11, 31), null);
  assert.equal(parseStart(13, 1), null);
  assert.equal(parseStart('', ''), null);
});

test('startDays: August to December with their lengths', () => {
  assert.deepEqual(START_MONTHS, [8, 9, 10, 11, 12]);
  assert.deepEqual(START_MONTHS.map(startDays), [31, 30, 31, 30, 31]);
  assert.equal(startDays(3), 0);
});

test('chillChart: a one-day series draws a visible dot', () => {
  const one = chillChart(daily('2026-11-01', 1), null);
  assert.equal(count(one, /<circle class="dot"/g), 1);
  const dayOne = chillChart(daily('2026-11-01', 1), daily('2025-11-01', 120));
  assert.equal(count(dayOne, /<circle class="dot"/g), 1);
  assert.equal(count(chillChart(daily('2026-11-01', 5), null), /<circle/g), 0);
});

test('throughHour: local hour in the zone', () => {
  const now = new Date('2027-04-13T19:05:00Z');
  assert.equal(throughHour(now, 'America/Los_Angeles'), '2027-04-13T12:00');
  assert.equal(throughHour(new Date('2027-04-13T07:30:00Z'), 'America/Los_Angeles'), '2027-04-13T00:00');
  assert.equal(throughHour(new Date('2027-04-13T07:30:00Z'), 'UTC'), '2027-04-13T07:00');
});

test('previousSeason: the winter before this season', () => {
  const p = previousSeason({ start: '2026-11-01' }, '11-01');
  assert.equal(p.start, '2025-11-01');
  assert.equal(p.lastDay, '2026-02-28');
});
