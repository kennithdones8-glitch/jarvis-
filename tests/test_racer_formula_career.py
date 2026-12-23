"""Kerbside Grand Prix — Grand Prix Series career (racer-formula-career.js, racer-formula-data.js): seven fictional
rival teams and twenty drivers, a formula car quicker than any road car with a realistic spread between teams, an
eight-round calendar with sprints on rounds 3 and 6, race configs of sixteen cars with specs, strategies, weather and
a grid from qualifying, points (race, sprint, fastest lap) counted once per race id, prize money, sponsors with
goals, salaries, development projects that arrive rounds later under a budget cap, the driver market (hire, buy
out, release), the winter (prize money, ageing, contracts, juniors, a second season) and a validator that repairs
anything loaded."""

import json
import shutil
import subprocess

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")


def js(code: str, timeout=240):
    if not NODE:
        pytest.skip("node not installed")
    pre = (f"const S = {json.dumps(str(STATIC) + '/')};\n"
           "const R = require(S + 'racer.js'); require(S + 'racer-formula-tracks.js');\n"
           "const C = require(S + 'racer-formula-career.js'), FD = require(S + 'racer-formula-data.js');\n"
           "const save = { created: 4242, xp: 2000, team: { name: 'Okafor Motors', color: '#e9c44a', color2: '#14100a' }, profile: { name: 'Ken', number: 7 }, settings: { difficulty: 'medium' } };\n"
           # a made-up result in the shape racer-formula.js produces: ids in the given order (the rest after them)
           "const fake = (st, session, first, o = {}) => { const cfg = C.sessionConfig(st, save, session), all = ['YOU', ...cfg.field.map((d) => d.id)];\n"
           "  const ids = [...first, ...all.filter((id) => !first.includes(id))];\n"
           "  const order = ids.map((id, i) => ({ id, team: id === 'YOU' ? 'you' : cfg.field.find((d) => d.id === id).team, place: i + 1, time: 100 + i, gapText: '', laps: cfg.laps, best: 20 + i / 10, penalty: 0, stops: 1, tyres: [], dnf: (o.dnf || []).includes(id) }));\n"
           "  return { formula: { session, order, fastest: { id: o.fastest || ids[0], time: 20 }, ...(session === 'quali' ? { grid: ids } : {}) } }; };\n"
           "let rid = 0; const play = (st, session, first, o) => C.applySession(st, save, session, fake(st, session, first, o), 'race-' + (++rid));\n")
    out = subprocess.run([NODE, "-e", pre + code], capture_output=True, text=True, timeout=timeout, check=True)
    return json.loads(out.stdout)


def test_the_data_is_complete_and_the_formula_car_beats_every_road_car():
    r = js("""
const D = require(S + 'racer-data.js'), Car = require(S + 'racer-career.js');
const drivers = Object.values(FD.DRIVERS), seated = drivers.filter((d) => d.team);
const lap = (spec, track) => { const race = R.newRace({ track, laps: 3, mode: 'circuit', field: [], player: { spec }, rules: { nitro: false } });
  while (race.state !== 'done' && race.t < 400) R.step(race, 1 / 120, null); return Math.min(...race.cars[0].lapTimes.slice(1)); };
const out = {};
for (const tr of ['harbour', 'kerbside']) {
  const phantom = lap(Car.carStats('phantom', { upgrades: { engine: 3, tires: 3, brakes: 3, suspension: 3 }, tune: {} }), tr);
  const best = lap(FD.carSpec({ aero: 92, engine: 92, chassis: 90 }), tr), mid = lap(FD.carSpec({}), tr), worst = lap(FD.carSpec({ aero: 62, engine: 64, chassis: 64 }), tr);
  out[tr] = { phantom, best, mid, worst };
}
console.log(JSON.stringify({ teams: FD.TEAM_IDS.length, drivers: drivers.length, seated: seated.length, perTeam: FD.TEAM_IDS.map((t) => seated.filter((d) => d.team === t).length),
  codes: new Set(drivers.map((d) => d.code)).size, nums: new Set(drivers.map((d) => d.num)).size, colours: FD.TEAM_IDS.every((t) => /^#[0-9a-f]{6}$/i.test(FD.TEAMS[t].color) && /^#[0-9a-f]{6}$/i.test(FD.TEAMS[t].color2)),
  ratings: drivers.every((d) => ['pace', 'racecraft', 'tyre', 'wet'].every((k) => d[k] >= 0 && d[k] <= 100) && d.ratings.pace === d.pace),
  points: FD.POINTS, top: FD.BASE_SPEC.acc / FD.BASE_SPEC.drag * 0.36, out }));""")
    assert r["teams"] == 7 and r["drivers"] == 20 and r["seated"] == 14 and r["perTeam"] == [2] * 7
    assert r["codes"] == 20 and r["nums"] == 20 and r["colours"] and r["ratings"]
    assert r["points"]["race"] == [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] and r["points"]["sprint"] == [8, 7, 6, 5, 4, 3, 2, 1] and r["points"]["fastestLap"] == 1
    assert 340 < r["top"] < 400                                                   # km/h
    for tr, t in r["out"].items():
        assert t["mid"] < t["phantom"] * 0.96, tr                                # clearly quicker than a fully built S-class car
        assert t["best"] < t["mid"] < t["worst"], tr
        assert 0.012 < t["worst"] / t["best"] - 1 < 0.03, tr                     # best to worst team: about 1.5–2.5%


