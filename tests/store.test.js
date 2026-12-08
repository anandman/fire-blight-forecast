import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, saveSettings, parseOverride, parseSpray, validateGroup, newSeasonEdit } from '../js/store.js';

const memory = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
};

const broken = () => ({
  getItem() { throw new Error('SecurityError'); },
  setItem() { throw new Error('QuotaExceededError'); },
});

const stored = (value) => memory({ 'fbf.settings': typeof value === 'string' ? value : JSON.stringify(value) });

const DEFAULTS = {
  version: 1,
  location: null,
  groups: [
    { id: 'apples', name: 'Apples', crop: 'apple', greenTip: null, firstBloom: null, petalFall: null, sprays: [] },
    { id: 'pears', name: 'Pears', crop: 'pear', greenTip: null, firstBloom: null, petalFall: null, sprays: [] },
  ],
  selectedGroupId: 'apples',
  overrides: {},
  station: null,
  chill: { start: '11-01' },
  moth: { biofix: [null, null, null] },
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
  assert.deepEqual(loadSettings(stored('{not json')), DEFAULTS);
});

test('loadSettings returns defaults for a non-object or wrong-version payload', () => {
  assert.deepEqual(loadSettings(stored('null')), DEFAULTS);
  assert.deepEqual(loadSettings(stored('{"version":2}')), DEFAULTS);
});

test('loadSettings returns defaults when getItem throws', () => {
  assert.deepEqual(loadSettings(broken()), DEFAULTS);
});

test('loadSettings returns defaults when the localStorage getter throws', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('SecurityError'); },
  });
  try {
    assert.deepEqual(loadSettings(), DEFAULTS);
    assert.equal(saveSettings(DEFAULTS), false);
  } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    else delete globalThis.localStorage;
  }
});

test('loadSettings with no storage available returns defaults', () => {
  assert.deepEqual(loadSettings(), DEFAULTS);
});

test('loadSettings reads the fbf.settings key', () => {
  const value = { ...DEFAULTS, location: { lat: 38.4, lon: -122.8, label: 'Sebastopol' } };
  assert.deepEqual(loadSettings(stored(value)), value);
});

test('loadSettings drops non-object group entries', () => {
  const s = loadSettings(stored({ ...DEFAULTS, groups: [null, 'x', 7, DEFAULTS.groups[0]] }));
  assert.deepEqual(s.groups, [DEFAULTS.groups[0]]);
});

test('loadSettings falls back to default groups when groups is empty or invalid', () => {
  for (const groups of [[], [null], 'apples', {}]) {
    assert.deepEqual(loadSettings(stored({ ...DEFAULTS, groups })).groups, DEFAULTS.groups);
  }
});

test('loadSettings points selectedGroupId at the first group when it matches none', () => {
  assert.equal(loadSettings(stored({ ...DEFAULTS, selectedGroupId: 'plums' })).selectedGroupId, 'apples');
  const onlyPears = { ...DEFAULTS, groups: [DEFAULTS.groups[1]], selectedGroupId: 'apples' };
  assert.equal(loadSettings(stored(onlyPears)).selectedGroupId, 'pears');
});

test('loadSettings replaces non-object overrides with {}', () => {
  for (const overrides of [[], null, 'x', 3]) {
    assert.deepEqual(loadSettings(stored({ ...DEFAULTS, overrides })).overrides, {});
  }
});

test('loadSettings keeps location only when lat and lon are finite numbers', () => {
  for (const location of [{ lat: '38', lon: -122 }, { lat: 38 }, { lat: null, lon: -122 }]) {
    assert.equal(loadSettings(stored({ ...DEFAULTS, location })).location, null);
  }
  const ok = { lat: 38.4, lon: -122.8, label: 'Sebastopol' };
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, location: ok })).location, ok);
});

test('saveSettings then loadSettings round-trips under fbf.settings', () => {
  const storage = memory();
  const s = {
    ...DEFAULTS,
    location: { lat: 38.4, lon: -122.8, label: 'Sebastopol' },
    groups: [{ id: 'apples', name: 'Apples', crop: 'apple', greenTip: null, firstBloom: '2027-04-01', petalFall: '2027-04-20', sprays: [] }],
    overrides: { '2027-04-02': { max: 70, dew: true } },
  };
  assert.equal(saveSettings(s, storage), true);
  assert.ok(storage.data.has('fbf.settings'));
  assert.deepEqual(loadSettings(storage), s);
});

test('saveSettings returns true when the write succeeds', () => {
  assert.equal(saveSettings(DEFAULTS, memory()), true);
});

