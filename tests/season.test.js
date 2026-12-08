import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ucDegreeHours, ucLine } from '../js/engine/uc-rule.js';
import { buildSeason, weatherRange, seasonState, earlierDays, usableGreenTip } from '../js/season.js';
import { addDays } from '../js/dates.js';
import { predict } from '../js/engine/model.js';
import { T1 } from './fixtures/turechek-biggs-2015.js';

const wx = (date, max, min, rain = 0) => ({ date, max, min, rain });
const group = (over = {}) => ({ id: 'g', name: 'G', crop: 'apple', firstBloom: '2027-04-01', petalFall: null, ...over });
const warm4 = () => ['01', '02', '03', '04'].map((d) => wx(`2027-04-${d}`, 75, 50));
const pear = () => group({ crop: 'pear' });

test('override replaces a field and is marked own', () => {
  const s = buildSeason({ weather: warm4(), group: group(), overrides: { '2027-04-02': { max: 70 } }, today: '2027-04-10' });
  const d = s.days[1];
  assert.equal(d.weather.max, 70);
  assert.equal(d.weather.own.max, true);
  assert.equal(d.weather.own.min, false);
  assert.equal(d.weather.min, 50);
});

test('dew tick turns a dry warm high day into infection', () => {
  const base = buildSeason({ weather: warm4(), group: pear(), overrides: {}, today: '2027-04-10' });
  const d3 = base.days[3];
  assert.equal(d3.risk, 'high');
  assert.deepEqual(d3.checks, [true, true, false, true]);
  assert.equal(d3.cond, "Infection if there's dew or drizzle");
  const s = buildSeason({ weather: warm4(), group: pear(), overrides: { '2027-04-04': { dew: true } }, today: '2027-04-10' });
  assert.equal(s.days[3].risk, 'inf');
  assert.equal(s.days[3].reasons[2], 'Dew or fog you ticked');
  assert.equal(s.days[3].weather.dew, true);
});

test('null weather stops ratings', () => {
  const w = [...warm4(), wx('2027-04-05', null, null, null), wx('2027-04-06', null, null, null)];
  const s = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-10' });
  assert.equal(s.days[4].stage, 'nodata');
  assert.equal(s.days[5].risk, 'na');
  assert.equal(s.days[5].cond, 'No weather yet');
  assert.equal(s.days[5].checks, null);
  assert.equal(s.lastDataDate, '2027-04-04');
});

test('status', () => {
  const a = buildSeason({ weather: warm4(), group: group({ firstBloom: null }), overrides: {}, today: '2027-04-10' });
  assert.equal(a.status, 'no-bloom-date');
  assert.deepEqual(a.days, []);
  assert.deepEqual(a.infections, []);
  assert.equal(a.lastDataDate, '2027-04-04');
  const b = buildSeason({ weather: warm4(), group: group({ firstBloom: '2027-04-20' }), overrides: {}, today: '2027-04-10' });
  assert.equal(b.status, 'not-started');
  assert.equal(b.days.length, 4);
  assert.ok(b.days.every((d) => d.stage === 'before'));
  const c = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-10' });
  assert.equal(c.status, 'ok');
});

test('petal fall', () => {
  const w = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map((d) => wx(`2027-04-${d}`, 75, 50));
  const s = buildSeason({ weather: w, group: group({ petalFall: '2027-04-09' }), overrides: {}, today: '2027-04-12' });
  assert.equal(s.days[7].stage, 'bloom');
  assert.equal(s.days[8].stage, 'after');
  assert.equal(s.days[8].cond, 'Bloom ended Apr 9');
  assert.equal(s.days[8].risk, 'none');
  assert.equal(s.days[8].reasons, null);
  assert.equal(s.days[0].uc.startsWith('UC North Coast rule:'), true);
  assert.equal(s.days[8].uc, null);
});

