import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStationDays, cacheFileImport, withTimeout } from '../js/stations/load.js';
import { SOURCES, StationError } from '../js/stations/index.js';
import { localDayStart } from '../js/stations/days.js';

const LA = 'America/Los_Angeles';
const MIN5 = 300000;
const DEVICE = { id: 'AA:BB', label: 'Orchard' };
const TODAY = '2026-06-10';
const NOW = Date.UTC(2026, 5, 10, 20); // 13:00 local on TODAY

// 5-minute readings across whole local days [from, to] (inclusive dates), 60F flat, 0.01 in rain each.
function readingsFor(from, to, { upTo } = {}) {
  const out = [];
  const nextIso = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const stop = localDayStart(nextIso(to), LA);
  for (let t = localDayStart(from, LA); t < (upTo ?? stop); t += MIN5) out.push({ t, tempF: 60, rainIn: 0.01 });
  return out;
}

function memStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, v); }, m };
}

function rig({ storage = memStorage(), creds } = {}) {
  const calls = [];
  const saved = [];
  const source = SOURCES.find((s) => s.id === 'ambient');
  const original = source.fetchReadings;
  source.fetchReadings = async (c, device, startMs, endMs, deps) => {
    calls.push({ startMs, endMs, deps });
    if (rig.fail) throw rig.fail;
    const readings = readingsFor(localIso(startMs), localIso(Math.min(endMs, NOW)), { upTo: Math.min(endMs + 1, NOW) }).filter((r) => r.t >= startMs);
    return creds ? { readings, creds } : { readings };
  };
  return {
    calls, saved, storage,
    restore: () => { source.fetchReadings = original; rig.fail = null; },
    args: (over = {}) => [
      { station: { source: 'ambient', creds: { apiKey: 'k' }, device: DEVICE }, start: '2026-06-07', end: TODAY, today: TODAY, timeZone: LA, ...over },
      { storage, fetchFn: async () => { throw new Error('no direct fetch'); }, sleep: async () => {}, saveCreds: (c) => saved.push(c), now: NOW },
    ],
  };
}
const localIso = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: LA }).format(new Date(ms));

test('fetches whole local days in one call, passes timeZone/now, caches finished days only', async () => {
  const r = rig();
  try {
    const out = await loadStationDays(...r.args());
    assert.equal(out.error, null);
    assert.deepEqual([...out.days.keys()], ['2026-06-07', '2026-06-08', '2026-06-09', '2026-06-10']);
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].startMs, localDayStart('2026-06-07', LA));
    assert.equal(r.calls[0].endMs, NOW);
    assert.equal(r.calls[0].deps.timeZone, LA);
    assert.equal(r.calls[0].deps.now, NOW);
    const cached = JSON.parse(r.storage.getItem('fbf.station.ambient.AA:BB'));
    assert.deepEqual(Object.keys(cached), ['2026-06-07', '2026-06-08', '2026-06-09']);
  } finally { r.restore(); }
});

test('second call makes no request for cached days (only today)', async () => {
  const r = rig();
  try {
    await loadStationDays(...r.args());
    r.calls.length = 0;
    const out = await loadStationDays(...r.args());
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].startMs, localDayStart(TODAY, LA));
    assert.equal(out.days.size, 4);
    r.calls.length = 0;
    await loadStationDays(...r.args({ end: '2026-06-09' }));
    assert.equal(r.calls.length, 0);
  } finally { r.restore(); }
});

test('missing finished days are grouped into spans; span ending before today ends 1 ms before next midnight', async () => {
  const day = (date) => ({ date, max: 70, min: 50, rain: 0, dew: false, coverage: 1, heat: { dd40: 1, dd65: 0, dd55: 0 }, n: 288, hours: Array(24).fill(60) });
  const storage = memStorage({ 'fbf.station.ambient.AA:BB': JSON.stringify({ '2026-06-08': day('2026-06-08') }) });
  const r = rig({ storage });
  try {
    await loadStationDays(...r.args({ end: '2026-06-09' }));
    assert.equal(r.calls.length, 2);
    assert.equal(r.calls[0].startMs, localDayStart('2026-06-07', LA));
    assert.equal(r.calls[0].endMs, localDayStart('2026-06-08', LA) - 1);
    assert.equal(r.calls[1].startMs, localDayStart('2026-06-09', LA));
    assert.equal(r.calls[1].endMs, localDayStart('2026-06-10', LA) - 1);
  } finally { r.restore(); }
});

