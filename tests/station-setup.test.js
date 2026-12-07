import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stationWarning, stationDistance, distanceKm, clearStationCache } from '../js/ui/station-setup.js';

const loc = { lat: 38.4, lon: -122.8 };

test('distanceKm is zero for the same point and about 111 km per degree of latitude', () => {
  assert.equal(distanceKm(loc, loc), 0);
  assert.ok(Math.abs(distanceKm({ lat: 38, lon: -122 }, { lat: 39, lon: -122 }) - 111.2) < 0.5);
});

test('stationWarning is null within 2 km, when coordinates are missing, or with no device', () => {
  assert.equal(stationWarning(loc, { id: 'a', label: 'A', lat: 38.4135, lon: -122.8 }), null); // ~1.5 km
  assert.equal(stationWarning(loc, { id: 'a', label: 'A' }), null);
  assert.equal(stationWarning(loc, null), null);
  assert.equal(stationWarning(null, { id: 'a', label: 'A', lat: 38.5, lon: -122.8 }), null);
});

test('stationWarning names the distance above 2 km', () => {
  const w = stationWarning(loc, { id: 'a', label: 'A', lat: 38.4270, lon: -122.8 }); // ~3 km
  assert.equal(w, 'Your station is 3 km from your pin. Ratings use the station for past days and the pin for the forecast.');
});

test('stationDistance always names the distance when both have coordinates; above 2 km it is the warning', () => {
  assert.deepEqual(stationDistance(loc, { id: 'a', label: 'A', lat: 38.4126, lon: -122.8 }), { warn: false, text: 'Your station is 1.4 km from your pin.' });
  assert.deepEqual(stationDistance(loc, { id: 'a', label: 'A', lat: 38.4, lon: -122.8 }), { warn: false, text: 'Your station is less than 0.1 km from your pin.' });
  assert.deepEqual(stationDistance(loc, { id: 'a', label: 'A', lat: 38.4270, lon: -122.8 }), {
    warn: true, text: 'Your station is 3 km from your pin. Ratings use the station for past days and the pin for the forecast.',
  });
  assert.equal(stationDistance(loc, { id: 'a', label: 'A' }), null);
  assert.equal(stationDistance(null, { id: 'a', label: 'A', lat: 38.5, lon: -122.8 }), null);
  assert.equal(stationDistance(loc, null), null);
});

function fakeStorage(obj) {
  return {
    get length() { return Object.keys(obj).length; },
    key: (i) => Object.keys(obj)[i] ?? null,
    removeItem: (k) => { delete obj[k]; },
  };
}

test('clearStationCache removes only that source\'s day caches', () => {
  const data = { 'fbf.station.ambient.A': '{}', 'fbf.station.ambient.B': '{}', 'fbf.station.file.file': '{}', 'fbf.settings': '{}' };
  clearStationCache({ source: 'ambient' }, fakeStorage(data));
  assert.deepEqual(Object.keys(data).sort(), ['fbf.settings', 'fbf.station.file.file']);
  clearStationCache(null, fakeStorage(data));
  clearStationCache({ source: 'file' }, fakeStorage(data));
  assert.deepEqual(Object.keys(data), ['fbf.settings']);
});
