# Grand Prix Series — build spec

An original open-wheel championship inside Kerbside Grand Prix. **Not Formula 1**: no real series name, teams,
drivers, sponsors or circuits. Everything is fictional and original.

The player is a **team boss and driver**: they run their own team (named and coloured like `save.team`), drive one
car, hire the teammate, develop the car, sign sponsors and set strategy.

## Decisions (from the user)

- A new main-menu mode, **Grand Prix Series**, inside Kerbside. It shares controls, settings and the save.
- Weekends: **practice → qualifying → (sprint on rounds 3 and 6) → race**.
- Race rules: tyre compounds and pit stops (must use two dry compounds in a dry race); overtake boost (within 1 s at
  a detection point → less drag in the next zone); ERS battery (harvest under braking, deploy for power); safety car,
  virtual safety car, yellow and blue flags; penalties (track limits, causing a collision); front-wing damage.
- Extras: changing weather with intermediate and wet tyres; team radio (spoken + captions); car setup per track
  (wing, gearing, brake balance, ride height) tried in practice; sprint weekends.
- Season: **8 rounds on 8 new circuits** (keys `gp-1` … `gp-8`, in calendar order).
- Race length chosen per race: short 5 laps, medium 10, long 20. Tyre wear and battery scale so strategy works at
  every length (a dry race always needs one stop).
- Team boss: car development (aero, engine, chassis, reliability), driver market, sponsors and a budget cap,
  teammate strategy and team orders.

## Field and points

- 8 teams × 2 cars = **16 cars**: the player's team (`id: "you"`, the player is driver `"YOU"`, their teammate a
  hired driver) and 7 fictional rival teams.
- Points: race 25 18 15 12 10 8 6 4 2 1 (top 10), +1 for fastest lap if in the top 10. Sprint 8 7 6 5 4 3 2 1.
- Speeds: the game's units/s × 0.36 = km/h (as the speedometer shows).

## Files and owners (each agent edits only its own files)

| File | Global (browser) / `module.exports` (Node) | Owner |
|---|---|---|
| `static/racer-formula-tracks.js` | adds `gp-1`…`gp-8` to `JarvisRacer.TRACKS`; exports `KerbsideFormulaTracks` | Circuits |
| `static/racer-formula.js` | registers `JarvisRacer.HOOKS.formula`; exports `KerbsideFormula` | Race rules |
| `static/racer-formula-data.js` | `KerbsideFormulaData` | Career |
| `static/racer-formula-career.js` | `KerbsideFormulaCareer` | Career |
| `static/racer-formula-view.js` | `KerbsideFormulaView` | Screens |
| `static/racer-formula-ui.js` | `KerbsideFormulaUI` | Screens |
| `static/racer-formula.css` | styles | Screens |
| `tests/test_racer_formula_<area>.py` | tests | each agent its own |

Load order (already wired into both pages, the server allow-list and the zip): racer-data, racer-career, racer-audio,
racer, racer-modes, **racer-formula-tracks, racer-formula-data, racer-formula-career, racer-formula,
racer-formula-view, racer-formula-ui**, racer-render, racer-ui. Every module uses the same UMD pattern as
`racer-modes.js` (`(function (root) { … })(typeof window !== "undefined" ? window : globalThis)`, `require` in Node).

Shared files are **not** to be edited by agents. Their plug-in points already exist:

- `racer.js` physics: per-car `c.gripF`, `c.powerF`, `c.dragF` (multipliers, default 1) and `c.limit` (a speed
  limiter in units/s, falsy = none). The AI respects all four. `c.wear` (0–1) costs up to 30% grip as before.
  `race.rules.nitro` etc. come from `opts.rules`.
- `racer-render.js` calls, only when `race.mode === "formula"`:
  - `KerbsideFormulaView.drawWorld(ctx, race, { time, G, me })` each frame in world space, after the track marks.
  - `KerbsideFormulaView.hud(race, me, { ui, text, meters, G })` each frame. `ui.modebox` is shown; `ui.stage` is
    the race stage element for any extra overlay; `meters([{ cls, label, v (0–1), hot, text }])` fills the panel.
  - `KerbsideFormulaView.event(e, { race, banner(text, ms, warn), status(text), ann(text, pri), G })` for every
    race event. `ann` speaks with the announcer when sound and the announcer are on.
  - Player input reaches the rules as `you` in `step(race, dt, you)`: `{ steer, thr, brk, nitro, shift, hb }`. In
    this mode **`nitro` = overtake boost** (Space / Shift / NOS pad), **`shift` = deploy ERS while held** (E / Q),
    and **`box`** = request a pit stop. `G.keys.box` is set by the view's own BOX button and by the B key (the
    view adds its own key listener for B and toggles `G.keys.box` for one frame — the renderer passes `box: !!k.box`).