test('a poorly covered finished day is returned but not cached', async () => {
  const storage = memStorage();
  const source = SOURCES.find((s) => s.id === 'ambient');
  const original = source.fetchReadings;
  source.fetchReadings = async () => ({ readings: readingsFor('2026-06-08', '2026-06-08', { upTo: localDayStart('2026-06-08', LA) + 3 * 3600000 }) });
  try {
    const out = await loadStationDays(
      { station: { source: 'ambient', creds: {}, device: DEVICE }, start: '2026-06-08', end: '2026-06-08', today: TODAY, timeZone: LA },
      { storage, fetchFn: null, sleep: async () => {}, saveCreds: () => {}, now: NOW });
    assert.ok(out.days.get('2026-06-08').coverage < 0.8);
    assert.equal(storage.getItem('fbf.station.ambient.AA:BB'), null);
  } finally { source.fetchReadings = original; }
});

test('vendor failure: cached days in range plus error message; never rejects', async () => {
  const r = rig();
  try {
    await loadStationDays(...r.args({ end: '2026-06-09' }));
    rig.fail = new StationError('The keys were not accepted');
    let out = await loadStationDays(...r.args());
    assert.equal(out.error, 'The keys were not accepted');
    assert.deepEqual([...out.days.keys()], ['2026-06-07', '2026-06-08', '2026-06-09']);
    rig.fail = new TypeError('boom');
    out = await loadStationDays(...r.args());
    assert.equal(out.error, "Couldn't reach the station service");
    assert.equal(out.days.size, 3);
  } finally { r.restore(); }
});

test('refreshed creds are saved, also when a later span fails', async () => {
  const r = rig({ creds: { refreshToken: 'new' } });
  try {
    await loadStationDays(...r.args());
    assert.deepEqual(r.saved, [{ refreshToken: 'new' }]);
  } finally { r.restore(); }

  const storage = memStorage({ 'fbf.station.ambient.AA:BB': JSON.stringify({ '2026-06-08': { date: '2026-06-08', coverage: 1, hours: Array(24).fill(60) } }) });
  const source = SOURCES.find((s) => s.id === 'ambient');
  const original = source.fetchReadings;
  let n = 0;
  source.fetchReadings = async () => {
    n += 1;
    if (n === 1) return { readings: readingsFor('2026-06-07', '2026-06-07'), creds: { refreshToken: 'rot1' } };
    throw new StationError('Too many requests; try again in a minute');
  };
  const saved = [];
  try {
    const out = await loadStationDays(
      { station: { source: 'ambient', creds: {}, device: DEVICE }, start: '2026-06-07', end: '2026-06-09', today: TODAY, timeZone: LA },
      { storage, fetchFn: null, sleep: async () => {}, saveCreds: (c) => saved.push(c), now: NOW });
    assert.deepEqual(saved, [{ refreshToken: 'rot1' }]);
    assert.equal(out.error, 'Too many requests; try again in a minute');
    assert.ok(out.days.has('2026-06-07'));
  } finally { source.fetchReadings = original; }
});

test('storage that throws (quota, blocked) never throws', async () => {
  const bad = { getItem() { throw new Error('blocked'); }, setItem() { throw new DOMException('full', 'QuotaExceededError'); } };
  const r = rig({ storage: bad });
  try {
    const out = await loadStationDays(...r.args());
    assert.equal(out.error, null);
    assert.equal(out.days.size, 4);
    const none = await loadStationDays(...r.args().map((a, i) => (i === 1 ? { ...a, storage: undefined } : a)));
    assert.equal(none.days.size, 4);
  } finally { r.restore(); }
});