test('saveSettings returns false when setItem throws', () => {
  assert.equal(saveSettings(DEFAULTS, broken()), false);
});

test('saveSettings returns false with no storage available instead of throwing', () => {
  assert.equal(saveSettings(DEFAULTS), false);
});

test('parseOverride with no arguments returns an empty value', () => {
  assert.deepEqual(parseOverride(), { ok: true, value: {} });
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

test('parseOverride accepts plain decimal numbers with optional sign', () => {
  assert.deepEqual(parseOverride(form({ max: '+71.5', min: '-3', rain: '.25' })),
    { ok: true, value: { max: 71.5, min: -3, rain: 0.25 } });
});

test('parseOverride rejects hex and exponent notation', () => {
  for (const text of ['0x10', '1e3']) {
    assert.deepEqual(
      parseOverride(form({ max: text })),
      { ok: false, errors: { max: 'Enter a number, or leave it blank' } },
    );
  }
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

test('loadSettings keeps a location time zone and town anchor', () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const loc = { lat: 38.4, lon: -122.8, label: 'Near Sebastopol', timezone: 'America/Los_Angeles',
    town: { label: 'Sebastopol, California', lat: 38.402, lon: -122.824 } };
  saveSettings({ version: 1, location: loc, groups: [{ id: 'a', name: 'A', crop: 'apple', firstBloom: null, petalFall: null }], selectedGroupId: 'a', overrides: {} }, st);
  assert.deepEqual(loadSettings(st).location, loc);
});

test('loadSettings drops a bad time zone or town', () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveSettings({ version: 1, location: { lat: 38.4, lon: -122.8, label: 'x', timezone: 5, town: { label: 'y', lat: 'a', lon: 1 } }, groups: [], overrides: {} }, st);
  assert.deepEqual(loadSettings(st).location, { lat: 38.4, lon: -122.8, label: 'x' });
});

test('loadSettings drops an unknown time zone but keeps the location', () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveSettings({ version: 1, location: { lat: 38.4, lon: -122.8, label: 'x', timezone: 'Mars/Olympus' }, groups: [], overrides: {} }, st);
  assert.deepEqual(loadSettings(st).location, { lat: 38.4, lon: -122.8, label: 'x' });
});

test('newSeasonEdit clears petal fall when a new first bloom is later', () => {
  const g = { id: 'g', name: 'Apples', crop: 'apple', firstBloom: '2027-04-02', petalFall: '2026-04-25' };
  assert.deepEqual(newSeasonEdit(g, 'firstBloom'), { group: { ...g, petalFall: null }, cleared: true });
  assert.equal(validateGroup(newSeasonEdit(g, 'firstBloom').group), null);
});

test('newSeasonEdit leaves other edits alone, so validateGroup still refuses a petal fall before first bloom', () => {
  const g = { id: 'g', name: 'Apples', crop: 'apple', firstBloom: '2027-04-02', petalFall: '2027-03-25' };
  assert.deepEqual(newSeasonEdit(g, 'petalFall'), { group: g, cleared: false });
  assert.equal(validateGroup(newSeasonEdit(g, 'petalFall').group), 'Petal fall is before first bloom');
  const ok = { ...g, petalFall: '2027-04-20' };
  assert.deepEqual(newSeasonEdit(ok, 'firstBloom'), { group: ok, cleared: false });
  const blank = { ...g, petalFall: null };
  assert.deepEqual(newSeasonEdit(blank, 'firstBloom'), { group: blank, cleared: false });
});

const v1 = () => ({
  version: 1,
  location: { lat: 38.4, lon: -122.8, label: 'Sebastopol' },
  groups: [{ id: 'apples', name: 'Apples', crop: 'apple', firstBloom: '2027-04-01', petalFall: null }],
  selectedGroupId: 'apples',
  overrides: {},
});

test('loadSettings loads v1-shaped settings with station null and sprays []', () => {
  const s = loadSettings(stored(v1()));
  assert.equal(s.version, 1);
  assert.equal(s.station, null);
  assert.deepEqual(s.groups, [{ ...v1().groups[0], greenTip: null, sprays: [] }]);
});

const station = { source: 'ambient', creds: { apiKey: 'a', appKey: 'b' }, device: { id: 'AA:BB', label: 'Yard', lat: 38.509, lon: -122.813 } };

test('loadSettings keeps a well-formed station', () => {
  assert.deepEqual(loadSettings(stored({ ...v1(), station })).station, station);
  const bare = { source: 'ecowitt', creds: {}, device: null };
  assert.deepEqual(loadSettings(stored({ ...v1(), station: bare })).station, bare);
});

test('loadSettings keeps device lat/lon only when both are finite numbers', () => {
  const d = (extra) => ({ ...station, device: { id: 'x', label: 'y', ...extra } });
  assert.deepEqual(loadSettings(stored({ ...v1(), station: d({ lat: 1, lon: 2 }) })).station.device, { id: 'x', label: 'y', lat: 1, lon: 2 });
  assert.deepEqual(loadSettings(stored({ ...v1(), station: d({ lat: 1 }) })).station.device, { id: 'x', label: 'y' });
  assert.deepEqual(loadSettings(stored({ ...v1(), station: d({ lat: 1, lon: 'z' }) })).station.device, { id: 'x', label: 'y' });
});

test('loadSettings turns a malformed station into null', () => {
  for (const bad of [
    'x', [], { creds: {}, device: null }, { source: '', creds: {}, device: null },
    { source: 'ambient', creds: { a: 1 }, device: null },
    { source: 'ambient', creds: [], device: null },
    { source: 'ambient', creds: {}, device: { label: 'no id' } },
    { source: 'ambient', creds: {}, device: 'x' },
  ]) {
    assert.equal(loadSettings(stored({ ...v1(), station: bad })).station, null, JSON.stringify(bad));
  }
});

const withSprays = (sprays) => loadSettings(stored({ ...v1(), groups: [{ ...v1().groups[0], sprays }] })).groups[0].sprays;

test('loadSettings keeps good sprays sorted by date', () => {
  assert.deepEqual(
    withSprays([{ date: '2027-04-10', efficacy: 80 }, { date: '2027-04-02', efficacy: 100 }]),
    [{ date: '2027-04-02', efficacy: 100 }, { date: '2027-04-10', efficacy: 80 }],
  );
});

test('loadSettings drops sprays with bad dates or efficacy outside (0,100]', () => {
  assert.deepEqual(withSprays([
    null, 'x', { date: '2027-02-30', efficacy: 50 }, { date: '04/02/2027', efficacy: 50 },
    { date: '2027-04-02', efficacy: 0 }, { date: '2027-04-03', efficacy: 101 },
    { date: '2027-04-04', efficacy: '50' }, { date: '2027-04-05', efficacy: NaN },
    { date: '2027-04-06', efficacy: 0.5 }, { date: '2027-04-07', efficacy: 100 },
  ]), [{ date: '2027-04-06', efficacy: 0.5 }, { date: '2027-04-07', efficacy: 100 }]);
  assert.deepEqual(withSprays('nope'), []);
});

test('loadSettings keeps the last spray when a date repeats', () => {
  assert.deepEqual(
    withSprays([{ date: '2027-04-02', efficacy: 40 }, { date: '2027-04-02', efficacy: 90 }]),
    [{ date: '2027-04-02', efficacy: 90 }],
  );
});

test('parseSpray requires a valid date', () => {
  for (const date of [undefined, '', '  ', '2027-13-01', '2027-02-30', 'tomorrow']) {
    assert.deepEqual(parseSpray({ date, efficacy: '' }), { ok: false, errors: { date: 'Pick the day you sprayed' } });
  }
});

test('parseSpray treats a blank efficacy as 100', () => {
  assert.deepEqual(parseSpray({ date: '2027-04-02', efficacy: '' }), { ok: true, value: { date: '2027-04-02', efficacy: 100 } });
  assert.deepEqual(parseSpray({ date: '2027-04-02' }), { ok: true, value: { date: '2027-04-02', efficacy: 100 } });
  assert.deepEqual(parseSpray({ date: '2027-04-02', efficacy: '  ' }).value.efficacy, 100);
});

test('parseSpray accepts decimals in (0, 100] and rejects the rest', () => {
  assert.equal(parseSpray({ date: '2027-04-02', efficacy: '72.5' }).value.efficacy, 72.5);
  assert.equal(parseSpray({ date: '2027-04-02', efficacy: '100' }).value.efficacy, 100);
  assert.equal(parseSpray({ date: '2027-04-02', efficacy: 60 }).value.efficacy, 60);
  assert.equal(parseSpray({ date: '2027-04-02', efficacy: '0.5' }).value.efficacy, 0.5); // the message says "more than 0"
  const msg = 'Enter a percentage more than 0, up to 100, or leave it blank for 100';
  for (const efficacy of ['0', '-5', '100.5', '101', 'abc', '1e2', '0x10']) {
    assert.deepEqual(parseSpray({ date: '2027-04-02', efficacy }), { ok: false, errors: { efficacy: msg } }, efficacy);
  }
});

test('parseSpray reports date and efficacy errors together', () => {
  const r = parseSpray({ date: '', efficacy: 'x' });
  assert.deepEqual(Object.keys(r.errors).sort(), ['date', 'efficacy']);
});

test('green tip: saved date round-trips; a bad or missing value loads as null', () => {
  const g = (extra) => ({ ...v1(), groups: [{ ...v1().groups[0], ...extra }] });
  assert.equal(loadSettings(stored(g({ greenTip: '2027-03-01' }))).groups[0].greenTip, '2027-03-01');
  assert.equal(loadSettings(stored(g({ greenTip: 'x' }))).groups[0].greenTip, null);
  assert.equal(loadSettings(stored(g({ greenTip: '2027-02-30' }))).groups[0].greenTip, null);
  assert.equal(loadSettings(stored(g({}))).groups[0].greenTip, null);
});

test('validateGroup reports a green tip after first bloom', () => {
  const g = { id: 'g', name: 'Apples', crop: 'apple', firstBloom: '2027-04-01', petalFall: null };
  assert.equal(validateGroup({ ...g, greenTip: '2027-04-02' }), 'Green tip is after first bloom');
  assert.equal(validateGroup({ ...g, greenTip: '2027-04-01' }), null);
  assert.equal(validateGroup({ ...g, greenTip: '2027-04-02', firstBloom: null }), null);
  assert.equal(validateGroup({ ...g, greenTip: null }), null);
});

test('chill start: default 11-01, kept when a real month-day, else default; old settings load with the default', () => {
  const { chill, ...old } = DEFAULTS;
  assert.deepEqual(loadSettings(stored(old)).chill, { start: '11-01' });
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, chill: { start: '10-15' } })).chill, { start: '10-15' });
  for (const ok of ['08-01', '12-31', '10-15']) assert.deepEqual(loadSettings(stored({ ...DEFAULTS, chill: { start: ok } })).chill, { start: ok });
  for (const bad of ['02-29', '03-01', '07-31', '09-31', '13-01', '02-30', '2026-11-01', '11-1', 5, null, undefined]) {
    assert.deepEqual(loadSettings(stored({ ...DEFAULTS, chill: { start: bad } })).chill, { start: '11-01' }, String(bad));
  }
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, chill: 'x' })).chill, { start: '11-01' });
});

