"use strict";
// Kerbside Grand Prix — Grand Prix Series career: you run a team and drive one of its cars. Pure functions over a
// plain state object (save.formula), so Node can test every rule: the season and its weekends (practice, qualifying,
// a sprint on rounds 3 and 6, the race), race configs for racer.js (16 cars, specs from each team's development,
// strategies, weather), points and standings, prize money and the budget cap, development projects that arrive
// rounds later, the driver market and contracts, sponsors with goals, team orders, setups, the winter (AI teams
// develop, drivers age, contracts end, the market moves) and a validator that repairs anything loaded.
// Results are counted once per race id, so a double click or a reload can't score twice.
(function (root) {
  const NODE = typeof module !== "undefined" && module.exports;
  const FD = NODE ? require("./racer-formula-data.js") : root.KerbsideFormulaData;
  const R = NODE ? require("./racer.js") : root.JarvisRacer;
  if (NODE) { try { require("./racer-formula-tracks.js"); } catch (e) { /* circuits not available: fall back to the Kerbside tracks */ } }

  const V = 1, SESSIONS = ["practice", "quali", "sprint", "race"], LENGTH_KEYS = Object.keys(FD.LENGTHS);
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  const int = (v, d, lo, hi) => Math.round(num(v, d, lo, hi));
  const str = (v, d, max = 40) => (typeof v === "string" ? v.slice(0, max) : d);
  const bool = (v, d) => (typeof v === "boolean" ? v : d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const COLOR = /^#[0-9a-f]{6}$/i, ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
  const money = (v) => (v < 0 ? "−₭" : "₭") + Math.abs(Math.round(v)).toLocaleString("en-US");
  const r500 = (v) => Math.round(v / 500) * 500;
  function hash(...parts) { let h = 2166136261; for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; }
  function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const avg = (d) => (d.pace + d.racecraft + d.tyre + d.wet) / 4;
  const ratingsOf = (d) => ({ pace: d.pace, racecraft: d.racecraft, tyre: d.tyre, wet: d.wet });
  const dim = (v) => clamp((100 - v) / 25, 0.25, 1);   // development gains shrink near 100
  const PERSONAS = ["balanced", "aggressive", "defensive", "technical", "opportunistic"];
  const ART = { len: 1.06 }, VOICE = { cyl: 10, idle: 92, span: 240, rasp: 0.22 };

  // ---------------------------------------------------------------- Calendar and tracks
  const T = () => (R && R.TRACKS) || {};
  const trackFor = (round) => { const k = "gp-" + round; return T()[k] ? k : FD.FALLBACK_TRACKS[(round - 1) % FD.FALLBACK_TRACKS.length]; };
  const gpOf = (key) => (T()[key] && T()[key].gp) || {};
  function lapsFor(key, length) { const L = gpOf(key).laps; return int(L && L[length], FD.LENGTHS[length] || 10, 1, 60); }
  function calendar() {
    return Array.from({ length: FD.ROUNDS }, (_, i) => {
      const round = i + 1, track = trackFor(round), t = T()[track] || {}, g = gpOf(track);
      return { round, track, sprint: FD.SPRINT_ROUNDS.includes(round), name: t.name || track, place: g.place || "", character: g.character || "mixed",
        rain: num(g.rain, 0.15, 0, 1), laps: { short: lapsFor(track, "short"), medium: lapsFor(track, "medium"), long: lapsFor(track, "long") } };
    });
  }
  const sessionsOf = (round) => ["practice", "quali", ...(FD.SPRINT_ROUNDS.includes(round) ? ["sprint"] : []), "race"];

  // ---------------------------------------------------------------- Drivers
  function poolEntry(src) {
    return { code: src.code, name: src.name, num: src.num, nation: src.nation, age: src.age, pace: src.pace, racecraft: src.racecraft, tyre: src.tyre,
      wet: src.wet, style: src.style, salary: src.salary, team: src.team || null, until: src.until || 0, bio: src.bio || "", junior: !!src.junior, helmet: src.helmet || "#f4f4f4" };
  }
  // What a driver asks a season: by ratings and age, more after a good season (place in last season's drivers' table).
  function askOf(d, place) {
    const base = 8000 + Math.pow(Math.max(0, avg(d) - 70), 1.7) * 700, bonus = place && place <= 3 ? 1.35 : place && place <= 8 ? 1.15 : 1, age = d.age <= 23 ? 0.85 : d.age >= 35 ? 0.8 : 1;
    return r500(Math.max(10000, base * bonus * age));
  }
  const mine = (st, id) => id === "YOU" || st.drivers.mate === id || st.drivers.reserve === id;
  function teamOf(st, id) { if (id === "YOU") return "you"; const d = st.pool[id]; return d ? d.team : null; }
  const seatsOf = (st, team) => Object.keys(st.pool).filter((id) => st.pool[id].team === team);
  const freeAgents = (st) => Object.keys(st.pool).filter((id) => !st.pool[id].team).sort((a, b) => avg(st.pool[b]) - avg(st.pool[a]));
  // Two drivers in every rival team (a validated or moved-around pool is put right here); your drivers are "you".
  function fixSeats(st, rand, moves) {
    for (const id of Object.keys(st.pool)) { const d = st.pool[id]; if (d.team === "you" && !mine(st, id)) d.team = null; if (d.team && d.team !== "you" && !FD.TEAMS[d.team]) d.team = null; }
    for (const role of ["mate", "reserve"]) { const id = st.drivers[role]; if (id && st.pool[id]) st.pool[id].team = "you"; else st.drivers[role] = null; }
    const R2 = rand || rng(hash(st.seed, st.season, "seats"));
    for (const team of FD.TEAM_IDS.slice().sort((a, b) => FD.TEAMS[b].budget - FD.TEAMS[a].budget)) {
      let seats = seatsOf(st, team);
      while (seats.length > 2) { const drop = seats.sort((a, b) => avg(st.pool[a]) - avg(st.pool[b]))[0]; st.pool[drop].team = null; st.pool[drop].until = 0; seats = seatsOf(st, team); }
      while (seats.length < 2) {
        let free = freeAgents(st);
        if (!free.length) free = [newJunior(st, R2)];
        // the richest teams take the best driver going; the poorer ones whoever they can afford
        const pick = FD.TEAMS[team].budget >= 250000 || free.length < 3 ? free[0] : free[Math.min(free.length - 1, 1 + Math.floor(R2() * 2))];
        const d = st.pool[pick]; d.team = team; d.until = st.season + 1; d.salary = askOf(d);
        if (moves) moves.push(`${d.name} joins ${FD.TEAMS[team].name}.`);
        seats = seatsOf(st, team);
      }
    }
  }
  function newJunior(st, rand) {
    let id = "", name = "", k = 0;
    do {
      const f = FD.JUNIOR_NAMES.first[Math.floor(rand() * FD.JUNIOR_NAMES.first.length)], l = FD.JUNIOR_NAMES.last[Math.floor(rand() * FD.JUNIOR_NAMES.last.length)];
      name = f + " " + l; id = (l + "-" + f).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24); k++;
    } while ((st.pool[id] || Object.values(st.pool).some((d) => d.name === name)) && k < 60);
    if (st.pool[id]) id = ("jr-" + st.season + "-" + Object.keys(st.pool).length).slice(0, 24);
    const used = new Set(Object.values(st.pool).map((d) => d.num)); let n = 10 + Math.floor(rand() * 89); for (let i = 0; used.has(n) && i < 99; i++) n = n % 98 + 2;
    const r = (lo, hi) => Math.round(lo + rand() * (hi - lo));
    const d = { code: name.split(" ")[1].slice(0, 3).toUpperCase(), name, num: n, nation: FD.NATIONS[Math.floor(rand() * FD.NATIONS.length)], age: r(18, 21),
      pace: r(74, 84), racecraft: r(66, 78), tyre: r(68, 80), wet: r(68, 82), style: PERSONAS[Math.floor(rand() * PERSONAS.length)], salary: 0, team: null, until: 0,
      bio: "A junior champion stepping up to the series.", junior: true, helmet: FD.HELMET_COLOURS[Math.floor(rand() * FD.HELMET_COLOURS.length)] };
    d.salary = askOf(d); st.pool[id] = d; return id;
  }
  const playerRatings = (save) => {
    const xp = save && typeof save.xp === "number" ? save.xp : 0, lv = Math.min(50, Math.floor(Math.sqrt(Math.max(0, xp) / 120)) + 1), r = Math.round(72 + lv * 0.45);
    return { pace: r, racecraft: r, tyre: r, wet: r };
  };

  // ---------------------------------------------------------------- A new series
  function fresh(save) {
    const team = (save && isObj(save.team) && save.team) || {}, created = save && typeof save.created === "number" ? save.created : Date.now();
    const st = { v: V, seed: hash("gp", created) % 2147483646 + 1, season: 1, round: 1, seasonOver: false, settings: { length: "medium", radio: true },
      team: { name: (str(team.name, "", 24) || "").trim() || "Your team", color: COLOR.test(team.color || "") ? team.color : "#e9c44a", color2: COLOR.test(team.color2 || "") ? team.color2 : "#14100a" },
      car: Object.fromEntries(FD.AREAS.map((k) => [k, { level: 0, perf: FD.PLAYER_PERF[k] }])),
      budget: FD.START_BUDGET, cap: { limit: FD.BUDGET_CAP, spent: 0 },
      drivers: { you: "YOU", mate: null, reserve: null }, you: { ratings: playerRatings(save) },
      pool: Object.fromEntries(Object.entries(FD.DRIVERS).map(([id, d]) => [id, poolEntry(d)])),
      rivals: Object.fromEntries(FD.TEAM_IDS.map((t) => [t, { ...FD.TEAMS[t].perf }])),
      points: { drivers: {}, teams: {} }, stats: {}, results: [], weekend: null, projects: [], sponsors: [],
      plans: {}, orders: "free", setups: {}, seen: [], history: [], news: [] };
    // your first teammate: the quickest free agent whose ask fits a new team
    const first = freeAgents(st).filter((id) => st.pool[id].salary <= 32000).sort((a, b) => st.pool[b].pace - st.pool[a].pace)[0] || freeAgents(st)[0];
    if (first) { const d = st.pool[first]; d.team = "you"; d.until = 2; st.drivers.mate = first; }
    fixSeats(st);
    startWeekend(st);
    news(st, `${st.team.name} join the series.${first ? " " + st.pool[first].name + " signs as your teammate." : ""}`);
    return st;
  }
  function news(st, text) { st.news.push({ season: st.season, round: Math.min(st.round, FD.ROUNDS + 1), text: String(text).slice(0, 160) }); if (st.news.length > 20) st.news.splice(0, st.news.length - 20); }

  // ---------------------------------------------------------------- The weekend: weather and state
  // A weekend's weather is fixed when it begins (from the circuit's chance of rain): dry, wet throughout, rain
  // arriving during the race, or a wet start that dries out.
  function weekendWeather(st, round) {
    const track = trackFor(round), rain = num(gpOf(track).rain, 0.15, 0, 1), rand = rng(hash(st.seed, "wx", st.season, round)), r = rand(), k = rand();
    const pattern = r >= rain ? "dry" : k < 0.35 ? "wet" : k < 0.7 ? "arrives" : "drying";
    const at = 0.3 + rand() * 0.3;
    const forecast = { dry: rain < 0.12 ? "Dry all weekend" : "Dry, despite the clouds", wet: "Rain all weekend", arrives: "Dry to start, rain expected during the race", drying: "Wet early, drying through the weekend" }[pattern];
    return { pattern, at: +at.toFixed(2), forecast };
  }
  function startWeekend(st) {
    if (st.round > FD.ROUNDS) { st.weekend = null; return; }
    const w = weekendWeather(st, st.round);
    st.weekend = { round: st.round, done: {}, grid: [], weather: w, forecast: w.forecast, feedback: [], teamPts: 0, practice: null };
  }
  const ensureWeekend = (st) => { if (!st.weekend || st.weekend.round !== st.round) startWeekend(st); return st.weekend; };
  function lapEstimate(key) { try { const t = R.track(key); return (t.N * R.SP) / 720; } catch (e) { return 20; } }
  function sessionWeather(st, session, laps, track) {
    const w = (ensureWeekend(st) || { weather: { pattern: "dry" } }).weather, dur = laps * lapEstimate(track), early = session === "practice" || session === "quali";
    switch (w.pattern) {
      case "wet": return { start: "rain", changes: [] };
      case "arrives": return session === "race" ? { start: "dry", changes: [{ at: Math.round(dur * w.at), to: "rain" }] } : { start: "dry", changes: [] };
      case "drying": return early ? { start: "rain", changes: [] } : { start: "rain", changes: [{ at: Math.round(dur * (session === "sprint" ? 0.5 : w.at)), to: "dry" }] };
      default: return { start: "dry", changes: [] };
    }
  }

  // ---------------------------------------------------------------- Specs, setups and strategies
  const teamPerf = (st, team) => (team === "you" ? Object.fromEntries(FD.AREAS.map((k) => [k, st.car[k].perf])) : st.rivals[team] || FD.TEAMS[team].perf);
  const teamSpec = (st, team) => FD.carSpec(teamPerf(st, team));
  const charOf = (track) => gpOf(track).character || "mixed";
  const setupFor = (st, track) => { const s = st.setups[track]; return s ? { ...s } : { wing: 0, gear: 0, brake: 0, ride: 0 }; };
  // An AI team runs close to the ideal setup (the better funded, the closer).
  function aiSetup(track, team, rand) {
    const ideal = FD.idealSetup(track, charOf(track)), miss = FD.TEAMS[team] && FD.TEAMS[team].budget > 250000 ? 0.15 : 0.35, out = {};
    for (const k of FD.SETUP_KEYS) out[k] = clamp(ideal[k] + (rand() < miss ? (rand() < 0.5 ? -1 : 1) : 0), -2, 2);
    return out;
  }
  const atLap = (frac, laps) => clamp(Math.round(frac * laps), 1, Math.max(1, laps - 1));
  // A varied plan per car: start tyre and stops (two dry compounds in a dry race; a stop for the weather if it turns).
  function aiStrategy(session, laps, wx, rand, length, track) {
    const wetStart = wx.start === "rain", change = wx.changes[0], changeLap = change ? clamp(Math.round(change.at / lapEstimate(track)) + 1, 1, Math.max(1, laps - 1)) : 0;
    if (session === "practice") return { startTyre: wetStart ? "inter" : "medium", plan: [] };
    if (session === "quali") return { startTyre: wetStart ? "inter" : "soft", plan: [] };
    if (session === "sprint") return { startTyre: wetStart ? "inter" : rand() < 0.6 ? "soft" : "medium", plan: change ? [{ lap: changeLap, tyre: wetStart ? "medium" : "inter" }] : [] };
    if (wetStart) return { startTyre: rand() < 0.25 ? "wet" : "inter", plan: change ? [{ lap: changeLap, tyre: rand() < 0.5 ? "medium" : "hard" }] : [] };
    const opts = [["soft", [[0.35, "hard"]]], ["medium", [[0.5, "hard"]]], ["hard", [[0.62, "medium"]]], ["soft", [[0.4, "medium"]]], ["medium", [[0.55, "soft"]]]];
    if (length === "long" && laps >= 12) opts.push(["soft", [[0.33, "medium"], [0.7, "soft"]]], ["medium", [[0.35, "hard"], [0.72, "soft"]]]);
    const [startTyre, stops] = opts[Math.floor(rand() * opts.length)], plan = [];
    for (const [f, tyre] of stops) { const lap = atLap(f + (rand() - 0.5) * 0.1, laps); if (!plan.some((p) => p.lap === lap)) plan.push({ lap, tyre }); }
    if (change) { const keep = plan.filter((p) => p.lap < changeLap); keep.push({ lap: changeLap, tyre: "inter" }); return { startTyre, plan: keep }; }
    return { startTyre, plan };
  }
  function cleanPlan(p, laps) {
    if (!isObj(p)) return null;
    const startTyre = FD.TYRES.includes(p.startTyre) ? p.startTyre : "medium", src = Array.isArray(p.plan) ? p.plan : Array.isArray(p.stops) ? p.stops : [];
    let plan = [];
    for (const s of src.slice(0, 3)) { if (!isObj(s) || !FD.TYRES.includes(s.tyre)) continue; const lap = int(s.lap, 0, 0, 99); if (lap >= 1 && !plan.some((x) => x.lap === lap)) plan.push({ lap, tyre: s.tyre }); }
    plan.sort((a, b) => a.lap - b.lap);
    if (laps) { for (const s of plan) s.lap = clamp(s.lap, 1, Math.max(1, laps - 1)); plan = plan.filter((s, i) => !i || s.lap !== plan[i - 1].lap); }
    return { startTyre, plan };
  }
  // AI skill (racer.js multiplies it by the difficulty) from pace, or pace and wet-weather skill in the rain.
  const skillOf = (d, wet) => clamp(0.935 + 0.065 * (((wet ? (d.pace + d.wet) / 2 : d.pace) - 60) / 36), 0.92, 1.0);
  const personalityOf = (d) => (d.racecraft < 70 && d.junior ? "beginner" : PERSONAS.includes(d.style) ? d.style : "balanced");

  // ---------------------------------------------------------------- Race configs
  function currentMate(st) {
    if (st.drivers.mate && st.pool[st.drivers.mate]) return { id: st.drivers.mate, standIn: false };
    if (st.drivers.reserve && st.pool[st.drivers.reserve]) return { id: st.drivers.reserve, standIn: false };
    const free = freeAgents(st).sort((a, b) => st.pool[a].salary - st.pool[b].salary)[0];
    return free ? { id: free, standIn: true } : null;
  }
  function teamLook(st, team) { return team === "you" ? { color: st.team.color, color2: st.team.color2, decal: "stripe", pattern: "stripes" } : FD.TEAMS[team]; }
  function entryFor(st, id, team, session, track, laps, wx, rand, length, isMate) {
    const d = st.pool[id], L = teamLook(st, team), wet = wx.start === "rain";
    const strat = (isMate && session === "race" && st.plans.mate ? cleanPlan(st.plans.mate, laps) : null) || aiStrategy(session, laps, wx, rand, length, track);
    const orders = isMate ? FD.ORDER_RULES[st.orders] || "free" : "free";
    return { id, code: d.code, name: d.name, color: L.color, num: d.num, skill: +skillOf(d, wet).toFixed(4),
      personality: personalityOf(d), spec: teamSpec(st, team), shape: "formula", art: ART, voice: VOICE,
      look: { paint: L.color, paint2: L.color2, decal: L.decal || "stripe", number: d.num, spoiler: "high", wheels: "black", helmet: d.helmet || "#f4f4f4", pattern: L.pattern || "stripes" }, team,
      formula: { team, startTyre: strat.startTyre, plan: strat.plan, setup: team === "you" ? setupFor(st, track) : aiSetup(track, team, rand), ratings: ratingsOf(d),
        reliability: +FD.reliabilityOf(teamPerf(st, team).reliability).toFixed(3), orders } };
  }
  function sessionLaps(session, track, length) {
    const race = lapsFor(track, length);
    return session === "race" ? race : session === "sprint" ? Math.max(3, Math.round(race / 2)) : session === "quali" ? 3 : 4;
  }
  // The full newRace options for a session (see the report / FORMULA.md).
  function sessionConfig(st, save, session, opts) {
    if (!isObj(st)) return { ok: false, error: "No series in progress." };
    if (!SESSIONS.includes(session)) return { ok: false, error: "No such session." };
    if (st.seasonOver || st.round > FD.ROUNDS) return { ok: false, error: "The season is over. Start the next one." };
    if (session === "sprint" && !FD.SPRINT_ROUNDS.includes(st.round)) return { ok: false, error: "This isn't a sprint weekend." };
    const o = isObj(opts) ? opts : {};
    if (LENGTH_KEYS.includes(o.length)) st.settings.length = o.length;
    if (typeof o.radio === "boolean") st.settings.radio = o.radio;
    const w = ensureWeekend(st), length = st.settings.length, track = trackFor(st.round), laps = sessionLaps(session, track, length);
    const wx = sessionWeather(st, session, laps, track), rand = rng(hash(st.seed, st.season, st.round, session));
    const mate = currentMate(st), S = (save && save.settings) || {}, profile = (save && save.profile) || {};
    if (save && isObj(save.team)) { if (typeof save.team.name === "string" && save.team.name.trim()) st.team.name = save.team.name.trim().slice(0, 24); for (const k of ["color", "color2"]) if (COLOR.test(save.team[k] || "")) st.team[k] = save.team[k]; }
    const entries = {};
    for (const team of FD.TEAM_IDS) for (const id of seatsOf(st, team)) entries[id] = entryFor(st, id, team, session, track, laps, wx, rand, length, false);
    if (mate) entries[mate.id] = { ...entryFor(st, mate.id, "you", session, track, laps, wx, rand, length, true), ...(mate.standIn ? { name: st.pool[mate.id].name + " (stand-in)" } : {}) };
    const ids = Object.keys(entries).slice(0, 15);
    // the grid: qualifying order for the sprint and the race (simulated if qualifying was skipped); pit-lane order otherwise
    let order;
    if (session === "sprint" || session === "race") {
      if (!w.grid.length) w.grid = simulateOrder(st, "quali", rng(hash(st.seed, st.season, st.round, "simq"))).map((x) => x.id);
      order = w.grid.slice();
      if (mate && mate.standIn) order = order.map((id) => (id === st.drivers.mate ? mate.id : id));
      order = order.filter((id) => id === "YOU" || ids.includes(id));
      for (const id of ["YOU", ...ids]) if (!order.includes(id)) order.push(id);
    } else {
      order = ["YOU", ...ids]; for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    }
    order = [...new Set(order)];
    const playerSlot = order.indexOf("YOU"), field = order.filter((id) => id !== "YOU").map((id) => entries[id]);
    const ps = (session === "race" && st.plans.you ? cleanPlan(st.plans.you, laps) : null) || aiStrategy(session, laps, wx, rng(hash(st.seed, st.season, st.round, session, "you")), length, track);
    const perf = teamPerf(st, "you"), num0 = int(profile.number, 7, 1, 99);
    const player = { id: "YOU", code: "YOU", name: (str(profile.name, "", 18) || "").trim() || "You", color: st.team.color, num: num0, spec: teamSpec(st, "you"), shape: "formula", art: ART, voice: VOICE,
      look: { paint: st.team.color, paint2: st.team.color2, decal: "stripe", number: num0, spoiler: "high", wheels: "black", helmet: COLOR.test(st.settings.helmet || "") ? st.settings.helmet : "#f4f4f4", pattern: "stripes" }, team: "you",
      formula: { team: "you", startTyre: ps.startTyre, plan: ps.plan, setup: setupFor(st, track), ratings: { ...st.you.ratings }, reliability: +FD.reliabilityOf(perf.reliability).toFixed(3), orders: FD.ORDER_RULES[st.orders] || "free" } };
    const dryRace = wx.start === "dry" && !wx.changes.length;
    const F = { session, length, laps, round: st.round, season: st.season, track, sprintWeekend: FD.SPRINT_ROUNDS.includes(st.round),
      rules: { tyres: true, boost: true, ers: true, safetyCar: session === "race" || session === "sprint", flags: true, penalties: true, damage: true, mustTwoCompounds: session === "race" && dryRace },
      weather: { start: wx.start, changes: wx.changes.map((c) => ({ ...c })) }, quali: { minutes: { short: 3, medium: 4, long: 6 }[length] }, radio: st.settings.radio, orders: FD.ORDER_RULES[st.orders] || "free",
      mate: mate ? mate.id : null, grid: order.slice() };
    const t = T()[track] || {}, title = `${t.name || track} · ${{ practice: "Practice", quali: "Qualifying", sprint: "Sprint", race: "Grand Prix" }[session]}`;
    return { kind: "formula", raceId: `gp-s${st.season}-r${st.round}-${session}`, eventId: `gp-r${st.round}-${session}`, title, track, mode: "formula", laps,
      level: ["easy", "medium", "hard"].includes(S.difficulty) ? S.difficulty : "medium", weather: wx.start, weatherChange: wx.changes[0] ? { at: wx.changes[0].at, to: wx.changes[0].to } : null,
      time: "day", rules: { nitro: false, collisions: true, damage: true }, field, player, playerSlot, formula: F, seed: hash(st.seed, st.season, st.round, session) % 100000 + 1,
      ghost: null, ghostOn: false, best: 0, target: null, tier: 5, round: st.round, season: st.season, session };
  }

  // ---------------------------------------------------------------- A quick simulation (skipped sessions, tests)
  // Pace from the car (aero, engine, chassis), the driver (pace, or pace and wet in the rain) and luck; races also
  // lose cars to reliability.
  function simulateOrder(st, session, rand) {
    const track = trackFor(st.round), wet = sessionWeather(st, session, 10, track).start === "rain";
    const cars = [{ id: "YOU", team: "you", r: st.you.ratings }];
    const mate = currentMate(st); if (mate) cars.push({ id: mate.id, team: "you", r: st.pool[mate.id] });
    for (const team of FD.TEAM_IDS) for (const id of seatsOf(st, team)) cars.push({ id, team, r: st.pool[id] });
    const out = cars.slice(0, 16).map((c) => {
      const p = teamPerf(st, c.team), car = (p.aero + p.engine + p.chassis) / 3, drv = wet ? (c.r.pace + c.r.wet) / 2 : c.r.pace;
      const time = 100 - 0.09 * car - 0.06 * drv + (rand() - 0.5) * (session === "quali" ? 1.2 : 2.2);
      const dnf = (session === "race" || session === "sprint") && rand() < (1 - FD.reliabilityOf(p.reliability)) * (session === "race" ? 1.4 : 0.6) + 0.01;
      return { id: c.id, team: c.team, time, dnf };
    });
    return out.sort((a, b) => (a.dnf - b.dnf) || a.time - b.time);
  }
  // A summary in the shape racer-formula.js produces (summary.formula), for a session you skip or a test.
  function simulate(st, save, session, seed) {
    if (!isObj(st) || st.seasonOver || st.round > FD.ROUNDS) return { ok: false, error: "The season is over." };
    if (!SESSIONS.includes(session)) return { ok: false, error: "No such session." };
    const rand = rng(seed === undefined ? hash(st.seed, st.season, st.round, session, "sim") : seed), order = simulateOrder(st, session, rand);
    const laps = sessionLaps(session, trackFor(st.round), st.settings.length), lead = order[0].time;
    const rows = order.map((c, i) => ({ id: c.id, team: c.team, place: i + 1, time: c.dnf ? 0 : +(c.time * laps).toFixed(3), gapText: c.dnf ? "DNF" : i === 0 ? "" : `+${((c.time - lead) * laps).toFixed(3)}`,
      laps: c.dnf ? Math.floor(rand() * laps) : laps, best: +(c.time - 0.4).toFixed(3), penalty: 0, stops: session === "race" ? 1 : 0, tyres: [], dnf: c.dnf }));
    const fin = rows.filter((r) => !r.dnf), fl = fin[Math.floor(rand() * Math.min(5, fin.length))] || rows[0], me = rows.find((r) => r.id === "YOU");
    return { mode: "formula", place: me.place, of: rows.length, finished: !me.dnf, order: rows.map((r) => r.id), best: me.best, lapTimes: [], simulated: true,
      formula: { session, order: rows, fastest: { id: fl.id, time: fl.best }, ...(session === "quali" ? { grid: rows.map((r) => r.id) } : {}) } };
  }

  // ---------------------------------------------------------------- Points and standings
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
  const statOf = (st, id) => (st.stats[id] = st.stats[id] || { starts: 0, wins: 0, podiums: 0, poles: 0, fl: 0, dnfs: 0 });
  function standings(st) {
    const P = st.points, ids = new Set(["YOU", ...Object.keys(P.drivers)]);
    for (const id of Object.keys(st.pool)) if (st.pool[id].team) ids.add(id);
    const drivers = [...ids].filter((id) => id === "YOU" || st.pool[id]).map((id) => {
      const d = st.pool[id], team = id === "YOU" ? "you" : d.team || "", s = st.stats[id] || {};
      return { id, code: id === "YOU" ? "YOU" : d.code, name: id === "YOU" ? "You" : d.name, team, teamName: team === "you" ? st.team.name : FD.TEAMS[team] ? FD.TEAMS[team].name : "No seat",
        color: team === "you" ? st.team.color : FD.TEAMS[team] ? FD.TEAMS[team].color : "#888888", points: P.drivers[id] || 0, wins: s.wins || 0, podiums: s.podiums || 0, poles: s.poles || 0,
        you: id === "YOU", mine: team === "you" };
    }).sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums || (a.you ? -1 : b.you ? 1 : a.name.localeCompare(b.name)));
    const teams = ["you", ...FD.TEAM_IDS].map((id) => ({ id, name: id === "you" ? st.team.name : FD.TEAMS[id].name, color: id === "you" ? st.team.color : FD.TEAMS[id].color,
      color2: id === "you" ? st.team.color2 : FD.TEAMS[id].color2, points: P.teams[id] || 0, wins: drivers.filter((d) => d.team === id).reduce((a, d) => a + d.wins, 0), you: id === "you" }))
      .sort((a, b) => b.points - a.points || b.wins - a.wins || (a.you ? 1 : b.you ? -1 : 0));
    return { drivers, teams };
  }
  // Your team's standing for sponsors: this season's table once points are on the board, else last season's place.
  function standingOf(st) {
    const S = standings(st);
    if (S.teams.some((t) => t.points > 0)) { const me = S.teams.find((t) => t.you); return 1 + S.teams.filter((t) => t.points > me.points).length; }
    const h = st.history[st.history.length - 1]; return h ? h.yourTeamPlace : 8;
  }
  function readOrder(st, summary) {
    const F = isObj(summary) && isObj(summary.formula) ? summary.formula : null;
    let rows = F && Array.isArray(F.order) ? F.order.filter((o) => isObj(o) && typeof o.id === "string") : null;
    if (!rows || !rows.length) rows = (isObj(summary) && Array.isArray(summary.order) ? summary.order : []).filter((id) => typeof id === "string").map((id) => ({ id }));
    const seen = new Set(), out = [];
    for (const o of rows) {
      if (seen.has(o.id) || (o.id !== "YOU" && !st.pool[o.id])) continue;
      seen.add(o.id); const own = teamOf(st, o.id);
      out.push({ id: o.id, team: own === "you" ? "you" : (o.team === "you" || FD.TEAMS[o.team] ? o.team : own), dnf: !!o.dnf, best: num(o.best, 0, 0, 3600), time: num(o.time, 0, 0, 36000) });
    }
    out.sort((a, b) => a.dnf - b.dnf);   // retirements score nothing and classify behind the finishers (stable sort)
    out.forEach((o, i) => { o.place = i + 1; });
    return { rows: out, fastest: F && isObj(F.fastest) && typeof F.fastest.id === "string" ? F.fastest.id : null, grid: F && Array.isArray(F.grid) ? F.grid.filter((id) => typeof id === "string") : null };
  }

  // ---------------------------------------------------------------- Results
  // applySession(state, save, session, summary, raceId?) — raceId may also come as summary.raceId or summary.id.
  function applySession(st, save, session, summary, raceId) {
    const out = { ok: true, notes: [], points: 0, teamPoints: 0, money: 0, place: 0 };
    if (!isObj(st)) return { ...out, ok: false, error: "No series in progress." };
    if (!SESSIONS.includes(session)) return { ...out, ok: false, error: "No such session." };
    const id = typeof raceId === "string" ? raceId : isObj(summary) && typeof summary.raceId === "string" ? summary.raceId : isObj(summary) && typeof summary.id === "string" ? summary.id : null;
    if (id && st.seen.includes(id)) return { ...out, duplicate: true, notes: ["That result was already counted."] };
    if (st.seasonOver || st.round > FD.ROUNDS) return { ...out, ok: false, error: "The season is over." };
    if (session === "sprint" && !FD.SPRINT_ROUNDS.includes(st.round)) return { ...out, ok: false, error: "This isn't a sprint weekend." };
    const w = ensureWeekend(st);
    if ((id && st.seen.includes(id)) || ((session === "sprint" || session === "race") && w.done[session])) return { ...out, duplicate: true, notes: ["That result was already counted."] };
    const { rows, fastest, grid } = readOrder(st, summary);
    if (!rows.length) return { ...out, ok: false, error: "No result to count." };
    if (id) { st.seen.push(id.slice(0, 80)); if (st.seen.length > 80) st.seen.splice(0, st.seen.length - 80); }
    w.done[session] = true;
    const me = rows.find((r) => r.id === "YOU"), track = trackFor(st.round);
    out.place = me ? me.place : 0;
    if (session === "practice") {
      const best = me && me.best ? me.best : num(summary && summary.best, 0, 0, 3600);
      w.practice = { best, place: out.place };
      w.feedback = setupFeedback(st, track);
      out.notes.push(best ? `Practice: best lap ${R && R.fmt ? R.fmt(best) : best.toFixed(3)}, P${out.place} on the times.` : "Practice done.", ...w.feedback);
      out.feedback = w.feedback.slice();
      return out;
    }
    if (session === "quali") {
      const g = (grid && grid.length ? grid : rows.map((r) => r.id)).filter((x, i, a) => a.indexOf(x) === i && (x === "YOU" || st.pool[x]));
      for (const r of rows) if (!g.includes(r.id)) g.push(r.id);
      w.grid = g.slice(0, 16); out.grid = w.grid.slice(); out.place = w.grid.indexOf("YOU") + 1;
      if (w.grid[0]) statOf(st, w.grid[0]).poles++;
      out.notes.push(out.place === 1 ? "Pole position!" : `You qualify P${out.place}.`);
      const mate = currentMate(st); if (mate && w.grid.includes(mate.id)) out.notes.push(`${st.pool[mate.id].name} qualifies P${w.grid.indexOf(mate.id) + 1}.`);
      return out;
    }
    // sprint or race: points and prize money
    const table = FD.POINTS[session === "race" ? "race" : "sprint"], earned = {};
    rows.forEach((r) => { const pts = r.dnf ? 0 : table[r.place - 1] || 0; if (pts) earned[r.id] = pts; });
    if (session === "race" && fastest) { const f = rows.find((r) => r.id === fastest); if (f && !f.dnf && f.place <= FD.POINTS.fastestTop) { earned[f.id] = (earned[f.id] || 0) + FD.POINTS.fastestLap; statOf(st, f.id).fl++; out.fastestLap = f.id; } }
    for (const r of rows) {
      const s = statOf(st, r.id); s.starts++; if (r.dnf) s.dnfs++;
      if (session === "race" && !r.dnf) { if (r.place === 1) s.wins++; if (r.place <= 3) s.podiums++; }
      const pts = earned[r.id] || 0; if (!pts) continue;
      add(st.points.drivers, r.id, pts); if (r.team) add(st.points.teams, r.team, pts);
    }
    out.points = earned.YOU || 0;
    out.teamPoints = rows.filter((r) => r.team === "you").reduce((a, r) => a + (earned[r.id] || 0), 0);
    w.teamPts += out.teamPoints;
    const prize = out.teamPoints * FD.POINT_MONEY; st.budget += prize; out.money += prize;
    const lbl = session === "race" ? "Grand Prix" : "Sprint";
    out.notes.push(me && me.dnf ? `${lbl}: you retired.` : `${lbl}: you finish P${out.place}${out.points ? `, ${out.points} point${out.points === 1 ? "" : "s"}` : ""}.`);
    if (out.fastestLap === "YOU") out.notes.push("Fastest lap: one more point.");
    if (prize) out.notes.push(`Prize money: ${money(prize)} for ${out.teamPoints} team point${out.teamPoints === 1 ? "" : "s"}.`);
    if (session === "race") roundDone(st, rows, out, track);
    return out;
  }
  function roundDone(st, rows, out, track) {
    const w = st.weekend, rand = rng(hash(st.seed, st.season, st.round, "round"));
    const ours = rows.filter((r) => r.team === "you"), best = ours.filter((r) => !r.dnf).reduce((m, r) => Math.min(m, r.place), 99);
    out.sponsors = [];
    // sponsors: their pay, plus a bonus for the goal or minus a penalty
    for (const sp of st.sponsors) {
      const g = sp.goal, met = g.type === "points" ? w.teamPts >= (g.n || 1) : g.type === "finish" ? ours.length >= 2 && ours.every((r) => !r.dnf) : g.type === "top" ? best <= (g.n || 10)
        : g.type === "podium" ? best <= 3 : g.type === "win" ? best === 1 : g.type === "beat" ? best < rows.filter((r) => r.team === g.target && !r.dnf).reduce((m, r) => Math.min(m, r.place), 99) : false;
      const pay = sp.pay + (met ? sp.bonus : -sp.penalty); st.budget += pay; out.money += pay;
      if (met) sp.met++; else sp.missed++;
      out.sponsors.push({ id: sp.id, met, pay });
      out.notes.push(`${sp.name}: ${money(pay)} (goal ${met ? `met, bonus ${money(sp.bonus)}` : `missed, ${money(sp.penalty)} held back`}).`);
    }
    // salaries and running costs
    let wages = 0; for (const role of ["mate", "reserve"]) { const d = st.pool[st.drivers[role]]; if (d) wages += Math.round(d.salary / FD.ROUNDS); }
    st.budget -= wages + FD.OPS_COST; out.money -= wages + FD.OPS_COST;
    out.notes.push(`Salaries ${money(wages)} and running costs ${money(FD.OPS_COST)}.`);
    // development: your parts arrive; the rivals develop too (the richer, the faster)
    for (const p of st.projects.slice()) {
      p.left--;
      if (p.left <= 0) {
        const c = st.car[p.area], g = +(p.gain * dim(c.perf)).toFixed(2); c.perf = +clamp(c.perf + g, 0, 100).toFixed(2); st.projects.splice(st.projects.indexOf(p), 1);
        out.notes.push(`New ${FD.AREA_INFO[p.area].name.toLowerCase()} parts are on the car: +${g}.`); (out.arrived = out.arrived || []).push(p.area);
      }
    }
    aiDevelop(st, rand);
    const winner = rows.find((r) => !r.dnf) || rows[0];
    st.results.push({ round: st.round, track, place: out.place, points: st.points.drivers.YOU || 0, scored: out.points, winner: winner.id, grid: w.grid.slice(0, 16), dnf: !!(rows.find((r) => r.id === "YOU") || {}).dnf });
    news(st, `Round ${st.round}: ${winner.id === "YOU" ? "you win" : (st.pool[winner.id] || { name: winner.id }).name + " wins"} at ${(T()[track] || { name: track }).name}.`);
    if (st.budget < 0) out.notes.push(`The team is ${money(-st.budget)} in the red: no new projects until the books balance.`);
    st.round++; out.roundDone = true;
    if (st.round > FD.ROUNDS) { st.seasonOver = true; st.weekend = null; out.seasonOver = true; out.notes.push("That's the season. Start the next one from the series hub."); }
    else startWeekend(st);
  }
  function aiDevelop(st, rand) {
    for (const team of FD.TEAM_IDS) {
      const p = st.rivals[team], amount = (FD.TEAMS[team].budget / 420000) * (0.5 + rand());
      const areas = FD.AREAS.slice().sort((a, b) => p[a] - p[b]), area = rand() < 0.6 ? areas[0] : areas[Math.floor(rand() * 4)];
      p[area] = +clamp(p[area] + amount * dim(p[area]), 0, 100).toFixed(2);
    }
  }
  // The engineer's read on your setup after practice: a line for each of the two knobs furthest from the ideal.
  // Index 0 is said when the knob is set higher than ideal (more wing, longer gears, further forward, higher).
  const SAY = { wing: ["We're slow on the straights: take some wing off.", "It's sliding in the quick corners: add wing."],
    gear: ["It's lazy out of the slow corners: shorten the gears.", "We're on the limiter before the braking zones: lengthen the gears."],
    brake: ["It won't turn in on the brakes: move the balance rearward.", "The rear is nervous on the brakes: move the balance forward."],
    ride: ["It feels floaty: run it lower.", "It's bottoming out over the kerbs: raise it."] };
  function setupFeedback(st, track) {
    const s = setupFor(st, track), ideal = FD.idealSetup(track, charOf(track));
    const off = FD.SETUP_KEYS.map((k) => [k, s[k] - ideal[k]]).filter(([, d]) => d).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    if (!off.length) return ["Engineer: the balance is spot on. Keep this setup."];
    return off.slice(0, 2).map(([k, d]) => "Engineer: " + SAY[k][d > 0 ? 0 : 1]);
  }
  // How close (0–1) your setup for a track is to its ideal: 1 is perfect.
  function setupScore(st, track) { const s = setupFor(st, track), ideal = FD.idealSetup(track, charOf(track)); return +(1 - FD.SETUP_KEYS.reduce((a, k) => a + Math.abs(s[k] - ideal[k]), 0) / 16).toFixed(3); }

  // ---------------------------------------------------------------- Team boss: development
  function projectCost(st, area) { const c = st && st.car && st.car[area]; return !c || c.level >= FD.RD_LEVELS.length ? null : FD.RD_LEVELS[c.level].cost; }
  function startProject(st, area) {
    if (!FD.AREAS.includes(area)) return { ok: false, error: "No such area." };
    if (st.seasonOver) return { ok: false, error: "The season is over: development opens again next season." };
    if (st.projects.some((p) => p.area === area)) return { ok: false, error: `A ${FD.AREA_INFO[area].name.toLowerCase()} project is already under way.` };
    const c = st.car[area], L = FD.RD_LEVELS[c.level];
    if (!L) return { ok: false, error: "Every project in that area is done for this season." };
    if (st.budget < L.cost) return { ok: false, error: `You need ${money(L.cost - Math.max(0, st.budget))} more.` };
    if (st.cap.spent + L.cost > st.cap.limit) return { ok: false, error: `That would break the budget cap (${money(st.cap.limit - st.cap.spent)} left this season).` };
    st.budget -= L.cost; st.cap.spent += L.cost; c.level++;
    const p = { area, level: c.level, gain: L.gain, cost: L.cost, left: L.rounds, arrive: st.round + L.rounds };
    st.projects.push(p);
    return { ok: true, cost: L.cost, arrive: p.arrive, project: { ...p } };
  }

  // ---------------------------------------------------------------- Team boss: drivers
  const roundsLeft = (st, d) => Math.max(0, (d.until - st.season) * FD.ROUNDS + (FD.ROUNDS - Math.min(FD.ROUNDS, st.round) + 1));
  const buyout = (st, d) => r500(d.salary * Math.max(1, d.until - st.season + 1) * FD.BUYOUT_ROUNDS / FD.ROUNDS);
  function market(st) {
    const place = {}, h = st.history[st.history.length - 1]; if (h) h.drivers.forEach((id, i) => { place[id] = i + 1; });
    return Object.keys(st.pool).filter((id) => !mine(st, id)).map((id) => {
      const d = st.pool[id], free = !d.team;
      return { id, code: d.code, name: d.name, age: d.age, nation: d.nation, ratings: ratingsOf(d), rating: Math.round(avg(d)), salary: free ? d.salary : Math.max(d.salary, r500(askOf(d, place[id]) * 1.1)),
        years: 2, team: free ? "free" : d.team, teamName: free ? "" : FD.TEAMS[d.team].name, fee: free ? 0 : buyout(st, d), until: d.until, bio: d.bio, style: d.style, junior: d.junior };
    }).sort((a, b) => (a.team === "free" ? 0 : 1) - (b.team === "free" ? 0 : 1) || b.rating - a.rating);
  }
  function hire(st, driverId, role, years) {
    if (role !== "mate" && role !== "reserve") return { ok: false, error: "Hire as teammate or reserve." };
    const d = st.pool[driverId]; if (!d) return { ok: false, error: "No such driver." };
    if (mine(st, driverId)) return { ok: false, error: `${d.name} already drives for you.` };
    if (st.drivers[role] && !(role === "mate" && !st.drivers.reserve)) return { ok: false, error: `Release your ${role === "mate" ? "teammate" : "reserve"} first.` };
    const m = market(st).find((x) => x.id === driverId), fee = m.fee, salary = role === "reserve" ? r500(m.salary * 0.4) : m.salary;
    const yrs = int(years, 2, 1, 3), need = fee + Math.round(salary / FD.ROUNDS);
    if (st.budget < need) return { ok: false, error: `You need ${money(need - Math.max(0, st.budget))} more${fee ? ` (a ${money(fee)} buyout)` : ""}.` };
    const notes = [];
    if (st.drivers[role]) { st.drivers.reserve = st.drivers.mate; st.drivers.mate = null; notes.push(`${st.pool[st.drivers.reserve].name} moves to reserve.`); }
    const from = d.team;
    st.budget -= fee; d.team = "you"; d.salary = salary; d.until = st.season + yrs - 1; st.drivers[role] = driverId;
    if (from && FD.TEAMS[from]) { const moves = []; fixSeats(st, rng(hash(st.seed, st.season, st.round, driverId)), moves); notes.push(`${FD.TEAMS[from].name} take a ${money(fee)} buyout.`, ...moves); }
    news(st, `${d.name} signs for ${st.team.name}${role === "reserve" ? " as reserve" : ""}.`);
    return { ok: true, fee, salary, until: d.until, notes };
  }
  // Keep a driver you have: they ask their current market salary (a reserve 40% of it) plus a 10% signing fee, for
  // one to three more seasons from the end of their current deal.
  function extend(st, role, years) {
    if (role !== "mate" && role !== "reserve") return { ok: false, error: "Extend your teammate's or reserve's contract." };
    const id = st.drivers[role], d = st.pool[id]; if (!d) return { ok: false, error: "Nobody in that seat." };
    const yrs = int(years, 2, 1, 3), ask = role === "reserve" ? r500(askOf(d) * 0.4) : askOf(d), fee = r500(ask * 0.1);
    if (st.budget < fee) return { ok: false, error: `The signing fee is ${money(fee)}: you need ${money(fee - Math.max(0, st.budget))} more.` };
    st.budget -= fee; d.salary = ask; d.until = Math.max(d.until || 0, st.season) + yrs;
    news(st, `${d.name} extends with ${st.team.name} to the end of season ${d.until}.`);
    return { ok: true, fee, salary: ask, until: d.until };
  }
  function release(st, role) {
    if (role !== "mate" && role !== "reserve") return { ok: false, error: "Release your teammate or reserve." };
    const id = st.drivers[role], d = st.pool[id]; if (!d) return { ok: false, error: "Nobody to release." };
    const cost = Math.round((d.salary * roundsLeft(st, d)) / FD.ROUNDS * FD.RELEASE_SHARE);
    if (st.budget < cost) return { ok: false, error: `Releasing ${d.name} costs ${money(cost)}: you need ${money(cost - Math.max(0, st.budget))} more.` };
    st.budget -= cost; d.team = null; d.until = 0; d.salary = askOf(d); st.drivers[role] = null;
    let promoted = null;
    if (role === "mate" && st.drivers.reserve) { promoted = st.drivers.reserve; st.drivers.mate = promoted; st.drivers.reserve = null; }
    return { ok: true, cost, promoted, notes: [`${d.name} released for ${money(cost)}.`, ...(promoted ? [`${st.pool[promoted].name} steps up to the race seat.`] : [])] };
  }

  // ---------------------------------------------------------------- Team boss: sponsors
  function goalText(g) {
    const tn = g.target ? (FD.TEAMS[g.target] || { name: g.target }).name : "the team just ahead of you";
    return { points: `Score at least ${g.n} point${g.n === 1 ? "" : "s"} a weekend`, finish: "Both cars finish every race", top: `A car in the top ${g.n} every race`, podium: "A podium every race",
      win: "Win races", beat: `Beat ${tn} every race` }[g.type] || "";
  }
  function sponsorView(id, sp, extra) {
    const goal = { ...sp.goal, ...(extra || {}) }; goal.text = goalText(goal);
    return { id, name: sp.name, pay: sp.pay, bonus: sp.bonus, penalty: sp.penalty, goal, blurb: sp.blurb, minPlace: sp.minPlace };
  }
  // "Beat" sponsors target the team just ahead of you in the table (before any points: the second-poorest team).
  function beatTarget(st) {
    const S = standings(st).teams, i = S.findIndex((t) => t.you);
    if (!S.some((t) => t.points > 0)) return FD.TEAM_IDS.slice().sort((a, b) => FD.TEAMS[a].budget - FD.TEAMS[b].budget)[1];
    return (S[i - 1] || S[i + 1]).id;
  }
  function sponsorOffers(st) {
    if (st.seasonOver) return [];
    const place = standingOf(st);
    return Object.entries(FD.SPONSORS).filter(([id, sp]) => sp.minPlace >= place && !st.sponsors.some((s) => s.id === id))
      .map(([id, sp]) => sponsorView(id, sp, sp.goal.type === "beat" ? { target: beatTarget(st) } : null));
  }
  function signSponsor(st, id) {
    if (st.sponsors.length >= FD.MAX_SPONSORS) return { ok: false, error: `${FD.MAX_SPONSORS} sponsors at a time.` };
    if (st.sponsors.some((s) => s.id === id)) return { ok: false, error: "Already signed." };
    const offer = sponsorOffers(st).find((s) => s.id === id);
    if (!offer) return { ok: false, error: FD.SPONSORS[id] ? `${FD.SPONSORS[id].name} wants a better-placed team.` : "No such sponsor." };
    st.sponsors.push({ ...offer, met: 0, missed: 0, since: st.round });
    news(st, `${offer.name} sponsor ${st.team.name}.`);
    return { ok: true, sponsor: { ...offer } };
  }
  function dropSponsor(st, id) {
    const i = st.sponsors.findIndex((s) => s.id === id); if (i < 0) return { ok: false, error: "Not signed." };
    const cost = st.sponsors[i].pay; st.budget -= cost; st.sponsors.splice(i, 1);
    return { ok: true, cost };
  }

  // ---------------------------------------------------------------- Team boss: strategy, orders, setup, settings
  function setPlan(st, who, plan) {
    if (who !== "you" && who !== "mate") return { ok: false, error: "A plan is for you or your teammate." };
    const p = cleanPlan(plan); if (!p) return { ok: false, error: "That isn't a tyre plan." };
    st.plans[who] = p; return { ok: true, plan: { startTyre: p.startTyre, plan: p.plan.map((x) => ({ ...x })) } };
  }
  function setOrders(st, orders) {
    const o = FD.ORDERS[orders] ? orders : FD.ORDER_ALIASES[orders]; if (!o) return { ok: false, error: "No such team order." };
    st.orders = o; return { ok: true, orders: o };
  }
  function setSetup(st, track, setup) {
    if (typeof track !== "string" || !track || track.length > 24) return { ok: false, error: "No such circuit." };
    if (!isObj(setup)) return { ok: false, error: "That isn't a setup." };
    const prev = setupFor(st, track), s = {}; for (const k of FD.SETUP_KEYS) s[k] = int(setup[k], prev[k], -2, 2);
    st.setups[track] = s; return { ok: true, setup: { ...s } };
  }
  function setLength(st, length) { if (!LENGTH_KEYS.includes(length)) return { ok: false, error: "Short, medium or long." }; st.settings.length = length; return { ok: true }; }
  function setRadio(st, on) { st.settings.radio = !!on; return { ok: true }; }
  // The weekend at a glance, for screens (null once the season is over).
  function weekend(st) {
    if (st.seasonOver) return null;
    const w = ensureWeekend(st), c = calendar()[st.round - 1], list = sessionsOf(st.round);
    return { ...c, season: st.season, sessions: list, done: { ...w.done }, next: list.find((s) => !w.done[s]) || null, forecast: w.forecast, grid: w.grid.slice(),
      feedback: w.feedback.slice(), setup: setupFor(st, c.track), setupScore: setupScore(st, c.track), length: st.settings.length, raceLaps: lapsFor(c.track, st.settings.length) };
  }
  function budget(st) {
    let wages = 0; for (const role of ["mate", "reserve"]) { const d = st.pool[st.drivers[role]]; if (d) wages += Math.round(d.salary / FD.ROUNDS); }
    const sponsors = st.sponsors.reduce((a, s) => a + s.pay, 0);
    return { budget: st.budget, cap: st.cap.limit, spent: st.cap.spent, capLeft: st.cap.limit - st.cap.spent, perRound: { sponsors, wages, ops: FD.OPS_COST, net: sponsors - wages - FD.OPS_COST } };
  }
  const carOf = (st, team) => ({ ...teamPerf(st, team || "you") });

  // ---------------------------------------------------------------- The winter
  function endSeason(st) {
    if (!isObj(st)) return { ok: false, error: "No series in progress." };
    if (!st.seasonOver) return { ok: false, error: `The season isn't over: round ${st.round} of ${FD.ROUNDS} is next.` };
    const rand = rng(hash(st.seed, "winter", st.season)), S = standings(st), notes = [], moves = [];
    const yourPlace = S.drivers.findIndex((d) => d.you) + 1, yourTeamPlace = S.teams.findIndex((t) => t.you) + 1, prize = FD.SEASON_PRIZE[yourTeamPlace - 1] || 0;
    const champ = S.drivers[0], tchamp = S.teams[0], season = st.season;
    st.budget += prize;
    notes.push(`Season ${season}: ${champ.you ? "you are" : champ.name + " is"} drivers' champion; ${tchamp.you ? "your team takes" : tchamp.name + " take"} the teams' title.`,
      `You finish P${yourPlace}, ${st.team.name} P${yourTeamPlace}: ${money(prize)} in prize money.`);
    st.history.push({ season, champion: { id: champ.id, name: champ.name, team: champ.team, points: champ.points }, teamsChampion: { id: tchamp.id, name: tchamp.name, points: tchamp.points },
      yourPlace, yourTeamPlace, yourPoints: st.points.drivers.YOU || 0, teamPoints: st.points.teams.you || 0, prize, drivers: S.drivers.slice(0, 20).map((d) => d.id) });
    if (st.history.length > 30) st.history.splice(0, st.history.length - 30);
    // parts still being built arrive over the winter; then the new rules pull every car toward the middle
    for (const p of st.projects) { const c = st.car[p.area]; c.perf = +clamp(c.perf + p.gain * dim(c.perf), 0, 100).toFixed(2); }
    st.projects = [];
    for (const k of FD.AREAS) { const c = st.car[k]; c.perf = +(c.perf + (78 - c.perf) * 0.2).toFixed(2); c.level = 0; }
    for (const team of FD.TEAM_IDS) {
      const p = st.rivals[team], pl = S.teams.findIndex((t) => t.id === team) + 1;
      for (const k of FD.AREAS) p[k] = +clamp(p[k] + (78 - p[k]) * 0.2 + (FD.TEAMS[team].budget / 420000) * (1 + rand() * 2) + (pl >= 6 ? 0.8 : 0), 0, 99).toFixed(2);
    }
    st.cap.spent = 0;
    // drivers: a year older, the young improve and the old fade; veterans retire and juniors step up
    const place = {}; S.drivers.forEach((d, i) => { place[d.id] = i + 1; });
    for (const id of Object.keys(st.pool)) {
      const d = st.pool[id]; d.age++;
      const [lo, hi] = d.age <= 24 ? [0, 4] : d.age <= 30 ? [-1, 2] : d.age <= 34 ? [-2, 1] : [-3, 0];
      for (const k of ["pace", "racecraft", "tyre", "wet"]) d[k] = clamp(d[k] + Math.round(lo + rand() * (hi - lo)), 40, 99);
      if (d.age > 24) d.junior = false;
      if ((d.age >= 39 || (d.age >= 36 && !d.team && rand() < 0.5)) && !mine(st, id)) { notes.push(`${d.name} retires.`); delete st.pool[id]; continue; }
      if (!d.team) d.salary = askOf(d, place[id]);
    }
    while (Object.keys(st.pool).length < 22) { const id = newJunior(st, rand); moves.push(`${st.pool[id].name}, a junior champion, joins the market.`); }
    // contracts end: rival teams keep the drivers they rate, the rest join the market; yours become free agents
    for (const id of Object.keys(st.pool)) {
      const d = st.pool[id]; if (!d.team || d.until > season) continue;
      if (d.team === "you") { notes.push(`${d.name}'s contract has ended: re-sign from the market.`); for (const r of ["mate", "reserve"]) if (st.drivers[r] === id) st.drivers[r] = null; d.team = null; d.until = 0; d.salary = askOf(d, place[id]); continue; }
      const other = seatsOf(st, d.team).find((x) => x !== id), keep = (other && avg(d) >= avg(st.pool[other]) - 2 ? 0.8 : 0.45) > rand();
      if (keep) { d.until = season + 1 + (rand() < 0.5 ? 1 : 0); d.salary = Math.max(d.salary, askOf(d, place[id])); }
      else { moves.push(`${d.name} leaves ${FD.TEAMS[d.team].name}.`); d.team = null; d.until = 0; d.salary = askOf(d, place[id]); }
    }
    st.season++; st.round = 1; st.seasonOver = false;
    fixSeats(st, rand, moves);
    st.points = { drivers: {}, teams: {} }; st.stats = {}; st.results = []; st.sponsors = []; st.plans = {};
    startWeekend(st);
    news(st, `Season ${st.season} begins.`);
    return { ok: true, state: st, season, champion: { id: champ.id, name: champ.name, team: champ.team, points: champ.points },
      teamsChampion: { id: tchamp.id, name: tchamp.name, points: tchamp.points }, yourPlace, yourTeamPlace, prize, notes, moves };
  }

  // ---------------------------------------------------------------- Validation
  // Anything loaded (a save, an import) comes back as a clean state, or null if it isn't a series. Never throws;
  // unknown keys are dropped; every number is clamped.
  function validate(raw) { try { return validateInner(raw); } catch (e) { return null; } }
  function validateInner(raw) {
    if (!isObj(raw) || raw.v !== V) return null;
    const st = fresh({ created: 0, team: isObj(raw.team) ? raw.team : {} });
    st.seed = int(raw.seed, st.seed, 1, 2147483646);
    st.season = int(raw.season, 1, 1, 9999); st.round = int(raw.round, 1, 1, FD.ROUNDS + 1);
    st.seasonOver = bool(raw.seasonOver, false) || st.round > FD.ROUNDS; if (st.seasonOver) st.round = FD.ROUNDS + 1;
    if (isObj(raw.settings)) { st.settings.length = LENGTH_KEYS.includes(raw.settings.length) ? raw.settings.length : "medium"; st.settings.radio = bool(raw.settings.radio, true); if (COLOR.test(raw.settings.helmet || "")) st.settings.helmet = raw.settings.helmet; }
    if (isObj(raw.car)) for (const k of FD.AREAS) if (isObj(raw.car[k])) st.car[k] = { level: int(raw.car[k].level, 0, 0, FD.RD_LEVELS.length), perf: num(raw.car[k].perf, FD.PLAYER_PERF[k], 0, 100) };
    st.budget = Math.round(num(raw.budget, FD.START_BUDGET, -1e8, 1e9));
    if (isObj(raw.cap)) st.cap = { limit: FD.BUDGET_CAP, spent: Math.round(num(raw.cap.spent, 0, 0, FD.BUDGET_CAP)) };
    if (isObj(raw.you) && isObj(raw.you.ratings)) for (const k of ["pace", "racecraft", "tyre", "wet"]) st.you.ratings[k] = int(raw.you.ratings[k], st.you.ratings[k], 0, 100);
    if (isObj(raw.pool)) {
      const pool = {};
      for (const [id, d] of Object.entries(raw.pool).slice(0, 60)) {
        if (!ID.test(id) || !isObj(d) || typeof d.name !== "string" || !d.name.trim()) continue;
        const base = FD.DRIVERS[id] || {};
        pool[id] = { code: (str(d.code, "", 3) || base.code || "DRV").toUpperCase(), name: d.name.trim().slice(0, 30), num: int(d.num, base.num || 50, 1, 99), nation: str(d.nation, base.nation || "", 24),
          age: int(d.age, base.age || 25, 15, 60), pace: int(d.pace, 75, 0, 100), racecraft: int(d.racecraft, 75, 0, 100), tyre: int(d.tyre, 75, 0, 100), wet: int(d.wet, 75, 0, 100),
          style: PERSONAS.includes(d.style) ? d.style : "balanced", salary: Math.round(num(d.salary, 20000, 0, 1e7)), team: d.team === "you" || FD.TEAMS[d.team] ? d.team : null,
          until: int(d.until, 0, 0, 9999), bio: str(d.bio, base.bio || "", 160), junior: bool(d.junior, false), helmet: COLOR.test(d.helmet || "") ? d.helmet : base.helmet || "#f4f4f4" };
      }
      if (Object.keys(pool).length >= 16) st.pool = pool;
    }
    st.drivers = { you: "YOU", mate: null, reserve: null };
    if (isObj(raw.drivers)) { for (const r of ["mate", "reserve"]) if (typeof raw.drivers[r] === "string" && st.pool[raw.drivers[r]]) st.drivers[r] = raw.drivers[r]; if (st.drivers.mate === st.drivers.reserve) st.drivers.reserve = null; }
    if (isObj(raw.rivals)) for (const t of FD.TEAM_IDS) if (isObj(raw.rivals[t])) for (const k of FD.AREAS) st.rivals[t][k] = num(raw.rivals[t][k], FD.TEAMS[t].perf[k], 0, 100);
    st.points = { drivers: {}, teams: {} };
    if (isObj(raw.points)) {
      if (isObj(raw.points.drivers)) for (const [id, v] of Object.entries(raw.points.drivers)) if ((id === "YOU" || st.pool[id]) && typeof v === "number") st.points.drivers[id] = int(v, 0, 0, 10000);
      if (isObj(raw.points.teams)) for (const [id, v] of Object.entries(raw.points.teams)) if ((id === "you" || FD.TEAMS[id]) && typeof v === "number") st.points.teams[id] = int(v, 0, 0, 20000);
    }
    st.stats = {};
    if (isObj(raw.stats)) for (const [id, s] of Object.entries(raw.stats)) if ((id === "YOU" || st.pool[id]) && isObj(s)) st.stats[id] = Object.fromEntries(["starts", "wins", "podiums", "poles", "fl", "dnfs"].map((k) => [k, int(s[k], 0, 0, 1000)]));
    st.results = Array.isArray(raw.results) ? raw.results.filter(isObj).slice(0, FD.ROUNDS).map((r) => ({ round: int(r.round, 1, 1, FD.ROUNDS), track: str(r.track, "", 24), place: int(r.place, 0, 0, 16),
      points: int(r.points, 0, 0, 10000), scored: int(r.scored, 0, 0, 100), winner: str(r.winner, "", 24), grid: Array.isArray(r.grid) ? r.grid.filter((x) => typeof x === "string").slice(0, 16).map((x) => x.slice(0, 24)) : [], dnf: bool(r.dnf, false) })) : [];
    st.weekend = null;
    if (!st.seasonOver) {
      startWeekend(st);
      const w = raw.weekend;
      if (isObj(w) && w.round === st.round) {
        if (isObj(w.done)) for (const s of sessionsOf(st.round)) if (w.done[s] === true) st.weekend.done[s] = true;
        if (Array.isArray(w.grid)) st.weekend.grid = w.grid.filter((x, i, a) => typeof x === "string" && (x === "YOU" || st.pool[x]) && a.indexOf(x) === i).slice(0, 16);
        if (Array.isArray(w.feedback)) st.weekend.feedback = w.feedback.filter((x) => typeof x === "string").slice(0, 4).map((x) => x.slice(0, 160));
        st.weekend.teamPts = int(w.teamPts, 0, 0, 200);
        if (isObj(w.practice)) st.weekend.practice = { best: num(w.practice.best, 0, 0, 3600), place: int(w.practice.place, 0, 0, 16) };
      }
    }
    st.projects = [];
    if (Array.isArray(raw.projects)) for (const p of raw.projects.slice(0, 4)) if (isObj(p) && FD.AREAS.includes(p.area) && !st.projects.some((x) => x.area === p.area))
      st.projects.push({ area: p.area, level: int(p.level, 1, 1, FD.RD_LEVELS.length), gain: num(p.gain, 3, 0, 10), cost: int(p.cost, 0, 0, 1e6), left: int(p.left, 1, 1, 5), arrive: int(p.arrive, st.round + 1, 1, 20) });
    st.sponsors = [];
    if (Array.isArray(raw.sponsors)) for (const s of raw.sponsors.slice(0, FD.MAX_SPONSORS)) {
      if (!isObj(s) || !FD.SPONSORS[s.id] || st.sponsors.some((x) => x.id === s.id)) continue;
      const sp = FD.SPONSORS[s.id], target = isObj(s.goal) && FD.TEAMS[s.goal.target] ? s.goal.target : null;
      st.sponsors.push({ ...sponsorView(s.id, sp, sp.goal.type === "beat" ? { target: target || beatTarget(st) } : null), met: int(s.met, 0, 0, 100), missed: int(s.missed, 0, 0, 100), since: int(s.since, 1, 1, FD.ROUNDS) });
    }
    st.plans = {};
    if (isObj(raw.plans)) for (const who of ["you", "mate"]) { const p = cleanPlan(raw.plans[who]); if (p) st.plans[who] = p; }
    st.orders = FD.ORDERS[raw.orders] ? raw.orders : FD.ORDER_ALIASES[raw.orders] || "free";
    st.setups = {};
    if (isObj(raw.setups)) for (const [k, s] of Object.entries(raw.setups).slice(0, 40)) if (k.length <= 24 && isObj(s)) { const o = {}; for (const kk of FD.SETUP_KEYS) o[kk] = int(s[kk], 0, -2, 2); st.setups[k] = o; }
    st.seen = Array.isArray(raw.seen) ? raw.seen.filter((x) => typeof x === "string").slice(-80).map((x) => x.slice(0, 80)) : [];
    st.history = Array.isArray(raw.history) ? raw.history.filter(isObj).slice(-30).map((h) => ({ season: int(h.season, 1, 1, 9999),
      champion: isObj(h.champion) ? { id: str(h.champion.id, "", 24), name: str(h.champion.name, "", 30), team: str(h.champion.team, "", 24), points: int(h.champion.points, 0, 0, 10000) } : { id: "", name: "", team: "", points: 0 },
      teamsChampion: isObj(h.teamsChampion) ? { id: str(h.teamsChampion.id, "", 24), name: str(h.teamsChampion.name, "", 30), points: int(h.teamsChampion.points, 0, 0, 20000) } : { id: "", name: "", points: 0 },
      yourPlace: int(h.yourPlace, 16, 1, 40), yourTeamPlace: int(h.yourTeamPlace, 8, 1, 8), yourPoints: int(h.yourPoints, 0, 0, 10000), teamPoints: int(h.teamPoints, 0, 0, 20000), prize: int(h.prize, 0, 0, 1e7),
      drivers: Array.isArray(h.drivers) ? h.drivers.filter((x) => typeof x === "string").slice(0, 20).map((x) => x.slice(0, 24)) : [] })) : [];
    if (Array.isArray(raw.news)) st.news = raw.news.filter((n) => isObj(n) && typeof n.text === "string").slice(-20).map((n) => ({ season: int(n.season, 1, 1, 9999), round: int(n.round, 1, 1, FD.ROUNDS + 1), text: n.text.slice(0, 160) }));
    fixSeats(st, rng(hash(st.seed, "fix", st.season)));
    return st;
  }

  const api = { VERSION: V, SESSIONS, fresh, validate, calendar, sessionsOf, sessionConfig, applySession, simulate, standings, weekend, budget, carOf,
    projectCost, startProject, market, hire, extend, release, sponsorOffers, signSponsor, dropSponsor, setPlan, setOrders, setSetup, setLength, setRadio,
    setupFeedback, setupScore, endSeason, askOf, teamSpec, lapsFor };
  if (NODE) module.exports = api;
  else root.KerbsideFormulaCareer = api;
})(typeof window !== "undefined" ? window : globalThis);