def test_a_new_series_its_calendar_and_a_race_config():
    r = js("""
const st = C.fresh(save), cal = C.calendar();
const q = C.sessionConfig(st, save, 'quali'), sq = fake(st, 'quali', ['varrin', 'okonjo', 'YOU']);
C.applySession(st, save, 'quali', sq, 'q1');
const race = C.sessionConfig(st, save, 'race'), F = race.formula;
const order = [...race.field.map((d) => d.id)]; order.splice(race.playerSlot, 0, 'YOU');
const plans = race.field.map((d) => [d.formula.startTyre, ...d.formula.plan.map((p) => p.tyre)]);
console.log(JSON.stringify({ mate: st.drivers.mate, mateTeam: st.pool[st.drivers.mate].team, budget: st.budget, team: st.team, season: st.season, round: st.round,
  cal: cal.map((c) => [c.round, c.track, c.sprint]), laps: cal[0].laps, mode: race.mode, n: race.field.length + 1, shapes: [...new Set([race.player.shape, ...race.field.map((d) => d.shape)])],
  order: order.slice(0, 3), raceLaps: race.laps, F: { session: F.session, length: F.length, laps: F.laps, rules: F.rules, weather: F.weather, radio: F.radio },
  mateEntry: race.field.filter((d) => d.team === 'you').map((d) => [d.id, d.look.paint, d.look.paint2, d.num]), helmets: new Set(race.field.map((d) => d.look.helmet)).size,
  helmetsOk: [race.player, ...race.field].every((d) => /^#[0-9a-f]{6}$/i.test(d.look.helmet) && ['stripes', 'sweep', 'split', 'arrow'].includes(d.look.pattern)), playerLook: race.player.look, playerF: race.player.formula,
  twoCompounds: F.rules.mustTwoCompounds ? plans.every((p) => new Set(p.filter((t) => FD.DRY_TYRES.includes(t))).size >= 2) : null, varied: new Set(plans.map((p) => p.join())).size,
  skills: race.field.map((d) => d.skill), specs: new Set(race.field.map((d) => d.spec.acc)).size, entry: Object.keys(race.field[0]).sort(), qSlot: q.playerSlot, qLaps: q.laps,
  sprintCfg: C.sessionConfig(st, save, 'sprint').error, wk: C.weekend(st) }));""")
    assert r["mate"] == "calloway" and r["mateTeam"] == "you" and r["budget"] == 320000
    assert r["team"] == {"name": "Okafor Motors", "color": "#e9c44a", "color2": "#14100a"} and r["season"] == 1 and r["round"] == 1
    assert r["cal"] == [[n, f"gp-{n}", n in (3, 6)] for n in range(1, 9)]
    assert r["laps"]["short"] >= 3 and r["laps"]["medium"] >= r["laps"]["short"] and r["laps"]["long"] > r["laps"]["medium"]
    assert r["mode"] == "formula" and r["n"] == 16 and r["shapes"] == ["formula"]
    assert r["order"] == ["varrin", "okonjo", "YOU"]                              # the grid comes from qualifying
    assert r["F"]["session"] == "race" and r["F"]["length"] == "medium" and r["F"]["laps"] == r["raceLaps"] and r["F"]["radio"] is True
    assert set(r["F"]["rules"]) >= {"tyres", "boost", "ers", "safetyCar", "flags", "penalties", "damage", "mustTwoCompounds"}
    assert r["F"]["weather"]["start"] in ("dry", "rain")
    assert r["mateEntry"] == [["calloway", "#e9c44a", "#14100a", 33]]
    assert r["helmets"] == 15 and r["helmetsOk"]                                 # every driver has their own helmet
    assert r["playerLook"]["paint"] == "#e9c44a" and r["playerLook"]["number"] == 7
    assert set(r["playerF"]) >= {"team", "startTyre", "plan", "setup", "ratings", "reliability", "orders"}
    assert r["twoCompounds"] in (True, None) and r["varied"] >= 3
    assert all(0.9 <= s <= 1.0 for s in r["skills"]) and r["specs"] >= 6
    assert {"id", "code", "name", "color", "num", "skill", "personality", "spec", "shape", "look", "team", "formula"} <= set(r["entry"])
    assert 0 <= r["qSlot"] < 16 and r["qLaps"] >= 1
    assert r["sprintCfg"] == "This isn't a sprint weekend."
    assert r["wk"]["sessions"] == ["practice", "quali", "race"] and r["wk"]["done"] == {"quali": True} and r["wk"]["next"] == "practice"


