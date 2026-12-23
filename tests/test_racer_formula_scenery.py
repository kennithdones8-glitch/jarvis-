"""Kerbside Grand Prix, Grand Prix Series scenery (racer-formula-scenery.js): every Grand Prix venue lays out its pit
building, paddock, grandstands, gantry and trackside furniture without touching the racing surface or the pit lane,
deterministically; the start lights follow the countdown; and in a real browser every circuit builds its world and
props and draws by day and night without errors (skipped when Playwright isn't installed)."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")
ROOT = Path(__file__).resolve().parents[1]
GP = [f"gp-{n}" for n in range(1, 9)]


def js(code: str, timeout=120):
    if not NODE:
        pytest.skip("node not installed")
    pre = (f"const R = require({json.dumps(str(STATIC / 'racer.js'))}); require({json.dumps(str(STATIC / 'racer-formula-tracks.js'))});\n"
           f"globalThis.KerbsideFormulaData = require({json.dumps(str(STATIC / 'racer-formula-data.js'))});\n"
           f"const S = require({json.dumps(str(STATIC / 'racer-formula-scenery.js'))});\n")
    out = subprocess.run([NODE, "-e", pre + code], capture_output=True, text=True, timeout=timeout, check=True)
    return json.loads(out.stdout)


def test_every_venue_has_the_furniture_of_a_grand_prix():
    r = js("""
const out = {};
for (const key of %s) {
  const t = R.track(key), L = S._layout(t), kinds = {};
  for (const b of L.boxes) kinds[b.gps] = (kinds[b.gps] || 0) + 1;
  out[key] = { kinds, stands: L.stands.length, main: L.stands.filter((s) => s.canopy).length, people: L.stands.reduce((a, s) => a + s.people.reduce((q, p) => q + p.length / 3, 0), 0),
    crowd: L.crowd.length / 4, fences: L.fences.length, grid: L.grid.map((g) => g.n), gantry: !!L.gantry, bridge: !!L.bridge, marshals: L.marshals.length,
    tv: L.tv.length, masts: L.masts.length, runoff: L.runoff.length, tyres: L.tyres.length, garages: L.garages.length, lamps: L.lamps.length,
    boards: L.boxes.filter((b) => b.board).map((b) => b.board[0]), street: L.street };
}
console.log(JSON.stringify(out));""" % json.dumps(GP))
    for key, v in r.items():
        k = v["kinds"]
        assert k.get("pit", 0) >= 4 and k.get("deck", 0) >= 4 and k.get("tower") == 1, (key, k)     # pit building, deck, race control
        assert k.get("truck", 0) >= 4 and k.get("motorhome", 0) >= 4, (key, k)                       # the paddock
        assert v["garages"] == 6 * k["pit"]
        assert v["stands"] >= 6 and v["main"] >= 4 and v["people"] > 500, (key, v["stands"])         # grandstands full of people
        assert v["crowd"] > 100 and v["fences"] >= 3, key                                            # banks of spectators, catch fencing
        assert v["grid"] == list(range(1, 17)) and v["gantry"] and v["bridge"], key                   # 16 numbered boxes, the gantry, a footbridge
        assert v["marshals"] >= 8 and v["tv"] >= 2 and v["masts"] >= 3 and v["lamps"] > v["masts"], key
        assert (v["runoff"] >= 2 or v["street"]) and v["tyres"] > 100, key                         # painted run-off (not in town), tyre walls
        assert v["boards"] and all(b.isupper() for b in v["boards"]), key                            # invented advertisers
    assert r["gp-2"]["street"] and r["gp-7"]["street"] and r["gp-2"]["masts"] > r["gp-1"]["masts"]   # street circuits are floodlit all round
    sponsors = {s["name"].upper() for s in js("console.log(JSON.stringify(Object.values(KerbsideFormulaData.SPONSORS)))")}
    assert any(b in sponsors for v in r.values() for b in v["boards"])                               # the series' own (fictional) sponsors


def test_nothing_stands_on_the_racing_surface_or_the_pit_lane_and_it_is_deterministic():
    r = js("""
