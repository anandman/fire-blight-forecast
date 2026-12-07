// Netatmo Weather: https://dev.netatmo.com/apidocumentation/weather (getstationsdata, getmeasure) and /oauth (refresh token).
// The doc pages are script-rendered and could not be fetched; written from memory of the documented shapes: verify.
// The refresh token rotates on every use: fetchReadings returns the new one in `creds`; listDevices attaches it as `devices.creds`.
// Once refresh() has answered the old token is spent, so any later failure carries the new one as `error.creds`.
import { getPaced, StationError, MSG_KEYS, MSG_REACH } from './errors.js';

const BASE = 'https://api.netatmo.com';
const LIMIT = 1024;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

async function refresh(creds, fetchFn) {
  let res;
  try {
    res = await fetchFn(`${BASE}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: creds.refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret }).toString(),
    });
  } catch {
    throw new StationError(MSG_REACH);
  }
  if ([400, 401, 403].includes(res.status)) throw new StationError(MSG_KEYS);
  if (!res.ok) throw new StationError(MSG_REACH);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new StationError(MSG_REACH);
  }
  if (!body?.access_token) throw new StationError(MSG_KEYS);
  return { accessToken: body.access_token, creds: { ...creds, refreshToken: body.refresh_token || creds.refreshToken } };
}

// Run `fn` after a refresh: any failure comes back as a StationError carrying the rotated creds.
async function afterRefresh(next, fn) {
  try {
    return await fn();
  } catch (e) {
    const err = e instanceof StationError ? e : new StationError(MSG_REACH);
    err.creds = next;
    throw err;
  }
}

// Values of one measure type, as [{ t, v }], paging by date_begin. Returns null when the scale is refused (HTTP 400).
async function measure(fetchFn, sleep, token, device, moduleId, type, scale, startS, endS, state) {
  const out = [];
  let from = startS;
  for (;;) {
    if (state.calls > 0) await sleep(1000);
    state.calls += 1;
    const url = `${BASE}/api/getmeasure?access_token=${encodeURIComponent(token)}&device_id=${encodeURIComponent(device.id)}&module_id=${encodeURIComponent(moduleId)}`
      + `&scale=${scale}&type=${type}&date_begin=${from}&date_end=${endS}&limit=${LIMIT}&optimize=false&real_time=true`;
    const body = await getPaced(fetchFn, sleep, url, [400]);
    if (body === null) return null;
    // optimize=false: body is an object keyed by epoch seconds, each value an array [measure].
    const rows = body?.body;
    const empty = Array.isArray(rows) ? rows.length === 0 : rows && typeof rows === 'object' && Object.keys(rows).length === 0;
    if (empty) {
      if (state.onCall) state.onCall();
      return out; // no data in this range: leave a gap
    }
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw new StationError(MSG_REACH);
    let count = 0;
    let last = from;
    for (const [k, val] of Object.entries(rows)) {
      const t = Number(k);
      if (!Number.isFinite(t)) throw new StationError(MSG_REACH);
      count += 1;
      last = Math.max(last, t);
      const v = num(Array.isArray(val) ? val[0] : val);
      if (v != null) out.push({ t, v });
    }
    if (state.onCall) state.onCall();
    if (count < LIMIT || last >= endS) return out;
    from = last + 1;
  }
}

async function devicesOf(fetchFn, sleep, accessToken, next) {
  const body = await getPaced(fetchFn, sleep, `${BASE}/api/getstationsdata?access_token=${encodeURIComponent(accessToken)}`);
  const out = [];
  for (const d of body?.body?.devices ?? []) {
    const mods = d.modules ?? [];
    const outdoor = mods.find((m) => m.type === 'NAModule1');
    if (!outdoor) continue;
    const rain = mods.find((m) => m.type === 'NAModule3');
    const dev = { id: d._id, label: d.station_name || d.module_name || d._id, outdoorId: outdoor._id, timezone: d.place?.timezone };
    if (rain) dev.rainId = rain._id;
    const loc = d.place?.location; // [lon, lat]
    if (Array.isArray(loc) && num(loc[0]) != null && num(loc[1]) != null) Object.assign(dev, { lat: loc[1], lon: loc[0] });
    out.push(dev);
  }
  out.creds = next;
  return out;
}

async function readingsOf(fetchFn, sleep, onProgress, accessToken, device, startMs, endMs, next) {
  const startS = Math.floor(startMs / 1000);
  const endS = Math.floor(endMs / 1000);
  const state = { calls: 0 };
  if (onProgress) {
    let n = 0;
    state.onCall = () => { n += 1; onProgress(n, Math.max(n, 1)); };
  }
  let scale = 'max';
  let temps = await measure(fetchFn, sleep, accessToken, device, device.outdoorId, 'Temperature', scale, startS, endS, state);
  if (temps === null) {
    scale = '30min';
    temps = await measure(fetchFn, sleep, accessToken, device, device.outdoorId, 'Temperature', scale, startS, endS, state);
    if (temps === null) throw new StationError(MSG_REACH);
  }
  // Rain is the point value at max scale; at 30min it is the interval sum.
  const rains = device.rainId ? await measure(fetchFn, sleep, accessToken, device, device.rainId, scale === 'max' ? 'Rain' : 'sum_rain', scale, startS, endS, state) : null;
  const byTime = new Map(temps.map((x) => [x.t, { t: x.t * 1000, tempF: x.v * 9 / 5 + 32 }]));
  for (const x of rains ?? []) {
    const r = byTime.get(x.t) ?? { t: x.t * 1000, tempF: null };
    r.rainIn = x.v / 25.4;
    byTime.set(x.t, r);
  }
  const readings = [...byTime.values()].sort((a, b) => a.t - b.t).filter((r) => r.t >= startMs && r.t <= endMs);
  return { readings, creds: next };
}

export default {
  id: 'netatmo',
  label: 'Netatmo',
  untested: true,
  fields: [
    { key: 'clientId', label: 'Client ID', help: 'From dev.netatmo.com, My Apps, your app.', secret: false },
    { key: 'clientSecret', label: 'Client secret', help: 'On the same app page.', secret: true },
    { key: 'refreshToken', label: 'Refresh token', help: 'On the app page, "Token generator": choose read_station and generate. It is replaced every visit; the page keeps the new one.', secret: true },
  ],

  async listDevices(creds, { fetchFn, sleep }) {
    const { accessToken, creds: next } = await refresh(creds, fetchFn);
    return afterRefresh(next, () => devicesOf(fetchFn, sleep, accessToken, next));
  },

  async fetchReadings(creds, device, startMs, endMs, { fetchFn, sleep, onProgress }) {
    const { accessToken, creds: next } = await refresh(creds, fetchFn);
    return afterRefresh(next, () => readingsOf(fetchFn, sleep, onProgress, accessToken, device, startMs, endMs, next));
  },
};
