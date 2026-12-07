// The season's risk score (EIP) as an inline SVG string. No chart library.
// The chart is 100% of its box wide and 220 px tall: x positions are percentages and y positions pixels, so text
// keeps its size at any width. The lines sit in an inner SVG stretched across the width (non-scaling strokes);
// markers are tiny nested SVGs placed by percentage, so they keep their shape.
import { formatShort } from '../dates.js';
import { esc } from './render.js';

const H = 220;
const TOP = 30; // above the plot: the spray triangles
const BASE = 186; // y of EIP 0
const DATE_Y = 210;
const LEFT = 3; // % of the width kept clear at each end
const SPAN = 94;
const FONT = 15; // px; never below 14
const REFS = [
  { v: 100, label: '100: enough to infect' },
  { v: 200, label: '200: many growers spray before rain' },
];

let uid = 0; // pattern ids must be unique on the page (Today and Past years can both hold a chart)

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (x) => Math.round(x * 10) / 10;

// A five-point star around 0,0 (the Infection shape).
const STAR = Array.from({ length: 10 }, (_, k) => {
  const a = (Math.PI / 5) * k - Math.PI / 2;
  const r = k % 2 ? 3.2 : 7.5;
  return `${r1(r * Math.cos(a))},${r1(r * Math.sin(a))}`;
}).join(' ');
const TRIANGLE = '-7,-6 7,-6 0,6'; // pointing down at the day

// A marker centred on (x%, y px).
const at = (xp, y, shape) => `<svg x="${r1(xp)}%" y="${r1(y)}" width="1" height="1" overflow="visible">${shape}</svg>`;

