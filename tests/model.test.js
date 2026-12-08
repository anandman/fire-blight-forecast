import { test } from 'node:test';
import assert from 'node:assert/strict';
import { predict } from '../js/engine/model.js';
import { singleSine, DD40, DD65, DD55 } from '../js/engine/heat.js';
import { T1, T2, T2_SPRAY_100, T2_SPRAY_90 } from './fixtures/turechek-biggs-2015.js';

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

const ex3 = (sprays) => T1[3].map((r) => ({ ...bloom(r.max, r.min, r.wet), ...(sprays[r.date] ? { spray: sprays[r.date] } : {}) }));

for (const [pct, table] of [[100, T2_SPRAY_100], [90, T2_SPRAY_90]]) {
  test(`paper Table 2, spray ${pct}% on 4/25`, () => {
    const rows = T1[3];
    const { days } = predict(ex3({ '4/25': pct }), 'apple');
    for (const [date, e] of Object.entries(table)) {
      const i = rows.findIndex((r) => r.date === date);
      assert.deepEqual([days[i].ch, days[i].eip], [e.ch, e.eip], date);
      if (e.win) assert.equal(rows[days[i].ws].date, e.win, date);
      assert.equal(days[i].sprayed, date === '4/25', date);
    }
  });
}

test('a sprayed day reports its EIP before the spray (section 5 example: 230 -> 23 at 90%)', () => {
  const rows = T1[3];
  const i = rows.findIndex((r) => r.date === '4/25');
  for (const pct of [90, 100]) {
    const { days } = predict(ex3({ '4/25': pct }), 'apple');
    assert.deepEqual([days[i].eipBefore, days[i].eip], [230, pct === 90 ? 23 : 0], String(pct));
    assert.equal(days[i + 1].eipBefore, undefined);
  }
  assert.equal(predict(ex3({}), 'apple').days[i].eipBefore, undefined);
});

test('spray day counts as wet', () => {
  const { days } = predict([{ max: 60, min: 45, wet: 0, stage: 'none' }, { ...bloom(80, 60, 0), spray: 100 }], 'apple');
  assert.equal(days[1].flags.w, true);
});

test('two sprays on consecutive days', () => {
  const rows = T1[3];
  const at = (date) => rows.findIndex((r) => r.date === date);
  const { days } = predict(ex3({ '4/25': 100, '4/26': 100 }), 'apple');
  assert.equal(days[at('4/26')].eip, 0);
  assert.equal(days[at('4/26')].sprayed, true);
  // 4/27 counts its own heat only (24 DH): nothing carried from 4/25.
  const d = days[at('4/27')];
  assert.deepEqual([d.ch, d.eip], [24, 12]);
  assert.ok(d.ws >= at('4/26'));
});

test('spray before bloom has no effect', () => {
  const d = [{ max: 80, min: 50, wet: 0, stage: 'none' }, bloom(80, 50), bloom(85, 60), bloom(64, 50)];
  const base = predict(d, 'apple').days;
  const sprayed = predict([{ ...d[0], spray: 100 }, ...d.slice(1)], 'apple').days;
  assert.deepEqual(sprayed.map((x) => x.eip), base.map((x) => x.eip));
  assert.deepEqual(sprayed.map((x) => x.ws), base.map((x) => x.ws));
  assert.equal(sprayed[0].sprayed, false);
});

test('spray on the first row (2.11)', () => {
  const { days } = predict([{ ...bloom(80, 60), spray: 100 }, bloom(80, 60)], 'apple');
  assert.equal(days[0].eip, 0);
  assert.equal(days[1].eip, predict([bloom(80, 60)], 'apple').days[0].eip); // own heat only, zero carry
});

const sineHeat = (d) => ({
  dd40: singleSine(d.min, d.max, ...DD40),
  dd65: singleSine(d.min, d.max, ...DD65),
  dd55: singleSine(d.min, d.max, ...DD55),
});

test('heat equal to the sine values changes nothing', () => {
  const days = T1[3].map((r) => bloom(r.max, r.min, r.wet));
  const withHeat = days.map((d) => ({ ...d, heat: sineHeat(d) }));
  assert.deepEqual(predict(withHeat, 'apple'), predict(days, 'apple'));
});

