import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eipChart } from '../js/ui/chart.js';

// Ten bloom days: a spray on day 4, an infection on day 6, the last three days forecast.
const series = (over = {}) => Array.from({ length: 10 }, (_, i) => ({
  date: `2027-04-${String(i + 1).padStart(2, '0')}`,
  eip: [20, 60, 110, 0, 40, 130, 180, 215, 240, 90][i],
  eipMeasured: [25, 70, 125, 0, 45, 150, 200, 230, 260, 95][i],
  spray: i === 3,
  infection: i === 5,
  forecast: i >= 7,
  ...over,
}));

const count = (html, re) => (html.match(re) || []).length;

test('eipChart: one line without measured, two with it', () => {
  assert.equal(count(eipChart(series(), { measured: false }), /<path\b/g), 1);
  const both = eipChart(series(), { measured: true });
  assert.equal(count(both, /<path\b/g), 2);
  assert.match(both, /<path class="measured"[^>]*stroke-dasharray/);
});

test('eipChart: reference lines at 100 and 200 with their labels', () => {
  const html = eipChart(series(), { measured: false });
  assert.match(html, /<line class="ref" data-v="100"/);
  assert.match(html, /<line class="ref" data-v="200"/);
  assert.ok(html.includes('100: enough to infect'));
  assert.ok(html.includes('200: many growers spray before rain'));
});

test('eipChart: one spray marker per spray day, one Infection shape per infection day', () => {
  const s = series();
  s[6].spray = true;
  s[8].spray = true; // a planned (forecast) spray
  const html = eipChart(s, { measured: false });
  assert.equal(count(html, /<polygon class="spray/g), 3);
  assert.equal(count(html, /<polygon class="spray planned"/g), 1);
  assert.equal(count(html, /<polygon class="inf"/g), 1);
});

test('eipChart: an accessible image with a title and a text summary', () => {
  const html = eipChart(series(), { measured: true });
  assert.match(html, /<svg[^>]*role="img"/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /class="sr"[^>]*>[^<]*Highest 240 on Apr 9/);
  assert.match(html, /Measured from your station: highest 260 on Apr 9/);
  assert.match(html, /Sprays: Apr 4/);
  assert.match(html, /Infection days: Apr 6/);
});

test('eipChart: forecast days on a hatched background labelled forecast', () => {
  const html = eipChart(series(), { measured: false });
  assert.match(html, /<rect class="fc"/);
  assert.match(html, />forecast</);
  assert.doesNotMatch(eipChart(series({ forecast: false }), { measured: false }), /<rect class="fc"/);
});

test('eipChart: y axis reaches at least 250, or the highest value plus 10%', () => {
  // The 200 line sits 200/250 of the way up the plot when nothing is above 227.
  const y = (html) => Number(/<line class="ref" data-v="200" x1="0" x2="100%" y1="([\d.]+)"/.exec(html)[1]);
  const low = eipChart(series({ eip: 50, eipMeasured: 50 }), { measured: false });
  const high = eipChart(series({ eip: 400, eipMeasured: 50 }), { measured: false });
  assert.ok(y(high) > y(low), [y(low), y(high)]);
  // The measured line counts only when it is drawn.
  const m = series({ eip: 50, eipMeasured: 400 });
  assert.equal(y(eipChart(m, { measured: false })), y(low));
  assert.ok(y(eipChart(m, { measured: true })) > y(low));
});

test('eipChart: a measured value that is not a number breaks the dashed line, never NaN', () => {
  const s = series();
  s[2].eipMeasured = null;
  const html = eipChart(s, { measured: true });
  assert.doesNotMatch(html, /NaN/);
  assert.equal(count(/<path class="measured" d="([^"]*)"/.exec(html)[1], /M/g), 2);
});

test('eipChart: one day draws without NaN', () => {
  const html = eipChart(series().slice(0, 1), { measured: true });
  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.equal(count(html, /<path\b/g), 2);
});

test('eipChart: empty series is a short text, not an SVG', () => {
  const html = eipChart([], { measured: false });
  assert.doesNotMatch(html, /<svg/);
  assert.match(html, /No bloom days yet/);
});

test('eipChart: text is at least 14px and the chart is 220 px tall', () => {
  const html = eipChart(series(), { measured: false });
  assert.match(html, /<svg[^>]*width="100%" height="220"/);
  const sizes = [...html.matchAll(/font-size="(\d+)"/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length > 0 && sizes.every((n) => n >= 14), sizes);
});

test('eipChart: the 100/200 numerals and the forecast label are drawn after the marks, so marks never cover them', () => {
  const html = eipChart(series(), { measured: true });
  const svg = html.slice(0, html.indexOf('</svg><p class="sr"'));
  const lastMark = Math.max(svg.lastIndexOf('<polygon class="inf"'), svg.lastIndexOf('<polygon class="spray'), svg.lastIndexOf('<path'));
  for (const label of ['>100</text>', '>200</text>', '>forecast</text>']) {
    assert.ok(svg.indexOf(label) > lastMark, label);
  }
});
