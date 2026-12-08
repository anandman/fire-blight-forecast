// Settings storage and override validation. Overrides are keyed by date and shared by all bloom groups.
import { validTimeZone } from './dates.js';
const KEY = 'fbf.settings';

const defaultGroups = () => [
  { id: 'apples', name: 'Apples', crop: 'apple', greenTip: null, firstBloom: null, petalFall: null, sprays: [] },
  { id: 'pears', name: 'Pears', crop: 'pear', greenTip: null, firstBloom: null, petalFall: null, sprays: [] },
];

const defaults = () => ({
  version: 1,
  location: null,
  groups: defaultGroups(),
  selectedGroupId: 'apples',
  overrides: {},
  station: null,
  chill: { start: '11-01' },
  moth: { biofix: [null, null, null] },
});

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function sanitizeLocation(loc) {
  if (!isObject(loc) || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) return null;
  const out = { lat: loc.lat, lon: loc.lon, label: typeof loc.label === 'string' ? loc.label : '' };
  // The location's IANA time zone, learned from the first weather fetch.
  if (validTimeZone(loc.timezone)) out.timezone = loc.timezone;
  // The town last picked in search, so a nearby map pin can still read "Near <town>".
  const t = loc.town;
  if (isObject(t) && typeof t.label === 'string' && Number.isFinite(t.lat) && Number.isFinite(t.lon)) {
    out.town = { label: t.label, lat: t.lat, lon: t.lon };
  }
  return out;
}

const isIsoDate = (x) => {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const [y, m, d] = x.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === x;
};

const DEFAULT_CHILL_START = '11-01';

// 'MM-DD' naming a real day from August to December (a chill season starts in autumn); anything else is the default.
function sanitizeChill(c) {
  const s = isObject(c) ? c.start : null;
  const ok = typeof s === 'string' && /^\d{2}-\d{2}$/.test(s) && isIsoDate(`2025-${s}`) && Number(s.slice(0, 2)) >= 8;
  return { start: ok ? s : DEFAULT_CHILL_START };
}

// Exactly three biofix dates (first biofix, second flight, third flight); anything that is not a real date is null.
function sanitizeMoth(m) {
  const list = isObject(m) && Array.isArray(m.biofix) ? m.biofix : [];
  return { biofix: [0, 1, 2].map((i) => (isIsoDate(list[i]) ? list[i] : null)) };
}

