"""Grand Prix Series race rules (static/racer-formula.js on racer.js): a 16-car race runs to the flag at every length
on the old and the new circuits; the AI makes its stops and uses two dry compounds; a pit stop changes tyres, repairs
the wing, holds the limiter and costs about the right time; ERS and the overtake boost add speed; a forced incident
brings out the safety car, the field bunches behind it and restarts; track limits and collisions are penalised and
the penalties change the order; rain sends the AI onto inters or wets; qualifying sets a grid; the summary has the
spec's shape; and the other modes are untouched."""

import json
import shutil
import subprocess

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")


def js(code: str, timeout=400):
    if not NODE:
        pytest.skip("node not installed")
    pre = (f"const R = require({json.dumps(str(STATIC / 'racer.js'))}), K = require({json.dumps(str(STATIC / 'racer-formula.js'))});\n"
           "const SPEC = { ...R.BASE_SPEC, acc: 640, drag: 0.6, grip: 9.5, brake: 1200, steer: 2.9, aero: 1 };\n"
           "const PERS = ['balanced', 'aggressive', 'technical', 'defensive', 'opportunistic'];\n"
           "const field = (n = 15, extra = () => ({})) => [...Array(n).keys()].map((k) => ({ id: 'A' + k, code: 'A' + k, name: 'Driver ' + k, skill: 0.93 + (k % 5) * 0.012,"
           " personality: PERS[k % 5], spec: SPEC, formula: { team: 'T' + (1 + Math.floor((k + 1) / 2)), startTyre: k % 3 ? 'medium' : 'soft', ...extra(k) } }));\n"
           "const gp = (o = {}, F = {}) => R.newRace({ track: 'harbour', mode: 'formula', seed: 3, field: field(), player: { spec: SPEC, formula: { team: 'you' } }, ...o,"
           " formula: { session: 'race', length: 'short', ...F } });\n"
           "const run = (r, drive, max = 900) => { let t = 0; const ev = []; while (r.state !== 'done' && t < max) { R.step(r, 1 / 120, drive ? drive(r, t) : null);"
           " t += 1 / 120; for (const e of r.events.splice(0)) ev.push(e); } return { t, ev }; };\n"
           "const put = (r, c, i, lat, v) => { const t = r.trk, k = ((i % t.N) + t.N) % t.N, [nx, ny] = t.nrm(k), a = t.ANG[k];"
           " Object.assign(c, { x: t.P[k][0] + nx * lat, y: t.P[k][1] + ny * lat, a, vx: Math.cos(a) * v, vy: Math.sin(a) * v, fwd: v }); };\n")
    out = subprocess.run([NODE, "-e", pre + code], capture_output=True, text=True, timeout=timeout, check=True)
    return json.loads(out.stdout)


def test_full_races_finish_at_every_length_with_stops_and_two_compounds():
    r = js("""
const res = [];
for (const [track, length] of [["harbour", "short"], ["harbour", "medium"], ["harbour", "long"], ["kerbside", "short"], ["kerbside", "medium"], ["kerbside", "long"]]) {
  const race = gp({ track }, { length }), { t, ev } = run(race, null, 1500), s = R.summary(race), o = s.formula.order;
  const ran = o.filter((x) => !x.dnf);
  res.push({ track, length, laps: race.laps, done: race.state === "done", n: o.length, t,
    stopped: ran.filter((x) => x.stops >= 1).length, ran: ran.length, stops: ran.reduce((a, x) => a + x.stops, 0) / ran.length,
    twoOk: ran.filter((x) => new Set(x.tyres).size >= 2 || x.penalty >= 30).length,
    places: o.map((x) => x.place).join(), pits: ev.filter((e) => e.type === "pitstop").length, keys: Object.keys(o[0]).sort().join() });
}
console.log(JSON.stringify(res));""")
    laps = {"short": 5, "medium": 10, "long": 20}
    for x in r:
        assert x["done"] and x["n"] == 16 and x["laps"] == laps[x["length"]], x
        assert x["ran"] >= 12 and x["stopped"] == x["ran"], x       # every car still running made its stop
        assert x["twoOk"] == x["ran"], x                             # and used two dry compounds (or was penalised)
        assert x["stops"] < 1.8, x                                   # one stop is the norm (damage or a safety car adds a few)
        assert x["places"] == ",".join(str(i) for i in range(1, 17))
        assert x["keys"] == "best,dnf,gapText,id,laps,penalty,place,stops,team,time,tyres"


