// Netatmo end to end: Setup's device pick and the settings round trip must keep what fetchReadings needs,
// and a rotated refresh token must be handed back even when a later call fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import netatmo from '../js/stations/netatmo.js';
import { loadSettings, saveSettings } from '../js/store.js';
import { deviceToSave, testKeys } from '../js/ui/station-setup.js';
import { loadStationDays, sameStation } from '../js/stations/load.js';
import { netatmoStations } from './fixtures/stations/task7.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const T0 = Date.UTC(2026, 5, 10, 7);
const ncreds = { clientId: 'c', clientSecret: 's', refreshToken: 'old' };
const token = (rt = 'new') => json({ access_token: 'acc', refresh_token: rt, expires_in: 10800 });

function rig(responses) {
  const urls = [];
  const q = [...responses];
  return {
    urls,
    deps: { fetchFn: async (u) => { urls.push(String(u)); const r = q.shift(); if (r instanceof Error) throw r; return r; }, sleep: async () => {}, timeZone: 'America/Los_Angeles', now: Date.UTC(2026, 11, 7) },
  };
}

function memory() {
  const data = new Map();
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) };
}

test('netatmo: listDevices -> pick -> save -> reload -> fetchReadings asks the outdoor and rain modules', async () => {
  const listed = rig([token(), json(netatmoStations)]);
  const list = await netatmo.listDevices(ncreds, listed.deps);
  const device = deviceToSave(list[0]);
  assert.equal('creds' in device, false);
  const store = memory();
  saveSettings({ version: 1, location: null, groups: [], selectedGroupId: 'apples', overrides: {}, station: { source: 'netatmo', creds: list.creds, device } }, store);
  const st = loadSettings(store).station;
  assert.equal(st.device.outdoorId, '02:00:00:00:00:02');
  assert.equal(st.device.rainId, '05:00:00:00:00:03');
  assert.equal(st.device.timezone, 'America/Los_Angeles');

  const s = T0 / 1000;
  const read = rig([token('newer'), json({ body: { [s]: [10] } }), json({ body: { [s]: [0] } })]);
  const { readings } = await netatmo.fetchReadings(st.creds, st.device, T0, T0 + 3600000, read.deps);
  assert.match(read.urls[1], /module_id=02%3A00%3A00%3A00%3A00%3A02&scale=max&type=Temperature/);
  assert.match(read.urls[2], /module_id=05%3A00%3A00%3A00%3A00%3A03&scale=max&type=Rain/);
  assert.equal(readings.length, 1);
});

test('deviceToSave copies the source fields but not creds; drops a half pair of coordinates', () => {
  assert.deepEqual(deviceToSave({ id: 'a', label: 'A', outdoorId: 'M1', lat: 1, lon: 'x', creds: { refreshToken: 'r' } }), { id: 'a', label: 'A', outdoorId: 'M1' });
  assert.deepEqual(deviceToSave({ id: 'a', label: 'A', lat: 1, lon: 2 }), { id: 'a', label: 'A', lat: 1, lon: 2 });
});

test('store keeps only the whitelisted extra device fields, and only as strings (timezone must be real)', () => {
  const store = memory();
  const device = { id: 'a', label: 'A', outdoorId: 'M1', rainId: 7, timezone: 'Mars/Olympus', evil: 'x' };
  saveSettings({ version: 1, groups: [], overrides: {}, station: { source: 'netatmo', creds: {}, device } }, store);
  assert.deepEqual(loadSettings(store).station.device, { id: 'a', label: 'A', outdoorId: 'M1' });
});