test('infection symptoms date', () => {
  const w = [wx('2027-03-31', 60, 45)];
  const spec = [[85, 60, 0], [85, 60, 0], [85, 60, 0.02], [65, 55, 0]];
  spec.forEach(([mx, mn, r], i) => w.push(wx(`2027-04-0${i + 1}`, mx, mn, r)));
  for (let i = 5; i <= 26; i++) w.push(wx(`2027-04-${String(i).padStart(2, '0')}`, 65, 55));
  const s = buildSeason({ weather: w, group: group({ petalFall: '2027-04-05' }), overrides: {}, today: '2027-04-30' });
  assert.equal(s.days[0].stage, 'before');
  assert.deepEqual(s.infections, [{ date: '2027-04-03', isForecast: false, symptomsDate: '2027-04-24' }]);
  assert.equal(s.days[3].risk, 'inf');
});

test('isForecast and isToday', () => {
  const s = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-02' });
  assert.equal(s.days[1].isToday, true);
  assert.equal(s.days[1].isForecast, false);
  assert.equal(s.days[2].isForecast, true);
  assert.equal(s.days[2].isToday, false);
});

test('reasons copy for met and unmet checks', () => {
  const w = [wx('2027-04-01', 80, 50, 0.3), wx('2027-04-02', 80, 50, 0), wx('2027-04-03', 80, 30, 0), wx('2027-04-04', 55, 45, 0)];
  const s = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-03' });
  assert.deepEqual(s.days[0].checks, [true, false, true, true]);
  assert.equal(s.days[0].reasons[0], 'Blossoms open');
  assert.equal(s.days[0].reasons[2], 'Rain: 0.30 in');
  assert.equal(s.days[1].reasons[2], "Yesterday's rain (0.30 in) still counts");
  assert.equal(s.days[2].reasons[1], 'Freezing night (30°F) knocked the bacteria back to zero');
  assert.equal(s.days[2].reasons[2], "No rain, and dew can't be seen in weather data. Tick dew if you saw it.");
  assert.equal(s.days[3].reasons[2], "No rain forecast; dew can't be forecast");
  assert.equal(s.days[3].reasons[3], 'Too cool to infect: average 50°F (needs 60°F)');
  assert.match(s.days[3].reasons[1], /^Cool day \(high 55°F\) knocked the bacteria back: \d+% of the level that allows infection$/);
});

test('weatherRange', () => {
  assert.deepEqual(weatherRange(group(), '2027-04-13'), { start: '2027-03-31', end: '2027-04-19' });
});

test('reasons show temperatures to one decimal, dropping .0', () => {
  const a = buildSeason({ weather: [wx('2027-04-01', 75, 44)], group: group(), overrides: {}, today: '2027-04-05' });
  assert.equal(a.days[0].reasons[3], 'Too cool to infect: average 59.5°F (needs 60°F)');
  const b = buildSeason({ weather: [wx('2027-04-01', 70, 50)], group: group(), overrides: {}, today: '2027-04-05' });
  assert.equal(b.days[0].reasons[3], 'Warm enough to infect: average 60°F');
  const c = buildSeason({ weather: [wx('2027-04-01', 70, 31.5)], group: group(), overrides: {}, today: '2027-04-05' });
  assert.equal(c.days[0].reasons[1], 'Freezing night (31.5°F) knocked the bacteria back to zero');
});

test('UC accumulation starts at first bloom, not at the before day', () => {
  const w = [wx('2027-03-31', 90, 70), ...warm4()];
  const s = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-10' });
  const dh = ucDegreeHours(warm4(), 0);
  assert.equal(s.days[0].uc, null);
  for (let i = 0; i < 4; i++) assert.equal(s.days[i + 1].uc, ucLine(dh[i]));
});

test('rain takes precedence over a dew tick in the reason', () => {
  const w = [wx('2027-04-01', 80, 60, 0.05)];
  const s = buildSeason({ weather: w, group: group(), overrides: { '2027-04-01': { dew: true } }, today: '2027-04-05' });
  assert.equal(s.days[0].reasons[2], 'Rain: 0.05 in');
});

test('weatherRange is null without a first-bloom date', () => {
  assert.equal(weatherRange(group({ firstBloom: null }), '2027-04-13'), null);
});