def test_summary_shape_and_penalties_change_the_order():
    r = js("""
const race = gp(), { ev } = run(race, null, 600);
const order0 = R.summary(race).formula.order;
// a late penalty for the winner drops them down the order by its seconds
const win = race.cars.find((c) => c.id === order0[0].id), gap = order0[1].time - order0[0].time;
K.penalise(race, win, Math.ceil(gap) + 5, "track limits");
const s = R.summary(race), f = s.formula, w = f.order.find((x) => x.id === win.id);
console.log(JSON.stringify({ session: f.session, keys: Object.keys(f).sort(), fastest: f.fastest, first: f.order[0], winPlace: w.place, winPen: w.penalty,
  winTime: w.time, oldTime: order0[0].time, place: s.place, me: f.order.findIndex((x) => x.id === "YOU") + 1, ids: s.order.length,
  gaps: f.order.slice(1, 4).map((x) => x.gapText), radio: ev.filter((e) => e.type === "radio").length, flags: ev.filter((e) => e.type === "flag").map((e) => e.flag) }));""")
    assert r["session"] == "race" and r["keys"] == ["fastest", "order", "session"]
    assert r["fastest"]["time"] > 0 and r["fastest"]["id"]
    assert r["first"]["place"] == 1 and r["first"]["dnf"] is False and len(r["first"]["tyres"]) >= 2
    assert r["winPlace"] > 1 and r["winTime"] > r["oldTime"]                  # the penalty is added to the time and re-sorts
    assert r["place"] == r["me"] and r["ids"] == 16
    assert all(g.startswith("+") for g in r["gaps"])
    assert "chequered" in r["flags"] and 0 < r["radio"] < 40                   # race control and the engineer, not too chatty


def test_pit_stop_changes_tyres_repairs_the_wing_holds_the_limiter_and_costs_time():
    r = js("""
// the player's car (driven by the AI) alone with one rival; stop once on lap 2 with a broken wing
const one = (stop) => {
  const race = gp({ field: field(1) }, { length: "medium", rules: { mustTwoCompounds: false, safetyCar: false } });
  const me = race.cars[0]; me.f.plan = stop ? [{ lap: 2, tyre: "hard" }] : []; me.f.wing = stop ? 0.4 : 0;
  race.cars[1].f.plan = [];
  let maxLane = 0, stopEv = null, wingAfter = null, tyreAfter = null, wearBefore = 0;
  const L = race.f.geo.len;
  const { ev } = run(race, (r) => {
    const f = me.f, s = ((me.idx - r.f.geo.pin) % r.trk.N + r.trk.N) % r.trk.N;
    if (f.pit.state !== "none" && f.pit.state !== "stopped" && s > 14 && s < L - 2) maxLane = Math.max(maxLane, me.fwd);
    if (f.pit.state === "stopped" && !wearBefore) wearBefore = f.wear;
    if (f.pit.state === "out" && wingAfter === null) { wingAfter = f.wing; tyreAfter = f.tyre; }
    return null;
  }, 600);
  stopEv = ev.find((e) => e.type === "pitstop" && e.id === me.id) || null;
  return { finish: me.finish, pitLaps: me.lapTimes[1] + me.lapTimes[2], maxLane, stopEv, wingAfter, tyreAfter, wearBefore, used: me.f.used, stops: me.f.stops, limit: K.RULES.PIT_LIMIT };
};
console.log(JSON.stringify({ stop: one(true), none: one(false) }));""")
    s, n = r["stop"], r["none"]
    assert s["stops"] == 1 and s["used"] == ["medium", "hard"] and s["tyreAfter"] == "hard" and s["wingAfter"] == 0
    assert s["wearBefore"] > 0.1
    assert 6.0 <= s["stopEv"]["secs"] <= 9.0                              # 2.4–2.9 s for tyres + 4 s for the wing
    assert s["maxLane"] <= s["limit"] + 8                                 # the limiter holds in the lane
    loss = s["pitLaps"] - n["pitLaps"]                                    # laps 2 and 3: in-lap and out-lap
    assert s["stopEv"]["secs"] + 1 < loss < s["stopEv"]["secs"] + 8, loss  # stationary time plus the lane at the limit


