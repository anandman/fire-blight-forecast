// Tempest (WeatherFlow): https://apidocs.tempestwx.com/reference/getobservationsbydeviceid
// obs_st order: https://weatherflow.github.io/Tempest/api/ (0 epoch s, 7 air temperature C, 12 rain over previous minute mm).
// Not verified against the live docs (the doc pages are script-rendered and could not be fetched); written from the documented field order.
import { getPaced } from './errors.js';

const BASE = 'https://swd.weatherflow.com/swd/rest';
const CHUNK_S = 5 * 86400;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export default {
  id: 'tempest',
  label: 'Tempest',
  untested: true,
  fields: [
    { key: 'token', label: 'Access token', help: 'From tempestwx.com, Settings, Data Authorizations, "Create Token".', secret: true },
  ],

  async listDevices(creds, { fetchFn, sleep }) {
    const body = await getPaced(fetchFn, sleep, `${BASE}/stations?token=${encodeURIComponent(creds.token)}`);
    const out = [];
    for (const st of body?.stations ?? []) {
      for (const d of st.devices ?? []) {
        if (d.device_type !== 'ST') continue;
        const dev = { id: String(d.device_id), label: st.name || String(d.device_id) };
        const lat = num(st.latitude);
        const lon = num(st.longitude);
        if (lat != null && lon != null) Object.assign(dev, { lat, lon });
        out.push(dev);
      }
    }
    return out;
  },

  async fetchReadings(creds, device, startMs, endMs, { fetchFn, sleep, onProgress }) {
    const startS = Math.floor(startMs / 1000);
    const endS = Math.floor(endMs / 1000);
    const total = Math.max(1, Math.ceil((endS - startS + 1) / CHUNK_S));
    const readings = [];
    let done = 0;
    for (let from = startS; from <= endS; from += CHUNK_S) {
      if (done > 0) await sleep(1000);
      const to = Math.min(from + CHUNK_S - 1, endS);
      const body = await getPaced(fetchFn, sleep, `${BASE}/observations/device/${encodeURIComponent(device.id)}?time_start=${from}&time_end=${to}&token=${encodeURIComponent(creds.token)}`, [404]);
      done += 1;
      if (onProgress) onProgress(done, total);
      for (const o of body?.obs ?? []) {
        const c = num(o[7]);
        if (!Number.isFinite(o[0])) continue;
        const r = { t: o[0] * 1000, tempF: c == null ? null : c * 9 / 5 + 32 };
        const mm = num(o[12]);
        if (mm != null) r.rainIn = mm / 25.4;
        readings.push(r);
      }
    }
    readings.sort((a, b) => a.t - b.t);
    return { readings: readings.filter((r) => r.t >= startMs && r.t <= endMs) };
  },
};
