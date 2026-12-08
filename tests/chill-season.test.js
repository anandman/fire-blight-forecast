import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chillSeason, buildChill } from '../js/chill.js';
import { chill } from '../js/engine/chill.js';

test('chillSeason: during the season', () => {
  assert.deepEqual(chillSeason('2026-12-07'), { start: '2026-11-01', end: '2026-12-07', lastDay: '2027-02-28', finished: false });
});
test('chillSeason: after the season', () => {
  assert.deepEqual(chillSeason('2027-06-15'), { start: '2026-11-01', end: '2027-02-28', lastDay: '2027-02-28', finished: true });
});
test('chillSeason: January and February belong to the season that began the autumn before', () => {
  const s = chillSeason('2027-01-15');
  assert.equal(s.start, '2026-11-01');
  assert.equal(s.lastDay, '2027-02-28');
  assert.equal(s.end, '2027-01-15');
});
test('chillSeason: leap-year February, and the last day itself', () => {
  const s = chillSeason('2028-02-29');
  assert.equal(s.start, '2027-11-01');
  assert.equal(s.end, '2028-02-29');
  assert.equal(s.lastDay, '2028-02-29');
  assert.equal(s.finished, false);
  assert.equal(chillSeason('2028-03-01').finished, true);
});
test('chillSeason: the start day itself, and a day before it', () => {
  const s = chillSeason('2026-11-01');
  assert.equal(s.start, '2026-11-01');
  assert.equal(s.end, '2026-11-01');
  assert.equal(chillSeason('2026-10-31').start, '2025-11-01');
});
test('chillSeason: custom start', () => {
  const s = chillSeason('2026-12-07', '10-15');
  assert.equal(s.start, '2026-10-15');
  assert.equal(s.lastDay, '2027-02-28');
  assert.equal(chillSeason('2026-10-14', '10-15').start, '2025-10-15');
  // a start in January/February: that same year's February
  const j = chillSeason('2027-01-20', '01-10');
  assert.equal(j.start, '2027-01-10');
  assert.equal(j.lastDay, '2027-02-28');
});

const hoursOf = (date, n, temp) => Array.from({ length: n }, (_, i) => ({ t: `${date}T${String(i).padStart(2, '0')}:00`, temp: typeof temp === 'function' ? temp(i) : temp }));
const season = { start: '2026-11-01', end: '2026-11-03', lastDay: '2027-02-28', finished: false };
const stationDay = (date, hours) => ({ date, hours, coverage: 1, n: 100 });

test('buildChill: service only matches running chill() over the series', () => {
  const hours = [...hoursOf('2026-11-01', 24, (i) => 40 + i), ...hoursOf('2026-11-02', 24, 45), ...hoursOf('2026-11-03', 24, 50)];
  const r = buildChill({ hours, station: undefined, season, through: '2026-11-03T23:00' });
  const exp = chill(hours.map((h) => h.temp));
  assert.equal(r.totals.portions, exp.portions.at(-1));
  assert.equal(r.totals.hours, exp.hours.at(-1));
  assert.equal(r.totals.utah, exp.utah.at(-1));
  assert.equal(r.daily.length, 3);
  assert.deepEqual(r.daily.map((d) => d.date), ['2026-11-01', '2026-11-02', '2026-11-03']);
  assert.equal(r.daily[0].portions, exp.portions[23]);
  assert.equal(r.daily[1].hours, exp.hours[47]);
  assert.equal(r.stationDays, 0);
  assert.equal(r.serviceDays, 3);
});

