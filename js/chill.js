// The chill season and the running chill totals (data and view model for the Chill view).
import { chill } from './engine/chill.js';

const pad = (n) => String(n).padStart(2, '0');

// Last day of a month (month is 1-12); handles leap years.
const lastDayOfMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// The season that began on the latest startMD on or before today, running to the end of the next February.
export function chillSeason(today, startMD = '11-01') {
  const [y, m, d] = today.split('-').map(Number);
  const [sm, sd] = startMD.split('-').map(Number);
  const startYear = m > sm || (m === sm && d >= Math.min(sd, lastDayOfMonth(y, sm))) ? y : y - 1;
  // A start day the month lacks that year (02-29 in a common year) falls on the month's last day.
  const startDay = Math.min(sd, lastDayOfMonth(startYear, sm));
  const start = `${startYear}-${pad(sm)}-${pad(startDay)}`;
  const febYear = sm <= 2 ? startYear : startYear + 1;
  const lastDay = `${febYear}-02-${pad(lastDayOfMonth(febYear, 2))}`;
  return { start, end: today < lastDay ? today : lastDay, lastDay, finished: today > lastDay };
}

const STATION_HOURS_FOR_DAY = 12;

function nextDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function buildChill({ hours, station, season, through }) {
  const last = `${season.end}T23:00`;
  const stop = through < last ? through : last;
  const byTime = new Map(hours.map((h) => [h.t, h.temp]));
  const temps = [];
  const days = []; // [date, hours from the station, index of the date's last hour in the series]
  for (let date = season.start; `${date}T00:00` <= stop; date = nextDate(date)) {
    const sh = station?.get(date)?.hours;
    let count = 0;
    for (let h = 0; h < 24; h++) {
      const t = `${date}T${pad(h)}:00`;
      if (t > stop) break;
      const s = Array.isArray(sh) ? sh[h] : null;
      const v = Number.isFinite(s) ? s : byTime.get(t);
      if (Number.isFinite(s)) count += 1;
      temps.push(Number.isFinite(v) ? v : null);
    }
    days.push([date, count, temps.length - 1]); // the loop test guarantees hour 0, so every date has an hour
  }
  const run = chill(temps);
  const daily = [];
  let stationDays = 0;
  for (const [date, count, i] of days) {
    daily.push({ date, portions: run.portions[i], hours: run.hours[i], utah: run.utah[i] });
    if (count >= STATION_HOURS_FOR_DAY) stationDays += 1;
  }
  const n = temps.length - 1;
  const at = (a) => (n >= 0 ? a[n] : 0);
  return {
    totals: { portions: at(run.portions), hours: at(run.hours), utah: at(run.utah) },
    daily,
    stationDays,
    serviceDays: daily.length - stationDays,
  };
}