def test_points_prize_money_sponsors_salaries_and_duplicates():
    r = js("""
const st = C.fresh(save), mate = st.drivers.mate;
const offers = C.sponsorOffers(st).map((s) => s.id);
const rich = C.signSponsor(st, 'obsidian'), signed = [C.signSponsor(st, 'larkspur').ok, C.signSponsor(st, 'driftwood').ok], third = C.signSponsor(st, 'marigold');
st.sponsors.splice(1, 1); const quay = C.signSponsor(st, 'tallow');   // beat the team just ahead
const b0 = st.budget;
const r1 = play(st, 'race', ['YOU', 'varrin', mate, 'marrow'], { fastest: 'YOU' });
const again = C.applySession(st, save, 'race', fake(st, 'race', ['YOU']), 'race-' + rid);
const P1 = { ...st.points.drivers }, T1 = { ...st.points.teams }, budget1 = st.budget;
play(st, 'practice', []); play(st, 'quali', []);                          // round 2: no points
const r2 = play(st, 'race', ['varrin', 'okonjo'], { fastest: 'quill', dnf: ['YOU', mate, 'quill'] });   // fastest lap by a car that retired: no point
play(st, 'quali', ['YOU']);
const s3 = play(st, 'sprint', ['okonjo', 'YOU', mate]), sprint2 = play(st, 'sprint', ['YOU']);
const r3 = play(st, 'race', ['YOU', mate]);
console.log(JSON.stringify({ offers, signed, third: third.error, rich: rich.error, quay: quay.ok, quayTarget: st.sponsors[1].goal.target,
  r1: { points: r1.points, team: r1.teamPoints, money: r1.money, fl: r1.fastestLap, done: r1.roundDone, sponsors: r1.sponsors }, again, P1, T1, b0, budget1,
  r2: { points: r2.points, money: r2.money, fl: r2.fastestLap || null, sponsors: r2.sponsors }, s3: { points: s3.points, team: s3.teamPoints }, sprint2: sprint2.duplicate,
  r3: r3.points, round: st.round, stats: st.stats.YOU, results: st.results.map((x) => [x.round, x.place, x.scored]),
  table: C.standings(st).drivers.slice(0, 3).map((d) => [d.id, d.points]), teams: C.standings(st).teams.slice(0, 2).map((t) => [t.id, t.points]) }));""")
    assert "larkspur" in r["offers"] and "obsidian" not in r["offers"]            # a new team gets the small sponsors
    assert r["signed"] == [True, True] and r["third"] == "2 sponsors at a time." and "better-placed" in r["rich"]
    assert r["quay"] and r["quayTarget"] in ("pellan", "brightwater", "ostara", "tinplate", "kestrel", "halden", "valcrest")
    r1 = r["r1"]
    assert r1["points"] == 26 and r1["team"] == 26 + 15 and r1["fl"] == "YOU" and r1["done"]     # win + fastest lap; teammate P3
    assert r["P1"]["YOU"] == 26 and r["P1"]["varrin"] == 18 and r["T1"]["you"] == 41 and r["T1"]["valcrest"] == 18 + 12
    larkspur, quay = 12000 + 4000, 10000 + 4000                                   # both goals met
    assert r1["sponsors"] == [{"id": "larkspur", "met": True, "pay": larkspur}, {"id": "tallow", "met": True, "pay": quay}]
    assert r1["money"] == 41 * 900 + larkspur + quay - 25600 // 8 - 12000 and r["budget1"] - r["b0"] == r1["money"]   # prize, sponsors, wages, running costs
    assert r["again"]["duplicate"] is True and r["again"]["points"] == 0
    r2 = r["r2"]
    assert r2["points"] == 0 and r2["fl"] is None and r2["sponsors"] == [{"id": "larkspur", "met": False, "pay": 12000 - 3000}, {"id": "tallow", "met": False, "pay": 10000 - 2000}]
    assert r["s3"] == {"points": 7, "team": 13} and r["sprint2"] is True            # sprint P2 and P3
    assert r["r3"] == 26 and r["round"] == 4
    assert r["stats"]["wins"] == 2 and r["stats"]["dnfs"] == 1 and r["results"] == [[1, 1, 26], [2, 14, 0], [3, 1, 26]]   # three retirements classify last (YOU first of them)
    assert r["table"][0] == ["YOU", 26 + 7 + 26] and r["teams"][0][0] == "you"


