// Loads a station's local-day summaries for a date range, caching finished days on the device.
// Never throws or rejects: failures come back as `error` alongside whatever days are cached.
import { getSource, StationError } from './index.js';
import { toDays, GOOD_COVERAGE, localDayStart } from './days.js';

const MSG_SETUP = 'Pick your station in Setup';
const MSG_REACH = "Couldn't reach the station service";
const COVERAGE_SLACK = 0.02; // a day read on its own loses the interval up to the next midnight, so equal days read a touch lower
// The slack applies only between two good days: a good cached day is never replaced by one that is not good.
const CHUNK_DAYS = 7; // longest run of local days asked of a source in one call

const cacheKey = (station) => `fbf.station.${station.source}.${station.device.id}`;

// The same station (source and device), even if Setup has since replaced the settings object.
export function sameStation(a, b) {
  return Boolean(a?.device && b?.device) && a.source === b.source && a.device.id === b.device.id;
}

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function readCache(station, storage) {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(cacheKey(station));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Writes this load's changed days into what is stored right now, not over it: another load (Today beside Chill or
// Codling moth) may have stored days since this one began. The rule "never replace a good day with a worse one"
// is applied against the stored day.
function mergeCache(station, storage, cache, dirty) {
  const stored = readCache(station, storage);
  for (const date of dirty) {
    const mine = cache[date];
    const prev = stored[date];
    if (prev && mine) {
      if (mine.coverage < prev.coverage - COVERAGE_SLACK || (prev.coverage >= GOOD_COVERAGE && mine.coverage < GOOD_COVERAGE)) continue;
      if (mine.hours === null && Array.isArray(prev.hours)) continue; // never trade real hours for the "asked, none" mark
    }
    stored[date] = mine;
  }
  writeCache(station, storage, stored);
}

function writeCache(station, storage, cache) {
  try {
    (storage ?? globalThis.localStorage).setItem(cacheKey(station), JSON.stringify(cache));
  } catch {
    // Quota exceeded or storage blocked: the days are simply refetched next visit.
  }
}

function inRange(cache, dates) {
  const days = new Map();
  for (const date of dates) if (cache[date]) days.set(date, cache[date]);
  return days;
}

export async function loadStationDays({ station, start, end, today, timeZone }, deps = {}) {
  const source = station?.device ? getSource(station.source) : null;
  if (!source) return { days: new Map(), error: MSG_SETUP };

  const last = end < today ? end : today;
  const dates = [];
  for (let d = start; d <= last; d = addDays(d, 1)) dates.push(d);

  const cache = readCache(station, deps.storage);
  if (source.id === 'file') return { days: inRange(cache, dates), error: null };

  // Finished days with a good record are never refetched; today (still in progress) always is.
  const missing = dates.filter((d) => d >= today || !cache[d] || cache[d].coverage < GOOD_COVERAGE || cache[d].hours === undefined);
  // hours === undefined: never tried. A day re-read for hours that did not improve gets hours: null and is not asked again.
  // Runs of missing days, cut into chunks of at most CHUNK_DAYS whole local days. The cache is written after each
  // chunk, so a failure late in a first-season load keeps what was already read.
  const spans = [];
  for (const d of missing) {
    const span = spans[spans.length - 1];
    if (span && addDays(span.to, 1) === d && addDays(span.from, CHUNK_DAYS - 1) > span.to) span.to = d;
    else spans.push({ from: d, to: d });
  }

  const now = deps.now ?? Date.now();
  const fresh = new Map();
  const dirty = new Set(); // dates this load changed in the cache
  let error = null;
  let callsBefore = 0; // calls finished in earlier chunks, so progress counts on across chunks
  try {
    for (const [i, { from, to }] of spans.entries()) {
      const startMs = localDayStart(from, timeZone);
      const endMs = to >= today ? now : localDayStart(addDays(to, 1), timeZone) - 1;
      let calls = 0;
      const onProgress = deps.onProgress && ((done, total) => {
        calls = done;
        const left = spans.length - i; // this chunk and the ones after it, guessed at this chunk's size
        deps.onProgress(callsBefore + done, Math.max(callsBefore + done, callsBefore + total * left));
      });
      const result = await source.fetchReadings(station.creds, station.device, startMs, endMs, {
        fetchFn: deps.fetchFn, sleep: deps.sleep, onProgress, timeZone, now,
      });
      callsBefore += calls;
      // Rotated credentials (Netatmo) must be saved even if a later chunk fails.
      if (result?.creds && deps.saveCreds) deps.saveCreds(result.creds);
      let changed = false;
      for (const [date, day] of toDays(result?.readings ?? [], timeZone)) {
        if (date < from || date > to) continue;
        const prev = date < today ? cache[date] : undefined;
        // A re-read that came back poorer than what is already cached never replaces it.
        // (A little slack: a day read alone lacks the last interval up to the next midnight, a fraction of a percent.)
        if (prev && (day.coverage < prev.coverage - COVERAGE_SLACK || (prev.coverage >= GOOD_COVERAGE && day.coverage < GOOD_COVERAGE))) continue;
        fresh.set(date, day);
        if (date < today && day.coverage >= GOOD_COVERAGE) { cache[date] = day; dirty.add(date); changed = true; }
      }
      // A good cached day still without hours after its one re-read: mark it so it is not asked for again.
      for (let d = from; d <= to; d = addDays(d, 1)) {
        if (d < today && cache[d] && cache[d].coverage >= GOOD_COVERAGE && cache[d].hours === undefined) { cache[d].hours = null; dirty.add(d); changed = true; }
      }
      if (changed) mergeCache(station, deps.storage, cache, dirty);
    }
  } catch (e) {
    // A source that refreshed its token before failing (Netatmo) hands the new one back on the error.
    if (e?.creds && deps.saveCreds) deps.saveCreds(e.creds);
    error = e instanceof StationError ? e.message : MSG_REACH;
  }

  const days = inRange(cache, dates);
  for (const [date, day] of fresh) days.set(date, day);
  return { days: new Map([...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))), error };
}

// Store the days of an imported CSV file (the file source reads only from this cache).
export function cacheFileImport(station, readings, timeZone, storage) {
  if (!station?.device) return;
  const cache = readCache(station, storage);
  for (const [date, day] of toDays(readings, timeZone)) cache[date] = day;
  writeCache(station, storage, cache);
}

// A fetch that gives up after `ms`: aborts the request and rejects, so a vendor that never answers fails like any
// other unreachable vendor (the loader then reports it and the page rates from the weather service).
// Uses AbortController and a timer rather than AbortSignal.timeout, which older phones lack.
export function withTimeout(fetchFn, ms) {
  return (url, init = {}) => {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        ctrl?.abort();
        reject(new Error('timed out'));
      }, ms);
    });
    const request = fetchFn(url, ctrl ? { ...init, signal: ctrl.signal } : init);
    return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
  };
}