test('moth biofix: exactly three entries, real dates kept, anything else null; old settings load with three nulls', () => {
  const { moth, ...old } = DEFAULTS;
  assert.deepEqual(loadSettings(stored(old)).moth, { biofix: [null, null, null] });
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, moth: { biofix: ['2027-04-03', null, '2027-08-01'] } })).moth.biofix, ['2027-04-03', null, '2027-08-01']);
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, moth: { biofix: ['2027-04-03'] } })).moth.biofix, ['2027-04-03', null, null]);
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, moth: { biofix: ['2027-04-03', '2027-02-30', 5, '2027-09-01'] } })).moth.biofix, ['2027-04-03', null, null]);
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, moth: { biofix: 'x' } })).moth.biofix, [null, null, null]);
  assert.deepEqual(loadSettings(stored({ ...DEFAULTS, moth: 3 })).moth.biofix, [null, null, null]);
  assert.equal(loadSettings(stored(old)).version, 1);
});

test('newSeasonEdit: next year\'s green tip clears last season\'s first bloom and petal fall', () => {
  const g = { id: 'g', name: 'Apples', crop: 'apple', greenTip: '2027-03-01', firstBloom: '2026-04-02', petalFall: '2026-04-25' };
  assert.equal(validateGroup(g), 'Green tip is after first bloom');
  const edit = newSeasonEdit(g, 'greenTip');
  assert.deepEqual(edit, { group: { ...g, firstBloom: null, petalFall: null }, cleared: true });
  assert.equal(validateGroup(edit.group), null);
});

test('newSeasonEdit: a green tip after first bloom in the same year is still refused', () => {
  const g = { id: 'g', name: 'Apples', crop: 'apple', greenTip: '2027-04-10', firstBloom: '2027-04-02', petalFall: null };
  assert.deepEqual(newSeasonEdit(g, 'greenTip'), { group: g, cleared: false });
  assert.equal(validateGroup(newSeasonEdit(g, 'greenTip').group), 'Green tip is after first bloom');
  // editing another field never clears the bloom dates because of the green tip
  const stale = { ...g, greenTip: '2027-03-01', firstBloom: '2026-04-02' };
  assert.deepEqual(newSeasonEdit(stale, 'petalFall'), { group: stale, cleared: false });
});
