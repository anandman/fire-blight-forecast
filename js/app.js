// The page: hash router, Today and Day views. Setup lives in ui/setup.js, Past years in ui/season-view.js.
import { loadSettings, saveSettings, parseOverride, parseSpray } from './store.js';
import { fetchWeather, weatherUrl, fetchHourly, hourlyUrl, WeatherError } from './weather.js';
import { buildSeason, weatherRange, seasonState, earlierDays } from './season.js';
import { todayIn, formatDay, validTimeZone } from './dates.js';
import { esc, card, row, legend, watch, whereLine, symptomLine, reasonsHtml, sourceLine, measuredLine, stationNote, groupWord, symptomsHtml } from './ui/render.js';
import { eipChart } from './ui/chart.js';
import { loadStationDays, withTimeout, sameStation } from './stations/load.js';
import { usableStation } from './stations/days.js';
import { showSetup } from './ui/setup.js';
import { showSeason } from './ui/season-view.js';
import { showChill, leaveChill } from './ui/chill-view.js';
import { showMoth, leaveMoth } from './ui/moth-view.js';

const DEFAULT_TZ = 'America/Los_Angeles';
const MEMO_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 20000;
const STATION_FAIL_MS = 2 * 60 * 1000; // a failed station read is retried after this, not on every render
const WEATHER_FAIL = "Couldn't get the weather just now";
const SAVE_FAIL = "Couldn't save on this device; changes last until you close the page.";
const $ = (id) => document.getElementById(id);
const FIELDS = { max: 'mx', min: 'mn', rain: 'rn' }; // override field -> input id

const state = {
  settings: loadSettings(),
  memo: new Map(), // weather URL -> { at, promise }
  stationMemo: new Map(), // station + range -> { at, ttl, promise }
};

// Reading sessionStorage itself can throw (storage blocked), so resolve it here and hand fetchWeather null instead.
function sessionCache() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}

function save() {
  const ok = saveSettings(state.settings);
  if (!ok) { $('saveNote').textContent = SAVE_FAIL; $('saveNote').hidden = false; }
  return ok;
}

const zone = () => {
  const tz = state.settings.location?.timezone;
  return validTimeZone(tz) ? tz : DEFAULT_TZ;
};
const getToday = () => todayIn(zone());
const currentGroup = () => {
  const s = state.settings;
  return s.groups.find((g) => g.id === s.selectedGroupId) ?? s.groups[0];
};

// Fetch weather once per URL per half hour; any failure becomes a WeatherError. Learns the spot's time zone.
async function getWeather(params) {
  const key = weatherUrl(params);
  const hit = state.memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.promise;
  const promise = (async () => {
    try {
      return await fetchWeather(params, { cache: sessionCache() });
    } catch (e) {
      throw e instanceof WeatherError ? e : new WeatherError();
    }
  })();
  state.memo.set(key, { at: Date.now(), promise });
  promise.catch(() => state.memo.delete(key));
  const w = await promise;
  // A stale (cached-after-failure) result is shown but not kept, so the next render tries the network again.
  if (w.stale && state.memo.get(key)?.promise === promise) state.memo.delete(key);
  const loc = state.settings.location;
  if (loc && validTimeZone(w.timezone) && loc.timezone !== w.timezone && loc.lat === params.lat && loc.lon === params.lon) {
    loc.timezone = w.timezone;
    save();
  }
  return w;
}

// Hourly temperatures for the Chill view: memoised and error-mapped like getWeather.
async function getHourly(params) {
  const key = hourlyUrl(params);
  const hit = state.memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.promise;
  const promise = (async () => {
    try {
      return await fetchHourly(params, { cache: sessionCache() });
    } catch (e) {
      throw e instanceof WeatherError ? e : new WeatherError();
    }
  })();
  state.memo.set(key, { at: Date.now(), promise });
  promise.catch(() => state.memo.delete(key));
  const h = await promise;
  if (h.stale && state.memo.get(key)?.promise === promise) state.memo.delete(key);
  return h;
}

// Weather for the Setup page's "about N ft up" line: the group's range if bloom has started, else just today.
async function probeWeather() {
  const loc = state.settings.location;
  const g = currentGroup();
  const today = getToday();
  const r = seasonState(g, today) === 'ok' ? weatherRange(g, today) : null;
  const range = r && r.start <= r.end ? r : { start: today, end: today };
  return getWeather({ lat: loc.lat, lon: loc.lon, ...range, today });
}