def test_development_arrives_rounds_later_under_the_budget_cap():
    r = js("""
const st = C.fresh(save); st.budget = 2e6;
const a0 = st.car.aero.perf, cost0 = C.projectCost(st, 'aero');
const p1 = C.startProject(st, 'aero'), busy = C.startProject(st, 'aero').error, eng = C.startProject(st, 'engine');
const spec0 = C.teamSpec(st, 'you').grip;
play(st, 'race', ['YOU']);
const a1 = st.car.aero.perf, e1 = st.car.engine.perf, spec1 = C.teamSpec(st, 'you').grip;
const p2 = C.startProject(st, 'aero'), p3 = C.startProject(st, 'aero');    // level 2 (1 round), level 3 (2 rounds) after it arrives
play(st, 'race', ['YOU']); const a2 = st.car.aero.perf; const p3b = C.startProject(st, 'aero');
play(st, 'race', ['YOU']); const a3 = st.car.aero.perf; play(st, 'race', ['YOU']); const a4 = st.car.aero.perf;
const levels = FD.AREAS.map((k) => st.car[k].level), spent = st.cap.spent;
for (const k of ['chassis', 'reliability', 'engine']) for (let i = 0; i < 5; i++) { const x = C.startProject(st, k); if (!x.ok) break; play(st, 'race', ['YOU']); if (st.seasonOver) break; }
const cap = C.startProject(st, 'chassis');
const poor = C.fresh(save); poor.budget = 1000; const broke = C.startProject(poor, 'aero').error;
const rich0 = FD.TEAMS.valcrest.perf, poor0 = FD.TEAMS.tinplate.perf, sum = (p) => p.aero + p.engine + p.chassis + p.reliability;
console.log(JSON.stringify({ a0, cost0, p1, busy, eng: eng.ok, a1, e1, grew: spec1 > spec0, p2: p2.ok, p3: p3.error, a2, p3b: p3b.ok, a3, a4, levels, spent, cap: cap.error || cap.ok, capSpent: st.cap.spent, broke,
  richGain: sum(st.rivals.valcrest) - sum(rich0), poorGain: sum(st.rivals.tinplate) - sum(poor0) }));""")
    assert r["cost0"] == 30000 and r["p1"]["ok"] and r["p1"]["arrive"] == 2 and "already under way" in r["busy"] and r["eng"]
    assert r["a1"] == r["a0"] + 3 and r["e1"] == 78.88 and r["grew"]                 # both arrive after the round-1 race
    assert r["p2"] and r["p3"] and r["a2"] == r["a1"] + 3 and r["p3b"]
    assert r["a3"] == r["a2"] and r["a4"] > r["a3"]                              # level 3 takes two rounds
    assert r["spent"] <= 360000 and r["capSpent"] <= 360000
    assert r["cap"] is True or "budget cap" in r["cap"] or "season is over" in r["cap"]
    assert r["broke"].startswith("You need")
    assert r["richGain"] > r["poorGain"] > 0                                     # richer teams develop faster


