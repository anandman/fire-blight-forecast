// "Test connection" for Weather Underground and Ecowitt makes one real call, so a wrong key or ID is caught in Setup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import wu from '../js/stations/wu.js';
import ecowitt from '../js/stations/ecowitt.js';
import { wuCurrent } from './fixtures/stations/wu.js';
import { ecowittInfo } from './fixtures/stations/ecowitt.js';

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => { if (status === 204) throw new SyntaxError('no body'); return body; } });

function rig(responses) {
  const urls = [];
  const sleeps = [];
  const q = [...responses];
  return {
    urls, sleeps,
    deps: { fetchFn: async (u) => { urls.push(String(u)); const r = q.shift(); if (r instanceof Error) throw r; return r; }, sleep: async (ms) => { sleeps.push(ms); }, timeZone: 'America/Los_Angeles', now: Date.UTC(2026, 5, 10, 19) },
  };
}

const wcreds = { stationId: 'KXXTEST12', apiKey: 'k/ey' };

test('wu: listDevices asks current conditions once and takes label and place from the observation', async () => {
  const { urls, deps } = rig([json(wuCurrent())]);
  const out = await wu.listDevices(wcreds, deps);
  assert.deepEqual(urls, ['https://api.weather.com/v2/pws/observations/current?stationId=KXXTEST12&format=json&units=e&apiKey=k%2Fey']);
  assert.deepEqual(out, [{ id: 'KXXTEST12', label: 'Test Hill (KXXTEST12)', lat: 38.509, lon: -122.813 }]);
});

test('wu: listDevices without neighborhood or coordinates falls back to the ID', async () => {
  const body = wuCurrent({ neighborhood: '', lat: null, lon: null });
  const out = await wu.listDevices(wcreds, rig([json(body)]).deps);
  assert.deepEqual(out, [{ id: 'KXXTEST12', label: 'KXXTEST12' }]);
});

test('wu: listDevices maps 401/403 to keys, 204 or no observations to no data, network to reach', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(wu.listDevices(wcreds, rig([json({}, status)]).deps), { name: 'StationError', message: 'The keys were not accepted' });
  }
  await assert.rejects(wu.listDevices(wcreds, rig([json(null, 204)]).deps), { name: 'StationError', message: 'No data for that station ID' });
  await assert.rejects(wu.listDevices(wcreds, rig([json({ observations: [] })]).deps), { name: 'StationError', message: 'No data for that station ID' });
  await assert.rejects(wu.listDevices(wcreds, rig([new TypeError('net')]).deps), { name: 'StationError', message: "Couldn't reach the station service" });
});

test('wu: listDevices waits a minute and retries once on 429', async () => {
  const { sleeps, deps } = rig([json({}, 429), json(wuCurrent())]);
  const out = await wu.listDevices(wcreds, deps);
  assert.equal(out.length, 1);
  assert.deepEqual(sleeps, [60000]);
});

const ecreds = { applicationKey: 'a/p', apiKey: 'b', mac: 'AA:BB' };

test('ecowitt: listDevices asks device info once and takes name and place from it', async () => {
  const { urls, deps } = rig([json(ecowittInfo())]);
  const out = await ecowitt.listDevices(ecreds, deps);
  assert.deepEqual(urls, ['https://api.ecowitt.net/api/v3/device/info?application_key=a%2Fp&api_key=b&mac=AA%3ABB']);
  assert.deepEqual(out, [{ id: 'AA:BB', label: 'Test station', lat: 38.509, lon: -122.813 }]);
});

test('ecowitt: listDevices accepts string coordinates and falls back to the MAC for a missing name', async () => {
  const body = ecowittInfo({ name: '', latitude: '38.5', longitude: '-122.8' });
  assert.deepEqual(await ecowitt.listDevices(ecreds, rig([json(body)]).deps), [{ id: 'AA:BB', label: 'AA:BB', lat: 38.5, lon: -122.8 }]);
  const bare = { code: 0, msg: 'success', data: {} };
  assert.deepEqual(await ecowitt.listDevices(ecreds, rig([json(bare)]).deps), [{ id: 'AA:BB', label: 'AA:BB' }]);
});

test('ecowitt: listDevices maps key codes to keys, other codes to the vendor message, and HTTP failures', async () => {
  for (const code of [40010, 40011, 40012]) {
    await assert.rejects(ecowitt.listDevices(ecreds, rig([json({ code, msg: 'Illegal' })]).deps), { name: 'StationError', message: 'The keys were not accepted' });
  }
  await assert.rejects(ecowitt.listDevices(ecreds, rig([json({ code: 40000, msg: 'The device does not exist' })]).deps), { name: 'StationError', message: 'The device does not exist' });
  await assert.rejects(ecowitt.listDevices(ecreds, rig([json({ code: 40000 })]).deps), { name: 'StationError', message: "Couldn't reach the station service" });
  await assert.rejects(ecowitt.listDevices(ecreds, rig([json(null)]).deps), { name: 'StationError', message: "Couldn't reach the station service" });
  await assert.rejects(ecowitt.listDevices(ecreds, rig([json({}, 401)]).deps), { name: 'StationError', message: 'The keys were not accepted' });
  await assert.rejects(ecowitt.listDevices(ecreds, rig([new TypeError('net')]).deps), { name: 'StationError', message: "Couldn't reach the station service" });
});

test('ecowitt: listDevices waits a minute on a busy code and retries once', async () => {
  const { sleeps, urls, deps } = rig([json({ code: 45001, msg: 'busy' }), json(ecowittInfo())]);
  const out = await ecowitt.listDevices(ecreds, deps);
  assert.equal(urls.length, 2);
  assert.deepEqual(sleeps, [60000]);
  assert.equal(out.length, 1);
});
