// Setup: the optional weather station. Pick a source, paste your own keys, test, pick a device; or import a CSV file.
import { SOURCES, getSource } from '../stations/index.js';
import { parseCsv, fromMapping } from '../stations/file.js';
import { toDays, GOOD_COVERAGE } from '../stations/days.js';
import { cacheFileImport, withTimeout, sameStation } from '../stations/load.js';
import { distKm } from './setup.js';
import { esc } from './render.js';

export const distanceKm = distKm;

const WARN_KM = 2;
const DEFAULT_TZ = 'America/Los_Angeles';
const $ = (id) => document.getElementById(id);

// Where members find their keys, and who receives them.
const HELP = {
  ambient: { url: 'https://help.ambientweather.net/help/api/', vendor: 'Ambient Weather' },
  ecowitt: { url: 'https://www.ecowitt.net/user/index', vendor: 'Ecowitt', where: 'API keys are under the user menu.' },
  tempest: { url: 'https://tempestwx.com/settings/tokens', vendor: 'WeatherFlow (Tempest)' },
  netatmo: { url: 'https://dev.netatmo.com/apps', vendor: 'Netatmo' },
  wu: { url: 'https://www.wunderground.com/member/api-keys', vendor: 'Weather Underground' },
};

// A line to show when the station is far enough from the pin to matter, else null.
export function stationWarning(location, device) {
  if (!location || !device || !Number.isFinite(device.lat) || !Number.isFinite(device.lon)) return null;
  const km = distanceKm(location, device);
  if (km <= WARN_KM) return null;
  return `Your station is ${Math.round(km)} km from your pin. Ratings use the station for past days and the pin for the forecast.`;
}

// The station's distance from the pin, whenever both have coordinates: { warn, text }, or null.
// Within 2 km it is a plain line; further away it is the warning above.
export function stationDistance(location, device) {
  if (!location || !device || !Number.isFinite(device.lat) || !Number.isFinite(device.lon)) return null;
  const warning = stationWarning(location, device);
  if (warning) return { warn: true, text: warning };
  const km = distanceKm(location, device);
  return { warn: false, text: `Your station is ${km < 0.05 ? 'less than 0.1' : km.toFixed(1)} km from your pin.` };
}

const MSG_REACH = "Couldn't reach the station service";

// The device as Setup stores it: everything the source's listDevices gave (Netatmo's module ids, a time zone) except
// any credentials, and coordinates only as a finite pair. store.js keeps the same fields on every load.
export function deviceToSave(d) {
  const { creds, lat, lon, ...rest } = d;
  const out = { ...rest };
  if (Number.isFinite(lat) && Number.isFinite(lon)) { out.lat = lat; out.lon = lon; }
  return out;
}

// Ask the source for its devices. Resolves to { devices, creds, error }; never rejects. `creds` is a rotated set
// (Netatmo) to save, also when the call failed after the token was refreshed, else null.
export async function testKeys(source, creds, deps) {
  try {
    const list = await source.listDevices(creds, deps);
    return { devices: Array.isArray(list) ? [...list] : [], creds: list?.creds ?? null, error: null };
  } catch (e) {
    return { devices: [], creds: e?.creds ?? null, error: e?.name === 'StationError' ? e.message : MSG_REACH };
  }
}

let ctx = null;
let wired = false;
let devices = [];
let status = '';
let error = '';
let busy = false;
let csv = null; // { name, columns, rows }
let csvMsg = '';

const station = () => ctx.state.settings.station;
const tz = () => ctx.state.settings.location?.timezone || DEFAULT_TZ;

// Remove every saved reading set of a station's source (all its devices). `storage` defaults to localStorage.
export function clearStationCache(st, storage) {
  if (!st) return;
  const prefix = `fbf.station.${st.source}.`;
  try {
    const store = storage ?? localStorage;
    const keys = [];
    for (let i = 0; i < store.length; i++) keys.push(store.key(i));
    keys.filter((k) => k && k.startsWith(prefix)).forEach((k) => store.removeItem(k));
  } catch { /* storage blocked: nothing to remove */ }
}

function fieldHtml(f, creds) {
  const id = `stf-${f.key}`;
  return `<div><label for="${id}">${esc(f.label)}</label><input id="${id}" data-key="${esc(f.key)}" type="${f.secret ? 'password' : 'text'}" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(creds[f.key] ?? '')}" aria-describedby="${id}-h"><span class="src" id="${id}-h">${esc(f.help)}</span></div>`;
}

const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;

function guess(columns, re) {
  return columns.find((c) => re.test(c)) ?? '';
}