def test_the_driver_market_hire_buyout_and_release():
    r = js("""
const st = C.fresh(save); const mate = st.drivers.mate;
const m = C.market(st), free = m.filter((d) => d.team === 'free'), seated = m.filter((d) => d.team !== 'free');
const taken = C.hire(st, 'ostrov', 'mate');                               // the old teammate moves to reserve
const full = C.hire(st, 'navarre', 'mate').error;
const rel = C.release(st, 'reserve'); const back = st.pool[mate].team;
const b0 = st.budget; st.budget = 1e6;
const fee = C.market(st).find((d) => d.id === 'achterberg').fee, rel2 = C.release(st, 'mate');
const buy = C.hire(st, 'achterberg', 'mate'), kestrel = Object.keys(st.pool).filter((id) => st.pool[id].team === 'kestrel');
const cfg = C.sessionConfig(st, save, 'race'), entry = cfg.field.find((d) => d.id === 'achterberg');
const noone = C.release(st, 'reserve').error;
st.budget = 0; const cant = C.hire(st, 'navarre', 'reserve').error;
console.log(JSON.stringify({ n: m.length, free: free.length, seated: seated.length, keys: Object.keys(m[0]).sort(), fees: seated.every((d) => d.fee > 0), freeFee: free.every((d) => d.fee === 0),
  taken, drivers0: { mate: st.drivers.mate }, full, rel, back, fee, rel2: rel2.ok, buy, kestrel, entry: entry && [entry.team, entry.look.paint, entry.spec.acc === C.teamSpec(st, 'you').acc], noone, cant }));""")
    assert r["n"] == 19 and r["free"] == 5 and r["seated"] == 14 and r["fees"] and r["freeFee"]
    assert {"id", "name", "ratings", "salary", "team", "fee", "age"} <= set(r["keys"])
    assert r["taken"]["ok"] and r["taken"]["notes"][0].endswith("moves to reserve.")
    assert r["full"] == "Release your teammate first."
    assert r["rel"]["ok"] and r["rel"]["cost"] > 0 and r["back"] is None
    assert r["fee"] > 0 and r["rel2"] and r["buy"]["ok"] and r["buy"]["fee"] == r["fee"]
    assert len(r["kestrel"]) == 2 and "achterberg" not in r["kestrel"]          # Kestrel fills the seat from the market
    assert r["entry"] == ["you", "#e9c44a", True]
    assert r["noone"] == "Nobody to release." and r["cant"].startswith("You need")


def test_orders_plans_setups_and_practice_feedback():
    r = js("""
const st = C.fresh(save);
const o1 = C.setOrders(st, 'support'), o2 = C.setOrders(st, 'nonsense').ok, o3 = C.setOrders(st, 'letby').orders;
const p = C.setPlan(st, 'mate', { startTyre: 'soft', plan: [{ lap: 4, tyre: 'hard' }, { lap: 99, tyre: 'medium' }, { lap: 2, tyre: 'banana' }] });
const py = C.setPlan(st, 'you', { startTyre: 'hard', plan: [{ lap: 5, tyre: 'medium' }] }), bad = C.setPlan(st, 'boss', {}).ok;
const track = C.calendar()[0].track, su = C.setSetup(st, track, { wing: 9, gear: -1, brake: 'x', ride: 0 });
const cfg = C.sessionConfig(st, save, 'race'), mateE = cfg.field.find((d) => d.team === 'you');
const prac = play(st, 'practice', ['YOU']);
C.setSetup(st, track, FD.idealSetup(track, R.TRACKS[track].gp.character)); const spot = C.setupFeedback(st, track);
console.log(JSON.stringify({ o1, o2, o3, p, py: py.ok, bad, su, mateOrders: mateE.formula.orders, mateStart: mateE.formula.startTyre, matePlan: mateE.formula.plan, me: [cfg.player.formula.startTyre, cfg.player.formula.plan, cfg.player.formula.setup],
  prac: prac.notes, fb: prac.feedback, spot, score: C.setupScore(st, track) }));""")
    assert r["o1"] == {"ok": True, "orders": "support"} and r["o2"] is False and r["o3"] == "support"
    assert r["p"]["plan"] == {"startTyre": "soft", "plan": [{"lap": 4, "tyre": "hard"}, {"lap": 99, "tyre": "medium"}]}
    assert r["py"] and r["bad"] is False
    assert r["su"]["setup"] == {"wing": 2, "gear": -1, "brake": 0, "ride": 0}
    assert r["mateOrders"] == "letby" and r["mateStart"] == "soft"                # what the race rules read
    assert r["matePlan"][0] == {"lap": 4, "tyre": "hard"} and all(s["lap"] < 99 for s in r["matePlan"])
    assert r["me"][0] == "hard" and r["me"][1] == [{"lap": 5, "tyre": "medium"}] and r["me"][2] == r["su"]["setup"]
    assert r["prac"][0].startswith("Practice: best lap") and len(r["fb"]) >= 1 and all(f.startswith("Engineer:") for f in r["fb"])
    assert r["spot"] == ["Engineer: the balance is spot on. Keep this setup."] and r["score"] == 1