test('no device or unknown source asks for Setup', async () => {
  const deps = { storage: memStorage(), saveCreds() {}, now: NOW };
  for (const station of [null, { source: 'ambient', creds: {}, device: null }, { source: 'nope', creds: {}, device: DEVICE }]) {
    const out = await loadStationDays({ station, start: '2026-06-07', end: TODAY, today: TODAY, timeZone: LA }, deps);
    assert.equal(out.error, 'Pick your station in Setup');
    assert.equal(out.days.size, 0);
  }
});

test('file source: cache only, filled by cacheFileImport; no fetch', async () => {
  const storage = memStorage();
  const station = { source: 'file', creds: {}, device: { id: 'import', label: 'My file' } };
  cacheFileImport(station, readingsFor('2026-06-07', '2026-06-08'), LA, storage);
  const out = await loadStationDays({ station, start: '2026-06-07', end: TODAY, today: TODAY, timeZone: LA }, { storage, saveCreds() {}, now: NOW });
  assert.equal(out.error, null);
  assert.deepEqual([...out.days.keys()], ['2026-06-07', '2026-06-08']);
  assert.ok(storage.getItem('fbf.station.file.import'));
  // never throws without usable storage
  assert.doesNotThrow(() => cacheFileImport(station, [], LA, { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } }));
});

test('withTimeout: a vendor that never answers fails the load after the timeout; every day falls back', async () => {
  const hang = () => new Promise(() => {});
  const started = Date.now();
  const res = await loadStationDays(
    { station: { source: 'ambient', creds: { apiKey: 'k', applicationKey: 'a' }, device: DEVICE }, start: '2026-06-07', end: TODAY, today: TODAY, timeZone: LA },
    { storage: memStorage(), fetchFn: withTimeout(hang, 30), sleep: async () => {}, now: NOW },
  );
  assert.equal(res.error, "Couldn't reach the station service");
  assert.equal(res.days.size, 0);
  assert.ok(Date.now() - started < 2000);
});

test('withTimeout passes the request through, adds an abort signal, and aborts a hung request', async () => {
  const seen = [];
  const ok = withTimeout(async (url, init) => { seen.push([url, init]); return { status: 200 }; }, 1000);
  assert.deepEqual(await ok('https://x/y', { method: 'POST' }), { status: 200 });
  assert.equal(seen[0][0], 'https://x/y');
  assert.equal(seen[0][1].method, 'POST');
  assert.ok(seen[0][1].signal);
  let signal;
  const hung = withTimeout((url, init) => { signal = init.signal; return new Promise(() => {}); }, 20);
  await assert.rejects(hung('https://x/z'));
  assert.equal(signal.aborted, true);
});

test('a long range is read in chunks of at most 7 local days; a failing third chunk keeps the first two cached', async () => {
  const storage = memStorage();
  const source = SOURCES.find((s) => s.id === 'ambient');
  const original = source.fetchReadings;
  const calls = [];
  const saved = [];
  const progress = [];
  source.fetchReadings = async (c, device, startMs, endMs, deps) => {
    calls.push({ startMs, endMs });
    deps.onProgress?.(1, 2);
    deps.onProgress?.(2, 2);
    if (calls.length === 3) {
      const e = new StationError('Too many requests; try again in a minute');
      e.creds = { refreshToken: 'r3' };
      throw e;
    }
    return { readings: readingsFor(localIso(startMs), localIso(endMs)), creds: { refreshToken: `r${calls.length}` } };
  };
  try {
    const out = await loadStationDays(
      { station: { source: 'ambient', creds: {}, device: DEVICE }, start: '2026-05-25', end: TODAY, today: TODAY, timeZone: LA },
      { storage, fetchFn: null, sleep: async () => {}, saveCreds: (c) => saved.push(c.refreshToken), onProgress: (d, t) => progress.push([d, t]), now: NOW });
    assert.equal(calls.length, 3);
    assert.deepEqual(calls.map((c) => [localIso(c.startMs), c.startMs === localDayStart(localIso(c.startMs), LA)]),
      [['2026-05-25', true], ['2026-06-01', true], ['2026-06-08', true]]);
    assert.equal(calls[0].endMs, localDayStart('2026-06-01', LA) - 1);
    assert.equal(calls[1].endMs, localDayStart('2026-06-08', LA) - 1);
    assert.equal(calls[2].endMs, NOW);
    assert.equal(out.error, 'Too many requests; try again in a minute');
    const cached = Object.keys(JSON.parse(storage.getItem('fbf.station.ambient.AA:BB')));
    assert.equal(cached.length, 14);
    assert.equal(cached[0], '2026-05-25');
    assert.equal(cached.at(-1), '2026-06-07');
    assert.deepEqual([...out.days.keys()], cached);
    assert.deepEqual(saved, ['r1', 'r2', 'r3']);
    // progress counts on across chunks and never goes backwards
    assert.deepEqual(progress.map((p) => p[0]), [1, 2, 3, 4, 5, 6]);
    assert.ok(progress.every(([d, t]) => d <= t));
  } finally { source.fetchReadings = original; }
});