const out = {};
for (const key of %s) {
  const t = R.track(key), L = S._layout(t), bad = [], TW = R.TW;
  const surf = (x, y) => S._near(t, x, y)[0], strip = (x, y) => S._inPit(t, L, x, y, TW / 2 + 12, TW / 2 + 68);
  const edge = (P) => { const o = []; P.forEach((a, i) => { const b = P[(i + 1) %% P.length]; for (let k = 0; k <= 8; k++) o.push([a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8]); }); return o; };
  for (const b of L.boxes) if (b.gps !== "bridge") for (const [x, y] of edge(S._rect(b.x, b.y, b.a, b.w, b.d))) if (surf(x, y) < S.BARRIER + 3 || strip(x, y)) { bad.push("box " + b.gps); break; }
  for (const s of L.stands) for (const [x, y] of edge(s.P)) if (surf(x, y) < S.BARRIER + 3) { bad.push("stand"); break; }
  for (const f of L.fences) for (const [x, y] of f.pts) if (surf(x, y) < S.BARRIER + 1 || strip(x, y)) { bad.push("fence"); break; }
  for (let i = 0; i < L.crowd.length; i += 4) if (surf(L.crowd[i], L.crowd[i + 1]) < S.BARRIER + 1) { bad.push("crowd"); break; }
  const at = (i, l) => { const p = t.P[i], q = t.nrm(i); return [p[0] + q[0] * l, p[1] + q[1] * l]; };
  const ground = (x, y, what) => { if (surf(x, y) < TW / 2 + 8 || strip(x, y)) bad.push(what); };
  for (const r of L.runoff) for (const i of r.idx) for (const l of [TW / 2 + 17, TW / 2 + 68]) ground(...at(i, r.s * l), "runoff");
  for (const [x, y] of L.tyres) ground(x, y, "tyre");
  for (const s of L.sausages) ground(s.x, s.y, "sausage");
  for (const [x, y] of L.lamps) ground(x, y, "lamp");
  const k = ((L.bridge.i - L.iIn) %% t.N + t.N) %% t.N; if (k <= L.len + 3) bad.push("bridge over the pit lane");
  for (const l of [L.gantry.l0, L.gantry.l1]) { const [x, y] = at(0, l); if (surf(x, y) < TW / 2 + 8 || strip(x, y)) bad.push("gantry leg"); }
  // the same key gives the same venue (a fresh copy of the track)
  const t2 = { ...t, _gps: null, _gpsGrid: null, podium: t.podium }, L2 = S._layout(t2);
  const same = JSON.stringify(L2.boxes) === JSON.stringify(L.boxes) && JSON.stringify(L2.crowd) === JSON.stringify(L.crowd);
  out[key] = { bad: bad.slice(0, 5), same };
}
console.log(JSON.stringify(out));""" % json.dumps(GP))
    for key, v in r.items():
        assert v["bad"] == [] and v["same"], (key, v)


def test_a_full_size_venue_is_landscaped_and_dressed():
    r = js("""
const out = {};
for (const key of %s) {
  const t = R.track(key), L = S._layout(t), A = L.land, kinds = {};
  for (const b of L.boxes) kinds[b.gps] = (kinds[b.gps] || 0) + 1;
  out[key] = { decor: L.decor, street: L.street, trees: A.trees.length, fields: A.fields.length, lakes: A.lakes.length, roads: A.roads.length,
    parks: A.parks.length, cars: A.parks.reduce((a, p) => a + p.cars.length, 0), camps: A.camps.length, village: A.village.length, heli: A.helipads.length,
    blocks: A.blocks.length, lots: A.blocks.reduce((a, b) => a + b.lots.length, 0), rocks: (A.rocks || []).length, hills: A.hills.length,
    complex: !!L.complex, bridges: L.bridges.length, screens: kinds.screen || 0, media: kinds.media || 0, medical: kinds.medical || 0,
    marshals: L.marshals.length, lapLen: t.N * R.SP, fenceLen: L.fenceLines.reduce((a, f) => a + f.pts.length, 0) * 3 * R.SP };
}
console.log(JSON.stringify(out));""" % json.dumps(GP), timeout=300)
    for key, v in r.items():
        assert v["complex"] and v["bridges"] >= 2 and v["screens"] >= 2, (key, v)                   # a second stand complex, bridges, big screens
        assert v["marshals"] * 450 > v["lapLen"], (key, v["marshals"], v["lapLen"])                  # a marshal post every few hundred metres
        assert v["fenceLen"] > v["lapLen"] * 0.25, key                                               # catch fencing along the straights
        assert v["roads"] >= 1, key                                                                  # an access road
        if v["street"]:
            assert v["blocks"] > 50 and v["lots"] > 120, (key, v)                                    # a city round the street circuits
        elif v["decor"] != "water":
            assert v["trees"] > 5000 and v["fields"] > 20 and v["hills"] > 20, (key, v)              # woods, fields, rolling ground
            assert v["parks"] >= 2 and v["cars"] > 500 and v["camps"] >= 1 and v["village"] == 1, (key, v)
            assert v["heli"] == 1 and v["media"] == 1 and v["medical"] == 1, (key, v)
            if v["decor"] == "park":
                assert v["lakes"] >= 1, key
            if v["decor"] == "rock":
                assert v["rocks"] > 100, key


def test_the_landscape_keeps_off_the_circuit():
    r = js("""
