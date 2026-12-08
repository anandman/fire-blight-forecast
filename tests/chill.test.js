import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chill, CHILL } from '../js/engine/chill.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
const flat43 = Array(240).fill(43);
const sine = (mid, amp) => Array.from({ length: 720 }, (_, i) => mid + amp * Math.sin(2 * Math.PI * ((i % 24) - 9) / 24));

test('CHILL constants', () => {
  assert.deepEqual(CHILL, { E0: 4153.5, E1: 12888.8, A0: 139500, A1: 2.567e18, SLOPE: 1.6, TF: 277 });
});

test('chill hours', () => {
  assert.deepEqual(chill([31.9, 32, 44.9, 45]).hours, [0, 1, 2, 2]);
});

test('utah units', () => {
  assert.deepEqual(chill([34, 35, 40, 52, 57, 62, 70]).utah, [0, 0.5, 1.5, 2, 2, 1.5, 0.5]);
});

test('chill portions reference values', () => {
  let p = chill(flat43).portions;
  near(p[239], 7.852341932096748);
  near(p[99], 2.94893228578928);
  p = chill(sine(45, 10)).portions;
  near(p[719], 22.80921086795142);
  near(p[239], 7.249969753794208);
  assert.equal(chill(sine(60, 15)).portions[719], 0);
});

test('missing hours are skipped', () => {
  const withNulls = [];
  flat43.forEach((v, i) => { withNulls.push(v); if ((i + 1) % 10 === 0) withNulls.push(null); });
  const a = chill(withNulls);
  const b = chill(flat43);
  assert.equal(a.hours.length, withNulls.length);
  assert.equal(a.utah.length, withNulls.length);
  assert.equal(a.portions.length, withNulls.length);
  for (const k of ['hours', 'utah', 'portions']) {
    assert.ok(a[k].every((v) => !Number.isNaN(v)));
    near(a[k][a[k].length - 1], b[k][b[k].length - 1]);
  }
  const c = chill([undefined, NaN, 43, NaN]);
  assert.deepEqual(c.hours, [0, 0, 1, 1]);
});

test('empty and all-null input', () => {
  assert.deepEqual(chill([]), { hours: [], utah: [], portions: [] });
  assert.deepEqual(chill([null, null]), { hours: [0, 0], utah: [0, 0], portions: [0, 0] });
});
