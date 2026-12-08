// Open-Meteo weather and place search. Network and storage are injectable for tests.
import { daysBetween } from './dates.js';

const TTL_MS = 60 * 60 * 1000;
const FAIL_MSG = "Couldn't get the weather just now";

export class WeatherError extends Error {
  constructor(message = FAIL_MSG) {
    super(message);
    this.name = 'WeatherError';
  }
}

export function weatherUrl({ lat, lon, start, end, today }) {
  const common =
    `latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}` +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum' +
    '&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=auto';
  const back = daysBetween(start, today);
  // The forecast API only serves a window that reaches today; any range wholly in the past needs the archive.
  if (back <= 92 && end >= today) {
    return `https://api.open-meteo.com/v1/forecast?${common}&past_days=${back}&forecast_days=${daysBetween(today, end) + 1}`;
  }
  return `https://historical-forecast-api.open-meteo.com/v1/forecast?${common}&start_date=${start}&end_date=${end}`;
}

export function parseWeather(json) {
  const d = json.daily;
  const days = d.time.map((date, i) => ({
    date,
    max: d.temperature_2m_max[i] ?? null,
    min: d.temperature_2m_min[i] ?? null,
    rain: d.precipitation_sum[i] ?? null,
  }));
  return { days, timezone: json.timezone, elevationFt: Math.round(json.elevation * 3.28084) };
}

const defaultCache = () => globalThis.sessionStorage;

// Fetch with the session cache: fresh entries are served as they are, a failed refresh falls back to the stale entry.
async function cachedFetch(url, parse, { fetchFn = globalThis.fetch?.bind(globalThis), cache = defaultCache(), now = Date.now } = {}) {
  let cached = null;
  try {
    const raw = cache?.getItem(url);
    if (raw) cached = JSON.parse(raw);
  } catch { /* unreadable cache entry: ignore */ }

  if (cached && now() - cached.fetchedAt < TTL_MS) return { ...cached.data, fetchedAt: cached.fetchedAt, stale: false };

  try {
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(json.reason || 'error');
    const data = parse(json);
    const fetchedAt = now();
    try { cache?.setItem(url, JSON.stringify({ fetchedAt, data })); } catch { /* storage full or unavailable */ }
    return { ...data, fetchedAt, stale: false };
  } catch {
    if (cached) return { ...cached.data, fetchedAt: cached.fetchedAt, stale: true };
    throw new WeatherError();
  }
}

export function fetchWeather(params, deps) {
  return cachedFetch(weatherUrl(params), parseWeather, deps);
}

// Hourly temperatures (Fahrenheit, local time) for the chill models.
export function hourlyUrl({ lat, lon, start, end }) {
  return (
    'https://historical-forecast-api.open-meteo.com/v1/forecast?' +
    `latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}` +
    '&hourly=temperature_2m&temperature_unit=fahrenheit&timezone=auto' +
    `&start_date=${start}&end_date=${end}`
  );
}

export function parseHourly(json) {
  const h = json.hourly;
  return {
    hours: h.time.map((t, i) => ({ t, temp: h.temperature_2m[i] ?? null })),
    timezone: json.timezone,
  };
}

export function fetchHourly(params, deps) {
  return cachedFetch(hourlyUrl(params), parseHourly, deps);
}

export async function searchPlaces(name, { fetchFn = globalThis.fetch?.bind(globalThis) } = {}) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&countryCode=US`;
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.results ?? []).map((r) => ({
    label: r.admin1 ? `${r.name}, ${r.admin1}` : r.name,
    lat: r.latitude,
    lon: r.longitude,
  }));
}