const out = {};
for (const key of %s) {
  const t = R.track(key), L = S._layout(t), A = L.land, TW = R.TW, bad = [];
  const surf = (x, y) => S._near(t, x, y)[0], strip = (x, y) => S._inPit(t, L, x, y, TW / 2 + 12, TW / 2 + 68);
  const poly = (P, what, m) => { for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) %% P.length]; for (let k = 0; k <= 6; k++) { const x = a[0] + (b[0] - a[0]) * k / 6, y = a[1] + (b[1] - a[1]) * k / 6; if (surf(x, y) < m || strip(x, y)) { bad.push(what); return; } } } };
  for (const [x, y] of A.trees) if (surf(x, y) < S.BARRIER + 20) { bad.push("tree"); break; }
  for (const p of A.parks) poly(p.P, "car park", S.BARRIER + 40);
  for (const c of A.camps) poly(c.P, "camp", S.BARRIER + 40);
  for (const f of A.fields) poly(f.P, "field", S.BARRIER + 40);
  for (const k of A.lakes) poly(k.pts, "lake", S.BARRIER + 40);
  for (const b of A.blocks) poly(b.outer, "city block", S.BARRIER + 2);
  for (const v of A.village) poly(v.P, "village", S.BARRIER + 20);
  for (const r of A.roads) for (const [x, y] of r.pts) if (surf(x, y) < S.BARRIER + 2 || strip(x, y)) { bad.push("road"); break; }
  out[key] = bad.slice(0, 4);
}
console.log(JSON.stringify(out));""" % json.dumps(GP), timeout=300)
    for key, bad in r.items():
        assert bad == [], (key, bad)


def test_the_gantry_lights_follow_the_countdown():
    r = js("""
const at = (state, lightsT) => S.litCount({ state, lightsT });
console.log(JSON.stringify({ step: S.LIGHT_STEP, seq: [0, 0.5, 0.69, 0.71, 1.41, 2.11, 2.81, 3.51, 4.09].map((v) => at("lights", v)), race: at("race", 9), done: at("done", 2) }));""")
    assert r["step"] == 0.7 and r["seq"] == [0, 0, 0, 1, 2, 3, 4, 5, 5] and r["race"] == 0 and r["done"] == 0


def test_a_track_without_pit_details_still_gets_a_venue():
    r = js("""
