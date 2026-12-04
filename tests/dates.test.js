import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, todayIn, formatDay, formatShort, validTimeZone } from '../js/dates.js';

test('addDays crosses DST and month ends', () => {
  assert.equal(addDays('2027-03-13', 1), '2027-03-14');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
});
test('daysBetween is b minus a', () => {
  assert.equal(daysBetween('2027-04-01', '2027-04-13'), 12);
  assert.equal(daysBetween('2027-04-13', '2027-04-01'), -12);
});
test('todayIn uses the given time zone', () => {
  assert.equal(todayIn('America/Los_Angeles', new Date('2027-04-14T06:30:00Z')), '2027-04-13');
});
test('formatDay and formatShort', () => {
  assert.equal(formatDay('2027-04-13'), 'Tue Apr 13');
  assert.equal(formatShort('2027-04-13'), 'Apr 13');
});

test('validTimeZone accepts IANA zones and rejects junk', () => {
  assert.equal(validTimeZone('America/Los_Angeles'), true);
  assert.equal(validTimeZone('Mars/Olympus'), false);
  assert.equal(validTimeZone(''), false);
  assert.equal(validTimeZone(5), false);
  assert.equal(validTimeZone(undefined), false);
});