// Bad entries are dropped; a repeated date keeps the last one; the result is sorted by date.
function sanitizeSprays(list) {
  if (!Array.isArray(list)) return [];
  const byDate = new Map();
  for (const s of list) {
    if (!isObject(s) || !isIsoDate(s.date)) continue;
    if (typeof s.efficacy !== 'number' || !(s.efficacy > 0 && s.efficacy <= 100)) continue;
    byDate.set(s.date, { date: s.date, efficacy: s.efficacy });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// Extra string fields a source's listDevices returns and its fetchReadings needs (Netatmo's module ids and the
// station's time zone, which Weather Underground also reads). Anything else on a stored device is dropped.
const DEVICE_EXTRAS = ['outdoorId', 'rainId', 'timezone'];

function sanitizeDevice(d) {
  if (!isObject(d) || typeof d.id !== 'string' || typeof d.label !== 'string') return undefined;
  const out = { id: d.id, label: d.label };
  if (Number.isFinite(d.lat) && Number.isFinite(d.lon)) {
    out.lat = d.lat;
    out.lon = d.lon;
  }
  for (const k of DEVICE_EXTRAS) {
    if (typeof d[k] !== 'string' || d[k] === '') continue;
    if (k === 'timezone' && !validTimeZone(d[k])) continue;
    out[k] = d[k];
  }
  return out;
}

// A malformed station is dropped whole (null): the page then runs on the weather service alone.
function sanitizeStation(st) {
  if (!isObject(st) || typeof st.source !== 'string' || st.source === '') return null;
  if (!isObject(st.creds) || !Object.values(st.creds).every((v) => typeof v === 'string')) return null;
  let device = null;
  if (st.device != null) {
    device = sanitizeDevice(st.device);
    if (device === undefined) return null;
  }
  return { source: st.source, creds: { ...st.creds }, device };
}

function sanitize(parsed) {
  const groups = Array.isArray(parsed.groups)
    ? parsed.groups.filter(isObject).map((g) => ({ ...g, greenTip: isIsoDate(g.greenTip) ? g.greenTip : null, sprays: sanitizeSprays(g.sprays) }))
    : [];
  const finalGroups = groups.length > 0 ? groups : defaultGroups();
  const selected = finalGroups.some((g) => g.id === parsed.selectedGroupId)
    ? parsed.selectedGroupId
    : finalGroups[0].id;
  return {
    version: 1,
    location: sanitizeLocation(parsed.location),
    groups: finalGroups,
    selectedGroupId: selected,
    overrides: isObject(parsed.overrides) ? parsed.overrides : {},
    station: sanitizeStation(parsed.station),
    chill: sanitizeChill(parsed.chill),
    moth: sanitizeMoth(parsed.moth),
  };
}

// Never throws: blocked storage, a throwing getter, corrupt JSON or a wrong shape all give the defaults.
export function loadSettings(storage) {
  try {
    const store = storage ?? globalThis.localStorage;
    const raw = store.getItem(KEY);
    if (raw == null) return defaults();
    const parsed = JSON.parse(raw);
    if (!isObject(parsed) || parsed.version !== 1) return defaults();
    return sanitize(parsed);
  } catch {
    return defaults();
  }
}

// Never throws: returns true when saved, false on any failure (quota, blocked storage, no storage).
export function saveSettings(s, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

const num = (x) => {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x !== 'string') return null;
  const t = x.trim();
  return DECIMAL.test(t) ? Number(t) : null;
};

export function parseOverride(form = {}, service = {}) {
  const errors = {};
  const value = {};

  for (const field of ['max', 'min', 'rain']) {
    const text = String(form[field] ?? '').trim();
    if (text === '') continue;
    const n = num(text);
    if (n === null) errors[field] = 'Enter a number, or leave it blank';
    else value[field] = n;
  }
  if (!errors.rain && value.rain !== undefined && value.rain < 0) {
    errors.rain = "Rain can't be negative";
  }
  if (!errors.max && !errors.min) {
    const hi = value.max ?? num(service.max);
    const lo = value.min ?? num(service.min);
    if (hi !== null && lo !== null && lo > hi) errors.min = 'Low is above the high';
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (form.dew === true) value.dew = true;
  return { ok: true, value };
}

const SPRAY_DATE_ERROR = 'Pick the day you sprayed';
const SPRAY_EFFICACY_ERROR = 'Enter a percentage more than 0, up to 100, or leave it blank for 100';

export function parseSpray(form = {}) {
  const errors = {};
  const date = String(form.date ?? '').trim();
  if (!isIsoDate(date)) errors.date = SPRAY_DATE_ERROR;
  let efficacy = 100;
  if (String(form.efficacy ?? '').trim() !== '') {
    const n = num(form.efficacy);
    if (n === null || !(n > 0 && n <= 100)) errors.efficacy = SPRAY_EFFICACY_ERROR;
    else efficacy = n;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { date, efficacy } };
}

export function validateGroup(g) {
  if (String(g.name ?? '').trim() === '') return 'Give this group a name';
  if (g.firstBloom != null && g.petalFall != null && g.petalFall < g.firstBloom) {
    return 'Petal fall is before first bloom';
  }
  if (g.greenTip != null && g.firstBloom != null && g.greenTip > g.firstBloom) {
    return 'Green tip is after first bloom';
  }
  return null;
}

// A first bloom later than the stored petal fall means a new season: clear petal fall instead of refusing.
// Likewise a green tip in a later year than the stored first bloom: those bloom dates are last season's, so clear
// first bloom and petal fall. Any other edit is returned unchanged, so validateGroup still refuses a petal fall
// before first bloom, or a green tip after first bloom in the same year.
export function newSeasonEdit(group, field) {
  if (field === 'firstBloom' && group.firstBloom && group.petalFall && group.petalFall < group.firstBloom) {
    return { group: { ...group, petalFall: null }, cleared: true };
  }
  if (field === 'greenTip' && group.greenTip && group.firstBloom && group.greenTip.slice(0, 4) > group.firstBloom.slice(0, 4)) {
    return { group: { ...group, firstBloom: null, petalFall: null }, cleared: true };
  }
  return { group, cleared: false };
}
