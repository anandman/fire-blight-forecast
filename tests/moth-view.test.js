import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mothRange, buildMoth, fetchMothWeather } from '../js/moth.js';
import { checkBiofix, mothBlocks, mothHtml, unusedDateMessages, stationLineText, LABELS } from '../js/ui/moth-view.js';
import { addDays, daysBetween } from '../js/dates.js';
import { mothDD } from '../js/engine/moth.js';

const run = (start, n, f = () => [48, 82]) => Array.from({ length: n }, (_, i) => {
  const [min, max] = f(i);
  return { date: addDays(start, i), min, max, rain: 0 };
});

test('mothRange: first biofix to the last forecast day', () => {
  assert.deepEqual(mothRange('2027-04-03', '2027-04-13'), { start: '2027-04-03', end: '2027-04-19' });
  assert.deepEqual(mothRange('2027-04-03', '2027-04-13', 3), { start: '2027-04-03', end: '2027-04-15' });
});

test('mothRange: stops at October 31 of the biofix year', () => {
  assert.deepEqual(mothRange('2027-04-03', '2027-10-28'), { start: '2027-04-03', end: '2027-10-31' });
  assert.deepEqual(mothRange('2027-04-03', '2027-10-20').end, '2027-10-26');
});

test('mothRange: a past year runs to October 31 of that year', () => {
  assert.deepEqual(mothRange('2026-04-03', '2027-04-13'), { start: '2026-04-03', end: '2026-10-31' });
});

test('mothRange: a biofix after the last forecast day gives start after end', () => {
  const r = mothRange('2027-04-20', '2027-04-13');
  assert.ok(r.start > r.end);
  const edge = mothRange('2027-04-19', '2027-04-13');
  assert.equal(edge.start, edge.end);
});

test('buildMoth: data days up to today, forecast after, through is the last data day', () => {
  const weather = run('2027-04-03', 17); // Apr 3 .. Apr 19; today Apr 13
  const r = buildMoth({ weather, biofix: ['2027-04-03', null, null], today: '2027-04-13' });
  assert.equal(r.through, '2027-04-13');
  const kinds = r.generations[0].points.map((p) => p.kind).filter(Boolean);
  assert.ok(kinds.every((k) => k === 'data' || k === 'forecast'));
  assert.equal(r.generations[0].ddSoFar, 11 * mothDD(48, 82));
  assert.ok(r.generations[0].dd > r.generations[0].ddSoFar); // forecast days are counted in dd, not in ddSoFar
});

test('buildMoth: a finished day with good station coverage uses the station; today and thin days do not', () => {
  const weather = run('2027-04-03', 5, () => [40, 60]); // cool: no degree-days from the service
  const station = new Map([
    ['2027-04-03', { max: 88, min: 50, coverage: 1, n: 100 }],
    ['2027-04-04', { max: 88, min: 50, coverage: 0.5, n: 50 }], // thin: ignored
    ['2027-04-07', { max: 88, min: 50, coverage: 1, n: 100 }], // today: ignored
  ]);
  const withSt = buildMoth({ weather, station, biofix: ['2027-04-03', null, null], today: '2027-04-07' });
  const without = buildMoth({ weather, biofix: ['2027-04-03', null, null], today: '2027-04-07' });
  const expected = without.generations[0].dd - mothDD(40, 60) + mothDD(50, 88);
  assert.ok(Math.abs(withSt.generations[0].dd - expected) < 1e-9);
});

test('buildMoth: rough days follow the forecast and use last year by month and day', () => {
  const weather = run('2027-09-01', 7, () => [50, 70]); // Sep 1..7, today Sep 1
  const lastYear = run('2026-09-08', 54, () => [55, 80]); // Sep 8 .. Oct 31
  const r = buildMoth({ weather, lastYear, biofix: ['2027-09-01', null, null], today: '2027-09-01' });
  const kinds = new Set();
  const all = r.generations.flatMap((g) => g.points).filter((p) => p.date);
  all.forEach((p) => kinds.add(p.kind));
  assert.deepEqual([...kinds], ['rough']); // 70 degree-days from the weather days: every dated point is in last year's days
  // the series reached Oct 31: a very warm last year pushes a point into the rough days
  const hot = buildMoth({ weather, lastYear: run('2026-09-08', 54, () => [60, 88]), biofix: ['2027-09-01', null, null], today: '2027-09-01' });
  const pts = hot.generations[0].points;
  assert.ok(pts.some((p) => p.kind === 'rough'));
  assert.equal(hot.through, '2027-09-01');
});

test('buildMoth: no lastYear means no rough days', () => {
  const weather = run('2027-09-01', 7, () => [60, 88]);
  const r = buildMoth({ weather, biofix: ['2027-09-01', null, null], today: '2027-09-01' });
  assert.ok(r.generations[0].points.every((p) => p.kind !== 'rough'));
});

