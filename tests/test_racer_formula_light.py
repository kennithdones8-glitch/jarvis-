"""Kerbside Grand Prix — Grand Prix Series lighting (racer-formula-light.js): post() runs without errors for every
time of day, weather, quality level and reduced-motion setting, leaves the 2D context's state exactly as it found
it, does nothing at all in a race that isn't a Grand Prix race, draws nothing on Low and more on High than on
Medium, lights the night with floodlight pools, and puts rain on the lens only on High without reduced motion."""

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
           f"const L = require({json.dumps(str(STATIC / 'racer-formula-light.js'))});\n"
           # a stand-in 2D context that records every call and every state change, with save/restore that really
           # save and restore its state (so a leak shows up as a difference after post returns)
           "const KEYS = ['globalAlpha', 'globalCompositeOperation', 'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'filter'];\n"
           "const mkCtx = () => { const st = { globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', filter: 'none', tf: [2, 0, 0, 2, 0, 0] };\n"
           "  const stack = [], calls = {}, ops = new Set(); let depth = 0;\n"
           "  const fns = { save() { stack.push(JSON.stringify(st)); depth++; }, restore() { if (stack.length) Object.assign(st, JSON.parse(stack.pop())); depth--; },\n"
           "    setTransform(...a) { st.tf = a; }, getTransform() { const [a, b, c, d, e, f] = st.tf; return { a, b, c, d, e, f }; },\n"
           "    createLinearGradient() { return { addColorStop(k, c) { if (!(k >= 0 && k <= 1)) throw new Error('bad stop ' + k); } }; },\n"
           "    createRadialGradient(...a) { if (a.some((v) => !isFinite(v)) || a[2] < 0 || a[5] < 0) throw new Error('bad radial ' + a); return { addColorStop(k) { if (!(k >= 0 && k <= 1)) throw new Error('bad stop'); } }; },\n"
           "    drawImage(img, ...a) { if (a.some((v) => !isFinite(v))) throw new Error('bad drawImage ' + a); } };\n"
           "  const target = { canvas: { width: 2560, height: 1600 } };\n"
           "  const p = new Proxy(target, { get(t, k) { if (k === '_st') return st; if (k === '_calls') return calls; if (k === '_ops') return ops; if (k === '_depth') return depth;\n"
           "      if (KEYS.includes(k)) return st[k]; if (k in t) return t[k];\n"
           "      return (...a) => { calls[k] = (calls[k] || 0) + 1; if (fns[k]) return fns[k](...a);\n"
           "        if (/fillRect|lineTo|moveTo|arc|ellipse/.test(k) && a.some((v) => typeof v === 'number' && !isFinite(v))) throw new Error('bad ' + k + ' ' + a); }; },\n"
           "    set(t, k, v) { if (k === 'globalAlpha' && !(v >= 0 && v <= 1)) throw new Error('bad alpha ' + v);\n"
           "      if (k === 'globalCompositeOperation') ops.add(v); if (KEYS.includes(k)) st[k] = v; else t[k] = v; return true; } });\n"
           "  return p; };\n"
           # sprites: a stand-in document whose canvases have the same stand-in context
           "globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => mkCtx() }) };\n"
           "const field = Array.from({ length: 15 }, (_, i) => ({ id: 'c' + i, code: 'C' + i, color: '#888', shape: 'formula', num: i + 2 }));\n"
           "const Q = { low: { level: 0 }, medium: { level: 1 }, high: { level: 2 } };\n"
           "const W = 1280, H = 800;\n"
           # a flat stand-in for the renderer's camera: the focus car in the lower middle of the frame, heading up
           "const opts = (r, G, extra = {}) => { const me = r.cars[0], z = 0.8, rot = -me.a - Math.PI / 2, cr = Math.cos(rot), sr = Math.sin(rot);\n"
           "  const toScreen = (x, y) => { const dx = x - me.x, dy = y - me.y; return [W / 2 + (dx * cr - dy * sr) * z, H * 0.65 + (dx * sr + dy * cr) * z]; };\n"
           "  return { W, H, dpr: 2, toScreen, world() {}, cam: {}, z, rot, cx: me.x, cy: me.y, time: r.simT, tod: r.tod, night: r.tod === 'night', dusk: r.tod === 'dusk', q: G.q, G, focus: me, lightsOn: true, ...extra }; };\n"
           "const race = (o = {}) => { const r = R.newRace({ track: 'gp-1', mode: 'formula', laps: 3, field, seed: 3, ...o });\n"
           "  if (!r.trk.lamps) { r.trk.lamps = []; for (let i = 3; i < r.trk.N; i += 32) r.trk.lamps.push([r.trk.P[i][0] + 90, r.trk.P[i][1]]); }\n"
           "  for (const c of r.cars) c.ai = true; return r; };\n"
           "const run = (r, G, frames = 1, extra) => { const ctx = mkCtx(); for (let i = 0; i < frames; i++) { if (i) { for (let k = 0; k < 2; k++) R.step(r, 1 / 120, null); }\n"
           "  const before = JSON.stringify(ctx._st); L.post(ctx, r, opts(r, G, extra)); const after = JSON.stringify(ctx._st);\n"
           "  if (before !== after) throw new Error('state leak: ' + before + ' -> ' + after); if (ctx._depth !== 0) throw new Error('unbalanced save/restore'); }\n"
           "  return { calls: ctx._calls, ops: [...ctx._ops], stats: L.stats }; };\n")
    out = subprocess.run([NODE, "-e", pre + code], capture_output=True, text=True, timeout=timeout, check=True)
    return json.loads(out.stdout)


