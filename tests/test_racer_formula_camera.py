"""Kerbside Grand Prix: the Grand Prix Series tilted chase camera, in a real browser (skipped when Playwright isn't
installed). A formula race leans the race canvas back in 3D with a sky and haze over the far edge and the car in the
lower third; a normal circuit race, the classic camera, reduced motion and photo mode put the flat view back exactly
(no leftover styles or elements); the touch pads still drive the car while the canvas is tilted, the car sits well
above them in portrait, and the canvas gets more pixels where the tilt magnifies it."""

import json
import shutil
import subprocess

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")
ROOT = STATIC.parents[3]

BROWSER = r"""
const { chromium, devices } = require(process.env.PW || 'playwright');
const field = (shape) => Array.from({ length: 15 }, (_, i) => ({ id: 'c' + i, code: 'C' + String(i).padStart(2, '0'), name: 'Car ' + i,
  color: ['#e10600', '#00d2be', '#ff8700', '#0600ef'][i % 4], shape }));
// the canvas styles the camera may touch, inline and computed, plus the sky and haze elements
const look = () => { const cv = document.querySelector('.race-cv'), cs = getComputedStyle(cv);
  return { inline: cv.getAttribute('style') || '', transform: cs.transform, origin: cs.transformOrigin, will: cs.willChange, backface: cs.backfaceVisibility,
    sky: !!document.querySelector('.gp-sky'), haze: !!document.querySelector('.gp-haze') }; };
(async () => {
  const b = await chromium.launch(); const errs = [], out = {};
  // ---- desktop: tilt on in a formula race, off everywhere else
  const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('file://' + process.argv[2]); await p.waitForTimeout(500);
  await p.evaluate(`window.__look = ${look.toString()}; window.__field = ${field.toString()};`);
  out.menu = await p.evaluate(() => window.__look());
  const gp = await p.evaluate(() => { const T = window.JarvisRacer.TRACKS || {}; return T['gp-1'] ? 'gp-1' : 'harbour'; });
  const formula = () => p.evaluate((gp) => { const V = window.JarvisRacer.view; V.overlay(null); V.start({ track: gp, time: 'day', weather: 'dry', mode: 'formula', laps: 3, field: window.__field('formula') }, {}); }, gp);
  const circuit = () => p.evaluate(() => { const V = window.JarvisRacer.view; V.overlay(null); V.start({ track: 'harbour', time: 'day', weather: 'dry', mode: 'circuit', laps: 3, field: window.__field('super') }, {}); });
  // a flat circuit race first: the reference look
  await circuit(); await p.waitForTimeout(600);
  out.flat = await p.evaluate(() => window.__look());
  await formula(); await p.waitForTimeout(1800);
  out.tilt = await p.evaluate(() => { const C = window.KerbsideFormulaCamera, me = window.JarvisRacer.view.race.cars[0], pr = C.project(me.x, me.y), st = document.querySelector('.race-stage').getBoundingClientRect();
    const sky = document.querySelector('.gp-sky'), sr = sky.getBoundingClientRect(), cr = document.querySelector('.race-cv').getBoundingClientRect();
    return { ...window.__look(), on: C.state.on, k: C.state.k, car: [pr[0] / st.width, pr[1] / st.height], horizon: C.state.last.horizonY / st.height,
      skyPointer: getComputedStyle(sky).pointerEvents, skyCovers: sr.left <= st.left + 1 && sr.right >= st.right - 1 && sr.top <= st.top + 1,
      canvasCovers: cr.left <= st.left + 1 && cr.right >= st.right - 1 && cr.bottom >= st.bottom - 1 }; });
  // the classic camera and reduced motion keep it flat; back to chase brings it back
  await p.evaluate(() => window.JarvisRacer.view.applySettings({ camera: 'classic' })); await p.waitForTimeout(300);
  out.classic = await p.evaluate(() => window.__look());
  await p.evaluate(() => window.JarvisRacer.view.applySettings({ camera: 'chase' })); await p.waitForTimeout(300);
  out.chaseAgain = await p.evaluate(() => window.__look());
  await p.evaluate(() => window.JarvisRacer.view.applySettings({ reducedMotion: true })); await p.waitForTimeout(300);
  out.reduced = await p.evaluate(() => window.__look());
  await p.evaluate(() => window.JarvisRacer.view.applySettings({ reducedMotion: false })); await p.waitForTimeout(300);
  // photo mode (from the pause menu) is flat too
  out.photoOk = await p.evaluate(() => { const V = window.JarvisRacer.view; V.pause(); return V.photo(() => {}); }); await p.waitForTimeout(300);
  out.photo = await p.evaluate(() => window.__look());
  // and a normal circuit race afterwards looks exactly as before
  await circuit(); await p.waitForTimeout(600);
  out.after = await p.evaluate(() => window.__look());
  // ---- phone: the touch pads still drive the car over the tilted canvas
  const m = await (await b.newContext({ ...devices['iPhone 13'] })).newPage(); m.on('pageerror', (e) => errs.push(e.message));
  await m.goto('file://' + process.argv[2]); await m.waitForTimeout(500);
  await m.evaluate(`window.__look = ${look.toString()}; window.__field = ${field.toString()};`);
  await m.evaluate((gp) => { const V = window.JarvisRacer.view; V.overlay(null); V.applySettings({ quality: 'medium' }); V.start({ track: gp, time: 'night', weather: 'rain', mode: 'formula', laps: 3, field: window.__field('formula') }, {}); }, gp);
  await m.waitForFunction(() => window.JarvisRacer.view.race.state === 'race', null, { timeout: 30000 });
  const gas = await m.evaluate(() => { const r = document.querySelector('.race-pad[data-k="up"]').getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return { x, y, hit: document.elementFromPoint(x, y).closest('.race-pad') ? document.elementFromPoint(x, y).closest('.race-pad').dataset.k : null }; });
  out.phoneTilt = await m.evaluate(() => window.__look());
  // the car well above the pads, and more canvas pixels than Medium's 1.5 where the tilt magnifies the picture
  out.phone = await m.evaluate(() => { const C = window.KerbsideFormulaCamera, me = window.JarvisRacer.view.race.cars[0], pr = C.project(me.x, me.y), st = document.querySelector('.race-stage');
    const pads = document.querySelector('.race-pads').getBoundingClientRect(), sr = st.getBoundingClientRect();
    return { car: pr[1] / sr.height, carAbovePads: sr.top + pr[1] < pads.top + 20, res: document.querySelector('.race-cv').width / st.clientWidth }; });
  const cdp = await m.context().newCDPSession(m);
  const v0 = await m.evaluate(() => window.JarvisRacer.view.race.cars[0].fwd);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: gas.x, y: gas.y, id: 1 }] });
  await m.waitForTimeout(1500);
  const v1 = await m.evaluate(() => window.JarvisRacer.view.race.cars[0].fwd);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  out.gas = { hit: gas.hit, v0, v1 };
  console.log(JSON.stringify({ ...out, errs })); await b.close();
})();
"""


