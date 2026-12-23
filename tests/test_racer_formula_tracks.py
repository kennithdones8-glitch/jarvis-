"""Kerbside Grand Prix Series circuits (racer-formula-tracks.js): eight original, full-size circuits gp-1 … gp-8 join
JarvisRacer.TRACKS with a `gp` block. Each is drawn as a polygon of straights with true arcs at the corners, fits the
world, never runs closer than a road width plus a margin to itself, has a main straight long enough for a 16-car grid
and a pit lane, puts the pit lane and boost zones on straight road (boost on the longest straights), splits the lap
into thirds, numbers and names its corners where the road really turns, scales laps per race length to about 4 / 8 /
15 minutes, and is raceable: 16 formula cars finish three laps with nobody stuck, on three seeds."""

import json
import shutil
import subprocess

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")

PRE = (f"const R = require({json.dumps(str(STATIC / 'racer.js'))}), F = require({json.dumps(str(STATIC / 'racer-formula-tracks.js'))}),"
       f" FD = require({json.dumps(str(STATIC / 'racer-formula-data.js'))});\n"
       "const SPEC = FD.carSpec({});\n"
       "const ix = (t, f) => Math.round(f * t.N) % t.N;\n"
       # runs of road with curvature below thr, longest first: { a, b (indexes, may wrap), n }
       "const straights = (t, thr) => { const N = t.N, out = []; let s = -1; const s0 = t.K.findIndex((k) => k >= thr);\n"
       "  for (let m = 0; m <= N; m++) { const i = (s0 + m) % N, ok = m < N && t.K[i] < thr; if (ok && s < 0) s = s0 + m;\n"
       "    if (!ok && s >= 0) { out.push({ a: s % N, b: (s0 + m - 1) % N, n: s0 + m - s }); s = -1; } } return out.sort((x, y) => y.n - x.n); };\n"
       "const within = (x, i) => (x.a <= x.b ? i >= x.a && i <= x.b : i >= x.a || i <= x.b);\n")


def js(code: str, timeout=300):
    if not NODE:
        pytest.skip("node not installed")
    out = subprocess.run([NODE, "-e", PRE + code], capture_output=True, text=True, timeout=timeout, check=True)
    return json.loads(out.stdout)


def test_eight_full_size_circuits_with_their_details():
    r = js("console.log(JSON.stringify({ keys: F.KEYS, info: F.KEYS.map(F.info), ctrl: F.KEYS.map((k) => R.TRACKS[k].ctrl),"
           " bad: F.KEYS.map((k) => F.build(F.DEFS[k]).bad), N: F.KEYS.map((k) => R.track(k).N), missing: F.info('kerbside') }));")
    assert r["keys"] == [f"gp-{n}" for n in range(1, 9)]
    assert r["missing"] is None
    names, places = set(), set()
    for n, (i, ctrl, bad, N) in enumerate(zip(r["info"], r["ctrl"], r["bad"], r["N"])):
        assert i["round"] == n + 1 and i["name"] and len(i["blurb"]) > 30
        assert i["decor"] in ("park", "water", "rock")
        assert i["character"] in ("fast", "technical", "street", "mixed")
        assert 0 <= i["rain"] <= 0.6 and i["pitSide"] in (1, -1) and 1 <= len(i["boost"]) <= 3
        assert bad == [], (i["key"], bad)                                    # every rounded corner fits its straights
        assert all(0 <= x <= 11500 and 0 <= y <= 8500 for x, y in ctrl)
        assert 40000 <= N * 12 <= 60000 and abs(i["length"] - N * 12) < 300   # a real 4–6 km lap
        c = i["corners"]
        assert len(c) >= 12 and [x["n"] for x in c] == list(range(1, len(c) + 1)), i["key"]
        assert all(x["name"] for x in c) and all(0 < a["at"] < b["at"] < 1 for a, b in zip(c, c[1:]))
        names.add(i["name"]); places.add(i["place"])
    assert len(names) == 8 and len(places) == 8
    chars = [i["character"] for i in r["info"]]
    assert all(chars.count(c) == 2 for c in ("fast", "technical", "street", "mixed"))