R.TRACKS["gp-bare"] = { name: "Bare Test Ring", decor: "rock", ctrl: R.TRACKS["gp-5"].ctrl, gp: {} };
const t = R.track("gp-bare"), L = S._layout(t);
console.log(JSON.stringify({ side: L.side, pit: L.pit.length, len: L.len, stands: L.stands.length }));""")
    assert r["side"] == 1 and r["pit"] >= 4 and 0 < r["len"] < 0.2 * 3700 and r["stands"] >= 4    # pit lane on +1 from 0.93 to 0.06


BROWSER = r"""
const { chromium } = require(process.env.PW || 'playwright');
const page = process.argv[2], tracks = JSON.parse(process.argv[3]);
(async () => {
  const b = await chromium.launch(); const errs = [], out = { tracks: {} };
  const p = await (await b.newContext({ viewport: { width: 1000, height: 640 } })).newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto('file://' + page); await p.waitForTimeout(500);
  for (const [n, track] of tracks.entries()) {
    out.tracks[track] = await p.evaluate(async ([track, time, q]) => {
      const V = window.JarvisRacer.view; V.applySettings({ quality: q }); V.overlay && V.overlay(null);
      const field = [...Array(15).keys()].map((i) => ({ id: 'c' + i, code: 'C' + i, name: 'Car ' + i, color: ['#b3122e', '#13a3a0', '#ef6a1a', '#2a62d4', '#7b3fc4'][i % 5], shape: 'formula', team: 't' + (i % 7) }));
      V.start({ track, time, weather: 'dry', mode: 'formula', laps: 3, field }, {});
      const frames = await new Promise((res) => { let k = 0; const f = () => { if (++k < 15) requestAnimationFrame(f); else res(k); }; requestAnimationFrame(f); });
      const t = V.race.trk, S = window.KerbsideFormulaScenery, L = S._layout(t), TW = window.JarvisRacer.TW;
      const mine = t.props.filter((p) => p.gps).length, others = t.props.filter((p) => !p.gps);
      const inPit = others.filter((p) => S._inPit(t, L, p.x, p.y, 0, S.BARRIER)).length;
      // the gantry's lamps on a test canvas (no glow), lit as the countdown runs
      const cv = document.createElement('canvas'); cv.width = cv.height = 400; const g = cv.getContext('2d');
      const p0 = t.P[0], a = t.ANG[0], nr = t.nrm(0), lamps = [];
      for (const lt of [0.5, 0.8, 1.5, 2.2, 2.9, 3.6]) {
        g.setTransform(1, 0, 0, 1, 200 - p0[0], 200 - p0[1]); g.clearRect(p0[0] - 200, p0[1] - 200, 400, 400);
        S.drawLive(g, { trk: t, cars: [], state: 'lights', lightsT: lt, mode: 'formula', simT: 0 }, { layer: 'above', cx: p0[0], cy: p0[1], radius: 300, q: { level: 0 }, time: 0, tod: 'day' });
        let lit = 0;
        for (let c = 0; c < 5; c++) {
          const x = p0[0] + nr[0] * (c - 2) * 16 + Math.cos(a) * 2.4, y = p0[1] + nr[1] * (c - 2) * 16 + Math.sin(a) * 2.4, k = 56 * 0.0011;
          const px = g.getImageData(Math.round(200 + (x - p0[0]) * (1 + k) + 1), Math.round(200 + (y - p0[1]) * (1 + k) + 1), 1, 1).data;
          if (px[0] > 200 && px[1] < 120) lit++;
        }
        lamps.push(lit);
      }
      // painting in two tiles gives the same pixels as painting the area whole
      const X0 = Math.round(p0[0] - 600), Y0 = Math.round(p0[1] - 400), Wd = 1200, Hd = 800, o0 = { tod: 'day', sun: [0.55, 0.75] };
      const whole = document.createElement('canvas'); whole.width = Wd; whole.height = Hd; const gw = whole.getContext('2d'); gw.translate(-X0, -Y0); S.paintWorld(gw, t, o0);
      const parts = document.createElement('canvas'); parts.width = Wd; parts.height = Hd; const gp2 = parts.getContext('2d');
      for (const [tx, tw] of [[0, 512], [512, Wd - 512]]) {
        const c = document.createElement('canvas'); c.width = tw; c.height = Hd; const gg = c.getContext('2d'); gg.translate(-(X0 + tx), -Y0);
        S.paintWorld(gg, t, { ...o0, tile: { x: X0 + tx, y: Y0, w: tw, h: Hd } }); gp2.drawImage(c, tx, 0);
      }
      const A1 = gw.getImageData(0, 0, Wd, Hd).data, A2 = gp2.getImageData(0, 0, Wd, Hd).data; let diff = 0, ink = 0;
      for (let k = 0; k < A1.length; k += 4) { if (Math.abs(A1[k] - A2[k]) + Math.abs(A1[k + 1] - A2[k + 1]) + Math.abs(A1[k + 2] - A2[k + 2]) + Math.abs(A1[k + 3] - A2[k + 3]) > 8) diff++; if (A1[k + 3]) ink++; }
      return { frames, mine, others: others.length, tileDiff: diff, ink, inPit, gantries: others.filter((p) => p.gantry).length, stands: others.filter((p) => p.stand).length, crowd: t.crowd.length / 4, lamps, size: [t.WW, t.WH] };
    }, [track, n % 2 ? 'night' : 'day', ['medium', 'high'][n % 2]]);
  }
  console.log(JSON.stringify({ ...out, errs })); await b.close();
})();
"""


def test_every_grand_prix_venue_builds_and_draws_in_a_real_browser(tmp_path):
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
    out = subprocess.run([NODE, str(script), str(site / "index.html"), json.dumps(GP)], capture_output=True, text=True, timeout=300, cwd=tmp_path)
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["errs"] == [], r["errs"]
    for key, v in r["tracks"].items():
        assert v["frames"] == 15 and v["mine"] > 50, (key, v)
        assert v["inPit"] == 0 and v["gantries"] == 0 and v["stands"] == 0, (key, v)   # the base gantry and stand make way
        assert v["crowd"] > 100, key
        assert v["lamps"] == [0, 1, 2, 3, 4, 5], (key, v["lamps"])                       # one more red light every 0.7 s
