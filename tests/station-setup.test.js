import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stationWarning, distanceKm } from '../js/ui/station-setup.js';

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
