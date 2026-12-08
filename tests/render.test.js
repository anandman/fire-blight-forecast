import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spraysHtml } from '../js/ui/setup.js';
import { esc, card, row, chip, legend, watch, whereLine, symptomLine, RISK, reasonsHtml, sourceLine, measuredLine, stationNote, groupWord, symptomsHtml } from '../js/ui/render.js';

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
  for (const k of ['none', 'na', 'low', 'mod', 'high', 'inf']) {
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

test('row of a nodata day says No rating, not No blossoms', () => {
  const html = row(dayView({ stage: 'nodata', risk: 'na', checks: null, reasons: null, cond: 'No weather yet' }), 0);
  assert.match(html, /No weather yet/);
  assert.match(html, /class="w">No rating</);
  assert.doesNotMatch(html, /No blossoms/);
});

test('card of a nodata day says No rating with the dashed shape', () => {
  const html = card(dayView({ stage: 'nodata', risk: 'na', checks: null, reasons: null, cond: 'No weather yet', uc: null }));
  assert.match(html, /<span>No rating<\/span>/);
  assert.doesNotMatch(html, /No blossoms|No rating risk/);
  assert.match(html, /stroke-dasharray/);
});

test('card and row of a before day say No rating', () => {
  const d = dayView({ stage: 'before', risk: 'na', checks: null, reasons: null, cond: "Bloom hasn't started", uc: null });
  assert.match(card(d), /No rating/);
  assert.match(row(d, 0), /class="w">No rating</);
});

test('after petal fall still says No blossoms', () => {
  assert.match(row(noneDay(), 0), /class="w">No blossoms</);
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

const inf = (date, symptomsDate, isForecast = false) => ({ date, isForecast, symptomsDate });
const lines = (html) => [...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);

test('watch lists every infection still ahead, soonest first, with the forecast caveat', () => {
  const html = watch([inf('2027-04-03', '2027-04-24'), inf('2027-04-14', '2027-04-27', true)], '2027-04-13', '2027-04-19');
  assert.deepEqual(lines(html), [
    'Look for blossom blight around Apr 24 (from the Apr 3 infection)',
    'Look for blossom blight around Apr 27 (from the Apr 14 infection, if the forecast holds)',
  ]);
  assert.match(html, /Wilting, browning blossom clusters/);
  assert.doesNotMatch(html, /more\./);
});

test('watch: an unknown date reads after the last data date and sorts last', () => {
  const html = watch([inf('2027-04-09', null), inf('2027-04-02', '2027-04-20')], '2027-04-13', '2027-04-19');
  assert.deepEqual(lines(html), [
    'Look for blossom blight around Apr 20 (from the Apr 2 infection)',
    'Look for blossom blight after Apr 19 (from the Apr 9 infection)',
  ]);
});

test('watch falls back to today when the last data date is unknown', () => {
  assert.deepEqual(lines(watch([inf('2027-04-09', null)], '2027-04-13', null)), ['Look for blossom blight after Apr 13 (from the Apr 9 infection)']);
});

test('watch keeps a symptom date up to 7 days past and drops older ones', () => {
  const html = watch([inf('2027-03-20', '2027-04-05'), inf('2027-03-22', '2027-04-06'), inf('2027-03-25', '2027-04-13')], '2027-04-13', '2027-04-19');
  assert.deepEqual(lines(html), [
    'Look for blossom blight around Apr 6 (from the Mar 22 infection)',
    'Look for blossom blight around Apr 13 (from the Mar 25 infection)',
  ]);
  assert.equal(watch([inf('2027-03-20', '2027-04-05')], '2027-04-13', '2027-04-19'), '');
});

test('watch shows at most three lines, then "and N more"', () => {
  const many = ['10', '11', '12', '13', '14'].map((d) => inf(`2027-04-${d}`, `2027-05-${d}`));
  const html = watch(many.reverse(), '2027-04-13', '2027-05-20');
  assert.deepEqual(lines(html), [
    'Look for blossom blight around May 10 (from the Apr 10 infection)',
    'Look for blossom blight around May 11 (from the Apr 11 infection)',
    'Look for blossom blight around May 12 (from the Apr 12 infection)',
  ]);
  assert.match(html, /And 2 more\./);
});

test('watch merges infections that share a look-for line into one', () => {
  const html = watch([inf('2027-04-10', null), inf('2027-04-08', null), inf('2027-04-09', null), inf('2027-04-03', '2027-04-24'), inf('2027-04-04', '2027-04-24')], '2027-04-13', '2027-04-19');
  assert.deepEqual(lines(html), [
    'Look for blossom blight around Apr 24 (from the Apr 3 and Apr 4 infections)',
    'Look for blossom blight after Apr 19 (from the Apr 8, Apr 9 and Apr 10 infections)',
  ]);
});

test('watch keeps observed and forecast infections on separate lines', () => {
  const html = watch([inf('2027-04-09', null), inf('2027-04-17', null, true), inf('2027-04-18', null, true)], '2027-04-13', '2027-04-19');
  assert.deepEqual(lines(html), [
    'Look for blossom blight after Apr 19 (from the Apr 9 infection)',
    'Look for blossom blight after Apr 19 (from the Apr 17 and Apr 18 infections, if the forecast holds)',
  ]);
});

test('watch counts "and N more" in lines, after merging', () => {
  const many = ['10', '11', '12', '13'].map((d) => inf(`2027-04-${d}`, `2027-05-${d}`));
  const html = watch([...many, inf('2027-04-14', '2027-05-13')], '2027-04-13', '2027-05-20');
  assert.equal(lines(html).length, 3);
  assert.match(html, /And 1 more\./);
});

test('watch with no infections is empty', () => {
  assert.equal(watch([], '2027-04-13', '2027-04-19'), '');
  assert.equal(watch(null, '2027-04-13', '2027-04-19'), '');
});

test('symptomLine for the Day view of an infection day', () => {
  assert.equal(symptomLine(inf('2027-04-03', '2027-04-24'), '2027-04-19'), 'Look for blossom blight around Apr 24');
  assert.equal(symptomLine(inf('2027-04-14', '2027-04-27', true), '2027-04-19'), 'Look for blossom blight around Apr 27 (if the forecast holds)');
  assert.equal(symptomLine(inf('2027-04-14', null, true), '2027-04-19'), 'Look for blossom blight after Apr 19 (if the forecast holds)');
});

test('card shows "Sprayed 100%" on a spray day and "Planned spray" on a future one', () => {
  const done = card(dayView({ spray: { efficacy: 100, planned: false, effective: true } }));
  assert.match(done, /Sprayed 100%/);
  assert.doesNotMatch(done, /Planned/);
  const planned = card(dayView({ isToday: false, isForecast: true, spray: { efficacy: 80, planned: true, effective: true } }));
  assert.match(planned, /Planned spray/);
  assert.doesNotMatch(planned, /Sprayed/);
  assert.doesNotMatch(card(dayView({ spray: null })), /Sprayed|Planned spray/);
  assert.doesNotMatch(card(dayView()), /Sprayed|Planned spray/);
});

test('reasonsHtml: four checked lines, and the spray line in its own box', () => {
  const d = dayView({
    reasons: ['Blossoms open', 'Warm', 'Sprayed: a spray day counts as wet', 'Warm to infect', 'Sprayed (100%): the count starts again tomorrow'],
    checks: [true, true, true, true],
    spray: { efficacy: 100, planned: false, effective: true },
  });
  const html = reasonsHtml(d);
  assert.equal((html.match(/<li class="yes"/g) || []).length, 4);
  assert.match(html, /<p class="msg spray">[^]*Sprayed \(100%\): the count starts again tomorrow/);
  assert.doesNotMatch(html, /undefined/);
});

test('reasonsHtml: a spray outside bloom (no checks) does not crash', () => {
  const d = dayView({ stage: 'before', risk: 'na', checks: null, reasons: ['Sprayed (100%): no effect on blossom risk outside bloom'],
    spray: { efficacy: 100, planned: false, effective: false } });
  const html = reasonsHtml(d);
  assert.doesNotMatch(html, /<li/);
  assert.match(html, /no effect on blossom risk outside bloom/);
  assert.equal(reasonsHtml(dayView({ reasons: null, checks: null })), '');
});

test('sourceLine names where the day\'s numbers came from', () => {
  assert.equal(sourceLine(dayView({ source: 'station' })), 'Numbers from: your station');
  assert.equal(sourceLine(dayView({ source: 'service' })), 'Numbers from: the weather service');
  assert.equal(sourceLine(dayView({ source: 'you' })), 'Numbers from: you');
});

test('measuredLine: measured, estimated, or nothing without a number', () => {
  assert.equal(measuredLine(dayView({ measured: 'measured', eipMeasured: 132, riskMeasured: 'high' })),
    'Measured from your station: EIP 132 (High)');
  assert.match(measuredLine(dayView({ measured: 'estimated', eipMeasured: 90, riskMeasured: 'mod' })), /^Measured line: estimated for this day/);
  assert.equal(measuredLine(dayView({ measured: 'measured', eipMeasured: null, riskMeasured: null })), '');
  assert.equal(measuredLine(dayView({ measured: null, eipMeasured: null })), '');
});

test('stationNote: a gentle Setup link when unfinished, one line on a failure, nothing when fine', () => {
  const setup = stationNote({ kind: 'setup' });
  assert.match(setup, /href="#setup"/);
  assert.doesNotMatch(setup, /Couldn't reach/);
  const err = stationNote({ kind: 'error', message: 'Your keys were <refused>' });
  assert.match(err, /Couldn't reach your station; using the weather service for those days/);
  assert.match(err, /<small>Your keys were &lt;refused&gt;<\/small>/);
  assert.equal(stationNote(null), '');
  assert.match(stationNote({ kind: 'clash' }), /Using the weather service/);
});

test('Setup lists a group\'s sprays with Remove, planned and outside-bloom tags', () => {
  const g = { name: 'Apples', firstBloom: '2027-04-01', petalFall: '2027-04-20', sprays: [
    { date: '2027-03-04', efficacy: 100 }, { date: '2027-04-05', efficacy: 90 }, { date: '2027-04-15', efficacy: 100 }] };
  const html = spraysHtml(g, '2027-04-13');
  assert.equal((html.match(/data-spray="/g) || []).length, 3);
  assert.match(html, /Thu Mar 4 · 100% · outside bloom, no effect/);
  assert.match(html, /Mon Apr 5 · 90%</);
  assert.match(html, /Thu Apr 15 · 100% · planned</);
  assert.match(spraysHtml({ ...g, sprays: [] }, '2027-04-13'), /Sprays: none/);
  assert.match(spraysHtml({ name: 'x', firstBloom: null, petalFall: null }, '2027-04-13'), /Sprays: none/);
});

test('measuredLine: a day the member corrected (high or low) is estimated because of their numbers', () => {
  const own = (o) => ({ max: 70, min: 50, rain: 0, dew: false, own: { max: false, min: false, rain: false, ...o } });
  for (const o of [{ max: true }, { min: true }]) {
    const line = measuredLine(dayView({ measured: 'estimated', eipMeasured: 90, riskMeasured: 'mod', source: 'you', weather: own(o) }));
    assert.equal(line, 'Measured line: estimated for this day because you corrected its high or low, from the standard daily curve: EIP 90');
  }
  // A rain correction alone doesn't stop the station's heat being used, so it isn't the reason.
  const rain = measuredLine(dayView({ measured: 'estimated', eipMeasured: 90, riskMeasured: 'mod', weather: own({ rain: true }) }));
  assert.match(rain, /no full day of station readings/);
});

test('groupWord: the built-in names read "apples"/"pears"; a member-named group keeps its name as typed', () => {
  assert.equal(groupWord('Apples'), 'apples');
  assert.equal(groupWord('Pears'), 'pears');
  assert.equal(groupWord('Gravenstein Block'), 'Gravenstein Block');
  assert.equal(groupWord('Apples 2'), 'Apples 2');
});

const sym = (over = {}) => ({
  greenTip: '2027-03-01', through: '2027-04-13',
  canker: { marginDate: null, date: null, pct: 40 },
  shoot: { fromDate: null, date: null, pct: null },
  station: null, ...over,
});
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'");

test('symptomsHtml: heading, footer and the not-reached lines', () => {
  const h = symptomsHtml(sym(), { today: '2027-04-13' });
  assert.match(h, /<h3[^>]*>Canker and shoot blight<\/h3>/);
  assert.ok(text(h).includes('Old cankers: 40% of the warmth they need to become active again (counted from green tip, Mar 1).'));
  assert.ok(text(h).includes('Shoot blight: not counting yet. It starts after the first blossom or canker blight symptoms, once the insects that spread it are out.'));
  assert.ok(h.includes(`<p class="tip">These are the standard model&#39;s CMS, CBS and SBS counts. Shoot blight timing assumes leafhoppers carry it.</p>`));
});

test('symptomsHtml: margin reached, canker blight reached, shoot counting and reached', () => {
  let t = text(symptomsHtml(sym({ canker: { marginDate: '2027-03-20', date: null, pct: 55 }, shoot: { fromDate: '2027-04-01', date: null, pct: 30 } }), { today: '2027-04-13' }));
  assert.ok(t.includes('Old cankers became active around Mar 20. Canker blight on nearby shoots: 55% of the way.'));
  assert.ok(t.includes('Shoot blight: 30% of the way to the first symptoms (counting since Apr 1).'));
  t = text(symptomsHtml(sym({ canker: { marginDate: '2027-03-20', date: '2027-04-05', pct: null }, shoot: { fromDate: '2027-04-05', date: '2027-04-10', pct: null } }), { today: '2027-04-13' }));
  assert.ok(t.includes('Look for canker blight around Apr 5: shoots wilting next to old cankers, the tip turning yellow to orange first.'));
  assert.ok(t.includes("Look for the first shoot blight around Apr 10: shoot tips that wilt and bend over like a shepherd's crook."));
  assert.ok(!t.includes('(if the forecast holds)'));
});

test('symptomsHtml: forecast suffix only after a date later than today', () => {
  const t = text(symptomsHtml(sym({ canker: { marginDate: '2027-03-20', date: '2027-04-20', pct: null }, shoot: { fromDate: '2027-04-20', date: '2027-04-25', pct: null } }), { today: '2027-04-13' }));
  assert.ok(t.includes('Look for canker blight around Apr 20 (if the forecast holds): shoots wilting'));
  assert.ok(t.includes('Look for the first shoot blight around Apr 25 (if the forecast holds): shoot tips'));
});

test('symptomsHtml: station line only when a date differs from the standard run', () => {
  const base = { canker: { marginDate: '2027-03-20', date: '2027-04-05', pct: null }, shoot: { fromDate: '2027-04-05', date: '2027-04-10', pct: null } };
  assert.ok(!symptomsHtml(sym({ ...base, station: { cankerDate: '2027-04-05', shootDate: '2027-04-10' } }), { today: '2027-04-13' }).includes('station'));
  const t = text(symptomsHtml(sym({ ...base, station: { cankerDate: '2027-04-03', shootDate: null } }), { today: '2027-04-13' }));
  assert.ok(t.includes("From your station's readings: canker blight Apr 3, shoot blight not yet."));
});

test('symptomsHtml: null gives the hint, with a Setup link on Today only', () => {
  const h = symptomsHtml(null, { today: '2027-04-13' });
  assert.match(h, /<h3[^>]*>Canker and shoot blight<\/h3>/);
  assert.ok(text(h).includes('Add a green tip date in Setup to see when canker blight and shoot blight are likely to show.'));
  assert.match(h, /<a class="btn" href="#setup">Go to Setup<\/a>/);
  const r = symptomsHtml(null, { today: '2027-04-13', replay: true });
  assert.ok(r.includes('Enter a green tip date to see canker and shoot blight timing.'));
  assert.ok(!r.includes('href'));
});

test('symptomsHtml: replay wording', () => {
  const t = text(symptomsHtml(sym({ through: '2027-05-23', canker: { marginDate: '2027-03-20', date: '2027-04-05', pct: null }, shoot: { fromDate: '2027-04-05', date: '2027-04-10', pct: null } }), { today: '2027-05-24', replay: true }));
  assert.ok(t.includes('Canker blight would have shown around Apr 5.'));
  assert.ok(t.includes('The first shoot blight would have shown around Apr 10.'));
  assert.ok(!t.includes('Look for'));
});

test('symptomsHtml escapes dynamic text', () => {
  const h = symptomsHtml(sym({ canker: { marginDate: null, date: null, pct: '<i>x</i>' } }), { today: '2027-04-13' });
  assert.ok(h.includes('&lt;i&gt;x&lt;/i&gt;%'));
  assert.ok(!h.includes('<i>'));
});

test('symptomsHtml: margin ahead of today says expected, not became active', () => {
  const t = text(symptomsHtml(sym({ canker: { marginDate: '2027-04-18', date: null, pct: 80 } }), { today: '2027-04-13' }));
  assert.ok(t.includes('Old cankers: 80% of the warmth they need to become active again (counted from green tip, Mar 1). Expected around Apr 18 (if the forecast holds).'));
  assert.ok(!t.includes('became active'));
});

test('symptomsHtml: shoot blight starting after today is not counting yet', () => {
  let t = text(symptomsHtml(sym({ shoot: { fromDate: '2027-04-15', date: null, pct: 0 } }), { today: '2027-04-13' }));
  assert.ok(t.includes('Shoot blight: not counting yet.'));
  t = text(symptomsHtml(sym({ shoot: { fromDate: '2027-04-13', date: null, pct: 0 } }), { today: '2027-04-13' }));
  assert.ok(t.includes('Shoot blight: 0% of the way to the first symptoms (counting since Apr 13).'));
});

test('symptomsHtml: a station date after today carries the forecast caveat like the standard dates', () => {
  const base = { canker: { marginDate: '2027-03-20', date: '2027-04-05', pct: null }, shoot: { fromDate: '2027-04-05', date: '2027-04-10', pct: null } };
  const t = text(symptomsHtml(sym({ ...base, station: { cankerDate: '2027-04-03', shootDate: '2027-04-20' } }), { today: '2027-04-13' }));
  assert.ok(t.includes("From your station's readings: canker blight Apr 3, shoot blight Apr 20 (if the forecast holds)."), t);
  const past = text(symptomsHtml(sym({ ...base, station: { cankerDate: '2027-04-03', shootDate: '2027-04-20' } }), { today: '2027-04-13', replay: true }));
  assert.ok(past.includes('shoot blight Apr 20.'), past);
});