test('heat overrides the sine', () => {
  const day = { ...bloom(70, 50), heat: { dd40: 30, dd65: 10, dd55: 20 } };
  const { days } = predict([day], 'apple');
  assert.equal(days[0].dh65, 240);
  assert.equal(days[0].eip, 121);
  assert.equal(days[0].dd40, 30);
});

test('mixed days: days without heat use the sine', () => {
  const days = T1[3].map((r) => bloom(r.max, r.min, r.wet));
  const mixed = days.map((d, i) => (i % 2 ? { ...d, heat: sineHeat(d) } : d));
  assert.deepEqual(predict(mixed, 'apple'), predict(days, 'apple'));
  const over = days.map((d, i) => (i === 1 ? { ...d, heat: { dd40: 0, dd65: 0, dd55: 0 } } : d));
  const a = predict(over, 'apple').days;
  const b = predict(days, 'apple').days;
  assert.equal(a[1].dh65, 0);
  assert.equal(a[0].dh65, b[0].dh65);
  assert.equal(a[2].dh65, b[2].dh65);
});

// Canker and shoot blight clocks (the file's `mk` takes [max, min] pairs, so this helper has its own name).
const mkDays = (n, max, min, extra) => Array.from({ length: n }, () => ({ max, min, wet: 0, stage: 'none', ...extra }));

test('canker and shoot blight clocks, constant 75/55 days', () => {
  const r = predict(mkDays(45, 75, 55), 'apple', { greenTip: 0 });
  const cbs = r.days.map((d) => d.cbs), sbs = r.days.map((d) => d.sbs);
  assert.deepEqual([cbs[0], cbs[18], cbs[19], cbs[20], cbs[29], cbs[30], cbs[31]], [5, 97, 'CMS', 10, 97, 'CBS', null]);
  assert.deepEqual(r.symptoms, { cmsDay: 19, cbsDay: 30, sbsFrom: 30, sbsDay: 41 });
  assert.deepEqual([sbs[30], sbs[31], sbs[40], sbs[41], sbs[42]], [null, 10, 97, 107, null]);
});
test('the insect threshold holds shoot blight back', () => {
  const r = predict(mkDays(60, 75, 55), 'apple', { greenTip: 0, vectorDD: 1000 });
  assert.equal(r.symptoms.sbsFrom, 39); assert.equal(r.days[40].sbs, 10); assert.equal(r.symptoms.sbsDay, 50);
});
test('a cool average holds the shoot blight start', () => {
  const days = mkDays(50, 75, 55); for (let i = 30; i <= 33; i++) days[i] = { ...days[i], max: 64, min: 55 };
  const r = predict(days, 'apple', { greenTip: 0 });
  assert.equal(r.symptoms.cbsDay, 30); assert.equal(r.symptoms.sbsFrom, 34); assert.equal(r.days[35].sbs, 10);
});
test('blossom blight symptoms can start shoot blight before canker blight', () => {
  const days = mkDays(60, 80, 60).map((d, i) => (i >= 5 ? { ...d, stage: 'bloom', wet: 0.2 } : d));
  const r = predict(days, 'apple', { greenTip: 0, vectorDD: 100 });
  const first = Math.min(...r.infections.map((x) => x.symptomsDay).filter((x) => x !== null));
  assert.ok(first < r.symptoms.cbsDay); assert.equal(r.symptoms.sbsFrom, first);
});
test('no green tip: no canker or shoot blight output', () => {
  for (const opts of [undefined, {}, { greenTip: null }, { greenTip: -1 }, { greenTip: 99 }, { greenTip: 1.5 }]) {
    const r = predict(mkDays(10, 75, 55), 'apple', opts);
    assert.deepEqual(r.symptoms, { cmsDay: null, cbsDay: null, sbsFrom: null, sbsDay: null });
    assert.ok(r.days.every((d) => d.cbs === null && d.sbs === null));
  }
});
test('green tip later in the series, and station heat is used', () => {
  const a = predict(mkDays(30, 75, 55), 'apple', { greenTip: 5 });
  assert.equal(a.days[4].cbs, null); assert.equal(a.days[5].cbs, 5); assert.equal(a.symptoms.cmsDay, 24);
  const b = predict(mkDays(30, 75, 55, { heat: { dd40: 25, dd65: 0, dd55: 20 } }), 'apple', { greenTip: 0 });
  assert.equal(b.symptoms.cmsDay, 9);
});