def test_two_whole_seasons_with_the_winter_between():
    r = js("""
const st = C.fresh(save); let n = 0, seasons = [];
for (let s = 1; s <= 2; s++) {
  C.signSponsor(st, 'larkspur');
  while (!st.seasonOver) for (const ses of C.sessionsOf(st.round)) { const sum = C.simulate(st, save, ses); C.applySession(st, save, ses, sum, 'sim-' + (++n)); }
  const early = C.sessionConfig(st, save, 'race').error, after = C.applySession(st, save, 'race', C.simulate(st, save, 'race', 5), 'late').error;
  const S = C.standings(st), b = st.budget, e = C.endSeason(st);
  seasons.push({ early, after, top: S.drivers[0].points, sumTeams: S.teams.reduce((a, t) => a + t.points, 0), sumDrivers: S.drivers.reduce((a, d) => a + d.points, 0),
    prize: e.prize, paid: st.budget - b, champ: e.champion.name, hist: st.history.length, season: st.season, round: st.round, pts: Object.keys(st.points.drivers).length, sponsors: st.sponsors.length,
    seats: FD.TEAM_IDS.map((t) => Object.values(st.pool).filter((d) => d.team === t).length), pool: Object.keys(st.pool).length, moves: e.moves.length, notes: e.notes.slice(0, 2) });
}
const twice = C.endSeason(st).error;
console.log(JSON.stringify({ seasons, twice, ages: st.pool.calloway ? st.pool.calloway.age : null, mate: st.drivers.mate }));""")
    for i, s in enumerate(r["seasons"]):
        assert s["early"] == "The season is over. Start the next one." and s["after"] == "The season is over."
        assert s["sumTeams"] == s["sumDrivers"] > 8 * (25 + 18 + 15) and s["top"] > 0
        assert s["prize"] > 0 and s["paid"] == s["prize"] and s["hist"] == i + 1 and s["season"] == i + 2 and s["round"] == 1
        assert s["pts"] == 0 and s["sponsors"] == 0 and s["seats"] == [2] * 7 and s["pool"] >= 22
        assert "drivers' champion" in s["notes"][0]
    assert r["twice"].startswith("The season isn't over") and r["ages"] == 22


