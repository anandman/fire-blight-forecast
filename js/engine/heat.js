// Daily heat units (docs/model-rules.md section 1). All temperatures in degrees F.

export function roundHalfEven(x) {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1);
}

export function roundHalfEven1(x) {
  return roundHalfEven(x * 10) / 10;
}

export const DD40 = [40, 90];
export const DD65 = [65, 90];
export const DD55 = [55, 90];

// Baskerville-Emin single sine, horizontal upper cutoff, unrounded.
export function singleSineRaw(min, max, lo, hi) {
  if (max <= lo) return 0;
  if (min >= lo && max <= hi) return (max + min) / 2 - lo;
  if (min >= hi) return hi - lo;
  const a = (max - min) / 2;
  const m = (max + min) / 2;
  const h = Math.PI / 2;
  let v;
  if (min <= lo && max <= hi) {
    const t1 = Math.asin((lo - m) / a);
    v = ((m - lo) * (h - t1) + a * Math.cos(t1)) / Math.PI;
  } else if (min >= lo) {
    const t2 = Math.asin((hi - m) / a);
    v = ((m - lo) * (h + t2) + (hi - lo) * (h - t2) - a * Math.cos(t2)) / Math.PI;
  } else {
    const t1 = Math.asin((lo - m) / a);
    const t2 = Math.asin((hi - m) / a);
    v = ((m - lo) * (t2 - t1) + a * (Math.cos(t1) - Math.cos(t2)) + (hi - lo) * (h - t2)) / Math.PI;
  }
  return v;
}

// Same curve, whole degree-days.
export function singleSine(min, max, lo, hi) {
  return roundHalfEven(singleSineRaw(min, max, lo, hi));
}

export function degreeHours(dd) {
  return roundHalfEven(24 * dd);
}
