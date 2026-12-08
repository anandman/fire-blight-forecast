// Blossom-blight model (docs/model-rules.md sections 1-5), verified against
// Turechek & Biggs 2015 (see tests/fixtures/turechek-biggs-2015.js).
// A day may carry `heat` ({dd40, dd65, dd55}, e.g. measured by a station): it replaces the sine values for that day.
// A day may carry `spray` (efficacy %, 0 < E <= 100); output days carry `sprayed`
// (true when the model applied that day's spray: a sprayed day inside bloom, not a 24F kill day)
// and, on those days, `eipBefore` (the day's EIP before the spray reduced it).
// With opts.greenTip (a day index) predict also runs the canker and shoot blight clocks (docs/model-rules.md section 6):
// output days gain `cbs` (canker margin / canker blight count) and `sbs` (shoot blight count), and the result gains `symptoms`.
import { singleSine, degreeHours, roundHalfEven, roundHalfEven1, DD40, DD65, DD55 } from './heat.js';

export const RULES = {
  HIGH_EIP: 100, INFECT_T: 60, COOL_MAX: 65, FREEZE_MIN: 32,
  KILL_MIN: 24, NO_ADJUST_EIP: 200, DH_FULL: 198, BBS_DD: 103,
  CMS_DD: 196, CBS_DD: 103, SBS_DD: 103, VECTOR_DD40: 675,
};

const eipOf = (dd) => roundHalfEven((100 * degreeHours(dd)) / RULES.DH_FULL);

export function predict(days, crop, opts = {}) {
  const n = days.length;
  const windowDD = crop === 'pear' ? 120 : 80;
  for (const d of days) {
    if (d.min > d.max) throw new RangeError('min temperature above max temperature');
  }
  const dd40 = days.map((d) => d.heat?.dd40 ?? singleSine(d.min, d.max, ...DD40));
  const dd65 = days.map((d) => d.heat?.dd65 ?? singleSine(d.min, d.max, ...DD65));
  const dd55 = days.map((d) => d.heat?.dd55 ?? singleSine(d.min, d.max, ...DD55));
  const out = days.map((d, i) => ({
    eip: 0, ch: null, ws: null, dd40: dd40[i], dh65: degreeHours(dd65[i]),
    flags: null, risk: null, bhwtr: '-',
    avg: roundHalfEven1((d.max + d.min) / 2),
    cool: false, freeze: false, kill: false, sprayed: false, cbs: null, sbs: null,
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
    const sprayE = days[i].spray > 0 ? days[i].spray : 0;
    for (let j = ws; j <= i; j++) {
      clock += dd65[j];
      e = eipOf(clock);
      if (j === i && sprayE) {
        // Spray (section 5): reduce today's EIP and clock; the window restarts tomorrow.
        // Section 5 names only the EIP; Table 2 (90%: CH65 456 -> 46) shows the clock is reduced too.
        // The paper's spray-day DD40 (0) and DH65 (0 / 14) are display values; our daily dd40/dh65 stay the weather's.
        o.eipBefore = e; // shown in the day detail: "EIP 230 -> 23"
        clock = (clock * (100 - sprayE)) / 100;
        e = roundHalfEven((e * (100 - sprayE)) / 100);
        ws = Math.min(i + 1, n - 1);
        o.sprayed = true;
      }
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
    // Spray carry (section 5): while the row just before the window start is an earlier spray day,
    // that day's reduced EIP and DH are added as constants (Table 2: 90%, 4/26 = 73 + 23, 144 + 46 DH).
    // Section 5 says the window restarts the day after the spray; Table 2 prints Win = the spray day
    // while the carry lasts (4/26: 4/25). Same numbers: the spray day contributes only its residual
    // (the paper also prints its DD40 as 0, so it never shortens the window). We report ws as Table 2 does.
    // A day with no row before it has no spray (2.11).
    const sd = ws - 1;
    if (sd >= 0 && sd < i && out[sd].sprayed) {
      o.eip += out[sd].eip;
      o.ch += out[sd].ch;
      o.ws = sd;
    }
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
    // A day with a spray entered counts as wet (3.4).
    const w = days[i].wet >= 0.01 || (i > 0 && days[i - 1].wet >= 0.1) || days[i].spray > 0;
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

  // Canker and shoot blight (section 6): only with a green tip day.
  const symptoms = { cmsDay: null, cbsDay: null, sbsFrom: null, sbsDay: null };
  const gt = opts.greenTip;
  if (Number.isInteger(gt) && gt >= 0 && gt < n) {
    // Sum dd55 from `start`; label each day with its percent until it reaches 100. Returns that day or null.
    const count = (start, target, field, label) => {
      let sum = 0;
      for (let i = start; i < n; i++) {
        sum += dd55[i];
        const pct = roundHalfEven((100 * sum) / target);
        if (pct < 100) { out[i][field] = pct; continue; }
        out[i][field] = label ?? pct;
        return i;
      }
      return null;
    };
    symptoms.cmsDay = count(gt, RULES.CMS_DD, 'cbs', 'CMS');
    if (symptoms.cmsDay !== null) symptoms.cbsDay = count(symptoms.cmsDay + 1, RULES.CBS_DD, 'cbs', 'CBS');

    const symptomDays = infections.map((x) => x.symptomsDay).filter((x) => x !== null);
    if (symptoms.cbsDay !== null) symptomDays.push(symptoms.cbsDay);
    if (symptomDays.length) {
      const first = Math.min(...symptomDays);
      const vectorDD = opts.vectorDD ?? RULES.VECTOR_DD40;
      let heat = 0;
      for (let i = gt; i < n; i++) {
        heat += dd40[i];
        if (i >= first && heat >= vectorDD && out[i].avg >= RULES.INFECT_T) { symptoms.sbsFrom = i; break; }
      }
      if (symptoms.sbsFrom !== null) symptoms.sbsDay = count(symptoms.sbsFrom + 1, RULES.SBS_DD, 'sbs', null);
    }
  }
  return { days: out, infections, symptoms };
}