- `racer-ui.js`: the main menu shows **Grand Prix Series** when `KerbsideFormulaUI` exists and calls
  `KerbsideFormulaUI.hub(kit)`, which returns a screen element. `kit` = `{ el, btn, chip, frame, show, back, toast,
  persist, select, money, fmt, uid, portraitOf, view, audio, D, C, R, save (getter), mainMenu(), settings() }`.
  `show(fn)` takes a function returning a screen; `frame(title, eyebrow, [children], opts)` builds one. Races start
  with `view.start(newRaceOpts, { pause, event, end(summary) })` exactly like `run()` in racer-ui.js.
- `racer-career.js` keeps `save.formula` (null until the player starts the series) and calls
  `KerbsideFormulaCareer.validate(raw)` on every load; New Game+ keeps it.

## Tracks (Circuits agent) — `JarvisRacer.TRACKS["gp-N"]`

Same shape as the existing tracks (`name`, `blurb`, `decor`, `ctrl`: closed Catmull-Rom control points), plus:

```js
gp: {
  place: "fictional town, fictional country",  // shown on screens
  laps: { short: 5, medium: 10, long: 20 },      // may differ per track so race time is similar
  pitSide: 1 | -1,                                // which side of the main straight the pit lane is on (normal sign)
  pitIn: 0.93, pitOut: 0.06,                      // lap fractions (0–1) where the pit lane leaves and rejoins
  boxes: 0.985,                                   // lap fraction of the pit boxes (team boxes spread around it)
  sectors: [0.33, 0.67],                          // sector boundaries as lap fractions
  boost: [{ detect: 0.80, from: 0.86, to: 0.97 }, …],   // 1–3 overtake-boost zones on straights
  character: "fast" | "technical" | "street" | "mixed", // for setup advice and radio
  rain: 0.0–0.6,                                  // chance of rain during a weekend
}
```

- Index from fraction: `Math.round(frac * t.N) % t.N`. The start/finish line is index 0.
- Use only decors `"park"`, `"water"`, `"rock"` (not `"city"`: its walls sit too close for a pit lane).
- Keep control points inside 3,400 × 2,800 (the world picture is one canvas; phones have size limits).
- The grid of 16 is laid back from the line (`t.slots(16)`: 5 points apart); the main straight before the line must
  hold it.
- Each track must be raceable by the existing AI: 16 formula cars complete 3 laps without anyone getting stuck.

## Race rules (Race rules agent) — `HOOKS.formula`, `newRace({ mode: "formula", formula: F, … })`

`F` (built by the career): `{ session: "practice"|"quali"|"sprint"|"race", length: "short"|"medium"|"long",
laps, rules: { tyres, boost, ers, safetyCar, flags, penalties, damage, mustTwoCompounds }, weather: { start:
"dry"|"rain", changes: [{ at: seconds, to }] }, quali: { minutes }, radio: true }`.

Each field entry and `opts.player` may carry `formula: { team, startTyre, plan: [{ lap, tyre }], setup: { wing,
gear, brake, ride } (each −2…+2), ratings: { pace, racecraft, tyre, wet } (0–100), reliability (0–1), orders }`.

Per-car state lives on `c.f`: `{ team, tyre: "soft"|"medium"|"hard"|"inter"|"wet", wear: 0–1, tyreLaps, used: [],
ers: 0–1, deploying, boostReady, boostOn, pit: { state: "none"|"in"|"stopped"|"out", want: tyre|null, t },
stops, penalty: seconds, strikes, wing: 0–1, flag: null|"yellow"|"blue", dnf: false }`.

