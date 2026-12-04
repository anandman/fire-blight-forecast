import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayInputs, replaySummary } from '../js/ui/season-view.js';

test('replayInputs moves month and day into the chosen year', () => {
  assert.deepEqual(
    replayInputs({ firstBloom: '2027-04-02', petalFall: null }, 2026),
    { firstBloom: '2026-04-02', petalFall: null });
  assert.deepEqual(
    replayInputs({ firstBloom: '2027-04-02', petalFall: '2027-04-25' }, 2024),
    { firstBloom: '2024-04-02', petalFall: '2024-04-25' });
  assert.deepEqual(replayInputs({ firstBloom: null, petalFall: null }, 2026), { firstBloom: null, petalFall: null });
});

test('replayInputs keeps Feb 29 valid in a non-leap year', () => {
  assert.equal(replayInputs({ firstBloom: '2028-02-29', petalFall: null }, 2026).firstBloom, '2026-02-28');
});

test('replaySummary lists infection days and symptom dates', () => {
  const inf = [
    { date: '2026-04-09', isForecast: false, symptomsDate: '2026-04-24' },
    { date: '2026-04-22', isForecast: false, symptomsDate: '2026-05-06' },
  ];
  assert.equal(replaySummary(inf, 2026, 'Apples'),
    '2026, apples: 2 infection days (Apr 9 and Apr 22). Blossom blight would have shown around Apr 24 and May 6.');
});

test('replaySummary: none, one, three, missing symptom dates', () => {
  assert.equal(replaySummary([], 2026, 'Apples'), '2026, apples: 0 infection days.');
  assert.equal(replaySummary([{ date: '2026-04-09', symptomsDate: '2026-04-24' }], 2026, 'Pears'),
    '2026, pears: 1 infection day (Apr 9). Blossom blight would have shown around Apr 24.');
  const three = ['2026-04-01', '2026-04-05', '2026-04-09'].map((date) => ({ date, symptomsDate: '2026-05-01' }));
  assert.match(replaySummary(three, 2026, 'Apples'), /\(Apr 1, Apr 5 and Apr 9\)/);
  assert.equal(replaySummary([{ date: '2026-04-09', symptomsDate: null }], 2026, 'Apples'),
    '2026, apples: 1 infection day (Apr 9).');
  assert.equal(replaySummary([{ date: '2026-04-09', symptomsDate: null }, { date: '2026-04-12', symptomsDate: '2026-04-27' }], 2026, 'Apples'),
    '2026, apples: 2 infection days (Apr 9 and Apr 12). Blossom blight would have shown around Apr 27.');
});
