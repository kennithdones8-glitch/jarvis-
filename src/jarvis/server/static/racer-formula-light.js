"use strict";
// Grand Prix Series: lighting and colour over the finished frame (see games/kerbside/FORMULA.md, "Realism round").
// racer-render.js calls post(ctx, race, o) once per frame in a Grand Prix race, after the whole world (with the
// renderer's own night darkness, glow pass, fog and rain streaks) and before the vignette and HUD. Everything here is
// screen space (CSS pixels at o.dpr) except where it follows the track or a lamp through o.toScreen. In draw order:
//   1. the road itself: on a wet track a darker, glossier surface that mirrors the sky towards the far (top) edge
//      (more reflective at a grazing angle, as real wet asphalt is); at night a floodlit band along the track and
//      white-blue pools under the venue's light masts and lamps (t.lamps): far brighter and more even than the
//      warm street-lamp holes the renderer cuts in its darkness
//   2. the grade: one "color" pass (a slight desaturation of the arcade palette plus the light's colour: golden
//      at dawn and dusk, neutral by day, blue at night, grey in rain, milky in fog), on High a "soft-light" pass for
//      the warm-light / cool-shadow split, and a "multiply" pass that darkens a wet day
//   3. light sources over the grade, so they stay vivid: on a wet night the floodlights streak towards the camera
//      in the standing water; every car's rain light blooms (flashing in the wet, steady at night) and in the wet
//      throws a red streak on the road behind it
//   4. atmospheric perspective: the far (top) part of the frame fades into the sky's own haze colour (taken from the
//      tilted camera's palette, so the track melts into the camera's sky)
//   5. the low sun at dawn and dusk: a bloom on the horizon where the sun stands in the camera's sky panorama, and
//      faint light shafts (not with reduced motion)
//   6. the lens: in heavy rain, water drops land on the "lens", more of them when following a car through its spray,
//      bead, slide and dry off (not with reduced motion)
// Quality: Low draws nothing at all; Medium the grade, the haze and the night floodlights; High everything.
// The car art (racer-formula-art.js) bakes its own soft contact shadow, so there is no extra shadow pass here.
// Cost: every full-frame composite fill costs fill rate, so Medium uses at most three (one only, on a dry day) plus
// the haze over the top part; the rest only touches the road or small areas around lights.
(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
  const S = { spr: {}, lens: [], lastT: null, path: [], stats: { passes: 0, pools: 0, lens: 0 } };

  // ---------------------------------------------------------------- the look, per time of day
  // grade: the "color" blend (top of frame = far, bottom = near): [colour, strength]; tone: the soft-light pass;
  // haze: how far down the frame the distance haze reaches and how strong it is at the top
  const LOOK = {
    day: { grade: [[118, 128, 142, 0.2], [134, 128, 114, 0.16]], tone: [[226, 236, 250, 0.16], [255, 234, 196, 0.2]], haze: [0.42, 0.34] },
    dawn: { grade: [[184, 136, 104, 0.3], [116, 124, 150, 0.22]], tone: [[255, 196, 150, 0.36], [104, 124, 196, 0.26]], haze: [0.48, 0.42] },
    dusk: { grade: [[196, 118, 70, 0.3], [124, 100, 140, 0.22]], tone: [[255, 160, 90, 0.36], [96, 72, 150, 0.26]], haze: [0.46, 0.4] },
    night: { grade: [[86, 104, 146, 0.34], [96, 112, 148, 0.26]], tone: [[34, 52, 96, 0.3], [56, 74, 122, 0.22]], haze: [0.4, 0.3] },
  };
  const RAINC = [118, 124, 134], FOGC = [150, 155, 160];
  // the haze colour by time of day when the tilted camera (and its palette) isn't there
  const HAZE = { day: [200, 219, 232], dawn: [233, 201, 188], dusk: [216, 138, 114], night: [26, 34, 56] };
  const SUN_AT = { dawn: 0.06, dusk: 0.14 }, FOV = 1.15;   // where the camera's sky panorama puts the low sun

  // ---------------------------------------------------------------- sprites (drawn once)
  function canvas(w, h) {
    if (root.document && root.document.createElement) { const c = root.document.createElement("canvas"); c.width = w; c.height = h; return c; }
    if (typeof root.OffscreenCanvas === "function") return new root.OffscreenCanvas(w, h);
    return null;
  }
  // a soft round light: colour stops from the centre out
  function blob(key, stops) {
    if (key in S.spr) return S.spr[key];
    const c = canvas(64, 64), g = c && c.getContext("2d");
    if (!g) return (S.spr[key] = null);
    const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [k, col] of stops) rg.addColorStop(k, col);
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    return (S.spr[key] = c);
  }
  // a water drop on the lens: a clear bead with a dark rim at the bottom and a bright highlight at the top
  function drop() {
    if ("drop" in S.spr) return S.spr.drop;
    const c = canvas(32, 32), g = c && c.getContext("2d");
    if (!g) return (S.spr.drop = null);
    let rg = g.createRadialGradient(16, 18, 4, 16, 16, 15);
    rg.addColorStop(0, "rgba(220,232,245,0.10)"); rg.addColorStop(0.72, "rgba(200,215,232,0.16)"); rg.addColorStop(0.9, "rgba(20,26,36,0.32)"); rg.addColorStop(1, "rgba(20,26,36,0)");
    g.fillStyle = rg; g.beginPath(); g.arc(16, 16, 15, 0, 7); g.fill();
    rg = g.createRadialGradient(12, 10, 0, 12, 10, 6); rg.addColorStop(0, "rgba(255,255,255,0.75)"); rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg; g.fillRect(4, 2, 16, 16);
    g.fillStyle = "rgba(255,255,255,0.35)"; g.beginPath(); g.ellipse(18, 24, 5, 1.6, 0, 0, 7); g.fill();
    return (S.spr.drop = c);
  }

  // ---------------------------------------------------------------- helpers
  // the visible stretch of the track as screen-space polylines (consecutive points within the frame plus a margin)
  function trackRuns(t, o, pad) {
    const P = t.P, N = P ? P.length : 0, out = S.path; out.length = 0;
    if (!N) return out;
    const { W, H, toScreen } = o, step = N > 1600 ? 2 : 1;
    let run = null;
    for (let i = 0; i <= N; i += step) {
      const p = P[i % N], s = toScreen(p[0], p[1]);
      if (s[0] > -pad && s[0] < W + pad && s[1] > -pad && s[1] < H + pad) { if (!run) out.push((run = [])); run.push(s); }
      else if (run) { run.push(s); run = null; }
    }
    return out;
  }
  function strokeRuns(ctx, runs) {
    ctx.beginPath();
    for (const r of runs) { if (r.length < 2) continue; ctx.moveTo(r[0][0], r[0][1]); for (let i = 1; i < r.length; i++) ctx.lineTo(r[i][0], r[i][1]); }
    ctx.stroke();
  }
  // a fill over the whole frame with a top-to-bottom gradient (or one colour)
  function frame(ctx, op, W, H, top, bot, y0 = 0, y1 = H) {
    ctx.globalCompositeOperation = op;
    if (bot) { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, top); g.addColorStop(1, bot); ctx.fillStyle = g; }
    else ctx.fillStyle = top;
    ctx.fillRect(0, y0, W, y1 - y0);
    S.stats.passes++;
  }
  const hazeColour = (tod, wet, fog) => {
    const C = root.KerbsideFormulaCamera;
    if (C && C.palette) { try { return C.palette(tod, wet, fog)[5]; } catch (e) { /* fall through */ } }
    return mix(mix(HAZE[tod] || HAZE.day, tod === "night" ? [26, 32, 42] : [154, 163, 172], clamp(wet, 0, 1) * 0.8), tod === "night" ? [60, 67, 77] : [214, 218, 223], clamp(fog, 0, 1) * 0.85);
  };

  // ---------------------------------------------------------------- the pass
  function post(ctx, race, o) {
    if (!ctx || !race || race.mode !== "formula" || !o || !o.q) return;
    const q = o.q, lv = q.level | 0;
    S.stats = { passes: 0, pools: 0, lens: 0, reflections: 0, rainLights: 0, sun: 0 };
    if (lv < 1) { S.lens.length = 0; return; }   // Low: the renderer's own picture as it is
    const { W, H, dpr } = o, G = o.G || {}, t = race.trk || {}, tod = LOOK[race.tod] ? race.tod : "day", L = LOOK[tod];
    if (!(W > 0 && H > 0)) return;
    const wet = clamp(race.wetness || 0, 0, 1), fog = clamp(race.fogness || 0, 0, 1), night = tod === "night", low = tod === "dawn" || tod === "dusk";
    const z = o.z || 1, now = o.time || 0, dt = S.lastT == null ? 1 / 60 : clamp(now - S.lastT, 0, 0.1); S.lastT = now;
    const reduce = !!G.reduce, high = lv > 1, racing = G.mode === "race" || G.mode === "replay";
    const TW = t.TW || 150;
    ctx.save();
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.lineCap = "round"; ctx.lineJoin = "round";
      const needRoad = (high && wet > 0.15) || night || (low && tod === "dusk");
      const runs = needRoad ? trackRuns(t, o, TW * z) : null;
      // 1. the road
      if (runs && runs.length && high && wet > 0.15) {   // wet asphalt: darker, and mirroring the sky at a grazing angle
        ctx.lineWidth = TW * z * 1.02;
        ctx.globalCompositeOperation = "multiply"; ctx.strokeStyle = rgba(night ? [150, 158, 176] : [168, 176, 190], 0.6 * wet); strokeRuns(ctx, runs);
        const sky = hazeColour(tod, wet, fog), g = ctx.createLinearGradient(0, 0, 0, H * 0.75);
        g.addColorStop(0, rgba(sky, (night ? 0.16 : 0.42) * wet)); g.addColorStop(0.45, rgba(sky, (night ? 0.05 : 0.14) * wet)); g.addColorStop(1, rgba(sky, 0));
        ctx.globalCompositeOperation = "screen"; ctx.strokeStyle = g; strokeRuns(ctx, runs);
        S.stats.passes += 2;
      }
      const lamps = (night || tod === "dusk") && t.lamps ? t.lamps : null, onScreen = [];
      if (lamps) for (const [x, y] of lamps) { const s = o.toScreen(x, y); if (s[0] > -300 && s[0] < W + 300 && s[1] > -300 && s[1] < H + 300) onScreen.push(s); }
      if (night && runs && runs.length) {   // the floodlit circuit: an even white-blue band along the track
        ctx.globalCompositeOperation = "soft-light"; ctx.lineWidth = (TW + 70) * z; ctx.strokeStyle = "rgba(205,222,255,0.55)"; strokeRuns(ctx, runs);
        ctx.globalCompositeOperation = "lighter"; ctx.lineWidth = TW * z * 0.9; ctx.strokeStyle = rgba([70, 84, 110], 0.22 - wet * 0.06); strokeRuns(ctx, runs);
        S.stats.passes += 2;
      }
      if (onScreen.length) {   // pools of light under each mast and lamp
        const pool = blob("pool", [[0, "rgba(235,242,255,0.95)"], [0.4, "rgba(215,228,255,0.55)"], [1, "rgba(205,220,255,0)"]]);
        const k = night ? 1 : 0.45, r = 230 * z;
        if (pool) {
          ctx.globalCompositeOperation = "soft-light"; ctx.globalAlpha = k;
          for (const [sx, sy] of onScreen) ctx.drawImage(pool, sx - r, sy - r * 0.8, r * 2, r * 1.6);
          ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.16 * k;
          for (const [sx, sy] of onScreen) ctx.drawImage(pool, sx - r * 0.6, sy - r * 0.5, r * 1.2, r);
          ctx.globalAlpha = 1;
        }
        S.stats.pools = onScreen.length;
      }
      // 2. the grade
      let gT = L.grade[0], gB = L.grade[1];
      const toward = (c, col, k) => [...mix(c, col, k), c[3] + k * 0.3];
      if (wet > 0) { gT = toward(gT, RAINC, wet * 0.75); gB = toward(gB, RAINC, wet * 0.75); }
      if (fog > 0) { gT = toward(gT, FOGC, fog * 0.7); gB = toward(gB, FOGC, fog * 0.7); }
      frame(ctx, "color", W, H, rgba(gT, gT[3]), rgba(gB, gB[3]));
      if (high) {
        let tT = L.tone[0], tB = L.tone[1];
        if (wet > 0) { tT = [...mix(tT, [74, 82, 96], wet * 0.8), tT[3] + wet * 0.1]; tB = [...mix(tB, [64, 72, 86], wet * 0.8), tB[3] + wet * 0.12]; }
        frame(ctx, "soft-light", W, H, rgba(tT, tT[3] * (1 - fog * 0.6)), rgba(tB, tB[3] * (1 - fog * 0.6)));
      }
      if (wet > 0.15 && !night) frame(ctx, "multiply", W, H, rgba([196, 202, 212], wet * 0.55));
      // 3. lights over the grade
      if (onScreen.length && high && wet > 0.3) {   // floodlights mirrored in standing water: streaks towards the camera
        const k = (night ? 1 : 0.5) * wet, len = 260 * z, w = 9 * z;
        ctx.globalCompositeOperation = "lighter";
        for (const [sx, sy] of onScreen) {
          if (sy > H + 40 || sy < -len) continue;
          const g = ctx.createLinearGradient(0, sy, 0, sy + len); g.addColorStop(0, rgba([215, 228, 255], 0.34 * k)); g.addColorStop(1, rgba([215, 228, 255], 0));
          ctx.fillStyle = g; ctx.fillRect(sx - w / 2, sy + 4, w, len); ctx.fillRect(sx - w * 1.6, sy + 4, w * 3.2, len * 0.45);
          S.stats.reflections++;
        }
      }
      if ((wet > 0.3 || night) && race.cars) {   // the cars' rain lights: a bloom, and a red streak on a wet road
        const blink = ((now * 4) | 0) % 2 === 0, red = blob("red", [[0, "rgba(255,70,60,0.9)"], [0.3, "rgba(255,30,30,0.35)"], [1, "rgba(255,0,0,0)"]]);
        if (red) {
          ctx.globalCompositeOperation = "lighter"; const r = 16 * z;
          for (const c of race.cars) {
            if (c.out || c.hidden) continue;
            const lit = night || blink;
            if (!lit && !c.brakeOn) continue;
            const [sx, sy] = o.toScreen(c.x - Math.cos(c.a) * 28, c.y - Math.sin(c.a) * 28);
            if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) continue;
            const a = c.brakeOn ? 1 : 0.7;
            ctx.globalAlpha = a; ctx.drawImage(red, sx - r, sy - r, r * 2, r * 2);
            if (high && wet > 0.3) { ctx.globalAlpha = a * 0.5 * wet; ctx.drawImage(red, sx - r * 0.35, sy, r * 0.7, r * 5); }
            S.stats.rainLights++;
          }
          ctx.globalAlpha = 1;
        }
      }
      // 4. atmospheric perspective: the far edge fades into the sky's haze
      {
        const hc = hazeColour(tod, wet, fog), reach = clamp(L.haze[0] + fog * 0.3 + wet * 0.08, 0, 0.85), a = clamp(L.haze[1] + fog * 0.35 + wet * 0.12, 0, 0.85);
        ctx.globalCompositeOperation = "source-over";
        const g = ctx.createLinearGradient(0, 0, 0, H * reach); g.addColorStop(0, rgba(hc, a)); g.addColorStop(0.35, rgba(hc, a * 0.45)); g.addColorStop(1, rgba(hc, 0));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * reach); S.stats.passes++;
      }
      // 5. the low sun on the horizon (where the camera's sky panorama puts it)
      const C = root.KerbsideFormulaCamera, camOn = C && C.state && C.state.on;
      if (high && low && !reduce && camOn && wet < 0.5 && fog < 0.5) {
        const per = 2 * Math.PI * W / FOV, off = (((-(o.rot || 0) * W / FOV) % per) + per) % per;
        let sx = (((SUN_AT[tod] * per - off) % per) + per) % per; if (sx > per - W * 0.5) sx -= per;
        const vis = (1 - Math.max(wet, fog) * 2) * (tod === "dusk" ? 1 : 0.9);
        if (sx > -W * 0.6 && sx < W * 1.6 && vis > 0) {
          const sy = -H * 0.04, col = tod === "dusk" ? [255, 168, 92] : [255, 200, 150];
          ctx.globalCompositeOperation = "screen";
          let g = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * 0.7);
          g.addColorStop(0, rgba(col, 0.5 * vis)); g.addColorStop(0.25, rgba(col, 0.2 * vis)); g.addColorStop(1, rgba(col, 0));
          ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * 0.8);
          // faint shafts fanning down from the sun
          ctx.globalCompositeOperation = "lighter";
          const L2 = H * 1.1;
          for (let i = 0; i < 5; i++) {
            const ang = Math.PI / 2 + (sx > W / 2 ? 1 : -1) * (0.25 + i * 0.16) + Math.sin(now * 0.07 + i * 2.1) * 0.02, wd = 0.035 + (i % 2) * 0.025;
            const ex = Math.cos(ang - wd) * L2, ey = Math.sin(ang - wd) * L2, fx = Math.cos(ang + wd) * L2, fy = Math.sin(ang + wd) * L2;
            g = ctx.createLinearGradient(sx, sy, sx + (ex + fx) / 2, sy + (ey + fy) / 2); g.addColorStop(0, rgba(col, 0.07 * vis)); g.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + ex, sy + ey); ctx.lineTo(sx + fx, sy + fy); ctx.closePath(); ctx.fill();
          }
          S.stats.sun = 1;
        }
      }
      // 6. rain on the lens
      const lens = S.lens;
      if (high && !reduce && racing && wet > 0.5 && !G.inTunnel) {
        const f = o.focus, spray = f && race.cars ? sprayAhead(race.cars, f) : 0;
        const rate = (wet - 0.5) * 3 + spray * 9;   // drops per second
        if (G.mode === "race" && Math.random() < rate * dt && lens.length < 26) lens.push({ x: Math.random() * W, y: Math.random() * H * 0.75, r: 3 + Math.random() * Math.random() * 10, life: 1.4 + Math.random() * 2.6, age: 0, slide: Math.random() < 0.35 ? 8 + Math.random() * 30 : 0 });
        const sp = drop();
        if (sp) {
          ctx.globalCompositeOperation = "source-over";
          for (const d of lens) {
            d.age += dt; if (d.slide) d.y += d.slide * dt;
            const a = clamp(Math.min(d.age * 8, (d.life - d.age) / 0.6), 0, 1);
            if (a <= 0) continue;
            ctx.globalAlpha = a; ctx.drawImage(sp, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
            if (d.slide) { ctx.globalAlpha = a * 0.25; ctx.drawImage(sp, d.x - d.r * 0.3, d.y - d.r * 3, d.r * 0.6, d.r * 2.6); }
          }
          ctx.globalAlpha = 1;
        }
        for (let i = lens.length - 1; i >= 0; i--) if (lens[i].age >= lens[i].life || lens[i].y > H + 20) lens.splice(i, 1);
        S.stats.lens = lens.length;
      } else lens.length = 0;
    } finally {
      ctx.restore();
    }
  }
  // how deep the focus car is in another car's spray: 1 right behind a car, 0 with clear road ahead
  function sprayAhead(cars, f) {
    const fx = Math.cos(f.a), fy = Math.sin(f.a); let best = 0;
    for (const c of cars) {
      if (c === f || c.out) continue;
      const dx = c.x - f.x, dy = c.y - f.y, along = dx * fx + dy * fy, side = Math.abs(-dx * fy + dy * fx);
      if (along > 20 && along < 260 && side < 45) best = Math.max(best, 1 - along / 260);
    }
    return best;
  }

  const api = { post, LOOK, get stats() { return S.stats; }, _reset() { S.lens.length = 0; S.lastT = null; S.spr = {}; } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaLight = api;
})(typeof window !== "undefined" ? window : globalThis);