function fileHtml(st) {
  const cur = st?.source === 'file' && st.device ? `<p class="msg" role="status">Using the file <b>${esc(st.device.label)}</b>. Pick another file to replace it.</p>` : '';
  let form = '';
  if (csv) {
    const cols = csv.columns;
    const colSel = (id, label, g, optional) => `<div><label for="${id}">${label}</label><select id="${id}">${optional ? '<option value="">None</option>' : ''}${cols.map((c) => opt(c, c, g)).join('')}</select></div>`;
    form = `<form id="csvForm" novalidate>
  <p class="note">${csv.rows.length} rows found in ${esc(csv.name)}. Tell the page which column is which.</p>
  ${colSel('cm-time', 'Date and time column', guess(cols, /time|date/i))}
  <div class="pair">${colSel('cm-temp', 'Temperature column', guess(cols, /temp/i))}<div><label for="cm-tempUnit">Temperature unit</label><select id="cm-tempUnit">${opt('F', '°F', 'F')}${opt('C', '°C', '')}</select></div></div>
  <div class="pair">${colSel('cm-rain', 'Rain column', guess(cols, /rain|precip/i), true)}<div><label for="cm-rainKind">Rain is</label><select id="cm-rainKind">${opt('increment', 'Since last row', 'increment')}${opt('dailyTotal', 'Day running total', '')}</select></div><div><label for="cm-rainUnit">Rain unit</label><select id="cm-rainUnit">${opt('in', 'inches', 'in')}${opt('mm', 'millimetres', '')}</select></div></div>
  ${colSel('cm-leaf', 'Leaf wetness column (optional)', guess(cols, /leaf|wet/i), true)}
  <div class="pick"><button class="btn main" type="submit">Import this file</button></div>
</form>`;
  }
  return `${cur}<label for="stFile">CSV file from your station or its website</label><input id="stFile" type="file" accept=".csv,.txt,text/csv,text/plain" aria-describedby="stFile-h"><span class="src" id="stFile-h">The file stays on this device.</span>
<p class="err" id="csvErr" role="alert">${esc(error)}</p>${form}<p class="msg" role="status" id="csvMsg">${esc(csvMsg)}</p>`;
}

function deviceHtml(st) {
  if (devices.length === 0) return '';
  const cur = st.device?.id;
  return `<p class="note" style="margin-bottom:0">Pick your station:</p><div class="dev" role="group" aria-label="Your stations">${devices.map((d, i) => `<button class="btn" type="button" data-dev="${i}" aria-pressed="${d.id === cur}">${esc(d.label)}${d.id === cur ? ' (in use)' : ''}</button>`).join('')}</div>`;
}

function keysHtml(source, st) {
  const h = HELP[source.id];
  return `${source.fields.map((f) => fieldHtml(f, st.creds)).join('')}
<p><a class="keylink" href="${h.url}" target="_blank" rel="noopener">Where to find these keys (opens a new tab)</a>${h.where ? ` <span class="src">${esc(h.where)}</span>` : ''}</p>
<div class="pick"><button class="btn main" type="button" id="stTest"${busy ? ' disabled' : ''}>Test connection</button></div>
<p class="msg" id="stStatus" role="status">${esc(status)}</p>
<p class="err" id="stErr" role="alert">${esc(error)}</p>
<div id="stDevices">${deviceHtml(st)}</div>`;
}

function draw() {
  const st = station();
  const source = st ? getSource(st.source) : null;
  const picker = SOURCES.map((s) => `<button type="button" data-src="${s.id}" aria-pressed="${st?.source === s.id}">${esc(s.label)}${s.untested ? ' <span class="src">Untested: not yet tried with a real account</span>' : ''}</button>`).join('');
  let body = '<p class="note">Pick the kind of station you have.</p>';
  let privacy = '';
  if (source?.id === 'file') {
    body = fileHtml(st);
    privacy = 'The file stays on this device.';
  } else if (source) {
    body = keysHtml(source, st);
    privacy = `Your keys stay on this device and go only to ${HELP[source.id].vendor}.`;
  }
  const dist = st?.device ? stationDistance(ctx.state.settings.location, st.device) : null;
  $('station').innerHTML = `<div class="station">
<div class="pick" role="group" aria-label="Station type" style="flex-direction:column;align-items:stretch">${picker}</div>
${body}
${st?.device ? `<p class="msg" role="status">Using <b>${esc(st.device.label)}</b>.</p>` : ''}
${dist ? `<p class="msg${dist.warn ? ' warn' : ''}" role="status">${esc(dist.text)}</p>` : ''}
${privacy ? `<p class="note">${esc(privacy)}</p>` : ''}
${st ? '<div class="pick"><button class="btn" type="button" id="stForget">Forget station</button></div>' : ''}
</div>`;
}

