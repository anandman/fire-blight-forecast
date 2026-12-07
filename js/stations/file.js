// CSV file source: no network. The importer in Setup calls parseCsv, then fromMapping once the member has picked columns.
import { StationError, incrementFromTotal } from './errors.js';
import { localDate, localWallToUtc } from './days.js';

export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0];
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const table = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      table.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); table.push(row); }
  const nonEmpty = table.filter((r) => r.some((x) => x.trim() !== ''));
  if (nonEmpty.length === 0) return { columns: [], rows: [] };
  const columns = nonEmpty[0].map((c) => c.trim());
  const rows = nonEmpty.slice(1).map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? '').trim()])));
  return { columns, rows };
}

const pad = (n) => String(n).padStart(2, '0');

// Text -> UTC ms. Text with a zone (Z or +hh:mm) is absolute; anything else is wall-clock time in `timeZone`.
// Daylight saving: a repeated fall-back hour resolves to its first occurrence; a nonexistent spring-forward time (02:30) resolves forward by the gap (03:30).
export function parseTime(text, timeZone) {
  const s = String(text ?? '').trim();
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(s) && /\d{4}-\d\d-\d\dT/.test(s)) {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*([AP]M)?$/i);
  let y; let mo; let d; let h; let mi; let sec; let ap;
  if (m) [, y, mo, d, h, mi, sec, ap] = m;
  else {
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*([AP]M)?$/i);
    if (!m) return null;
    [, mo, d, y, h, mi, sec, ap] = m;
  }
  h = Number(h ?? 0);
  if (ap) h = (h % 12) + (/p/i.test(ap) ? 12 : 0);
  if (h > 23 || Number(mi ?? 0) > 59) return null;
  return localWallToUtc(`${y}-${pad(mo)}-${pad(d)}`, h, Number(mi ?? 0), Number(sec ?? 0), timeZone);
}

const toNum = (s) => {
  if (s == null || String(s).trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export function fromMapping(rows, map, timeZone) {
  const parsed = [];
  for (const r of rows) {
    const t = parseTime(r[map.time], timeZone);
    if (t == null) continue;
    parsed.push({ t, r });
  }
  parsed.sort((a, b) => a.t - b.t);
  let prevTotal = null;
  let prevDay = null;
  return parsed.map(({ t, r }) => {
    const c = toNum(r[map.temp]);
    const out = { t, tempF: c == null ? null : map.tempUnit === 'C' ? (c * 9) / 5 + 32 : c };
    const rain = map.rain ? toNum(r[map.rain]) : null;
    if (rain != null) {
      const v = map.rainUnit === 'mm' ? rain / 25.4 : rain;
      if (map.rainKind === 'dailyTotal') {
        // A new local day or a drop in the total is a reset: the new value is all rain since then.
        const day = localDate(t, timeZone);
        out.rainIn = day !== prevDay && prevTotal != null ? v : incrementFromTotal(prevTotal, v);
        prevTotal = v;
        prevDay = day;
      } else out.rainIn = v;
    }
    const wet = map.leafWet ? toNum(r[map.leafWet]) : null;
    if (wet != null) out.leafWet = wet;
    return out;
  });
}

export default {
  id: 'file',
  label: 'CSV file',
  untested: true,
  fields: [],
  async listDevices() {
    return [];
  },
  async fetchReadings() {
    throw new StationError('Import a file in Setup');
  },
};
