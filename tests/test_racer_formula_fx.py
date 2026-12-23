"""Kerbside Grand Prix — Grand Prix Series effects (racer-formula-fx.js): update() and draw() run without errors in
both layers in every condition (dry, rain, night, each quality level, reduced motion, boost / ERS / pit states, the
finish, the podium, the safety car), the particle pool, the marbles and the lock-up marks stay within their caps, the
rain makes rooster-tail spray, kerbs make sparks, worn tyres lock up, a pit stop makes puffs, the leader finishing
sets off fireworks, and nothing at all happens when the race isn't a Grand Prix race."""

import json
import shutil
import subprocess

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")


def js(code: str, timeout=240):
    if not NODE:
        pytest.skip("node not installed")
    pre = (f"const R = require({json.dumps(str(STATIC / 'racer.js'))});\n"
           f"const FX = require({json.dumps(str(STATIC / 'racer-formula-fx.js'))});\n"
           # a stand-in 2D context: every method is a no-op that counts its calls; createRadialGradient & co. return
           # something with addColorStop; getTransform returns an identity matrix
           "const calls = {};\n"
           "const mkCtx = () => { const target = { canvas: { width: 1280, height: 800 }, globalAlpha: 1, globalCompositeOperation: 'source-over' };\n"
           "  return new Proxy(target, { get(t, k) { if (k in t) return t[k];\n"
           "    if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });\n"
           "    return (...a) => { calls[k] = (calls[k] || 0) + 1; if (/Gradient|Pattern/.test(k)) return { addColorStop() {} }; }; },\n"
           "    set(t, k, v) { if (k === 'globalAlpha' && !(v >= 0 && v <= 1)) throw new Error('bad alpha ' + v); t[k] = v; return true; } }); };\n"
           "const field = Array.from({ length: 15 }, (_, i) => ({ id: 'c' + i, code: 'C' + i, color: '#888', shape: 'formula', num: i + 2 }));\n"
           "const Q = { low: { level: 0, particles: 110 }, medium: { level: 1, particles: 300 }, high: { level: 2, particles: 640 } };\n"
           "const shared = []; const K = { smoke: 1, dust: 2, spark: 3, spray: 4, confetti: 5, flame: 6, splash: 7 };\n"
           "const emit = (...a) => shared.push(a);\n"
           "const frame = (r, G, dt = 1 / 60) => { for (let k = 0; k < 2; k++) R.step(r, 1 / 120, null);\n"
           "  FX.update(dt, r, { emit, K, G }); const me = r.cars[0], ctx = mkCtx();\n"
           "  for (const layer of ['ground', 'above']) FX.draw(ctx, r, { layer, time: r.simT, night: r.tod === 'night', dusk: false, tod: r.tod, q: G.q, cx: me.x, cy: me.y, radius: 1400, G, z: 1 }); };\n"
           "const race = (o = {}) => { FX._reset(); const r = R.newRace({ track: 'gp-1', mode: 'formula', laps: 3, field, seed: 3, ...o });\n"
           "  for (const c of r.cars) { c.ai = true; c.f = { tyre: 'medium', wear: 0, pit: { state: 'none' } }; } return r; };\n")
    out = subprocess.run([NODE, "-e", pre + code], capture_output=True, text=True, timeout=timeout, check=True)
    return json.loads(out.stdout)


def test_every_condition_runs_and_stays_capped():
    r = js("""
const res = [];
for (const q of ['low', 'medium', 'high']) for (const weather of ['dry', 'rain']) for (const time of ['day', 'night']) for (const reduce of [false, true]) {
  const G = { q: Q[q], reduce, mode: 'race' }, rr = race({ weather, time });
  let maxN = 0, maxM = 0, maxK = 0;
  for (let i = 0; i < 60 * 25; i++) {
    if (i === 600) for (const c of rr.cars) { c.f.boostOn = true; c.f.deploying = true; c.f.wear = 1; }
    if (i === 700) rr.cars[2].f.pit.state = 'stopped';
    if (i === 760) rr.cars[2].f.pit.state = 'out';
    if (i === 900) { rr.cars[5].done = true; rr.cars[5].finish = rr.t; }
    if (i === 950) rr.f = { sc: { state: 'sc' } };
    frame(rr, G);
    const s = FX._stats(); maxN = Math.max(maxN, s.n); maxM = Math.max(maxM, s.marbles); maxK = Math.max(maxK, s.marks);
  }
  const s = FX._stats();
  res.push({ q, weather, time, reduce, maxN, cap: s.cap, maxM, mCap: s.marbleCap, maxK, kCap: s.markCap, finished: s.finished, emitted: s.emitted });
}
// the podium (update isn't called there; draw keeps the pool moving and launches fireworks)
const rr = race({ time: 'night' }); const G = { q: Q.high, reduce: false, mode: 'race' }; frame(rr, G);
G.mode = 'podium'; G.podium = [{ c: rr.cars[0], st: { x: 0, y: 0 } }]; rr.trk.podium = rr.trk.podium || { x: 100, y: 100, a: 0 };
const t0 = Date.now(); let fw = 0; while (Date.now() - t0 < 1500) { const ctx = mkCtx(); FX.draw(ctx, rr, { layer: 'above', q: G.q, G, night: true, cx: 0, cy: 0, radius: 2000 }); fw = Math.max(fw, FX._stats().kinds[6] || 0); }
console.log(JSON.stringify({ res, calls, fw }));""", timeout=600)
    assert len(r["res"]) == 24
    for row in r["res"]:
        assert row["maxN"] <= row["cap"] <= 640, row
        assert row["maxM"] <= row["mCap"] and row["maxK"] <= row["kCap"], row
        assert row["finished"] and row["emitted"] > 0, row
    caps = {row["q"]: row["cap"] for row in r["res"] if not row["reduce"]}
    assert caps["low"] < caps["medium"] < caps["high"]
    low = [row["cap"] for row in r["res"] if row["q"] == "high" and row["reduce"]]
    assert low and all(c < caps["high"] for c in low)            # reduced motion: a lighter pool
    assert r["calls"].get("drawImage", 0) == 0                    # sprites need a document (none in Node): arcs instead
    assert r["calls"].get("arc", 0) > 0 and r["calls"].get("stroke", 0) > 0
    assert r["fw"] > 0                                            # fireworks over the podium


