"""Grand Prix Series car art: the single-seater is built to a real car's proportions (5.6 m x 2 m at 10 units a
metre); it draws every tyre compound and every live state (braking, overtake boost flap, ERS deploy, front-wing
damage, steering, wheel motion blur, rain, dirt, body damage, night lights, ghost, retired) in a real browser without
errors, through the game's own drawCar; liveries are deterministic per team colour; the shadow falls away from the
sun and the light layer turns with the car; and sprites are cached, not rebuilt every frame (the browser part is
skipped when Playwright isn't installed)."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")
ROOT = Path(__file__).resolve().parents[1]


def test_the_art_module_loads_in_node_and_picks_liveries_deterministically():
    if not NODE:
        pytest.skip("node not installed")
    code = f"""
const A = require({json.dumps(str(STATIC / 'racer-formula-art.js'))});
const a = A.liveryOf('#d8202a'), b = A.liveryOf('#d8202a'), pats = new Set();
for (const p of ['#d8202a', '#1c3f94', '#0f8f6a', '#f07a12', '#eeeeee', '#16161a', '#6a2bb8', '#7fd3f0', '#225511', '#aa8800']) pats.add(A.liveryOf(p).pattern);
console.log(JSON.stringify({{ same: JSON.stringify(a) === JSON.stringify(b), own2: A.liveryOf('#d8202a', '#123456').paint2, forced: A.liveryOf('#d8202a', null, 'split').pattern,
  pats: pats.size, tyres: Object.keys(A.TYRE), drawsWithoutDom: (A.drawCar(null, {{}}), true), DIM: A.DIM, WH: A.WH }}));"""
    out = subprocess.run([NODE, "-e", code], capture_output=True, text=True, timeout=60, check=True)
    r = json.loads(out.stdout)
    assert r["same"] and r["own2"] == "#123456" and r["forced"] == "split"
    assert r["pats"] >= 3                                    # different teams get different patterns
    assert r["tyres"] == ["soft", "medium", "hard", "inter", "wet"] and r["drawsWithoutDom"]
    # a real modern single-seater at 10 units a metre: 5.6 m long, 2 m wide, 3.6 m wheelbase, 0.7 m tyres
    W, D = r["WH"], r["DIM"]
    assert 54 <= D["length"] <= 58 and D["width"] == 20 and abs(2 * (W["ry"] + W["rw"] / 2) - 20) < 0.01
    assert abs(W["fx"] - W["rx"] - 36) < 0.5 and 6.5 <= W["fl"] <= 7.5 and 6.5 <= W["rl"] <= 7.5 and W["rw"] > W["fw"]


BROWSER = r"""
const { chromium } = require(process.env.PW || 'playwright');
const page = process.argv[2];
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport: { width: 900, height: 600 } })).newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto('file://' + page); await p.waitForTimeout(400);
  const out = await p.evaluate(() => {
    const A = window.KerbsideFormulaArt, R = window.JarvisRacer, cv = document.createElement('canvas'); cv.width = cv.height = 300; const g = cv.getContext('2d');
    if (!A) return { missing: true };
    A.clearCache(); const before = A.stats.built;
    const LIV = [['#d8202a', '#f4f4f2'], ['#1c3f94', '#f0c419'], ['#0f8f6a', null], ['#f07a12', '#1b2a4a'], ['#eeeeee', '#c4102c'], ['#16161a', '#d6a83a']];
    const STATES = [{}, { brakeOn: true, fwd: 480 }, { f: { boostOn: true } }, { f: { deploying: true } }, { f: { wing: 0.4 } }, { f: { wing: 0.9 } },
      { steerIn: -1 }, { steerIn: 1 }, { dmg: 0.9 }, { out: true }, { wet: true }, { _o: { lights: true } }, { _o: { ghost: true } },
      { fwd: 220 }, { fwd: 520 }, { dirt: 0.6 }];
    let n = 0;
    for (let pass = 0; pass < 3; pass++)   // the same cars over three "frames": sprites are built once, then reused
      for (const tyre of ['soft', 'medium', 'hard', 'inter', 'wet']) LIV.forEach(([paint, paint2], i) => STATES.forEach((s) => {
        const c = { x: 150, y: 150, a: 0.4, shape: 'formula', id: 'car' + i, num: i + 1, look: { paint, paint2 }, wheelPh: n * 0.1, ...s, f: { tyre, ...(s.f || {}) } };
        R.drawCar(g, c, s._o || {}); n++;
      }));
    const built = A.stats.built - before, size = A.cacheSize();
    // the car really is drawn: pixels around the car are painted
    g.clearRect(0, 0, 300, 300); R.drawCar(g, { x: 150, y: 150, a: 0, shape: 'formula', id: 'p', num: 9, look: { paint: '#d8202a', paint2: '#ffffff' }, f: { tyre: 'soft' } }, {});
    const d = g.getImageData(0, 0, 300, 300).data; let painted = 0, red = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 200) painted++; if (d[i] > 180 && d[i + 1] < 80 && d[i + 2] < 80 && d[i + 3] > 200) red++; }
    // the ghost (no c.f, no number) and the podium copy work too
    R.drawCar(g, { x: 100, y: 100, a: 1, shape: 'formula', color: '#2f7de1', look: { paint: '#2f7de1' } }, { ghost: true });
    // sun and light: by day the cast shadow falls down and to the right (SUN.day = [0.55, 0.75]); the light layer
    // has one cached step per sun-relative angle (at most 32), so turning the car changes it
    const G = { q: { level: 2, glow: true }, race: { simT: 0, wetness: 0, tod: 'day' } }, glowSprite = () => cv;
    const dark = (a) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 300, 300); A.drawCar(g, { x: 150, y: 150, a, id: 'sun', look: { paint: '#ffffff' }, f: {} }, {}, { G, glowSprite });
      const d2 = g.getImageData(0, 0, 300, 300).data; let br = 0, tl = 0;   // shade just below vs just above the car's flank
      for (let x = 125; x < 176; x++) { for (let y = 161; y < 171; y++) br += 255 - d2[(y * 300 + x) * 4]; for (let y = 129; y < 139; y++) tl += 255 - d2[(y * 300 + x) * 4]; } return [br, tl]; };
    const l0 = A.lightCacheSize(), s0 = dark(0), s1 = dark(Math.PI), lightSteps = A.lightCacheSize() - l0;
    for (let i = 0; i < 64; i++) A.drawCar(g, { x: 150, y: 150, a: i / 64 * Math.PI * 2, id: 'spin', look: { paint: '#d8202a' }, f: {} }, {}, { G, glowSprite });
    return { n, built, size, painted, red, liveries: LIV.length, shadow: [s0, s1], lightSteps, lights: A.lightCacheSize(), wheelSprites: A.wheelCacheSize() };
  });
  console.log(JSON.stringify({ ...out, errs })); await b.close();
})();
"""


def test_every_compound_and_state_draws_and_sprites_are_cached(tmp_path):
    if not NODE:
        pytest.skip("node not installed")
    probe = subprocess.run([NODE, "-e", "require.resolve('playwright')"], capture_output=True, text=True)
    if probe.returncode:
        pytest.skip("Playwright isn't installed (browser checks are optional)")
    site = tmp_path / "site"
    site.mkdir()
    shutil.copy(ROOT / "games/kerbside/index.html", site / "index.html")
    for f in STATIC.glob("racer*"):
        shutil.copy(f, site / f.name)
    shutil.copytree(STATIC / "fonts", site / "fonts")
    script = tmp_path / "check.js"
    script.write_text(BROWSER)
    out = subprocess.run([NODE, str(script), str(site / "index.html")], capture_output=True, text=True, timeout=300, cwd=tmp_path)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["errs"] == [], r["errs"]
    assert not r.get("missing")
    assert r["n"] == 3 * 5 * 6 * 16
    # one body sprite per livery and wing-damage step (0, 1, 2), plus the one for the final check; never one per draw
    assert r["built"] <= r["liveries"] * 3 + 2 and r["size"] == r["built"]
    assert 0 < r["wheelSprites"] <= 400                     # wheels too: per compound/side/blur/rotation step
    # the shadow is cast away from the sun whichever way the car points
    for br, tl in r["shadow"]:
        assert br > tl * 2, r["shadow"]
    assert r["lightSteps"] == 2 and 2 < r["lights"] <= 32    # the light layer turns with the car, in cached steps
    assert r["painted"] > 600 and r["red"] > 100