def test_ers_and_boost_add_speed():
    r = js("""
const race = gp({ field: field(1) }, { rules: { safetyCar: false } }), t = race.trk, me = race.cars[0], other = race.cars[1];
for (let k = 0; k < 600; k++) R.step(race, 1 / 120, { steer: 0, thr: false, brk: false, nitro: false });
const z = race.f.boostZones[0];
// a straight run through the boost zone from 300 units/s: plain, with ERS deployed, with boost
const trial = (ers, boost) => {
  put(race, me, z.from, 0, 300); me.idx = z.from; me.f.lastIdx = z.from; me.f.lastProg = me.prog; me.f.ers = 1;
  put(race, other, z.from - 200, 60, 0);
  me.f.boostReady = boost ? 0 : null; me.f.boostOn = false; me.laps = Math.max(me.laps, 1);
  let x0 = me.x, y0 = me.y, d = 0;
  for (let k = 0; k < 240; k++) {
    const steer = Math.max(-1, Math.min(1, R.wrapA(t.ANG[me.idx] - me.a) * 3 - R.latOff(t, me) * 0.01));
    R.step(race, 1 / 120, { steer, thr: true, brk: false, nitro: boost, shift: ers });
    d += Math.hypot(me.x - x0, me.y - y0); x0 = me.x; y0 = me.y;
  }
  return { v: me.fwd, d, power: me.powerF, drag: me.dragF, ers: me.f.ers };
};
console.log(JSON.stringify({ plain: trial(false, false), ers: trial(true, false), boost: trial(false, true) }));""")
    p, e, b = r["plain"], r["ers"], r["boost"]
    assert e["power"] == pytest.approx(1.1) and e["ers"] < 0.6 and e["v"] > p["v"] * 1.03 and e["d"] > p["d"]
    assert b["drag"] == pytest.approx(0.85) and b["v"] > p["v"] * 1.03 and b["d"] > p["d"]


def test_boost_is_earned_within_a_second_at_detection_and_not_on_lap_one():
    r = js("""
const race = gp({}, { length: "medium", rules: { safetyCar: false } }), ev = [];
let readyLap1 = 0, readyLater = 0, uses = 0;
run(race, (r) => { for (const c of r.cars) if (c.f && c.f.boostReady !== null) { if (c.laps < 1) readyLap1++; else readyLater++; } return null; }, 400);
for (const c of race.cars) uses += c.f.boostUses || 0;
console.log(JSON.stringify({ readyLap1, readyLater, uses }));""")
    assert r["readyLap1"] == 0 and r["readyLater"] > 0 and r["uses"] > 3


