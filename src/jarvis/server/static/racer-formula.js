"use strict";
// Kerbside Grand Prix: the race rules of the Grand Prix Series, an original open-wheel championship (see
// games/kerbside/FORMULA.md). racer.js runs the physics, the AI line-following and the lap counting; this file adds
// the series through the mode hooks (HOOKS.formula: init, input, post, summary):
//   sessions   — practice and qualifying are timed (each car goes out of its box, does an out-lap, flying laps and
//                an in-lap; the best valid lap sets the grid); the sprint and the race start from the grid.
//   tyres      — soft, medium, hard, intermediate and wet: grip and wear (scaled by race length so a dry race needs
//                one stop) through c.gripF and c.wear. A dry race must use two dry compounds.
//   pit lane   — a real lane beside the main straight, a speed limiter, a stop at the team's box (tyres, wing,
//                penalties served), steering guided along the lane while the driver keeps the throttle.
//   ERS        — a battery charged under braking, deployed for power (c.powerF).
//   boost      — within 1.0 s of the car ahead at a detection point: less drag through the next zone (c.dragF).
//   safety car — a real safety car leads the bunched field after a big accident; a virtual one limits everyone
//                after a breakdown; yellow flags in a sector, blue flags for lapped cars.
//   penalties  — track limits (warnings then +5 s), causing a collision (+5 or +10 s), passing under a safety car.
//   damage     — front-wing damage from contact (repaired in a stop), rare reliability failures.
//   weather    — rain arrives and clears on a schedule; the AI changes to the right tyres.
//   strategy   — each AI car follows its plan and adapts; team orders for the player's teammate.
//   radio      — the race engineer and race control, rate-limited.
// Plain data, no page code: the tests run this in Node.
(function (root) {
  const NODE = typeof module !== "undefined" && module.exports;
  const R = NODE ? require("./racer.js") : root.JarvisRacer;
  if (NODE) { try { require("./racer-formula-tracks.js"); } catch (e) { /* the circuits are optional here */ } }
  const { HOOKS, TW, SP, RAD, PERSONA, MODES, clamp, wrapA, latOff, specOf, fmt } = R;
  if (!MODES.includes("formula")) MODES.push("formula");

  // ---------------------------------------------------------------- Rule numbers
  // Tyres: grip on a fully dry (dry) and a fully wet (wet) track, and wear relative to a medium. Slicks wear more
  // gently on a wet track; inters and wets overheat and wear fast on a dry one (dryWear).
  const TYRES = {
    soft: { label: "Soft", short: "S", color: "#e8443a", dry: 1.06, wet: 0.6, wear: 2.0, dryWear: 1, kind: "dry" },
    medium: { label: "Medium", short: "M", color: "#f2c94c", dry: 1.0, wet: 0.58, wear: 1.0, dryWear: 1, kind: "dry" },
    hard: { label: "Hard", short: "H", color: "#f2f2f2", dry: 0.96, wet: 0.55, wear: 0.6, dryWear: 1, kind: "dry" },
    inter: { label: "Intermediate", short: "I", color: "#3fbf5a", dry: 0.9, wet: 1.0, wear: 0.9, dryWear: 3.2, kind: "inter" },
    wet: { label: "Wet", short: "W", color: "#2f7de1", dry: 0.84, wet: 1.06, wear: 0.8, dryWear: 4.2, kind: "wet" },
  };
  const DRY = ["soft", "medium", "hard"];
  const RULES = {
    WEAR_LAP: 0.11,          // a medium's wear per lap at the medium length (10 laps); scaled by 10 / laps
    SPRINT_WEAR: 0.5,        // sprints wear half as fast (no stop needed)
    PIT_LIMIT: 220,          // pit-lane speed limit, units/s (79 km/h)
    PIT_LAT: 108,            // the fast lane's distance from the centreline; the boxes sit further out
    BOX_LAT: 144, GARAGE_LAT: 162, EXIT_LAT: 40,
    STOP_BASE: 2.4,          // stationary time for four tyres, s (plus up to 0.5 s; one stop in 20 is slow, +1.5 s)
    STOP_WING: 4.0,          // a new front wing adds this
    ERS_POWER: 0.1,          // deploy: +10% power
    ERS_DRAIN: 0.25, ERS_HARVEST: 0.22, ERS_COAST: 0.04,   // battery per second
    BOOST_GAP: 1.0, BOOST_DRAG: 0.85,                      // within 1.0 s at detection: 15% less drag in the zone
    SC_SPEED: 300, SC_CATCH: 560, SC_GAP: 7, SC_LAPS: 2,   // safety car pace, catch-up limit, queue gap (points)
    VSC_LIMIT: 300, VSC_TIME: 18,
    TL_WARN: 3, TL_PEN: 5,   // three track-limits warnings, then +5 s each further time
    HIT_PEN: 5, HIT_PEN_BIG: 10, HIT_V: 120, HIT_V_BIG: 230,
    SC_PASS_PEN: 5, YELLOW_PEN: 5, TWO_PEN: 30,
    WING_GRIP: 0.14,         // a destroyed front wing costs 14% grip
    FAIL: 0.6,               // chance of a failure in a race = (1 - reliability) × this
    RADIO_GAP: { engineer: 9, control: 4 },
    LENGTHS: { short: 5, medium: 10, long: 20 },
  };
  const NOPASS = { ...PERSONA.balanced, pass: 0, block: 0 };
  const SC_SPEC = { acc: 520, drag: 0.6, grip: 8.5, brake: 1100, steer: 2.8 };

  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const mod = (i, n) => ((i % n) + n) % n;
  const steerTo = (c, x, y) => clamp(wrapA(Math.atan2(y - c.y, x - c.x) - c.a) * 3, -1, 1);
  const pointAt = (t, i, lat) => { const k = mod(Math.round(i), t.N), [nx, ny] = t.nrm(k); return [t.P[k][0] + nx * lat, t.P[k][1] + ny * lat]; };
  const tyreGrip = (tyre, w) => { const T = TYRES[tyre] || TYRES.medium; return T.dry * (1 - w) + T.wet * w; };
  // what c.wear (racer.js: up to 30% grip) sees for a tyre's wear: gentle at first, then a cliff past 70%
  const wearCost = (w) => (w < 0.7 ? w * 0.35 : Math.min(1, 0.245 + (w - 0.7) * 2.5));
  const tyreRate = (tyre, w) => { const T = TYRES[tyre] || TYRES.medium; return T.wear * (T.kind === "dry" ? 1 - 0.4 * w : T.dryWear * (1 - w) + w); };
  const wearPerLap = (race, tyre, w) => RULES.WEAR_LAP * (10 / Math.max(1, race.laps)) * (race.f.session === "sprint" ? RULES.SPRINT_WEAR : 1) * tyreRate(tyre, w || 0);

  // ---------------------------------------------------------------- Track geometry (gp block, or defaults)
  function straightAhead(t) {
    if (t._fStraight) return t._fStraight;
    const s = new Float32Array(t.N);
    for (let i = 0; i < t.N; i++) { let m = 0; for (let k = 4; k <= 44; k += 5) m = Math.max(m, Math.abs(wrapA(t.ANG[(i + k) % t.N] - t.ANG[i]))); s[i] = m; }
    return (t._fStraight = s);
  }
  function longestStraight(t) {
    let best = [0, 0], cur = null;
    for (let j = 0; j < 2 * t.N; j++) {
      if (t.K[j % t.N] < 0.0012) { if (cur === null) cur = j; if (j - cur > best[1] - best[0] && j - cur < t.N) best = [cur, j]; } else cur = null;
    }
    return best;
  }
  // how much room a pit lane on `side` would have: how close any other part of the track comes, and whether the
  // offset path folds on the inside of a bend
  function laneRoom(t, a, len, side) {
    let room = 1e9;
    for (let s = 0; s <= len; s += 2) {
      const i = mod(a + s, t.N), [x, y] = pointAt(t, i, side * RULES.BOX_LAT);
      for (let j = 0; j < t.N; j += 2) {
        const d = Math.hypot(t.P[j][0] - x, t.P[j][1] - y), near = Math.abs(mod(j - i + t.N / 2, t.N) - t.N / 2) < 30;
        room = Math.min(room, near ? d - (RULES.BOX_LAT - 50) : d - (TW / 2 + RULES.BOX_LAT - RULES.PIT_LAT + RAD + 20));
      }
    }
    return room;
  }
  function geometry(t) {
    if (t._fgeo) return t._fgeo;
    const g = t.gp || {}, N = t.N, ix = (f) => mod(Math.round(f * N), N);
    let fin = typeof g.pitIn === "number" ? g.pitIn : 0.93, fout = typeof g.pitOut === "number" ? g.pitOut : 0.06;
    let side = g.pitSide === 1 || g.pitSide === -1 ? g.pitSide : 0;
    if (!side) {   // no gp block: try both sides, shrinking the lane until it fits
      for (let k = 0; k < 6 && !side; k++) {
        const a = ix(fin), len = mod(ix(fout) - a, N), r1 = laneRoom(t, a, len, 1), r2 = laneRoom(t, a, len, -1);
        if (Math.max(r1, r2) > 0 || k === 5) side = r1 >= r2 ? 1 : -1;
        else { fin = Math.min(0.975, fin + 0.008); fout = Math.max(0.03, fout - 0.006); }
      }
    }
    const pin = ix(fin), pout = ix(fout), len = mod(pout - pin, N);
    const blend = Math.max(8, Math.min(22, Math.floor(len / 4)));
    let box = ix(typeof g.boxes === "number" ? g.boxes : 0.985);
    let boxS = mod(box - pin, N);
    const spacing = Math.max(3, Math.min(3.8, (len - 2 * blend - 6) / 8));
    boxS = clamp(boxS, blend + 4 + spacing * 3.5, len - blend - 4 - spacing * 3.5); box = mod(pin + Math.round(boxS), N);
    const sectors = (Array.isArray(g.sectors) && g.sectors.length ? g.sectors : [0.33, 0.67]).map(ix);
    let zones = Array.isArray(g.boost) && g.boost.length ? g.boost.map((z) => ({ detect: ix(z.detect), from: ix(z.from), to: ix(z.to) })) : null;
    if (!zones) {
      const [a, b] = longestStraight(t);
      zones = [{ detect: mod(a - Math.round(0.04 * N), N), from: mod(a + 6, N), to: mod(b - 8, N) }];
    }
    return (t._fgeo = { side, pin, pout, len, blend, box, boxS, spacing, sectors, zones, character: g.character || "mixed" });
  }

  // ---------------------------------------------------------------- Setup and plans
  // wing: more grip, more drag; gear: taller (+) trades acceleration for top speed; brake: forward (+) brakes harder
  // and is stable but understeers, rearward rotates and slides; ride: low (−) grips more but hates the kerbs.
  function setupSpec(spec, setup) {
    const s = { ...spec }, u = setup || {}, v = (k) => clamp(Math.round(+u[k] || 0), -2, 2);
    const w = v("wing"), g = v("gear"), b = v("brake"), r = v("ride");
    s.grip *= (1 + 0.03 * w) * (1 - 0.025 * r); s.drag *= (1 + 0.035 * w) * (1 - 0.06 * g); s.aero = Math.max(0, (s.aero || 0) + 0.15 * w);
    s.acc *= 1 - 0.04 * g; s.brake *= 1 + 0.03 * b; s.steer *= 1 - 0.03 * b; s.slide = (s.slide || 0) + (b < 0 ? 0.08 * -b : 0);
    s.offroad = (s.offroad || 0) + Math.max(0, 0.08 * r);
    return { spec: s, kerbF: r < 0 ? 1 + 0.05 * r : 1 };
  }
  const SETUP_ADVICE = { fast: { wing: -1, gear: 1, brake: 0, ride: 0 }, technical: { wing: 1, gear: -1, brake: 0, ride: -1 },
    street: { wing: 2, gear: -1, brake: 1, ride: 1 }, mixed: { wing: 0, gear: 0, brake: 0, ride: 0 } };
  const setupAdvice = (character) => ({ ...(SETUP_ADVICE[character] || SETUP_ADVICE.mixed) });

  // a one-stop plan for a dry race: soft → hard, medium → hard or hard → medium, stopping near the middle.
  // A plan entry { lap, tyre } means "stop at the end of lap `lap` for `tyre`".
  function defaultPlan(session, laps, start, rand) {
    if (session !== "race" || laps < 2) return [];
    const r = rand ? rand() : 0.5, s = start || "medium";
    const frac = s === "soft" ? 0.36 : s === "hard" ? 0.58 : 0.48;
    const lap = clamp(Math.round(laps * (frac + (r - 0.5) * 0.12)), Math.min(2, laps - 1), laps - 1);
    return [{ lap, tyre: s === "hard" ? "medium" : "hard" }];
  }
  // the best tyre for the laps left: the softest that lasts, a different one if two dry compounds are still owed
  function chooseTyre(race, c, lapsLeft) {
    const w = race.wetness, f = c.f;
    if (w > 0.55) return "wet";
    if (w > 0.2 || (race.change && race.change.to === "rain")) return "inter";
    const owe = race.f.rules.mustTwoCompounds && !race.f.wetRace && f && new Set(f.used.filter((x) => DRY.includes(x))).size < 2;
    for (const ty of DRY) {
      if (owe && f && f.used.length && f.used.every((x) => x === ty)) continue;
      if (wearPerLap(race, ty, 0) * lapsLeft < 0.82) return ty;
    }
    return owe && f && f.tyre === "hard" ? "medium" : "hard";
  }

  // ---------------------------------------------------------------- Radio
  function radio(race, from, text, pri = 2) {
    const F = race.f;
    if (!F.radio) return false;
    if (pri < 3 && race.t - (F.radioT[from] ?? -99) < RULES.RADIO_GAP[from]) return false;
    F.radioT[from] = race.t;
    race.events.push({ type: "radio", text, from, pri });
    return true;
  }
  const isMe = (race, c) => c === race.cars[0];
  const label = (c) => c.name || c.code || c.id;

  // ---------------------------------------------------------------- Penalties, retirements, safety car
  function penalise(race, c, seconds, why) {
    if (!race.f.rules.penalties || c.sc) return;
    c.f.penalty += seconds; c.f.penTotal += seconds;
    race.events.push({ type: "penalty", id: c.id, seconds, why });
    if (isMe(race, c)) radio(race, "control", seconds + " second time penalty, " + why + ".", 3);   // others: the penalty event only
  }
  function retire(race, c, why, kind) {
    if (c.out || c.sc) return;
    const t = race.trk, G = race.f.geo;
    c.out = true; c.outAt = race.t; c.f.dnf = true; c.f.why = why; c.limit = 0; c.f.pit.state = "none";
    // pushed off to the verge (away from the pit lane on the main straight), where the marshals recover it
    const inPitZone = mod(c.idx - G.pin, t.N) <= G.len + 10, l = latOff(t, c);
    const sd = inPitZone ? -G.side : (l >= 0 ? 1 : -1), [x, y] = pointAt(t, c.idx, sd * (TW / 2 + 48));
    c.x = x; c.y = y; c.vx = c.vy = c.fwd = 0;
    race.f.stranded.push({ id: c.id, idx: c.idx, until: race.t + 40 });
    race.events.push({ type: "dnf", id: c.id, why });
    radio(race, isMe(race, c) ? "engineer" : "control", isMe(race, c) ? "Stop the car, stop the car. " + why + "." : label(c) + " is out: " + why + ".", 3);
    const live = race.f.session === "race" || race.f.session === "sprint";
    if (live && kind) deploy(race, kind, why); else flagSector(race, c.idx, 8);
  }
  function leaderOf(race) {
    let best = null;
    for (const c of race.cars) if (!c.sc && c.f && !c.out && !c.done && (!best || c.prog > best.prog)) best = c;
    return best;
  }
  function deploy(race, kind, why) {
    const F = race.f, S = F.sc, live = F.session === "race" || F.session === "sprint";
    if (!live || !F.rules.safetyCar || S.state !== "none" || F.chequered || race.state !== "race" || race.t - S.endT < 15) { flagSector(race, null, 8); return false; }
    const lead = leaderOf(race);
    if (!lead || race.laps - lead.laps <= 1) { flagSector(race, null, 8); return false; }   // too late in the race: yellows only
    if (kind === "sc") {
      const t = race.trk, idx = lead.idx + 22, [x, y] = pointAt(t, idx, 0), a = t.ANG[mod(idx, t.N)], v = Math.min(Math.max(0, lead.fwd), RULES.SC_SPEED);
      const spec = specOf({ spec: SC_SPEC });
      const car = { id: "SC", code: "SC", name: "Safety car", color: "#f2b51b", num: 0, ai: true, police: true, sc: true, shape: "sedan", look: { color: "#f2b51b" },
        persona: NOPASS, spec, skill: 1, acc: spec.acc, lane: 0, x, y, a, vx: Math.cos(a) * v, vy: Math.sin(a) * v, fwd: v, slip: 0, on: true, surf: "road",
        idx: mod(idx, t.N), prog: lead.prog + 22, laps: 0, lapStart: 0, lapTimes: [], done: true, finish: 0, out: false, outAt: 0, wander: 0, nitro: 0,
        boost: false, aiBoost: false, laneCur: 0, side: 0, stuckT: 0, recoverT: 0, dmg: 0, contacts: 0, brakeOn: false, steerIn: 0, latAcc: 0, spool: 0,
        rev: 0, launchF: 1, launchT: 0, limit: RULES.SC_SPEED };
      car.f = blankState(race, car, { tyre: "medium" }); car.f.team = "control"; car.f.boxK = 3.5;
      race.cars.push(car);
      Object.assign(S, { state: "sc", laps: 0, lastLead: lead.laps, need: RULES.SC_LAPS + (why === "multi-car accident" ? 1 : 0), t: race.t, spread0: spread(race), inLap: undefined });
      race.events.push({ type: "sc", state: "sc" }, { type: "flag", flag: "sc" });
      radio(race, "control", "Safety car deployed. No overtaking.", 3);
    } else {
      Object.assign(S, { state: "vsc", laps: 0, t: race.t, until: race.t + RULES.VSC_TIME });
      race.events.push({ type: "sc", state: "vsc" }, { type: "flag", flag: "vsc" });
      radio(race, "control", "Virtual safety car. Keep to the limit, no overtaking.", 3);
    }
    S.count = (S.count || 0) + 1;
    return true;
  }
  const spread = (race) => { const r = race.cars.filter((c) => !c.sc && c.f && !c.out && !c.done); if (r.length < 2) return 0; const p = r.map((c) => c.prog); return Math.max(...p) - Math.min(...p); };
  function green(race) {
    const S = race.f.sc;
    race.cars = race.cars.filter((c) => !c.sc);
    S.state = "none"; S.endT = race.t; S.greenLap = (leaderOf(race) || { laps: 0 }).laps; S.spreadAtGreen = spread(race);
    for (const c of race.cars) { if (c.f && c.f.pit.state === "none") c.limit = 0; }
    race.events.push({ type: "sc", state: "none" }, { type: "flag", flag: "green" });
    radio(race, "control", "Green flag. Racing resumes.", 3);
  }
  function flagSector(race, idx, secs) {
    const F = race.f;
    if (!F.rules.flags) return;
    const all = [...Array(F.sectors.length + 1).keys()];
    for (const k of idx === null ? all : [sectorOf(race, idx)]) {
      const was = F.yellow[k] > race.t;
      F.yellow[k] = Math.max(F.yellow[k] || 0, race.t + secs);
      if (!was) race.events.push({ type: "flag", flag: "yellow", sector: k + 1 });
    }
  }
  const sectorOf = (race, idx) => { const s = race.f.sectors; let k = 0; while (k < s.length && idx >= s[k]) k++; return k; };

  // ---------------------------------------------------------------- Per-car state (c.f)
  function blankState(race, c, e) {
    const tyre = TYRES[e.startTyre] ? e.startTyre : race.wetness > 0.55 ? "wet" : race.wetness > 0.2 ? "inter" : "medium";
    return { team: e.team || c.team || c.id, tyre, wear: 0, tyreLaps: 0, used: [tyre], ers: 0.6, deploying: false, boostReady: null, boostOn: false,
      pit: { state: "none", want: null, t: 0, lat0: 0, repair: false, secs: 0, served: 0 }, stops: 0, penalty: 0, penTotal: 0, served: 0, strikes: 0, wing: 0,
      flag: null, dnf: false, why: "", dmgKeep: c.dmg || 0, plan: [], planI: 0, ratings: null, reliability: 1, orders: null, best: 0, lapValid: true, flying: false,
      lastLaps: 0, lastProg: c.prog, lastIdx: c.idx, lapT0: 0, off: false, offT: 0, offV: 0, cold: 0, failProg: Infinity, boxReq: false, boxPrev: false,
      nextTyre: null, dmg0: c.dmg || 0, persona0: c.persona, lane0: c.lane || 0, kerbF: 1, decLap: -1, said: {}, lastHit: -99, blue: false,
      wearF: 1, wetF: 0, q: null, twoDone: false, boxK: 0, garage: false, flagWas: null };
  }

  const pitS = (race, c) => mod(c.idx - race.f.geo.pin, race.trk.N);
  const boxOf = (race, c) => { const G = race.f.geo; return G.boxS + (c.f.boxK - 3.5) * G.spacing; };
  // the lateral line a car follows in the pit lane at lane position s (points from the entry)
  function laneLat(race, c, s) {
    const G = race.f.geo, L = G.len, B = G.blend, p = c.f.pit;
    let lat = RULES.PIT_LAT;
    if (s < B) lat = p.lat0 * G.side + (RULES.PIT_LAT - p.lat0 * G.side) * smooth(s / B);
    else if (s > L - B) lat = RULES.EXIT_LAT + (RULES.PIT_LAT - RULES.EXIT_LAT) * smooth((L - s) / B);
    const db = s - boxOf(race, c);
    if ((p.state === "in" && db > -3 && db < 1) || p.state === "stopped" || (p.state === "out" && db >= 0 && db < 3)) {
      lat = RULES.PIT_LAT + (RULES.BOX_LAT - RULES.PIT_LAT) * smooth(1 - Math.abs(db) / 3);
    }
    return G.side * lat;
  }
  function placeAtBox(race, c, lat) {
    const t = race.trk, G = race.f.geo, i = mod(G.pin + Math.round(boxOf(race, c)), t.N), [x, y] = pointAt(t, i, G.side * lat), a = t.ANG[i];
    const d = mod(i - c.idx + t.N / 2, t.N) - t.N / 2;
    c.x = x; c.y = y; c.a = a; c.vx = c.vy = c.fwd = 0; c.prog += d; c.idx = i; c.f.lastIdx = i; c.f.lastProg = c.prog;
  }

  // ---------------------------------------------------------------- Hooks
  HOOKS.formula = {
    maxField: 15, maxLaps: 25,
    init(race, opts) {
      const F0 = opts.formula || {}, t = race.trk, G = geometry(t), rand = R.rng((opts.seed || 1) * 31 + 7);
      const session = ["practice", "quali", "sprint", "race"].includes(F0.session) ? F0.session : "race";
      const length = RULES.LENGTHS[F0.length] ? F0.length : "medium";
      const gl = t.gp && t.gp.laps && t.gp.laps[length];
      const timed = session === "practice" || session === "quali";
      race.laps = timed ? 999 : Math.max(1, (F0.laps | 0) || (opts.laps | 0) || gl || RULES.LENGTHS[length]);
      const rules = { tyres: true, boost: true, ers: true, safetyCar: true, flags: true, penalties: true, damage: true, mustTwoCompounds: session === "race", ...(F0.rules || {}) };
      const W = F0.weather || {};
      if (W.start === "rain") { race.weather = "rain"; race.wet = true; race.wetness = 1; }
      else if (W.start === "dry") { race.weather = "dry"; race.wet = false; race.wetness = 0; }
      const changes = (Array.isArray(W.changes) ? W.changes : []).filter((x) => x && x.at > 0 && (x.to === "rain" || x.to === "dry")).map((x) => ({ at: +x.at, to: x.to })).sort((a, b) => a.at - b.at);
      if (changes.length) race.change = null;   // this mode runs the schedule itself
      const minutes = session === "practice" ? (F0.practice && F0.practice.minutes) || (F0.quali && F0.quali.minutes) || 5 : (F0.quali && F0.quali.minutes) || 6;
      race.rules.nitro = false; race.aiNitro = false;
      race.f = { session, length, rules, rand, geo: G, pitIdx: { in: G.pin, out: G.pout, box: G.box }, boostZones: G.zones.map((z) => ({ ...z })),
        sectors: G.sectors, sc: { state: "none", laps: 0, endT: -99, greenLap: 0 }, quali: timed ? { left: minutes * 60, total: minutes * 60, best: {} } : null,
        weather: { start: W.start || race.weather, changes, next: 0, forecast: 0 }, radio: F0.radio !== false, radioT: {}, yellow: [0, 0, 0, 0],
        stranded: [], crashes: [], logN: 0, overN: 0, chequered: false, flagT: 0, wetRace: race.wetness > 0.3, zoneLast: G.zones.map(() => null), teams: [], avgV: 0 };
      const teams = [];
      race.cars.forEach((c, k) => {
        const e = c.formula || {};
        c.team = e.team || c.team || (k === 0 ? "you" : c.id);
        if (!teams.includes(c.team)) teams.push(c.team);
        c.f = blankState(race, c, { ...e, team: c.team });
        const f = c.f;
        f.boxK = Math.min(7, teams.indexOf(c.team));
        if (e.setup) { const s = setupSpec(c.spec, e.setup); c.spec = s.spec; c.acc = c.spec.acc * c.skill; f.kerbF = s.kerbF; f.setup = { ...e.setup }; }
        if (e.ratings) {
          const r = e.ratings, n = (v) => clamp(v === undefined ? 60 : +v || 0, 0, 100) / 100;
          f.ratings = { pace: n(r.pace), racecraft: n(r.racecraft), tyre: n(r.tyre), wet: n(r.wet) };
          if (c.ai) { c.acc *= 0.985 + 0.03 * f.ratings.pace; c.persona = { ...c.persona, pass: clamp(c.persona.pass * (0.6 + 0.8 * f.ratings.racecraft), 0, 1) }; f.persona0 = c.persona; }
          f.wearF = 1.15 - 0.3 * f.ratings.tyre; f.wetF = 0.1 * (f.ratings.wet - 0.5);
        }
        f.reliability = clamp(e.reliability === undefined ? 0.96 : +e.reliability, 0, 1);
        f.orders = typeof e.orders === "string" ? e.orders : e.orders && e.orders.mode ? e.orders.mode : null;
        f.plan = Array.isArray(e.plan) ? e.plan.filter((p) => p && TYRES[p.tyre] && p.lap > 0).map((p) => ({ lap: p.lap | 0, tyre: p.tyre })).sort((a, b) => a.lap - b.lap)
          : defaultPlan(session, race.laps, f.tyre, rand);
        const roll = rand(), where = rand();
        if (!timed && roll < (1 - f.reliability) * RULES.FAIL) f.failProg = t.N * (0.3 + where * (race.laps - 0.8));
        if (timed) f.ers = 1;
        c.nitro = 0;
      });
      race.f.teams = teams;
      if (Array.isArray(F0.grid) && F0.grid.length && !timed) {   // grid order from qualifying
        const slots = t.slots(race.cars.length), ids = F0.grid.filter((id) => race.cars.some((c) => c.id === id));
        const order = [...ids, ...race.cars.map((c) => c.id).filter((id) => !ids.includes(id))];
        order.forEach((id, k) => { const c = race.cars.find((x) => x.id === id), s = slots[k]; Object.assign(c, { x: s.x, y: s.y, a: s.a, idx: s.i, prog: s.i - t.N }); c.f.lastIdx = s.i; c.f.lastProg = c.prog; });
      }
      if (timed) {   // timed sessions: everyone starts in the garage; the player drives out of the box straight away
        race.state = "race";
        const total = race.f.quali.total;
        race.cars.forEach((c) => {
          const f = c.f, w = race.wetness;
          if (session === "quali") f.tyre = w > 0.55 ? "wet" : w > 0.2 ? "inter" : "soft";
          f.used = [f.tyre];
          if (isMe(race, c)) { placeAtBox(race, c, RULES.BOX_LAT); f.pit.state = "out"; return; }
          placeAtBox(race, c, RULES.GARAGE_LAT); c.out = true; f.garage = true;
          const runs = session === "quali" ? [rand() * 0.3, 0.5 + rand() * 0.22] : [rand() * 0.2, 0.35 + rand() * 0.15, 0.66 + rand() * 0.12];
          f.q = { runs: runs.map((x) => x * total), runI: 0, done: 0, flyLaps: session === "quali" ? 2 : 3 };
        });
      }
      if (!timed) radio(race, "engineer", race.wetness > 0.5 ? "Wet start. Take it easy into turn one." : "Radio check. Plan is " + planText(race.cars[0]) + ".", 1);
    },

    input(race, c, inp, you) {
      const F = race.f, f = c.f;
      if (isMe(race, c)) race._you = you || null;   // post needs to know whether a person drives car 0
      if (!f) return inp;
      const human = isMe(race, c) && !!you;
      if (c.sc) return { steer: inp.steer, thr: inp.thr, brk: inp.brk, nitro: false };
      if (human) {   // the BOX button: one press asks for a stop at the end of this lap, another cancels it
        const b = !!you.box;
        if (b && !f.boxPrev && f.pit.state === "none" && !c.done) {
          f.boxReq = !f.boxReq;
          radio(race, "engineer", f.boxReq ? "Copy, box this lap for " + TYRES[playerTyre(race, c)].label.toLowerCase() + "s." : "Understood, stay out.", 3);
          if (!f.boxReq) f.pit.want = null;
        }
        f.boxPrev = b;
      }
      if (c.out || race.state === "lights") return { ...inp, nitro: false };
      if (f.pit.state !== "none") {   // guided along the pit lane; the driver keeps the throttle
        c.stuckT = 0; c.recoverT = 0;
        const t = race.trk, s = pitS(race, c), sF = s + alongFrac(t, c);
        if (f.pit.state === "stopped") return { steer: 0, thr: false, brk: true, nitro: false };
        const look = Math.abs(boxOf(race, c) - sF) < 5 ? 2 : 6, [tx, ty] = pointAt(t, c.idx + look, laneLat(race, c, s + look));
        let thr = human ? !!you.thr : true, brk = human ? !!you.brk : false;
        if (f.pit.state === "in") {
          const vIn = Math.sqrt(RULES.PIT_LIMIT ** 2 + 2 * 800 * Math.max(0, 12 - sF) * SP);   // down to the limit by the line
          const db = boxOf(race, c) - sF, vBox = Math.sqrt(2 * 650 * Math.max(0, db * SP - 4));
          if (c.fwd > Math.min(vIn, vBox + 15)) { thr = false; brk = true; }
          else if (!human && c.fwd < Math.min(vIn, vBox) - 30) thr = true;
          else if (human && db < 4 && c.fwd < 40) thr = true;   // creep into the box
        }
        return { steer: steerTo(c, tx, ty), thr, brk, nitro: false };
      }
      const out = { ...inp, nitro: false };
      if (f.pit.want && !c.done) {   // slowing for the pit entry: down to the limit 12 points into the lane
        const toIn = mod(F.geo.pin - c.idx, race.trk.N);
        if (toIn < 45 && c.fwd > Math.sqrt(RULES.PIT_LIMIT ** 2 + 2 * 800 * (toIn + 12) * SP)) { out.thr = false; out.brk = true; }
      }
      if (human) {
        f.deploying = F.rules.ers && !!you.shift && f.ers > 0.01;
        if (you.nitro && f.boostReady !== null && inZone(race, c, f.boostReady)) setBoost(race, c, true);
      }
      return out;
    },

    post(race, dt) {
      const F = race.f, t = race.trk, N = t.N, live = F.session === "race" || F.session === "sprint", timed = !live;
      if (race.state === "lights") return;
      weather(race);
      if (race.wetness > 0.3 && live) F.wetRace = true;
      contacts(race);
      const lead = leaderOf(race);
      for (const c of race.cars.slice()) {
        const f = c.f;
        if (!f) continue;
        if (c.sc) { scCar(race, c); continue; }
        if (timed && c.out && f.garage) { qualiGarage(race, c); continue; }
        if (c.out) continue;
        // ---- pit lane
        const s = pitS(race, c), p = f.pit;
        if (p.state === "none" && p.want && s <= 4 && race.t > 8 && !(live && c.done)) {
          p.state = "in"; p.lat0 = latOff(t, c);
          if (isMe(race, c)) radio(race, "engineer", "Pit entry. Limiter on.", 2);
          else rivalPits(race, c);
        }
        if (p.state === "in") {
          const db = boxOf(race, c) - (s + alongFrac(t, c));
          if (s > F.geo.len) { p.state = "none"; p.want = null; }
          else if ((db < 0.6 && c.fwd < 55) || db < -0.8) startStop(race, c);
        } else if (p.state === "stopped") {
          placeAtBox(race, c, RULES.BOX_LAT); p.t -= dt;
          if (p.t <= 0) finishStop(race, c);
          if (c.out) continue;
        } else if (p.state === "out") {
          if (s > F.geo.len - 1 && s < F.geo.len + 60) { p.state = "none"; c.limit = 0; if (isMe(race, c) && live) radio(race, "engineer", "Limiter off. Push now.", 1); }
          else if (s > F.geo.len + 60) p.state = "none";
        }
        const inLane = p.state !== "none";
        if (inLane) { c.surf = "road"; c.on = true; }
        c.limit = inLane && (p.state !== "in" || s >= 12) ? RULES.PIT_LIMIT : 0;
        if (inLane) {   // queue in the lane (no running into the car ahead) and no damage from pit-lane knocks
          c.dmg = f.dmgKeep;
          for (const o of race.cars) {
            if (o === c || !o.f || o.out || (o.f.pit.state !== "in" && o.f.pit.state !== "out")) continue;
            const ds = mod(o.idx - c.idx, N);
            if (ds > 0 && ds < 5 && Math.abs(latOff(t, o) - latOff(t, c)) < 30) c.limit = Math.min(c.limit || 999, Math.max(1, Math.max(0, o.fwd) + (ds - 3) * 40));
          }
        } else f.dmgKeep = c.dmg;
        // ---- tyres
        let dp = c.prog - f.lastProg; if (Math.abs(dp) > 30) dp = 0;
        f.lastProg = c.prog;
        if (F.rules.tyres && dp > 0) {
          const slipF = 1 + clamp((c.slip - 40) / 200, 0, 0.6), ord = f.orders === "push" ? 1.15 : f.orders === "save" ? 0.8 : 1;
          f.wear = Math.min(1, f.wear + (dp / N) * wearPerLap(race, f.tyre, race.wetness) * f.wearF * slipF * ord);
        }
        f.cold = Math.max(0, f.cold - dt / 8);
        const kerb = c.surf === "kerb" || c.surf === "apron" ? f.kerbF : 1;
        c.gripF = (F.rules.tyres ? tyreGrip(f.tyre, race.wetness) : 1) * (1 - RULES.WING_GRIP * f.wing) * (1 - 0.05 * f.cold) * kerb * (1 + f.wetF * race.wetness);
        c.wear = F.rules.tyres ? wearCost(f.wear) : 0;
        // ---- ERS
        if (c.ai || !race._you) aiErs(race, c, straightAhead(t)[c.idx]);
        if (!F.rules.ers || inLane || F.sc.state !== "none") f.deploying = false;
        if (f.deploying && c.thr) f.ers = Math.max(0, f.ers - RULES.ERS_DRAIN * dt);
        if (f.ers <= 0) f.deploying = false;
        if (c.brakeOn) f.ers = Math.min(1, f.ers + RULES.ERS_HARVEST * dt);
        else if (!c.thr && c.fwd > 150) f.ers = Math.min(1, f.ers + RULES.ERS_COAST * dt);
        let power = f.deploying ? 1 + RULES.ERS_POWER : 1;
        if (f.orders === "save") power *= 0.985;
        // ---- overtake boost
        boostStep(race, c, inLane);
        const drag = (f.boostOn ? RULES.BOOST_DRAG : 1) * (1 + 0.03 * f.wing);
        // ---- flags and team orders
        f.flag = null;
        if (live && F.rules.flags) {
          const y = F.yellow[sectorOf(race, c.idx)] > race.t;
          if (y) f.flag = "yellow";
          f.blue = false;
          for (const o of race.cars) {
            if (o === c || o.sc || o.out || !o.f) continue;
            const d = o.prog - c.prog;
            if (d > N - 32 && d < N + 3) { f.blue = true; f.flag = "blue"; if (c.ai) { c.lane = latOff(t, o) > 0 ? -48 : 48; power *= 0.92; } break; }
          }
          if (!f.blue && c.ai && c.lane !== f.lane0) c.lane = f.lane0;
          if (c.ai) c.persona = y || F.sc.state !== "none" ? NOPASS : f.persona0;
        }
        if (c.ai && f.orders && live) power *= teamOrders(race, c);
        c.powerF = power; c.dragF = drag;
        // ---- track limits, reliability, damage
        trackLimits(race, c, inLane, dt);
        if (live && c.prog >= f.failProg) { retire(race, c, ["power unit failure", "gearbox failure", "hydraulics failure", "brake failure"][Math.floor(F.rand() * 4)], "vsc"); continue; }
        // ---- laps
        if (timed) qualiLap(race, c);
        else if (c.laps > f.lastLaps) { f.lastLaps = c.laps; onLap(race, c); }
        // ---- pit decisions (once a lap, about 30 points before the pit entry)
        const toIn = mod(F.geo.pin - c.idx, N);
        if (p.state === "none" && toIn <= 30 && toIn > 4 && f.decLap !== c.laps && live && !c.done) { f.decLap = c.laps; decide(race, c); }
        if (isMe(race, c) && race._you && f.boxReq && p.state === "none") p.want = playerTyre(race, c);
        if (isMe(race, c) && f.flag !== f.flagWas) {
          if (f.flag) race.events.push({ type: "flag", flag: f.flag, you: true });
          if (f.flag === "blue") radio(race, "control", "Blue flag: let the leaders through.", 2);
          f.flagWas = f.flag;
        }
      }
      safetyCar(race, lead);
      boostZoneCross(race);
      if (live) passes(race);
      for (const z of F.stranded) {   // a stranded car keeps its sector yellow until the marshals take it away
        if (z.cleared) continue;
        if (race.t > z.until) {
          z.cleared = true; const c = race.cars.find((x) => x.id === z.id);
          if (c) { const [x, y] = pointAt(t, c.idx, (latOff(t, c) >= 0 ? 1 : -1) * RULES.GARAGE_LAT); c.x = x; c.y = y; }
        } else flagSector(race, z.idx, 1);
      }
      if (timed) sessionClock(race, dt);
      else raceEnd(race);
    },

    summary(race, out) {
      const F = race.f, me = race.cars[0], timed = F.session === "practice" || F.session === "quali";
      const cars = race.cars.filter((c) => !c.sc && c.f);
      if (timed) {
        const order = cars.map((c) => ({ c, best: c.f.best || 0 })).sort((a, b) => (a.best && b.best ? a.best - b.best : a.best ? -1 : b.best ? 1 : cars.indexOf(a.c) - cars.indexOf(b.c)));
        const lead = order[0] && order[0].best;
        out.formula = { session: F.session, order: order.map((o, i) => row(o.c, i + 1, o.best, !o.best ? "No time" : i === 0 ? fmt(o.best) : "+" + (o.best - lead).toFixed(3), o.best, o.c.lapTimes.length)),
          fastest: fastestOf(cars, true) };
        if (F.session === "quali") out.formula.grid = order.map((o) => o.c.id);
      } else {
        finalPenalties(race, true);
        const N = race.trk.N, lapsDone = (c) => (c.done ? c.laps : Math.min(race.laps, Math.floor(c.prog / N) + 1));
        const rows = cars.map((c) => {
          const laps = c.f.dnf ? c.laps : lapsDone(c);
          let time = c.done ? c.finish : 0;
          if (!c.done && !c.f.dnf) {   // still running when the session closed: its time at the line, at its own pace
            const pps = Math.max(5, (c.prog + N) / Math.max(1, race.t));
            time = race.t + Math.max(0, laps * N - c.prog) / pps;
          }
          return { c, laps, time: time + c.f.penalty, dnf: c.f.dnf };
        });
        rows.sort((a, b) => (a.dnf !== b.dnf ? (a.dnf ? 1 : -1) : a.dnf ? b.c.prog - a.c.prog : b.laps - a.laps || a.time - b.time));
        const lead = rows[0];
        out.formula = { session: F.session, order: rows.map((r, i) => {
          const down = lead.laps - r.laps;
          const gap = r.dnf ? "DNF" : i === 0 ? fmt(r.time) : down > 0 ? "+" + down + (down === 1 ? " lap" : " laps") : "+" + (r.time - lead.time).toFixed(3);
          const best = r.c.lapTimes.length ? Math.min(...r.c.lapTimes) : 0;
          return row(r.c, i + 1, r.dnf ? 0 : r.time, gap, best, r.laps);
        }), fastest: fastestOf(cars, false) };
      }
      const ids = out.formula.order.map((o) => o.id), place = ids.indexOf(me.id) + 1;
      out.order = ids; out.place = place; out.beat = ids.slice(place); out.of = ids.length;
      if (timed) { out.best = me.f.best || 0; out.finished = true; }
    },
  };

  function row(c, place, time, gapText, best, laps) {
    const f = c.f;
    return { id: c.id, team: f.team, place, time: +(+time || 0).toFixed(3), gapText, laps: laps === undefined ? c.laps : laps, best: +(+best || 0).toFixed(3),
      penalty: f.penalty, stops: f.stops, tyres: f.used.slice(), dnf: !!f.dnf };
  }
  function fastestOf(cars, timed) {
    let best = null;
    for (const c of cars) {
      const v = timed ? c.f.best : c.lapTimes.length ? Math.min(...c.lapTimes) : 0;
      if (v > 0 && (!best || v < best.time)) best = { id: c.id, time: +v.toFixed(3) };
    }
    return best || { id: null, time: 0 };
  }
  // two dry compounds in a dry race, checked at the flag (cars still running when the session closes count too)
  function finalPenalties(race, closing) {
    const F = race.f;
    if (!F.rules.mustTwoCompounds || F.wetRace) return;
    for (const c of race.cars) {
      const f = c.f;
      if (!f || c.sc || f.twoDone || f.dnf || !(c.done || closing)) continue;
      f.twoDone = true;
      if (f.used.some((x) => !DRY.includes(x))) continue;
      if (new Set(f.used).size < 2) penalise(race, c, RULES.TWO_PEN, "only one dry compound used");
    }
  }

  // ---------------------------------------------------------------- Pit stops
  const alongFrac = (t, c) => { const a = t.ANG[c.idx]; return clamp(((c.x - t.P[c.idx][0]) * Math.cos(a) + (c.y - t.P[c.idx][1]) * Math.sin(a)) / SP, -0.5, 0.5); };
  function startStop(race, c) {
    const F = race.f, f = c.f, p = f.pit;
    p.state = "stopped";
    if (p.want === "garage") { p.t = 0.3; p.secs = 0.3; return; }
    p.repair = f.wing > 0.08;
    let secs = RULES.STOP_BASE + F.rand() * 0.5 + (F.rand() < 0.05 ? 1.5 : 0) + (p.repair ? RULES.STOP_WING : 0);
    if (f.penalty > 0 && (F.session === "race" || F.session === "sprint")) { secs += f.penalty; f.served += f.penalty; p.served = f.penalty; f.penalty = 0; }
    p.t = secs; p.secs = secs;
    placeAtBox(race, c, RULES.BOX_LAT);
  }
  function finishStop(race, c) {
    const F = race.f, f = c.f, p = f.pit;
    if (p.want === "garage") {
      p.state = "none"; p.want = null; c.out = true; f.garage = true; placeAtBox(race, c, RULES.GARAGE_LAT);
      if (F.chequered) c.done = true;
      return;
    }
    const tyre = TYRES[p.want] ? p.want : f.tyre;
    f.tyre = tyre; f.wear = 0; f.tyreLaps = 0; f.cold = 1; f.said = {};
    if (f.used[f.used.length - 1] !== tyre || !f.used.includes(tyre)) f.used.push(tyre);
    if (p.repair) f.wing = 0;
    f.stops++; p.state = "out"; p.want = null; f.boxReq = false; f.nextTyre = null;
    if (f.plan[f.planI] && f.plan[f.planI].tyre === tyre) f.planI++;
    race.events.push({ type: "pitstop", id: c.id, tyre, secs: +p.secs.toFixed(2) });
    if (isMe(race, c)) radio(race, "engineer", "Good stop, " + p.secs.toFixed(1) + " seconds" + (p.repair ? " with a new front wing" : "") + (p.served ? ", penalty served" : "") + ". Watch the limiter.", 3);
    p.served = 0;
  }
  function playerTyre(race, c) {
    const f = c.f, lapsLeft = Math.max(1, race.laps - c.laps - 1);
    if (TYRES[f.nextTyre]) return f.nextTyre;
    const w = race.wetness, cat = w > 0.55 ? "wet" : w > 0.2 ? "inter" : "dry";
    const plan = f.plan[f.planI];
    if (plan && (TYRES[plan.tyre].kind === "dry") === (cat === "dry")) return plan.tyre;
    if (race.f.session === "quali" || race.f.session === "practice") return cat === "dry" ? "soft" : cat;
    return chooseTyre(race, c, lapsLeft);
  }
  // the AI (and the player's car when the AI drives it) decides once a lap whether to stop at the end of it
  function decide(race, c) {
    const F = race.f, f = c.f, p = f.pit, lapNo = c.laps + 1, lapsLeft = race.laps - lapNo;
    if (isMe(race, c) && race._you) { advise(race, c, lapsLeft); return; }
    if (lapsLeft < 0) return;
    const w = race.wetness, cur = TYRES[f.tyre].kind, rainSoon = race.change && race.change.to === "rain" && w > 0.12;
    let need = cur;
    if (cur === "dry" && (w > 0.25 || rainSoon)) need = w > 0.7 ? "wet" : "inter";
    else if (cur === "inter" && w > 0.72) need = "wet";
    else if (cur === "inter" && w < 0.12) need = "dry";
    else if (cur === "wet" && w < 0.4) need = w < 0.12 ? "dry" : "inter";
    let want = null;
    if (need !== cur) { if (lapsLeft >= 1) want = need === "dry" ? chooseTyre(race, c, lapsLeft) : need; }
    else if (cur === "dry" && F.rules.tyres) {
      const plan = f.plan[f.planI], owe = F.rules.mustTwoCompounds && !F.wetRace && new Set(f.used.filter((x) => DRY.includes(x))).size < 2;
      const scCheap = F.sc.state === "sc" || F.sc.state === "vsc";
      if (f.wing > 0.6 && lapsLeft >= 2) want = plan ? plan.tyre : chooseTyre(race, c, lapsLeft);
      else if (plan && scCheap && plan.lap - lapNo <= Math.max(2, race.laps * 0.4) && lapsLeft >= 1 && f.tyreLaps >= 1) want = plan.tyre;
      else if (plan && lapNo >= plan.lap && lapsLeft >= 1) want = plan.tyre;
      else if (f.wear + wearPerLap(race, f.tyre, w) > 0.92 && lapsLeft >= 1) want = chooseTyre(race, c, lapsLeft);
      else if (owe && lapsLeft <= 1) want = chooseTyre(race, c, Math.max(1, lapsLeft));
      if (want && owe && f.used.every((x) => x === want)) want = chooseTyre(race, c, Math.max(1, lapsLeft));
    }
    p.want = want;
  }
  // the engineer's call for the player: when to box, and on what
  function advise(race, c, lapsLeft) {
    const F = race.f, f = c.f, w = race.wetness, cur = TYRES[f.tyre].kind, plan = f.plan[f.planI], lapNo = c.laps + 1;
    if (f.boxReq || lapsLeft < 1) return;
    const owe = F.rules.mustTwoCompounds && !F.wetRace && new Set(f.used.filter((x) => DRY.includes(x))).size < 2;
    let why = null;
    if (cur === "dry" && w > 0.25) why = "It's wet now. Box this lap for " + (w > 0.7 ? "wets" : "inters") + ".";
    else if (cur !== "dry" && w < 0.12) why = "Track is dry. Box this lap for slicks.";
    else if (f.wing > 0.5) why = "Front wing is damaged. Box this lap for a new nose.";
    else if (cur === "dry" && plan && lapNo >= plan.lap) why = "Box, box. Box this lap for " + TYRES[plan.tyre].label.toLowerCase() + "s.";
    else if (cur === "dry" && f.wear > 0.75) why = "Tyres are gone. Box this lap.";
    else if (owe && lapsLeft <= 2) why = "You still need the second compound. Box this lap.";
    if (why) radio(race, "engineer", why, 3);
  }
  function rivalPits(race, c) {
    const me = race.cars[0];
    if (!me.f || me.out || c.sc) return;
    const d = c.prog - me.prog, g = gapSeconds(race, Math.abs(d));
    if (g < 3) radio(race, "engineer", (d > 0 ? "Car ahead" : "Car behind") + ", " + label(c) + ", is pitting. " + (d > 0 ? "Push now." : "Cover it next lap if you can."), 2);
  }
  const gapSeconds = (race, pts) => pts * SP / Math.max(150, race.f.avgV || 380);

  // ---------------------------------------------------------------- ERS and boost
  function aiErs(race, c, straight) {
    const f = c.f, timed = race.f.session !== "race" && race.f.session !== "sprint";
    let reserve = timed ? (f.flying ? 0 : 0.95) : 0.25;
    if (!timed) for (const o of race.cars) {   // attacking or defending: use more of it
      if (o === c || o.sc || o.out) continue;
      if (Math.abs(o.prog - c.prog) < 30) { reserve = 0.05; break; }
    }
    if (f.deploying) f.deploying = straight < 0.3 && f.ers > reserve * 0.6 && c.fwd > 200;
    else f.deploying = straight < 0.2 && c.fwd > 300 && f.ers > reserve;
  }
  const inZone = (race, c, k) => { const z = race.f.boostZones[k], N = race.trk.N; return mod(c.idx - z.from, N) <= mod(z.to - z.from, N); };
  function boostAllowed(race, c) {
    const F = race.f, lead = leaderOf(race);
    return F.rules.boost && (F.session === "race" || F.session === "sprint") && c.laps >= 1 && F.sc.state === "none" && race.wetness < 0.3 && !F.chequered
      && (F.sc.endT < 0 || (lead && lead.laps > F.sc.greenLap));
  }
  function boostStep(race, c, inLane) {
    const f = c.f;
    if (f.boostReady === null) { if (f.boostOn) setBoost(race, c, false); return; }
    const z = race.f.boostZones[f.boostReady], N = race.trk.N, inside = inZone(race, c, f.boostReady);
    const beforeZone = mod(z.from - c.idx, N) <= mod(z.from - z.detect, N) + 2;
    if (inLane || race.f.sc.state !== "none") { f.boostReady = null; setBoost(race, c, false); return; }
    if (inside && (c.ai || !race._you)) setBoost(race, c, true);
    if (!inside && !beforeZone) { f.boostReady = null; setBoost(race, c, false); }
  }
  function setBoost(race, c, on) {
    const f = c.f;
    if (f.boostOn === on) return;
    f.boostOn = on;
    if (on) f.boostUses = (f.boostUses || 0) + 1;
    if (isMe(race, c)) race.events.push({ type: "boost", on, id: c.id });
  }
  function boostZoneCross(race) {
    const F = race.f, N = race.trk.N;
    F.boostZones.forEach((z, k) => {
      for (const c of race.cars) {
        const f = c.f;
        if (!f || c.sc || c.out) continue;
        const key = "zi" + k, was = f[key] === undefined ? c.idx : f[key];
        f[key] = c.idx;
        const st = mod(c.idx - was, N);
        if (st === 0 || st > 20 || mod(z.detect - was, N) >= st || f.pit.state !== "none") continue;
        const last = F.zoneLast[k];
        if (last && last.id !== c.id && race.t - last.t < RULES.BOOST_GAP && boostAllowed(race, c)) {
          f.boostReady = k;
          if (isMe(race, c)) radio(race, "engineer", "Boost is available. Use it.", 1);
        }
        F.zoneLast[k] = { id: c.id, t: race.t };
      }
    });
  }

  // ---------------------------------------------------------------- Contacts, track limits, passes
  function contacts(race) {
    const F = race.f, L = race.log.contacts, byId = {}, hitNow = {};
    for (const c of race.cars) byId[c.id] = c;
    const live = F.session === "race" || F.session === "sprint";
    for (; F.logN < L.length; F.logN++) {
      const e = L[F.logN], a = byId[e.a], b = byId[e.b];
      if (!a || !b || !a.f || !b.f) continue;
      const lane = a.f.pit.state !== "none" || b.f.pit.state !== "none";
      hitNow[a.id] = (hitNow[a.id] || 0) + e.v / 2600; hitNow[b.id] = (hitNow[b.id] || 0) + e.v / 2600;
      const hitter = byId[e.by] || a, victim = hitter === a ? b : a;
      const fromBehind = hitter.prog < victim.prog && Math.cos(wrapA(hitter.a - victim.a)) > 0.5;
      if (lane) continue;
      if (live && e.v >= 330 && !hitter.sc && !victim.sc) {   // a huge impact ends a race
        const worse = hitter.dmg > victim.dmg ? hitter : victim;
        retire(race, worse, "accident damage", "sc");
      }
      if (F.rules.damage && !hitter.sc && !victim.sc) {
        const hard = Math.max(0, e.v - 60);   // a touch is free; a real hit bends the wing
        hitter.f.wing = Math.min(1, hitter.f.wing + hard / (fromBehind ? 520 : 1300));
        victim.f.wing = Math.min(1, victim.f.wing + hard / 2000);
        if (isMe(race, hitter) && hitter.f.wing > 0.35 && !hitter.f.said.wing) { hitter.f.said.wing = 1; radio(race, "engineer", "We've got front wing damage. Checking the data.", 2); }
      }
      if (live && F.rules.penalties && fromBehind && e.v >= RULES.HIT_V && race.t - hitter.f.lastHit > 6 && victim.f.pit.state === "none" && !hitter.sc && !victim.sc) {
        const brakingZone = victim.brakeOn || hitter.brakeOn || straightAhead(race.trk)[victim.idx] > 0.35;
        if (brakingZone) { hitter.f.lastHit = race.t; penalise(race, hitter, e.v >= RULES.HIT_V_BIG ? RULES.HIT_PEN_BIG : RULES.HIT_PEN, "causing a collision"); }
      }
      if (live && e.v >= 150) {   // a pile-up: three or more cars in heavy contact within 2.5 s brings out the safety car
        F.crashes.push({ t: race.t, a: e.a, b: e.b });
        F.crashes = F.crashes.filter((x) => race.t - x.t < 2.5);
        const ids = new Set(); for (const x of F.crashes) { ids.add(x.a); ids.add(x.b); }
        if (ids.size >= 3) { F.crashes = []; flagSector(race, victim.idx, 10); deploy(race, "sc", "multi-car accident"); }
        else flagSector(race, victim.idx, 6);
      }
    }
    for (const c of race.cars) {   // a real barrier hit (racer.js adds speed / 3200 damage for it) bends the wing; scrapes don't
      if (!c.f || c.sc) continue;
      const wallDmg = c.dmg - c.f.dmg0 - (hitNow[c.id] || 0);
      c.f.dmg0 = c.dmg;
      if (wallDmg > 0.05 && F.rules.damage && c.f.pit.state === "none") { c.f.wing = Math.min(1, c.f.wing + (wallDmg - 0.03) * 5); flagSector(race, c.idx, 4); }
    }
  }
  function trackLimits(race, c, inLane, dt) {
    const F = race.f, f = c.f, t = race.trk;
    const off = !inLane && !c.done && Math.abs(latOff(t, c)) > TW / 2 + 12;
    if (off && !f.off) { f.off = true; f.offT = 0; f.offV = c.fwd; }
    if (off) { f.offT += dt; return; }
    if (!f.off) return;
    f.off = false;
    if (f.offT > 3) flagSector(race, c.idx, 5);
    if (!(f.offT > 0.2 && c.fwd > 200 && c.fwd >= f.offV * 0.93) || race.t < 3) return;   // only when it gained time
    const timed = F.session === "quali" || F.session === "practice";
    if (timed) { if (f.lapValid) { f.lapValid = false; if (isMe(race, c)) radio(race, "control", "Track limits. Lap time deleted.", 3); } return; }
    if (!F.rules.penalties) return;
    f.strikes++;
    if (f.strikes < RULES.TL_WARN) { if (isMe(race, c)) radio(race, "control", "Track limits warning " + f.strikes + ".", 2); }
    else if (f.strikes === RULES.TL_WARN) { if (isMe(race, c)) { radio(race, "control", "Black and white flag: final track limits warning.", 3); race.events.push({ type: "flag", flag: "black-white", you: true }); } }
    else penalise(race, c, RULES.TL_PEN, "track limits");
  }
  function passes(race) {
    const F = race.f, L = race.log.overtakes;
    for (; F.overN < L.length; F.overN++) {
      const e = L[F.overN], by = race.cars.find((c) => c.id === e.by), on = race.cars.find((c) => c.id === e.on);
      if (!by || !on || !by.f || !on.f || by.f.pit.state !== "none" || on.f.pit.state !== "none" || on.out || on.f.blue) continue;
      const S = F.sc;
      if ((S.state === "sc" || S.state === "vsc" || S.state === "in") && race.t - S.t > 3) {
        if (!by.ai && race._you) penalise(race, by, RULES.SC_PASS_PEN, "overtaking under the safety car");
        continue;
      }
      if (!by.ai && race._you && F.yellow[sectorOf(race, by.idx)] > race.t && on.fwd > 150 && !on.f.off) penalise(race, by, RULES.YELLOW_PEN, "overtaking under yellow flags");
    }
  }

  // ---------------------------------------------------------------- Safety car
  function scCar(race, c) {
    const S = race.f.sc, t = race.trk, p = c.f.pit;
    c.limit = p.state !== "none" ? RULES.PIT_LIMIT : RULES.SC_SPEED;
    if (S.state === "in" && p.state === "none" && !p.want && mod(race.f.geo.pin - c.idx, t.N) <= 30) p.want = "garage";
    const s = pitS(race, c);
    if (p.state === "none" && p.want && s <= 4) { p.state = "in"; p.lat0 = latOff(t, c); }
    if (p.state !== "none") {
      c.surf = "road"; c.on = true;
      if (s > race.f.geo.len || (boxOf(race, c) - s < 1 && c.fwd < 80)) race.cars = race.cars.filter((x) => x !== c);   // into its garage
    }
  }
  function safetyCar(race, lead) {
    const F = race.f, S = F.sc, N = race.trk.N;
    if (S.state === "none") return;
    const live = race.cars.filter((c) => c.f && !c.sc && !c.out && !c.done && c.f.pit.state === "none");
    if (!lead || lead.done) { green(race); return; }
    if (S.state === "vsc") {
      for (const c of live) c.limit = RULES.VSC_LIMIT;
      if (race.t > S.until) { for (const c of live) c.limit = 0; green(race); }
      return;
    }
    const sc = race.cars.find((c) => c.sc);
    // the queue: each car follows the car physically ahead of it on the road at about SC_GAP points; cars well
    // back (or ahead of the safety car, lapping round to the back) catch up at SC_CATCH
    for (const c of live) {
      let ahead = null, gap = 1e9;
      for (const o of race.cars) {
        if (o === c || o.out || !o.f || o.f.pit.state !== "none" || (o.done && !o.sc)) continue;
        const d = mod(o.idx - c.idx, N);
        if (d > 0 && d < gap) { gap = d; ahead = o; }
      }
      let lim = RULES.SC_CATCH;
      if (ahead && gap < RULES.SC_GAP * 4) lim = clamp(Math.max(0, ahead.fwd) + (gap - RULES.SC_GAP) * 28, 40, RULES.SC_CATCH);
      if (S.state === "in" && c === lead && !sc) lim = mod(-c.idx, N) < 25 ? 0 : RULES.SC_SPEED;   // the leader sets the pace, then goes
      c.limit = lim;
    }
    if (lead.laps > S.lastLead) S.laps++;
    S.lastLead = lead.laps;
    if (S.state === "sc" && S.laps >= S.need) {
      S.state = "in"; S.spreadIn = spread(race); S.inLap = lead.laps;
      race.events.push({ type: "sc", state: "in" });
      radio(race, "control", "Safety car in this lap.", 3);
    }
    if (S.state === "in" && !sc && lead.laps > S.inLap) { S.restarts = (S.restarts || 0) + 1; green(race); }
  }

  // ---------------------------------------------------------------- Laps, sessions, weather, orders
  function onLap(race, c) {
    const F = race.f, f = c.f, t = race.trk;
    f.tyreLaps++;
    const last = c.lapTimes[c.lapTimes.length - 1];
    if (last > 0 && c.laps >= 2) F.avgV = t.N * SP / last;
    if (F.chequered && !c.done) { c.done = true; c.finish = race.t; }
    if (!isMe(race, c) || c.done) return;
    const lapsLeft = race.laps - c.laps;
    const order = R.standings(race), pos = order.indexOf(c);
    if (c.laps % 2 === 0 || lapsLeft === 1) {
      const a = order[pos - 1], b = order[pos + 1];
      const txt = (lapsLeft === 1 ? "Final lap. " : "") + "P" + (pos + 1) + "." + (a ? " Gap ahead " + gapSeconds(race, a.prog - c.prog).toFixed(1) + "." : "") + (b && !b.out ? " Gap behind " + gapSeconds(race, c.prog - b.prog).toFixed(1) + "." : "");
      radio(race, "engineer", txt, lapsLeft === 1 ? 3 : 1);
    }
    if (f.wear > 0.5 && !f.said.w50) { f.said.w50 = 1; radio(race, "engineer", "Tyres at " + Math.round((1 - f.wear) * 100) + " percent. Look after them.", 1); }
    if (f.ers < 0.12 && !f.said.ers) { f.said.ers = 1; radio(race, "engineer", "Battery is low. Harvest into the braking zones.", 1); }
    else if (f.ers > 0.95) radio(race, "engineer", "Battery is full. Use it.", 1);
  }
  function qualiLap(race, c) {
    const F = race.f, f = c.f, N = race.trk.N, was = f.lastIdx;
    f.lastIdx = c.idx;
    const st = mod(c.idx - was, N);
    if (!(st > 0 && st < 20 && c.idx < was)) return;   // crossed the line going forward
    const lapT = race.t - f.lapT0;
    if (f.flying && f.lapValid && lapT > 3) {
      c.lapTimes.push(lapT);
      const pb = !f.best || lapT < f.best;
      if (pb) { f.best = lapT; F.quali.best[c.id] = +lapT.toFixed(3); }
      if (isMe(race, c)) {
        const ranked = Object.values(F.quali.best).sort((a, b) => a - b), p = ranked.indexOf(+f.best.toFixed(3)) + 1;
        radio(race, "engineer", (pb ? "Good lap, " : "Lap ") + fmt(lapT) + (pb ? ". That's P" + p + "." : ", no improvement."), 2);
      }
    }
    if (f.flying && f.q) f.q.done++;
    if (F.chequered && !c.done) {
      c.done = true; c.finish = race.t;
      if (isMe(race, c)) race.events.push({ type: "finish", lap: c.lapTimes.length, time: lapT, ghost: null });
      if (c.ai) f.pit.want = "garage";
    }
    f.lapT0 = race.t; f.flying = f.pit.state === "none"; f.lapValid = true;
    if (f.q && f.q.done >= f.q.flyLaps) { f.pit.want = "garage"; f.q.done = 0; }
  }
  function qualiGarage(race, c) {
    const F = race.f, f = c.f, Q = f.q;
    if (F.chequered) { c.done = true; return; }
    if (!Q || Q.runI >= Q.runs.length || race.t < Q.runs[Q.runI]) return;
    Q.runI++;
    const lapEst = race.trk.N * SP / (F.avgV || 400);
    if (F.quali.left < lapEst * 1.9) return;   // not enough time left for an out-lap and a flying lap
    c.out = false; f.garage = false; c.done = false;
    placeAtBox(race, c, RULES.BOX_LAT);
    const w = race.wetness;
    f.tyre = w > 0.55 ? "wet" : w > 0.2 ? "inter" : F.session === "quali" ? "soft" : f.tyre;
    if (!f.used.includes(f.tyre)) f.used.push(f.tyre);
    f.wear = 0; f.ers = 1; f.pit.state = "out"; f.pit.want = null; f.flying = false; Q.done = 0; c.stuckT = 0; c.recoverT = 0;
  }
  function sessionClock(race, dt) {
    const F = race.f, Q = F.quali, me = race.cars[0];
    Q.left = Math.max(0, Q.left - dt);
    if (Q.left <= 0 && !F.chequered) {
      F.chequered = true; F.flagT = race.t;
      race.events.push({ type: "flag", flag: "chequered" });
      radio(race, "control", "Chequered flag. Finish your lap.", 3);
      for (const c of race.cars) if (c.f && (c.out || (c.f.pit.state !== "none" && c.ai))) { c.done = true; if (!c.out) c.f.pit.want = "garage"; }
      if (me.f.pit.state !== "none") { me.done = true; me.finish = race.t; race.events.push({ type: "finish", lap: me.lapTimes.length, time: 0, ghost: null }); }
    }
    if (F.chequered && me.done && (race.cars.every((c) => c.done || c.out || c.sc) || race.t - F.flagT > 45)) race.state = "done";
  }
  function raceEnd(race) {
    const F = race.f;
    if (!F.chequered && race.cars.some((c) => c.f && !c.sc && c.done && !c.f.dnf)) {
      F.chequered = true; F.flagT = race.t;
      race.events.push({ type: "flag", flag: "chequered" });
      radio(race, "control", "Chequered flag.", 2);
      if (F.sc.state !== "none") { race.cars = race.cars.filter((c) => !c.sc); F.sc.state = "none"; for (const c of race.cars) if (c.f && c.f.pit.state === "none") c.limit = 0; }
    }
    const me = race.cars[0];
    if (F.chequered && me.done && race.state !== "done") {   // a lapped player takes the flag at the line too
      race.state = "done";
      race.events.push({ type: "finish", lap: me.laps, time: me.lapTimes[me.lapTimes.length - 1] || 0, ghost: null });
    }
    if (F.chequered) finalPenalties(race, false);
  }
  function weather(race) {
    const W = race.f.weather, ch = W.changes[W.next];
    if (!ch) return;
    if (race.t >= ch.at - 30 && W.forecast <= W.next) {
      W.forecast = W.next + 1;
      radio(race, "engineer", ch.to === "rain" ? "Rain is coming in about thirty seconds." : "Rain is stopping. The track will dry soon.", 3);
    }
    if (race.t >= ch.at) { race.change = { at: race.t, to: ch.to }; race.changeSaid = false; W.next++; }
  }
  // the teammate's orders (set by the player): hold (no attacking the player), letby (let the player through when
  // close behind), push (faster, more wear), save (slower, less wear), free
  function teamOrders(race, c) {
    const me = race.cars[0], f = c.f;
    if (!me.f || me.out || me.f.team !== f.team || c === me) return 1;
    const d = c.prog - me.prog;
    if (f.orders === "push") return 1.01;
    if (f.orders === "hold" && d < 0 && d > -20) { c.persona = NOPASS; return 0.99; }
    if (f.orders === "letby" && d > 0 && d < 25) {
      c.persona = NOPASS; c.lane = latOff(race.trk, me) > 0 ? -45 : 45;
      if (!f.said.letby) { f.said.letby = 1; radio(race, "engineer", label(c) + " has been told to let you through.", 2); }
      return 0.9;
    }
    return 1;
  }
  const planText = (c) => { const f = c.f; if (!f) return ""; const p = f.plan.map((x) => TYRES[x.tyre].label.toLowerCase() + " at the end of lap " + x.lap); return TYRES[f.tyre].label.toLowerCase() + (p.length ? ", then " + p.join(", then ") : ", no stops"); };

  // force an incident (tests and debugging): retire a car and bring out the safety car ("sc") or a virtual one ("vsc")
  function incident(race, id, kind = "sc") {
    const c = race.cars.find((x) => x.id === id);
    if (!c) return false;
    retire(race, c, kind === "vsc" ? "mechanical failure" : "accident damage", kind);
    return race.f.sc.state !== "none";
  }

  const api = { TYRES, DRY, RULES, tyreGrip, wearCost, wearPerLap, geometry, setupSpec, setupAdvice, defaultPlan, chooseTyre, incident, deploy, retire, penalise, laneLat, version: 1 };
  if (NODE) module.exports = api;
  else root.KerbsideFormula = api;
})(typeof self !== "undefined" ? self : globalThis);
