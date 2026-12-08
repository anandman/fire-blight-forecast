import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mothDD, mothTimeline } from '../js/engine/moth.js';

test('mothDD pinned values', () => {
  assert.equal(mothDD(50, 88), 19);
  assert.equal(mothDD(40, 45), 0);
  assert.equal(mothDD(90, 100), 38);
  assert.ok(Math.abs(mothDD(76, 100) - 34.1803) < 1e-3);
});

function mkDays(n, kindAt = () => 'data') {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10);
    out.push({ date: d, min: 60, max: 80, kind: kindAt(i) });
  }
  return out;
}
const iso = (i) => new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10);
const pt = (g, key) => g.points.find((p) => p.key === key);

test('generation 1 points land on the expected days', () => {
  const days = mkDays(100);
  const { generations } = mothTimeline(days, [iso(0), null, null]);
  const g = generations[0];
  assert.equal(g.n, 1);
  assert.equal(g.biofix, iso(0));
  assert.equal(g.estimated, false);
  assert.equal(pt(g, 'hatch').date, iso(7));
  assert.equal(pt(g, 'spray').date, iso(12));
  assert.equal(pt(g, 'spray2').date, iso(29));
  assert.equal(pt(g, 'spray2').lo, 600);
  assert.equal(pt(g, 'spray2').hi, 700);
  assert.equal(pt(g, 'fruit').date, iso(44));
  assert.equal(pt(g, 'next').date, iso(52));
  assert.equal(pt(g, 'next').hi, null);
  assert.equal(pt(g, 'hatch').hi, null);
  assert.equal(g.dd, 2000);
});

test('generation 2 is estimated from the next point of generation 1', () => {
  const { generations } = mothTimeline(mkDays(130), [iso(0), null, null]);
  const g2 = generations[1];
  assert.equal(g2.n, 2);
  assert.equal(g2.estimated, true);
  assert.equal(g2.biofix, iso(52));
  assert.equal(pt(g2, 'hatch').date, iso(52 + 7));
  assert.equal(pt(g2, 'next').lo, 1100);
  assert.equal(pt(g2, 'next').hi, 1200);
  assert.equal(g2.dd, 20 * 78);
  assert.equal(generations[2].n, 3);
  assert.equal(generations[2].estimated, true);
  assert.equal(generations[2].points.length, 3);
});

test('an entered second biofix overrides the estimate', () => {
  const { generations } = mothTimeline(mkDays(100), [iso(0), iso(40), null]);
  assert.equal(generations[1].biofix, iso(40));
  assert.equal(generations[1].estimated, false);
  assert.equal(pt(generations[1], 'hatch').date, iso(47));
});

test('a second biofix not later than the first is ignored', () => {
  for (const b2 of [iso(0), '2026-03-01']) {
    const { generations } = mothTimeline(mkDays(100), [iso(5), b2, null]);
    assert.equal(generations[1].estimated, true);
    assert.equal(generations[1].biofix, iso(57));
  }
  const { generations } = mothTimeline(mkDays(100), [iso(0), '2030-01-01', null]);
  assert.equal(generations[1].estimated, true);
});

test('too few days leaves later points null and no generation 2', () => {
  const { generations } = mothTimeline(mkDays(20), [iso(0)]);
  assert.equal(generations.length, 1);
  const g = generations[0];
  assert.equal(pt(g, 'hatch').date, iso(7));
  assert.equal(pt(g, 'spray2').date, null);
  assert.equal(pt(g, 'spray2').kind, null);
  assert.equal(pt(g, 'next').date, null);
  assert.equal(g.dd, 400);
});

test('kind is carried from the day reached', () => {
  const days = mkDays(100, (i) => (i < 10 ? 'data' : i < 30 ? 'forecast' : 'rough'));
  const g = mothTimeline(days, [iso(0)]).generations[0];
  assert.equal(pt(g, 'hatch').kind, 'data');
  assert.equal(pt(g, 'spray').kind, 'forecast');
  assert.equal(pt(g, 'fruit').kind, 'rough');
});

test('empty days, missing or unknown biofix give no generations', () => {
  assert.deepEqual(mothTimeline([], [iso(0)]), { generations: [] });
  assert.deepEqual(mothTimeline(mkDays(5), []), { generations: [] });
  assert.deepEqual(mothTimeline(mkDays(5), [null]), { generations: [] });
  assert.deepEqual(mothTimeline(mkDays(5), ['2020-01-01']), { generations: [] });
});

test('generation 3 from an entered biofix', () => {
  const { generations } = mothTimeline(mkDays(100), [iso(0), iso(40), iso(80)]);
  assert.equal(generations[2].biofix, iso(80));
  assert.equal(generations[2].estimated, false);
});
