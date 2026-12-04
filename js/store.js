// Settings storage and override validation. Overrides are keyed by date and shared by all bloom groups.
import { validTimeZone } from './dates.js';
const KEY = 'fbf.settings';

const defaultGroups = () => [
  { id: 'apples', name: 'Apples', crop: 'apple', firstBloom: null, petalFall: null },
  { id: 'pears', name: 'Pears', crop: 'pear', firstBloom: null, petalFall: null },
];

const defaults = () => ({
  version: 1,
  location: null,
  groups: defaultGroups(),
  selectedGroupId: 'apples',
  overrides: {},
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

function sanitize(parsed) {
  const groups = Array.isArray(parsed.groups) ? parsed.groups.filter(isObject) : [];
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

export function validateGroup(g) {
  if (String(g.name ?? '').trim() === '') return 'Give this group a name';
  if (g.firstBloom != null && g.petalFall != null && g.petalFall < g.firstBloom) {
    return 'Petal fall is before first bloom';
  }
  return null;
}

// A first bloom later than the stored petal fall means a new season: clear petal fall instead of refusing.
// Any other edit is returned unchanged, so validateGroup still refuses a petal fall before first bloom.
export function newSeasonEdit(group, field) {
  if (field === 'firstBloom' && group.firstBloom && group.petalFall && group.petalFall < group.firstBloom) {
    return { group: { ...group, petalFall: null }, cleared: true };
  }
  return { group, cleared: false };
}
