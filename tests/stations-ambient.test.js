import { test } from 'node:test';
import assert from 'node:assert/strict';
import ambient from '../js/stations/ambient.js';
import { getSource, SOURCES, StationError } from '../js/stations/index.js';
import { AMBIENT_DEVICES, AMBIENT_MIDNIGHT } from './fixtures/stations/ambient.js';

const MIN5 = 300000;
const creds = { apiKey: 'a/b+c', applicationKey: 'app key' };
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

function rig(responses) {
  const urls = [];
  const sleeps = [];
  const progress = [];
  const q = [...responses];
  return {
    urls, sleeps, progress,
    deps: {
      fetchFn: async (url) => { urls.push(String(url)); const r = q.shift(); if (r instanceof Error) throw r; return r; },
      sleep: async (ms) => { sleeps.push(ms); },
      onProgress: (d, t) => progress.push([d, t]),
    },
  };
}

test('registry', () => {
  assert.equal(getSource('ambient'), ambient);
  assert.ok(SOURCES.includes(ambient));
  assert.equal(getSource('nope'), undefined);
  assert.ok(new StationError('x') instanceof Error);
  assert.equal(ambient.untested, true);
  assert.deepEqual(ambient.fields.map((f) => f.key), ['apiKey', 'applicationKey']);
  assert.ok(ambient.fields.every((f) => f.secret === true));
});

test('listDevices: URL encodes keys, maps mac/name/coords', async () => {
  const { urls, deps } = rig([json(AMBIENT_DEVICES)]);
  const out = await ambient.listDevices(creds, deps);
  assert.equal(urls[0], 'https://rt.ambientweather.net/v1/devices?apiKey=a%2Fb%2Bc&applicationKey=app%20key');
  assert.deepEqual(out, [{ id: 'AA:BB:CC:DD:EE:FF', label: 'Back orchard', lat: 38.4021, lon: -122.8239 }]);
});

test('listDevices: missing coords leave lat/lon undefined', async () => {
  const { deps } = rig([json([{ macAddress: 'M', info: { name: 'x' } }])]);
  const [d] = await ambient.listDevices(creds, deps);
  assert.equal(d.lat, undefined);
});

test('errors: 401, 429, network', async () => {
  await assert.rejects(ambient.listDevices(creds, rig([json({}, 401)]).deps), { name: 'StationError', message: 'The keys were not accepted' });
  await assert.rejects(ambient.listDevices(creds, rig([json({}, 429)]).deps), { message: 'Too many requests; try again in a minute' });
  await assert.rejects(ambient.listDevices(creds, rig([new TypeError('x')]).deps), { message: "Couldn't reach the station service" });
  await assert.rejects(ambient.listDevices(creds, rig([json({}, 500)]).deps), { message: "Couldn't reach the station service" });
});

test('fetchReadings: rain reset at midnight, leaf wetness, ascending', async () => {
  const { urls, deps } = rig([json(AMBIENT_MIDNIGHT), json([])]);
  const t0 = 1781000000000;
  const { readings } = await ambient.fetchReadings(creds, { id: 'AA:BB' }, t0, t0 + 3 * MIN5, deps);
  assert.deepEqual(readings.map((r) => r.t), [0, 1, 2, 3].map((i) => t0 + i * MIN5));
  assert.deepEqual(readings.map((r) => r.rainIn), [0, 0, 0.02, 0]);
  assert.deepEqual(readings.map((r) => r.leafWet), [0, 10, 70, 80]);
  assert.equal(readings[0].tempF, 53);
  assert.equal(urls[0], `https://rt.ambientweather.net/v1/devices/AA%3ABB?apiKey=a%2Fb%2Bc&applicationKey=app%20key&endDate=${t0 + 3 * MIN5}&limit=288`);
});

test('fetchReadings: rain reset keeps new value (drop to nonzero)', async () => {
  const t0 = 1781000000000;
  const page = [
    { dateutc: t0 + MIN5, tempf: 50, dailyrainin: 0.05 },
    { dateutc: t0, tempf: 50, dailyrainin: 0.4 },
  ];
  const { deps } = rig([json(page), json([])]);
  const { readings } = await ambient.fetchReadings(creds, { id: 'M' }, t0, t0 + MIN5, deps);
  assert.deepEqual(readings.map((r) => r.rainIn), [0, 0.05]);
});

test('fetchReadings: no rain gauge or leaf sensor leaves fields unset', async () => {
  const t0 = 1781000000000;
  const { deps } = rig([json([{ dateutc: t0, tempf: 50 }]), json([])]);
  const { readings } = await ambient.fetchReadings(creds, { id: 'M' }, t0, t0, deps);
  assert.equal(readings[0].rainIn, undefined);
  assert.equal(readings[0].leafWet, undefined);
  assert.equal('rainIn' in readings[0], false);
});

test('fetchReadings: pages back until startMs, sleeps 1 s between calls only', async () => {
  const t0 = 1781000000000;
  const mk = (newest, n) => Array.from({ length: n }, (_, i) => ({ dateutc: newest - i * MIN5, tempf: 60, dailyrainin: 0 }));
  const end = t0 + 700 * MIN5;
  const p1 = mk(end, 288);
  const p2 = mk(end - 288 * MIN5, 288);
  const p3 = mk(end - 576 * MIN5, 125);
  const { urls, sleeps, progress, deps } = rig([json(p1), json(p2), json(p3)]);
  const { readings } = await ambient.fetchReadings(creds, { id: 'M' }, t0, end, deps);
  assert.equal(urls.length, 3);
  assert.deepEqual(sleeps, [1000, 1000]);
  assert.match(urls[1], new RegExp(`endDate=${end - 287 * MIN5 - 1}&`));
  assert.equal(readings.length, 701);
  assert.equal(readings[0].t, t0);
  assert.equal(progress.length, 3);
  assert.deepEqual(progress[2][0], 3);
});

test('fetchReadings: drops readings outside the range', async () => {
  const t0 = 1781000000000;
  const page = [{ dateutc: t0 + 2 * MIN5, tempf: 1 }, { dateutc: t0 + MIN5, tempf: 2 }, { dateutc: t0 - MIN5, tempf: 3 }];
  const { deps } = rig([json(page)]);
  const { readings } = await ambient.fetchReadings(creds, { id: 'M' }, t0, t0 + MIN5, deps);
  assert.deepEqual(readings.map((r) => r.tempF), [2]);
});
