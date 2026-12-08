// Codling moth degree-days and generation timeline (UC IPM apple guideline).
// Thresholds 50/88 F, single sine, horizontal cutoff. All sums are unrounded.
import { singleSineRaw } from './heat.js';

export function mothDD(min, max) {
  return singleSineRaw(min, max, 50, 88);
}

const POINTS = {
  1: [['hatch', 160, null], ['spray', 250, null], ['spray2', 600, 700], ['fruit', 900, 1000], ['next', 1060, null]],
  2: [['hatch', 160, null], ['spray', 200, 250], ['fruit', 900, 1000], ['next', 1100, 1200]],
  3: [['hatch', 160, null], ['spray', 200, 250], ['fruit', 900, 1000]],
};

function generation(n, startIdx, estimated, days, dds) {
  const defs = POINTS[n];
  const points = defs.map(([key, lo, hi]) => ({ key, lo, hi, date: null, kind: null }));
  let sum = 0;
  let next = 0;
  for (let i = startIdx; i < days.length; i++) {
    sum += dds[i];
    while (next < points.length && sum >= points[next].lo - 1e-9) {
      points[next].date = days[i].date;
      points[next].kind = days[i].kind;
      next++;
    }
  }
  return { n, biofix: days[startIdx].date, estimated, dd: sum, points };
}

export function mothTimeline(days, biofix) {
  const none = { generations: [] };
  if (!days || !days.length || !biofix || !biofix[0]) return none;
  const index = new Map(days.map((d, i) => [d.date, i]));
  const dds = days.map((d) => mothDD(d.min, d.max));
  let idx = index.get(biofix[0]);
  if (idx === undefined) return none;
  const generations = [generation(1, idx, false, days, dds)];
  for (let n = 2; n <= 3; n++) {
    const prev = generations[n - 2];
    const given = biofix[n - 1];
    const gi = given ? index.get(given) : undefined;
    let start, estimated;
    if (gi !== undefined && gi > idx) {
      start = gi;
      estimated = false;
    } else {
      const nextPt = prev.points.find((p) => p.key === 'next');
      start = nextPt && nextPt.date ? index.get(nextPt.date) : undefined;
      estimated = true;
    }
    if (start === undefined) break;
    generations.push(generation(n, start, estimated, days, dds));
    idx = start;
  }
  return { generations };
}