test('netatmo: a failure after the refresh still hands back the rotated token', async () => {
  const s = T0 / 1000;
  const dev = { id: 'D', outdoorId: 'M1', rainId: 'M3' };
  // Temperature read fails outright (StationError from getJson)
  let e = await netatmo.fetchReadings(ncreds, dev, T0, T0 + 1000, rig([token('rot'), json({}, 401)]).deps).catch((x) => x);
  assert.equal(e.name, 'StationError');
  assert.equal(e.message, 'The keys were not accepted');
  assert.equal(e.creds.refreshToken, 'rot');
  // Network failure on the rain module
  e = await netatmo.fetchReadings(ncreds, dev, T0, T0 + 1000, rig([token('rot'), json({ body: { [s]: [10] } }), new TypeError('net')]).deps).catch((x) => x);
  assert.equal(e.name, 'StationError');
  assert.equal(e.creds.refreshToken, 'rot');
  // listDevices: getstationsdata fails
  e = await netatmo.listDevices(ncreds, rig([token('rot'), json({}, 500)]).deps).catch((x) => x);
  assert.equal(e.name, 'StationError');
  assert.equal(e.message, "Couldn't reach the station service");
  assert.equal(e.creds.refreshToken, 'rot');
  // listDevices: a body that is not what we expect (non-StationError inside) is wrapped and carries the token
  e = await netatmo.listDevices(ncreds, rig([token('rot'), json({ body: { devices: [null] } })]).deps).catch((x) => x);
  assert.equal(e.name, 'StationError');
  assert.equal(e.creds.refreshToken, 'rot');
  // The refresh itself failing has no new token to hand back
  e = await netatmo.listDevices(ncreds, rig([json({}, 500)]).deps).catch((x) => x);
  assert.equal(e.creds, undefined);
});

test('netatmo: HTTP 400 from the token refresh is a keys problem', async () => {
  const e = await netatmo.listDevices(ncreds, rig([json({ error: 'invalid_grant' }, 400)]).deps).catch((x) => x);
  assert.equal(e.message, 'The keys were not accepted');
});

test('Test connection path: the rotated token comes back from testKeys on failure and on success', async () => {
  const fail = await testKeys(netatmo, ncreds, rig([token('rot'), json({}, 500)]).deps);
  assert.deepEqual(fail.devices, []);
  assert.equal(fail.error, "Couldn't reach the station service");
  assert.equal(fail.creds.refreshToken, 'rot');
  const ok = await testKeys(netatmo, ncreds, rig([token('rot2'), json(netatmoStations)]).deps);
  assert.equal(ok.error, null);
  assert.equal(ok.devices.length, 1);
  assert.equal(ok.creds.refreshToken, 'rot2');
  const plain = await testKeys({ listDevices: async () => { throw new TypeError('x'); } }, {}, {});
  assert.deepEqual(plain, { devices: [], creds: null, error: "Couldn't reach the station service" });
});

test('read path: the loader saves the rotated token from a failed read', async () => {
  const saved = [];
  const store = memory();
  const out = await loadStationDays(
    { station: { source: 'netatmo', creds: ncreds, device: { id: 'D', label: 'Yard', outdoorId: 'M1' } }, start: '2026-06-08', end: '2026-06-09', today: '2026-06-10', timeZone: 'America/Los_Angeles' },
    { storage: store, ...rig([token('rot'), json({}, 500)]).deps, saveCreds: (c) => saved.push(c), now: Date.UTC(2026, 5, 10, 20) },
  );
  assert.equal(out.error, "Couldn't reach the station service");
  assert.deepEqual(saved.map((c) => c.refreshToken), ['rot']);
});

test('sameStation: the rotated token is kept when Setup replaced the station object but not the station', () => {
  const a = { source: 'netatmo', creds: { refreshToken: 'x' }, device: { id: 'D', label: 'Yard' } };
  assert.equal(sameStation(a, { ...a, creds: { refreshToken: 'y' }, device: { ...a.device } }), true);
  assert.equal(sameStation(a, { ...a, device: { id: 'E', label: 'Other' } }), false);
  assert.equal(sameStation(a, { ...a, source: 'ambient' }), false);
  assert.equal(sameStation(a, { ...a, device: null }), false);
  assert.equal(sameStation(a, null), false);
});
