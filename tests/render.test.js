import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esc, card, row, chip, legend, watch, whereLine, RISK } from '../js/ui/render.js';

const dayView = (over = {}) => ({
  date: '2027-04-13', isToday: true, isForecast: false, stage: 'bloom',
  risk: 'high', checks: [true, true, false, true],
  cond: "Infection if there's dew or drizzle",
  reasons: ['Blossoms open', 'Warm enough', 'No rain', 'Warm enough to infect: average 63°F'],
  weather: { max: 72, min: 54, rain: 0, dew: false, own: { max: false, min: false, rain: false } },
  eip: 120, uc: 'UC North Coast rule: 170 degree-hours.',
  ...over,
});

const noneDay = () => dayView({
  date: '2027-04-20', isToday: false, isForecast: true, stage: 'after',
  risk: 'none', checks: null, cond: 'Bloom ended Apr 9', reasons: null, eip: null, uc: null,
});

test('esc escapes HTML special characters', () => {
  assert.equal(esc('<b>&"'), '&lt;b&gt;&amp;&quot;');
  assert.equal(esc("it's"), 'it&#39;s');
  assert.equal(esc(null), '');
  assert.equal(esc(42), '42');
});

test('RISK has a word, colour var, on-colour and shape for every level', () => {
  for (const k of ['none', 'low', 'mod', 'high', 'inf']) {
    assert.ok(RISK[k].w && RISK[k].c.startsWith('--') && RISK[k].on && RISK[k].i.includes('<'), k);
  }
});

test('card of a high day shows the rating, cond, four checks and the UC line', () => {
  const html = card(dayView());
  assert.match(html, /High risk/);
  assert.ok(html.includes('Infection if there&#39;s dew or drizzle'));
  assert.equal((html.match(/<li/g) || []).length, 4);
  assert.equal((html.match(/<li class="yes"/g) || []).length, 3);
  assert.match(html, /<li class="no"><span class="mk">✕<\/span>No rain or dew/);
  assert.match(html, /UC North Coast rule: 170 degree-hours\./);
  assert.match(html, /Today, Tue Apr 13/);
  assert.match(html, /href="#day\/2027-04-13"/);
  assert.match(html, /<svg/);
});

test('card of a none day says No blossoms with no checks', () => {
  const html = card(noneDay());
  assert.match(html, /No blossoms/);
  assert.doesNotMatch(html, /No blossoms risk/);
  assert.doesNotMatch(html, /<li class="yes"/);
  assert.match(html, /Bloom ended Apr 9/);
  assert.match(html, /Tue Apr 20 · forecast/);
});

test('card label option and link option', () => {
  const html = card(dayView({ isToday: false }), { label: 'Mon <x>', link: false });
  assert.match(html, /Mon &lt;x&gt;/);
  assert.doesNotMatch(html, /href=/);
  assert.match(card(dayView({ isToday: false, isForecast: false })), /Tue Apr 13</);
});

test('low and moderate ratings: low has no "risk" suffix', () => {
  assert.match(card(dayView({ risk: 'low', cond: '' })), />Low</);
  assert.match(card(dayView({ risk: 'mod', cond: '' })), /Moderate risk/);
  assert.match(card(dayView({ risk: 'inf', cond: '' })), /Infection risk/);
});

test('row has the risk word, data-date and a why line', () => {
  const html = row(dayView({ isToday: false, isForecast: true, risk: 'mod', cond: '' }), 2);
  assert.match(html, /Moderate/);
  assert.match(html, /data-date="2027-04-13"/);
  assert.match(html, /Tue<small>Apr 13<\/small>/);
  assert.match(html, /class="why">No rain</);
});

test('row of a nodata day shows No weather yet', () => {
  const html = row(dayView({ stage: 'nodata', risk: 'none', checks: null, reasons: null, cond: 'No weather yet' }), 0);
  assert.match(html, /No weather yet/);
  assert.match(html, /No blossoms/);
});

test('chip and legend carry shapes and words', () => {
  assert.match(chip('inf'), /--r:var\(--inf\)/);
  const l = legend();
  for (const w of ['Low', 'Moderate', 'High', 'Infection']) assert.ok(l.includes(w), w);
  assert.doesNotMatch(l, /No blossoms/);
});

test('whereLine escapes the place and group name', () => {
  const s = whereLine({ label: 'Near <b>' }, { name: '<img src=x>' });
  assert.equal(s, 'Near &lt;b&gt; · your &lt;img src=x&gt;');
  assert.equal(whereLine({ label: 'Sebastopol' }, { name: 'Apples' }), 'Sebastopol · your apples');
  assert.equal(whereLine(null, { name: 'Apples' }), 'Set your spot in Setup');
});

test('watch with a symptoms date says around, with forecast caveat', () => {
  const html = watch([
    { date: '2027-04-03', isForecast: false, symptomsDate: '2027-04-24' },
    { date: '2027-04-14', isForecast: true, symptomsDate: '2027-04-27' },
  ], '2027-04-13', '2027-04-19');
  assert.equal(html, '<b>Look for blossom blight around Apr 27</b><br>From the Apr 14 infection (if the forecast holds). Wilting, browning blossom clusters.');
});

test('watch with a null symptoms date says after the last data date', () => {
  const html = watch([{ date: '2027-04-09', isForecast: false, symptomsDate: null }], '2027-04-13', '2027-04-19');
  assert.equal(html, '<b>Look for blossom blight after Apr 19</b><br>From the Apr 9 infection; check back for a date.');
});

test('watch with no infections is empty', () => {
  assert.equal(watch([], '2027-04-13', '2027-04-19'), '');
});
