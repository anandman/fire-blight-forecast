import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weatherUrl, parseWeather, fetchWeather, searchPlaces, WeatherError } from '../js/weather.js';

const SAMPLE = {
  latitude: 38.42435, longitude: -122.71863, timezone: 'America/Los_Angeles', elevation: 53.0,
  daily: {
    time: ['2026-12-01', '2026-12-02'],
    temperature_2m_max: [62.7, null],
    temperature_2m_min: [48.6, 40.1],
    precipitation_sum: [0.0, 0.25],
  },
};
const memCache = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), m };
};
const okFetch = (body, calls = []) => async (url) => {
  calls.push(url);
  return { ok: true, status: 200, json: async () => body };
};
const P = { lat: 38.42435, lon: -122.71863, start: '2027-03-31', end: '2027-04-19', today: '2027-04-13' };

test('recent season uses forecast API with past_days', () => {
  const u = new URL(weatherUrl(P));
  assert.equal(u.host, 'api.open-meteo.com');
  assert.equal(u.searchParams.get('past_days'), '13');
  assert.equal(u.searchParams.get('forecast_days'), '7');
  assert.equal(u.searchParams.get('latitude'), '38.42435');
  assert.equal(u.searchParams.get('temperature_unit'), 'fahrenheit');
  assert.equal(u.searchParams.get('timezone'), 'auto');
});

test('old start uses historical-forecast API', () => {
  const u = new URL(weatherUrl({ ...P, start: '2026-04-01', end: '2026-05-15' }));
  assert.equal(u.host, 'historical-forecast-api.open-meteo.com');
  assert.equal(u.searchParams.get('start_date'), '2026-04-01');
  assert.equal(u.searchParams.get('end_date'), '2026-05-15');
  assert.equal(u.searchParams.get('precipitation_unit'), 'inch');
});

test('range ending before today uses the historical API even when start is recent', () => {
  const u = new URL(weatherUrl({ ...P, today: '2026-07-05', start: '2026-03-31', end: '2026-05-30' }));
  assert.equal(u.host, 'historical-forecast-api.open-meteo.com');
  assert.equal(u.searchParams.get('start_date'), '2026-03-31');
  assert.equal(u.searchParams.get('end_date'), '2026-05-30');
  assert.equal(u.searchParams.get('forecast_days'), null);
});

test('coordinates use 5 decimals', () => {
  const u = new URL(weatherUrl({ ...P, lat: 38.4, lon: -122.7 }));
  assert.equal(u.searchParams.get('latitude'), '38.40000');
  assert.equal(u.searchParams.get('longitude'), '-122.70000');
});

test('parseWeather maps a day and keeps null', () => {
  const w = parseWeather(SAMPLE);
  assert.deepEqual(w.days[0], { date: '2026-12-01', max: 62.7, min: 48.6, rain: 0 });
  assert.equal(w.days[1].max, null);
  assert.equal(w.days[1].rain, 0.25);
  assert.equal(w.timezone, 'America/Los_Angeles');
  assert.equal(w.elevationFt, 174);
});

test('fetchWeather fetches, caches, and cache hit makes no request', async () => {
  const cache = memCache(); const calls = [];
  const a = await fetchWeather(P, { fetchFn: okFetch(SAMPLE, calls), cache, now: () => 1000 });
  assert.equal(a.stale, false);
  assert.equal(a.fetchedAt, 1000);
  const b = await fetchWeather(P, { fetchFn: okFetch(SAMPLE, calls), cache, now: () => 1000 + 59 * 60000 });
  assert.equal(calls.length, 1);
  assert.equal(b.stale, false);
  assert.equal(b.days.length, 2);
  await fetchWeather(P, { fetchFn: okFetch(SAMPLE, calls), cache, now: () => 1000 + 61 * 60000 });
  assert.equal(calls.length, 2);
});

test('failure returns stale cache', async () => {
  const cache = memCache();
  await fetchWeather(P, { fetchFn: okFetch(SAMPLE), cache, now: () => 0 });
  const bad = async () => { throw new Error('offline'); };
  const r = await fetchWeather(P, { fetchFn: bad, cache, now: () => 10 * 3600000 });
  assert.equal(r.stale, true);
  assert.equal(r.fetchedAt, 0);
  assert.equal(r.days.length, 2);
});