def test_road_never_runs_close_to_itself_and_the_grid_fits():
    r = js("""
const out = F.KEYS.map((k) => {
  const t = R.track(k), P = t.P, N = t.N, G = 400, cell = new Map(); let minD = 1e9;
  P.forEach((p, i) => { const key = Math.floor(p[0] / G) + "," + Math.floor(p[1] / G); (cell.get(key) || cell.set(key, []).get(key)).push(i); });
  // non-adjacent: more than 30 points (360 units) apart along the road
  P.forEach((p, i) => { const cx = Math.floor(p[0] / G), cy = Math.floor(p[1] / G);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of cell.get((cx + dx) + "," + (cy + dy)) || []) {
      if (Math.min(Math.abs(i - j), N - Math.abs(i - j)) < 30) continue; minD = Math.min(minD, Math.hypot(p[0] - P[j][0], p[1] - P[j][1])); } });
  const sl = t.slots(16); let turn = 0;
  for (let i = sl[15].i - 3; i <= N; i++) turn = Math.max(turn, Math.abs(R.wrapA(t.ANG[i % N] - t.ANG[0])));
  return { k, minD, turn, minR: 1 / Math.max(...t.K) };
});
console.log(JSON.stringify(out));""")
    for t in r:
        assert t["minD"] >= 150 + 60, t
        assert t["turn"] < 0.02, t                         # the whole 16-car grid sits on one straight
        assert t["minR"] > 120, t                          # no kinks or cusps in the spline


def test_pit_lane_boost_zones_sectors_and_corners_sit_where_they_should():
    r = js("""
const out = F.KEYS.map((k) => {
  const t = R.track(k), g = F.info(k), N = t.N, K = (f) => t.K[ix(t, f)];
  const run = (a, b) => { let m = 0; for (let i = ix(t, a); ; i = (i + 1) % N) { m = Math.max(m, t.K[i]); if (i === ix(t, b)) break; } return m; };
  const st = straights(t, 0.0006), rank = (f) => st.findIndex((x) => within(x, ix(t, f)));
  const len = (a, b) => ((ix(t, b) - ix(t, a) + N) % N) * 12;
  const corners = g.corners.map((c) => { let m = 0; for (let d = -15; d <= 15; d++) m = Math.max(m, t.K[(ix(t, c.at) + d + N) % N]); return m; });
  return { k, g, pit: run(g.pitIn, g.pitOut), pitLen: len(g.pitIn, g.pitOut), boxIn: len(g.pitIn, g.boxes) < len(g.pitIn, g.pitOut),
    zones: g.boost.map((z) => ({ k: run(z.from, z.to), rank: rank(z.from), same: rank(z.from) === rank(z.to), len: len(z.from, z.to),
      detectIn: g.boost.some((o) => o !== z && within({ a: ix(t, o.from), b: ix(t, o.to) }, ix(t, z.detect))) })), corners };
});
console.log(JSON.stringify(out));""")
    for t in r:
        g = t["g"]
        assert g["pitIn"] > 0.9 and g["pitOut"] < 0.1 and t["boxIn"], t["k"]
        assert t["pit"] < 0.0004 and 2000 <= t["pitLen"] <= 5500, t["k"]   # the whole pit lane runs beside straight road
        s1, s2 = g["sectors"]
        assert 0.28 < s1 < 0.39 and 0.61 < s2 < 0.72, t["k"]
        for z, zg in zip(t["zones"], g["boost"]):
            assert 0 <= zg["from"] < zg["to"] < 1 and z["len"] >= 1500, (t["k"], zg)
            assert z["same"] and z["k"] < 0.001 and 0 <= z["rank"] <= 3 and not z["detectIn"], (t["k"], z)
        assert any(zg["from"] > 0.9 or zg["from"] < 0.02 for zg in g["boost"]), t["k"]   # always one on the main straight
        assert all(c > 1 / 4000 for c in t["corners"]), t["k"]                           # every numbered corner turns


