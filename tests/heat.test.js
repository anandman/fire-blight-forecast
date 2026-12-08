import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundHalfEven, roundHalfEven1, singleSine, singleSineRaw, DD40, DD65, DD55, degreeHours } from '../js/engine/heat.js';

test('roundHalfEven', () => {
  for (const [x, y] of [[0.5, 0], [1.5, 2], [2.5, 2], [3.5, 4], [2.4999, 2], [2.5001, 3]]) {
    assert.equal(roundHalfEven(x), y);
  }
});

test('roundHalfEven1', () => {
  assert.equal(roundHalfEven1(62.25), 62.2);
  assert.equal(roundHalfEven1(62.35), 62.4);
  assert.equal(roundHalfEven1(61.5), 61.5);
});

test('singleSine pinned values', () => {
  assert.equal(singleSine(53, 82, 40, 90), 28);
  assert.equal(singleSine(58, 81, 40, 90), 30);
  assert.equal(singleSine(56, 70, 40, 90), 23);
  assert.equal(singleSine(42, 71, 40, 90), 16);
  assert.equal(singleSine(49, 80, 40, 90), 24);
  assert.equal(singleSine(53, 82, 65, 90) * 24, 144);
  assert.equal(singleSine(56, 70, 65, 90) * 24, 24);
});

test('singleSine edge branches', () => {
  assert.equal(singleSine(30, 40, 40, 90), 0);
  assert.equal(singleSine(92, 99, 40, 90), 50);
  assert.equal(singleSine(50, 60, 40, 90), 15);
});

test('threshold constants', () => {
  assert.deepEqual(DD40, [40, 90]);
  assert.deepEqual(DD65, [65, 90]);
  assert.deepEqual(DD55, [55, 90]);
});

test('degreeHours', () => {
  assert.equal(degreeHours(8), 192);
  assert.equal(degreeHours(2.5), 60);
  assert.equal(degreeHours(1 / 48), 0);
});

test('singleSine max above cap branches (oracle values)', () => {
  assert.equal(singleSine(60, 100, 40, 90), 38);
  assert.equal(singleSine(60, 100, 65, 90), 14);
  assert.equal(singleSine(30, 100, 40, 90), 25);
  assert.equal(singleSine(30, 100, 65, 90), 10);
});

test('singleSineRaw is unrounded and singleSine rounds it', () => {
  assert.equal(singleSineRaw(55, 75, 55, 90), 10);
  const raw = singleSineRaw(53, 82, 40, 90);
  assert.equal(raw, 27.5); // a half: the rounded value is the even neighbour
  assert.equal(singleSine(53, 82, 40, 90), roundHalfEven(raw));
});
