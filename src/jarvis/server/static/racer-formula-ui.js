"use strict";
// Grand Prix Series: the screens (see games/kerbside/FORMULA.md). The series hub, Team HQ (car development, drivers,
// sponsors and budget, strategy), the race weekend (practice with car setup, qualifying, sprint, the race with a
// pre-race strategy), the pause menu, results after every session and the standings. Built with racer-ui.js's kit so
// it looks and behaves like the rest of the game; the series state lives in save.formula (KerbsideFormulaCareer).
// Everything the career returns is read through the small adapters below, so a change of shape is fixed in one place.
(function (root) {
  const SERIES = "Solstice Grand Prix Championship", MODE = "Grand Prix Series";
  const SESSION = { practice: "Practice", quali: "Qualifying", sprint: "Sprint", race: "Race" };
  const TYRES = { soft: "Soft", medium: "Medium", hard: "Hard", inter: "Intermediate", wet: "Wet" };
  const DRY = ["soft", "medium", "hard"];
  const LENGTH = { short: "Short", medium: "Medium", long: "Long" }, LENGTH_LAPS = { short: 5, medium: 10, long: 20 };
  const CHARACTER = { fast: "Fast: long straights, few slow corners", technical: "Technical: twisty, rewards a precise car", street: "Street: walls, bumps and kerbs", mixed: "Mixed: a bit of everything" };
  const AREAS0 = { aero: { name: "Aerodynamics", blurb: "More grip in fast corners." }, engine: { name: "Power unit", blurb: "More speed on the straights." },
    chassis: { name: "Chassis", blurb: "Better balance and kinder to the tyres." }, reliability: { name: "Reliability", blurb: "Fewer failures, fewer retirements." } };
  const ORDERS0 = { race: "Race each other", hold: "Hold position", letby: "Let the faster car by" };
  const SETUP = {
    wing: { name: "Wing", hint: ["Very low wing: flies down the straights, slides in the corners.", "Low wing: quicker on the straights, a little less grip.",
      "Balanced wing.", "More wing: more grip in the corners, slower on the straights.", "Maximum wing: glued in the corners, slow on the straights."] },
    gear: { name: "Gearing", hint: ["Very long gears: the highest top speed, sluggish out of hairpins.", "Long gears: a higher top speed, softer out of the slow corners.",
      "Standard gearing.", "Short gears: sharper out of the slow corners.", "Very short gears: rockets out of slow corners, runs out of revs early."] },
    brake: { name: "Brake balance", hint: ["Far rearward: turns in hard under braking, easy to spin.", "Rearward: the nose points in under braking.",
      "Neutral brake balance.", "Forward: stable under braking, the nose runs a little wide.", "Far forward: very stable, but it won't turn in on the brakes."] },
    ride: { name: "Ride height", hint: ["Very low: the most downforce, but it bottoms out over kerbs and bumps.", "Low: more grip on smooth tarmac.",
      "Standard ride height.", "High: rides the kerbs and bumps, a touch less grip.", "Very high: soaks up anything, the least grip."] },
  };
  // what the engineer would start from on each kind of track
  // (a gentle hint only: the true best setup is the career's, and practice feedback points the way)
  const ADVICE = { fast: { wing: -1, gear: -1, brake: 0, ride: 0 }, technical: { wing: 1, gear: 1, brake: 0, ride: 0 }, street: { wing: 2, gear: 1, brake: 1, ride: 1 }, mixed: { wing: 0, gear: 0, brake: 0, ride: 0 } };

  let hqTab = "car";
  const mem = { done: {}, results: {}, records: {} };   // this visit only: session results to show on the weekend screen

  // ---------------------------------------------------------------- adapters (the career's data, read defensively)
  const FC = () => root.KerbsideFormulaCareer || null;
  const FD = () => root.KerbsideFormulaData || {};
  const R = () => root.JarvisRacer;
  const has = (f) => { const c = FC(); return !!(c && typeof c[f] === "function"); };
  const call = (f, ...a) => {
    if (!has(f)) return undefined;
    try { return FC()[f](...a); } catch (e) { if (root.console) root.console.error("Grand Prix Series:", f, e); return { ok: false, error: "Something went wrong there. Your series is safe." }; }
  };
  const ok = (r) => r === undefined || r === null || r === true || (typeof r === "object" && r.ok !== false);
  const why = (r) => (r && (r.error || r.why || r.reason)) || "That can't be done right now.";
  const arr = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.entries(v).map(([id, x]) => (x && typeof x === "object" ? { id, ...x } : { id, value: x })) : []);
  const num = (v, d = 0) => (typeof v === "number" && isFinite(v) ? v : d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ready = () => has("fresh");

  function calendar(st) {
    const c = call("calendar", st);
    const list = Array.isArray(c) && c.length ? c : [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ round: n, track: "gp-" + n, sprint: n === 3 || n === 6 }));
    return list.map((x, i) => ({ round: num(x.round, i + 1), track: x.track || x.key || "gp-" + (i + 1), sprint: !!x.sprint }));
  }
  const seasonOf = (st) => num(st.season, 1);
  const roundOf = (st) => Math.max(1, Math.round(num(st.round, num(st.progress && st.progress.round, 1))));
  const seasonOver = (st) => !!(st.seasonOver || st.over || st.finished) || roundOf(st) > calendar(st).length;
  const weekendOf = (st) => { const c = calendar(st); return c.find((x) => x.round === roundOf(st)) || c[c.length - 1]; };
  const prefs = (st) => { if (!st.settings || typeof st.settings !== "object") st.settings = {}; const p = st.settings; if (!LENGTH[p.length]) p.length = "medium"; if (typeof p.radio !== "boolean") p.radio = true; return p; };
  const memKey = (st) => seasonOf(st) + ":" + roundOf(st);
  function doneSet(st) {
    const out = new Set(mem.done[memKey(st)] || []), w = st.weekend;
    if (w && typeof w === "object" && (w.round === undefined || w.round === roundOf(st))) {
      const d = w.done || w.sessions || w.results;
      if (Array.isArray(d)) d.forEach((s) => out.add(typeof s === "string" ? s : s && s.session));
      else if (d && typeof d === "object") for (const [k, v] of Object.entries(d)) if (v) out.add(k);
    }
    return out;
  }
  const sessionsOf = (wk) => ["practice", "quali", ...(wk.sprint ? ["sprint"] : []), "race"];
  function trackInfo(key) {
    const T = (R() && R().TRACKS[key]) || {}, g = T.gp || {};
    return { key, name: T.name || key, blurb: T.blurb || "", place: g.place || "", character: g.character || "mixed", rain: num(g.rain, 0.15), laps: g.laps || LENGTH_LAPS, gp: g };
  }
  const outlook = (rain, fc) => {
    if (fc && typeof fc === "string") return fc;
    return rain < 0.12 ? "Dry all weekend" : rain < 0.3 ? "Mostly dry, a chance of a shower" : rain < 0.45 ? "Changeable: rain is possible" : "Rain likely";
  };
  const cash = (st) => num(st.budget, num(st.money, num(st.cash, 0)));
  const capOf = (st) => { const c = st.cap !== undefined ? st.cap : st.budgetCap; return typeof c === "object" && c ? c : { limit: num(c, 0), spent: num(st.spent, num(st.capUsed, 0)) }; };
  function teamsTable() { return arr(FD().TEAMS); }
  function standings(st) {
    const r = call("standings", st) || {};
    const drivers = arr(r.drivers).map((d) => ({ id: d.id, name: d.name || d.code || d.id, team: d.team, teamName: d.teamName, color: d.color, points: num(d.points), you: d.id === "YOU" || !!d.you, mine: d.team === "you" || !!d.mine, wins: num(d.wins) }));
    const teams = arr(r.teams).map((t) => ({ id: t.id, name: t.name || t.id, color: t.color, points: num(t.points), you: t.id === "you" || !!t.you }));
    return { drivers, teams };
  }
  function teamName(kit, id) {
    if (id === "you") return (kit.save.formula && kit.save.formula.team && kit.save.formula.team.name) || kit.save.team.name;
    const t = teamsTable().find((x) => x.id === id); return t ? t.name : id || "";
  }
  function teamColor(kit, id) {
    if (id === "you") return (kit.save.formula && kit.save.formula.team && kit.save.formula.team.color) || kit.save.team.color || "#d9b45f";
    const t = teamsTable().find((x) => x.id === id); return (t && (t.color || (t.colors && t.colors[0]))) || "#888888";
  }
  function areas() {
    const D = FD(), a = D.AREAS;
    if (Array.isArray(a) && a.length && typeof a[0] === "string") return a.map((id) => ({ id, ...((D.AREA_INFO && D.AREA_INFO[id]) || AREAS0[id] || { name: id }), ...((D.RD && D.RD[id]) || {}) }));
    const list = arr(a || D.RD).filter((x) => x.id);
    return list.length ? list : Object.entries(AREAS0).map(([id, x]) => ({ id, ...x }));
  }
  const rdLevels = () => (Array.isArray(FD().RD_LEVELS) ? FD().RD_LEVELS : []);
  const ratingOf = (st, id) => { const v = (st.perf || st.car || {})[id]; return num(typeof v === "object" && v ? v.value : v, 0); };
  const stepOf = (st, id) => { const v = (st.rd || st.dev || st.ladder || {})[id]; return Math.max(0, Math.round(num(typeof v === "object" && v ? (v.level !== undefined ? v.level : v.done) : v, 0))); };
  const ratingsOf = (d) => (d && (d.ratings || (d.pace !== undefined ? { pace: d.pace, racecraft: d.racecraft, tyre: d.tyre, wet: d.wet } : null))) || null;
  const ordersList = () => Object.entries(FD().ORDERS || ORDERS0);
  const projectsOf = (st) => arr(st.projects || (st.rd && st.rd.projects) || (st.car && st.car.projects));
  function allDrivers() { return arr(FD().DRIVERS); }
  function driverInfo(kit, st, ref, market) {
    if (!ref) return null;
    if (typeof ref === "object") return { ...ref, name: ref.name || ref.code || ref.id };
    if (ref === "YOU") return { id: "YOU", name: kit.save.profile.name, you: true };
    const d = (market || []).find((x) => x.id === ref) || allDrivers().find((x) => x.id === ref) || standings(st).drivers.find((x) => x.id === ref);
    return d ? { ...d, name: d.name || d.code || d.id } : { id: ref, name: ref };
  }
  const lineup = (st) => { const d = st.drivers || st.lineup || {}; return { you: d.you || "YOU", mate: d.mate || d.teammate || null, reserve: d.reserve || null }; };
  const planOf = (st, who) => { const p = (st.plans && st.plans[who]) || (st.plan && st.plan[who]) || (st.strategy && st.strategy[who]) || {}; return { startTyre: p.startTyre || "medium", plan: Array.isArray(p.plan) ? p.plan : Array.isArray(p.stops) ? p.stops : [] }; };
  const ordersOf = (st) => (typeof st.orders === "string" ? st.orders : st.orders && st.orders.mode) || "race";
  const setupOf = (st, track) => { const s = (st.setups && st.setups[track]) || (st.setup && st.setup[track]) || {}; const o = {}; for (const k of Object.keys(SETUP)) o[k] = clamp(Math.round(num(s[k], 0)), -2, 2); return o; };
  const sponsorsOf = (st) => arr(st.sponsors || (st.sponsor ? [st.sponsor] : []));
  const ratingText = (r) => (r ? [["pace", "Pace"], ["racecraft", "Racecraft"], ["tyre", "Tyres"], ["wet", "Wet"]].filter(([k]) => r[k] !== undefined).map(([k, n]) => `${n} ${Math.round(r[k])}`).join(" · ") : "");
  const avgRating = (r) => (r ? Math.round(["pace", "racecraft", "tyre", "wet"].reduce((s, k) => s + num(r[k], 60), 0) / 4) : 0);

  // ---------------------------------------------------------------- small pieces
  function tyreChip(kit, t, big) {
    const k = TYRES[t] ? t : "medium", s = kit.el("span", "gp-tyre gp-t-" + k + (big ? " big" : ""), k[0].toUpperCase());
    s.title = TYRES[k]; s.setAttribute("aria-label", TYRES[k] + " tyres"); return s;
  }
  const swatch = (kit, color) => { const s = kit.el("span", "race-sw"); s.style.background = color || "#888"; return s; };
  function miniTable(kit, rows, top, label) {
    const shown = rows.slice(0, top), mine = rows.map((r, i) => ({ r, i })).filter(({ r, i }) => (r.you || r.mine) && i >= top);
    const tr = (r, i) => kit.el("tr", r.you || r.mine ? "me" : "", kit.el("td", "", `P${i + 1}`), kit.el("td", "", swatch(kit, r.color || teamColor(kit, r.team || r.id)), r.name), kit.el("td", "", `${r.points} pts`));
    return kit.el("div", "race-panel", kit.el("p", "race-lbl", label), rows.length
      ? kit.el("table", "race-classif", kit.el("tbody", "", ...shown.map((r, i) => tr(r, i)), ...(mine.length ? [kit.el("tr", "gp-gap", kit.el("td", "", "…"), kit.el("td", ""), kit.el("td", ""))] : []), ...mine.map(({ r, i }) => tr(r, i))))
      : kit.el("p", "race-note", "No points scored yet."));
  }
  function inlineConfirm(kit, label, question, yes, fn, cls = "alt") {
    const box = kit.el("div", "gp-confirm");
    const ask = () => { box.replaceChildren(kit.el("p", "race-goal bad", question), kit.el("div", "race-stack row", kit.btn(yes, fn, "small danger"), kit.btn("Cancel", reset, "alt small"))); const b = box.querySelector("button"); if (b) b.focus({ preventScroll: true }); };
    const reset = () => box.replaceChildren(kit.btn(label, ask, cls));
    reset(); return box;
  }
  function seg(kit, id, value, opts, onPick, labelOf = (v) => (v > 0 ? "+" + v : String(v))) {
    const g = kit.el("div", "gp-seg"); g.setAttribute("role", "group"); g.id = id;
    for (const v of opts) {
      const b = kit.el("button", "gp-segbtn" + (v === value ? " on" : ""), labelOf(v)); b.type = "button"; b.dataset.v = String(v);
      b.setAttribute("aria-pressed", String(v === value));
      b.addEventListener("click", () => { if (kit.audio) kit.audio.click(); onPick(v); });
      g.append(b);
    }
    return g;
  }
  const tyreSelect = (kit, id, label, value, list, onChange) => kit.select(id, label, value, list.map((t) => [t, TYRES[t]]), onChange);

  // ---------------------------------------------------------------- hub
  function hub(kit) {
    const save = kit.save, st = save.formula;
    kit.view.status(`${MODE}.`);
    if (!ready()) return kit.frame(MODE, SERIES, [kit.el("p", "race-note", "The series isn't available in this copy of the game.")]);
    if (!st) return intro(kit);
    const cal = calendar(st), wk = weekendOf(st), T = trackInfo(wk.track), S = standings(st), cap = capOf(st), p = prefs(st);
    kit.view.backdrop(R().TRACKS[wk.track] ? wk.track : "harbour", "day");
    const over = seasonOver(st), done = doneSet(st);
    const nextCard = over ? kit.el("div", "race-panel mission", kit.el("p", "race-eyebrow", `Season ${seasonOf(st)} complete`), kit.el("b", "race-title", seasonVerdict(kit, S)),
      kit.el("p", "race-note", "Every round is run. Start the next season: your team, car and budget carry on, the points reset."),
      kit.btn(`Start season ${seasonOf(st) + 1}`, () => {
        const r = call("endSeason", st);
        if (!ok(r)) return kit.toast(why(r), "warn");
        if (r && typeof r === "object" && r.state) kit.save.formula = r.state; else if (r && typeof r === "object" && r.season && r.v !== undefined) kit.save.formula = r;
        kit.persist(); kit.toast(`Season ${seasonOf(kit.save.formula)}: a fresh start.`, "gold"); kit.show(() => hub(kit), { replace: true });
      }, "", { "data-autofocus": "" }))
      : kit.el("div", "race-panel mission gp-next",
        kit.el("p", "race-eyebrow", `Round ${wk.round} of ${cal.length}${done.size ? " · weekend under way" : " · next weekend"}`),
        kit.el("b", "race-title", T.name), T.place ? kit.el("p", "race-note", T.place) : null,
        kit.el("div", "race-tags", chip(kit, CHARACTER[T.character] ? T.character : "mixed"), wk.sprint ? kit.chip("Sprint weekend", "gold") : null, kit.chip(outlook(T.rain, st.weekend && st.weekend.forecast)),
          kit.chip(`${(T.laps && T.laps[p.length]) || LENGTH_LAPS[p.length]} laps · ${LENGTH[p.length].toLowerCase()}`)),
        kit.el("p", "race-note", CHARACTER[T.character] || T.blurb),
        kit.btn(done.size ? "Back to the weekend" : "Go to the weekend", () => kit.show(() => weekend(kit)), "", { "data-autofocus": "" }));
    return kit.frame(MODE, `${SERIES} · Season ${seasonOf(st)}`, [
      kit.el("p", "race-wallet", kit.chip(teamName(kit, "you"), "gold"), kit.chip(`Budget ${kit.money(cash(st))}`), cap.limit ? kit.chip(`Cap ${kit.money(cap.spent)} of ${kit.money(cap.limit)}`) : null),
      nextCard,
      kit.el("div", "race-grid2", kit.btn("Team HQ", () => kit.show(() => teamHQ(kit)), "alt"), kit.btn("Calendar", () => kit.show(() => calendarScreen(kit)), "alt"),
        kit.btn("Standings", () => kit.show(() => standingsScreen(kit)), "alt"), kit.btn("Series settings", () => kit.show(() => settingsScreen(kit)), "alt")),
      kit.el("div", "gp-two", miniTable(kit, S.drivers, 5, "Drivers"), miniTable(kit, S.teams, 4, "Teams")),
      inlineConfirm(kit, "Start a new series", "Start over? This series, its points and your team's progress are lost.", "Yes, start over", () => startSeries(kit)),
      kit.btn("Main menu", () => kit.mainMenu(), "alt small")], { noBack: true });
  }
  const chip = (kit, ch) => kit.chip(ch[0].toUpperCase() + ch.slice(1));
  function seasonVerdict(kit, S) {
    const me = S.drivers.findIndex((d) => d.you), team = S.teams.findIndex((t) => t.you);
    if (me === 0) return "Drivers' champion";
    if (team === 0) return "Teams' champions";
    return `P${me + 1} drivers · P${team + 1} teams`;
  }
  function intro(kit) {
    return kit.frame(MODE, SERIES, [
      kit.el("p", "race-line", `Eight rounds on eight new circuits in open-wheel single-seaters, the quickest cars in Kerbside. You drive one and run the team: ${kit.save.team.name}.`),
      kit.el("ul", "race-list", ...["Practice, qualifying, sprints on rounds 3 and 6, and the race.", "Tyres, pit stops, overtake boost and an ERS battery.", "Safety cars, flags, penalties and changing weather.",
        "Develop the car, hire your teammate, sign sponsors and set the strategy."].map((t) => kit.el("li", "race-li", kit.el("span", "", t)))),
      kit.btn("Start the series", () => startSeries(kit), "", { "data-autofocus": "" })]);
  }
  function startSeries(kit) {
    const st = call("fresh", kit.save);
    if (!st || typeof st !== "object" || st.ok === false) return kit.toast(why(st), "warn");
    kit.save.formula = st; mem.done = {}; mem.results = {}; prefs(st); kit.persist();
    kit.toast(`Welcome to the ${SERIES}.`, "gold"); kit.show(() => hub(kit), { replace: true });
  }

  // ---------------------------------------------------------------- circuit maps (drawn by KerbsideFormulaView.drawMap)
  const FV = () => root.KerbsideFormulaView || null;
  const km = (m) => (m / 1000).toFixed(3) + " km";
  function lapRecord(st, key) {
    const r = (st.records && st.records[key]) || (st.lapRecords && st.lapRecords[key]) || mem.records[key];
    if (!r) return null;
    return typeof r === "number" ? { time: r } : { time: num(r.time), who: r.who || r.name || "" };
  }
  // A diagram canvas that redraws itself at its on-screen size (and again when that changes).
  function mapCanvas(kit, key, o) {
    const T = R().TRACKS[key], cv = kit.el("canvas", "gp-cmap" + (o.cls ? " " + o.cls : ""));
    cv.setAttribute("role", "img"); cv.setAttribute("aria-label", `Map of ${(T && T.name) || key}`);
    try { const t = R().track(key); cv.style.aspectRatio = String(clamp((t.maxX - t.minX + 400) / (t.maxY - t.minY + 400), o.minAR || 1.05, 2.1)); } catch { /* a default size */ }
    const draw = () => { if (cv.isConnected && cv.clientWidth && FV()) FV().drawMap(cv, key, { w: cv.clientWidth, h: cv.clientHeight, labels: !!o.labels, pad: o.pad, line: o.line, zones: o.zones, pit: o.pit, arrow: o.arrow }); };
    if (root.ResizeObserver) new root.ResizeObserver(draw).observe(cv);
    root.requestAnimationFrame(draw);
    return cv;
  }
  function legend(kit) {
    const item = (cls, label) => kit.el("span", "gp-key", kit.el("i", "gp-key-" + cls), label);
    return kit.el("div", "gp-legend", item("s1", "Sector 1"), item("s2", "Sector 2"), item("s3", "Sector 3"), item("boost", "Boost zone"), item("det", "Detection"), item("pit", "Pit lane"));
  }
  // The full circuit guide: the map with numbered corners (tap or hover for the name), the key, and the facts.
  function circuitCard(kit, key, o = {}) {
    const info = FV() && FV().mapInfo ? FV().mapInfo(key) : null; if (!info) return null;
    const st = kit.save.formula, T = trackInfo(key), p = prefs(st), laps = num(T.laps && T.laps[p.length], LENGTH_LAPS[p.length]);
    const cv = mapCanvas(kit, key, { labels: true, cls: o.compact ? "compact" : "" });
    const named = info.corners.some((c) => c.name);
    const cap = kit.el("p", "race-note gp-cornercap", named ? "Tap a corner number for its name." : `${info.corners.length} corners, numbered from the start line.`);
    const pick = (e) => {
      const r = cv.getBoundingClientRect(), c = FV().cornerAt(cv, e.clientX - r.left, e.clientY - r.top);
      if (c) cap.textContent = `Turn ${c.n}${c.name ? ": " + c.name : ""}`;
      cv.style.cursor = c ? "pointer" : "";
    };
    cv.addEventListener("pointerdown", pick); cv.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") pick(e); });
    const mine = kit.save.best && kit.save.best[key], rec = lapRecord(st, key);
    const fact = (l, v) => kit.el("div", "gp-fact", kit.el("span", "race-lbl", l), kit.el("b", "", v));
    const facts = kit.el("div", "gp-facts", fact("Lap", km(info.metres)), fact("Corners", String(info.corners.length)), fact("Boost zones", String(info.zones)),
      fact("Race", `${laps} laps · ${(info.metres * laps / 1000).toFixed(1)} km`), fact("Lap record", rec && rec.time ? kit.fmt(rec.time) + (rec.who ? " · " + rec.who : "") : "–"), fact("Your best", mine ? kit.fmt(mine) : "–"));
    const corners = named ? kit.el("details", "gp-corners", kit.el("summary", "race-lbl", "Corner names"),
      kit.el("ol", "gp-cornerlist", ...info.corners.map((c) => kit.el("li", "", kit.el("b", "", String(c.n)), " ", c.name || "")))) : null;
    return kit.el("div", "race-panel gp-circuit" + (o.compact ? " compact" : ""),
      o.compact ? null : kit.el("div", "gp-circuit-h", kit.el("b", "", T.name), kit.el("span", "race-sub", [T.place, CHARACTER[T.character]].filter(Boolean).join(" · "))),
      cv, cap, legend(kit), o.compact ? null : facts, o.compact ? kit.el("p", "race-note", `${km(info.metres)} a lap · ${info.zones} boost zone${info.zones === 1 ? "" : "s"}. Detection points are where you need to be within a second of the car ahead.`) : corners);
  }

  // ---------------------------------------------------------------- calendar, standings, settings
  function calendarScreen(kit) {
    const st = kit.save.formula, cal = calendar(st), now = roundOf(st), res = st.results || st.history || [];
    return kit.frame("Calendar", `${SERIES} · Season ${seasonOf(st)}`, [kit.el("div", "gp-calendar", ...cal.map((w) => {
      const T = trackInfo(w.track), r = arr(res).find((x) => num(x.round) === w.round), state = w.round < now ? "done" : w.round === now ? "current" : "", info = FV() && FV().mapInfo ? FV().mapInfo(w.track) : null;
      return kit.el("div", "gp-round " + state, kit.el("div", "gp-round-h", kit.el("b", "", `Round ${w.round}`), w.round < now ? kit.chip("Done", "done") : w.round === now ? kit.chip("Next", "current") : w.sprint ? kit.chip("Sprint", "gold") : null),
        info ? mapCanvas(kit, w.track, { labels: false, arrow: false, pad: 10, cls: "mini", minAR: 1.2 }) : null,
        kit.el("b", "gp-round-name", T.name),
        kit.el("span", "race-sub", [T.place, info ? km(info.metres) : null, info ? `${info.corners.length} corners` : null, r && r.place ? `you P${r.place}` : null].filter(Boolean).join(" · ")));
    })), kit.el("p", "race-note", "Sprint weekends: rounds 3 and 6. Open the weekend for the full circuit guide.")]);
  }
  function standingsScreen(kit) {
    const st = kit.save.formula, S = standings(st);
    const table = (rows, team) => kit.el("table", "race-classif", kit.el("tbody", "", ...rows.map((r, i) => kit.el("tr", r.you || r.mine ? "me" : "", kit.el("td", "", `P${i + 1}`),
      kit.el("td", "", swatch(kit, r.color || teamColor(kit, team ? r.id : r.team)), r.name, team ? null : kit.el("span", "race-sub gp-teamname", " " + (r.teamName || teamName(kit, r.team)))), kit.el("td", "", `${r.points} pts`)))));
    return kit.frame("Standings", `${SERIES} · after round ${Math.min(calendar(st).length, roundOf(st) - 1) || 0}`, [
      kit.el("p", "race-lbl", "Drivers"), S.drivers.length ? table(S.drivers, false) : kit.el("p", "race-note", "No points yet."),
      kit.el("p", "race-lbl", "Teams"), S.teams.length ? table(S.teams, true) : kit.el("p", "race-note", "No points yet."),
      kit.el("p", "race-note", "Race points 25 18 15 12 10 8 6 4 2 1, plus 1 for the fastest lap in the top ten. Sprint points 8 down to 1.")]);
  }
  function settingsScreen(kit) {
    const st = kit.save.formula, p = prefs(st);
    return kit.frame("Series settings", MODE, [
      kit.el("div", "race-fields",
        kit.select("gp-length", "Race length", p.length, Object.entries(LENGTH).map(([k, n]) => [k, `${n} · ${LENGTH_LAPS[k]} laps`]), (v) => { p.length = v; kit.persist(); }),
        kit.select("gp-radio", "Team radio", p.radio ? "on" : "off", [["on", "On: spoken and captions"], ["off", "Off"]], (v) => { p.radio = v === "on"; kit.persist(); }),
        // your helmet: white, your team's colours, or one of the series palette
        kit.select("gp-helmet", "Your helmet", st.settings && st.settings.helmet || "#f4f4f4", [["#f4f4f4", "White"], [st.team.color, "Team colour"], [st.team.color2, "Team second colour"],
          ...((root.KerbsideFormulaData && root.KerbsideFormulaData.HELMET_COLOURS) || []).slice(0, 8).map((c, i) => [c, `Design ${i + 1}`])].filter(([c], i, a) => a.findIndex(([d]) => d === c) === i),
          (v) => { st.settings = st.settings || {}; st.settings.helmet = v; kit.persist(); })),
      kit.el("p", "race-note", "Race length is how many laps the race runs; tyre wear and the battery scale so one pit stop is right at every length. Sprints run about half the distance. The radio speaks only when the game's sound and announcer are on; the captions always show."),
      kit.btn("Game settings (controls, sound)", () => kit.settings(), "alt small")]);
  }

  // ---------------------------------------------------------------- Team HQ
  function teamHQ(kit) {
    const st = kit.save.formula, cap = capOf(st);
    const TABS = { car: "Car", drivers: "Drivers", sponsors: "Sponsors and budget", strategy: "Strategy" };
    const tabs = kit.el("div", "race-tabs", ...Object.entries(TABS).map(([k, n]) => {
      const b = kit.el("button", "race-tab" + (k === hqTab ? " on" : ""), n); b.type = "button"; b.setAttribute("aria-pressed", String(k === hqTab)); b.dataset.tab = k;
      b.addEventListener("click", () => { hqTab = k; if (kit.audio) kit.audio.click(); kit.show(() => teamHQ(kit), { replace: true }); }); return b;
    }));
    const body = hqTab === "drivers" ? driversTab(kit, st) : hqTab === "sponsors" ? sponsorsTab(kit, st) : hqTab === "strategy" ? strategyTab(kit, st) : carTab(kit, st);
    return kit.frame("Team HQ", `${teamName(kit, "you")} · Season ${seasonOf(st)}, round ${Math.min(roundOf(st), calendar(st).length)}`, [
      kit.el("p", "race-wallet", kit.chip(`Budget ${kit.money(cash(st))}`, "gold"), cap.limit ? kit.chip(`Cap ${kit.money(cap.spent)} of ${kit.money(cap.limit)}`) : null), tabs, ...[].concat(body)]);
  }
  const refreshHQ = (kit) => kit.show(() => teamHQ(kit), { replace: true });
  function carTab(kit, st) {
    const list = areas(), proj = projectsOf(st), round = roundOf(st), ladder = rdLevels();
    const pbar = (v, cls = "up") => { const b = kit.el("div", "race-bar"), i = kit.el("i", cls); i.style.width = Math.round(clamp(v, 0, 1) * 100) + "%"; b.append(i); return b; };
    const start = (a) => {
      const r = call("startProject", st, a.id);
      if (!ok(r)) return kit.toast(why(r), "warn");
      kit.persist(); kit.toast(`${a.name || a.id}: project started.`, "info"); refreshHQ(kit);
    };
    return [kit.el("div", "race-panel", kit.el("p", "race-lbl", "Research and development"), ...list.map((a) => {
      const rating = ratingOf(st, a.id), step = stepOf(st, a.id), max = num(a.max, ladder.length || 5), next = ladder[step];
      const busy = proj.find((p) => (p.area || p.id) === a.id), cost = has("projectCost") ? num(call("projectCost", st, a.id)) : next ? num(next.cost) : 0;
      const action = busy ? kit.chip(arrival(busy, round), "current") : step >= max ? kit.chip("All this season's updates done", "done")
        : kit.btn(`Develop · ${kit.money(cost)}`, () => start(a), "small", { "data-area": a.id, "aria-label": `Develop ${a.name || a.id} for ${kit.money(cost)}` });
      return kit.el("div", "gp-area", kit.el("div", "gp-area-h", kit.el("b", "", a.name || a.id), kit.el("span", "race-sub", rating ? `Rating ${Math.round(rating)}` : "")),
        rating ? pbar(rating / 100) : null, kit.el("p", "race-note", [a.blurb, `Update ${Math.min(step + 1, max)} of ${max} this season${next && !busy && step < max ? `: arrives ${num(next.rounds, 1) === 1 ? "next round" : `in ${next.rounds} rounds`}, +${num(next.gain)}` : ""}.`].filter(Boolean).join(" ")),
        kit.el("div", "race-stack row", action));
    })),
    kit.el("div", "race-panel", kit.el("p", "race-lbl", "Projects in progress"), proj.length
      ? kit.el("ul", "race-list", ...proj.map((p) => { const a = list.find((x) => x.id === (p.area || p.id)) || { name: p.area || p.id }; return kit.el("li", "race-li", kit.el("span", "", a.name), kit.el("span", "race-sub", arrival(p, round))); }))
      : kit.el("p", "race-note", "Nothing in the wind tunnel. Start a project: the parts arrive at a later round.")),
    kit.el("p", "race-note", "Each update costs more and takes longer than the last, and every one counts toward the budget cap. Reliability keeps you running to the flag; the rest make the car quicker.")];
  }
  function arrival(p, round) {
    const at = p.arrive !== undefined ? p.arrive : p.due !== undefined ? p.due : p.round !== undefined ? p.round : p.eta;
    if (typeof at === "number") return at <= round ? "Arrives this weekend" : `Arrives round ${at}`;
    if (typeof p.left === "number") return p.left <= 0 ? "Arrives this weekend" : `Arrives in ${p.left} round${p.left === 1 ? "" : "s"}`;
    return "In progress";
  }
  function driversTab(kit, st) {
    const market = arr(call("market", st)), L = lineup(st);
    const card = (role, label, ref) => {
      const d = driverInfo(kit, st, ref, market);
      if (!d) return kit.el("li", "race-li", kit.el("span", "", `${label}: nobody`), kit.el("span", "race-sub", "Hire one from the market below."));
      return kit.el("li", "race-li", kit.el("span", "", `${label}: ${d.name}`), kit.el("span", "race-sub", [ratingText(ratingsOf(d)), d.salary ? `${kit.money(d.salary)} a season` : null, d.until ? `contract to season ${d.until}` : null].filter(Boolean).join(" · ") || (role === "you" ? "That's you. Your ratings are how you drive." : "")),
        role === "you" ? kit.chip("Driver and boss", "gold") : kit.el("div", "race-stack row",
          kit.btn("Extend 2 seasons", () => { const r = call("extend", st, role, 2); if (!ok(r)) return kit.toast(why(r), "warn"); kit.persist(); kit.toast(`${d.name} signed to season ${r.until} (${kit.money(r.salary)} a season, ${kit.money(r.fee)} signing fee).`, "info"); refreshHQ(kit); }, "alt small"),
          inlineConfirm(kit, "Release", `Release ${d.name}?`, "Release", () => { const r = call("release", st, role); if (!ok(r)) return kit.toast(why(r), "warn"); kit.persist(); kit.toast(`${d.name} released.`, "info"); refreshHQ(kit); }, "alt small")));
    };
    const rows = market.map((d) => kit.el("li", "race-li gp-market", kit.el("span", "", `${d.name || d.id}${ratingsOf(d) ? " · " + avgRating(ratingsOf(d)) : ""}`),
      kit.el("span", "race-sub", [ratingText(ratingsOf(d)), d.salary ? `${kit.money(d.salary)} a season` : null, d.fee ? `fee ${kit.money(d.fee)}` : null, d.team && d.team !== "free" ? `at ${teamName(kit, d.team)}` : "free agent"].filter(Boolean).join(" · ")),
      kit.el("div", "race-stack row", kit.btn("Teammate", () => hire(kit, st, d, "mate"), "small", { "aria-label": `Hire ${d.name || d.id} as teammate` }), kit.btn("Reserve", () => hire(kit, st, d, "reserve"), "alt small", { "aria-label": `Sign ${d.name || d.id} as reserve` }))));
    return [kit.el("div", "race-panel", kit.el("p", "race-lbl", "Your drivers"), kit.el("ul", "race-list", card("you", "You", L.you), card("mate", "Teammate", L.mate), card("reserve", "Reserve", L.reserve))),
      kit.el("div", "race-panel", kit.el("p", "race-lbl", "Driver market"), rows.length ? kit.el("ul", "race-list", ...rows) : kit.el("p", "race-note", "Nobody is on the market right now. Try again after the next round."),
        kit.el("p", "race-note", "Ratings out of 100: pace, racecraft (wheel-to-wheel), tyres (how gently) and wet weather. Salaries are paid from the budget every round."))];
  }
  function hire(kit, st, d, role) {
    const r = call("hire", st, d.id, role);
    if (!ok(r)) return kit.toast(why(r), "warn");
    kit.persist(); kit.toast(`${d.name || d.id} signs as your ${role === "mate" ? "teammate" : "reserve"}.`, "gold"); refreshHQ(kit);
  }
  function sponsorsTab(kit, st) {
    const mine = sponsorsOf(st), offers = arr(call("sponsorOffers", st)), cap = capOf(st);
    const pays = (s) => [s.pay ? `${kit.money(s.pay)} a round` : s.amount ? kit.money(s.amount) : null, s.bonus ? `bonus ${kit.money(s.bonus)}` : null, s.goal ? (typeof s.goal === "string" ? s.goal : s.goal.text || "") : null].filter(Boolean).join(" · ");
    const nameOf = (s) => (typeof s === "string" ? ((arr(FD().SPONSORS).find((x) => x.id === s) || {}).name || s) : s.name || s.id);
    return [kit.el("div", "race-stats", stat(kit, "Budget", kit.money(cash(st))), stat(kit, "Spent toward cap", cap.limit ? kit.money(cap.spent) : "–"), stat(kit, "Budget cap", cap.limit ? kit.money(cap.limit) : "–")),
      kit.el("div", "race-panel", kit.el("p", "race-lbl", "Your sponsors"), mine.length
        ? kit.el("ul", "race-list", ...mine.map((s) => kit.el("li", "race-li", kit.el("span", "", nameOf(s.value !== undefined ? s.value : s)), kit.el("span", "race-sub", typeof s === "object" ? pays(s) || s.blurb || "" : ""))))
        : kit.el("p", "race-note", "No sponsors yet. Sign one below: they pay every round, and more for results.")),
      kit.el("div", "race-panel", kit.el("p", "race-lbl", "Offers"), offers.length
        ? kit.el("ul", "race-list", ...offers.map((s) => kit.el("li", "race-li", kit.el("span", "", s.name || s.id), kit.el("span", "race-sub", [s.blurb, pays(s)].filter(Boolean).join(" · ")),
          kit.btn("Sign", () => { const r = call("signSponsor", st, s.id); if (!ok(r)) return kit.toast(why(r), "warn"); kit.persist(); kit.toast(`Signed with ${s.name || s.id}.`, "gold"); refreshHQ(kit); }, "small", { "aria-label": `Sign with ${s.name || s.id}` }))))
        : kit.el("p", "race-note", "No offers this week. Results bring sponsors to you.")),
      kit.el("p", "race-note", "The budget pays salaries and development. The cap limits what a team may spend in a season, however rich it is.")];
  }
  const stat = (kit, l, v) => kit.el("div", "race-stat", kit.el("div", "race-lbl", l), kit.el("div", "race-v", v));
  function planEditor(kit, st, who, laps, onChange) {
    const p = planOf(st, who), plan = p.plan.length ? p.plan.map((x) => ({ lap: num(x.lap, 2), tyre: x.tyre || "hard" })) : [{ lap: Math.max(1, Math.round(laps / 2)), tyre: p.startTyre === "hard" ? "medium" : "hard" }];
    const cur = { startTyre: p.startTyre, plan };
    const save = () => onChange({ startTyre: cur.startTyre, plan: cur.plan.map((x) => ({ ...x })) });
    const lapOpts = [...Array(Math.max(1, laps - 1)).keys()].map((k) => [k + 1, `End of lap ${k + 1}`]);
    const box = kit.el("div", "gp-plan");
    const render = () => {
      box.replaceChildren(
        kit.el("div", "race-fields", tyreSelect(kit, `gp-${who}-start`, "Start on", cur.startTyre, DRY.concat(["inter", "wet"]), (v) => { cur.startTyre = v; save(); render(); }),
          kit.select(`gp-${who}-stops`, "Stops", cur.plan.length, [[1, "One stop"], [2, "Two stops"]], (v) => {
            const n = Number(v); while (cur.plan.length < n) cur.plan.push({ lap: Math.min(laps - 1, (cur.plan[cur.plan.length - 1] || { lap: 1 }).lap + Math.max(1, Math.round(laps / 3))), tyre: "medium" });
            cur.plan.length = n; save(); render(); })),
        ...cur.plan.map((s, i) => kit.el("div", "race-fields",
          kit.select(`gp-${who}-lap${i}`, `Stop ${i + 1}`, Math.min(s.lap, laps - 1), lapOpts, (v) => { s.lap = Number(v); save(); }),
          tyreSelect(kit, `gp-${who}-tyre${i}`, "Fit", s.tyre, DRY.concat(["inter", "wet"]), (v) => { s.tyre = v; save(); render(); }))),
        ...(twoCompounds(cur) ? [] : [kit.el("p", "race-goal bad", "A dry race needs two different dry compounds: change one of the tyres.")]));
    };
    render(); return box;
  }
  const twoCompounds = (p) => new Set([p.startTyre, ...p.plan.map((x) => x.tyre)].filter((t) => DRY.includes(t))).size >= 2 || ![p.startTyre, ...p.plan.map((x) => x.tyre)].every((t) => DRY.includes(t));
  const raceLaps = (st, wk) => { const T = trackInfo(wk.track), p = prefs(st); return num(T.laps && T.laps[p.length], LENGTH_LAPS[p.length]); };
  function strategyTab(kit, st) {
    const wk = weekendOf(st), laps = raceLaps(st, wk), mate = driverInfo(kit, st, lineup(st).mate);
    return [kit.el("div", "race-panel", kit.el("p", "race-lbl", `Teammate's tyre plan${mate ? ": " + mate.name : ""}`),
      kit.el("p", "race-note", `For the next race: ${trackInfo(wk.track).name}, ${laps} laps. The plan follows the race length you chose.`),
      planEditor(kit, st, "mate", laps, (plan) => { const r = call("setPlan", st, "mate", plan); if (!ok(r)) return kit.toast(why(r), "warn"); if (!has("setPlan")) (st.plans = st.plans || {}).mate = plan; kit.persist(); })),
    kit.el("div", "race-panel", kit.el("p", "race-lbl", "Team orders"),
      kit.select("gp-orders", "When your cars are close", ordersOf(st), ordersList(), (v) => { const r = call("setOrders", st, v); if (!ok(r)) return kit.toast(why(r), "warn"); if (!has("setOrders")) st.orders = v; kit.persist(); kit.toast("Team orders set.", "info"); }),
      kit.el("p", "race-note", "Race each other: your teammate races you like anyone else. Hold position: no passing each other. Let the faster car by: whoever is quicker on the day goes ahead."))];
  }

  // ---------------------------------------------------------------- the weekend
  function weekend(kit) {
    const st = kit.save.formula;
    if (!st || seasonOver(st)) return hub(kit);
    const wk = weekendOf(st), T = trackInfo(wk.track), done = doneSet(st), list = sessionsOf(wk), res = mem.results[memKey(st)] || {};
    kit.view.backdrop(R().TRACKS[wk.track] ? wk.track : "harbour", "day");
    kit.view.status(`Round ${wk.round}: ${T.name}.`);
    const nextIdx = list.findIndex((s, i) => !done.has(s) && !list.slice(i + 1).some((x) => done.has(x)));
    const rows = list.map((s, i) => {
      const isDone = done.has(s), isNext = i === nextIdx, skipped = !isDone && i < nextIdx, r = res[s];
      const action = isDone || skipped ? null : isNext || (s === "quali" && nextIdx === 0)
        ? kit.btn(s === "practice" ? "Set up and run" : s === "race" ? "Strategy and race" : `Run ${SESSION[s].toLowerCase()}`, () => openSession(kit, s), isNext ? "small" : "alt small", isNext ? { "data-autofocus": "", "data-session": s } : { "data-session": s }) : null;
      return kit.el("li", "race-li " + (isDone ? "done" : isNext ? "story" : "locked"), kit.el("span", "", (isDone ? "✓ " : isNext ? "▸ " : "· ") + SESSION[s]),
        kit.el("span", "race-sub", isDone ? (r ? r.line : "Done") : skipped ? "Skipped" : s === "practice" ? "Try a car setup and learn the track. Optional." : s === "quali" ? (wk.sprint ? "Sets the grid for the sprint and the race." : "Sets the grid for the race.") : s === "sprint" ? "A short race for 8 down to 1 points. The grid comes from qualifying." : "The grand prix: points, prize money and the round."),
        action || (isDone ? kit.chip("Done", "done") : null));
    });
    return kit.frame(T.name, `Round ${wk.round} · ${SERIES}`, [
      kit.el("div", "race-tags", T.place ? kit.chip(T.place) : null, chip(kit, T.character), wk.sprint ? kit.chip("Sprint weekend", "gold") : null, kit.chip(outlook(T.rain, st.weekend && st.weekend.forecast))),
      kit.el("ul", "race-list gp-sessions", ...rows),
      circuitCard(kit, wk.track),
      kit.el("div", "race-grid2", kit.btn("Team HQ", () => kit.show(() => teamHQ(kit)), "alt"), kit.btn("Series hub", () => kit.show(() => hub(kit), { replace: true }), "alt"))], { noBack: true });
  }
  function openSession(kit, s) {
    if (s === "practice") return kit.show(() => practiceScreen(kit));
    if (s === "race") return kit.show(() => strategyScreen(kit));
    runSession(kit, s, {});
  }
  function practiceScreen(kit) {
    const st = kit.save.formula, wk = weekendOf(st), T = trackInfo(wk.track), setup = setupOf(st, wk.track), adv = ADVICE[T.character] || ADVICE.mixed;
    const store = () => { const r = call("setSetup", st, wk.track, { ...setup }); if (!ok(r)) kit.toast(why(r), "warn"); if (!has("setSetup")) (st.setups = st.setups || {})[wk.track] = { ...setup }; kit.persist(); };
    const rows = Object.entries(SETUP).map(([k, S]) => {
      const hint = kit.el("p", "race-note gp-hint", S.hint[setup[k] + 2]);
      const box = kit.el("div", "gp-setrow", kit.el("span", "race-lbl", S.name));
      const make = () => seg(kit, "gp-set-" + k, setup[k], [-2, -1, 0, 1, 2], (v) => { setup[k] = v; hint.textContent = S.hint[v + 2]; store(); box.replaceChild(make(), box.children[1]); });
      box.append(make(), hint); return box;
    });
    const advice = Object.entries(adv).filter(([, v]) => v).map(([k, v]) => `${SETUP[k].name.toLowerCase()} ${v > 0 ? "+" + v : v}`).join(", ");
    return kit.frame("Practice", `Round ${wk.round} · ${T.name}`, [
      kit.el("p", "race-note", `${CHARACTER[T.character] || ""}. The engineer would start from ${advice || "the standard setup"}.`),
      kit.el("div", "gp-setup", ...rows),
      kit.el("div", "race-stack row", kit.btn("Run practice", () => runSession(kit, "practice", { setup: { ...setup } }), "", { "data-autofocus": "" }),
        kit.btn("Engineer's setup", () => { Object.assign(setup, adv); store(); kit.show(() => practiceScreen(kit), { replace: true }); }, "alt small"),
        kit.btn("Skip practice", () => { (mem.done[memKey(st)] = mem.done[memKey(st)] || []).push("practice"); kit.show(() => weekend(kit), { replace: true }); }, "alt small")),
      kit.el("p", "race-note", "Practice runs a few laps on your own clock. Your setup is kept for qualifying and the races here.")]);
  }
  function strategyScreen(kit) {
    const st = kit.save.formula, wk = weekendOf(st), T = trackInfo(wk.track), laps = raceLaps(st, wk), mine = planOf(st, "you");
    let my = { startTyre: mine.startTyre, plan: mine.plan };
    // a race that starts in the rain: start on intermediates (once a weekend; after that your own choice stands)
    const pattern = st.weekend && st.weekend.weather && st.weekend.weather.pattern, wetStart = pattern === "wet" || pattern === "drying", wk2 = memKey(st) + ":wet";
    let wetNote = null;
    if (wetStart && !mem.done[wk2]) {
      mem.done[wk2] = true;
      if (DRY.includes(my.startTyre)) {
        my = { startTyre: "inter", plan: pattern === "drying" ? [{ lap: Math.max(2, Math.round(laps / 2)), tyre: "medium" }] : [] };
        const r = call("setPlan", st, "you", my); if (!ok(r) || !has("setPlan")) (st.plans = st.plans || {}).you = my; kit.persist();
        wetNote = pattern === "drying" ? "The race starts wet and should dry: you start on intermediates with a stop for mediums halfway." : "The race starts wet: you start on intermediates. Switch to wets if it gets heavier.";
      }
    }
    const grid = mem.results[memKey(st)] && mem.results[memKey(st)].quali, gridPos = grid && grid.myPlace;
    const editor = planEditor(kit, st, "you", laps, (p) => { my = p; const r = call("setPlan", st, "you", p); if (!ok(r)) kit.toast(why(r), "warn"); if (!has("setPlan")) (st.plans = st.plans || {}).you = p; kit.persist(); });
    const mateEd = planEditor(kit, st, "mate", laps, (p) => { const r = call("setPlan", st, "mate", p); if (!ok(r)) kit.toast(why(r), "warn"); if (!has("setPlan")) (st.plans = st.plans || {}).mate = p; kit.persist(); });
    const wet = T.rain >= 0.3;
    return kit.frame("Race strategy", `Round ${wk.round} · ${T.name} · ${laps} laps`, [
      kit.el("p", "race-note", `${gridPos ? `You start P${gridPos}. ` : ""}Softs are quickest but wear twice as fast as mediums; hards last longest. ${wet ? "Rain is possible: switch to intermediates or wets from the pit wall if it comes. " : ""}Press B or the BOX button to come in when you choose; the plan is what the pit wall calls.`),
      wetNote ? kit.el("p", "race-goal", wetNote) : null,
      circuitCard(kit, wk.track, { compact: true }),
      kit.el("div", "race-panel", kit.el("p", "race-lbl", "Your plan"), editor),
      kit.el("details", "race-panel gp-details", kit.el("summary", "race-lbl", "Teammate's plan"), mateEd),
      kit.el("div", "race-stack row", kit.btn("Start the race", () => runSession(kit, "race", { plan: my }), "", { "data-autofocus": "" }), kit.btn("Back to the weekend", () => kit.back(), "alt"))]);
  }

  // ---------------------------------------------------------------- running a session
  function runSession(kit, session, extra) {
    const save = kit.save, st = save.formula, wk = weekendOf(st), p = prefs(st);
    let cfg = call("sessionConfig", st, save, session, { length: p.length, radio: p.radio });
    if (!cfg || typeof cfg !== "object" || cfg.ok === false) return kit.toast(why(cfg), "warn");
    cfg = { ...cfg, mode: "formula", title: cfg.title || `${SESSION[session]} · Round ${wk.round}` };
    cfg.formula = { ...(cfg.formula || {}), session: (cfg.formula && cfg.formula.session) || session, radio: p.radio };
    const pf = { ...((cfg.player && cfg.player.formula) || {}) };
    if (extra.setup) pf.setup = extra.setup; else if (!pf.setup) pf.setup = setupOf(st, wk.track);
    if (extra.plan) { pf.startTyre = extra.plan.startTyre; pf.plan = extra.plan.plan; }
    cfg.player = { ...(cfg.player || {}), formula: pf };
    const ctx = { session, cfg, raceId: kit.uid(), round: wk.round, season: seasonOf(st), track: wk.track, key: memKey(st), extra };
    kit.view.overlay(null);
    kit.view.start(cfg, { pause: () => pauseMenu(kit, ctx), event: () => {}, end: (s) => afterSession(kit, ctx, s) });
  }
  function pauseMenu(kit, ctx) {
    const save = kit.save, p = prefs(save.formula);
    kit.view.overlay(kit.frame("Paused", `${SESSION[ctx.session]} · ${trackInfo(ctx.track).name}`, [
      kit.el("div", "race-stack", kit.btn("Resume", () => kit.view.resume(), "", { "data-autofocus": "" }),
        kit.btn(`Restart ${SESSION[ctx.session].toLowerCase()}`, () => { kit.view.quit(); runSession(kit, ctx.session, ctx.extra); }, "alt"),
        kit.btn(save.settings.sound ? "Sound: on" : "Sound: off", (e) => { save.settings.sound = !save.settings.sound; if (kit.audio) kit.audio.settings(save.settings); kit.persist(); e.target.textContent = save.settings.sound ? "Sound: on" : "Sound: off"; }, "alt"),
        kit.btn(p.radio ? "Team radio: on" : "Team radio: off", (e) => { p.radio = !p.radio; const r = kit.view.race; if (r && r.f) r.f.radio = p.radio; if (r && r.H && ctx.cfg.formula) ctx.cfg.formula.radio = p.radio; kit.persist(); e.target.textContent = p.radio ? "Team radio: on" : "Team radio: off"; }, "alt"),
        kit.btn("Quit to the weekend (no result)", () => { kit.view.quit(); if (root.KerbsideFormulaView && root.KerbsideFormulaView._teardown) root.KerbsideFormulaView._teardown(); kit.show(() => weekend(kit), { replace: true }); }, "alt")),
      kit.el("p", "race-note", "B or BOX: pit this lap · Space or NOS: overtake boost · hold E or ERS: deploy the battery.")], { noBack: true }), true);
  }

  // ---------------------------------------------------------------- results
  function nameMap(kit, ctx) {
    const m = {}, cfg = ctx.cfg, add = (d, you) => { if (!d) return; const id = d.id || d.code || (you ? "YOU" : ""); m[id] = { id, name: you ? kit.save.profile.name : d.name || d.code || id, code: d.code, color: (d.look && d.look.paint) || d.color, team: (d.formula && d.formula.team) || d.team, you }; };
    add({ id: "YOU", ...(cfg.player || {}) }, true);
    (cfg.field || []).forEach((d) => add(d, false));
    const r = kit.view.race; if (r) for (const c of r.cars) if (!m[c.id]) m[c.id] = { id: c.id, name: c.ai ? c.name : kit.save.profile.name, color: (c.look && c.look.paint) || c.color, team: (c.f && c.f.team) || c.team, you: !c.ai };
    if (r && r.cars[0]) m[r.cars[0].id] = { ...(m[r.cars[0].id] || {}), you: true, name: kit.save.profile.name };
    return m;
  }
  function classification(kit, ctx, s) {
    const names = nameMap(kit, ctx), F = s.formula;
    const rows = F && Array.isArray(F.order) && F.order.length ? F.order.map((o, i) => ({ ...o, place: num(o.place, i + 1) }))
      : (() => { const r = kit.view.race, R2 = R(); if (!r) return []; const order = R2.standings(r), lead = order[0];
        return order.map((c, i) => ({ id: c.id, place: i + 1, time: c.finish, gapText: i === 0 ? "" : c.done && lead.done ? `+${(c.finish - lead.finish).toFixed(3)}` : "", best: c.lapTimes.length ? Math.min(...c.lapTimes) : 0, laps: c.laps, dnf: !!c.out })); })();
    return rows.map((o) => { const n = names[o.id] || { name: o.id }; return { ...o, name: n.name, color: n.color || teamColor(kit, o.team || n.team), team: o.team || n.team, you: !!n.you }; });
  }
  // The engineer's read on the setup after practice: which way each knob should go (from the career's ideal setup
  // for this circuit when it has one), and a word on consistency. The rules may send their own lines instead.
  const SAY = { wing: ["The car is sliding in the quick corners. Add some wing.", "We're slow down the straights. Try less wing."],
    gear: ["It's lazy out of the slow corners. Shorten the gears.", "We're on the limiter before the braking zones. Lengthen the gears."],
    brake: ["The rear is nervous on the brakes. Move the balance forward.", "It won't turn in on the brakes. Move the balance back."],
    ride: ["It's bottoming out over the kerbs. Raise the ride height.", "It feels floaty. We could run it lower here."] };
  function feedback(ctx, s) {
    if (s.formula && Array.isArray(s.formula.feedback) && s.formula.feedback.length) return s.formula.feedback.slice(0, 4);
    const T = trackInfo(ctx.track), su = (ctx.cfg.player.formula && ctx.cfg.player.formula.setup) || {}, out = [];
    const ideal = typeof FD().idealSetup === "function" ? FD().idealSetup(ctx.track, T.character) : ADVICE[T.character] || ADVICE.mixed;
    const off = Object.keys(SETUP).map((k) => [k, num(su[k]) - num(ideal[k])]).filter(([, d]) => d).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]));
    for (const [k, d] of off.slice(0, 2)) out.push(SAY[k][d > 0 ? 1 : 0] + (Math.abs(d) >= 2 ? " A lot." : ""));
    if (!off.length) out.push("The balance is spot on. Keep this setup for qualifying.");
    else if (off.length > 2) out.push("There's more in it after that, but start there.");
    if (s.lapTimes && s.lapTimes.length > 1) { const a = s.lapTimes[s.lapTimes.length - 1], b = Math.min(...s.lapTimes); out.push(a - b < 0.4 ? "Your laps are consistent. Good." : "Your lap times are up and down: brake a little earlier and carry the exit."); }
    return out.slice(0, 4);
  }
  function afterSession(kit, ctx, s) {
    const save = kit.save, st = save.formula;
    if (root.KerbsideFormulaView && root.KerbsideFormulaView._teardown) root.KerbsideFormulaView._teardown();
    const out = call("applySession", st, save, ctx.session, { ...s, raceId: ctx.raceId, id: ctx.raceId }) || {};
    if (out && out.ok === false) kit.toast(why(out), "warn");
    (mem.done[ctx.key] = mem.done[ctx.key] || []).push(ctx.session);
    kit.persist();
    if (out.already || out.duplicate) return kit.show(() => weekend(kit), { replace: true });
    const rows = classification(kit, ctx, s), me = rows.find((r) => r.you), myPlace = me ? me.place : s.place;
    // the lap record and your best lap at this circuit (for the circuit guide)
    const fl = s.formula && s.formula.fastest, flRow = fl && rows.find((r) => r.id === fl.id), prev = lapRecord(st, ctx.track);
    if (fl && num(fl.time) > 0 && (!prev || !prev.time || fl.time < prev.time)) mem.records[ctx.track] = { time: fl.time, who: flRow ? flRow.name : "" };
    const myBest = num(s.best) || num(me && me.best);
    if (myBest > 0 && save.best && (!save.best[ctx.track] || myBest < save.best[ctx.track])) { save.best[ctx.track] = myBest; kit.persist(); }
    const line = ctx.session === "practice" ? `Best lap ${kit.fmt(s.best)}` : ctx.session === "quali" ? `P${myPlace} on the grid` : me && me.dnf ? "Did not finish" : `Finished P${myPlace}${out.points ? ` · ${out.points} pts` : ""}`;
    (mem.results[ctx.key] = mem.results[ctx.key] || {})[ctx.session] = { line, myPlace };
    const card = () => kit.show(() => resultsScreen(kit, ctx, s, out, rows, me), { replace: true });
    if (ctx.session === "race" && rows.length > 1 && kit.view.podium && !(me && me.dnf)) {
      kit.view.overlay(null); kit.view.podium();
      let shown = false; const go = () => { if (shown) return; shown = true; kit.view.stage.removeEventListener("pointerdown", go); root.removeEventListener("keydown", go); card(); };
      kit.view.stage.addEventListener("pointerdown", go); root.addEventListener("keydown", go); setTimeout(go, 3000);
    } else card();
  }
  function resultsScreen(kit, ctx, s, out, rows, me) {
    const T = trackInfo(ctx.track), F = s.formula || {}, sess = ctx.session, quali = sess === "quali", practice = sess === "practice";
    const fastest = F.fastest && F.fastest.id;
    const best = s.best || (me && me.best) || 0;
    const head = practice ? `Practice · best ${kit.fmt(best)}` : quali ? `Qualified P${me ? me.place : s.place}` : me && me.dnf ? "Retired" : (me ? me.place : s.place) === 1 ? `${SESSION[sess]} win · P1` : `${SESSION[sess]} · P${me ? me.place : s.place}`;
    const table = kit.el("table", "race-classif gp-results", kit.el("tbody", "", ...rows.map((r, i) => kit.el("tr", r.you ? "me" : "",
      kit.el("td", "", r.dnf ? "DNF" : `P${r.place || i + 1}`),
      kit.el("td", "", swatch(kit, r.color), r.name, r.penalty ? kit.el("span", "gp-pen", ` +${Math.round(r.penalty)}s`) : null, r.id === fastest ? kit.el("span", "gp-fl", " FL") : null),
      kit.el("td", "gp-tyres", ...(Array.isArray(r.tyres) ? r.tyres.slice(0, 4).map((t) => tyreChip(kit, t)) : [])),
      kit.el("td", "", r.dnf ? "Out" : i === 0 ? (quali || practice ? (r.best ? kit.fmt(r.best) : "No time") : kit.fmt(r.time)) : quali || practice ? (r.best ? `+${(r.best - (rows[0].best || r.best)).toFixed(3)}` : "No time") : r.gapText || (r.time && rows[0].time ? `+${(r.time - rows[0].time).toFixed(3)}` : "–"))))));
    const stats = [stat(kit, practice || quali ? "Best lap" : "Time", practice || quali ? kit.fmt(best) : s.finished ? kit.fmt(s.total) : "–"),
      stat(kit, "Points", String(num(out.points))), stat(kit, "Money", out.money ? (out.money >= 0 ? "+" : "−") + kit.money(Math.abs(out.money)) : "–")];
    // the career's own engineer lines (practice feedback) go in the engineer's panel; the rest are notes
    const all = (Array.isArray(out.notes) ? out.notes : []).map(String), eng = all.filter((n) => /^Engineer:/i.test(n)).map((n) => n.replace(/^Engineer:\s*/i, ""));
    const notes = all.filter((n) => !/^Engineer:/i.test(n));
    if (me && me.penalty) notes.unshift(`Penalties: ${Math.round(me.penalty)} s added to your time.`);
    if (me && me.stops !== undefined && !practice && !quali) notes.push(`${me.stops} pit stop${me.stops === 1 ? "" : "s"}${Array.isArray(me.tyres) && me.tyres.length ? ": " + me.tyres.map((t) => TYRES[t] || t).join(" → ") : ""}.`);
    const next = () => { if (sess === "race") kit.show(() => roundSummary(kit, ctx, out, me), { replace: true }); else kit.show(() => weekend(kit), { replace: true }); };
    return kit.frame(head, `${SESSION[sess]} · Round ${ctx.round} · ${T.name}`, [
      kit.el("div", "race-stats", ...stats),
      practice && s.lapTimes && s.lapTimes.length ? kit.el("div", "race-laps", ...s.lapTimes.map((t, i) => kit.el("span", t === s.best ? "best" : "", `L${i + 1} ${kit.fmt(t)}`))) : null,
      practice ? kit.el("div", "race-panel", kit.el("p", "race-lbl", "Engineer's feedback"), ...(eng.length ? eng : feedback(ctx, s)).map((t) => kit.el("p", "race-line gp-eng", t))) : null,
      quali ? kit.el("p", "race-goal", `Grid: ${rows.slice(0, 3).map((r) => r.name).join(", ")}${me && me.place > 3 ? ` … you P${me.place}` : ""}.`) : null,
      ...notes.map((n) => kit.el("p", "race-note", n)),
      rows.length > 1 ? table : null,
      kit.el("div", "race-grid2", kit.btn(sess === "race" ? "Standings" : "Continue", next, "", { "data-autofocus": "" }),
        kit.view.canReplay ? kit.btn("Watch replay", () => { if (!kit.view.replay(() => kit.show(() => resultsScreen(kit, ctx, s, out, rows, me), { replace: true }))) kit.toast("Nothing was recorded.", "warn"); }, "alt") : null)], { noBack: true });
  }
  function roundSummary(kit, ctx, out, me) {
    const st = kit.save.formula, S = standings(st), T = trackInfo(ctx.track), myD = S.drivers.findIndex((d) => d.you), myT = S.teams.findIndex((t) => t.you), over = seasonOver(st);
    return kit.frame(over ? "Season complete" : "Standings", `After round ${ctx.round} · ${T.name}`, [
      kit.el("div", "race-stats", stat(kit, "You", myD >= 0 ? `P${myD + 1} · ${S.drivers[myD].points} pts` : "–"), stat(kit, "Team", myT >= 0 ? `P${myT + 1} · ${S.teams[myT].points} pts` : "–"), stat(kit, "Budget", kit.money(cash(st)))),
      me ? kit.el("p", "race-goal " + (me.place <= 3 && !me.dnf ? "ok" : ""), me.dnf ? `Round ${ctx.round}: a retirement.` : `Round ${ctx.round}: P${me.place}${out.points ? `, ${out.points} points` : ""}.`) : null,
      kit.el("div", "gp-two", miniTable(kit, S.drivers, 10, "Drivers"), miniTable(kit, S.teams, 8, "Teams")),
      over ? kit.el("p", "race-goal ok", seasonVerdict(kit, S)) : (() => { const w = weekendOf(st), N = trackInfo(w.track); return kit.el("p", "race-note", `Next: round ${w.round}, ${N.name}${N.place ? " (" + N.place + ")" : ""}${w.sprint ? ", a sprint weekend" : ""}.`); })(),
      kit.btn("Continue", () => kit.show(() => hub(kit), { replace: true }), "", { "data-autofocus": "" })], { noBack: true });
  }

  const api = { hub, SERIES, _adapters: { calendar, roundOf, standings, doneSet, prefs, classification } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaUI = api;
})(typeof window !== "undefined" ? window : globalThis);
