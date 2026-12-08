// Setup view: where the trees are (Leaflet map, location, town search) and the bloom groups.
import { searchPlaces } from '../weather.js';
import { validateGroup, newSeasonEdit } from '../store.js';
import { validTimeZone, formatDay } from '../dates.js';
import { greenTipIgnored, GREEN_TIP_MAX_DAYS } from '../season.js';
import { esc } from './render.js';
import { showStationSetup } from './station-setup.js';

const SEBASTOPOL = [38.402, -122.824];
const NEAR_KM = 15;
const GEO_OFF = 'Location is off for this site. Tap the map or search a town instead.';
const $ = (id) => document.getElementById(id);

let ctx = null;
let leaflet = null;
let map = null;
let marker = null;
let wired = false;
let results = [];
let probeId = 0;

// Leaflet is loaded only when Setup is first shown.
function loadLeaflet() {
  if (leaflet) return leaflet;
  leaflet = new Promise((resolve, reject) => {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'vendor/leaflet/leaflet.css' });
    const js = Object.assign(document.createElement('script'), { src: 'vendor/leaflet/leaflet.js' });
    let n = 0;
    const done = () => { if (++n === 2) resolve(window.L); };
    const fail = () => { leaflet = null; reject(new Error('Leaflet did not load')); };
    css.onload = done; js.onload = done; css.onerror = fail; js.onerror = fail;
    document.head.append(css, js);
  });
  return leaflet;
}

export function distKm(a, b) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const townName = (town) => town.label.split(',')[0];

// Store the exact spot. A pin near the last searched town still reads "Near <town>".
function setSpot(lat, lon, { town, fallback }) {
  const prev = ctx.state.settings.location;
  const anchor = town ?? prev?.town ?? null;
  const near = anchor && distKm(anchor, { lat, lon }) <= NEAR_KM;
  const loc = { lat, lon, label: near ? `Near ${townName(anchor)}` : fallback };
  if (validTimeZone(prev?.timezone)) loc.timezone = prev.timezone;
  if (near) loc.town = anchor;
  ctx.state.settings.location = loc;
  ctx.save();
  placeMarker(lat, lon);
  $('welcome').hidden = true;
  ctx.onChange();
  probe();
}

function placeMarker(lat, lon) {
  if (!map) return;
  if (!marker) {
    marker = window.L.marker([lat, lon], { draggable: true, autoPan: true, title: 'Your trees', alt: 'Pin for your trees' }).addTo(map);
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      setSpot(p.lat, p.lng, { fallback: 'Your map pin' });
    });
  } else {
    marker.setLatLng([lat, lon]);
  }
}

async function ensureMap() {
  let L;
  try {
    L = await loadLeaflet();
  } catch {
    $('map').innerHTML = '<p class="msg" style="padding:12px">The map didn\'t load. Search a town or use your location instead.</p>';
    return;
  }
  if (map) { map.invalidateSize(); return; }
  const loc = ctx.state.settings.location;
  map = L.map($('map'), { center: loc ? [loc.lat, loc.lon] : SEBASTOPOL, zoom: loc ? 14 : 11 });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
  map.on('click', (e) => setSpot(e.latlng.lat, e.latlng.lng, { fallback: 'Your map pin' }));
  if (loc) placeMarker(loc.lat, loc.lon);
}

async function probe() {
  const my = ++probeId;
  const note = $('spotNote');
  if (!ctx.state.settings.location) { note.textContent = ''; return; }
  note.textContent = 'Getting the weather for this spot…';
  try {
    const w = await ctx.probeWeather();
    if (my === probeId) note.textContent = `Weather for this spot, about ${w.elevationFt} ft up.`;
  } catch (e) {
    if (my === probeId) note.textContent = `${e.message || "Couldn't get the weather just now"}.`;
  }
}

function useMyLocation() {
  $('geoErr').textContent = '';
  if (!navigator.geolocation) { $('geoErr').textContent = GEO_OFF; return; }
  navigator.geolocation.getCurrentPosition(
    (p) => {
      const { latitude: lat, longitude: lon } = p.coords;
      setSpot(lat, lon, { fallback: 'Your location' });
      map?.setView([lat, lon], 15);
    },
    () => { $('geoErr').textContent = GEO_OFF; },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
  );
}

