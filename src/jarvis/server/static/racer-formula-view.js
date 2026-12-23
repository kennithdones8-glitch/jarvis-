"use strict";
// Grand Prix Series: the in-race view (see games/kerbside/FORMULA.md). racer-render.js calls in only when
// race.mode === "formula": drawWorld (the pit lane, team boxes, overtake-boost zones and safety-car lights, in world
// space), hud (a position tower with gaps and tyres, tyre wear, the ERS battery, boost, flags, penalties, pit status)
// and event (radio captions, spoken when the series radio is on, and banners). It also adds BOX and ERS touch buttons
// beside the driving pads and the B key for a pit stop; all of it is removed when the race is no longer a formula race.
(function (root) {
  const TYRE = { soft: ["S", "Soft"], medium: ["M", "Medium"], hard: ["H", "Hard"], inter: ["I", "Intermediate"], wet: ["W", "Wet"] };
  const R = () => root.JarvisRacer;
  const num = (v, d = 0) => (typeof v === "number" && isFinite(v) ? v : d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let V = null;   // the overlay for the race on screen: { G, box, tower, rows, flag, pit, radio, group, boxBtn, ersBtn, key, timer, … }

  function el(tag, cls, text) { const e = root.document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  const put = (e, v) => { if (e.textContent !== v) e.textContent = v; };
  const live = (G) => !!(G && G.mode === "race" && !G.paused && G.race && G.race.mode === "formula" && (G.race.state === "race" || G.race.state === "lights") && G.ui.overlay.hidden);

  // ---------------------------------------------------------------- overlay lifecycle
  function setup(G) {
    if (V && V.G === G && V.box.isConnected) return V;
    teardown();
    const ui = G.ui, box = el("div", "gp-hud");
    const tower = el("div", "gp-tower race-hud"), head = el("div", "gp-tower-h"), rows = el("div", "gp-rows");
    const headL = el("span", "", "Gap"), headR = el("span", "", "");
    head.append(headL, headR); tower.append(head, rows);
    tower.setAttribute("role", "button"); tower.setAttribute("aria-label", "Position tower: tap to switch between the gap to the leader and the interval");
    const flag = el("div", "gp-flag race-hud"), pit = el("div", "gp-pit race-hud"), radio = el("div", "gp-radio race-hud");
    flag.hidden = pit.hidden = radio.hidden = true; radio.setAttribute("aria-live", "polite");
    const map = el("canvas", "gp-map race-hud"); map.setAttribute("aria-hidden", "true");
    box.append(tower, flag, pit, radio, map);
    ui.mini.hidden = true;   // the circuit map below replaces the standard minimap while this race runs
    ui.stage.insertBefore(box, ui.overlay); ui.stage.classList.add("gp-stage");   // lets the CSS place the shared HUD for this mode
    // touch: BOX (one press = request or cancel a stop) and ERS (deploy while held), beside the pads
    const mk = (k, label, aria) => { const b = el("button", "race-pad gp-pad " + k, label); b.type = "button"; b.dataset.gp = k; b.setAttribute("aria-label", aria); return b; };
    const boxBtn = mk("box", "BOX", "Pit this lap"), ersBtn = mk("ers", "ERS", "Deploy the battery (hold)"), group = el("div", "race-padgrp gp-padgrp");
    group.append(boxBtn, ersBtn);
    ui.pads.insertBefore(group, ui.pads.lastChild);
    boxBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); pressBox(G); });
    const held = new Set(), setE = () => { if (G.keys) G.keys.shift = held.size > 0; ersBtn.classList.toggle("active", held.size > 0); };
    ersBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); held.add(e.pointerId); try { ersBtn.setPointerCapture(e.pointerId); } catch { /* fine */ } setE(); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) ersBtn.addEventListener(ev, (e) => { held.delete(e.pointerId); setE(); });
    for (const b of [boxBtn, ersBtn]) b.addEventListener("contextmenu", (e) => e.preventDefault());
    const key = (e) => {
      if (e.code !== "KeyB" || e.type !== "keydown" || e.repeat) return;
      const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (live(G)) { pressBox(G); e.preventDefault(); }
    };
    root.addEventListener("keydown", key);
    V = { G, box, map, tower, head: headR, headL, rows, flag, pit, radio, radioT: 0, group, boxBtn, ersBtn, key, rowT: 0, gapMode: "leader", lastBox: 0 };
    tower.addEventListener("pointerdown", (e) => { e.stopPropagation(); V.gapMode = V.gapMode === "leader" ? "interval" : "leader"; V.rowT = 0; });
    V.timer = setInterval(() => {   // the race is over, quit or replaced by another mode: take everything down
      const g = V && V.G;
      if (!g || !g.ui || !g.ui.stage.isConnected || g.mode !== "race" || !g.race || g.race.mode !== "formula" || !g.ui.stage.classList.contains("racing")) teardown();
    }, 400);
    return V;
  }
  function teardown() {
    if (!V) return;
    clearInterval(V.timer); root.removeEventListener("keydown", V.key);
    if (V.placed) V.placed.style.top = "";
    if (V.G && V.G.ui && V.G.ui.mini) V.G.ui.mini.hidden = false;
    V.box.remove(); V.group.remove(); if (V.G && V.G.ui) V.G.ui.stage.classList.remove("gp-stage");
    if (V.G && V.G.keys) { V.G.keys.box = false; V.G.keys.shift = false; }
    V = null;
  }
  // The renderer passes `box: !!G.keys.box` to the rules each frame: hold it for one frame only (the rules toggle).
  function pressBox(G) {
    if (!live(G) || !G.keys) return;
    G.keys.box = true;
    root.requestAnimationFrame(() => { if (G.keys) G.keys.box = false; });
    if (V) { V.boxBtn.classList.add("active"); setTimeout(() => V && V.boxBtn.classList.remove("active"), 160); }
  }

  // ---------------------------------------------------------------- HUD
  const tyreOf = (c) => (c && c.f && TYRE[c.f.tyre] ? c.f.tyre : null);
  function tyreTag(t) { const s = el("span", "gp-tyre gp-t-" + (t || "none"), t ? TYRE[t][0] : ""); if (t) s.setAttribute("aria-label", TYRE[t][1]); return s; }
  const mmss = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60), r = Math.floor(s - m * 60); return m + ":" + (r < 10 ? "0" : "") + r; };
  function pitText(f) {
    const p = (f && f.pit) || {}, want = p.want && TYRE[p.want] ? TYRE[p.want][1].toLowerCase() : null;
    if (p.state === "in") return ["Pit lane", "in"];
    if (p.state === "stopped") return [`Stopped ${num(p.t).toFixed(1)} s`, "stopped"];
    if (p.state === "out") return ["Pit exit", "in"];
    if (p.want || (f && f.boxReq)) return [`Box requested${want ? " · " + want : ""}`, "want"];
    return null;
  }
  function flagText(race, me) {
    const sc = race.f && race.f.sc, st = sc && sc.state, f = me.f || {};
    if (st === "sc") return ["Safety car", "sc"];
    if (st === "vsc") return ["Virtual safety car", "sc"];
    if (st === "in") return ["Safety car in this lap", "sc"];
    if (f.flag === "yellow") return ["Yellow flag", "yellow"];
    if (f.flag === "blue") return ["Blue flag · let them by", "blue"];
    return null;
  }
  function towerRows(race, me) {
    const R2 = R(), order = R2.standings(race).filter((c) => !c.sc && !c.safetyCar), quali = race.f && race.f.session === "quali" || race.f && race.f.session === "practice";
    const best = (race.f && race.f.quali && race.f.quali.best) || {};
    const bestOf = (c) => num(best[c.id], num(c.f && c.f.best, c.lapTimes && c.lapTimes.length ? Math.min(...c.lapTimes) : 0));
    const list = quali ? order.slice().sort((a, b) => (bestOf(a) || 1e9) - (bestOf(b) || 1e9)) : order;
    const run = race.cars.filter((c) => !c.out && c.fwd > 50), avg = Math.max(180, run.reduce((s, c) => s + c.fwd, 0) / Math.max(1, run.length));
    const sec = (a, b) => (b.done && a.done ? b.finish - a.finish : (a.prog - b.prog) * R2.SP / avg);
    return list.map((c, i) => {
      let gap = "";
      if ((c.f && c.f.dnf) || (c.out && !(c.f && c.f.garage))) gap = "OUT";
      else if (c.f && c.f.garage && !bestOf(c)) gap = "Garage";
      else if (quali) { const b = bestOf(c), lead = bestOf(list[0]); gap = !b ? "–" : i === 0 ? R2.fmt(b).replace(/^0:/, "") : "+" + (b - lead).toFixed(3); }
      else if (i === 0) gap = "Leader";
      else {
        const ref = V && V.gapMode === "interval" ? list[i - 1] : list[0], laps = (list[0].prog - c.prog) / race.trk.N;
        gap = laps >= 1 && !(V && V.gapMode === "interval") ? "+" + Math.floor(laps) + " lap" : "+" + Math.max(0, sec(ref, c)).toFixed(1);
      }
      return { c, pos: i + 1, gap, me: c === me };
    });
  }
  function hud(race, me, o) {
    const G = o.G, ui = o.ui;
    if (!ui.stage.classList.contains("racing")) { teardown(); return; }   // the HUD is down (finish, quit): so is ours
    const text = o.text || put, v = setup(G), f = me.f || {}, rf = race.f || {};
    ui.tower.hidden = true;   // this tower replaces the standard one
    // the mode panel: tyres, boost and the battery
    const t = tyreOf(me), wear = clamp(num(f.wear), 0, 1), ers = clamp(num(f.ers, 0), 0, 1);
    const boost = f.boostOn ? "Boost ON" : f.boostReady ? "Boost ready" : "Boost –";
    const q = rf.quali && rf.session === "quali" ? `Quali ${mmss(num(rf.quali.left))} left  ·  ` : "";
    const pen = num(f.penalty) > 0 ? `  ·  +${Math.round(f.penalty)} s` : "";
    // a portrait phone: the panel sits under the tower (CSS) and follows its height; the tyre % moves to its meter
    const narrow = v.box.clientWidth < 641;
    if (narrow) { const top = Math.round(v.tower.offsetTop + v.tower.offsetHeight + 6) + "px"; if (ui.modebox.style.top !== top) ui.modebox.style.top = top; v.placed = ui.modebox; }
    else if (v.placed) { ui.modebox.style.top = ""; v.placed = null; }
    text(ui.modeText, narrow ? `${q}${boost}${pen}` : `${q}${t ? TYRE[t][1] : "Tyres"} ${Math.round((1 - wear) * 100)}%  ·  ${boost}${pen}`);
    ui.modebox.classList.toggle("gp-boost", !!f.boostOn);
    o.meters([{ cls: "tyre", label: "Tyres", v: 1 - wear, hot: wear > 0.7, text: `Tyres ${t ? TYRE[t][0] : ""}${narrow ? " " + Math.round((1 - wear) * 100) + "%" : ""}` },
      { cls: "ers", label: "ERS", v: ers, hot: !!f.deploying, text: f.deploying ? "ERS ▲" : "ERS" }]);
    // flags and penalties, pit status, the radio caption
    const fl = flagText(race, me), pt = pitText(f);
    v.flag.hidden = !fl && !(num(f.penalty) > 0);
    if (!v.flag.hidden) { text(v.flag, [fl ? fl[0] : "", num(f.penalty) > 0 ? `+${Math.round(f.penalty)} s penalty` : ""].filter(Boolean).join("  ·  ")); v.flag.className = "gp-flag race-hud " + (fl ? fl[1] : "pen"); }
    v.pit.hidden = !pt; if (pt) { text(v.pit, pt[0]); v.pit.className = "gp-pit race-hud " + pt[1]; }
    v.boxBtn.classList.toggle("on", !!(f.boxReq || (f.pit && (f.pit.want || f.pit.state === "in" || f.pit.state === "stopped"))));
    v.boxBtn.setAttribute("aria-pressed", String(!!(f.boxReq || (f.pit && f.pit.want))));
    v.ersBtn.classList.toggle("on", !!f.deploying);
    if (v.radioT && root.performance.now() > v.radioT) { const now = root.performance.now(); v.lines = v.lines.filter((l) => l.until > now); showLines(v); }
    // the live circuit map: under the lap box on a wide screen, under the panel in the left column on a phone
    const anchor = narrow ? ui.modebox : ui.mini.parentNode;
    if (anchor && !anchor.hidden) { const top = Math.round(anchor.offsetTop + anchor.offsetHeight + 6) + "px"; if (v.map.style.top !== top) v.map.style.top = top; }
    liveMap(v, race, me, G);
    // the tower: top ten and you, ~4 times a second
    text(v.head, rf.session === "quali" ? "Quali" : rf.session === "practice" ? "Practice" : `Lap ${Math.min(race.laps, me.laps + 1)}/${race.laps}`);
    text(v.headL, rf.session === "quali" || rf.session === "practice" ? "Best" : v.gapMode === "leader" ? "Gap" : "Int");
    if ((v.rowT -= 1) > 0) return;
    v.rowT = 15;
    // a phone gets the top three and the cars either side of you; a wider screen the top ten and you
    const all = towerRows(race, me), mine = all.find((r) => r.me), top = v.box.clientWidth < 560 ? 3 : 10;
    const shown = all.slice(0, top);
    if (mine) for (const r of top === 3 ? all.slice(Math.max(0, mine.pos - 2), mine.pos + 1) : [mine]) if (!shown.includes(r)) { if (r.pos > shown[shown.length - 1].pos + 1) r.sep = true; shown.push(r); }
    v.rows.replaceChildren(...shown.map((r) => {
      const c = r.c, chip = el("span", "race-chip"); chip.style.background = (c.look && c.look.paint) || c.color || "#888";
      const pitting = c.f && ((c.f.pit && c.f.pit.state && c.f.pit.state !== "none") || c.f.garage);
      const row = el("div", "gp-row" + (r.me ? " me" : "") + (r.gap === "OUT" ? " out" : "") + (r.sep ? " sep" : ""));
      row.append(el("span", "pos", String(r.pos)), chip, el("span", "code", c.code || String(c.id).slice(0, 3).toUpperCase()), pitting ? el("span", "gp-pitmark", "PIT") : tyreTag(tyreOf(c)), el("span", "gap", r.gap));
      return row;
    }));
  }

  // ---------------------------------------------------------------- events
  // Captions: the last two messages, each shown for a few seconds (longer ones stay longer).
  function caption(G, who, msg) {
    if (!G.ui.stage.classList.contains("racing")) return;
    const v = setup(G), now = root.performance.now();
    v.lines = (v.lines || []).filter((l) => l.until > now && !(l.who === who && l.msg === msg))   // a repeat replaces itself
      .concat([{ who, msg, until: now + Math.min(7000, 2600 + msg.length * 45) }]).slice(-2);
    showLines(v);
  }
  function showLines(v) {
    v.radio.replaceChildren(...v.lines.map((l) => { const d = el("div", "gp-line " + (l.who === "RACE CONTROL" ? "control" : "eng")); d.append(el("b", "", l.who + ": "), l.msg); return d; }));
    v.radio.hidden = !v.lines.length;
    v.radioT = v.lines.length ? Math.min(...v.lines.map((l) => l.until)) : 0;
  }
  const radioOn = (race, G) => (race.f && typeof race.f.radio === "boolean" ? race.f.radio : !(G && G.cfg && G.cfg.formula && G.cfg.formula.radio === false));
  const nameOf = (race, id) => { const c = race.cars.find((x) => x.id === id); return c ? (c.ai ? c.name || c.code : "You") : id; };
  function event(e, o) {
    const race = o.race, G = o.G, me = race.cars[0], mine = e.id === undefined || e.id === me.id;
    if (!e || !G) return;
    if (e.type === "radio" && e.text) {
      const who = e.from === "control" ? "RACE CONTROL" : "ENGINEER";
      caption(G, who, e.text);
      if (radioOn(race, G) && o.ann) o.ann(e.text, num(e.pri, 1));
      if (o.status) o.status(`${who === "ENGINEER" ? "Engineer" : "Race control"}: ${e.text}`);
    } else if (e.type === "flag") {
      if (e.flag === "yellow" && mine) o.banner("Yellow flag", 1200, true);
      else if (e.flag === "blue" && mine) o.banner("Blue flag", 1200, true);
      else if (e.flag === "green" && e.id === undefined) o.banner("Green flag", 1100);
    } else if (e.type === "sc") {
      if (e.state === "sc") { o.banner("Safety car", 1800, true); caption(G, "RACE CONTROL", "Safety car deployed. No overtaking."); }
      else if (e.state === "vsc") { o.banner("Virtual safety car", 1800, true); caption(G, "RACE CONTROL", "Virtual safety car. Slow down, keep your gap."); }
      else if (e.state === "in") o.banner("Safety car in this lap", 1500);
      else if (e.state === "none") o.banner("Green flag", 1100);
    } else if (e.type === "penalty") {
      const why = e.why ? ` (${e.why})` : "";
      if (e.id === me.id) { o.banner(`+${num(e.seconds)} s penalty`, 1800, true); caption(G, "RACE CONTROL", `${num(e.seconds)} second penalty for you${why}.`); }
      else caption(G, "RACE CONTROL", `${num(e.seconds)} second penalty for ${nameOf(race, e.id)}${why}.`);
    } else if (e.type === "pitstop" && e.id === me.id) {
      o.banner(`${num(e.secs).toFixed(1)} s stop${TYRE[e.tyre] ? " · " + TYRE[e.tyre][1] : ""}`, 1600);
    } else if (e.type === "boost" && mine && e.on) {
      o.banner("Boost", 700);
    } else if (e.type === "dnf") {
      if (e.id === me.id) o.banner("Retired", 2200, true);
      caption(G, "RACE CONTROL", `${e.id === me.id ? "You are" : nameOf(race, e.id) + " is"} out${e.why ? ": " + e.why : ""}.`);
    }
  }

  // ---------------------------------------------------------------- world furniture
  function teamColors(race) {
    const out = [], seen = new Set();
    for (const c of race.cars) {
      const team = (c.f && c.f.team) || (c.formula && c.formula.team) || c.team || c.id;
      if (seen.has(team) || c.sc || c.safetyCar) continue; seen.add(team); out.push((c.look && c.look.paint) || c.color || "#888");
    }
    return out.slice(0, 10);
  }
  const idxOf = (t, fr) => ((Math.round(fr * t.N) % t.N) + t.N) % t.N;
  function across(ctx, t, i, half, col, w, dash) {
    const p = t.P[i], [nx, ny] = t.nrm(i);
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.setLineDash(dash || []);
    ctx.beginPath(); ctx.moveTo(p[0] - nx * half, p[1] - ny * half); ctx.lineTo(p[0] + nx * half, p[1] + ny * half); ctx.stroke(); ctx.setLineDash([]);
  }
  function drawWorld(ctx, race, o) {
    const t = race.trk, g = t.gp || {}, N = t.N, TW = (R() && R().TW) || 150, time = num(o && o.time, race.simT || 0);
    // the pit lane follows the race rules' own geometry (racer-formula.js: race.f.geo and RULES) so the cars drive
    // where it is drawn; without it, the track's gp block and the same defaults
    const FR = (root.KerbsideFormula && root.KerbsideFormula.RULES) || {}, PIT = num(FR.PIT_LAT, 108), BOX = num(FR.BOX_LAT, 144), EXIT = num(FR.EXIT_LAT, 40);
    const geo = (race.f && race.f.geo) || null, pin = geo ? geo.pin : idxOf(t, num(g.pitIn, 0.93)), len = geo ? geo.len : (idxOf(t, num(g.pitOut, 0.06)) - pin + N) % N;
    const side = geo ? geo.side || 1 : g.pitSide === -1 ? -1 : 1, B = geo ? geo.blend : Math.max(8, Math.min(22, Math.floor(len / 4)));
    const spacing = geo ? geo.spacing : 3.5, boxS = geo ? geo.boxS : clamp((idxOf(t, num(g.boxes, 0.985)) - pin + N) % N, B + 4 + spacing * 3.5, len - B - 4 - spacing * 3.5);
    ctx.save();
    if (len > 12 && len < N / 2) {
      const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
      const at = (k, d) => { const i = (pin + Math.round(k)) % N, p = t.P[i], n = t.nrm(i); return [p[0] + n[0] * d * side, p[1] + n[1] * d * side]; };
      const latOf = (k) => (k < B ? EXIT + (PIT - EXIT) * smooth(k / B) : k > len - B ? EXIT + (PIT - EXIT) * smooth((len - k) / B) : PIT);
      const path = (fn, k0 = 0, k1 = len) => { ctx.beginPath(); for (let k = k0; k <= k1; k++) { const [x, y] = at(k, fn(k)); k > k0 ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } };
      ctx.lineJoin = "round"; ctx.lineCap = "butt";
      const b0 = Math.max(B, Math.floor(boxS - spacing * 4.5)), b1 = Math.min(len - B, Math.ceil(boxS + spacing * 4.5));
      path(() => (PIT + BOX + 22) / 2, b0, b1); ctx.strokeStyle = "#45474d"; ctx.lineWidth = BOX + 22 - PIT + 10; ctx.stroke();   // the box apron
      path(latOf); ctx.strokeStyle = "#45474d"; ctx.lineWidth = 54; ctx.stroke();                                                  // the lane
      path(latOf); ctx.strokeStyle = "#3a3c41"; ctx.lineWidth = 44; ctx.stroke();
      // the white line on the track side of the lane, then the pit wall between lane and track (the straight part)
      path((k) => latOf(k) - 24); ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 2.5; ctx.stroke();
      path(() => (TW / 2 + PIT - 26) / 2, B, len - B); ctx.strokeStyle = "#d8d6cf"; ctx.lineWidth = 6; ctx.stroke(); ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 1.5; ctx.stroke();
      // the team boxes: a bay in each team's colour where its cars stop (the garages behind are the scenery's)
      const teams = (race.f && race.f.teams) || [], cols = teams.length ? teams.slice(0, 8).map((id) => { const c = race.cars.find((x) => x.team === id || (x.f && x.f.team === id)); return (c && ((c.look && c.look.paint) || c.color)) || "#888"; }) : teamColors(race).slice(0, 8);
      cols.forEach((col, j) => {
        const k = boxS + (j - 3.5) * spacing, i = (pin + Math.round(k)) % N, [bx, by] = at(k, BOX), a = t.ANG[i];
        ctx.save(); ctx.translate(bx, by); ctx.rotate(a); ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.strokeRect(-spacing * 6 + 3, -14, spacing * 12 - 6, 28);
        ctx.fillStyle = col; ctx.globalAlpha = 0.35; ctx.fillRect(-spacing * 6 + 3, side > 0 ? 8 : -14, spacing * 12 - 6, 6); ctx.restore();
      });
      // pit entry and exit lines across the lane
      for (const k of [B, len - B]) { const [x1, y1] = at(k, PIT - 24), [x2, y2] = at(k, PIT + 24); ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    }
    // overtake-boost zones: a dashed detection line, then the zone itself between a cyan line and a faint end line
    const zones = (race.f && race.f.boostZones) || (Array.isArray(g.boost) ? g.boost.map((z) => ({ detect: idxOf(t, z.detect), from: idxOf(t, z.from), to: idxOf(t, z.to) })) : []);
    for (const z of zones) {
      across(ctx, t, z.detect % N, TW / 2, "rgba(255,255,255,0.75)", 3, [10, 8]);
      across(ctx, t, z.from % N, TW / 2, "#38c8ff", 5);
      across(ctx, t, z.to % N, TW / 2, "rgba(56,200,255,0.35)", 3);
      const span = (z.to - z.from + N) % N;
      ctx.fillStyle = "rgba(56,200,255,0.55)";
      for (let k = 4; k < span; k += 8) {   // chevrons along both edges
        const i = (z.from + k) % N, p = t.P[i], [nx, ny] = t.nrm(i), a = t.ANG[i];
        for (const s of [-1, 1]) { ctx.save(); ctx.translate(p[0] + nx * s * (TW / 2 - 8), p[1] + ny * s * (TW / 2 - 8)); ctx.rotate(a); ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -5); ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.restore(); }
      }
    }
    // the safety car: flashing amber lights over it (VSC: flashing yellow boards at the track side)
    const sc = race.f && race.f.sc, st = sc && sc.state, on = Math.floor(time * 4) % 2 === 0;
    if (st === "sc" || st === "in") {
      const car = race.cars.find((c) => c.sc || c.safetyCar || c.id === "SC" || c.code === "SC");
      if (car && !car.hidden) {
        ctx.save(); ctx.translate(car.x, car.y); ctx.rotate(car.a); ctx.globalCompositeOperation = "lighter";
        for (const [dy, lit] of [[-5, on], [5, !on]]) { ctx.fillStyle = lit ? "rgba(255,170,40,0.95)" : "rgba(255,170,40,0.25)"; ctx.beginPath(); ctx.arc(-2, dy, lit ? 6 : 4, 0, 7); ctx.fill(); if (lit) { ctx.fillStyle = "rgba(255,150,30,0.25)"; ctx.beginPath(); ctx.arc(-2, dy, 22, 0, 7); ctx.fill(); } }
        ctx.restore();
      }
    }
    if (st === "sc" || st === "vsc") {
      const boards = [0, ...((race.f && race.f.sectors) || [idxOf(t, 0.33), idxOf(t, 0.67)])];
      for (const i0 of boards) {
        const i = ((i0 % N) + N) % N, p = t.P[i], [nx, ny] = t.nrm(i), x = p[0] - nx * side * (TW / 2 + 22), y = p[1] - ny * side * (TW / 2 + 22);
        ctx.fillStyle = "#151515"; ctx.fillRect(x - 13, y - 13, 26, 26);
        ctx.fillStyle = on ? "#ffd23a" : "#5a4a10"; ctx.fillRect(x - 10, y - 10, 20, 20);
      }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- circuit maps
  // An official-guide style diagram of a circuit, drawn from the track's own points (t.P): the three sectors in
  // colour, the pit lane, overtake-boost zones with their detection points, the start/finish line and the direction
  // of travel, and numbered corners (gp.corners when the circuit names them, else found from the curvature). Used by
  // the weekend, calendar and strategy screens (racer-formula-ui.js) and, as a live map, in the race HUD.
  const SECTOR = ["#ff4f58", "#36a9ff", "#ffcf3a"];
  const BOOSTC = "#3dffa8";
  const geoCache = {};
  function mapGeo(key) {
    const R2 = R(); if (!R2 || !R2.TRACKS[key]) return null;
    if (geoCache[key] && geoCache[key].src === R2.TRACKS[key]) return geoCache[key];
    const t = R2.track(key), N = t.N, g = t.gp || {}, FR = root.KerbsideFormula;
    let G = null; try { G = FR && FR.geometry ? FR.geometry(t) : null; } catch { G = null; }
    const ix = (f) => ((Math.round(f * N) % N) + N) % N;
    const sectors = G && G.sectors ? G.sectors.slice() : (Array.isArray(g.sectors) ? g.sectors : [0.33, 0.67]).map(ix);
    const zones = G && G.zones ? G.zones : Array.isArray(g.boost) ? g.boost.map((z) => ({ detect: ix(z.detect), from: ix(z.from), to: ix(z.to) })) : [];
    const pit = G ? { pin: G.pin, len: G.len, side: G.side || 1 } : { pin: ix(num(g.pitIn, 0.93)), len: (ix(num(g.pitOut, 0.06)) - ix(num(g.pitIn, 0.93)) + N) % N, side: g.pitSide === -1 ? -1 : 1 };
    const metres = N * R2.SP * 0.1;
    geoCache[key] = { src: R2.TRACKS[key], key, t, N, sectors, zones, pit, metres, corners: cornersOf(t), character: g.character || "mixed", place: g.place || "", name: t.name };
    return geoCache[key];
  }
  // Numbered corners: { n, name, i (apex index), side (+1: the outside is along +normal) }.
  function cornersOf(t) {
    const N = t.N, A = t.ANG, wrap = R().wrapA, md = (i) => ((i % N) + N) % N, turn = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += wrap(A[md(i + 1)] - A[md(i)]); return s; };
    const sideAt = (i) => { const s = turn(i - 6, i + 6); return s > 0 ? -1 : 1; };
    const given = t.gp && Array.isArray(t.gp.corners) ? t.gp.corners : null;
    if (given && given.length) return given.map((c, k) => { const i = ((Math.round(num(c.at) * N) % N) + N) % N; return { n: num(c.n, k + 1), name: c.name || "", i, side: sideAt(i + N) }; });
    // found: runs of points that turn harder than a gentle sweep, kept when they turn 25° or more in all
    const hot = t.K.map((k) => k > 0.0026), out = [];
    let i0 = hot.findIndex((h) => !h); if (i0 < 0) return out;
    for (let k = 0; k < N; k++) {
      const i = (i0 + k) % N; if (!hot[i]) continue;
      let j = k; while (j < k + N && hot[(i0 + j) % N]) j++;
      const a = i0 + k, b = i0 + j, ang = turn(a, b);
      let apex = a; for (let q = a; q < b; q++) if (t.K[q % N] > t.K[apex % N]) apex = q;
      if (Math.abs(ang) > 0.44) {
        const prev = out[out.length - 1];
        if (prev && (apex - prev.raw) < 10 && Math.sign(ang) === prev.dir) { prev.raw = Math.round((prev.raw + apex) / 2); prev.i = prev.raw % N; }
        else out.push({ raw: apex, i: apex % N, dir: Math.sign(ang), side: ang > 0 ? -1 : 1 });
      }
      k = j;
    }
    out.sort((x, y) => x.i - y.i);
    return out.map((c, k) => ({ n: k + 1, name: "", i: c.i, side: c.side }));
  }
  // Draws the diagram into a canvas at its CSS size (o.w × o.h) and device pixel ratio. o: { labels (corner numbers),
  // pit, zones, arrow, pad, line (track width in CSS px), dim }. Keeps the layout on cv._gpMap for hit tests.
  function drawMap(cv, key, o = {}) {
    const M = mapGeo(key); if (!M) return null;
    const dpr = Math.min(3, o.dpr || root.devicePixelRatio || 1), w = Math.max(40, o.w || cv.clientWidth || 300), h = Math.max(30, o.h || cv.clientHeight || 200);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d"), t = M.t, N = M.N, P = t.P;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const pad = o.pad !== undefined ? o.pad : Math.max(12, Math.min(w, h) * 0.08), lw = o.line || Math.max(3, Math.min(12, Math.min(w, h) / 36));
    const s = Math.min((w - 2 * pad) / (t.maxX - t.minX), (h - 2 * pad) / (t.maxY - t.minY));
    const ox = (w - (t.maxX - t.minX) * s) / 2 - t.minX * s, oy = (h - (t.maxY - t.minY) * s) / 2 - t.minY * s;
    const X = (x) => ox + x * s, Y = (y) => oy + y * s;
    const at = (i, lat) => { const k = ((Math.round(i) % N) + N) % N, [nx, ny] = t.nrm(k); return [X(P[k][0] + nx * lat), Y(P[k][1] + ny * lat)]; };
    const seg = (a, b, lat = 0) => { g.beginPath(); for (let i = a; i <= b; i++) { const [x, y] = at(i, lat); i > a ? g.lineTo(x, y) : g.moveTo(x, y); } };
    const span = (a, b) => (b - a + N) % N;
    g.lineJoin = "round"; g.lineCap = "round";
    // the pit lane: a thin line set off the track on its side (drawn under the track)
    if (o.pit !== false && M.pit.len > 8 && M.pit.len < N / 2) {
      const off = Math.max(lw * 1.6, 108 * s) * M.pit.side / s, B = Math.max(4, Math.floor(M.pit.len / 4));
      g.beginPath();
      for (let k = 0; k <= M.pit.len; k++) { const e = Math.min(1, k / B, (M.pit.len - k) / B), [x, y] = at(M.pit.pin + k, off * (e * e * (3 - 2 * e))); k ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.strokeStyle = "rgba(10,10,12,0.85)"; g.lineWidth = Math.max(2.5, lw * 0.55) + 2; g.stroke();
      g.strokeStyle = "#b9bcc4"; g.lineWidth = Math.max(1.5, lw * 0.55); g.setLineDash([lw * 0.9, lw * 0.7]); g.stroke(); g.setLineDash([]);
    }
    // the track: a dark casing, then the three sectors in colour
    seg(0, N); g.strokeStyle = "rgba(255,255,255,0.16)"; g.lineWidth = lw + 7; g.stroke();
    seg(0, N); g.strokeStyle = "rgba(8,8,10,0.95)"; g.lineWidth = lw + 4; g.stroke();
    const sb = [0, ...M.sectors, N];
    for (let k = 0; k < 3; k++) { seg(sb[k], sb[k + 1] + (k < 2 ? 1 : 0)); g.strokeStyle = o.dim ? "rgba(235,235,240,0.9)" : SECTOR[k]; g.lineWidth = lw; g.stroke(); }
    // sector boundaries: a white tick across the track
    for (const i of M.sectors) { const [x1, y1] = at(i, -lw * 0.9 / s), [x2, y2] = at(i, lw * 0.9 / s); g.strokeStyle = "#fff"; g.lineWidth = Math.max(1.5, lw * 0.28); g.lineCap = "butt"; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.lineCap = "round"; }
    // overtake-boost zones: a band running alongside the track (away from the pit lane), and a bar across the
    // track at the detection point
    if (o.zones !== false) for (const z of M.zones) {
      const off = -M.pit.side * (lw * 1.25 + 2) / s;
      seg(z.from, z.from + span(z.from, z.to), off); g.strokeStyle = "rgba(8,8,10,0.9)"; g.lineWidth = Math.max(3, lw * 0.45) + 3; g.stroke();
      seg(z.from, z.from + span(z.from, z.to), off); g.strokeStyle = BOOSTC; g.lineWidth = Math.max(3, lw * 0.45); g.stroke();
      const [x1, y1] = at(z.detect, -lw * 1.5 / s), [x2, y2] = at(z.detect, lw * 1.5 / s);
      g.strokeStyle = "rgba(8,8,10,0.9)"; g.lineWidth = Math.max(2, lw * 0.4) + 3; g.lineCap = "butt"; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      g.strokeStyle = BOOSTC; g.lineWidth = Math.max(2, lw * 0.4); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.lineCap = "round";
    }
    // the start/finish line (chequered) and the direction of travel
    {
      const [nx, ny] = t.nrm(0), L = lw * 1.9, [cx, cy] = [X(P[0][0]), Y(P[0][1])], a = Math.atan2(ny, nx);
      g.save(); g.translate(cx, cy); g.rotate(a);
      const q = Math.max(2, L / 3);
      for (let r = 0; r < 6; r++) for (let c = 0; c < 2; c++) { g.fillStyle = (r + c) % 2 ? "#111" : "#fff"; g.fillRect(-L + r * q, -q + c * q, q, q); }
      g.restore();
      if (o.arrow !== false) {
        const k = Math.round(N * 0.035), side = -M.pit.side, d = (lw * 2.6 + 6) / s, [x0, y0] = at(k, side * d), [x1, y1] = at(k + Math.max(3, Math.round(N * 0.03)), side * d);
        const ang = Math.atan2(y1 - y0, x1 - x0), al = Math.max(7, lw * 1.8);
        g.strokeStyle = "#fff"; g.fillStyle = "#fff"; g.lineWidth = Math.max(1.5, lw * 0.35);
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        g.beginPath(); g.moveTo(x1 + Math.cos(ang) * al * 0.4, y1 + Math.sin(ang) * al * 0.4); g.lineTo(x1 - Math.cos(ang - 0.5) * al * 0.6, y1 - Math.sin(ang - 0.5) * al * 0.6); g.lineTo(x1 - Math.cos(ang + 0.5) * al * 0.6, y1 - Math.sin(ang + 0.5) * al * 0.6); g.closePath(); g.fill();
      }
    }
    // corner numbers: a numbered disc on the outside of each apex, pushed further out when two would touch
    const marks = [];
    if (o.labels) {
      const r = Math.max(8, Math.min(12, lw * 1.35)), font = Math.max(12, Math.round(r * 1.15));
      g.font = `700 ${font}px "Rajdhani", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
      for (const c of M.corners) {
        let d = lw / 2 + r + 4, x = 0, y = 0;
        for (let tries = 0; tries < 6; tries++) {
          [x, y] = at(c.i, c.side * d / s);
          const clash = marks.some((m) => Math.hypot(m.x - x, m.y - y) < r * 2 + 1) || x < r || y < r || x > w - r || y > h - r;
          if (!clash) break; d += r * 0.9;
        }
        x = clamp(x, r + 1, w - r - 1); y = clamp(y, r + 1, h - r - 1);
        marks.push({ x, y, r, c });
        const [ax, ay] = at(c.i, 0);
        g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 1; g.beginPath(); g.moveTo(ax, ay); g.lineTo(x, y); g.stroke();
        g.fillStyle = c.hi ? "#ffcf3a" : "#f4f1ea"; g.strokeStyle = "rgba(0,0,0,0.85)"; g.lineWidth = 2;
        g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
        g.fillStyle = "#121212"; g.fillText(String(c.n), x, y + 1);
      }
    }
    const L = { key, w, h, s, ox, oy, marks, X, Y };
    cv._gpMap = L; return L;
  }
  // The corner whose number is under (x, y) in CSS pixels of the canvas, or null.
  function cornerAt(cv, x, y) {
    const L = cv && cv._gpMap; if (!L) return null;
    let best = null, bd = 1e9;
    for (const m of L.marks) { const d = Math.hypot(m.x - x, m.y - y); if (d < m.r + 10 && d < bd) { bd = d; best = m.c; } }
    return best;
  }
  const mapInfo = (key) => { const M = mapGeo(key); return M ? { key, name: M.name, place: M.place, character: M.character, metres: M.metres, km: M.metres / 1000, corners: M.corners.map((c) => ({ n: c.n, name: c.name })), zones: M.zones.length, sectors: M.sectors.slice() } : null; };

  // The live map in the race HUD: the circuit pre-drawn once per size, then every car as a dot in its team colour
  // (you larger with a white ring, the leader with a gold ring, the safety car flashing amber) ~20 times a second.
  function liveMap(v, race, me, G) {
    const cv = v.map, w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
    const dpr = Math.min(2, root.devicePixelRatio || 1), key = race.track + ":" + w + "x" + h;
    if (v.mapKey !== key) {
      v.mapKey = key; v.mapBase = root.document.createElement("canvas");
      v.mapL = drawMap(v.mapBase, race.track, { w, h, dpr, labels: false, arrow: false, pad: 8, line: Math.max(3, Math.min(5, Math.min(w, h) / 30)) });
    }
    const now = root.performance.now(); if (now - (v.mapT || 0) < 45) return; v.mapT = now;
    const L = v.mapL; if (!L) return;
    if (cv.width !== v.mapBase.width || cv.height !== v.mapBase.height) { cv.width = v.mapBase.width; cv.height = v.mapBase.height; }
    const g = cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.drawImage(v.mapBase, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lead = R().standings(race).find((c) => !c.sc && !c.out), flash = Math.floor(now / 250) % 2 === 0;
    const dot = (c, r, fill, ring, rw) => { const x = L.X(c.x), y = L.Y(c.y); g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = fill; g.fill(); g.lineWidth = rw; g.strokeStyle = ring; g.stroke(); };
    for (const c of race.cars) {
      if (c === me || c.hidden || (c.out && !(c.f && c.f.garage)) || (c.f && c.f.garage)) continue;
      if (c.sc || c.safetyCar) { dot(c, 4.5, flash ? "#ffb21e" : "#6b4a10", "#000", 1.5); continue; }
      dot(c, 3.3, (c.look && c.look.paint) || c.color || "#ccc", c === lead ? "#ffcf3a" : "rgba(0,0,0,0.85)", c === lead ? 2 : 1.2);
    }
    if (!me.hidden) { dot(me, 5.2, (me.look && me.look.paint) || me.color || "#fff", "#fff", 2.2); }
    void G;
  }

  const api = { drawWorld, hud, event, drawMap, cornerAt, mapInfo, _teardown: teardown };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaView = api;
})(typeof window !== "undefined" ? window : globalThis);