test('buildChill: station hours win, per-hour fallback to the service', () => {
  const hours = [...hoursOf('2026-11-01', 24, 60), ...hoursOf('2026-11-02', 24, 60)];
  const sh = Array.from({ length: 24 }, (_, i) => (i < 12 ? 40 : null));
  const station = new Map([['2026-11-01', stationDay('2026-11-01', sh)], ['2026-11-02', stationDay('2026-11-02', Array(24).fill(NaN))]]);
  const r = buildChill({ hours, station, season: { ...season, end: '2026-11-02' }, through: '2026-11-02T23:00' });
  const merged = [...Array(12).fill(40), ...Array(12).fill(60), ...Array(24).fill(60)];
  const exp = chill(merged);
  assert.equal(r.totals.portions, exp.portions.at(-1));
  assert.equal(r.totals.utah, exp.utah.at(-1));
  assert.equal(r.stationDays, 1); // 12 station hours counts; 0 does not
  assert.equal(r.serviceDays, 1);
});

test('buildChill: 11 station hours is not a station day', () => {
  const hours = hoursOf('2026-11-01', 24, 60);
  const sh = Array.from({ length: 24 }, (_, i) => (i < 11 ? 40 : null));
  const r = buildChill({ hours, station: new Map([['2026-11-01', stationDay('2026-11-01', sh)]]), season: { ...season, end: '2026-11-01' }, through: '2026-11-01T23:00' });
  assert.equal(r.stationDays, 0);
  assert.equal(r.serviceDays, 1);
});

test('buildChill: station days without hours (older cache) fall back to the service', () => {
  const hours = hoursOf('2026-11-01', 24, 40);
  const r = buildChill({ hours, station: new Map([['2026-11-01', { date: '2026-11-01', coverage: 1, n: 5 }]]), season: { ...season, end: '2026-11-01' }, through: '2026-11-01T23:00' });
  assert.equal(r.totals.utah, 24);
  assert.equal(r.stationDays, 0);
});

test('buildChill: hours after through are dropped; dates with no hours are left out', () => {
  const hours = [...hoursOf('2026-11-01', 24, 40), ...hoursOf('2026-11-02', 24, 40), ...hoursOf('2026-11-03', 24, 40)];
  const r = buildChill({ hours, station: undefined, season, through: '2026-11-02T05:00' });
  assert.equal(r.totals.hours, 24 + 6);
  assert.deepEqual(r.daily.map((d) => d.date), ['2026-11-01', '2026-11-02']);
  assert.equal(r.daily[1].hours, 30);
  assert.equal(r.stationDays + r.serviceDays, r.daily.length);
});

test('buildChill: the season end caps the series', () => {
  const hours = [...hoursOf('2026-11-01', 24, 40), ...hoursOf('2026-11-02', 24, 40)];
  const r = buildChill({ hours, station: undefined, season: { ...season, end: '2026-11-01' }, through: '2026-11-02T23:00' });
  assert.equal(r.totals.hours, 24);
  assert.equal(r.daily.length, 1);
});

test('buildChill: every hour null gives zeros, never NaN', () => {
  const hours = hoursOf('2026-11-01', 24, null);
  const r = buildChill({ hours, station: undefined, season: { ...season, end: '2026-11-01' }, through: '2026-11-01T23:00' });
  for (const v of Object.values(r.totals)) assert.ok(Number.isFinite(v));
  for (const d of r.daily) for (const k of ['portions', 'hours', 'utah']) assert.ok(Number.isFinite(d[k]));
  assert.deepEqual(r.totals, { portions: 0, hours: 0, utah: 0 });
  const none = buildChill({ hours: [], station: undefined, season, through: '2026-10-31T23:00' });
  assert.deepEqual(none.totals, { portions: 0, hours: 0, utah: 0 });
  assert.deepEqual(none.daily, []);
  assert.equal(r.daily.length, 1);
});

test('chillSeason: a start day the month lacks is clamped to real dates', () => {
  const s = chillSeason('2027-03-05', '02-29');
  assert.equal(s.start, '2027-02-28');
  assert.ok(s.start <= s.end);
  assert.equal(s.end, '2027-02-28');
  const t = chillSeason('2027-02-28', '02-29');
  assert.equal(t.start, '2027-02-28');
  assert.ok(t.start <= t.end);
  const u = chillSeason('2026-12-07', '09-31');
  assert.equal(u.start, '2026-09-30');
});