def test_safety_car_bunches_the_field_and_restarts():
    r = js("""
const race = gp({}, { length: "medium" });
race.cars.forEach((c) => { c.f.failProg = Infinity; });
let deployed = null, scCar = 0, minSpread = 1e9, spreadAt = 0, overUnder = 0, restart = null;
const { ev } = run(race, (r, t) => {
  if (!deployed && t > 40) { const p = r.cars.filter((c) => !c.out).map((c) => c.prog); spreadAt = Math.max(...p) - Math.min(...p); K.incident(r, "A14", "sc"); deployed = r.f.sc.state; }
  if (r.f.sc.state === "sc" || r.f.sc.state === "in") {
    if (r.cars.some((c) => c.sc)) scCar++;
    const p = r.cars.filter((c) => !c.out && !c.sc && c.f.pit.state === "none").map((c) => c.prog); minSpread = Math.min(minSpread, Math.max(...p) - Math.min(...p));
  }
  if (deployed && !restart && r.f.sc.state === "none") restart = t;
  return null;
}, 900);
const sc = ev.filter((e) => e.type === "sc").map((e) => e.state);
console.log(JSON.stringify({ deployed, scCar, spreadAt, minSpread, sc, restart, done: race.state === "done", dnf: R.summary(race).formula.order.find((x) => x.id === "A14").dnf,
  flags: [...new Set(ev.filter((e) => e.type === "flag").map((e) => e.flag))] }));""")
    assert r["deployed"] == "sc" and r["scCar"] > 600                           # a real safety car leads for a while
    assert r["sc"][:3] == ["sc", "in", "none"] and r["restart"] and r["done"] and r["dnf"]
    assert r["minSpread"] < r["spreadAt"] * 0.6                                 # the field bunches up behind it
    assert {"sc", "green", "yellow"} <= set(r["flags"])


def test_virtual_safety_car_limits_everyone():
    r = js("""
const race = gp({}, { length: "medium" });
let maxV = 0, vsc = false;
run(race, (r, t) => {
  if (t > 30 && !vsc) { K.incident(r, "A3", "vsc"); vsc = true; }
  if (r.f.sc.state === "vsc" && r.t - r.f.sc.t > 3) for (const c of r.cars) if (!c.out && c.f.pit.state === "none") maxV = Math.max(maxV, c.fwd);
  return null;
}, 120);
console.log(JSON.stringify({ maxV, limit: K.RULES.VSC_LIMIT, count: race.f.sc.count }));""")
    assert r["count"] == 1 and r["maxV"] <= r["limit"] + 10


def test_track_limits_warn_then_penalise_and_a_rear_ender_is_penalised():
    r = js("""
// track limits: four cuts that keep the speed (all four wheels off, back on, no time lost)
const race = gp({ field: field(1) }, { rules: { safetyCar: false } }), me = race.cars[0], t = race.trk;
for (let k = 0; k < 120 * 12; k++) R.step(race, 1 / 120, null);
const radio = [], pens = [];
for (let n = 0; n < 4; n++) {
  const i = race.f.boostZones[0].from + 10;
  put(race, me, i, 100, 450); me.f.off = false;
  for (let k = 0; k < 40; k++) { R.step(race, 1 / 120, { steer: 0, thr: true, brk: false, nitro: false }); put(race, me, me.idx + 1, 100, 450); }
  put(race, me, me.idx + 1, 0, 450); R.step(race, 1 / 120, { steer: 0, thr: true, brk: false, nitro: false });
  for (const e of race.events.splice(0)) { if (e.type === "radio") radio.push(e.text); if (e.type === "penalty") pens.push(e); }
}
// a collision: the player runs into the back of a car on the brakes
const r2 = gp({ field: field(1) }, { rules: { safetyCar: false } }), a = r2.cars[0], b = r2.cars[1];
for (let k = 0; k < 120 * 12; k++) R.step(r2, 1 / 120, null);
const i = r2.f.boostZones[0].from + 5;
put(r2, b, i + 12, 0, 40); put(r2, a, i, 0, 620); a.idx = b.idx = i; a.prog = b.prog = Math.round(b.prog);
const hits = [];
for (let k = 0; k < 120; k++) { R.step(r2, 1 / 120, { steer: 0, thr: false, brk: Math.hypot(a.x - b.x, a.y - b.y) < 70, nitro: false }); b.vx *= 0.9; b.vy *= 0.9; for (const e of r2.events.splice(0)) if (e.type === "penalty") hits.push(e); }
console.log(JSON.stringify({ strikes: me.f.strikes, pens, radio, pen: me.f.penalty, hits, wing: a.f.wing }));""")
    assert r["strikes"] == 4
    assert [p["why"] for p in r["pens"]] == ["track limits"] and r["pen"] == 5
    assert any("warning 1" in t for t in r["radio"]) and any("Black and white" in t for t in r["radio"])
    assert len(r["hits"]) == 1 and r["hits"][0]["why"] == "causing a collision" and r["hits"][0]["seconds"] in (5, 10)
    assert r["wing"] > 0.2                                                     # and it broke the front wing


