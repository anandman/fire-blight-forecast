// Loads a station's local-day summaries for a date range, caching finished days on the device.
// Never throws or rejects: failures come back as `error` alongside whatever days are cached.
import { getSource, StationError } from './index.js';
import { toDays, GOOD_COVERAGE, localDayStart } from './days.js';

const MSG_SETUP = 'Pick your station in Setup';
const MSG_REACH = "Couldn't reach the station service";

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
  const missing = dates.filter((d) => d >= today || !cache[d] || cache[d].coverage < GOOD_COVERAGE);
  const spans = [];
  for (const d of missing) {
    const span = spans[spans.length - 1];
    if (span && addDays(span.to, 1) === d) span.to = d;
    else spans.push({ from: d, to: d });
  }

  const now = deps.now ?? Date.now();
  const fresh = new Map();
  let error = null;
  try {
    for (const { from, to } of spans) {
      const startMs = localDayStart(from, timeZone);
      const endMs = to >= today ? now : localDayStart(addDays(to, 1), timeZone) - 1;
      const result = await source.fetchReadings(station.creds, station.device, startMs, endMs, {
        fetchFn: deps.fetchFn, sleep: deps.sleep, onProgress: deps.onProgress, timeZone, now,
      });
      // Rotated credentials (Netatmo) must be saved even if a later span fails.
      if (result?.creds && deps.saveCreds) deps.saveCreds(result.creds);
      for (const [date, day] of toDays(result?.readings ?? [], timeZone)) {
        if (date >= from && date <= to) fresh.set(date, day);
      }
    }
  } catch (e) {
    // A source that refreshed its token before failing (Netatmo) hands the new one back on the error.
    if (e?.creds && deps.saveCreds) deps.saveCreds(e.creds);
    error = e instanceof StationError ? e.message : MSG_REACH;
  }

  let changed = false;
  for (const [date, day] of fresh) {
    if (date < today && day.coverage >= GOOD_COVERAGE) { cache[date] = day; changed = true; }
  }
  if (changed) writeCache(station, deps.storage, cache);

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
