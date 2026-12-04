import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ucDegreeHours, ucLine } from '../js/engine/uc-rule.js';
import { buildSeason, weatherRange, seasonState, earlierDays } from '../js/season.js';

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
