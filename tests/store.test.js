import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, saveSettings, parseOverride, validateGroup } from '../js/store.js';

const memory = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
};

const DEFAULTS = {
  version: 1,
  location: null,
  groups: [
    { id: 'apples', name: 'Apples', crop: 'apple', firstBloom: null, petalFall: null },
    { id: 'pears', name: 'Pears', crop: 'pear', firstBloom: null, petalFall: null },
  ],
  selectedGroupId: 'apples',
  overrides: {},
};

const form = (over = {}) => ({ max: '', min: '', rain: '', dew: false, ...over });

test('loadSettings returns defaults when nothing is stored', () => {
  assert.deepEqual(loadSettings(memory()), DEFAULTS);
});

test('loadSettings returns fresh defaults that callers can mutate safely', () => {
  const a = loadSettings(memory());
  a.groups.push({ id: 'x' });
  assert.deepEqual(loadSettings(memory()), DEFAULTS);
});

test('loadSettings returns defaults for corrupt JSON without throwing', () => {
  assert.deepEqual(loadSettings(memory({ 'fbf.settings': '{not json' })), DEFAULTS);
});

test('loadSettings returns defaults for a non-object or wrong-version payload', () => {
  assert.deepEqual(loadSettings(memory({ 'fbf.settings': 'null' })), DEFAULTS);
  assert.deepEqual(loadSettings(memory({ 'fbf.settings': '{"version":2}' })), DEFAULTS);
});

test('loadSettings reads the fbf.settings key', () => {
  const stored = { ...DEFAULTS, location: { lat: 38.4, lon: -122.8, label: 'Sebastopol' } };
  const storage = memory({ 'fbf.settings': JSON.stringify(stored) });
  assert.deepEqual(loadSettings(storage), stored);
});

test('saveSettings then loadSettings round-trips under fbf.settings', () => {
  const storage = memory();
  const s = {
    ...DEFAULTS,
    location: { lat: 38.4, lon: -122.8, label: 'Sebastopol' },
    groups: [{ id: 'apples', name: 'Apples', crop: 'apple', firstBloom: '2027-04-01', petalFall: '2027-04-20' }],
    overrides: { '2027-04-02': { max: 70, dew: true } },
  };
  saveSettings(s, storage);
  assert.ok(storage.data.has('fbf.settings'));
  assert.deepEqual(loadSettings(storage), s);
});

test('saveSettings returns undefined', () => {
  assert.equal(saveSettings(DEFAULTS, memory()), undefined);
});

test('parseOverride omits blank fields and keeps a valid partial override', () => {
  assert.deepEqual(
    parseOverride({ rain: '0.12', max: '', min: '', dew: true }),
    { ok: true, value: { rain: 0.12, dew: true } },
  );
});

test('parseOverride trims whitespace and treats whitespace-only as blank', () => {
  assert.deepEqual(
    parseOverride({ max: '  71 ', min: '   ', rain: ' 0 ', dew: false }),
    { ok: true, value: { max: 71, rain: 0 } },
  );
});

test('parseOverride omits dew unless it is true', () => {
  assert.deepEqual(parseOverride(form({ max: '70' })), { ok: true, value: { max: 70 } });
  assert.deepEqual(parseOverride(form({ dew: true })), { ok: true, value: { dew: true } });
});

test('parseOverride returns an empty value for an all-blank form', () => {
  assert.deepEqual(parseOverride(form()), { ok: true, value: {} });
});

test('parseOverride rejects non-numbers on each numeric field', () => {
  for (const field of ['max', 'min', 'rain']) {
    const r = parseOverride(form({ [field]: 'warm' }));
    assert.deepEqual(r, { ok: false, errors: { [field]: 'Enter a number, or leave it blank' } });
  }
});

test('parseOverride rejects non-finite numbers', () => {
  assert.equal(parseOverride(form({ max: 'Infinity' })).ok, false);
  assert.equal(parseOverride(form({ rain: 'NaN' })).ok, false);
});

test('parseOverride accepts any value Number() parses to a finite number', () => {
  assert.deepEqual(parseOverride(form({ max: '0x10' })), { ok: true, value: { max: 16 } });
});

test('parseOverride reports a negative rain', () => {
  assert.deepEqual(
    parseOverride(form({ rain: '-0.1' })),
    { ok: false, errors: { rain: "Rain can't be negative" } },
  );
});

test('parseOverride reports low above high on min', () => {
  assert.deepEqual(
    parseOverride(form({ max: '60', min: '70' })),
    { ok: false, errors: { min: 'Low is above the high' } },
  );
});

test('parseOverride allows low equal to high', () => {
  assert.deepEqual(parseOverride(form({ max: '60', min: '60' })), { ok: true, value: { max: 60, min: 60 } });
});

test('parseOverride fills a blank high from the service value before comparing', () => {
  assert.deepEqual(
    parseOverride(form({ min: '70' }), { max: 65, min: 50 }),
    { ok: false, errors: { min: 'Low is above the high' } },
  );
});

test('parseOverride fills a blank low from the service value before comparing', () => {
  assert.deepEqual(
    parseOverride(form({ max: '60' }), { max: 75, min: 62 }),
    { ok: false, errors: { min: 'Low is above the high' } },
  );
  assert.deepEqual(
    parseOverride(form({ max: '60' }), { max: 75, min: 50 }),
    { ok: true, value: { max: 60 } },
  );
});

test('parseOverride reports several field errors together', () => {
  assert.deepEqual(
    parseOverride(form({ max: 'x', rain: '-1' })),
    { ok: false, errors: { max: 'Enter a number, or leave it blank', rain: "Rain can't be negative" } },
  );
});

test('validateGroup reports an empty or whitespace-only name', () => {
  const g = { id: 'g', name: '', crop: 'apple', firstBloom: null, petalFall: null };
  assert.equal(validateGroup(g), 'Give this group a name');
  assert.equal(validateGroup({ ...g, name: '   ' }), 'Give this group a name');
});

test('validateGroup checks the name before the dates', () => {
  const g = { id: 'g', name: ' ', crop: 'pear', firstBloom: '2027-04-10', petalFall: '2027-04-01' };
  assert.equal(validateGroup(g), 'Give this group a name');
});

test('validateGroup reports petal fall before first bloom', () => {
  const g = { id: 'g', name: 'Pears', crop: 'pear', firstBloom: '2027-04-10', petalFall: '2027-04-09' };
  assert.equal(validateGroup(g), 'Petal fall is before first bloom');
});

test('validateGroup allows petal fall on the same day as first bloom', () => {
  const g = { id: 'g', name: 'Pears', crop: 'pear', firstBloom: '2027-04-10', petalFall: '2027-04-10' };
  assert.equal(validateGroup(g), null);
});

test('validateGroup skips the date check when either date is null', () => {
  const base = { id: 'g', name: 'Pears', crop: 'pear' };
  assert.equal(validateGroup({ ...base, firstBloom: null, petalFall: '2027-04-01' }), null);
  assert.equal(validateGroup({ ...base, firstBloom: '2027-04-10', petalFall: null }), null);
});

test('validateGroup returns null for a fine group', () => {
  const g = { id: 'g', name: 'Apples', crop: 'apple', firstBloom: '2027-04-01', petalFall: '2027-04-25' };
  assert.equal(validateGroup(g), null);
});