def test_rain_sends_the_ai_onto_inters_or_wets_and_waives_two_compounds():
    r = js("""
const race = gp({}, { length: "medium", weather: { start: "dry", changes: [{ at: 25, to: "rain" }] } });
const { ev } = run(race, null, 900);
const o = R.summary(race).formula.order.filter((x) => !x.dnf);
console.log(JSON.stringify({ wet: race.wetness, switched: o.filter((x) => x.tyres.some((t) => t === "inter" || t === "wet")).length, n: o.length,
  twoPen: o.filter((x) => x.penalty >= 30).length, forecast: ev.some((e) => e.type === "radio" && /Rain is coming/.test(e.text)) }));""")
    assert r["wet"] == 1 and r["switched"] >= r["n"] - 1 and r["twoPen"] == 0 and r["forecast"]


def test_qualifying_sets_a_grid_and_the_grid_is_used():
    r = js("""
const q = gp({}, { session: "quali", quali: { minutes: 2.5 } });
const { t } = run(q, null, 400), s = R.summary(q).formula;
const times = s.order.filter((x) => x.time > 0).map((x) => x.time);
const race = gp({}, { grid: s.grid });
const front = R.standings(race).slice(0, 3).map((c) => c.id);
console.log(JSON.stringify({ done: q.state === "done", t, session: s.session, grid: s.grid, timed: times.length, sorted: times.every((v, i) => !i || v >= times[i - 1]),
  gaps: s.order.slice(0, 3).map((x) => x.gapText), front, fastest: s.fastest }));""")
    assert r["done"] and r["session"] == "quali" and len(r["grid"]) == 16 and len(set(r["grid"])) == 16
    assert r["timed"] >= 12 and r["sorted"] and r["gaps"][1].startswith("+")
    assert r["front"] == r["grid"][:3] and r["fastest"]["id"] == r["grid"][0]


def test_practice_is_timed_free_running():
    r = js("""
const p = gp({}, { session: "practice", practice: { minutes: 2 } }); const { t } = run(p, null, 300); const s = R.summary(p).formula;
console.log(JSON.stringify({ done: p.state === "done", t, laps: p.laps, timed: s.order.filter((x) => x.best > 0).length, grid: s.grid === undefined }));""")
    assert r["done"] and 115 < r["t"] < 200 and r["timed"] >= 10 and r["grid"]