Race-level state on `race.f`: `{ session, sc: { state: "none"|"sc"|"vsc"|"in", laps }, pitIdx: { in, out, box },
boostZones: [{ detect, from, to }] (indexes), sectors, quali: { left, best: { id: s } }, weather }`.

Events (pushed to `race.events`): `{ type: "radio", text, from: "engineer"|"control", pri }`,
`{ type: "flag", flag: "yellow"|"green"|"blue"|"sc"|"vsc"|"chequered" }`, `{ type: "penalty", id, seconds, why }`,
`{ type: "pitstop", id, tyre, secs }`, `{ type: "boost", on }`, `{ type: "sc", state }`, `{ type: "dnf", id, why }`.

`summary(race, out)` sets `out.formula = { session, order: [{ id, team, place, time, gapText, laps, best,
penalty, stops, tyres, dnf }], fastest: { id, time }, grid?: [ids] (quali) }`.

Tyres (dry track, per-lap wear at medium length; scaled by `10 / laps`): soft ×1.06 grip, wears 2× medium;
medium ×1.00; hard ×0.96, wears 0.6×. Intermediates and wets for rain. A dry race needs two dry compounds.

## Career (Career agent) — `KerbsideFormulaCareer`

Pure logic, testable in Node. Key functions (names fixed; add more as needed):

- `fresh(save)` → new series state for the player's team; `validate(raw)` → state or `null` (never throws, drops
  unknown keys, clamps numbers, versioned with `v`).
- `calendar()` → `[{ round, track: "gp-N", sprint }]` (sprint on rounds 3 and 6).
- `sessionConfig(state, save, session)` → the full `newRace` opts (mode "formula", track, laps, 16-car field with
  specs, the player entry, weather, `formula: F`).
- `applySession(state, save, session, summary)` → updates grid, points, prize money and progress; returns
  `{ notes: [], points, money }`. Duplicate results (same race id) are ignored.
- `standings(state)` → `{ drivers: [...], teams: [...] }`.
- Team boss: `startProject(state, area)`, `market(state)`, `hire(state, driverId, role)`, `release(state, role)`,
  `sponsorOffers(state)`, `signSponsor(state, id)`, `setPlan(state, who, plan)`, `setOrders(state, orders)`,
  `setSetup(state, track, setup)`, `endSeason(state)`.
- Data (`KerbsideFormulaData`): 7 rival teams, ~20 drivers with ratings, the base formula car spec (faster than
  S-class road cars), R&D areas and costs, sponsors, points tables.

## Screens (Screens agent) — `KerbsideFormulaUI`, `KerbsideFormulaView`

- Hub: season and round, next weekend, standings, Team HQ, calendar, race-length setting, radio on/off, start/reset.
- Team HQ: Car (R&D projects), Drivers (market, teammate, reserve), Sponsors and budget, Strategy (teammate plan,
  team orders).
- Weekend: practice (setup, then a run), qualifying, sprint, race; pre-race strategy (start tyre, stops); results
  and standings after each session.
- In race (view): position tower with gaps, tyre and wear, ERS bar, boost state, flags, penalties, pit status,
  radio captions; BOX and ERS buttons on touch (NOS = boost). Drawn pit lane, boxes, boost-zone markers, safety car.

## House rules (all agents)

- Vanilla JS, no dependencies, no external assets, no images (Canvas 2D only). No inline styles or scripts in HTML
  (use the CSSOM: `el.style.x = …` is fine). No text under 12 px. Original fictional content only.
- Write tests as pytest files that run Node snippets (see `tests/test_racer_modes.py` for the pattern). pytest may
  not be installed in this session; run the same Node code directly to check it, and say so.
- Never report a check as passed unless you ran it. Never commit or push.

## Graphics (four more agents) — the look of a Formula-style driving game

The user wants this to feel like a modern single-seater racing game. Decisions: a **tilted chase camera** (the view
leans into perspective behind your car, the track stretching ahead), **detailed cars**, **Grand Prix circuit
scenery** and **effects**. The broadcast-style HUD stays with the Screens agent.

