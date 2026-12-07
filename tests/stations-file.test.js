import { test } from 'node:test';
import assert from 'node:assert/strict';
import file, { parseCsv, fromMapping } from '../js/stations/file.js';
import { getSource } from '../js/stations/index.js';

const LA = 'America/Los_Angeles';

test('a byte-order mark is stripped; the source spells it as an escape, not a hidden character', async () => {
  assert.deepEqual(parseCsv('\uFEFFtime,temp\n2026-06-10 00:00,50').columns, ['time', 'temp']);
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../js/stations/file.js', import.meta.url), 'utf8');
  assert.equal(src.includes(String.fromCharCode(0xfeff)), false);
});

test('registry: no network', async () => {
  assert.equal(getSource('file'), file);
  assert.deepEqual(file.fields, []);
  assert.deepEqual(await file.listDevices({}, {}), []);
  await assert.rejects(file.fetchReadings({}, {}, 0, 1, {}), { name: 'StationError', message: 'Import a file in Setup' });
});

test('parseCsv: quotes, CRLF, BOM, semicolons', () => {
  const r = parseCsv('﻿Time,Temp (C),Note\r\n2026-03-30 00:00,10.5,"a, b"\r\n2026-03-30 00:05,10,"say ""hi"""\r\n\r\n');
  assert.deepEqual(r.columns, ['Time', 'Temp (C)', 'Note']);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0], { Time: '2026-03-30 00:00', 'Temp (C)': '10.5', Note: 'a, b' });
  assert.equal(r.rows[1].Note, 'say "hi"');
  assert.deepEqual(parseCsv('a;b\n1;2').rows, [{ a: '1', b: '2' }]);
});

test('Celsius and mm converted; local time read in the place zone', () => {
  const { rows } = parseCsv('when,t,r\n2026-06-10 00:00,0,2.54\n2026-06-10 00:05,10,0\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'C', rain: 'r', rainKind: 'increment', rainUnit: 'mm' }, LA);
  assert.equal(out[0].t, Date.UTC(2026, 5, 10, 7));
  assert.equal(out[1].t, Date.UTC(2026, 5, 10, 7, 5));
  assert.equal(out[0].tempF, 32);
  assert.equal(out[1].tempF, 50);
  assert.ok(Math.abs(out[0].rainIn - 0.1) < 1e-12);
  assert.equal(out[1].rainIn, 0);
});

test('winter local time uses PST; ISO with offset is absolute', () => {
  const { rows } = parseCsv('when,t\n2026-01-10 12:00,50\n2026-01-10T12:00:00Z,51\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F' }, LA);
  assert.deepEqual(out.map((r) => r.t), [Date.UTC(2026, 0, 10, 12), Date.UTC(2026, 0, 10, 20)]);
  assert.equal('rainIn' in out[0], false);
});

test('US date format with am/pm', () => {
  const { rows } = parseCsv('when,t\n6/10/2026 1:05 PM,70\n6/10/2026 12:00 AM,60\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F' }, LA);
  assert.deepEqual(out.map((r) => r.t), [Date.UTC(2026, 5, 10, 7), Date.UTC(2026, 5, 10, 20, 5)]);
});

test('running daily total becomes increments, resets at midnight', () => {
  const { rows } = parseCsv('when,t,r\n2026-06-10 23:50,60,0.10\n2026-06-10 23:55,60,0.15\n2026-06-11 00:00,60,0.02\n2026-06-11 00:05,60,0.02\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F', rain: 'r', rainKind: 'dailyTotal', rainUnit: 'in' }, LA);
  assert.deepEqual(out.map((r) => Math.round(r.rainIn * 1000) / 1000), [0, 0.05, 0.02, 0]);
});

test('dailyTotal in mm, blanks and bad rows', () => {
  const { rows } = parseCsv('when,t,r,w\n2026-06-10 10:00,60,0,5\n2026-06-10 10:05,,25.4,\nbad,60,0,0\n2026-06-10 10:10,61,,90\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F', rain: 'r', rainKind: 'dailyTotal', rainUnit: 'mm', leafWet: 'w' }, LA);
  assert.equal(out.length, 3);
  assert.equal(out[1].tempF, null);
  assert.equal(out[1].rainIn, 1);
  assert.equal('rainIn' in out[2], false);
  assert.equal(out[2].leafWet, 90);
  assert.equal('leafWet' in out[1], false);
});

test('sorted by time', () => {
  const { rows } = parseCsv('when,t\n2026-06-10 10:05,2\n2026-06-10 10:00,1\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F' }, LA);
  assert.deepEqual(out.map((r) => r.tempF), [1, 2]);
});

test('DST: spring-forward day 2026-03-08 keeps times after the switch right', () => {
  const { rows } = parseCsv('when,t\n2026-03-08 01:55,50\n2026-03-08 02:30,51\n2026-03-08 03:05,52\n2026-03-08 12:00,53\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F' }, LA);
  assert.equal(out[0].t, Date.UTC(2026, 2, 8, 9, 55)); // PST, UTC-8
  assert.equal(out[1].t, Date.UTC(2026, 2, 8, 10, 5)); // 03:05 PDT, UTC-7
  assert.equal(out[2].t, Date.UTC(2026, 2, 8, 10, 30)); // nonexistent 02:30 -> 03:30 PDT (rows are sorted by time)
  assert.equal(out[3].t, Date.UTC(2026, 2, 8, 19));
});

test('DST: fall-back day 2026-11-01, repeated hour is the first occurrence', () => {
  const { rows } = parseCsv('when,t\n2026-11-01 00:30,50\n2026-11-01 01:30,51\n2026-11-01 02:30,52\n2026-11-01 12:00,53\n');
  const out = fromMapping(rows, { time: 'when', temp: 't', tempUnit: 'F' }, LA);
  assert.equal(out[0].t, Date.UTC(2026, 10, 1, 7, 30)); // PDT
  assert.equal(out[1].t, Date.UTC(2026, 10, 1, 8, 30)); // first 01:30 (PDT), not 09:30Z
  assert.equal(out[2].t, Date.UTC(2026, 10, 1, 10, 30)); // PST
  assert.equal(out[3].t, Date.UTC(2026, 10, 1, 20));
});