test('failure without cache throws WeatherError', async () => {
  const bad = async () => { throw new Error('offline'); };
  await assert.rejects(fetchWeather(P, { fetchFn: bad, cache: memCache() }), (e) => {
    assert.ok(e instanceof WeatherError);
    assert.equal(e.message, "Couldn't get the weather just now");
    return true;
  });
  const non200 = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(fetchWeather(P, { fetchFn: non200, cache: memCache() }), WeatherError);
});

test('error:true body counts as failure', async () => {
  const errBody = { error: true, reason: "Parameter 'start_date' is out of allowed range" };
  await assert.rejects(fetchWeather(P, { fetchFn: okFetch(errBody), cache: memCache() }), WeatherError);
  const cache = memCache();
  await fetchWeather(P, { fetchFn: okFetch(SAMPLE), cache, now: () => 0 });
  const r = await fetchWeather(P, { fetchFn: okFetch(errBody), cache, now: () => 7200000 });
  assert.equal(r.stale, true);
});

test('searchPlaces maps geocoding results to labels', async () => {
  const calls = [];
  const body = { results: [{ id: 1, name: 'Sebastopol', latitude: 38.40214, longitude: -122.82388, admin1: 'California', admin2: 'Sonoma' }] };
  const r = await searchPlaces('Sebastopol', { fetchFn: okFetch(body, calls) });
  assert.deepEqual(r, [{ label: 'Sebastopol, California', lat: 38.40214, lon: -122.82388 }]);
  assert.equal(calls[0], 'https://geocoding-api.open-meteo.com/v1/search?name=Sebastopol&count=5&countryCode=US');
  assert.deepEqual(await searchPlaces('zzzz', { fetchFn: okFetch({ generationtime_ms: 1 }) }), []);
});

// ---- hourly temperatures (chill) ----
import { hourlyUrl, fetchHourly } from '../js/weather.js';

const HSAMPLE = {
  timezone: 'America/Los_Angeles',
  hourly: { time: ['2026-11-01T00:00', '2026-11-01T01:00', '2026-11-01T02:00'], temperature_2m: [50.1, null, 48] },
};
const HP = { lat: 38.42435, lon: -122.71863, start: '2026-11-01', end: '2026-11-02' };

test('hourlyUrl asks the historical forecast API for hourly Fahrenheit', () => {
  const u = new URL(hourlyUrl(HP));
  assert.equal(u.origin, 'https://historical-forecast-api.open-meteo.com');
  assert.equal(u.pathname, '/v1/forecast');
  assert.equal(u.searchParams.get('latitude'), '38.42435');
  assert.equal(u.searchParams.get('longitude'), '-122.71863');
  assert.equal(u.searchParams.get('hourly'), 'temperature_2m');
  assert.equal(u.searchParams.get('temperature_unit'), 'fahrenheit');
  assert.equal(u.searchParams.get('timezone'), 'auto');
  assert.equal(u.searchParams.get('start_date'), '2026-11-01');
  assert.equal(u.searchParams.get('end_date'), '2026-11-02');
});

test('fetchHourly returns hours with null for gaps, and caches', async () => {
  const calls = [];
  const cache = memCache();
  const r = await fetchHourly(HP, { fetchFn: okFetch(HSAMPLE, calls), cache, now: () => 1000 });
  assert.deepEqual(r.hours, [
    { t: '2026-11-01T00:00', temp: 50.1 }, { t: '2026-11-01T01:00', temp: null }, { t: '2026-11-01T02:00', temp: 48 },
  ]);
  assert.equal(r.timezone, 'America/Los_Angeles');
  assert.equal(r.fetchedAt, 1000);
  assert.equal(r.stale, false);
  const again = await fetchHourly(HP, { fetchFn: okFetch(HSAMPLE, calls), cache, now: () => 2000 });
  assert.equal(calls.length, 1);
  assert.equal(again.stale, false);
});

test('fetchHourly serves stale data when the refresh fails, and throws WeatherError with no cache', async () => {
  const cache = memCache();
  await fetchHourly(HP, { fetchFn: okFetch(HSAMPLE), cache, now: () => 0 });
  const failing = async () => { throw new Error('offline'); };
  const stale = await fetchHourly(HP, { fetchFn: failing, cache, now: () => 2 * 3600 * 1000 });
  assert.equal(stale.stale, true);
  assert.equal(stale.hours.length, 3);
  await assert.rejects(fetchHourly(HP, { fetchFn: failing, cache: memCache() }), WeatherError);
  await assert.rejects(fetchHourly(HP, { fetchFn: async () => ({ ok: true, json: async () => ({ error: true, reason: 'x' }) }), cache: memCache() }), WeatherError);
});