async function onSearch(e) {
  e.preventDefault();
  const name = $('town').value.trim();
  const err = $('searchErr');
  $('results').innerHTML = '';
  results = [];
  if (!name) { err.textContent = 'Type a town name first.'; return; }
  err.textContent = '';
  $('results').innerHTML = '<p class="note">Searching…</p>';
  try {
    results = await searchPlaces(name);
  } catch {
    $('results').innerHTML = '';
    err.textContent = "Couldn't search just now. Try again, or tap the map.";
    return;
  }
  if (results.length === 0) {
    $('results').innerHTML = '';
    err.textContent = 'No town found with that name. Check the spelling, or tap the map.';
    return;
  }
  $('results').innerHTML = results.map((r, i) => `<button class="btn" type="button" data-k="${i}">${esc(r.label)}</button>`).join('');
}

function onPickResult(e) {
  const b = e.target.closest('button[data-k]');
  if (!b) return;
  const r = results[Number(b.dataset.k)];
  if (!r) return;
  setSpot(r.lat, r.lon, { town: { label: r.label, lat: r.lat, lon: r.lon }, fallback: r.label });
  map?.setView([r.lat, r.lon], 13);
  $('results').innerHTML = '';
  $('town').value = '';
}

// ---- Bloom groups ----

// The group's sprays, each with a Remove button. Sprays are entered from a day's page.
export function spraysHtml(g, today) {
  const list = g.sprays ?? [];
  if (list.length === 0) return '<p class="note sprays">Sprays: none. To add one, open that day from Today and use the Spray box.</p>';
  const outside = (d) => d < (g.firstBloom ?? '') || (g.petalFall && d >= g.petalFall);
  const items = list.map((x) => {
    const tags = [`${x.efficacy}%`];
    if (today && x.date > today) tags.push('planned');
    if (g.firstBloom && outside(x.date)) tags.push('outside bloom, no effect');
    return `<li><span>${esc(formatDay(x.date))} · ${esc(tags.join(' · '))}</span>`
      + `<button class="btn" type="button" data-spray="${esc(x.date)}" aria-label="Remove the ${esc(formatDay(x.date))} spray">Remove</button></li>`;
  }).join('');
  return `<p class="note sprays" style="margin-bottom:4px">Sprays:</p><ul class="spraylist">${items}</ul>`;
}

// One short line when a saved green tip is left out of the timing because it is last season's.
const ignoredNote = (g) => (greenTipIgnored(g) ? `Green tip isn't used: it is more than ${GREEN_TIP_MAX_DAYS} days before first bloom.` : '');

function groupHtml(g, i, many, today) {
  const crop = (c, word) => `<button type="button" data-crop="${c}" aria-pressed="${g.crop === c}">${word}</button>`;
  return `<div class="plant" data-id="${esc(g.id)}">
  <label for="gn-${i}">Name</label><input id="gn-${i}" data-f="name" value="${esc(g.name)}" autocomplete="off" aria-describedby="ge-${i}">
  <div class="pick" role="group" aria-label="Crop" style="margin-top:14px">${crop('apple', 'Apple')}${crop('pear', 'Pear')}</div>
  <div class="fields">
    <div><label for="gt-${i}">Green tip</label><input id="gt-${i}" type="date" data-f="greenTip" value="${esc(g.greenTip ?? '')}" aria-describedby="gth-${i} ge-${i}"><span class="src" id="gth-${i}">Optional. The day leaf buds first showed green. Used for canker and shoot blight timing.</span></div>
    <div><label for="gb-${i}">First bloom</label><input id="gb-${i}" type="date" data-f="firstBloom" value="${esc(g.firstBloom ?? '')}" aria-describedby="gbh-${i} ge-${i}"><span class="src" id="gbh-${i}">First flower open on any tree in the group</span></div>
    <div><label for="gp-${i}">Petal fall</label><input id="gp-${i}" type="date" data-f="petalFall" value="${esc(g.petalFall ?? '')}" aria-describedby="gph-${i} ge-${i}"><span class="src" id="gph-${i}">When the last tree drops its petals. Leave blank while still blooming</span></div>
  </div>
  <span class="err" id="ge-${i}" role="alert"></span>
  <p class="note" data-note role="status">${esc(ignoredNote(g))}</p>
  ${spraysHtml(g, today)}
  ${many ? '<div class="pick" style="margin-top:12px"><button class="btn" type="button" data-remove>Remove this group</button></div>' : ''}
</div>`;
}