// draw() replaces the panel, so the pressed control is gone: put focus back on its replacement.
function focusIn(selector) {
  $('station').querySelector(selector)?.focus();
}

function chooseSource(id) {
  const st = station();
  if (st?.source === id) return;
  clearStationCache(st);
  devices = []; status = ''; error = ''; csv = null; csvMsg = '';
  ctx.state.settings.station = { source: id, creds: {}, device: null };
  ctx.save();
  ctx.onChange();
  draw();
  focusIn(`button[data-src="${id}"]`);
}

async function testConnection() {
  const st = station();
  const source = getSource(st.source);
  const missing = source.fields.find((f) => !st.creds[f.key]?.trim());
  if (missing) { error = `Fill in the ${missing.label} first.`; status = ''; draw(); return; }
  busy = true; error = ''; status = 'Testing the connection…'; devices = [];
  draw();
  const result = await testKeys(source, st.creds, {
    fetchFn: withTimeout((...a) => fetch(...a), 20000),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    timeZone: tz(),
    now: Date.now(),
  });
  // A rotated token (Netatmo) is saved whether or not the rest of the test worked: the old one is spent.
  const cur = station();
  if (result.creds && cur && cur.source === st.source) { cur.creds = { ...result.creds }; ctx.save(); }
  if (result.error) {
    status = '';
    error = result.error;
  } else {
    ctx.onChange(); // working keys: read the station afresh on the next page
    devices = result.devices;
    status = devices.length ? `Connected. ${devices.length === 1 ? 'Found 1 station.' : `Found ${devices.length} stations.`}` : 'Connected, but no stations were found on this account.';
  }
  busy = false;
  draw();
  $('stTest')?.focus();
}

function pickDevice(i) {
  const d = devices[i];
  if (!d) return;
  const st = station();
  if (st.device && st.device.id !== d.id) clearStationCache(st);
  st.device = deviceToSave(d);
  ctx.save();
  ctx.onChange();
  draw();
  focusIn(`button[data-dev="${i}"]`);
}

function forget() {
  const st = station();
  if (!window.confirm('Forget this station? Its keys and saved readings are removed from this device.')) return;
  clearStationCache(st);
  ctx.state.settings.station = null;
  devices = []; status = ''; error = ''; csv = null; csvMsg = '';
  ctx.save();
  ctx.onChange();
  draw();
  focusIn('button[data-src]'); // the source list
}

async function onFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  error = ''; csvMsg = ''; csv = null;
  try {
    const parsed = parseCsv(await file.text());
    if (parsed.columns.length < 2 || parsed.rows.length === 0) error = 'That file has no data rows. Choose a CSV with a header row.';
    else csv = { name: file.name, ...parsed };
  } catch {
    error = "Couldn't read that file.";
  }
  draw();
}

function importCsv(e) {
  e.preventDefault();
  const v = (id) => $(id).value;
  const map = { time: v('cm-time'), temp: v('cm-temp'), tempUnit: v('cm-tempUnit'), rain: v('cm-rain') || null, rainUnit: v('cm-rainUnit'), rainKind: v('cm-rainKind'), leafWet: v('cm-leaf') || null };
  const readings = fromMapping(csv.rows, map, tz());
  const days = [...toDays(readings, tz()).values()].filter((d) => d.coverage >= GOOD_COVERAGE);
  if (days.length === 0) {
    csvMsg = '';
    error = 'No usable days found. Check that the date and temperature columns are the right ones.';
    draw();
    return;
  }
  const st = { source: 'file', creds: {}, device: { id: 'file', label: csv.name } };
  clearStationCache(station()); // a new file replaces the old one, and any other station's readings
  cacheFileImport(st, readings, tz());
  ctx.state.settings.station = st;
  ctx.save();
  ctx.onChange();
  error = '';
  csvMsg = `Imported ${days.length} ${days.length === 1 ? 'day' : 'days'} from ${csv.name}.`;
  csv = null;
  draw();
}

function wire() {
  if (wired) return;
  wired = true;
  const root = $('station');
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.src) chooseSource(b.dataset.src);
    else if (b.id === 'stTest') testConnection();
    else if (b.dataset.dev !== undefined) pickDevice(Number(b.dataset.dev));
    else if (b.id === 'stForget') forget();
  });
  root.addEventListener('input', (e) => {
    const key = e.target.dataset?.key;
    const st = station();
    if (!key || !st) return;
    st.creds[key] = e.target.value.trim();
    ctx.save();
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'stFile') onFile(e); });
  root.addEventListener('submit', (e) => { if (e.target.id === 'csvForm') importCsv(e); });
}

export function showStationSetup(c) {
  ctx = c;
  wire();
  error = ''; status = '';
  draw();
}
