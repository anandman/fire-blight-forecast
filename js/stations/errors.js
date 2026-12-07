// Shared by the station sources (kept apart from index.js so sources can import it without a cycle).
export class StationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StationError';
  }
}

export const MSG_KEYS = 'The keys were not accepted';
export const MSG_RATE = 'Too many requests; try again in a minute';
export const MSG_REACH = "Couldn't reach the station service";

// GET a URL and return the parsed JSON. Maps failures to plain-English StationErrors.
// `okStatuses` lets a caller treat some statuses (e.g. 404 for "no data") as non-errors: they return null.
export async function getJson(fetchFn, url, okStatuses = []) {
  let res;
  try {
    res = await fetchFn(url);
  } catch {
    throw new StationError(MSG_REACH);
  }
  if (res.status === 401 || res.status === 403) throw new StationError(MSG_KEYS);
  if (res.status === 429) throw new StationError(MSG_RATE);
  if (okStatuses.includes(res.status)) return null;
  if (!res.ok) throw new StationError(MSG_REACH);
  try {
    return await res.json();
  } catch {
    throw new StationError(MSG_REACH);
  }
}

// Rain since the previous reading from a running total that resets (to a smaller value) at midnight.
export function incrementFromTotal(prev, total) {
  if (prev == null) return 0;
  return total >= prev ? Math.round((total - prev) * 1e6) / 1e6 : total;
}

const RATE_WAIT_MS = 60000;

// One GET; on a rate-limit answer wait a minute and retry once.
export async function getPaced(fetchFn, sleep, url, okStatuses = []) {
  try {
    return await getJson(fetchFn, url, okStatuses);
  } catch (e) {
    if (!(e instanceof StationError) || e.message !== MSG_RATE) throw e;
    await sleep(RATE_WAIT_MS);
    return getJson(fetchFn, url, okStatuses);
  }
}
