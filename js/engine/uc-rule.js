// UC North Coast degree-hour rule (docs/model-rules.md). Temperatures in degrees F.
import { singleSine, DD65 } from './heat.js';

// Running degree-hours above 65 F from startIndex (first bloom) on; null before it.
// Each day adds 24 x singleSine(min, max, 65, 90). On the third consecutive day with
// max < 66 (counted from startIndex), the running total becomes 0 that day and the
// cool-day count restarts.
export function ucDegreeHours(days, startIndex) {
  const out = [];
  let total = 0;
  let coolRun = 0;
  for (let i = 0; i < days.length; i++) {
    if (i < startIndex) {
      out.push(null);
      continue;
    }
    const { max, min } = days[i];
    coolRun = max < 66 ? coolRun + 1 : 0;
    if (coolRun === 3) {
      total = 0;
      coolRun = 0;
    } else {
      total += 24 * singleSine(min, max, ...DD65);
    }
    out.push(total);
  }
  return out;
}

export function ucLine(dh) {
  return `UC North Coast rule: ${dh} degree-hours${dh > 150 ? ' (over 150: treat within 24 h before rain).' : '.'}`;
}
