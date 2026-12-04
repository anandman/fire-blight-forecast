// Blossom-blight model (docs/model-rules.md sections 1-4), verified against
// Turechek & Biggs 2015 (see tests/fixtures/turechek-biggs-2015.js).
import { singleSine, degreeHours, roundHalfEven, roundHalfEven1, DD40, DD65, DD55 } from './heat.js';

export const RULES = {
  HIGH_EIP: 100, INFECT_T: 60, COOL_MAX: 65, FREEZE_MIN: 32,
  KILL_MIN: 24, NO_ADJUST_EIP: 200, DH_FULL: 198, BBS_DD: 103,
};

const eipOf = (dd) => roundHalfEven((100 * degreeHours(dd)) / RULES.DH_FULL);

export function predict(days, crop) {
  const n = days.length;
  const windowDD = crop === 'pear' ? 120 : 80;
  for (const d of days) {
    if (d.min > d.max) throw new RangeError('min temperature above max temperature');
  }
  const dd40 = days.map((d) => singleSine(d.min, d.max, ...DD40));
  const dd65 = days.map((d) => singleSine(d.min, d.max, ...DD65));
  const dd55 = days.map((d) => singleSine(d.min, d.max, ...DD55));
  const out = days.map((d, i) => ({
    eip: 0, ch: null, ws: null, dd40: dd40[i], dh65: degreeHours(dd65[i]),
    flags: null, risk: null, bhwtr: '-',
    avg: roundHalfEven1((d.max + d.min) / 2),
    cool: false, freeze: false, kill: false,
  }));

  let c = 0; // cool-day counter, never reset between days (2.7 quirk)
  let ws = 0;
  let started = false;
  let post = false;
  let e = 0;
  for (let i = 0; i < n; i++) {
    const st = days[i].stage;
    if (st === 'petal-fall') post = true;
    else if (!started && st === 'bloom') { ws = i; started = true; }
    if (!started || post) continue;

    let s = 0;
    for (let k = ws; k < i; k++) s += dd40[k];
    while (s >= windowDD) { s -= dd40[ws]; ws += 1; }

    const o = out[i];
    if (days[i].min <= RULES.KILL_MIN) {
      // Deliberate difference from the program: blossoms are killed, so today is 0, not stale.
      ws = Math.min(i + 1, n - 1);
      o.ws = ws; o.eip = 0; o.ch = 0; o.kill = true;
      e = 0;
      continue;
    }
    o.ws = ws;
    let clock = 0;
    for (let j = ws; j <= i; j++) {
      clock += dd65[j];
      e = eipOf(clock);
      if (e >= RULES.NO_ADJUST_EIP) continue;
      c = days[j].max <= RULES.COOL_MAX ? c + 1 : 0;
      if (c === 1) {
        clock = (clock * 2) / 3;
        e = Math.ceil(e * 0.66);
      } else if (c === 2) {
        clock = clock / 2;
        e = Math.ceil(e * 0.5);
      } else if (c > 2) {
        clock = 0; e = 0; ws = i;
      }
      if (j === i) o.cool = c > 0;
      if (days[i].min < RULES.FREEZE_MIN) {
        clock = 0; e = 0;
        ws = i + 1 <= n - 1 ? i + 1 : i;
        if (j === i) o.freeze = true;
      }
    }
    o.eip = e;
    o.ch = degreeHours(clock);
  }

  // BHWTR (section 3)
  let bloomSeen = false;
  let postSeen = false;
  for (let i = 0; i < n; i++) {
    const st = days[i].stage;
    if (st === 'bloom') bloomSeen = true;
    if (st === 'petal-fall') postSeen = true;
    if (!bloomSeen || postSeen) continue;
    const o = out[i];
    const b = st === 'bloom';
    const h = o.eip >= RULES.HIGH_EIP;
    const t = o.avg >= RULES.INFECT_T;
    const w = days[i].wet >= 0.01 || (i > 0 && days[i - 1].wet >= 0.1);
    const k = [b, h, w, t].filter(Boolean).length;
    o.flags = { b, h, w, t };
    o.risk = k > 3 ? 3 : k > 2 ? 2 : k > 1 ? 1 : 0;
    o.bhwtr = [b, h, w, t].map((f) => (f ? '+' : '-')).join('') + 'LMHI'[o.risk];
  }

  // BBS (section 4)
  const clocks = [];
  const infections = [];
  for (let i = 0; i < n; i++) {
    for (const k of clocks) {
      if (k.done) continue;
      k.dd += dd55[i];
      if (roundHalfEven((100 * k.dd) / RULES.BBS_DD) >= 100) {
        k.done = true;
        k.inf.symptomsDay = i;
      }
    }
    if (out[i].risk === 3) {
      const inf = { day: i, symptomsDay: null };
      infections.push(inf);
      clocks.push({ dd: 0, done: false, inf });
    }
  }
  return { days: out, infections };
}
