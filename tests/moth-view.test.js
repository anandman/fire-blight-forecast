import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mothRange, buildMoth } from '../js/moth.js';
import { checkBiofix, mothBlocks, mothHtml, LABELS } from '../js/ui/moth-view.js';
import { addDays } from '../js/dates.js';
import { mothDD } from '../js/engine/moth.js';

// Constant day: min 50, max 88 gives 19 degree-days (single sine, 50/88 cutoffs)... use the engine's own numbers.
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
  assert.ok(r.generations[0].ddSoFar > 0);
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
  assert.ok(kinds.has('rough') || r.generations[0].dd > 0);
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
  if (g2) assert.match(g2.start, /estimated from degree-days; enter the date your trap catches rise\)$/);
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
