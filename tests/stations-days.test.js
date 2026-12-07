import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toDays, GOOD_COVERAGE, goodDayCount, usableStation } from '../js/stations/days.js';
import { singleSine } from '../js/engine/heat.js';
import { STS_READINGS } from './fixtures/stations/sts-2026-03-30.js';

const LA = 'America/Los_Angeles';
const MIN5 = 5 * 60000;
const HOUR = 3600000;

// Readings every `step` ms from startMs to endMs inclusive.
function series(startMs, endMs, make, step = MIN5) {
  const out = [];
  for (let t = startMs; t <= endMs; t += step) out.push({ t, rainIn: 0, ...make(t) });
  return out;
}
// 2026-06-10 00:00 PDT (UTC-7)
const D0 = Date.UTC(2026, 5, 10, 7);

test('GOOD_COVERAGE is 0.8', () => assert.equal(GOOD_COVERAGE, 0.8));

test('constant 70F all day, 5-min readings', () => {
  const days = toDays(series(D0, D0 + 24 * HOUR, () => ({ tempF: 70 })), LA);
  const d = days.get('2026-06-10');
  assert.equal(d.date, '2026-06-10');
  assert.equal(d.max, 70);
  assert.equal(d.min, 70);
  assert.equal(d.heat.dd65, 5);
  assert.equal(d.heat.dd40, 30);
  assert.equal(d.heat.dd55, 15);
  assert.equal(d.coverage, 1);
  assert.equal(d.dew, false);
});

test('95F is capped at 90', () => {
  const d = toDays(series(D0, D0 + 24 * HOUR, () => ({ tempF: 95 })), LA).get('2026-06-10');
  assert.equal(d.heat.dd65, 25);
});

test('tempHiF and tempLoF drive max and min when present', () => {
  const d = toDays(series(D0, D0 + 6 * HOUR, () => ({ tempF: 60, tempHiF: 64, tempLoF: 55 }), HOUR), LA).get('2026-06-10');
  assert.equal(d.max, 64);
  assert.equal(d.min, 55);
});

test('a 3-hour gap lowers coverage and adds no heat', () => {
  const rs = [
    ...series(D0, D0 + 10 * HOUR, () => ({ tempF: 70 })),
    ...series(D0 + 13 * HOUR, D0 + 24 * HOUR, () => ({ tempF: 70 })),
  ];
  const d = toDays(rs, LA).get('2026-06-10');
  assert.ok(Math.abs(d.coverage - 21 / 24) < 1e-9, String(d.coverage));
  assert.equal(d.heat.dd65, 4); // 5 * 21/24 = 4.375
  assert.equal(d.heat.dd40, 26); // 30 * 21/24 = 26.25
});

test('DST spring-forward day in America/Los_Angeles (2027-03-14) is a complete 23-hour day', () => {
  const start = Date.UTC(2027, 2, 14, 8); // 00:00 PST
  const end = Date.UTC(2027, 2, 15, 7); // 00:00 PDT next day
  assert.equal(end - start, 23 * HOUR);
  const d = toDays(series(start, end, () => ({ tempF: 70 })), LA).get('2027-03-14');
  assert.equal(d.coverage, 1);
});

test('DST fall-back day is a complete 25-hour day', () => {
  const start = Date.UTC(2026, 10, 1, 7); // 00:00 PDT
  const end = Date.UTC(2026, 10, 2, 8); // 00:00 PST next day
  const d = toDays(series(start, end, () => ({ tempF: 70 })), LA).get('2026-11-01');
  assert.equal(d.coverage, 1);
});

test('readings split at local midnight, not UTC', () => {
  const rs = [
    { t: Date.UTC(2026, 5, 10, 6, 55), tempF: 50, rainIn: 0.01 }, // 23:55 PDT on 06-09
    { t: Date.UTC(2026, 5, 10, 7, 5), tempF: 80, rainIn: 0.02 }, // 00:05 PDT on 06-10
    { t: Date.UTC(2026, 5, 10, 8, 0), tempF: 82, rainIn: 0 },
  ];
  const days = toDays(rs, LA);
  assert.deepEqual([...days.keys()].sort(), ['2026-06-09', '2026-06-10']);
  assert.equal(days.get('2026-06-09').max, 50);
  assert.equal(days.get('2026-06-09').rain, 0.01);
  assert.equal(days.get('2026-06-10').min, 80);
  assert.equal(days.get('2026-06-10').rain, 0.02);
  assert.equal(days.get('2026-06-10').n, 2);
});