def test_every_condition_runs_and_leaves_the_context_as_it_was():
    r = js("""
const res = [];
for (const q of ['low', 'medium', 'high']) for (const time of ['day', 'dawn', 'dusk', 'night']) for (const weather of ['dry', 'rain', 'fog'])
  for (const reduce of [false, true]) for (const mode of ['race', 'replay', 'podium', 'menu']) {
    L._reset(); const rr = race({ time, weather }), G = { q: Q[q], reduce, mode };
    const o = run(rr, G, 4);
    res.push({ q, time, weather, reduce, mode, n: Object.values(o.calls).reduce((a, b) => a + b, 0) });
  }
console.log(JSON.stringify(res));
""")
    assert len(r) == 3 * 4 * 3 * 2 * 4
    for row in r:
        if row["q"] == "low":
            assert row["n"] == 0, row          # Low: nothing at all
        else:
            assert row["n"] > 0, row


def test_only_grand_prix_races():
    r = js("""
const out = [];
for (const mode of ['race', 'pursuit', 'drag', undefined]) {
  const rr = R.newRace({ track: 'kerbside', laps: 3, field: field.slice(0, 5), seed: 1, time: 'night', weather: 'rain', ...(mode ? { mode } : {}) });
  const ctx = mkCtx(); L.post(ctx, rr, { W, H, dpr: 2, toScreen: (x, y) => [x, y], z: 1, rot: 0, time: 1, q: Q.high, G: { q: Q.high, mode: 'race' }, focus: rr.cars[0] });
  out.push({ mode: rr.mode, n: Object.keys(ctx._calls).length });
}
// and no crash on missing pieces
const ctx = mkCtx(); L.post(ctx, null, {}); L.post(null, null, null); L.post(ctx, { mode: 'formula' }, null);
out.push({ mode: 'empty', n: Object.keys(ctx._calls).length });
console.log(JSON.stringify(out));
""")
    for row in r:
        assert row["n"] == 0, row


