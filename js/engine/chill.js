// Chill models: chill hours, Utah units, Dynamic-model chill portions.
// Equations follow chillR 0.77 (R/temp_models.R).
export const CHILL = { E0: 4153.5, E1: 12888.8, A0: 139500, A1: 2.567e18, SLOPE: 1.6, TF: 277 };

const toC = (f) => (f - 32) / 1.8;
const valid = (f) => typeof f === 'number' && Number.isFinite(f);

export function utahUnit(c) {
  if (c <= 1.4) return 0;
  if (c <= 2.4) return 0.5;
  if (c <= 9.1) return 1;
  if (c <= 12.4) return 0.5;
  if (c <= 15.9) return 0;
  if (c <= 18) return -0.5;
  return -1;
}

// Chill portions added at each valid hour (array parallel to T, in deg C).
function portionIncrements(T) {
  const { E0, E1, A0, A1, SLOPE, TF } = CHILL;
  const m = T.length;
  const TK = T.map((c) => c + 273);
  const xi = TK.map((k) => { const sr = Math.exp(SLOPE * TF * (k - TF) / k); return sr / (1 + sr); });
  const xs = TK.map((k) => (A0 / A1) * Math.exp((E1 - E0) / k));
  const ek = TK.map((k) => Math.exp(-A1 * Math.exp(-E1 / k)));
  const x = [0];
  const add = new Array(m).fill(0);
  for (let j = 1; j < m; j++) {
    let S = x[j - 1];
    if (x[j - 1] >= 1) S *= 1 - xi[j - 2];
    x[j] = xs[j - 1] - (xs[j - 1] - S) * ek[j - 1];
    add[j] = x[j] >= 1 ? x[j] * xi[j - 1] : 0;
  }
  return add;
}

export function chill(tempsF) {
  const n = tempsF.length;
  const idx = [];
  for (let i = 0; i < n; i++) if (valid(tempsF[i])) idx.push(i);
  const add = portionIncrements(idx.map((i) => toC(tempsF[i])));
  const hours = new Array(n), utah = new Array(n), portions = new Array(n);
  let h = 0, u = 0, p = 0, k = 0;
  for (let i = 0; i < n; i++) {
    if (valid(tempsF[i])) {
      const c = toC(tempsF[i]);
      if (c >= 0 && c <= 7.2) h += 1;
      u += utahUnit(c);
      p += add[k++];
    }
    hours[i] = h; utah[i] = u; portions[i] = p;
  }
  return { hours, utah, portions };
}