test('a range of 7 days or fewer is still one call', async () => {
  const r = rig();
  try {
    await loadStationDays(...r.args({ start: '2026-06-04' }));
    assert.equal(r.calls.length, 1);
  } finally { r.restore(); }
});

test('a cached day without hours counts as missing and is read again; file source just returns it', async () => {
  const r = rig();
  try {
    await loadStationDays(...r.args());
    const key = 'fbf.station.ambient.AA:BB';
    const cached = JSON.parse(r.storage.getItem(key));
    assert.ok(Array.isArray(cached['2026-06-08'].hours) && cached['2026-06-08'].hours.length === 24);
    delete cached['2026-06-08'].hours;
    r.storage.setItem(key, JSON.stringify(cached));
    r.calls.length = 0;
    const out = await loadStationDays(...r.args());
    assert.equal(r.calls.length, 2); // 2026-06-08 and today, not adjacent
    assert.equal(r.calls[0].startMs, localDayStart('2026-06-08', LA));
    assert.equal(out.days.get('2026-06-08').hours.length, 24);
  } finally { r.restore(); }
  const storage = memStorage({ 'fbf.station.file.import': JSON.stringify({ '2026-06-08': { date: '2026-06-08', coverage: 1, n: 3 } }) });
  const station = { source: 'file', creds: {}, device: { id: 'import', label: 'My file' } };
  const out = await loadStationDays({ station, start: '2026-06-08', end: '2026-06-08', today: TODAY, timeZone: LA }, { storage });
  assert.equal(out.days.get('2026-06-08').hours, undefined);
});

const cachedDay = (date, extra = {}) => ({ date, max: 70, min: 50, rain: 0, dew: false, coverage: 1, heat: { dd40: 1, dd65: 0, dd55: 0 }, n: 288, ...extra });
const KEY = 'fbf.station.ambient.AA:BB';
function stubSource(fn) {
  const source = SOURCES.find((x) => x.id === 'ambient');
  const original = source.fetchReadings;
  source.fetchReadings = fn;
  return () => { source.fetchReadings = original; };
}
const ONE = { station: { source: 'ambient', creds: {}, device: DEVICE }, start: '2026-06-08', end: '2026-06-08', today: TODAY, timeZone: LA };
const DEPS = (storage) => ({ storage, fetchFn: null, sleep: async () => {}, saveCreds: () => {}, now: NOW });

test('cached good day without hours: empty re-read keeps it and is not asked again', async () => {
  const storage = memStorage({ [KEY]: JSON.stringify({ '2026-06-08': cachedDay('2026-06-08') }) });
  let calls = 0;
  const restore = stubSource(async () => { calls += 1; return { readings: [] }; });
  try {
    const out = await loadStationDays(ONE, DEPS(storage));
    assert.equal(calls, 1);
    assert.equal(out.days.get('2026-06-08').coverage, 1);
    assert.equal(out.days.get('2026-06-08').max, 70);
    assert.equal(JSON.parse(storage.getItem(KEY))['2026-06-08'].hours, null);
    await loadStationDays(ONE, DEPS(storage));
    assert.equal(calls, 1);
  } finally { restore(); }
});

