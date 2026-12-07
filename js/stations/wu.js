// Weather Underground / The Weather Company PWS API.
// Hourly history: https://developer.weather.com/docs/openapi/pws-historical-2-0 (one call per local day).
// Current conditions (Setup's key check): https://developer.weather.com/docs/openapi/pws-observations-current-conditions-2-0
// Last 24 h: /v2/pws/observations/all/1day (field names there follow the same imperial object; not verified against the docs).
import { getPaced as sharedPaced, incrementFromTotal, StationError } from './errors.js';
import { localDate } from './days.js';

const BASE = 'https://api.weather.com/v2/pws';
const DAY_MS = 86400000;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function nextDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

// `prev` starts at 0 for hourly history (each call is one local day, so the first total is all rain since midnight).
function toReadings(observations, tempKey, prev = null) {
  return (observations ?? [])
    .filter((o) => Number.isFinite(o.epoch))
    .sort((a, b) => a.epoch - b.epoch)
    .map((o) => {
      const m = o.imperial ?? {};
      const out = { t: o.epoch * 1000, tempF: num(m[tempKey]) };
      const hi = num(m.tempHigh);
      const lo = num(m.tempLow);
      if (hi != null) out.tempHiF = hi;
      if (lo != null) out.tempLoF = lo;
      const total = num(m.precipTotal);
      if (total != null) {
        out.rainIn = incrementFromTotal(prev, total);
        prev = total;
      }
      return out;
    });
}

const MSG_NO_DATA = 'No data for that station ID';
const PACE_MS = 2000; // WU allows about 30 calls a minute
const getPaced = (fetchFn, sleep, url) => sharedPaced(fetchFn, sleep, url, [204, 404]);

export default {
  id: 'wu',
  label: 'Weather Underground',
  untested: true,
  fields: [
    { key: 'stationId', label: 'Station ID', help: 'Your personal weather station ID, such as KCASEBAS99.', secret: false },
    { key: 'apiKey', label: 'API key', help: 'From wunderground.com, Member Settings, API Keys.', secret: true },
  ],

  // One real call, so Test connection catches a wrong key (401/403) or station ID (204, or no observations).
  async listDevices(creds, { fetchFn, sleep }) {
    const id = creds.stationId;
    const body = await getPaced(fetchFn, sleep, `${BASE}/observations/current?stationId=${encodeURIComponent(id)}&format=json&units=e&apiKey=${encodeURIComponent(creds.apiKey)}`);
    const o = Array.isArray(body?.observations) ? body.observations[0] : null;
    if (!o || typeof o !== 'object') throw new StationError(MSG_NO_DATA);
    const place = typeof o.neighborhood === 'string' ? o.neighborhood.trim() : '';
    const dev = { id, label: place ? `${place} (${id})` : id };
    if (num(o.lat) != null && num(o.lon) != null) Object.assign(dev, { lat: o.lat, lon: o.lon });
    return [dev];
  },

  async fetchReadings(creds, device, startMs, endMs, { fetchFn, sleep, onProgress, now, timeZone }) {
    const id = encodeURIComponent(device.id || creds.stationId);
    const key = encodeURIComponent(creds.apiKey);
    const clock = now ?? Date.now();
    let readings;
    if (startMs >= clock - DAY_MS) {
      const body = await getPaced(fetchFn, sleep, `${BASE}/observations/all/1day?stationId=${id}&format=json&units=e&apiKey=${key}`);
      if (onProgress) onProgress(1, 1);
      readings = toReadings(body?.observations, 'temp');
    } else {
      const tz = timeZone || device.timezone || 'UTC';
      const dates = [];
      for (let d = localDate(startMs, tz); d <= localDate(endMs, tz); d = nextDate(d)) dates.push(d);
      readings = [];
      let done = 0;
      let anyData = false;
      for (const d of dates) {
        if (done > 0) await sleep(PACE_MS);
        const body = await getPaced(fetchFn, sleep, `${BASE}/history/hourly?stationId=${id}&format=json&units=e&date=${d.replaceAll('-', '')}&apiKey=${key}`);
        if (body?.observations?.length) anyData = true;
        done += 1;
        if (onProgress) onProgress(done, dates.length);
        readings.push(...toReadings(body?.observations, 'tempAvg', 0));
      }
      if (!anyData) throw new StationError(MSG_NO_DATA);
    }
    return { readings: readings.filter((r) => r.t >= startMs && r.t <= endMs) };
  },
};