// The station's days for a range, read once per half hour (finished days are also cached on the device).
// Resolves to { days: Map|null, note: null | {kind:'setup'} | {kind:'error', message} }; never rejects.
// onProgress(done, total), if given, hears only about this read, and only until it finishes: a read that goes on
// after its caller has left reports to nobody else.
async function getStation(range, today, onProgress) {
  const st = state.settings.station;
  if (!st) return { days: null, note: null };
  if (!st.device) return { days: null, note: { kind: 'setup' } };
  const key = `${st.source}|${st.device.id}|${range.start}|${range.end}|${today}`;
  const hit = state.stationMemo.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return listen(hit, onProgress);
  const listeners = new Set();
  const promise = loadStationDays({ station: st, ...range, today, timeZone: zone() }, {
    // A vendor that never answers must not hold the page: each request gives up after 20 s.
    fetchFn: withTimeout((...a) => fetch(...a), FETCH_TIMEOUT_MS),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    onProgress: (done, total) => listeners.forEach((f) => f(done, total)),
    // Netatmo hands back a new refresh token on every refresh: keep it, or the next visit fails.
    // Setup may have replaced the settings object meanwhile: keep the token if it is still the same station.
    saveCreds: (creds) => {
      const cur = state.settings.station;
      if (!sameStation(cur, st)) return;
      cur.creds = { ...creds };
      save();
    },
  }).catch(() => ({ days: new Map(), error: "Couldn't reach the station service" }))
    .then(({ days, error }) => ({ days, note: error ? { kind: 'error', message: error } : null }));
  const entry = { at: Date.now(), ttl: MEMO_MS, promise, listeners };
  state.stationMemo.set(key, entry);
  // A failure is kept only briefly, so a vendor that hangs doesn't cost 20 s on every page; keys fixed in Setup
  // clear the memo (a successful Test connection) and take effect at once.
  promise.then((r) => { if (r.note) { entry.at = Date.now(); entry.ttl = STATION_FAIL_MS; } });
  return listen(entry, onProgress);
}

function listen(entry, onProgress) {
  if (!onProgress) return entry.promise;
  entry.listeners.add(onProgress);
  const off = () => entry.listeners.delete(onProgress);
  entry.promise.then(off, off);
  return entry.promise;
}

// Everything Today and Day need: status, or the built season. onStatus(text) shows loading progress.
async function loadSeason(onStatus) {
  const loc = state.settings.location;
  const g = currentGroup();
  if (!loc) return { kind: 'no-location', g };
  let today = getToday();
  // No bloom date, not started, last year's dates, or a season left open too long: no fetch.
  const st = seasonState(g, today);
  if (st !== 'ok') return { kind: st, g };
  try {
    // State 'ok' means firstBloom <= today, so the range is non-null and start <= end.
    const params = () => ({ lat: loc.lat, lon: loc.lon, ...weatherRange(g, today), today });
    let w = await getWeather(params());
    const t2 = getToday(); // the fetch may have taught us the real time zone
    if (t2 !== today) {
      today = t2;
      const st2 = seasonState(g, today);
      if (st2 !== 'ok') return { kind: st2, g };
      w = await getWeather(params());
    }
    const stn = await getStation(weatherRange(g, today), today,
      onStatus && ((done, total) => onStatus(`Reading your station… ${done} of ${total}`)));
    let station = usableStation(stn.days);
    let note = stn.note;
    const build = () => buildSeason({ weather: w.days, group: g, overrides: state.settings.overrides, today, station });
    let season;
    try {
      season = build();
    } catch (e) {
      // A low the member entered can sit above the station's high (overrides were checked against the service):
      // rate from the weather service instead of failing the page.
      if (!(e instanceof RangeError) || !station) throw e;
      station = undefined;
      note = { kind: 'clash' };
      season = build();
    }
    return { kind: 'ok', g, w, season, today, station, stationNote: note };
  } catch (e) {
    // A weather failure says so; anything else (a model RangeError from impossible numbers) gets the same plain line.
    return { kind: 'error', g, message: (e instanceof WeatherError && e.message) || WEATHER_FAIL };
  }
}

