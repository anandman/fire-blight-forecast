// Ecowitt API v3, device info (Setup's key check): https://doc.ecowitt.net/web/#/apiv3en?page_id=17
// Ecowitt API v3, device history: https://doc.ecowitt.net/ (script-rendered; could not be fetched, so written from memory of the v3 docs: verify).
// Response: { code, msg, data: { outdoor: { temperature: { list: { "<unix s>": "<value>" } } }, rainfall: { daily: { list } }, leaf_ch1: { leaf_wetness: { list } } } }.
// Units: temp_unitid 2 = F, rainfall_unitid 13 = inches (12 = mm; CumulusMX EcowittApi.cs). Dates are 'YYYY-MM-DD HH:mm:ss'.
// data.rainfall.daily is UNVERIFIED against a real response.
// Rain is read as the daily running total (resets at the station's midnight) and differenced.
import { getPaced, incrementFromTotal, StationError, MSG_KEYS, MSG_REACH } from './errors.js';

const BASE = 'https://api.ecowitt.net/api/v3/device/history';
const INFO = 'https://api.ecowitt.net/api/v3/device/info';
const DAY_MS = 86400000;
const BUSY_CODES = [-1, 45001];
const KEY_CODES = [40010, 40011, 40012]; // illegal application key / api key / MAC
const num = (x) => {
  const n = typeof x === 'string' && x.trim() !== '' ? Number(x) : x;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

function stamp(ms, timeZone) {
  return new Date(ms).toLocaleString('sv-SE', { timeZone });
}

// One GET with Ecowitt's own busy codes waited out once (60 s), then its error codes mapped to StationErrors.
// `vendorMsg`: show the vendor's message for codes other than the key codes (Setup), else the plain reach message.
async function getCoded(fetchFn, sleep, url, vendorMsg = false) {
  let body = await getPaced(fetchFn, sleep, url);
  if (body && BUSY_CODES.includes(Number(body.code))) {
    await sleep(60000);
    body = await getPaced(fetchFn, sleep, url);
  }
  if (body && body.code !== 0 && body.code != null) {
    if (KEY_CODES.includes(Number(body.code))) throw new StationError(MSG_KEYS);
    const msg = vendorMsg && typeof body.msg === 'string' ? body.msg.trim() : '';
    throw new StationError(msg || MSG_REACH);
  }
  return body;
}

const listOf = (x) => (x && typeof x.list === 'object' && x.list ? x.list : {});

export default {
  id: 'ecowitt',
  label: 'Ecowitt',
  untested: true,
  fields: [
    { key: 'applicationKey', label: 'Application key', help: 'From ecowitt.net, your account, API Management ("Create").', secret: true },
    { key: 'apiKey', label: 'API key', help: 'On the same page as the application key.', secret: true },
    { key: 'mac', label: 'Device MAC address', help: 'Printed on the gateway and shown under Devices on ecowitt.net, such as 98:CD:AC:12:34:56.', secret: false },
  ],

  // One real call, so Test connection catches wrong keys or a MAC that is not on the account.
  async listDevices(creds, { fetchFn, sleep }) {
    const url = `${INFO}?application_key=${encodeURIComponent(creds.applicationKey)}&api_key=${encodeURIComponent(creds.apiKey)}&mac=${encodeURIComponent(creds.mac)}`;
    const body = await getCoded(fetchFn, sleep, url, true);
    if (!body || typeof body !== 'object' || body.code == null) throw new StationError(MSG_REACH);
    const d = body.data && typeof body.data === 'object' ? body.data : {};
    const name = typeof d.name === 'string' ? d.name.trim() : '';
    const dev = { id: creds.mac, label: name || creds.mac };
    const lat = num(d.latitude);
    const lon = num(d.longitude);
    if (lat != null && lon != null) Object.assign(dev, { lat, lon });
    return [dev];
  },

  async fetchReadings(creds, device, startMs, endMs, { fetchFn, sleep, onProgress, timeZone }) {
    const tz = timeZone || 'UTC';
    const total = Math.max(1, Math.ceil((endMs - startMs) / DAY_MS));
    const rows = new Map();
    let done = 0;
    for (let from = startMs; from <= endMs; from += DAY_MS) {
      const to = Math.min(from + DAY_MS - 1000, endMs);
      let data = null;
      for (const cycle of ['5min', '30min']) {
        if (done > 0 || cycle === '30min') await sleep(1000);
        const url = `${BASE}?application_key=${encodeURIComponent(creds.applicationKey)}&api_key=${encodeURIComponent(creds.apiKey)}&mac=${encodeURIComponent(device.id || creds.mac)}`
          + `&start_date=${encodeURIComponent(stamp(from, tz))}&end_date=${encodeURIComponent(stamp(to, tz))}&cycle_type=${cycle}&call_back=outdoor,rainfall,leaf_ch1&temp_unitid=2&rainfall_unitid=13`;
        const body = await getCoded(fetchFn, sleep, url);
        data = body?.data ?? null;
        if (Object.keys(listOf(data?.outdoor?.temperature)).length > 0) break;
        data = null;
      }
      done += 1;
      if (onProgress) onProgress(done, total);
      if (!data) continue;
      const rain = listOf(data.rainfall?.daily ?? data.rainfall?.rain_fall);
      const wet = listOf(data.leaf_ch1?.leaf_wetness);
      for (const [k, v] of Object.entries(listOf(data.outdoor.temperature))) {
        const s = Number(k);
        if (!Number.isFinite(s)) continue;
        rows.set(s, { s, temp: num(v), rain: num(rain[k]), wet: num(wet[k]) });
      }
    }
    let prev = null;
    const readings = [...rows.values()].sort((a, b) => a.s - b.s).map((r) => {
      const out = { t: r.s * 1000, tempF: r.temp };
      if (r.rain != null) {
        out.rainIn = incrementFromTotal(prev, r.rain);
        prev = r.rain;
      }
      if (r.wet != null) out.leafWet = r.wet;
      return out;
    });
    return { readings: readings.filter((r) => r.t >= startMs && r.t <= endMs) };
  },
};
