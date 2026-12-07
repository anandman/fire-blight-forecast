// Ambient Weather: https://ambientweather.docs.apiary.io/ (5- or 30-minute records, newest first, 288 per call).
import { getJson, incrementFromTotal } from './errors.js';

const BASE = 'https://rt.ambientweather.net/v1/devices';
const PAGE = 288;
const PAGE_SPAN_MS = PAGE * 5 * 60000;

const q = (creds) => `apiKey=${encodeURIComponent(creds.apiKey)}&applicationKey=${encodeURIComponent(creds.applicationKey)}`;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

// The docs show info.coords as { coords: { lat, lon }, ... }; accept a flat { lat, lon } too.
function coordsOf(info) {
  const c = info?.coords;
  const inner = c?.coords ?? c;
  const lat = num(inner?.lat);
  const lon = num(inner?.lon);
  return lat != null && lon != null ? { lat, lon } : {};
}

export default {
  id: 'ambient',
  label: 'Ambient Weather',
  untested: true,
  fields: [
    { key: 'apiKey', label: 'API key', help: 'From your account page on ambientweather.net, under API Keys.', secret: true },
    { key: 'applicationKey', label: 'Application key', help: 'Created on the same page ("Create Application Key").', secret: true },
  ],

  async listDevices(creds, { fetchFn }) {
    const body = await getJson(fetchFn, `${BASE}?${q(creds)}`);
    return (Array.isArray(body) ? body : []).map((d) => ({ id: d.macAddress, label: d.info?.name || d.macAddress, ...coordsOf(d.info) }));
  },

  async fetchReadings(creds, device, startMs, endMs, { fetchFn, sleep, onProgress }) {
    const rows = [];
    const total = Math.max(1, Math.ceil((endMs - startMs) / PAGE_SPAN_MS));
    let end = endMs;
    let done = 0;
    for (;;) {
      if (done > 0) await sleep(1000);
      const page = await getJson(fetchFn, `${BASE}/${encodeURIComponent(device.id)}?${q(creds)}&endDate=${end}&limit=${PAGE}`);
      done += 1;
      if (onProgress) onProgress(done, Math.max(total, done));
      const recs = (Array.isArray(page) ? page : []).filter((r) => Number.isFinite(r.dateutc));
      if (recs.length === 0) break;
      for (const r of recs) if (r.dateutc >= startMs && r.dateutc <= endMs) rows.push(r);
      const oldest = Math.min(...recs.map((r) => r.dateutc));
      if (oldest <= startMs) break;
      end = oldest - 1;
    }
    rows.sort((a, b) => a.dateutc - b.dateutc);
    let prev = null;
    const readings = rows.map((r) => {
      const out = { t: r.dateutc, tempF: num(r.tempf) };
      const daily = num(r.dailyrainin);
      if (daily != null) {
        out.rainIn = incrementFromTotal(prev, daily);
        prev = daily;
      }
      const wet = num(r.leafwetness1);
      if (wet != null) out.leafWet = wet;
      return out;
    });
    return { readings };
  },
};