def test_quality_levels_scale_the_work():
    r = js("""
const out = {};
for (const [time, weather] of [['day', 'dry'], ['night', 'rain'], ['dusk', 'dry']]) for (const q of ['low', 'medium', 'high']) {
  L._reset(); const rr = race({ time, weather }); rr.wetness = weather === 'rain' ? 1 : 0;
  const o = run(rr, { q: Q[q], reduce: false, mode: 'race' }, 1);
  out[time + '-' + weather + '-' + q] = { n: Object.values(o.calls).reduce((a, b) => a + b, 0), passes: o.stats.passes, ops: o.ops, stats: o.stats };
}
console.log(JSON.stringify(out));
""")
    for cond in ("day-dry", "night-rain", "dusk-dry"):
        lo, me, hi = (r[f"{cond}-{q}"] for q in ("low", "medium", "high"))
        assert lo["n"] == 0
        assert 0 < me["n"] < hi["n"], (cond, me, hi)
        assert hi["passes"] > me["passes"], (cond, me, hi)
        assert "color" in me["ops"]          # the grade
        assert "soft-light" in hi["ops"]     # the tone split, High only
    # a dry day on Medium: the cheapest grade, just the colour pass and the haze
    assert r["day-dry-medium"]["passes"] == 2, r["day-dry-medium"]
    assert "soft-light" not in r["day-dry-medium"]["ops"]
    # night: the floodlight pools on Medium and High
    assert r["night-rain-medium"]["stats"]["pools"] > 0
    assert r["night-rain-high"]["stats"]["pools"] > 0
    # wet night on High: floodlight reflections and rain lights
    assert r["night-rain-high"]["stats"]["reflections"] > 0
    assert r["night-rain-high"]["stats"]["rainLights"] > 0
    assert r["night-rain-medium"]["stats"]["reflections"] == 0


def test_lens_rain_on_high_only_and_never_with_reduced_motion():
    r = js("""
const out = {};
for (const q of ['medium', 'high']) for (const reduce of [false, true]) {
  L._reset(); const rr = race({ time: 'day', weather: 'rain' }); rr.wetness = 1;
  // a car right ahead of the focus car: its spray hits the lens
  const me = rr.cars[0], ahead = rr.cars[1]; ahead.x = me.x + Math.cos(me.a) * 60; ahead.y = me.y + Math.sin(me.a) * 60;
  let maxLens = 0; const G = { q: Q[q], reduce, mode: 'race' }; const ctx = mkCtx();
  for (let i = 0; i < 400; i++) { rr.simT = i / 60; L.post(ctx, rr, opts(rr, G)); maxLens = Math.max(maxLens, L.stats.lens); }
  out[q + (reduce ? '-reduce' : '')] = maxLens;
}
// a dry race never has drops
L._reset(); { const rr = race({ time: 'day', weather: 'dry' }); const G = { q: Q.high, mode: 'race' }; const ctx = mkCtx(); let m = 0;
  for (let i = 0; i < 300; i++) { rr.simT = i / 60; L.post(ctx, rr, opts(rr, G)); m = Math.max(m, L.stats.lens); } out.dry = m; }
console.log(JSON.stringify(out));
""")
    assert r["high"] > 0
    assert r["high"] <= 26
    assert r["high-reduce"] == 0
    assert r["medium"] == 0
    assert r["dry"] == 0


def test_low_sun_only_at_dawn_and_dusk_with_the_tilted_camera():
    r = js("""
globalThis.KerbsideFormulaCamera = { state: { on: true }, palette: () => [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0],[200,210,220]] };
const out = {};
for (const time of ['day', 'dawn', 'dusk', 'night']) for (const reduce of [false, true]) {
  let seen = 0;
  for (let k = 0; k < 24; k++) {   // all the way round: the sun is somewhere in the panorama
    L._reset(); const rr = race({ time, weather: 'dry' }); const G = { q: Q.high, reduce, mode: 'race' };
    const ctx = mkCtx(); L.post(ctx, rr, { ...opts(rr, G), rot: k / 24 * Math.PI * 2 }); seen += L.stats.sun;
  }
  out[time + (reduce ? '-reduce' : '')] = seen;
}
console.log(JSON.stringify(out));
""")
    assert r["dawn"] > 0 and r["dusk"] > 0
    assert r["day"] == 0 and r["night"] == 0
    assert r["dawn-reduce"] == 0 and r["dusk-reduce"] == 0
