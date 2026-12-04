// The page: hash router, Today and Day views. Setup lives in ui/setup.js, Past years in ui/season-view.js.
import { loadSettings, saveSettings, parseOverride } from './store.js';
import { fetchWeather, weatherUrl, WeatherError } from './weather.js';
import { buildSeason, weatherRange, seasonState, earlierDays } from './season.js';
import { todayIn, formatDay, validTimeZone } from './dates.js';
import { esc, card, row, legend, watch, whereLine, symptomLine } from './ui/render.js';
import { showSetup } from './ui/setup.js';
import { showSeason } from './ui/season-view.js';

const DEFAULT_TZ = 'America/Los_Angeles';
const MEMO_MS = 30 * 60 * 1000;
const SAVE_FAIL = "Couldn't save on this device; changes last until you close the page.";
const $ = (id) => document.getElementById(id);
const FIELDS = { max: 'mx', min: 'mn', rain: 'rn' }; // override field -> input id

const state = {
  settings: loadSettings(),
  memo: new Map(), // weather URL -> { at, promise }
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

// Weather for the Setup page's "about N ft up" line: the group's range if bloom has started, else just today.
async function probeWeather() {
  const loc = state.settings.location;
  const g = currentGroup();
  const today = getToday();
  const r = seasonState(g, today) === 'ok' ? weatherRange(g, today) : null;
  const range = r && r.start <= r.end ? r : { start: today, end: today };
  return getWeather({ lat: loc.lat, lon: loc.lon, ...range, today });
}

// Everything Today and Day need: status, or the built season.
async function loadSeason() {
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
    const season = buildSeason({ weather: w.days, group: g, overrides: state.settings.overrides, today });
    return { kind: 'ok', g, w, season, today };
  } catch (e) {
    return { kind: 'error', g, message: e.message || "Couldn't get the weather just now" };
  }
}

function route() {
  const h = location.hash.replace(/^#/, '');
  const m = /^day\/(\d{4}-\d{2}-\d{2})$/.exec(h);
  if (m) return { view: 'day', date: m[1] };
  if (['today', 'season', 'setup', 'about'].includes(h)) return { view: h };
  return { view: 'today' };
}

function showView(view) {
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('on', s.id === `v-${view}`));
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

async function renderToday(my) {
  drawGroupPick();
  $('todayGrid').hidden = true;
  staleLine(null);
  $('todayStatus').innerHTML = state.settings.location ? '<p class="msg">Getting the weather…</p>' : '';
  const r = await loadSeason();
  if (my !== token) return;
  $('todayStatus').innerHTML = statusHtml(r);
  if (r.kind !== 'ok') return;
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
  $('todayGrid').hidden = false;
  staleLine(w);
}

let flash = '';

async function renderDay(my, date) {
  $('dayCard').innerHTML = '<p class="msg">Getting the weather…</p>';
  $('dayReasons').innerHTML = '';
  $('dayLook').hidden = true;
  const r = await loadSeason();
  if (my !== token) return;
  const day = r.kind === 'ok' && r.season.days.find((d) => d.date === date);
  if (!day) { location.replace('#today'); return; }
  $('dayCard').innerHTML = card(day, { link: false });
  $('dayReasons').innerHTML = day.reasons
    ? day.reasons.map((txt, i) => {
      const ok = day.checks[i];
      return `<li class="${ok ? 'yes' : 'no'}"><span class="mk" aria-hidden="true">${ok ? '✓' : '✕'}</span><span>${esc(txt)}</span></li>`;
    }).join('')
    : '';
  $('dayReasons').hidden = !day.reasons;
  const inf = r.season.infections.find((x) => x.date === date);
  $('dayLook').textContent = inf ? symptomLine(inf, r.season.lastDataDate ?? r.today) : '';
  $('dayLook').hidden = !inf;

  const service = r.w.days.find((d) => d.date === date) ?? {};
  const form = $('fixForm');
  form.dataset.date = date;
  for (const [k, id] of Object.entries(FIELDS)) {
    const own = day.weather.own[k];
    const v = day.weather[k];
    $(id).value = v == null ? '' : String(v);
    $(id).dataset.service = service[k] == null ? '' : String(service[k]);
    $(id).dataset.own = own ? '1' : '';
    $(id).removeAttribute('aria-invalid');
    $(`${id}-err`).textContent = '';
    $(`${id}-src`).textContent = own ? 'your reading' : 'from weather service';
  }
  $('dew').checked = day.weather.dew === true;
  $('undoBtn').disabled = !state.settings.overrides[date];
  $('fixNote').textContent = flash;
  flash = '';
}

function onFixSubmit(e) {
  e.preventDefault();
  const date = e.currentTarget.dataset.date;
  const form = { dew: $('dew').checked };
  const service = {};
  for (const [k, id] of Object.entries(FIELDS)) {
    const el = $(id);
    const text = el.value.trim();
    service[k] = el.dataset.service;
    // An untouched service value is not the member's reading: leave it out of the override.
    form[k] = !el.dataset.own && text === el.dataset.service ? '' : text;
  }
  const res = parseOverride(form, service);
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
  flash = "Back to the weather service's numbers.";
  render();
}

async function render() {
  const my = ++token;
  const r = route();
  showView(r.view);
  drawHeader();
  const key = r.view === 'day' ? `day/${r.date}` : r.view;
  if (key !== lastShown) { window.scrollTo(0, 0); lastShown = key; }
  if (r.view === 'today') await renderToday(my);
  else if (r.view === 'day') await renderDay(my, r.date);
  else if (r.view === 'season') showSeason({ state, getToday, zone, getWeather });
  else if (r.view === 'setup') await showSetup(setupCtx);
}

const setupCtx = {
  state,
  save,
  getToday,
  probeWeather,
  onChange: drawHeader,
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
  window.addEventListener('hashchange', render);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && route().view === 'today') render();
  });
  // First visit: nothing set yet, so start on Setup.
  if (!state.settings.location && (location.hash === '' || location.hash === '#')) {
    location.replace('#setup');
  }
  render();
}

init();
