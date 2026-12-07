// Weather Underground / The Weather Company PWS API.
// Hourly history: https://developer.weather.com/docs/openapi/pws-historical-2-0 (one call per local day).
// Last 24 h: /v2/pws/observations/all/1day (field names there follow the same imperial object; not verified against the docs).
import { getJson, incrementFromTotal } from './errors.js';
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

export default {
  id: 'wu',
  label: 'Weather Underground',
  untested: true,
  fields: [
    { key: 'stationId', label: 'Station ID', help: 'Your personal weather station ID, such as KCASEBAS99.', secret: false },
    { key: 'apiKey', label: 'API key', help: 'From wunderground.com, Member Settings, API Keys.', secret: true },
  ],

  async listDevices(creds) {
    return [{ id: creds.stationId, label: creds.stationId }];
  },

  async fetchReadings(creds, device, startMs, endMs, { fetchFn, onProgress, now, timeZone }) {
    const id = encodeURIComponent(device.id || creds.stationId);
    const key = encodeURIComponent(creds.apiKey);
    const clock = now ?? Date.now();
    let readings;
    if (startMs >= clock - DAY_MS) {
      const body = await getJson(fetchFn, `${BASE}/observations/all/1day?stationId=${id}&format=json&units=e&apiKey=${key}`, [204, 404]);
      if (onProgress) onProgress(1, 1);
      readings = toReadings(body?.observations, 'temp');
    } else {
      const tz = timeZone || device.timezone || 'UTC';
      const dates = [];
      for (let d = localDate(startMs, tz); d <= localDate(endMs, tz); d = nextDate(d)) dates.push(d);
      readings = [];
      let done = 0;
      for (const d of dates) {
        const body = await getJson(fetchFn, `${BASE}/history/hourly?stationId=${id}&format=json&units=e&date=${d.replaceAll('-', '')}&apiKey=${key}`, [204, 404]);
        done += 1;
        if (onProgress) onProgress(done, dates.length);
        readings.push(...toReadings(body?.observations, 'tempAvg', 0));
      }
    }
    return { readings: readings.filter((r) => r.t >= startMs && r.t <= endMs) };
  },
};
