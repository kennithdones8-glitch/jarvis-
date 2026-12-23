"""Grand Prix Series screens and in-race view, in a real browser (skipped when Playwright isn't installed): the series
hub, Team HQ tabs, the weekend (practice setup, qualifying, race strategy), a session run with the formula HUD (tower,
tyre and ERS meters, BOX and ERS touch buttons, the B key, radio captions, safety-car flag), the pause menu, results
and standings, at desktop size and on an iPhone, with no page errors, no horizontal scroll and no text under 12px.

The career and race-rule modules are written separately. Where one is still a placeholder on the page, the browser
script installs a small fake of it (FAKE below, test-only, never shipped) so the screens can be driven end to end;
the result names which fakes were used."""

import json
import os
import shutil
import subprocess

import pytest

from jarvis.server.app import STATIC

NODE = shutil.which("node")
ROOT = STATIC.parents[3]

# Test-only stand-ins, installed only when the real module hasn't registered itself.
FAKE = r"""
window.__fakes = [];
if (!window.KerbsideFormulaCareer || typeof window.KerbsideFormulaCareer.fresh !== 'function') {
  window.__fakes.push('career');
  const D = window.KerbsideFormulaData || {}, teams = Object.keys(D.TEAMS || { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1 }).slice(0, 7);
  const drivers = Object.entries(D.DRIVERS || {}).slice(0, 16).map(([id, d], i) => ({ ...d, id, team: teams[(i >> 1) % 7] }));
  const cal = () => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ round: n, track: 'gp-' + n, sprint: n === 3 || n === 6 }));
  const pts = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
  window.KerbsideFormulaCareer = {
    fresh: () => ({ v: 1, season: 1, round: 1, budget: 320000, cap: 360000, spent: 0, perf: { aero: 72, engine: 76, chassis: 72, reliability: 78 },
      drivers: { you: 'YOU', mate: drivers[15] ? drivers[15].id : null, reserve: null }, projects: [], sponsors: [], orders: 'race', plans: {}, setups: {}, points: {},
      weekend: { round: 1, done: [] }, settings: { length: 'short', radio: true } }),
    validate: (raw) => raw || null,
    calendar: cal,
    sessionConfig: (st, save, session) => {
      const wk = cal()[st.round - 1], laps = session === 'race' ? 5 : session === 'sprint' ? 3 : 2;
      return { mode: 'formula', track: wk.track, laps, time: 'day', weather: 'dry', level: 'medium',
        field: drivers.slice(0, 15).map((d, i) => ({ id: d.id, code: d.code || ('D' + i), name: d.name || d.id, color: (D.TEAMS && D.TEAMS[d.team] && D.TEAMS[d.team].color) || '#2f7de1',
          skill: 0.9, personality: 'balanced', shape: 'formula', formula: { team: d.team } })),
        player: { id: 'YOU', code: 'YOU', name: save.profile.name, color: save.team.color, shape: 'formula', formula: { team: 'you' } },
        formula: { session, length: 'short', laps, rules: {}, weather: { start: 'dry', changes: [] }, quali: { minutes: 5 }, radio: true } };
    },
    applySession: (st, save, session, s) => {
      st.weekend.done.push(session);
      const order = (s.formula && s.formula.order) || [];
      let got = 0;
      if (session === 'race' || session === 'sprint') for (const o of order) { const p = (session === 'race' ? pts : [8, 7, 6, 5, 4, 3, 2, 1])[o.place - 1] || 0; st.points[o.id] = (st.points[o.id] || 0) + p; if (o.id === 'YOU') got = p; }
      if (session === 'race') { st.round++; st.weekend = { round: st.round, done: [] }; st.budget += 900 * got; }
      return { notes: session === 'race' ? ['Prize money paid.'] : [], points: got, money: session === 'race' ? 900 * got : 0 };
    },
    standings: (st) => {
      const ds = [{ id: 'YOU', name: 'You', team: 'you' }, ...drivers.slice(0, 15)].map((d) => ({ id: d.id, name: d.name, team: d.team, points: st.points[d.id] || 0 })).sort((a, b) => b.points - a.points);
      const ts = ['you', ...teams].map((id) => ({ id, name: id === 'you' ? 'Your team' : (D.TEAMS && D.TEAMS[id] ? D.TEAMS[id].name : id), points: ds.filter((d) => d.team === id).reduce((s, d) => s + d.points, 0) })).sort((a, b) => b.points - a.points);
      return { drivers: ds, teams: ts };
    },
    startProject: (st, area) => { st.rd = st.rd || {}; const z = (D.RD_LEVELS || [])[st.rd[area] || 0] || { cost: 30000, rounds: 1 }; if (st.budget < z.cost) return { ok: false, error: 'Not enough budget.' };
      st.budget -= z.cost; st.spent += z.cost; st.rd[area] = (st.rd[area] || 0) + 1; st.projects.push({ area, arrive: st.round + z.rounds }); return { ok: true }; },
    market: () => drivers.slice(10, 14).map((d) => ({ ...d })),
    hire: (st, id, role) => { st.drivers[role] = id; return { ok: true }; },
    release: (st, role) => { st.drivers[role] = null; return { ok: true }; },
    sponsorOffers: () => Object.entries(D.SPONSORS || {}).slice(0, 3).map(([id, s]) => ({ ...s, id })),
    signSponsor: (st, id) => { st.sponsors.push(id); return { ok: true }; },
    setPlan: (st, who, plan) => { st.plans[who] = plan; return { ok: true }; },
    setOrders: (st, o) => { st.orders = o; return { ok: true }; },
    setSetup: (st, track, s) => { st.setups[track] = s; return { ok: true }; },
    endSeason: (st) => { st.season++; st.round = 1; st.points = {}; return { ok: true }; },
  };
}
const R = window.JarvisRacer;
if (!R.HOOKS.formula) {
  window.__fakes.push('rules');
  if (!R.MODES.includes('formula')) R.MODES.push('formula');
  R.HOOKS.formula = {
    maxField: 15,
    init(race, opts) {
      const F = opts.formula || {}; race.laps = opts.laps || 3;
      race.f = { session: F.session || 'race', sc: { state: 'none', laps: 0 }, quali: { left: 300, best: {} }, radio: F.radio !== false, boostZones: [{ detect: 40, from: 60, to: 120 }] };
      const ty = ['soft', 'medium', 'hard'];
      race.cars.forEach((c, i) => { c.f = { team: (c.formula && c.formula.team) || 'x', tyre: ty[i % 3], wear: 0.2, ers: 0.6, deploying: false, boostReady: true, boostOn: false,
        pit: { state: 'none', want: null, t: 0 }, stops: 0, penalty: 0, used: [], flag: null, dnf: false }; });
    },
    input(race, c, inp, you) {
      if (!c.ai && you) { if (you.box && !c.f.bx) c.f.pit.want = c.f.pit.want ? null : 'medium'; c.f.bx = !!you.box; c.f.deploying = !!you.shift; c.f.boostOn = !!you.nitro; }
      return inp;
    },
    post(race, dt) { if (race.state !== 'race') return; race.f.quali.left = Math.max(0, race.f.quali.left - dt); for (const c of race.cars) c.f.wear = Math.min(1, c.f.wear + dt * 0.002); },
    summary(race, out) {
      const order = R.standings(race);
      out.formula = { session: race.f.session, order: order.map((c, i) => ({ id: c.id, team: c.f.team, place: i + 1, time: 300 + i * 1.7, gapText: i ? '+' + (i * 1.7).toFixed(3) : '', laps: race.laps,
        best: 60 + i * 0.21, penalty: i === 4 ? 5 : 0, stops: 1, tyres: [c.f.tyre, 'hard'], dnf: false })), fastest: { id: order[2].id, time: 60.1 } };
    },
  };
}
"""