test('buildMoth: null temperatures end the series', () => {
  const weather = run('2027-04-03', 3).concat([{ date: '2027-04-06', min: null, max: 80 }, { date: '2027-04-07', min: 50, max: 80 }]);
  const r = buildMoth({ weather, biofix: ['2027-04-03', null, null], today: '2027-04-10' });
  assert.equal(r.through, '2027-04-05');
});

test('buildMoth: a past year replays the summer as data only', () => {
  const weather = run('2026-04-03', 212, () => [52, 86]); // to Oct 31
  const r = buildMoth({ weather, biofix: ['2026-04-03', null, null], today: '2027-04-13' });
  assert.equal(r.through, '2026-10-31');
  assert.ok(r.generations.length >= 2);
  assert.ok(r.generations.flatMap((g) => g.points).every((p) => p.kind === null || p.kind === 'data'));
});

test('buildMoth: no biofix or empty weather gives no generations', () => {
  assert.deepEqual(buildMoth({ weather: [], biofix: ['2027-04-03', null, null], today: '2027-04-13' }).generations, []);
  assert.equal(buildMoth({ weather: [], biofix: [null, null, null], today: '2027-04-13' }).through, null);
});

test('checkBiofix: out of order and other-year dates are reported and not used', () => {
  assert.deepEqual(checkBiofix(['2027-04-03', '2027-07-01', '2027-08-20']), { used: ['2027-04-03', '2027-07-01', '2027-08-20'], messages: ['', '', ''] });
  const a = checkBiofix(['2027-04-03', '2027-04-03', null]);
  assert.deepEqual(a.used, ['2027-04-03', null, null]);
  assert.equal(a.messages[1], 'The second flight date is before the first biofix.');
  const b = checkBiofix(['2027-04-03', '2027-07-01', '2027-06-01']);
  assert.deepEqual(b.used, ['2027-04-03', '2027-07-01', null]);
  assert.equal(b.messages[2], 'The third flight date is before the second flight.');
  const c = checkBiofix(['2027-04-03', '2028-01-05', null]);
  assert.deepEqual(c.used, ['2027-04-03', null, null]);
  assert.equal(c.messages[1], 'Use dates from the same year as the first biofix.');
  const d = checkBiofix(['2027-04-03', null, '2027-03-01']);
  assert.equal(d.messages[2], 'The third flight date is before the first biofix.');
  assert.deepEqual(checkBiofix([null, '2027-07-01', null]).used, [null, null, null]);
});

test('mothBlocks: heading, start, degree-days and one line per point', () => {
  const weather = run('2027-04-03', 17, () => [50, 88]);
  const r = buildMoth({ weather, biofix: ['2027-04-03', null, null], today: '2027-04-13' });
  const [g1] = mothBlocks(r);
  assert.equal(g1.heading, 'First flight');
  assert.equal(g1.start, 'First biofix: Apr 3');
  assert.match(g1.dd, /^\d+ degree-days so far$/);
  assert.equal(g1.points.length, 5);
  assert.ok(g1.points[0].text.startsWith('Apr '));
  assert.ok(g1.points[0].text.includes('Eggs begin to hatch (160 degree-days). UC times the first spray here when trap catches are high.'));
});

test('mothBlocks: not within the weather, forecast and rough suffixes, estimated wording', () => {
  const weather = run('2027-07-20', 12, () => [55, 88]); // 22 degree-days a day; today Jul 29, forecast Jul 30-31
  const lastYear = run('2026-08-01', 92, () => [60, 88]);
  const r = buildMoth({ weather, lastYear, biofix: ['2027-07-20', null, null], today: '2027-07-29' });
  const blocks = mothBlocks(r);
  const lines = blocks.flatMap((b) => b.points.map((p) => p.text));
  assert.ok(lines.some((t) => t.includes('(forecast)')));
  assert.ok(lines.some((t) => t.endsWith("(rough estimate from last year's weather)")));
  assert.ok(lines.every((t) => !t.includes('rough') || t.endsWith("(rough estimate from last year's weather)")));
  assert.ok(lines.some((t) => t.includes('not within the weather we have')));
  const g2 = blocks.find((b) => b.heading === 'Second flight');
  assert.equal(g2.start, "Second flight starts about Sep 3 (rough estimate from last year's weather). Estimated from degree-days; enter the date your trap catches rise.");
});

test('mothBlocks: a given second flight date is not called estimated', () => {
  const weather = run('2027-04-03', 150, () => [52, 86]);
  const r = buildMoth({ weather, biofix: ['2027-04-03', '2027-06-20', null], today: '2027-09-01' });
  const g2 = mothBlocks(r).find((b) => b.heading === 'Second flight');
  assert.equal(g2.start, 'Second flight began: Jun 20');
});