test('cached good day without hours: a good re-read with hours replaces it', async () => {
  const storage = memStorage({ [KEY]: JSON.stringify({ '2026-06-08': cachedDay('2026-06-08', { max: 1 }) }) });
  const restore = stubSource(async () => ({ readings: readingsFor('2026-06-08', '2026-06-08') }));
  try {
    const out = await loadStationDays(ONE, DEPS(storage));
    assert.equal(out.days.get('2026-06-08').hours.length, 24);
    assert.equal(out.days.get('2026-06-08').max, 60);
    assert.equal(JSON.parse(storage.getItem(KEY))['2026-06-08'].hours.length, 24);
  } finally { restore(); }
});

test('a re-read with lower coverage than the cached day keeps the cached day', async () => {
  const storage = memStorage({ [KEY]: JSON.stringify({ '2026-06-08': cachedDay('2026-06-08') }) });
  const restore = stubSource(async () => ({ readings: readingsFor('2026-06-08', '2026-06-08', { upTo: localDayStart('2026-06-08', LA) + 20 * 3600000 }) }));
  try {
    const out = await loadStationDays(ONE, DEPS(storage));
    assert.equal(out.days.get('2026-06-08').coverage, 1);
    assert.equal(out.days.get('2026-06-08').max, 70);
    assert.equal(JSON.parse(storage.getItem(KEY))['2026-06-08'].max, 70);
  } finally { restore(); }
});

test('a good cached day (0.81) is never replaced by a re-read that is not good (0.79)', async () => {
  const storage = memStorage({ [KEY]: JSON.stringify({ '2026-06-08': cachedDay('2026-06-08', { coverage: 0.81 }) }) });
  let calls = 0;
  const restore = stubSource(async () => { calls += 1; return { readings: readingsFor('2026-06-08', '2026-06-08', { upTo: localDayStart('2026-06-08', LA) + 19 * 3600000 }) }; });
  try {
    const out = await loadStationDays(ONE, DEPS(storage));
    assert.equal(calls, 1);
    assert.equal(out.days.get('2026-06-08').coverage, 0.81);
    assert.equal(out.days.get('2026-06-08').max, 70);
    const cached = JSON.parse(storage.getItem(KEY))['2026-06-08'];
    assert.equal(cached.coverage, 0.81);
    assert.equal(cached.hours, null);
    await loadStationDays(ONE, DEPS(storage));
    assert.equal(calls, 1);
  } finally { restore(); }
});

test('two loads running at once for different ranges both end up in the stored cache', async () => {
  const r = rig();
  try {
    const [a, b] = await Promise.all([
      loadStationDays(...r.args({ start: '2026-06-01', end: '2026-06-03' })),
      loadStationDays(...r.args({ start: '2026-06-04', end: '2026-06-06' })),
    ]);
    assert.equal(a.error, null);
    assert.equal(b.error, null);
    const cached = JSON.parse(r.storage.getItem('fbf.station.ambient.AA:BB'));
    assert.deepEqual(Object.keys(cached).sort(),
      ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-06']);
  } finally { r.restore(); }
});

test('a load never replaces a better day another load stored meanwhile', async () => {
  const r = rig();
  try {
    const thin = { date: '2026-06-02', max: 60, min: 60, rain: 0, dew: false, coverage: 0.3, heat: { dd40: 0, dd65: 0, dd55: 0 }, n: 5, hours: Array(24).fill(60) };
    // the other load stores a good 2026-06-02 while this one is mid-read; this one's reading of that day is thin
    const key = 'fbf.station.ambient.AA:BB';
    const source = SOURCES.find((s) => s.id === 'ambient');
    const original = source.fetchReadings;
    source.fetchReadings = async (c, d, startMs, endMs) => {
      const good = { ...thin, coverage: 1, n: 288 };
      r.storage.setItem(key, JSON.stringify({ '2026-06-02': good }));
      return { readings: readingsFor('2026-06-02', '2026-06-02').filter((x, i) => i % 40 === 0) };
    };
    try {
      await loadStationDays(...r.args({ start: '2026-06-02', end: '2026-06-02' }));
    } finally { source.fetchReadings = original; }
    assert.equal(JSON.parse(r.storage.getItem(key))['2026-06-02'].coverage, 1);
  } finally { r.restore(); }
});