def test_formula_tilted_camera_in_a_real_browser(tmp_path):
    if not NODE:
        pytest.skip("node not installed")
    if subprocess.run([NODE, "-e", "require.resolve('playwright')"], capture_output=True).returncode:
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
    flat = r["flat"]
    assert flat["transform"] == "none" and not flat["sky"] and not flat["haze"]
    assert r["menu"] == flat                                                     # the menu backdrop is flat too
    t = r["tilt"]                                                                # a Grand Prix race leans back
    assert t["on"] and t["k"] > 0.99 and "rotateX" in t["inline"] and t["transform"].startswith("matrix3d")
    assert t["sky"] and t["haze"] and t["skyPointer"] == "none" and t["skyCovers"] and t["canvasCovers"]
    assert 0.1 < t["horizon"] < 0.32                                             # the horizon near the top
    assert 0.4 < t["car"][0] < 0.6 and 0.55 < t["car"][1] < 0.85                 # the car in the lower third
    for k in ("classic", "reduced", "photo", "after"):                          # flat again, exactly as before
        assert r[k] == flat, (k, r[k], flat)
    assert r["photoOk"]
    assert "rotateX" in r["chaseAgain"]["inline"]
    assert "rotateX" in r["phoneTilt"]["inline"]
    ph = r["phone"]                                                              # portrait: the car about 55% down
    assert 0.45 < ph["car"] < 0.65, ph
    assert ph["res"] > 1.6, ph                                                   # cam.res: a sharper canvas under the tilt
    g = r["gas"]                                                                 # GAS is hit over the tilted canvas
    assert g["hit"] == "up" and g["v1"] > g["v0"] + 50, g
