import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ucDegreeHours, ucLine } from '../js/engine/uc-rule.js';

// Days are written as max/min in the brief; code uses {max, min} objects.
const d = (max, min) => ({ max, min });

test('accumulates from first bloom', () => {
  const days = [d(80, 50), d(85, 60), d(85, 60)];
  assert.deepEqual(ucDegreeHours(days, 1), [null, 192, 384]);
});

test('resets on the third straight day below 66', () => {
  const days = [d(85, 60), d(65, 50), d(64, 50), d(65, 55), d(85, 60)];
  assert.deepEqual(ucDegreeHours(days, 0), [192, 192, 192, 0, 192]);
});

test('a warm day breaks the cool streak', () => {
  const days = [d(85, 60), d(65, 50), d(65, 50), d(80, 50), d(65, 50), d(65, 50)];
  assert.deepEqual(ucDegreeHours(days, 0), [192, 192, 192, 312, 312, 312]);
});

test('ucLine copy, with and without the over-150 clause', () => {
  assert.equal(
    ucLine(170),
    'UC North Coast rule: 170 degree-hours (over 150: treat within 24 h before rain).'
  );
  assert.equal(ucLine(150), 'UC North Coast rule: 150 degree-hours.');
});
