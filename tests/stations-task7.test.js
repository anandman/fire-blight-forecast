import { test } from 'node:test';
import assert from 'node:assert/strict';
import tempest from '../js/stations/tempest.js';
import ecowitt from '../js/stations/ecowitt.js';
import netatmo from '../js/stations/netatmo.js';
import { SOURCES, getSource } from '../js/stations/index.js';
import { tempestStations, tempestObs, ecowittList, netatmoStations } from './fixtures/stations/task7.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const T0 = Date.UTC(2026, 5, 10, 7);

function rig(responses) {
  const calls = [];
  const sleeps = [];
  const q = [...responses];
  return {
    calls, sleeps,
    deps: { fetchFn: async (u, o) => { calls.push([String(u), o]); const r = q.shift(); if (r instanceof Error) throw r; return r; }, sleep: async (ms) => { sleeps.push(ms); }, timeZone: 'America/Los_Angeles', now: Date.UTC(2026, 11, 7) },
  };
}

test('registry order', () => {
  assert.deepEqual(SOURCES.map((s) => s.id), ['ambient', 'ecowitt', 'tempest', 'netatmo', 'wu', 'file']);
  for (const id of ['ecowitt', 'tempest', 'netatmo']) assert.equal(getSource(id).untested, true);
});

test('tempest lists ST devices only', async () => {
  const out = await tempest.listDevices({ token: 't' }, rig([json(tempestStations)]).deps);
  assert.deepEqual(out, [{ id: '22', label: 'Home', lat: 38.509, lon: -122.813 }]);
});

test('tempest: 12 days is 3 calls, converts C to F and mm to in, paced', async () => {
  const s = T0 / 1000;
  const { calls, sleeps, deps } = rig([
    json(tempestObs([[s, 10, 0], [s + 60, 20, 2.54]])), json(tempestObs([])), json({ obs: null }),
  ]);
  const { readings } = await tempest.fetchReadings({ token: 'tk' }, { id: '22' }, T0, T0 + 12 * 86400000 - 1000, deps);
  assert.equal(calls.length, 3);
  assert.match(calls[0][0], /observations\/device\/22\?time_start=\d+&time_end=\d+&token=tk$/);
  assert.deepEqual(sleeps, [1000, 1000]);
  assert.deepEqual(readings, [{ t: T0, tempF: 50, rainIn: 0 }, { t: T0 + 60000, tempF: 68, rainIn: 0.1 }]);
});

test('tempest: no rain value leaves rainIn unset; 401 maps to keys message; 429 retries after 60 s', async () => {
  const row = [Math.floor(T0 / 1000), 10, 0, 0, 0, 0, 0, 10, 50, 0, 0, 0, null];
  const a = rig([json({ obs: [row] })]);
  const { readings } = await tempest.fetchReadings({ token: 'k' }, { id: '22' }, T0, T0 + 1000, a.deps);
  assert.equal('rainIn' in readings[0], false);
  await assert.rejects(tempest.fetchReadings({ token: 'k' }, { id: '22' }, T0, T0 + 1000, rig([json({}, 401)]).deps), { message: 'The keys were not accepted' });
  const b = rig([json({}, 429), json(tempestObs([]))]);
  await tempest.fetchReadings({ token: 'k' }, { id: '22' }, T0, T0 + 1000, b.deps);
  assert.deepEqual(b.sleeps, [60000]);
});

const creds = { applicationKey: 'a', apiKey: 'b', mac: 'AA:BB' };
const day = (s) => ({
  outdoor: { temperature: { list: { [s]: '50.0', [s + 300]: '52.0' } } },
  rainfall: { daily: { list: { [s]: '0.1', [s + 300]: '0.15' } } },
  leaf_ch1: { leaf_wetness: { list: { [s]: '80', [s + 300]: '20' } } },
});

test('ecowitt: parameters, rain differencing, leaf wetness', async () => {
  const s = T0 / 1000;
  const { calls, deps } = rig([json(ecowittList(day(s)))]);
  const { readings } = await ecowitt.fetchReadings(creds, { id: 'AA:BB' }, T0, T0 + 3600000, deps);
  const u = new URL(calls[0][0]);
  assert.equal(u.origin + u.pathname, 'https://api.ecowitt.net/api/v3/device/history');
  const p = u.searchParams;
  assert.deepEqual([p.get('cycle_type'), p.get('call_back'), p.get('temp_unitid'), p.get('rainfall_unitid'), p.get('mac')], ['5min', 'outdoor,rainfall,leaf_ch1', '2', '13', 'AA:BB']);
  assert.equal(p.get('start_date'), '2026-06-10 00:00:00');
  assert.deepEqual(readings, [{ t: T0, tempF: 50, rainIn: 0, leafWet: 80 }, { t: T0 + 300000, tempF: 52, rainIn: 0.05, leafWet: 20 }]);
});

test('ecowitt: empty 5min data falls back to 30min for the same range', async () => {
  const s = T0 / 1000;
  const { calls, deps } = rig([json(ecowittList({})), json(ecowittList(day(s)))]);
  const { readings } = await ecowitt.fetchReadings(creds, { id: 'AA:BB' }, T0, T0 + 3600000, deps);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1][0]).searchParams.get('cycle_type'), '30min');
  assert.equal(new URL(calls[1][0]).searchParams.get('start_date'), new URL(calls[0][0]).searchParams.get('start_date'));
  assert.equal(readings.length, 2);
});