def test_lap_times_and_race_lengths():
    r = js("""
const out = F.KEYS.map((k) => {
  const r = R.newRace({ track: k, mode: "circuit", laps: 3, seed: 3, rules: { nitro: false }, field: [{ id: "ai", code: "AI", name: "AI", color: "#fff", spec: SPEC, skill: 1 }], playerSlot: 1 });
  const me = r.cars[0]; me.out = true; me.x = r.trk.OX + 25; me.y = r.trk.OY + 25; let t = 0; const ai = r.cars[1];
  while (!ai.done && t < 400) { R.step(r, 1 / 120, null); t += 1 / 120; }
  return { k, laps: ai.lapTimes, g: F.info(k).laps };
});
console.log(JSON.stringify(out));""")
    for t in r:
        assert len(t["laps"]) == 3 and all(52 <= x <= 80 for x in t["laps"]), t      # pure pace, no tyres or traffic
        race_lap = t["laps"][2] * 1.2                                                  # race pace is about 20% slower
        for length, minutes in (("short", 4), ("medium", 8), ("long", 15)):
            laps = t["g"][length]
            assert laps >= 3 and abs(laps * race_lap - minutes * 60) <= race_lap * 0.6 + (race_lap * 3 if laps == 3 else 0), (t["k"], length)


RACE = """
const K = require(%s);
const PERS = ["balanced", "aggressive", "technical", "defensive", "opportunistic"], seed = %d, out = [];
for (const k of F.KEYS) {
  const field = [...Array(15).keys()].map((n) => ({ id: "A" + n, code: "A" + n, name: "D" + n, skill: 0.93 + (n %% 5) * 0.012, personality: PERS[n %% 5], spec: SPEC,
    formula: { team: "T" + (1 + Math.floor((n + 1) / 2)), startTyre: n %% 3 ? "medium" : "soft" } }));
  const r = R.newRace({ track: k, mode: "formula", seed, laps: 3, field, player: { spec: SPEC, formula: { team: "you" } }, playerSlot: 15,
    formula: { session: "race", length: "short", laps: 3 } });
  const me = r.cars[0]; me.out = true; me.parked = true; me.x = r.trk.OX + 25; me.y = r.trk.OY + 25;
  let t = 0, recov = 0, resets = 0, stuck = 0, sc = 0; const was = {}, ai = r.cars.slice(1);
  while (ai.some((c) => !c.done && !(c.f && c.f.dnf)) && t < 900) {
    R.step(r, 1 / 120, null); t += 1 / 120;
    for (const c of ai) { stuck = Math.max(stuck, c.stuckT || 0); if (c.recoverT > 0 && !was[c.id]) recov++; was[c.id] = c.recoverT > 0; }
    for (const e of r.events.splice(0)) { if (e.type === "reset") resets++; if (e.type === "sc" && e.state && e.state !== "none" && e.state !== "in") sc++; }
  }
  out.push({ k, seed, sc, done: ai.filter((c) => c.done).length, dnf: ai.filter((c) => c.f && c.f.dnf).length, t, recov, resets, stuck,
    best: Math.min(...ai.flatMap((c) => c.lapTimes.slice(1))) });
}
console.log(JSON.stringify(out));"""


def test_sixteen_formula_cars_finish_three_laps_on_every_circuit():
    if not NODE:
        pytest.skip("node not installed")
    procs = [subprocess.Popen([NODE, "-e", PRE + RACE % (json.dumps(str(STATIC / "racer-formula.js")), seed)], stdout=subprocess.PIPE, text=True)
             for seed in (5, 11, 23)]
    rows = []
    for p in procs:
        out, _ = p.communicate(timeout=900)
        assert p.returncode == 0
        rows += json.loads(out)
    for t in rows:
        assert t["done"] + t["dnf"] == 15 and t["dnf"] <= 2, t             # a rare reliability failure is part of the rules
        assert t["recov"] == 0 and t["resets"] == 0 and t["stuck"] < 1, t
        assert t["t"] < 900, t
        if not t["sc"]:
            assert 55 <= t["best"] <= 90, t                                 # race laps of about 60–90 s (a safety car slows them all)
    assert sum(1 for t in rows if not t["sc"]) >= 6