| File | Global | Owner | Called from racer-render.js |
|---|---|---|---|
| `static/racer-formula-art.js` | `KerbsideFormulaArt` | Car art | `drawCar(ctx, c, o, { G, glowSprite })` for any car with `c.shape === "formula"` (replaces the normal car drawing; draw in world space at c.x, c.y, angle c.a; `o.ghost`, `o.lights`, c.look / c.color / c.num / c.steerIn / c.brakeOn / c.boost / c.dmg / c.wheelPh, and `c.f` from the rules: `wing` damage, `boostOn`, `tyre`) |
| `static/racer-formula-scenery.js` | `KerbsideFormulaScenery` | Scenery | `props(t, { add, rand, far, tooClose, TW, SP })` when building a gp track's 2.5D props; `paintWorld(g, t, { tod, wet, sun, rand, path, offsetPath, TW, SP, D })` at the end of the static world picture (g is already translated to world coordinates); `drawLive(ctx, race, { layer: "ground" \| "above", time, night, dusk, tod, q, cx, cy, radius, G, z })` every frame |
| `static/racer-formula-fx.js` | `KerbsideFormulaFX` | Effects | `update(dt, race, { emit, K, G })` every frame (emit(kind, x, y, vx, vy, life, size, col) with K = { smoke, dust, spark, spray, confetti, flame, splash } feeds the shared particles, or keep your own pool); `draw(ctx, race, { layer, … })` in the two layers above |
| `static/racer-formula-camera.js` | `KerbsideFormulaCamera` | Camera | `apply(cam, { W, H, dt, focus, ui, G, active })` every frame right after the normal camera: may change `cam.eyeX/eyeY/z/rot` and set `cam.reach` (multiplies the drawing radius), and owns the CSS 3D tilt of `ui.cv` (the race canvas) and any sky/horizon element in `ui.stage`; when `active` is false it must restore everything |

- Field entries for formula cars use `shape: "formula"` (the career builds them; without the art module they fall
  back to the normal open-wheel body).
- Performance budget: the worst case (16 cars, rain, night, Medium quality) must stay near 60 fps in the headless
  browser where today's game does. Measure before and after; respect `G.q` (quality flags) and `G.reduce` (reduced
  motion: no tilt, no shake).
- Everything drawn with Canvas 2D (and CSS transforms for the tilt), no images, no external assets.

## Realism round — "much better maps and much more realistic graphics"

The user wants the circuits and the graphics to be far more realistic. Six agents, each owning its files:

| Agent | Files | Job |
|---|---|---|
| World tiles | `racer-render.js` (world-picture code only: paintWorld/loadWorld and where the world picture is drawn) | Split the static world picture into tiles (≤ 2048 px each, built lazily near the camera and evicted far away) so circuits can be real-sized (world up to about 12,000 × 9,000 units) without hitting phone canvas limits. Every existing hook stays. |
| Circuits | `racer-formula-tracks.js`, its test | Redesign gp-1…gp-8 as believable, full-size modern Grand Prix circuits (laps of about 60–90 s for the AI) with real corner vocabulary. |
| Ground | `racer-formula-ground.js` (new, global `KerbsideFormulaGround`) | `paintBase(g, t, o)` paints the GP ground: grass, gravel, painted run-off, asphalt with aggregate and wear, kerbs, lines, rubber; returns true to replace the standard ground. |
| Lighting | `racer-formula-light.js` (new, global `KerbsideFormulaLight`) | `post(ctx, race, o)` over the finished frame: colour grading per time of day and weather, sun glare/bloom, floodlight pools at night, wet sheen, lens rain. Screen space; set your own transform (`ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0)` for CSS pixels) and restore state. |
| Car art | `racer-formula-art.js` | More realistic materials and lighting on the single-seaters. |
| Scenery | `racer-formula-scenery.js` | Denser, more realistic landscape and venues. |
| Maps | `racer-formula-ui.js`, `racer-formula-view.js`, `racer-formula.css` | Proper circuit maps: weekend/calendar track diagrams with corner numbers, sectors, boost zones, pit lane; a better in-race map. |

- **Tiles and painting**: `paintBase` and the scenery's `paintWorld` may be called once per tile with `o.tile = { x, y, w, h }` (world units) and `g` already translated: draw everything that touches the tile (use it to skip far-away work). Output must be identical whether the world is painted whole or in tiles.
- **Performance is part of "perfect"**: a 16-car night race in rain on Medium must not get slower than it is now (about 20–25 fps in the CPU-only test browser); measure before and after, and say so if you can't hold it.