BROWSER = r"""
const { chromium, devices } = require(process.env.PW || 'playwright');
const fs = require('fs'), SHOTS = process.env.SHOTS || '', FAKE = fs.readFileSync(process.argv[3], 'utf8');
(async () => {
  const b = await chromium.launch(), errs = [], out = {};
  async function session(p, tag, o) {
    const shot = async (n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${tag}-${n}.png` }); };
    const click = async (name) => { await p.getByRole('button', { name, exact: true }).first().click(); await p.waitForTimeout(250); };
    const card = () => p.evaluate(() => document.querySelector('.race-card').textContent);
    const hscroll = () => p.evaluate(() => { const c = document.querySelector('.race-card'); return Math.max(document.documentElement.scrollWidth - window.innerWidth, c && !c.closest('[hidden]') ? c.scrollWidth - c.clientWidth : 0); });
    const tiny = () => p.evaluate(() => [...document.querySelectorAll('.race-stage *')].filter((e) => e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className + ':' + e.textContent.slice(0, 20)).slice(0, 5));
    const finish = async () => { await p.evaluate(() => window.JarvisRacer.view.race.events.push({ type: 'finish' })); await p.waitForTimeout(2600); };
    const s = { hscroll: [], tiny: [] }, check = async () => { s.hscroll.push(await hscroll()); s.tiny.push(...await tiny()); };
    await p.goto('file://' + process.argv[2]); await p.waitForTimeout(400);
    await p.addScriptTag({ content: FAKE }); s.fakes = await p.evaluate(() => window.__fakes);
    await click('Grand Prix Series'); await click('Start the series');
    s.hub = await card(); s.saved = await p.evaluate(() => !!JSON.parse(localStorage.getItem('kerbside-save-v3')).formula); await check(); await shot('hub');
    // Team HQ: every tab
    await click('Team HQ'); await check(); await shot('hq-car');
    const dev = p.locator('[data-area]').first(); if (await dev.count()) { await dev.click(); await p.waitForTimeout(250); }
    s.devToast = await p.evaluate(() => [...document.querySelectorAll('.race-toast')].map((t) => t.textContent).join(' | '));
    s.tabs = [];
    for (const t of ['drivers', 'sponsors', 'strategy']) { await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(250); s.tabs.push(await p.evaluate(() => document.querySelector('.race-tab.on').textContent)); await check(); await shot('hq-' + t); }
    await p.selectOption('#gp-orders', 'hold'); await p.waitForTimeout(150);
    s.orders = await p.evaluate(() => JSON.parse(localStorage.getItem('kerbside-save-v3')).formula.orders);
    await click('Back');
    await click('Calendar'); await p.waitForTimeout(400); await check(); await shot('calendar');
    s.calendar = await p.evaluate(() => [...document.querySelectorAll('.gp-calendar canvas.gp-cmap')].filter((c) => c.width > 50 && c.getContext('2d').getImageData(c.width / 2 - 40, 0, 80, c.height).data.some((v, i) => i % 4 === 3 && v > 0)).length);
    await click('Back');
    await click('Series settings'); await p.selectOption('#gp-length', 'short'); await check(); await click('Back');
    // the weekend, practice setup, a practice run with the HUD
    await click('Go to the weekend'); await check(); await shot('weekend'); s.weekend = await p.evaluate(() => document.querySelectorAll('.gp-sessions .race-li').length);
    await p.waitForTimeout(300); await shot('weekend-map');
    s.guide = await p.evaluate(() => { const c = document.querySelector('.gp-circuit canvas'); const L = c && c._gpMap; return { text: document.querySelector('.gp-circuit').textContent, marks: L ? L.marks.length : 0, w: c ? c.clientWidth : 0 }; });
    if (s.guide.marks) { const pt = await p.evaluate(() => { const c = document.querySelector('.gp-circuit canvas'), r = c.getBoundingClientRect(), m = c._gpMap.marks[0]; return [r.left + m.x, r.top + m.y]; });
      await p.mouse.click(pt[0], pt[1]); await p.waitForTimeout(150); s.tapCorner = await p.evaluate(() => document.querySelector('.gp-cornercap').textContent); }
    await click('Set up and run'); await p.click('#gp-set-wing [data-v="2"]'); await p.waitForTimeout(150);
    s.hint = await p.evaluate(() => document.querySelector('.gp-hint').textContent); await check(); await shot('practice');
    await click('Run practice'); await p.waitForTimeout(800);
    s.racing = await p.evaluate(() => window.JarvisRacer.view.race.mode);
    await p.waitForFunction(() => window.JarvisRacer.view.race.state === 'race', null, { timeout: 20000 }); await p.waitForTimeout(700);
    s.live = await p.evaluate(() => { const m = document.querySelector('.gp-map'), r = m && m.getBoundingClientRect(); return { on: !!m && !!r.width, mini: document.querySelector('.race-mini').hidden, inView: !!r && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 }; });
    s.hud = await p.evaluate(() => ({ tower: document.querySelectorAll('.gp-row').length, std: document.querySelector('.race-tower').hidden, mode: document.querySelector('.race-modetext').textContent,
      meters: [...document.querySelectorAll('.race-meter')].map((m) => m.className), pads: [...document.querySelectorAll('.gp-pad')].map((x) => x.textContent) }));
    await shot('practice-hud');
    await finish(); s.practice = await card(); await check(); await shot('practice-results');
    s.hudGone = await p.evaluate(() => !document.querySelector('.gp-hud') && !document.querySelector('.gp-pad') && !document.querySelector('.race-mini').hidden);
    await click('Continue');
    // qualifying, then the race through the strategy screen
    await click('Run qualifying'); await p.waitForTimeout(600); await finish(); s.quali = await card(); await check(); await shot('quali-results'); await click('Continue');
    await click('Strategy and race'); await check(); await shot('strategy'); s.strategy = await card();
    await click('Start the race');
    await p.waitForFunction(() => window.JarvisRacer.view.race.state === 'race', null, { timeout: 20000 }); await p.waitForTimeout(500);
    await p.keyboard.press('KeyB'); await p.waitForTimeout(300);
    s.boxB = await p.evaluate(() => (window.JarvisRacer.view.race.cars[0].f.boxReq || window.JarvisRacer.view.race.cars[0].f.pit.want || null));
    await p.evaluate(() => window.JarvisRacer.view.race.events.push({ type: 'radio', from: 'engineer', text: 'Box this lap, box this lap. Mediums are ready.' }));
    await p.waitForTimeout(150); s.caption = await p.evaluate(() => document.querySelector('.gp-radio').textContent);
    await p.evaluate(() => { const r = window.JarvisRacer.view.race; r.f.sc.state = 'sc'; r.events.push({ type: 'sc', state: 'sc' }); });
    await p.waitForTimeout(500);
    s.radio = await p.evaluate(() => ['.gp-radio', '.gp-flag', '.gp-pit'].map((q) => document.querySelector(q).textContent));
    await check(); await shot('race-hud');
    if (o.touch) { await p.tap('.gp-pad.box'); await p.waitForTimeout(300); s.boxTap = await p.evaluate(() => (window.JarvisRacer.view.race.cars[0].f.boxReq || window.JarvisRacer.view.race.cars[0].f.pit.want || null)); }
    await p.keyboard.press('KeyP'); await p.waitForTimeout(300); s.pause = await card(); await shot('pause');
    await click('Resume'); await p.waitForTimeout(200);
    await finish();
    const sb = await p.evaluate(() => { const r = document.querySelector('.race-stage').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await p.mouse.click(sb[0], sb[1]); await p.waitForSelector('.gp-results', { timeout: 6000 }); await p.waitForTimeout(300);
    s.results = await card(); await check(); await shot('race-results');
    await click('Standings'); await check(); await shot('standings'); s.standings = await card();
    await click('Continue'); s.round2 = await card(); await shot('hub-round2');
    await click('Start a new series'); s.confirm = await p.evaluate(() => document.querySelector('.gp-confirm').textContent);
    return s;
  }
  const watch = (p) => { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); return p; };
  out.desk = await session(watch(await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage()), 'desk', {});
  out.phone = await session(watch(await (await b.newContext({ ...devices['iPhone 13'] })).newPage()), 'phone', { touch: true });
  console.log(JSON.stringify({ ...out, errs })); await b.close();
})();
"""


