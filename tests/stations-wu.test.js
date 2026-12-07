import { test } from 'node:test';
import assert from 'node:assert/strict';
import wu from '../js/stations/wu.js';
import { getSource } from '../js/stations/index.js';
import { wuHourly } from './fixtures/stations/wu.js';

const creds = { stationId: 'KCASEBAS99', apiKey: 'k/ey' };
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const LA = 'America/Los_Angeles';
const D1 = Date.UTC(2026, 5, 10, 7) / 1000; // 2026-06-10 00:00 PDT
const D2 = D1 + 86400;

function rig(responses) {
  const urls = [];
  const progress = [];
  const sleeps = [];
  const q = [...responses];
  return {
    urls, progress, sleeps,
    deps: { fetchFn: async (u) => { urls.push(String(u)); const r = q.shift(); if (r instanceof Error) throw r; return r; }, sleep: async (ms) => { sleeps.push(ms); }, onProgress: (d, t) => progress.push([d, t]), timeZone: LA, now: Date.UTC(2026, 11, 7) },
  };
}

test('registry and fields', () => {
  assert.equal(getSource('wu'), wu);
  assert.equal(wu.untested, true);
  assert.deepEqual(wu.fields.map((f) => [f.key, f.secret]), [['stationId', false], ['apiKey', true]]);
});

test('listDevices returns the one station', async () => {
  const out = await wu.listDevices(creds, rig([]).deps);
  assert.deepEqual(out, [{ id: 'KCASEBAS99', label: 'KCASEBAS99' }]);
});

test('hourly history: one call per local day, URL, highs/lows, rain differences', async () => {
  const { urls, progress, deps } = rig([
    json(wuHourly(D1, [[50, 55, 45, 0], [52, 56, 48, 0.1], [53, 57, 49, 0.3]])),
    json(wuHourly(D2, [[51, 54, 47, 0.05], [50, 53, 46, 0.05]])),
  ]);
  const { readings } = await wu.fetchReadings(creds, { id: 'KCASEBAS99' }, D1 * 1000, (D2 + 3600) * 1000, deps);
  assert.equal(urls.length, 2);
  assert.equal(urls[0], 'https://api.weather.com/v2/pws/history/hourly?stationId=KCASEBAS99&format=json&units=e&date=20260610&apiKey=k%2Fey');
  assert.match(urls[1], /date=20260611/);
  assert.equal(readings.length, 5);
  assert.deepEqual(readings[1], { t: (D1 + 3600) * 1000, tempF: 52, tempHiF: 56, tempLoF: 48, rainIn: 0.1 });
  assert.deepEqual(readings.map((r) => r.rainIn), [0, 0.1, 0.2, 0.05, 0]);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
});

test('404 for a day means no data, skipped; 401 and 429 are errors', async () => {
  const a = rig([json({}, 404), json(wuHourly(D2, [[50, 51, 49, 0]]))]);
  const { readings } = await wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, (D2 + 60) * 1000, a.deps);
  assert.equal(readings.length, 1);
  await assert.rejects(wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, D1 * 1000 + 1, rig([json({}, 401)]).deps), { message: 'The keys were not accepted' });
  await assert.rejects(wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, D1 * 1000 + 1, rig([json({}, 429), json({}, 429)]).deps), { message: 'Too many requests; try again in a minute' });
  await assert.rejects(wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, D1 * 1000 + 1, rig([new TypeError('x')]).deps), { message: "Couldn't reach the station service" });
});

test('no precipTotal leaves rainIn unset', async () => {
  const { deps } = rig([json({ observations: [{ epoch: D1, imperial: { tempAvg: 50, tempHigh: 51, tempLow: 49, precipTotal: null } }] })]);
  const { readings } = await wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, D1 * 1000 + 1, deps);
  assert.equal('rainIn' in readings[0], false);
});

test('last 24 h uses the rapid observations endpoint', async () => {
  const now = Date.UTC(2026, 5, 10, 20);
  const body = { observations: [
    { epoch: now / 1000 - 600, imperial: { temp: 60, tempHigh: 61, tempLow: 59, precipTotal: 0.01 } },
    { epoch: now / 1000, imperial: { temp: 61, precipTotal: 0.03 } },
  ] };
  const { urls, deps } = rig([json(body)]);
  deps.now = now;
  const { readings } = await wu.fetchReadings(creds, { id: 'KCASEBAS99' }, now - 3600000, now, deps);
  assert.equal(urls.length, 1);
  assert.equal(urls[0], 'https://api.weather.com/v2/pws/observations/all/1day?stationId=KCASEBAS99&format=json&units=e&apiKey=k%2Fey');
  assert.deepEqual(readings.map((r) => r.rainIn), [0, 0.02]);
  assert.equal(readings[1].tempF, 61);
});

test('hourly calls are paced 2 s apart', async () => {
  const { sleeps, deps } = rig([json(wuHourly(D1, [[50, 51, 49, 0]])), json(wuHourly(D2, [[50, 51, 49, 0]])), json(wuHourly(D2 + 86400, [[50, 51, 49, 0]]))]);
  await wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, (D2 + 86400 + 60) * 1000, deps);
  assert.deepEqual(sleeps, [2000, 2000]);
});

test('429 waits 60 s and retries that day once', async () => {
  const { urls, sleeps, deps } = rig([json({}, 429), json(wuHourly(D1, [[50, 51, 49, 0]]))]);
  const { readings } = await wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, D1 * 1000 + 1, deps);
  assert.deepEqual(sleeps, [60000]);
  assert.equal(urls.length, 2);
  assert.equal(urls[0], urls[1]);
  assert.equal(readings.length, 1);
});

test('a second 429 fails with the rate message', async () => {
  const { sleeps, deps } = rig([json({}, 429), json({}, 429)]);
  await assert.rejects(wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, D1 * 1000 + 1, deps), { message: 'Too many requests; try again in a minute' });
  assert.deepEqual(sleeps, [60000]);
});

test('every day empty (wrong station ID) is an error', async () => {
  const { deps } = rig([json({}, 404), json({}, 404)]);
  await assert.rejects(wu.fetchReadings(creds, { id: 'x' }, D1 * 1000, (D2 + 60) * 1000, deps), { name: 'StationError', message: 'No data for that station ID' });
});