def test_setup_trades_and_tyre_numbers():
    r = js("""
const base = { ...SPEC }, S = (s) => K.setupSpec(base, s).spec, top = (s) => s.acc / s.drag;
const race = gp();
console.log(JSON.stringify({ wingHi: S({ wing: 2 }), wingLo: S({ wing: -2 }), gearHi: S({ gear: 2 }), gearLo: S({ gear: -2 }), brkF: S({ brake: 2 }), brkR: S({ brake: -2 }),
  rideLo: K.setupSpec(base, { ride: -2 }), rideHi: S({ ride: 2 }), base, topW: [top(S({ wing: 2 })), top(S({ wing: -2 }))], topG: [top(S({ gear: 2 })), top(S({ gear: -2 }))],
  grip: Object.fromEntries(Object.keys(K.TYRES).map((t) => [t, [K.tyreGrip(t, 0), K.tyreGrip(t, 1)]])),
  wear: Object.fromEntries(["soft", "medium", "hard"].map((t) => [t, K.wearPerLap(race, t, 0)])), laps: race.laps }));""")
    assert r["wingHi"]["grip"] > r["base"]["grip"] > r["wingLo"]["grip"] and r["topW"][0] < r["topW"][1]
    assert r["gearHi"]["acc"] < r["gearLo"]["acc"] and r["topG"][0] > r["topG"][1]
    assert r["brkF"]["brake"] > r["brkR"]["brake"] and r["brkR"]["steer"] > r["brkF"]["steer"] and r["brkR"]["slide"] > 0
    assert r["rideLo"]["spec"]["grip"] > r["base"]["grip"] > r["rideHi"]["grip"] and r["rideLo"]["kerbF"] < 1
    g = r["grip"]
    assert g["soft"][0] > g["medium"][0] > g["hard"][0] > g["inter"][0] > g["wet"][0]      # dry
    assert g["wet"][1] > g["inter"][1] > g["soft"][1]                                       # wet
    w = r["wear"]
    assert w["soft"] == pytest.approx(2 * w["medium"]) and w["hard"] == pytest.approx(0.6 * w["medium"])
    assert w["medium"] * r["laps"] > 0.85                 # a medium can't run the whole short race: one stop needed


def test_new_circuits_run_a_short_race():
    r = js(f"""
try {{ require({json.dumps(str(STATIC / 'racer-formula-tracks.js'))}); }} catch (e) {{}}
const out = [];
for (const key of ["gp-1", "gp-2"]) {{
  if (!R.TRACKS[key]) continue;
  const race = gp({{ track: key }}, {{ length: "short" }}), {{ t }} = run(race, null, 900), o = R.summary(race).formula.order;
  out.push({{ key, done: race.state === "done", ran: o.filter((x) => !x.dnf).length, stopped: o.filter((x) => !x.dnf && x.stops >= 1).length, side: race.f.geo.side, laps: race.laps }});
}}
console.log(JSON.stringify(out));""")
    if not r:
        pytest.skip("the GP circuits are not loaded")
    for x in r:
        assert x["done"] and x["ran"] >= 12 and x["stopped"] == x["ran"], x


def test_other_modes_are_unaffected():
    r = js("""
const race = R.newRace({ track: "kerbside", mode: "circuit", laps: 2 }); run(race, null, 300);
const s = R.summary(race);
console.log(JSON.stringify({ done: race.state === "done", formula: s.formula === undefined, mode: s.mode, gripF: race.cars.every((c) => c.gripF === undefined && c.f === undefined) }));""")
    assert r == {"done": True, "formula": True, "mode": "circuit", "gripF": True}


def test_a_human_driver_boxes_with_the_box_button_and_an_abandoned_race_still_summarises():
    r = js("""
const race = gp({ field: field(3) }, { length: "medium", rules: { safetyCar: false } }), me = race.cars[0];
me.f.plan = [];
let pressed = 0, boxReq = false;
// the AI's own inputs stand in for a person's hands; BOX is pressed for one frame on lap 2
const { ev } = run(race, (r) => {
  const a = R.aiInput(r, me), box = me.laps === 2 && !pressed;
  if (box) pressed = 1;
  if (me.f.boxReq) boxReq = true;
  return { steer: a.steer, thr: a.thr, brk: a.brk, nitro: false, shift: false, box };
}, 60);
const s = R.summary(race);
console.log(JSON.stringify({ boxReq, stops: me.f.stops, used: me.f.used, state: race.state, place: s.place, n: s.formula.order.length,
  calls: ev.filter((e) => e.type === "radio" && e.from === "engineer").map((e) => e.text).slice(0, 6), times: s.formula.order.every((x) => x.time > 0) }));""")
    assert r["boxReq"] and r["stops"] == 1 and len(r["used"]) == 2 and r["used"][1] != "medium"
    assert r["state"] != "done" and r["n"] == 4 and 1 <= r["place"] <= 4 and r["times"]       # projected times mid-race
    assert any("box this lap" in t.lower() for t in r["calls"])