def test_formula_screens_and_hud_in_a_real_browser(tmp_path):
    if not NODE:
        pytest.skip("node not installed")
    if subprocess.run([NODE, "-e", "require.resolve(process.env.PW || 'playwright')"], capture_output=True).returncode:
        pytest.skip("Playwright isn't installed (browser checks are optional)")
    site = tmp_path / "site"
    site.mkdir()
    shutil.copy(ROOT / "games/kerbside/index.html", site / "index.html")
    for f in STATIC.glob("racer*"):
        shutil.copy(f, site / f.name)
    shutil.copytree(STATIC / "fonts", site / "fonts")
    script, fake = tmp_path / "check.js", tmp_path / "fake.js"
    script.write_text(BROWSER)
    fake.write_text(FAKE)
    out = subprocess.run([NODE, str(script), str(site / "index.html"), str(fake)], capture_output=True, text=True, timeout=600, cwd=tmp_path, env={**os.environ})
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.loads(out.stdout.strip().splitlines()[-1])
    assert r["errs"] == [], r["errs"]
    for k in ("desk", "phone"):
        s = r[k]
        assert "Grand Prix Series" in s["hub"] and "Round 1 of 8" in s["hub"] and s["saved"]
        assert max(s["hscroll"]) <= 1, s["hscroll"]                                 # no sideways scrolling
        assert s["tiny"] == [], s["tiny"]                                           # nothing under 12px
        assert s["tabs"] == ["Drivers", "Sponsors and budget", "Strategy"] and s["orders"] == "hold"
        assert s["devToast"]                                                        # a project started (or the reason it can't)
        assert s["calendar"] == 8, s["calendar"]                                      # a diagram for every round
        assert s["guide"]["marks"] >= 4 and " km" in s["guide"]["text"] and "Lap record" in s["guide"]["text"] and "Sector 1" in s["guide"]["text"]
        assert s["tapCorner"].startswith("Turn ")                                     # tapping a number names the corner
        assert s["live"]["on"] and s["live"]["mini"] and s["live"]["inView"]           # the live map replaces the minimap
        assert s["weekend"] >= 3 and "Maximum wing" in s["hint"]
        assert s["racing"] == "formula"
        assert s["hud"]["tower"] >= (10 if k == "desk" else 3) and s["hud"]["std"] and any("ers" in m for m in s["hud"]["meters"])
        assert s["hud"]["pads"] == ["BOX", "ERS"]
        assert s["boxB"]                                                            # B asks for a stop
        assert "ENGINEER: Box this lap" in s["caption"] and "RACE CONTROL:" in s["radio"][0] and "Safety car" in s["radio"][1] and "Box requested" in s["radio"][2]
        assert "Resume" in s["pause"] and "Quit to the weekend" in s["pause"]
        assert "Engineer's feedback" in s["practice"] and s["hudGone"]
        assert "Qualified P" in s["quali"] and "Your plan" in s["strategy"]
        assert not any("null" in s[n] or "undefined" in s[n] or "NaN" in s[n] for n in ("hub", "practice", "quali", "strategy", "results", "standings"))
        assert "Standings" in s["results"] and "Drivers" in s["standings"]
        assert "Round 2 of 8" in s["round2"] and "Start over?" in s["confirm"]
    assert not r["phone"]["boxTap"]                                                 # the BOX pad cancels the stop again
