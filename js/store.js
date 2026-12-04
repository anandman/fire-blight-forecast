// Settings storage and override validation. Overrides are keyed by date and shared by all bloom groups.
const KEY = 'fbf.settings';

const defaults = () => ({
  version: 1,
  location: null,
  groups: [
    { id: 'apples', name: 'Apples', crop: 'apple', firstBloom: null, petalFall: null },
    { id: 'pears', name: 'Pears', crop: 'pear', firstBloom: null, petalFall: null },
  ],
  selectedGroupId: 'apples',
  overrides: {},
});

// Lazy: globalThis.localStorage is read at call time, so importing this module in Node never throws.
export function loadSettings(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(KEY);
    if (raw == null) return defaults();
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== 1) return defaults();
    const d = defaults();
    return {
      version: 1,
      location: parsed.location ?? null,
      groups: Array.isArray(parsed.groups) ? parsed.groups : d.groups,
      selectedGroupId: typeof parsed.selectedGroupId === 'string' ? parsed.selectedGroupId : null,
      overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
    };
  } catch {
    return defaults();
  }
}

export function saveSettings(s, storage = globalThis.localStorage) {
  storage.setItem(KEY, JSON.stringify(s));
}

const num = (x) => (x !== null && x !== undefined && Number.isFinite(Number(x)) ? Number(x) : null);

export function parseOverride(form, service = {}) {
  const errors = {};
  const value = {};
  const read = (field) => String(form[field] ?? '').trim();

  for (const field of ['max', 'min', 'rain']) {
    const text = read(field);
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
