// ISO date (YYYY-MM-DD) helpers. All arithmetic is in UTC so DST never shifts a day.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const toMs = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromMs = (ms) => new Date(ms).toISOString().slice(0, 10);

export function addDays(iso, n) {
  return fromMs(toMs(iso) + n * 86400000);
}

export function daysBetween(a, b) {
  return Math.round((toMs(b) - toMs(a)) / 86400000);
}

// True when the runtime knows this IANA time zone (todayIn would throw a RangeError otherwise).
export function validTimeZone(tz) {
  if (typeof tz !== 'string' || tz === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function todayIn(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function formatShort(iso) {
  const dt = new Date(toMs(iso));
  return `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

export function formatDay(iso) {
  return `${WEEKDAYS[new Date(toMs(iso)).getUTCDay()]} ${formatShort(iso)}`;
}