def test_each_effect_fires_where_it_should():
    r = js("""
const G = { q: Q.high, reduce: false, mode: 'race' };
const count = (rr, n, setup) => { const seen = {}; for (let i = 0; i < n; i++) { if (setup) setup(rr, i); frame(rr, G); for (const [k, v] of Object.entries(FX._stats().kinds)) seen[k] = Math.max(seen[k] || 0, v); } return seen; };
const K2 = FX.KINDS;
const wet = count(race({ weather: 'rain' }), 60 * 20);
const dry = count(race({ weather: 'dry' }), 60 * 20);
const worn = count(race({ weather: 'dry' }), 60 * 20, (rr, i) => { if (i === 0) for (const c of rr.cars) c.f.wear = 1; });
const pit = count(race({}), 60 * 6, (rr, i) => { const c = rr.cars[3]; if (i === 300) c.f.pit.state = 'stopped'; if (i > 300 && i < 330) { c.vx = c.vy = c.fwd = 0; } if (i === 330) c.f.pit.state = 'out'; });
// the finish: confetti through the shared emitter and the fireworks
shared.length = 0; const fin = race({}); let fw = 0;
for (let i = 0; i < 60 * 12; i++) { if (i === 400) { fin.cars[4].done = true; fin.cars[4].finish = fin.t; } frame(fin, G); fw = Math.max(fw, FX._stats().kinds[K2.FW] || 0); }
const confetti = shared.filter((a) => a[0] === K.confetti).length;
const marbles = FX._stats().marbles;
// the end of qualifying: the flag, but no party
shared.length = 0; const ql = race({}); ql.f = { session: 'quali' }; let qfw = 0;
for (let i = 0; i < 60 * 6; i++) { if (i === 100) { ql.cars[4].done = true; ql.cars[4].finish = ql.t; } frame(ql, G); qfw = Math.max(qfw, FX._stats().kinds[K2.FW] || 0); }
const quali = { fw: qfw, confetti: shared.filter((a) => a[0] === K.confetti).length, finished: FX._stats().finished };
console.log(JSON.stringify({ wet, dry, worn, pit, fw, confetti, marbles, K2, quali }));""")
    K = r["K2"]
    s = lambda d, k: d.get(str(K[k]), 0)
    assert s(r["wet"], "SPRAY") > 20 and s(r["wet"], "WHEEL") > 0      # rooster tails and wheel spray in the rain
    assert s(r["dry"], "SPRAY") == 0 and s(r["dry"], "MIST") == 0      # none in the dry
    assert s(r["dry"], "SPARK") > 0                                    # sparks off the plank
    assert s(r["worn"], "LOCK") > 0                                    # worn tyres lock up
    assert s(r["pit"], "PIT") > 0                                      # the pit stop puffs
    assert r["fw"] > 0 and r["confetti"] > 0                           # fireworks and confetti for the winner
    assert r["marbles"] > 0                                            # marbles build up
    assert r["quali"] == {"fw": 0, "confetti": 0, "finished": True}   # qualifying ends without fireworks


def test_nothing_runs_outside_the_grand_prix():
    r = js("""
const G = { q: Q.high, reduce: false, mode: 'race' };
const rr = R.newRace({ track: 'gp-1', mode: 'circuit', laps: 3, weather: 'rain', time: 'night', seed: 2 }); FX._reset();
for (const c of rr.cars) c.f = { boostOn: true, deploying: true, wear: 1, pit: { state: 'stopped' } };
rr.cars[1].done = true;
for (const k in calls) delete calls[k];
for (let i = 0; i < 600; i++) frame(rr, G);
const s = FX._stats();
console.log(JSON.stringify({ n: s.n, marbles: s.marbles, marks: s.marks, emitted: s.emitted, calls: Object.keys(calls).length, shared: shared.length }));""")
    assert r == {"n": 0, "marbles": 0, "marks": 0, "emitted": 0, "calls": 0, "shared": 0}