test('unsorted input is sorted first', () => {
  const rs = series(D0, D0 + 2 * HOUR, () => ({ tempF: 70 })).reverse();
  assert.equal(toDays(rs, LA).get('2026-06-10').n, 25);
});

test('leaf wetness 60% for 90 min is dew; for 30 min is not', () => {
  const mk = (wetMin) => toDays(series(D0, D0 + 4 * HOUR, (t) => ({ tempF: 60, leafWet: t - D0 <= wetMin * 60000 ? 60 : 10 })), LA).get('2026-06-10');
  assert.equal(mk(90).dew, true);
  assert.equal(mk(30).dew, false);
});

test('no leafWet values means no dew', () => {
  assert.equal(toDays(series(D0, D0 + 4 * HOUR, () => ({ tempF: 60 })), LA).get('2026-06-10').dew, false);
});

test('no rain gauge: rain is null, not 0', () => {
  const rs = [0, 1, 2].map((i) => ({ t: D0 + i * HOUR, tempF: 55 }));
  assert.equal(toDays(rs, LA).get('2026-06-10').rain, null);
  const some = [{ t: D0, tempF: 55 }, { t: D0 + HOUR, tempF: 55, rainIn: 0 }, { t: D0 + 2 * HOUR, tempF: 55, rainIn: Number.NaN }];
  assert.equal(toDays(some, LA).get('2026-06-10').rain, 0);
});

test('rain increments sum to the day', () => {
  const rs = [0.1, 0.05, 0.08].map((rainIn, i) => ({ t: D0 + i * HOUR, tempF: 55, rainIn }));
  assert.equal(toDays(rs, LA).get('2026-06-10').rain, 0.23);
});

test('empty input gives an empty map', () => assert.equal(toDays([], LA).size, 0));

test('real data: Santa Rosa STS, 2026-03-30 to 2026-04-01', () => {
  const days = toDays(STS_READINGS, LA);
  const bounds = {
    '2026-03-30': [Date.UTC(2026, 2, 30, 7), Date.UTC(2026, 2, 31, 7)],
    '2026-03-31': [Date.UTC(2026, 2, 31, 7), Date.UTC(2026, 3, 1, 7)],
  };
  for (const [date, [a, b]] of Object.entries(bounds)) {
    const temps = STS_READINGS.filter((r) => r.t >= a && r.t < b).map((r) => r.tempF);
    const d = days.get(date);
    assert.equal(d.max, Math.max(...temps));
    assert.equal(d.min, Math.min(...temps));
    assert.ok(d.coverage >= GOOD_COVERAGE, `coverage ${d.coverage}`);
    assert.ok(Number.isInteger(d.heat.dd40));
    assert.ok(Math.abs(d.heat.dd40 - singleSine(d.min, d.max, 40, 90)) <= 3, `${date} dd40 ${d.heat.dd40} vs sine ${singleSine(d.min, d.max, 40, 90)}`);
  }
});

test('goodDayCount and usableStation: only days with good coverage make a station usable', () => {
  const day = (coverage, n = 100) => ({ coverage, n });
  const weak = new Map([['2027-04-01', day(0.5)], ['2027-04-02', day(0, 0)]]);
  const good = new Map([['2027-04-01', day(0.5)], ['2027-04-02', day(0.8)], ['2027-04-03', day(1)]]);
  assert.equal(goodDayCount(weak), 0);
  assert.equal(usableStation(weak), undefined);
  assert.equal(goodDayCount(good), 2);
  assert.equal(usableStation(good), good);
  assert.equal(goodDayCount(null), 0);
  assert.equal(usableStation(undefined), undefined);
  assert.equal(usableStation(new Map()), undefined);
});