function drawGroups() {
  const gs = ctx.state.settings.groups;
  const today = ctx.getToday();
  $('groups').innerHTML = gs.map((g, i) => groupHtml(g, i, gs.length > 1, today)).join('');
}

const groupOf = (el) => {
  const box = el.closest('.plant');
  return box ? [box, ctx.state.settings.groups.find((g) => g.id === box.dataset.id)] : [null, null];
};

// Changes save at once when the group is valid; otherwise the message shows and the last good values stay.
function onGroupInput(e) {
  const [box, g] = groupOf(e.target);
  if (!g || !e.target.dataset.f) return;
  const val = (f) => box.querySelector(`[data-f="${f}"]`).value;
  const field = e.target.dataset.f;
  const edit = newSeasonEdit({ ...g, name: val('name').trim(), greenTip: val('greenTip') || null, firstBloom: val('firstBloom') || null, petalFall: val('petalFall') || null }, field);
  const cand = edit.group;
  const msg = validateGroup(cand);
  const note = box.querySelector('[data-note]');
  if (edit.cleared && field === 'greenTip') {
    box.querySelector('[data-f="firstBloom"]').value = '';
    box.querySelector('[data-f="petalFall"]').value = '';
    note.textContent = "The old bloom dates were last season's and have been cleared.";
  } else if (edit.cleared) {
    box.querySelector('[data-f="petalFall"]').value = '';
    note.textContent = 'Petal fall cleared for the new season.';
  } else if (field !== 'name') {
    note.textContent = ignoredNote(cand);
  }
  box.querySelector('.err').textContent = msg ?? '';
  // Mark only the field the message is about: the name, green tip, or petal fall for the date order.
  const bad = !msg ? null : cand.name === '' ? 'name' : msg.startsWith('Green tip') ? 'greenTip' : 'petalFall';
  box.querySelectorAll('input[data-f]').forEach((inp) => {
    if (inp.dataset.f === bad) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid');
  });
  if (msg) return;
  Object.assign(g, cand);
  ctx.save();
  ctx.onChange();
}

function onGroupClick(e) {
  const [, g] = groupOf(e.target);
  if (!g) return;
  const cropBtn = e.target.closest('button[data-crop]');
  if (cropBtn) {
    g.crop = cropBtn.dataset.crop;
    cropBtn.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === cropBtn)));
    ctx.save();
    return;
  }
  const sprayBtn = e.target.closest('button[data-spray]');
  if (sprayBtn) {
    g.sprays = (g.sprays ?? []).filter((x) => x.date !== sprayBtn.dataset.spray);
    ctx.save();
    drawGroups();
    return;
  }
  if (e.target.closest('button[data-remove]')) {
    if (!window.confirm(`Remove ${g.name || 'this group'}?`)) return;
    const s = ctx.state.settings;
    s.groups = s.groups.filter((x) => x !== g);
    if (!s.groups.some((x) => x.id === s.selectedGroupId)) s.selectedGroupId = s.groups[0].id;
    ctx.save();
    ctx.onChange();
    drawGroups();
  }
}

function addGroup() {
  const s = ctx.state.settings;
  const n = s.groups.filter((g) => g.crop === 'apple').length + 1;
  s.groups.push({ id: `g${Date.now().toString(36)}`, name: `Apples ${n}`, crop: 'apple', greenTip: null, firstBloom: null, petalFall: null, sprays: [] });
  ctx.save();
  drawGroups();
  $(`gn-${s.groups.length - 1}`).focus();
}

function wire() {
  if (wired) return;
  wired = true;
  $('geoBtn').addEventListener('click', useMyLocation);
  $('searchForm').addEventListener('submit', onSearch);
  $('results').addEventListener('click', onPickResult);
  $('groups').addEventListener('input', onGroupInput);
  $('groups').addEventListener('click', onGroupClick);
  $('addGroup').addEventListener('click', addGroup);
}

export async function showSetup(c) {
  ctx = c;
  wire();
  $('welcome').hidden = Boolean(ctx.state.settings.location);
  $('geoErr').textContent = '';
  drawGroups();
  showStationSetup(ctx);
  probe();
  await ensureMap();
}