test('weatherRange start is after end when bloom is more than 6 days away', () => {
  const r = weatherRange(group({ firstBloom: '2027-04-25' }), '2027-04-13');
  assert.ok(r.start > r.end);
});

test('before and nodata days are unrated (na); after days are none', () => {
  const w = [wx('2027-03-31', 75, 50), ...warm4(), wx('2027-04-05', 75, 50), wx('2027-04-06', null, null, null)];
  const s = buildSeason({ weather: w, group: group({ petalFall: '2027-04-05' }), overrides: {}, today: '2027-04-04' });
  assert.equal(s.days[0].stage, 'before');
  assert.equal(s.days[0].risk, 'na');
  assert.equal(s.days[5].stage, 'after');
  assert.equal(s.days[5].risk, 'none');
  assert.equal(s.days[6].stage, 'nodata');
  assert.equal(s.days[6].risk, 'na');
});

test('hard freeze reason', () => {
  const w = [wx('2027-04-01', 80, 50), wx('2027-04-02', 80, 50), wx('2027-04-03', 70, 24)];
  const s = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-05' });
  assert.equal(s.days[2].reasons[1], 'Hard freeze (24°F) set the bacteria count back to zero; it starts again tomorrow');
});

test('seasonState: no date, not started, ok', () => {
  assert.equal(seasonState(group({ firstBloom: null }), '2027-04-13'), 'no-bloom-date');
  assert.equal(seasonState(group({ firstBloom: '2027-04-20' }), '2027-04-13'), 'not-started');
  assert.equal(seasonState(group(), '2027-04-13'), 'ok');
  assert.equal(seasonState(group(), '2027-04-01'), 'ok');
});

test('seasonState: last year\'s first bloom is last-year, petal fall or not', () => {
  assert.equal(seasonState(group({ firstBloom: '2026-04-01' }), '2027-01-05'), 'last-year');
  assert.equal(seasonState(group({ firstBloom: '2026-04-01', petalFall: '2026-04-25' }), '2027-03-01'), 'last-year');
});

test('seasonState: blank petal fall more than 60 days after first bloom is stale', () => {
  assert.equal(seasonState(group(), '2027-05-31'), 'ok'); // 60 days
  assert.equal(seasonState(group(), '2027-06-01'), 'stale'); // 61 days
  assert.equal(seasonState(group({ petalFall: '2027-04-25' }), '2027-11-01'), 'ok');
});

test('earlierDays: past bloom days, newest first, without before or after days', () => {
  const w = [wx('2027-03-31', 75, 50), ...warm4(), wx('2027-04-05', 75, 50), wx('2027-04-06', 75, 50)];
  const s = buildSeason({ weather: w, group: group({ petalFall: '2027-04-04' }), overrides: {}, today: '2027-04-06' });
  assert.deepEqual(earlierDays(s.days, '2027-04-06', '2027-04-01').map((d) => d.date), ['2027-04-03', '2027-04-02', '2027-04-01']);
  const t = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-03' });
  assert.deepEqual(earlierDays(t.days, '2027-04-03', '2027-04-01').map((d) => d.date), ['2027-04-02', '2027-04-01']);
  assert.deepEqual(earlierDays(t.days, '2027-04-01', '2027-04-01'), []);
});

// --- Stations, sprays, measured run, chart series ---