test('LABELS carry the brief text', () => {
  assert.equal(LABELS[1].spray, "UC's usual first-spray timing (250 degree-days).");
  assert.equal(LABELS[1].spray2, "UC's second-spray timing if moths are still flying (600 to 700 degree-days).");
  assert.equal(LABELS[1].fruit, 'Check fruit for stings and entries (900 to 1000 degree-days).');
  assert.equal(LABELS[1].next, 'Second flight expected (about 1060 degree-days).');
  assert.equal(LABELS[2].spray, "UC's spray timing for this flight (200 to 250 degree-days).");
  assert.equal(LABELS[2].next, 'Third flight expected (about 1100 to 1200 degree-days).');
});

test('mothHtml: escapes dynamic text and ends with the UC footer', () => {
  const html = mothHtml({ generations: [] }, { messages: ['<b>x</b>'] });
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(html.includes('Timing figures are UC IPM&#39;s for apples. This is not spray advice: follow UC IPM and the product label.'));
  assert.ok(html.includes('href="https://ipm.ucanr.edu/agriculture/apple/codling-moth/"'));
});

const gen2 = (r) => mothBlocks(r).find((b) => b.heading === 'Second flight');

test('estimated start carries the suffix of the day it falls on', () => {
  const lastYear = run('2026-07-25', 98, () => [60, 88]);
  const rough = buildMoth({ weather: run('2027-07-20', 11, () => [55, 88]), lastYear, biofix: ['2027-07-20', null, null], today: '2027-07-24' });
  assert.equal(rough.generations[1].startKind, 'rough');
  assert.ok(gen2(rough).start.includes("(rough estimate from last year's weather). Estimated from degree-days"), gen2(rough).start);
  // forecast: weather is hot enough that the 1060 mark falls on a forecast day
  const fc = buildMoth({ weather: run('2027-07-01', 60, () => [60, 88]), biofix: ['2027-07-01', null, null], today: '2027-07-30' });
  assert.equal(fc.generations[1].startKind, 'forecast');
  assert.ok(gen2(fc).start.includes('(forecast). Estimated from degree-days'), gen2(fc).start);
  const meas = buildMoth({ weather: run('2027-07-01', 60, () => [60, 88]), biofix: ['2027-07-01', null, null], today: '2027-09-01' });
  assert.equal(meas.generations[1].startKind, 'data');
  assert.ok(!gen2(meas).start.includes('(forecast)') && !gen2(meas).start.includes('rough'));
  // an entered date on a forecast day is labelled too
  const given = buildMoth({ weather: run('2027-07-01', 40, () => [60, 88]), biofix: ['2027-07-01', '2027-08-05', null], today: '2027-07-30' });
  assert.equal(gen2(given).start, 'Second flight began: Aug 5 (forecast)');
});

test('fetchMothWeather: one call for a near start or a finished range, two for a long range', async () => {
  const calls = [];
  const gw = async (p) => { calls.push(p); return { days: run(p.start, daysBetween(p.start, p.end) + 1).map((d) => ({ date: d.date })), stale: false }; };
  const loc = { lat: 1, lon: 2 };
  const today = '2027-07-01';
  const r = await fetchMothWeather(gw, loc, { start: '2027-03-01', end: '2027-07-07' }, today);
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0].start, calls[0].end, calls[1].start, calls[1].end], ['2027-03-01', '2027-06-30', '2027-07-01', '2027-07-07']);
  const dates = r.days.map((d) => d.date);
  assert.equal(dates.length, daysBetween('2027-03-01', '2027-07-07') + 1);
  assert.deepEqual(dates, dates.map((_, i) => addDays('2027-03-01', i)));
  calls.length = 0;
  await fetchMothWeather(gw, loc, { start: '2027-04-02', end: '2027-07-07' }, today); // 90 days back
  await fetchMothWeather(gw, loc, { start: addDays(today, -92), end: '2027-07-07' }, today);
  await fetchMothWeather(gw, loc, { start: '2026-04-01', end: '2026-10-31' }, today);
  assert.equal(calls.length, 3);
  calls.length = 0;
  await fetchMothWeather(gw, loc, { start: addDays(today, -93), end: '2027-07-07' }, today); // 93 days back: two parts
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0].end, calls[1].start], [addDays(today, -1), today]);
  const bad = async (p) => { if (p.start === today) throw new Error('x'); return { days: [] }; };
  await assert.rejects(fetchMothWeather(bad, loc, { start: '2027-03-01', end: '2027-07-07' }, today));
  const bad1 = async (p) => { if (p.start !== today) throw new Error('x'); return { days: [] }; };
  await assert.rejects(fetchMothWeather(bad1, loc, { start: '2027-03-01', end: '2027-07-07' }, today));
});