test('ecowitt: 401 and illegal-key code map to keys message; no rain section leaves rainIn unset', async () => {
  await assert.rejects(ecowitt.fetchReadings(creds, { id: 'x' }, T0, T0 + 1000, rig([json({}, 401)]).deps), { message: 'The keys were not accepted' });
  await assert.rejects(ecowitt.fetchReadings(creds, { id: 'x' }, T0, T0 + 1000, rig([json({ code: 40011, msg: 'Illegal Api_Key Parameter' })]).deps), { message: 'The keys were not accepted' });
  const s = T0 / 1000;
  const { readings } = await ecowitt.fetchReadings(creds, { id: 'x' }, T0, T0 + 1000, rig([json(ecowittList({ outdoor: { temperature: { list: { [s]: '50' } } } }))]).deps);
  assert.equal('rainIn' in readings[0], false);
});

const ncreds = { clientId: 'c', clientSecret: 's', refreshToken: 'old' };
const token = json({ access_token: 'acc', refresh_token: 'new', expires_in: 10800 });
const meas = (beg, step, vals) => json({ body: Object.fromEntries(vals.map((v, i) => [String(beg + i * step), [v]])), status: 'ok' });

test('netatmo: lists outdoor and rain modules; rotated token rides along', async () => {
  const { calls, deps } = rig([token, json(netatmoStations)]);
  const out = await netatmo.listDevices(ncreds, deps);
  assert.deepEqual(out[0], { id: '70:ee:50:00:00:01', label: 'Yard', outdoorId: '02:00:00:00:00:02', timezone: 'America/Los_Angeles', rainId: '05:00:00:00:00:03', lat: 38.509, lon: -122.813 });
  assert.equal(out.creds.refreshToken, 'new');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers['Content-Type'].startsWith('application/x-www-form-urlencoded'), true);
  assert.equal(calls[0][1].body, 'grant_type=refresh_token&refresh_token=old&client_id=c&client_secret=s');
});

const dev = { id: 'D', outdoorId: 'M1', rainId: 'M3' };

test('netatmo: merges temperature and rain by time, returns the new refresh token', async () => {
  const s = T0 / 1000;
  const { calls, sleeps, deps } = rig([token, meas(s, 300, [10, 20]), meas(s, 300, [0, 2.54])]);
  const { readings, creds } = await netatmo.fetchReadings(ncreds, dev, T0, T0 + 3600000, deps);
  assert.equal(creds.refreshToken, 'new');
  assert.deepEqual(readings, [{ t: T0, tempF: 50, rainIn: 0 }, { t: T0 + 300000, tempF: 68, rainIn: 0.1 }]);
  assert.match(calls[1][0], /module_id=M1&scale=max&type=Temperature/);
  assert.match(calls[2][0], /module_id=M3&scale=max&type=Rain/);
  assert.match(calls[1][0], /limit=1024/);
  assert.deepEqual(sleeps, [1000]);
});

test('netatmo: falls back to 30min when max is refused; pages past 1024 values', async () => {
  const s = T0 / 1000;
  const { calls, deps } = rig([token, json({}, 400), meas(s, 1800, [10]), meas(s, 1800, [0])]);
  const { readings } = await netatmo.fetchReadings(ncreds, dev, T0, T0 + 3600000, deps);
  assert.match(calls[2][0], /scale=30min&type=Temperature/);
  assert.match(calls[3][0], /module_id=M3&scale=30min&type=sum_rain/);
  assert.equal(readings.length, 1);
  const big = rig([token, meas(s, 300, Array(1024).fill(10)), meas(s + 1024 * 300, 300, [11])]);
  const r = await netatmo.fetchReadings(ncreds, { id: 'D', outdoorId: 'M1' }, T0, T0 + 5 * 86400000, big.deps);
  assert.equal(r.readings.length, 1025);
  assert.deepEqual(big.sleeps, [1000]);
  assert.equal('rainIn' in r.readings[0], false);
});

test('netatmo: rejected token and rejected access map to keys message', async () => {
  await assert.rejects(netatmo.fetchReadings(ncreds, dev, T0, T0 + 1000, rig([json({ error: 'invalid_grant' }, 400)]).deps), { message: 'The keys were not accepted' });
  await assert.rejects(netatmo.fetchReadings(ncreds, dev, T0, T0 + 1000, rig([token, json({}, 401)]).deps), { message: 'The keys were not accepted' });
});

test('netatmo: an unexpected body shape is a StationError, not a TypeError', async () => {
  for (const bad of [{ body: [{ beg_time: 1, step_time: 300, value: [[1]] }] }, {}, { body: null }]) {
    await assert.rejects(netatmo.fetchReadings(ncreds, dev, T0, T0 + 1000, rig([token, json(bad)]).deps), { name: 'StationError' });
  }
});

test('ecowitt: busy codes -1 and 45001 wait 60 s and retry once', async () => {
  for (const code of [-1, 45001]) {
    const s = T0 / 1000;
    const { sleeps, calls, deps } = rig([json({ code, msg: 'busy' }), json(ecowittList(day(s)))]);
    const { readings } = await ecowitt.fetchReadings(creds, { id: 'x' }, T0, T0 + 3600000, deps);
    assert.equal(calls.length, 2);
    assert.deepEqual(sleeps, [60000]);
    assert.equal(readings.length, 2);
  }
});

test('netatmo: an empty body (array or object) is a gap; other chunks and modules survive', async () => {
  const s = T0 / 1000;
  const { deps } = rig([token, meas(s, 300, Array(1024).fill(10)), json({ body: [] }), json({ body: {} })]);
  const { readings } = await netatmo.fetchReadings(ncreds, dev, T0, T0 + 5 * 86400000, deps);
  assert.equal(readings.length, 1024);
  assert.equal('rainIn' in readings[0], false);
  const rain = rig([token, meas(s, 300, [10]), json({ body: [] })]);
  const r = await netatmo.fetchReadings(ncreds, dev, T0, T0 + 3600000, rain.deps);
  assert.deepEqual(r.readings, [{ t: T0, tempF: 50 }]);
});
