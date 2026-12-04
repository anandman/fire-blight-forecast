import { test } from 'node:test';
import assert from 'node:assert/strict';
import { predict } from '../js/engine/model.js';
import { T1, T2 } from './fixtures/turechek-biggs-2015.js';

const bloom = (max, min, wet = 0) => ({ max, min, wet, stage: 'bloom' });
const mk = (list, stage = 'bloom') => list.map(([max, min]) => ({ max, min, wet: 0, stage }));

test('paper Table 1 examples 1-3', () => {
  for (const ex of [1, 2, 3]) {
    const rows = T1[ex];
    const { days } = predict(rows.map((r) => bloom(r.max, r.min, r.wet)), 'apple');
    rows.forEach((r, i) => {
      assert.deepEqual([days[i].ch, days[i].eip, days[i].bhwtr], [r.ch, r.eip, r.bhwtr], `ex ${ex} ${r.date}`);
    });
  }
});

test('paper Table 2 (example 3, no spray)', () => {
  const rows = T1[3];
  const { days } = predict(rows.map((r) => bloom(r.max, r.min, r.wet)), 'apple');
  for (const [date, e] of Object.entries(T2)) {
    const i = rows.findIndex((r) => r.date === date);
    assert.equal(days[i].dd40, e.dd40, date);
    assert.equal(days[i].dh65, e.dh65, date);
    assert.equal(days[i].ch, e.ch, date);
    assert.equal(days[i].eip, e.eip, date);
    if (e.win) assert.equal(rows[days[i].ws].date, e.win, date);
  }
});

test('pear window is 120 DD40', () => {
  const d = Array.from({ length: 8 }, () => bloom(75, 50));
  const a = predict(d, 'apple').days;
  const p = predict(d, 'pear').days;
  assert.deepEqual(a.map((x) => x.eip), [36, 73, 109, 145, 145, 145, 145, 145]);
  assert.deepEqual(a.map((x) => x.ws), [0, 0, 0, 0, 1, 2, 3, 4]);
  assert.deepEqual(p.map((x) => x.eip), [36, 73, 109, 145, 182, 218, 218, 218]);
  assert.deepEqual(p.map((x) => x.ws), [0, 0, 0, 0, 0, 0, 1, 2]);
});

test('cool-day counter carries over between days (2.7 quirk)', () => {
  const d = [
    { max: 64, min: 50, wet: 0, stage: 'none' },
    bloom(64, 50), bloom(80, 50), bloom(64, 50), bloom(64, 50), bloom(80, 55), bloom(80, 55),
  ];
  const { days } = predict(d, 'apple');
  assert.deepEqual(days.slice(0, 6).map((x) => x.eip), [0, 0, 61, 41, 20, 81]);
  assert.deepEqual(days.slice(0, 6).map((x) => x.ch), [null, 0, 120, 80, 40, 160]);
  assert.deepEqual(days.slice(0, 6).map((x) => x.bhwtr), ['-', '+---L', '+--+M', '+---L', '+---L', '+--+M']);
  // carried count reaches 3 at day 6 step j=1, restarting the window at day 5
  assert.equal(days[6].ws, 5);
});

test('EIP at or above 200 suspends the cool rule (2.8)', () => {
  const { days } = predict(mk([[90, 70], [90, 70], [62, 50]]), 'pear');
  assert.deepEqual(days.map((x) => x.eip), [182, 364, 364]);
  assert.equal(days[2].bhwtr, '++--M');
  assert.equal(days[2].cool, false);
});

test('freeze zeroes today and restarts the window tomorrow (2.9)', () => {
  const { days } = predict(mk([[80, 50], [80, 50], [80, 30], [80, 50]]), 'apple');
  assert.deepEqual(days.map((x) => x.eip), [61, 121, 0, 61]);
  assert.equal(days[3].ws, 3);
  assert.equal(days[2].freeze, true);
});

test('24F blossom kill: our deliberate difference', () => {
  const { days } = predict(mk([[80, 50], [80, 50], [70, 24], [80, 50]]), 'apple');
  assert.equal(days[2].eip, 0);
  assert.equal(days[2].ch, 0);
  assert.equal(days[2].kill, true);
  assert.equal(days[2].bhwtr, '+---L');
  assert.equal(days[3].eip, 61);
  assert.equal(days[3].ch, 120);
  assert.equal(days[3].ws, 3);
});

test('petal fall ends the model and BBS counts on', () => {
  const d = [bloom(85, 60), bloom(85, 60), bloom(85, 60, 0.02), bloom(65, 55)];
  for (let i = 0; i < 22; i++) d.push({ max: 65, min: 55, wet: 0, stage: 'petal-fall' });
  const r = predict(d, 'apple');
  assert.deepEqual(r.days.slice(0, 4).map((x) => x.eip), [97, 194, 291, 129]);
  assert.equal(r.days[2].bhwtr, '++++I');
  for (const x of r.days.slice(4)) {
    assert.equal(x.risk, null);
    assert.equal(x.bhwtr, '-');
  }
  assert.deepEqual(r.infections, [{ day: 2, symptomsDay: 23 }]);
});

test('first row already in bloom does not throw (2.11)', () => {
  const { days } = predict([bloom(70, 50)], 'apple');
  assert.equal(days.length, 1);
  assert.equal(typeof days[0].risk, 'number');
});

test('dew counts today but not yesterday', () => {
  let d = predict([bloom(80, 60, 0.01), bloom(80, 60, 0)], 'apple').days;
  assert.equal(d[0].flags.w, true);
  assert.equal(d[1].flags.w, false);
  d = predict([bloom(80, 60, 0.1), bloom(80, 60, 0)], 'apple').days;
  assert.equal(d[1].flags.w, true);
});

test('min above max throws RangeError (1.3)', () => {
  assert.throws(() => predict([bloom(50, 60)], 'apple'), RangeError);
});