function route() {
  const h = location.hash.replace(/^#/, '');
  const m = /^day\/(\d{4}-\d{2}-\d{2})$/.exec(h);
  if (m) return { view: 'day', date: m[1] };
  if (['today', 'season', 'setup', 'about', 'chill', 'moth'].includes(h)) return { view: h };
  return { view: 'today' };
}

function showView(view) {
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('on', s.id === `v-${view}`));
  document.querySelectorAll('.tools a').forEach((a) => {
    if (a.dataset.tool === (view === 'chill' || view === 'moth' ? view : 'fire')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const tab = view === 'day' ? 'today' : view;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.v === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function drawHeader() {
  $('where').innerHTML = whereLine(state.settings.location, currentGroup());
}

function drawGroupPick() {
  const s = state.settings;
  $('groupPick').innerHTML = s.groups.map((g) =>
    `<button type="button" data-g="${esc(g.id)}" aria-pressed="${g.id === s.selectedGroupId}">${esc(g.name)}</button>`).join('');
}

const timeOf = (ms) => new Date(ms).toLocaleString('en-US', {
  timeZone: zone(), weekday: 'short', hour: 'numeric', minute: '2-digit',
});

function staleLine(w) {
  const el = $('staleNote');
  el.hidden = !w?.stale;
  el.textContent = w?.stale ? `Weather as of ${timeOf(w.fetchedAt)}` : '';
}

const setupButton = '<a class="btn main" href="#setup">Go to Setup</a>';

function statusHtml(r) {
  switch (r.kind) {
    case 'no-location':
      return `<p class="msg">Set where your trees are and when they bloom. Everything stays on this device.</p>${setupButton}`;
    case 'no-bloom-date':
      return `<p class="msg">Set the first bloom date when the first flower opens.</p>${setupButton}`;
    case 'last-year':
      return `<p class="msg">These are last year's bloom dates. Set this year's first bloom when the first flower opens.</p>${setupButton}`;
    case 'stale':
      return `<p class="msg">Bloom started over two months ago. Set the petal fall date, or this year's first bloom, in Setup.</p>${setupButton}`;
    case 'not-started':
      return `<p class="msg">Bloom hasn't started. Ratings begin on ${esc(formatDay(r.g.firstBloom))}.</p>`;
    case 'error':
      return `<p class="msg">${esc(r.message)}.</p><button class="btn main" type="button" id="retry">Retry</button>`;
    default:
      return '';
  }
}

let token = 0;
let lastShown = '';

let chartOpenSet = false;

async function renderToday(my) {
  drawGroupPick();
  $('todayGrid').hidden = true;
  staleLine(null);
  $('stationNote').innerHTML = '';
  $('todayStatus').innerHTML = state.settings.location ? '<p class="msg">Getting the weather…</p>' : '';
  const r = await loadSeason((text) => { if (my === token) $('todayStatus').innerHTML = `<p class="msg">${esc(text)}</p>`; });
  if (my !== token) return;
  $('todayStatus').innerHTML = statusHtml(r);
  if (r.kind !== 'ok') return;
  $('stationNote').innerHTML = stationNote(r.stationNote);
  const { season, today, w } = r;
  const todayDay = season.days.find((d) => d.date === today);
  if (!todayDay) {
    $('todayStatus').innerHTML = statusHtml({ kind: 'error', message: "Couldn't get the weather just now" });
    return;
  }
  $('todayCard').innerHTML = card(todayDay);
  const next = season.days.filter((d) => d.date > today);
  $('nextRows').innerHTML = next.length && next.some((d) => d.stage !== 'after')
    ? next.map((d, i) => row(d, i + 1)).join('')
    : '<li class="note" style="padding-top:10px">No blossoms, so no daily risk until next spring.</li>';
  const earlier = earlierDays(season.days, today, r.g.firstBloom);
  $('earlier').hidden = earlier.length === 0;
  $('earlierSum').textContent = `Earlier this bloom (${earlier.length} day${earlier.length === 1 ? '' : 's'})`;
  $('earlierRows').innerHTML = earlier.map((d, i) => row(d, i)).join('');
  $('watch').innerHTML = watch(season.infections, today, season.lastDataDate);
  $('symptoms').innerHTML = symptomsHtml(season.symptoms, { today });
  $('todayChart').innerHTML = eipChart(season.series, { measured: Boolean(r.station) });
  // Closed on phones, open on wider screens; after the first time, the member's choice stays.
  if (!chartOpenSet) {
    chartOpenSet = true;
    $('chartBox').open = window.matchMedia('(min-width:600px)').matches;
  }
  $('todayGrid').hidden = false;
  staleLine(w);
}

let flash = '';
let sprayFlash = '';

// The day's weather before the member's own corrections (station or service): what the form compares and validates
// against. Built from the same inputs without overrides, so today's station-plus-forecast mix matches the page.
function baseDay(r, date) {
  try {
    const plain = buildSeason({ weather: r.w.days, group: r.g, overrides: {}, today: r.today, station: r.station });
    return plain.days.find((d) => d.date === date) ?? null;
  } catch {
    return null;
  }
}

async function renderDay(my, date) {
  $('dayCard').innerHTML = '<p class="msg">Getting the weather…</p>';
  $('dayReasons').innerHTML = '';
  $('dayLook').hidden = true;
  $('dayStation').innerHTML = '';
  const r = await loadSeason((text) => { if (my === token) $('dayCard').innerHTML = `<p class="msg">${esc(text)}</p>`; });
  if (my !== token) return;
  const day = r.kind === 'ok' && r.season.days.find((d) => d.date === date);
  if (!day) { location.replace('#today'); return; }
  $('dayCard').innerHTML = card(day, { link: false });
  $('dayReasons').innerHTML = reasonsHtml(day);
  const inf = r.season.infections.find((x) => x.date === date);
  $('dayLook').textContent = inf ? symptomLine(inf, r.season.lastDataDate ?? r.today) : '';
  $('dayLook').hidden = !inf;
  $('daySource').textContent = sourceLine(day);
  $('dayMeasured').textContent = measuredLine(day);
  $('dayMeasured').hidden = !$('dayMeasured').textContent;
  $('dayStation').innerHTML = stationNote(r.stationNote);

  const plain = baseDay(r, date);
  const base = plain?.weather ?? r.w.days.find((d) => d.date === date) ?? {};
  const fromStation = plain?.source === 'station';
  const st = r.station?.get(date);
  const form = $('fixForm');
  form.dataset.date = date;
  form.dataset.from = fromStation ? 'station' : 'service';
  for (const [k, id] of Object.entries(FIELDS)) {
    const own = day.weather.own[k];
    const v = day.weather[k];
    $(id).value = v == null ? '' : String(v);
    $(id).dataset.base = base[k] == null ? '' : String(base[k]);
    $(id).dataset.own = own ? '1' : '';
    $(id).removeAttribute('aria-invalid');
    $(`${id}-err`).textContent = '';
    $(`${id}-src`).textContent = own ? 'your reading'
      : fromStation && st && st[k] != null ? 'from your station' : 'from weather service';
  }
  // Only the member's own dew is theirs to tick; the station's leaf sensor is shown, not stored as theirs.
  $('dew').checked = state.settings.overrides[date]?.dew === true;
  $('dewNote').hidden = !(fromStation && base.dew === true);
  $('undoBtn').disabled = !state.settings.overrides[date];
  $('fixNote').textContent = flash;
  flash = '';

  const sprays = r.g.sprays ?? [];
  const spray = sprays.find((x) => x.date === date);
  const future = date > r.today;
  $('sprayForm').dataset.date = date;
  $('sprayFor').textContent = `Saved for your ${groupWord(r.g.name)} only.`;
  $('sprayedText').textContent = future ? 'I plan to spray this day' : 'I sprayed this day';
  $('sprayed').checked = Boolean(spray);
  $('spE').value = spray && spray.efficacy !== 100 ? String(spray.efficacy) : '';
  $('spE').removeAttribute('aria-invalid');
  $('spE-err').textContent = '';
  $('sprayRemove').disabled = !spray;
  $('sprayNote').textContent = sprayFlash;
  sprayFlash = '';
}

function onFixSubmit(e) {
  e.preventDefault();
  const date = e.currentTarget.dataset.date;
  const form = { dew: $('dew').checked };
  const base = {};
  for (const [k, id] of Object.entries(FIELDS)) {
    const el = $(id);
    const text = el.value.trim();
    base[k] = el.dataset.base;
    // An untouched station or service value is not the member's reading: leave it out of the override.
    form[k] = !el.dataset.own && text === el.dataset.base ? '' : text;
  }
  // Checked against the day's own numbers (station or service), so a low above the high never reaches the model.
  const res = parseOverride(form, base);
  for (const [k, id] of Object.entries(FIELDS)) {
    const msg = res.ok ? '' : res.errors[k] ?? '';
    $(`${id}-err`).textContent = msg;
    if (msg) $(id).setAttribute('aria-invalid', 'true'); else $(id).removeAttribute('aria-invalid');
  }
  if (!res.ok) {
    const first = Object.entries(FIELDS).find(([k]) => res.errors[k]);
    if (first) $(first[1]).focus();
    return;
  }
  if (Object.keys(res.value).length === 0) delete state.settings.overrides[date];
  else state.settings.overrides[date] = res.value;
  save();
  flash = 'Saved. The ratings now use your readings.';
  render();
}

function onUndo() {
  const date = $('fixForm').dataset.date;
  delete state.settings.overrides[date];
  save();
  flash = $('fixForm').dataset.from === 'station' ? "Back to your station's numbers." : "Back to the weather service's numbers.";
  render();
}

// One spray per date per bloom group, kept in date order.
function setSpray(date, value) {
  const g = currentGroup();
  const rest = (g.sprays ?? []).filter((x) => x.date !== date);
  g.sprays = value ? [...rest, value].sort((a, b) => (a.date < b.date ? -1 : 1)) : rest;
  save();
}

function onSpraySubmit(e) {
  e.preventDefault();
  const date = e.currentTarget.dataset.date;
  if (!$('sprayed').checked) {
    const had = (currentGroup().sprays ?? []).some((x) => x.date === date);
    if (had) { setSpray(date, null); sprayFlash = 'Spray removed.'; render(); } else {
      $('sprayNote').textContent = 'Tick the box first.';
    }
    return;
  }
  const res = parseSpray({ date, efficacy: $('spE').value });
  const msg = res.ok ? '' : res.errors.efficacy ?? res.errors.date ?? '';
  $('spE-err').textContent = msg;
  if (msg) { $('spE').setAttribute('aria-invalid', 'true'); $('spE').focus(); return; }
  $('spE').removeAttribute('aria-invalid');
  setSpray(date, res.value);
  sprayFlash = date > getToday() ? 'Saved as a planned spray. The ratings now include it.' : 'Saved. The ratings now include this spray.';
  render();
}

function onSprayRemove() {
  setSpray($('sprayForm').dataset.date, null);
  sprayFlash = 'Spray removed.';
  render();
}

async function render() {
  const my = ++token;
  const r = route();
  showView(r.view);
  drawHeader();
  if (r.view !== 'chill') leaveChill();
  if (r.view !== 'moth') leaveMoth();
  const key = r.view === 'day' ? `day/${r.date}` : r.view;
  if (key !== lastShown) { window.scrollTo(0, 0); lastShown = key; }
  if (r.view === 'today') await renderToday(my);
  else if (r.view === 'day') await renderDay(my, r.date);
  else if (r.view === 'season') showSeason({ state, getToday, zone, getWeather, getStation });
  else if (r.view === 'chill') await showChill({ state, getToday, zone, getHourly, getStation, save });
  else if (r.view === 'moth') await showMoth({ state, getToday, zone, getWeather, getStation, save });
  else if (r.view === 'setup') await showSetup(setupCtx);
}

const setupCtx = {
  state,
  save,
  getToday,
  probeWeather,
  // Any Setup change (a new station, device or imported file) reads the station afresh.
  onChange: () => { state.stationMemo.clear(); drawHeader(); },
};

function init() {
  $('legend').innerHTML = legend();
  $('groupPick').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-g]');
    if (!b) return;
    state.settings.selectedGroupId = b.dataset.g;
    save();
    render();
  });
  const openDay = (e) => {
    const b = e.target.closest('.row[data-date]');
    if (b) location.hash = `day/${b.dataset.date}`;
  };
  $('nextRows').addEventListener('click', openDay);
  $('earlierRows').addEventListener('click', openDay);
  $('todayStatus').addEventListener('click', (e) => {
    if (e.target.closest('#retry')) render();
  });
  $('fixForm').addEventListener('submit', onFixSubmit);
  $('undoBtn').addEventListener('click', onUndo);
  $('sprayForm').addEventListener('submit', onSpraySubmit);
  $('sprayRemove').addEventListener('click', onSprayRemove);
  window.addEventListener('hashchange', render);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ['today', 'chill', 'moth'].includes(route().view)) render();
  });
  // First visit: nothing set yet, so start on Setup.
  if (!state.settings.location && (location.hash === '' || location.hash === '#')) {
    location.replace('#setup');
  }
  render();
}

init();