def test_validate_round_trips_repairs_garbage_and_lives_in_the_main_save():
    r = js("""
const Car = require(S + 'racer-career.js');
const st = C.fresh(save); C.signSponsor(st, 'larkspur'); st.budget = 1e6; C.startProject(st, 'aero'); C.setPlan(st, 'you', { startTyre: 'soft', plan: [{ lap: 3, tyre: 'hard' }] });
play(st, 'practice', []); play(st, 'quali', ['YOU']); C.setSetup(st, 'gp-1', { wing: 1, gear: 0, brake: 0, ride: 0 });
const json = JSON.parse(JSON.stringify(st)), back = C.validate(json), same = JSON.stringify(back) === JSON.stringify(st);
const garbage = [null, 7, 'x', [], {}, { v: 2 }, { v: 1 }, { v: 1, round: 99, budget: 'lots', season: -4, car: { aero: { perf: 1e9, level: 77 } }, sponsors: [{ id: 'nope' }, 5], pool: 3, weekend: [], projects: [{ area: 'aero', left: 99 }, { area: 'aero' }], orders: 'x', setups: { 'gp-1': { wing: 50 } }, drivers: { mate: 'nobody' }, extra: 1 }];
const fixed = garbage.map((g) => { const v = C.validate(g); return v && { round: v.round, over: v.seasonOver, season: v.season, budget: v.budget, aero: v.car.aero, sponsors: v.sponsors.length, projects: v.projects, orders: v.orders, wing: v.setups['gp-1'] && v.setups['gp-1'].wing, extra: 'extra' in v, seats: FD.TEAM_IDS.every((t) => Object.values(v.pool).filter((d) => d.team === t).length === 2) }; });
const bad = JSON.parse(JSON.stringify(st)); bad.pool.varrin.pace = 900; bad.points.drivers.ghost = 10; bad.drivers.mate = 'varrin'; delete bad.pool.okonjo;
const fixedPool = C.validate(bad);
const main = Car.fresh(); main.formula = json; const loaded = Car.validate(JSON.parse(JSON.stringify(main))).save.formula;
const mainNull = Car.validate(JSON.parse(JSON.stringify(Car.fresh()))).save.formula;
console.log(JSON.stringify({ same, fixed, varrin: fixedPool.pool.varrin.pace, ghost: 'ghost' in fixedPool.points.drivers, mate: fixedPool.drivers.mate, valcrest: Object.values(fixedPool.pool).filter((d) => d.team === 'valcrest').length,
  loadedSame: JSON.stringify(loaded) === JSON.stringify(st), mainNull }));""")
    assert r["same"] is True
    assert r["fixed"][:6] == [None] * 6
    assert r["fixed"][6]["round"] == 1 and r["fixed"][6]["seats"]
    g = r["fixed"][7]
    assert g["round"] == 9 and g["over"] is True and g["season"] == 1 and g["budget"] == 320000 and g["aero"] == {"level": 5, "perf": 100}
    assert g["sponsors"] == 0 and len(g["projects"]) == 1 and g["projects"][0]["left"] == 5 and g["orders"] == "free" and g["wing"] == 2 and g["extra"] is False and g["seats"]
    assert r["varrin"] == 100 and r["ghost"] is False and r["mate"] == "varrin" and r["valcrest"] == 2
    assert r["loadedSame"] is True and r["mainNull"] is None


def test_a_real_short_race_weekend_with_the_race_rules():
    r = js("""
const KF = require(S + 'racer-formula.js');
const st = C.fresh(save); C.setLength(st, 'short'); const out = {};
for (const s of ['quali', 'race']) {
  const cfg = C.sessionConfig(st, save, s), race = R.newRace(cfg);
  let k = 0; while (race.state !== 'done' && k < 120 * 900) { R.step(race, 1 / 120, null); k++; }
  const sum = R.summary(race), res = C.applySession(st, save, s, sum, 'real-' + s);
  out[s] = { cars: race.cars.length, done: race.state === 'done', laps: race.laps, order: sum.formula.order.length, grid: sum.formula.grid ? sum.formula.grid.length : 0, ok: res.ok, place: res.place,
    slot: cfg.playerSlot, firstId: race.cars.find((c) => !c.ai).id };
}
const S2 = C.standings(st);
console.log(JSON.stringify({ hooks: !!R.HOOKS.formula, out, round: st.round, total: S2.drivers.reduce((a, d) => a + d.points, 0), grid: st.results[0].grid.length }));""", timeout=400)
    assert r["hooks"]
    q, race = r["out"]["quali"], r["out"]["race"]
    assert q["cars"] == 16 and q["done"] and q["grid"] == 16 and q["ok"]
    assert race["cars"] >= 16 and race["done"] and race["order"] == 16 and race["ok"] and 1 <= race["place"] <= 16
    assert race["slot"] == q["place"] - 1 and race["firstId"] == "YOU"           # you start where you qualified
    assert r["round"] == 2 and r["total"] in (101, 102) and r["grid"] == 16      # race points (+1 fastest lap if in the top ten)