test('buildMoth: a February 29 with no match borrows February 28 instead of ending the rough days', () => {
  const lastYear = run('2027-02-20', 270, () => [60, 88]); // 2027 has no February 29
  const r = buildMoth({ weather: run('2028-02-20', 9, () => [50, 70]), lastYear, biofix: ['2028-02-20', null, null], today: '2028-02-25' });
  // nine weather days, then every day Feb 29 .. Oct 31 (Feb 29 from Feb 28) at last year's 60/88
  const rough = daysBetween('2028-02-29', '2028-10-31') + 1;
  assert.ok(Math.abs(r.generations[0].dd - (9 * mothDD(50, 70) + rough * mothDD(60, 88))) < 1e-6);
});

test('mothHtml: a past season says its year, this year does not', () => {
  assert.ok(mothHtml({ generations: [] }, { season: '2026' }).includes('2026 season'));
  assert.ok(!mothHtml({ generations: [] }).includes(' season'));
});

test('mothBlocks: a past season says degree-days without "so far"', () => {
  const r = buildMoth({ weather: run('2026-04-03', 212, () => [52, 86]), biofix: ['2026-04-03', null, null], today: '2027-04-13' });
  assert.match(mothBlocks(r, { past: true })[0].dd, /^\d+ degree-days$/);
  assert.match(mothBlocks(r)[0].dd, /^\d+ degree-days so far$/);
  assert.match(mothHtml(r, { season: '2026' }), /\d+ degree-days<\/p>/);
});

test('mothBlocks: range points start "from", single points do not', () => {
  const r = buildMoth({ weather: run('2027-04-03', 130, () => [50, 88]), biofix: ['2027-04-03', null, null], today: '2027-09-01' });
  const [g1] = mothBlocks(r);
  const by = Object.fromEntries(g1.points.map((p) => [p.key, p.text]));
  assert.ok(by.spray2.startsWith('from '), by.spray2);
  assert.ok(by.fruit.startsWith('from '), by.fruit);
  assert.ok(!by.hatch.startsWith('from ') && !by.spray.startsWith('from ') && !by.next.startsWith('from '));
  const g2 = mothBlocks(buildMoth({ weather: run('2027-04-03', 210, () => [50, 88]), biofix: ['2027-04-03', null, null], today: '2027-11-01' }))[1];
  assert.ok(g2.points.find((p) => p.key === 'spray').text.startsWith('from '));
  assert.ok(g2.points.find((p) => p.key === 'next').text.startsWith('from '));
});

test('mothHtml: counted-through note, with the forecast caveat only when through is today', () => {
  const r = { generations: [] };
  const a = mothHtml(r, { through: '2027-04-13', today: '2027-04-13' });
  assert.ok(a.includes("Counted through Apr 13. Today's high and low are still the forecast."));
  const b = mothHtml(r, { through: '2026-10-31', today: '2027-04-13', season: '2026' });
  assert.ok(b.includes('Counted through Oct 31.</p>'));
  assert.ok(!b.includes('forecast') && !a.includes('last day with measured weather'));
});

test('unusedDateMessages: an entered date the engine did not use is explained', () => {
  const weather = run('2027-04-03', 150, () => [52, 86]);
  // third date before the estimated second flight, no second date given
  const early = buildMoth({ weather, biofix: ['2027-04-03', null, '2027-05-01'], today: '2027-09-01' });
  assert.deepEqual(unusedDateMessages(['2027-04-03', null, '2027-05-01'], early),
    ['', '', "The third flight date wasn't used: it is before that flight could start or outside the season's weather."]);
  // second date past the end of the weather
  const late = buildMoth({ weather: run('2027-04-03', 60, () => [52, 86]), biofix: ['2027-04-03', '2027-10-01', null], today: '2027-09-01' });
  assert.equal(unusedDateMessages(['2027-04-03', '2027-10-01', null], late)[1],
    "The second flight date wasn't used: it is before that flight could start or outside the season's weather.");
  // used dates and blank dates give no message
  const ok = buildMoth({ weather, biofix: ['2027-04-03', '2027-06-20', '2027-08-10'], today: '2027-09-01' });
  assert.deepEqual(unusedDateMessages(['2027-04-03', '2027-06-20', '2027-08-10'], ok), ['', '', '']);
  assert.deepEqual(unusedDateMessages(['2027-04-03', null, null], ok), ['', '', '']);
});

test('stationLineText: the station supplied N of M days, the service the rest', () => {
  assert.equal(stationLineText(12, 20), 'Your station supplied 12 of 20 days; the weather service supplied the rest.');
});