const iso = (md) => { const [m, d] = md.split('/'); return `2027-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; };
// Table 1 example 3 as a season: a day before bloom, the 17 bloom days, then ten days after petal fall.
const ex3Season = () => ({
  weather: [wx('2027-04-13', 65, 50),
    ...T1[3].map((r) => wx(iso(r.date), r.max, r.min, r.wet)),
    ...['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map((d) => wx(`2027-05-${d}`, 72, 52))],
  group: group({ firstBloom: '2027-04-14', petalFall: '2027-05-01' }),
  overrides: { '2027-04-16': { dew: true }, '2027-04-20': { max: 84 } },
  today: '2027-04-27',
});
// A station day summary as js/stations/days.js produces it.
const sd = (date, over = {}) => ({ date, max: 75, min: 50, rain: 0, dew: false, coverage: 1, heat: { dd40: 22, dd65: 1, dd55: 9 }, n: 288, ...over });
const stationOf = (...days) => new Map(days.map((d) => [d.date, d]));

test('no station, no sprays: identical to v1', () => {
  // Captured from the v1 buildSeason (commit 8388849) before stations and sprays were added.
  const V1_RISK = ['na', 'low', 'high', 'mod', 'mod', 'high', 'high', 'high', 'high', 'high', 'high', 'high', 'inf', 'inf', 'high', 'low', 'high', 'high', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'none', 'none'];
  const V1_EIP = [null, 0, 12, 8, 57, 202, 327, 376, 364, 352, 279, 158, 230, 182, 170, 97, 158, 158, null, null, null, null, null, null, null, null, null, null];
  const V1_INF = [
    { date: '2027-04-25', isForecast: false, symptomsDate: '2027-05-07' },
    { date: '2027-04-26', isForecast: false, symptomsDate: '2027-05-09' },
  ];
  for (const s of [buildSeason(ex3Season()), buildSeason({ ...ex3Season(), group: { ...ex3Season().group, sprays: [] } })]) {
    assert.deepEqual(s.days.map((d) => d.risk), V1_RISK);
    assert.deepEqual(s.days.map((d) => d.eip), V1_EIP);
    assert.deepEqual(s.infections, V1_INF);
    assert.ok(s.days.every((d) => d.measured === null && d.eipMeasured === null && d.riskMeasured === null && d.spray === null));
    assert.equal(s.days[3].source, 'you');
    assert.equal(s.days[7].source, 'you');
    assert.equal(s.days[4].source, 'service');
  }
});

test('good station day beats the service, override beats both', () => {
  const station = stationOf(
    sd('2027-04-02', { max: 80, min: 55, rain: 0.2 }),
    sd('2027-04-03', { max: 78, min: 52, rain: 0.1, dew: true }),
  );
  const s = buildSeason({ weather: warm4(), group: group(), overrides: { '2027-04-03': { max: 70 } }, today: '2027-04-10', station });
  assert.equal(s.days[0].source, 'service');
  const d1 = s.days[1];
  assert.deepEqual([d1.weather.max, d1.weather.min, d1.weather.rain, d1.weather.dew], [80, 55, 0.2, false]);
  assert.equal(d1.source, 'station');
  const d2 = s.days[2];
  assert.deepEqual([d2.weather.max, d2.weather.min, d2.weather.rain, d2.weather.dew], [70, 52, 0.1, true]);
  assert.equal(d2.weather.own.max, true);
  assert.equal(d2.weather.own.min, false);
  assert.equal(d2.source, 'you');
});

test('an override that says no dew beats the station', () => {
  const station = stationOf(sd('2027-04-02', { dew: true }));
  const s = buildSeason({ weather: warm4(), group: group(), overrides: { '2027-04-02': { dew: false } }, today: '2027-04-10', station });
  assert.equal(s.days[1].weather.dew, false);
  assert.equal(s.days[1].source, 'you');
  const t = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-10', station });
  assert.equal(t.days[1].weather.dew, true);
  assert.equal(t.days[1].checks[2], true);
});

test('low-coverage station day is ignored', () => {
  const station = stationOf(sd('2027-04-02', { max: 90, min: 60, rain: 0.5, dew: true, coverage: 0.5, heat: { dd40: 40, dd65: 15, dd55: 25 } }));
  const s = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-10', station });
  const base = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-10' });
  const d = s.days[1];
  assert.deepEqual([d.weather.max, d.weather.min, d.weather.rain, d.weather.dew], [75, 50, 0, false]);
  assert.equal(d.source, 'service');
  assert.equal(d.measured, 'estimated');
  assert.deepEqual(s.days.map((x) => x.eipMeasured), base.days.map((x) => x.eip));
});

test('today combines station and forecast', () => {
  const w = [wx('2027-04-01', 75, 50), wx('2027-04-02', 75, 50), wx('2027-04-03', 75, 50, 0.05), wx('2027-04-04', 75, 50)];
  const station = stationOf(
    sd('2027-04-03', { max: 78, min: 52, rain: 0.02, coverage: 0.4, n: 120 }),
    sd('2027-04-04', { max: 40, min: 39, rain: 1, coverage: 0.01, n: 1 }),
  );
  const s = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-03', station });
  const t = s.days[2];
  assert.deepEqual([t.weather.max, t.weather.min, t.weather.rain], [78, 50, 0.05]);
  assert.equal(t.source, 'station');
  assert.equal(t.measured, 'estimated');
  const f = s.days[3];
  assert.deepEqual([f.weather.max, f.weather.min, f.weather.rain], [75, 50, 0]);
  assert.equal(f.source, 'service');
  // Station rain above the forecast wins too.
  const wet = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-03', station: stationOf(sd('2027-04-03', { rain: 0.3, coverage: 0.2, n: 50 })) });
  assert.equal(wet.days[2].weather.rain, 0.3);
});

test('measured run uses station heat', () => {
  const heat = { dd40: 30, dd65: 10, dd55: 20 };
  const station = stationOf(sd('2027-04-02', { heat }));
  const s = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-10', station });
  const base = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-10' });
  assert.deepEqual(s.days.map((d) => d.eip), base.days.map((d) => d.eip));
  assert.deepEqual(s.days.map((d) => d.risk), base.days.map((d) => d.risk));
  const input = warm4().map((d) => ({ max: d.max, min: d.min, wet: 0, stage: 'bloom' }));
  input[1].heat = heat;
  const expected = predict(input, 'apple').days;
  assert.deepEqual(s.days.map((d) => d.eipMeasured), expected.map((d) => d.eip));
  assert.notEqual(s.days[1].eipMeasured, s.days[1].eip);
  assert.deepEqual(s.days.map((d) => d.riskMeasured), expected.map((d) => ['low', 'mod', 'high', 'inf'][d.risk]));
  assert.deepEqual(s.days.map((d) => d.measured), ['estimated', 'measured', 'estimated', 'estimated']);
});

test('planned spray', () => {
  const g = group({ sprays: [{ date: '2027-04-03', efficacy: 100 }] });
  const base = buildSeason({ weather: warm4(), group: group(), overrides: {}, today: '2027-04-02' });
  const s = buildSeason({ weather: warm4(), group: g, overrides: {}, today: '2027-04-02' });
  const d = s.days[2];
  assert.deepEqual(d.spray, { efficacy: 100, planned: true, effective: true, eipBefore: base.days[2].eip });
  assert.ok(base.days[2].eip > 0);
  assert.ok(d.eip < base.days[2].eip);
  assert.equal(d.reasons.at(-1), `Planned spray (100%): EIP ${base.days[2].eip} → ${d.eip}; the count starts again tomorrow`);
  assert.equal(d.checks[2], true);
  assert.equal(d.reasons[2], 'Sprayed: a spray day counts as wet');
  assert.equal(s.days[1].spray, null);
  const past = buildSeason({ weather: warm4(), group: g, overrides: {}, today: '2027-04-05' });
  assert.equal(past.days[2].spray.planned, false);
  assert.equal(past.days[2].reasons.at(-1), `Sprayed (100%): EIP ${base.days[2].eip} → ${past.days[2].eip}; the count starts again tomorrow`);
});

test('spray outside bloom has no effect and says so', () => {
  const w = [wx('2027-03-31', 75, 50), ...warm4(), wx('2027-04-05', 75, 50)];
  const g = group({ petalFall: '2027-04-05', sprays: [{ date: '2027-03-31', efficacy: 90 }, { date: '2027-04-05', efficacy: 100 }] });
  const s = buildSeason({ weather: w, group: g, overrides: {}, today: '2027-04-10' });
  const base = buildSeason({ weather: w, group: group({ petalFall: '2027-04-05' }), overrides: {}, today: '2027-04-10' });
  assert.deepEqual(s.days.map((d) => d.eip), base.days.map((d) => d.eip));
  assert.deepEqual(s.days.map((d) => d.risk), base.days.map((d) => d.risk));
  assert.deepEqual(s.days[0].spray, { efficacy: 90, planned: false, effective: false });
  assert.deepEqual(s.days[0].reasons, ['Sprayed (90%): no effect on blossom risk outside bloom']);
  assert.deepEqual(s.days[5].reasons, ['Sprayed (100%): no effect on blossom risk outside bloom']);
});

test('deleting a spray restores the unsprayed result', () => {
  const args = { weather: warm4(), overrides: {}, today: '2027-04-10' };
  const two = [{ date: '2027-04-02', efficacy: 100 }, { date: '2027-04-03', efficacy: 90 }];
  const sprayed = buildSeason({ ...args, group: group({ sprays: two }) });
  const one = buildSeason({ ...args, group: group({ sprays: [two[0]] }) });
  const none = buildSeason({ ...args, group: group({ sprays: [] }) });
  const v1 = buildSeason({ ...args, group: group() });
  const eips = (s) => s.days.map((d) => d.eip);
  const risks = (s) => s.days.map((d) => d.risk);
  // Delete the second spray from the two-spray list: the result is the one-spray season, not the two-spray one.
  const deleted = buildSeason({ ...args, group: group({ sprays: two.filter((x) => x.date !== '2027-04-03') }) });
  assert.deepEqual(eips(deleted), eips(one));
  assert.deepEqual(risks(deleted), risks(one));
  assert.deepEqual(deleted.days.map((d) => d.spray), one.days.map((d) => d.spray));
  for (const i of [2, 3]) assert.notEqual(eips(deleted)[i], eips(sprayed)[i]);
  assert.equal(deleted.days[2].spray, null);
  // Delete the last one too: back to the unsprayed (v1) result.
  assert.deepEqual(eips(none), eips(v1));
  assert.deepEqual(risks(none), risks(v1));
  for (const i of [1, 2, 3]) assert.notEqual(eips(one)[i], eips(none)[i]);
  assert.deepEqual(none, v1);
});

test('series spans first bloom to petal fall', () => {
  const w = [wx('2027-03-31', 75, 50), ...warm4(), wx('2027-04-05', 80, 60, 0.2), wx('2027-04-06', 75, 50), wx('2027-04-07', 75, 50), wx('2027-04-08', 75, 50)];
  const g = group({ petalFall: '2027-04-07', sprays: [{ date: '2027-04-03', efficacy: 100 }] });
  const station = stationOf(sd('2027-04-02', { heat: { dd40: 30, dd65: 10, dd55: 20 } }));
  const s = buildSeason({ weather: w, group: g, overrides: {}, today: '2027-04-05', station });
  assert.deepEqual(s.series.map((p) => p.date), ['2027-04-01', '2027-04-02', '2027-04-03', '2027-04-04', '2027-04-05', '2027-04-06']);
  const bloom = s.days.slice(1, 7);
  assert.deepEqual(s.series, bloom.map((d) => ({
    date: d.date, eip: d.eip, eipMeasured: d.eipMeasured, spray: d.date === '2027-04-03', infection: d.risk === 'inf', forecast: d.date > '2027-04-05',
  })));
  assert.ok(s.series.some((p) => p.infection));
  assert.deepEqual(s.series.map((p) => p.forecast), [false, false, false, false, false, true]);
  // Bloom still going: the series stops at the last day with weather.
  const open = [...warm4(), wx('2027-04-05', null, null, null)];
  const t = buildSeason({ weather: open, group: group(), overrides: {}, today: '2027-04-03' });
  assert.deepEqual(t.series.map((p) => [p.date, p.eipMeasured]), [['2027-04-01', null], ['2027-04-02', null], ['2027-04-03', null], ['2027-04-04', null]]);
  assert.deepEqual(buildSeason({ weather: warm4(), group: group({ firstBloom: null }), overrides: {}, today: '2027-04-03' }).series, []);
});

test('a temperature override on a good station day makes the measured run use the sine', () => {
  const station = stationOf(sd('2027-04-02', { heat: { dd40: 30, dd65: 10, dd55: 20 } }));
  const args = { weather: warm4(), group: group(), today: '2027-04-10', station };
  for (const o of [{ max: 76 }, { min: 49 }]) {
    const s = buildSeason({ ...args, overrides: { '2027-04-02': o } });
    assert.equal(s.days[1].measured, 'estimated');
    assert.equal(s.days[1].eipMeasured, s.days[1].eip);
  }
  // A rain-only override keeps the station heat.
  const r = buildSeason({ ...args, overrides: { '2027-04-02': { rain: 0.2 } } });
  assert.equal(r.days[1].measured, 'measured');
});

test('a station day without rain uses the service rain', () => {
  const w = [wx('2027-04-01', 75, 50), wx('2027-04-02', 75, 50, 0.3), wx('2027-04-03', 75, 50, 0.2), wx('2027-04-04', 75, 50)];
  const station = stationOf(sd('2027-04-02', { max: 80, min: 55, rain: null }), sd('2027-04-03', { max: 78, min: 52, rain: null, coverage: 0.3, n: 80 }));
  const s = buildSeason({ weather: w, group: group(), overrides: {}, today: '2027-04-03', station });
  assert.deepEqual([s.days[1].weather.max, s.days[1].weather.min, s.days[1].weather.rain], [80, 55, 0.3]);
  assert.equal(s.days[1].source, 'station');
  assert.equal(s.days[1].checks[2], true);
  assert.deepEqual([s.days[2].weather.max, s.days[2].weather.rain], [78, 0.2]);
  assert.equal(s.days[2].source, 'station');
});

test('usableGreenTip', () => {
  const g = (greenTip, firstBloom = '2027-04-01') => ({ greenTip, firstBloom });
  assert.equal(usableGreenTip(g('2027-03-10')), '2027-03-10');
  assert.equal(usableGreenTip(g('2027-04-01')), '2027-04-01');
  assert.equal(usableGreenTip(g('2027-04-02')), null);
  assert.equal(usableGreenTip(g('2027-12-02', '2028-03-31')), '2027-12-02'); // 120 days
  assert.equal(usableGreenTip(g('2027-12-01', '2028-03-31')), null); // 121 days
  assert.equal(usableGreenTip(g('2026-03-10')), null);
  assert.equal(usableGreenTip(g('2027-03-10', null)), null);
  assert.equal(usableGreenTip(g(null)), null);
  assert.equal(usableGreenTip({ firstBloom: '2027-04-01' }), null);
});

test('weatherRange starts at a usable green tip, else the day before first bloom', () => {
  assert.deepEqual(weatherRange(group({ greenTip: '2027-03-10' }), '2027-04-13'), { start: '2027-03-10', end: '2027-04-19' });
  assert.deepEqual(weatherRange(group({ greenTip: '2027-04-01' }), '2027-04-13'), { start: '2027-03-31', end: '2027-04-19' });
  assert.deepEqual(weatherRange(group({ greenTip: '2027-04-05' }), '2027-04-13'), { start: '2027-03-31', end: '2027-04-19' });
  assert.deepEqual(weatherRange(group({ greenTip: null }), '2027-04-13'), { start: '2027-03-31', end: '2027-04-19' });
});

// n days of 75/55 weather from 2027-03-01 (day 0); first bloom on day 10.
const symptomSeason = (n, extra = {}) => {
  const weather = Array.from({ length: n }, (_, i) => wx(addDays('2027-03-01', i), 75, 55));
  const g = group({ firstBloom: addDays('2027-03-01', 10), ...extra });
  return { weather, group: g, d: (i) => addDays('2027-03-01', i), run: (o = {}) => buildSeason({ weather, group: g, overrides: {}, today: addDays('2027-03-01', n - 1), ...o }) };
};

test('buildSeason symptoms: canker and shoot blight dates from the green tip', () => {
  const t = symptomSeason(45, { greenTip: '2027-03-01' });
  const s = t.run().symptoms;
  assert.deepEqual(s.canker, { marginDate: t.d(19), date: t.d(30), pct: null });
  assert.deepEqual(s.shoot, { fromDate: t.d(30), date: t.d(41), pct: null });
  assert.equal(s.greenTip, '2027-03-01');
  assert.equal(s.through, t.d(44));
  assert.equal(s.station, null);
});

test('buildSeason symptoms: partway through the canker clock', () => {
  const t = symptomSeason(25, { greenTip: '2027-03-01' });
  const s = t.run().symptoms;
  assert.deepEqual(s.canker, { marginDate: t.d(19), date: null, pct: 49 });
  assert.deepEqual(s.shoot, { fromDate: null, date: null, pct: null });
});

test('buildSeason symptoms: shoot pct is 0 on its start day and the day number after', () => {
  const t = symptomSeason(31, { greenTip: '2027-03-01' });
  assert.equal(t.run().symptoms.shoot.pct, 0);
  assert.equal(symptomSeason(32, { greenTip: '2027-03-01' }).run().symptoms.shoot.pct, 10);
});

test('buildSeason symptoms: percentages are as of today, dates cover the forecast days', () => {
  const t = symptomSeason(32, { greenTip: '2027-03-01' });
  const atToday = t.run({ today: t.d(24) }).symptoms; // 7 days of weather past today
  const direct = symptomSeason(25, { greenTip: '2027-03-01' }).run().symptoms;
  assert.equal(atToday.canker.pct, direct.canker.pct);
  assert.equal(atToday.canker.pct, 49);
  assert.equal(atToday.through, t.d(24));
  assert.equal(atToday.canker.marginDate, t.d(19));
  assert.equal(atToday.canker.date, t.d(30));
  assert.equal(atToday.shoot.pct, null);
});

test('buildSeason symptoms: station run gives the measured dates', () => {
  const t = symptomSeason(45, { greenTip: '2027-03-01' });
  const station = new Map(); // no good station days: measured run equals the standard one
  assert.deepEqual(t.run({ station }).symptoms.station, { cankerDate: t.d(30), shootDate: t.d(41) });
});

test('buildSeason symptoms: null without a usable green tip or a weather day for it', () => {
  assert.equal(symptomSeason(45).run().symptoms, null);
  assert.equal(symptomSeason(45, { greenTip: '2027-04-01' }).run().symptoms, null); // after first bloom
  assert.equal(symptomSeason(45, { greenTip: '2027-02-20' }).run().symptoms, null); // not among the weather days
  assert.equal(buildSeason({ weather: warm4(), group: group({ firstBloom: null, greenTip: '2027-03-01' }), overrides: {}, today: '2027-04-10' }).symptoms, null);
});

test('buildSeason without a green tip is the same as before, apart from symptoms: null', () => {
  const t = symptomSeason(45);
  const { symptoms, ...rest } = t.run();
  assert.equal(symptoms, null);
  const { symptoms: s2, ...withTip } = t.run({ group: { ...t.group, greenTip: null } });
  assert.deepEqual(withTip, rest);
  assert.ok(rest.days.length === 45 && rest.days[0].stage === 'before');
});

test('greenTipIgnored: a saved green tip more than 120 days before first bloom is ignored', async () => {
  const { greenTipIgnored, GREEN_TIP_MAX_DAYS } = await import('../js/season.js');
  assert.equal(GREEN_TIP_MAX_DAYS, 120);
  assert.equal(greenTipIgnored({ greenTip: '2026-11-01', firstBloom: '2027-04-02' }), true);
  assert.equal(greenTipIgnored({ greenTip: '2027-03-01', firstBloom: '2027-04-02' }), false);
  assert.equal(greenTipIgnored({ greenTip: '2027-04-10', firstBloom: '2027-04-02' }), false); // an error, not "ignored"
  assert.equal(greenTipIgnored({ greenTip: null, firstBloom: '2027-04-02' }), false);
  assert.equal(greenTipIgnored({ greenTip: '2026-11-01', firstBloom: null }), false);
});