function linePath(points) {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (!p) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${r1(p.x * 10)},${r1(p.y)}`;
    pen = true;
  }
  return d;
}

function peak(series, key) {
  let best = null;
  for (const p of series) if (isNum(p[key]) && (!best || p[key] > best[key])) best = p;
  return best;
}

const dates = (list) => list.map((p) => formatShort(p.date)).join(', ');

function summary(series, measured) {
  const top = peak(series, 'eip');
  const over = series.filter((p) => p.eip >= 200).length;
  const parts = [`Risk score each bloom day, ${formatShort(series[0].date)} to ${formatShort(series[series.length - 1].date)}.`];
  if (top) parts.push(`Highest ${top.eip} on ${formatShort(top.date)}.`);
  parts.push(`${over} day${over === 1 ? '' : 's'} at 200 or more.`);
  if (measured) {
    const m = peak(series, 'eipMeasured');
    if (m) parts.push(`Measured from your station: highest ${m.eipMeasured} on ${formatShort(m.date)}.`);
  }
  const sprays = series.filter((p) => p.spray);
  if (sprays.length) parts.push(`Sprays: ${dates(sprays)}.`);
  const inf = series.filter((p) => p.infection);
  if (inf.length) parts.push(`Infection days: ${dates(inf)}.`);
  const fc = series.filter((p) => p.forecast);
  if (fc.length) parts.push(`From ${formatShort(fc[0].date)} on is forecast.`);
  return parts.join(' ');
}

const swatch = (inner) => `<svg viewBox="0 0 28 16" width="28" height="16" aria-hidden="true">${inner}</svg>`;

function key({ measured, sprays, infections, forecast, hatch }) {
  const items = [
    [swatch('<line class="std" x1="1" y1="8" x2="27" y2="8"/>'), measured ? 'Risk score (standard)' : 'Risk score'],
  ];
  if (measured) items.push([swatch('<line class="measured" x1="1" y1="8" x2="27" y2="8" stroke-dasharray="6 4"/>'), 'Measured from your station']);
  for (const r of REFS) items.push([swatch('<line class="ref" x1="1" y1="8" x2="27" y2="8"/>'), r.label]);
  if (sprays) items.push([swatch('<polygon class="k spray" points="7,3 21,3 14,14"/>'), 'Spray (hollow: planned)']);
  if (infections) items.push([swatch(`<polygon class="k inf" transform="translate(14 8)" points="${STAR}"/>`), 'Infection day']);
  if (forecast) items.push([swatch(`<rect class="k fc" x="1" y="1" width="26" height="14" fill="url(#${hatch})"/>`), 'Forecast']);
  return `<ul class="key">${items.map(([s, t]) => `<li>${s}<span>${esc(t)}</span></li>`).join('')}</ul>`;
}

/**
 * series: buildSeason's [{date, eip, eipMeasured, spray, infection, forecast}].
 * measured: draw the dashed line from the station's readings (only numbers are drawn).
 */
export function eipChart(series, { measured = false } = {}) {
  if (!series?.length) return '<p class="note">No bloom days yet.</p>';
  const n = series.length;
  const hatch = `fbf-hatch-${++uid}`;
  const values = series.flatMap((p) => [p.eip, measured ? p.eipMeasured : null]).filter(isNum);
  const yMax = Math.max(250, (values.length ? Math.max(...values) : 0) * 1.1);
  const y = (v) => BASE - (v / yMax) * (BASE - TOP);
  const xp = (i) => (n > 1 ? LEFT + (SPAN * i) / (n - 1) : 50);
  const step = n > 1 ? SPAN / (n - 1) : SPAN;

  const fc = series.findIndex((p) => p.forecast);
  const fcBand = fc < 0 ? '' : (() => {
    const from = fc === 0 ? 0 : xp(fc) - step / 2;
    return `<rect class="fc" x="${r1(from)}%" y="${TOP}" width="${r1(100 - from)}%" height="${BASE - TOP}" fill="url(#${hatch})"/>`;
  })();
  const fcLabel = fc < 0 ? '' : `<text class="lbl" x="99%" y="${TOP + 18}" text-anchor="end">forecast</text>`;

  const refs = REFS.map((r) => {
    const ry = r1(y(r.v));
    return `<line class="ref" data-v="${r.v}" x1="0" x2="100%" y1="${ry}" y2="${ry}"/>`;
  }).join('');
  // Drawn last, over the lines and markers, so a marker can never hide them (each has a page-colour halo).
  const refLabels = REFS.map((r) => `<text class="lbl" x="2" y="${r1(y(r.v) - 5)}">${r.v}</text>`).join('');

  const std = linePath(series.map((p, i) => (isNum(p.eip) ? { x: xp(i), y: y(p.eip) } : null)));
  const meas = measured ? linePath(series.map((p, i) => (isNum(p.eipMeasured) ? { x: xp(i), y: y(p.eipMeasured) } : null))) : '';
  const lines = `<svg x="0" y="0" width="100%" height="${H}" viewBox="0 0 1000 ${H}" preserveAspectRatio="none" overflow="visible">`
    + `<path class="std" d="${std}" vector-effect="non-scaling-stroke"/>`
    + (measured ? `<path class="measured" d="${meas}" stroke-dasharray="7 5" vector-effect="non-scaling-stroke"/>` : '')
    + '</svg>';

  const marks = series.map((p, i) => {
    let s = '';
    if (p.spray) s += at(xp(i), TOP - 14, `<polygon class="spray${p.forecast ? ' planned' : ''}" points="${TRIANGLE}"/>`);
    if (p.infection && isNum(p.eip)) s += at(xp(i), y(p.eip), `<polygon class="inf" points="${STAR}"/>`);
    return s;
  }).join('');

  const first = formatShort(series[0].date);
  const last = formatShort(series[n - 1].date);
  const axis = n > 1
    ? `<text class="lbl" x="0" y="${DATE_Y}">${esc(first)}</text><text class="lbl" x="100%" y="${DATE_Y}" text-anchor="end">${esc(last)}</text>`
    : `<text class="lbl" x="50%" y="${DATE_Y}" text-anchor="middle">${esc(first)}</text>`;

  const svg = `<svg class="plot" role="img" width="100%" height="${H}" font-size="${FONT}" overflow="hidden">`
    + '<title>Risk score (EIP) for each bloom day</title>'
    + `<defs><pattern id="${hatch}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="hatch" x1="0" y1="0" x2="0" y2="8"/></pattern></defs>`
    + fcBand
    + `<line class="axis" x1="0" x2="100%" y1="${BASE}" y2="${BASE}"/>`
    + refs + lines + marks + refLabels + fcLabel + axis
    + '</svg>';
  return `<figure class="chart">${svg}<p class="sr">${esc(summary(series, measured))}</p>`
    + `${key({ measured, sprays: series.some((p) => p.spray), infections: series.some((p) => p.infection), forecast: fc >= 0, hatch })}</figure>`;
}
