"use strict";
// Grand Prix Series: the tilted chase camera (see games/kerbside/FORMULA.md, "Graphics"). The game still draws a flat
// 2D world into its canvas; this module leans that canvas back in 3D with a CSS transform (perspective + rotateX +
// scale, pivoting on the bottom edge), so the road ahead recedes toward a horizon and the car sits in the lower third,
// and puts a sky over the far edge: a gradient by time of day and weather, distant hills that slide as you turn, and a
// haze that the far end of the track fades into.
//
// racer-render.js calls apply(cam, { W, H, dt, focus, ui, G, active }) every frame right after its own camera(). To
// size the car on screen, the drawing zoom (cam.z) is divided by the magnification the CSS tilt adds at the car (then
// eased closer when slow, further back at speed); the eye moves so the car lands 70% of the way down the screen after
// the tilt (55% in portrait, clear of the touch pads), taking back most of the normal camera's look-ahead; the
// camera's world centre (cam.cx/cy, with the eye moved to match, so the picture is the same) goes near the canvas
// bottom, where render() culls around and leans the 2.5D scenery away from; cam.reach widens the culling radius to
// the farthest canvas corner; cam.res (Medium and High) asks render() for more canvas pixels to match the magnification
// at the car. Geometry (origin at the canvas bottom centre, Y measured up):
//   scale s, then rotateX(θ), then perspective(P): a canvas point Y px above the bottom lands on screen
//   d = s·Y·cosθ·f px above the bottom, horizontally scaled by s·f, where f = P / (P + s·Y·sinθ).
// s is chosen so the far (top) edge is still a little wider than the screen (s·f_top = 1.08): no voids at the sides
// at any aspect ratio. The canvas top lands at H·(1 − 1.08·cosθ) from the screen top: that is the horizon.
//
// Off (everything restored exactly) when inactive: other modes, menu backdrop, podium, photo mode, reduced motion and
// the "classic" (north-up) camera.
(function (root) {
  const DEG = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const MARGIN = 0.08;          // the far edge is 8% wider than the screen
  const PERSP = 1.6;            // perspective distance, in stage heights
  const CAR_AT = 0.3;           // the car's centre sits this far (in stage heights) above the bottom
  const RES_CAP = [1, 1.25, 1.25];   // most extra resolution by quality (Low, Medium, High): pixels cost fill rate
  const CAR_AT_TALL = 0.45;     // ... in portrait: 55% down, well clear of the touch pads
  const TILT_SLOW = 48, TILT_FAST = 44;   // degrees: a little lower (more lean) when slow, higher at speed
  const ZOOM_SLOW = 1.5, ZOOM_FAST = 1.3;   // ... and closer when slow, further back at speed
  const CENTRE = 0.35;          // ... and the world centre (culling, scenery lean) sits this far above the canvas bottom
  const S = { on: false, k: 0, sp: 0, cv: null, sky: null, saved: null, haze: null, built: null };

  // ---------------------------------------------------------------- geometry
  function geom(W, H, tilt, margin) {
    const th = tilt * DEG, sn = Math.sin(th), cs = Math.cos(th), P = PERSP * H, c = 1 + margin;
    const fTop = 1 - c * H * sn / P, s = c / fTop;
    const f = (Y) => P / (P + s * Y * sn);
    const screenY = (ly) => { const Y = H - ly; return H - s * Y * cs * f(Y); };            // canvas y (from the top) → screen y
    const canvasY = (d) => H - d * P / (s * (P * cs - d * sn));                               // height above the bottom on screen → canvas y
    return { th, sn, cs, P, s, f, screenY, canvasY, deg: tilt };
  }

  // ---------------------------------------------------------------- sky colours
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rgba = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  // top of the sky, middle, at the horizon, distant hills, near hills, the haze over the far track
  const SKY = {
    day: ["#2f6fc4", "#79aee3", "#cfe3f2", "#7e9cb4", "#5f7f73", "#c8dbe8"],
    dawn: ["#3c4f8e", "#c88aa0", "#f6cdb0", "#8a7f9c", "#5d5c6e", "#e9c9bc"],
    dusk: ["#232058", "#b24f78", "#ffad6a", "#5a3a5e", "#38283f", "#d88a72"],
    night: ["#03050d", "#0a1026", "#1d2a4a", "#141b30", "#0b0f1c", "#1a2238"],
  };
  const RAIN = { day: ["#4d5663", "#727c88", "#9ea7b1", "#6d7680", "#555e63", "#9aa3ac"], night: ["#05070b", "#0c1018", "#1c2330", "#121822", "#0b0f16", "#1a202a"] };
  const FOG = { day: "#d6dadf", night: "#3c434d" };
  function palette(tod, wet, fog) {
    const base = (SKY[tod] || SKY.day).map(hex), dark = tod === "night", r = (dark ? RAIN.night : RAIN.day).map(hex), fg = hex(dark ? FOG.night : FOG.day);
    return base.map((c, i) => { const w = mix(c, r[i], clamp(wet * (tod === "dusk" || tod === "dawn" ? 0.75 : 0.9), 0, 1)); return mix(w, fg, clamp(fog * (i === 0 ? 0.55 : 0.85), 0, 1)); });
  }

  // ---------------------------------------------------------------- elements
  // Two elements go right after the race canvas (so above it, below every HUD element): the sky (a canvas) and the
  // haze (a gradient), both ignoring the pointer.
  function ensure(ui) {
    if (S.sky && S.sky.isConnected && S.haze && S.haze.isConnected && S.cv === ui.cv) return;
    if (S.sky) S.sky.remove(); if (S.haze) S.haze.remove();
    const sky = root.document.createElement("canvas"), haze = root.document.createElement("div");
    sky.className = "gp-sky"; haze.className = "gp-haze";
    for (const e of [sky, haze]) {
      e.setAttribute("aria-hidden", "true");
      const st = e.style; st.position = "absolute"; st.left = "0"; st.top = "0"; st.pointerEvents = "none"; st.display = "block";
    }
    sky.style.transformOrigin = "0 0"; sky.style.maxWidth = "none"; haze.style.width = "100%";
    ui.cv.after(sky, haze);
    S.sky = sky; S.haze = haze; S.built = null; S.hazeBg = "";
  }
  function switchOn(ui) {
    const s = ui.cv.style;
    S.cv = ui.cv; S.saved = { transform: s.transform, transformOrigin: s.transformOrigin, willChange: s.willChange, backfaceVisibility: s.backfaceVisibility };
    s.transformOrigin = "50% 100%"; s.willChange = "transform"; s.backfaceVisibility = "hidden";
    S.on = true;
  }
  function restore() {
    if (S.cv && S.saved) { const s = S.cv.style; for (const k in S.saved) s[k] = S.saved[k]; }
    if (S.sky) S.sky.remove(); if (S.haze) S.haze.remove();
    S.sky = S.haze = null; S.hazeBg = ""; S.saved = null; S.cv = null; S.on = false; S.k = 0; S.built = null;
  }

  // The sky is a cylindrical panorama painted once (one full turn wide, plus one screen width again so any slice is a
  // single piece): the gradient, the sun or moon, stars and two bands of hills standing on the horizon. Per frame only
  // CSS changes: it slides sideways with the camera's turn (turning right slides it to the left) and stretches to the
  // current horizon height. It is repainted when the size, the light or the weather changes. The haze below it is a
  // CSS gradient: solid just below the horizon (hiding the canvas edge), then thinning out over the far track.
  const FOV = 1.15;   // radians of the turn that slide the panorama by one screen width
  const wrap = (v, p) => ((v % p) + p) % p;
  // the weather changes gradually: repaint in twentieths of the change
  const skyKey = (race) => `${race.tod || "day"}|${Math.round((race.wetness || 0) * 20)}|${Math.round((race.fogness || 0) * 20)}`;
  function buildSky(G, W, H, hz, sc) {
    const race = G.race, tod = race.tod || "day", wet = race.wetness || 0, fog = race.fogness || 0;
    const per = 2 * Math.PI * W / FOV, bw = Math.ceil(per * sc), bh = Math.max(2, Math.ceil(hz * sc)), ew = bw + Math.ceil(W * sc) + 2;
    const sky = S.sky, x = sky.getContext("2d"), [top, mid, hor, far, near, haze] = palette(tod, wet, fog);
    if (sky.width !== ew || sky.height !== bh) { sky.width = ew; sky.height = bh; }
    x.setTransform(bw / per, 0, 0, bh / hz, 0, 0); x.clearRect(0, 0, per * 2, hz);   // exactly one turn per bw pixels
    const span = per + W * 1.05, amp = Math.min(H * 0.07, 40), hillFog = 1 - fog * 0.85;
    let gr = x.createLinearGradient(0, 0, 0, hz);
    gr.addColorStop(0, rgba(top)); gr.addColorStop(0.62, rgba(mid)); gr.addColorStop(1, rgba(hor));
    x.fillStyle = gr; x.fillRect(0, 0, span, hz);
    const each = (u, fn) => { fn(u); if (u < W * 1.05) fn(u + per); };   // the repeated first screen width
    if (tod === "night" && wet < 0.5 && fog < 0.5) {   // stars
      x.fillStyle = "rgba(255,255,255,0.75)";
      for (let i = 0; i < 200; i++) { const h = Math.sin(i * 91.7) * 43758.5, b = Math.sin(i * 12.3) * 9137.1, y = (b - Math.floor(b)) * (hz - amp) * 0.9; x.globalAlpha = (0.4 + (i % 5) * 0.12) * (1 - fog); each((h - Math.floor(h)) * per, (u) => x.fillRect(u, y, 1.4, 1.4)); }
      x.globalAlpha = 1;
    }
    // the sun (low at dawn and dusk) or the moon
    const sunAt = { day: [0.12, 0.18], dawn: [0.06, 0.8], dusk: [0.14, 0.78], night: [0.04, 0.3] }[tod] || [0.12, 0.2];
    const vis = 1 - Math.max(wet, fog) * 1.4;
    if (vis > 0) for (const sx of [sunAt[0] * per - per, sunAt[0] * per, sunAt[0] * per + per]) {
      const sy = hz * sunAt[1], night = tod === "night", R = night ? 9 : 14, glow = night ? "rgba(200,215,255," : tod === "day" ? "rgba(255,250,225," : "rgba(255,190,120,";
      const rg = x.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * (night ? 0.12 : 0.3));
      rg.addColorStop(0, glow + (0.55 * vis).toFixed(3) + ")"); rg.addColorStop(1, glow + "0)");
      x.fillStyle = rg; x.fillRect(0, 0, span, hz);
      x.fillStyle = night ? `rgba(235,240,255,${vis})` : `rgba(255,252,240,${vis})`; x.beginPath(); x.arc(sx, sy, R, 0, 7); x.fill();
    }
    // two bands of hills (whole harmonics of the turn, so the strip joins up seamlessly)
    const hills = (col, a, k1, k2, k3, seed) => {
      x.fillStyle = rgba(col); x.beginPath(); x.moveTo(0, hz);
      const n = Math.ceil(span / 12);
      for (let i = 0; i <= n; i++) {
        const X = (i / n) * span, u = X / per * 2 * Math.PI, h = Math.sin(u * k1 + seed) * 0.5 + Math.sin(u * k2 + seed * 1.7) * 0.3 + Math.sin(u * k3 + seed * 0.3) * 0.2;
        x.lineTo(X, hz - a * (0.55 + 0.45 * h));
      }
      x.lineTo(span, hz); x.closePath(); x.fill();
    };
    x.globalAlpha = 0.85 * hillFog; hills(far, amp, 7, 16, 37, 1.3);
    x.globalAlpha = hillFog; hills(near, amp * 0.55, 11, 26, 57, 4.1);
    x.globalAlpha = 1;
    sky.style.width = (ew * per / bw).toFixed(2) + "px";
    const hzCol = mix(haze, hor, 0.35);
    return { per, sc, W, H, hz, amp, key: skyKey(race), hzCol: rgba(hzCol, 1), hzClear: rgba(hzCol, 0), hazeMid: rgba(haze, 0.5), hazeClear: rgba(haze, 0) };
  }
  function paintSky(G, W, H, rot, horizonY, fadeY, solidY) {
    const race = G.race, q = G.q || {}, sc = q.level >= 2 ? 0.75 : 0.5, hz = Math.max(4, horizonY), B = S.built;
    if (!B || B.key !== skyKey(race) || B.W !== W || B.H !== H || B.sc !== sc || Math.abs(B.hz - hz) > B.hz * 0.3) S.built = buildSky(G, W, H, hz, sc);
    const Bd = S.built, st = S.sky.style, hpx = hz.toFixed(1) + "px", tf = `translateX(${(-wrap(-rot * W / FOV, Bd.per)).toFixed(1)}px)`;
    if (st.height !== hpx) st.height = hpx;
    if (st.transform !== tf) st.transform = tf;
    // the haze starts a little above the horizon (over the foot of the hills) and thins out down to fadeY
    const hs = S.haze.style, y0 = hz - Bd.amp * 0.45, top = y0.toFixed(1) + "px", h = Math.max(4, fadeY - y0).toFixed(1) + "px";
    if (hs.top !== top) hs.top = top;
    if (hs.height !== h) hs.height = h;
    // solid from just under the horizon down to solidY (further while the cinematic bars are on: the top bar is drawn
    // on the canvas, so it lands right under the horizon), then thinning out
    const bg = `linear-gradient(to bottom, ${Bd.hzClear} 0px, ${Bd.hzCol} ${(hz - y0 + 3).toFixed(0)}px, ${Bd.hzCol} ${Math.max(hz - y0 + 3, solidY - y0).toFixed(0)}px, ${Bd.hazeMid} 42%, ${Bd.hazeClear} 100%)`;
    if (S.hazeBg !== bg) { S.hazeBg = bg; hs.background = bg; }
  }

  // ---------------------------------------------------------------- per frame
  function apply(cam, o) {
    const { W, H, ui, G } = o, dt = Math.min(0.1, o.dt || 0), focus = o.focus;
    const want = !!(o.active && G && !G.reduce && !(G.settings && G.settings.camera === "classic") && (G.mode === "race" || G.mode === "replay") && W > 0 && H > 0);
    if (!want) { if (S.on || S.sky) restore(); return cam; }
    if (!S.on || S.cv !== ui.cv) { if (S.on) restore(); switchOn(ui); }
    ensure(ui);
    // ease in (the camera swoops down behind the car on the grid) and follow the speed
    S.k = Math.min(1, S.k + dt * 1.2);
    const k = S.k * S.k * (3 - 2 * S.k);
    const sp = focus ? Math.hypot(focus.vx || 0, focus.vy || 0) : 0, top = focus && focus.spec && focus.spec.drag ? focus.acc / focus.spec.drag : 600;
    S.sp += (clamp(sp / Math.max(500, top), 0, 1) - S.sp) * Math.min(1, dt * 1.5);
    const tilt = (TILT_SLOW + (TILT_FAST - TILT_SLOW) * S.sp) * k;
    const g = geom(W, H, tilt, MARGIN * k);
    // closer in portrait, where the tall screen already shows a long way up the road
    const tall = 1 + (clamp(H / W, 1, 2.2) - 1) * 0.45;
    const zm = 1 + ((ZOOM_SLOW + (ZOOM_FAST - ZOOM_SLOW) * S.sp) * tall - 1) * k;
    // where the car must be on the canvas so that it lands CAR_AT above the bottom after the tilt (a little higher in
    // portrait, clear of the touch pads); the normal camera looks ahead of the car, so most of that look-ahead is
    // taken back here (the car stays put on screen, the spring's lag still shows when you brake or accelerate)
    const carAt = H * (H > W ? CAR_AT_TALL : CAR_AT), Ycar = H - g.canvasY(carAt), mag = g.s * g.f(Ycar), z = cam.z * zm / mag;
    let behind = 0;
    if (focus && (G.mode === "race" || (G.mode === "replay" && G.rp && G.rp.cam === "chase"))) { const dx = focus.x - cam.cx, dy = focus.y - cam.cy; behind = clamp((dx * Math.sin(cam.rot) + dy * Math.cos(cam.rot)) * z, -H * 0.2, H * 0.2) * 0.8; }
    const flatEye = cam.eyeY, eyeY = flatEye + ((H - Ycar) - behind - flatEye) * k;
    cam.eyeY = eyeY;
    // more canvas pixels where the tilt magnifies the picture (render: dpr = min(quality dpr × res, the screen's)), on
    // Medium and High only; in quarter steps so the canvas is only resized when it really changes
    const lvl = G.q && typeof G.q.level === "number" ? G.q.level : 1;
    const cap = S.resCap != null ? S.resCap : RES_CAP[lvl] || 1;
    if (lvl > 0 && k > 0.5) cam.res = clamp(Math.round(mag * 4) / 4, 1, cap);
    cam.z = cam.z + (z - cam.z) * k;
    // Move the camera's world centre (cx, cy) from the eye to a point near the canvas bottom, moving the eye with it so
    // the picture is unchanged. render() culls in a radius around that centre and leans the 2.5D scenery away from it:
    // from down there everything leans up the screen, away from the chase camera, the way tall things look from
    // behind and above; and the radius only has to reach the far corners of the canvas.
    const px = W / 2, py = eyeY + (H * (1 - (S.centre != null ? S.centre : CENTRE)) - eyeY) * k, dsx = px - cam.eyeX, dsy = py - eyeY, cr = Math.cos(cam.rot), sr = Math.sin(cam.rot);
    cam.cx += (cr * dsx + sr * dsy) / cam.z; cam.cy += (-sr * dsx + cr * dsy) / cam.z;
    cam.eyeX = px; cam.eyeY = py;
    // draw out to the farthest canvas corner (render's radius is hypot(W, H) / z · 0.62 · reach)
    cam.reach = Math.hypot(W / 2, Math.max(py, H - py)) * 1.04 / (0.62 * Math.hypot(W, H));
    // the tilt itself
    ui.cv.style.transform = k > 0.001 ? `perspective(${g.P.toFixed(1)}px) rotateX(${tilt.toFixed(3)}deg) scale(${g.s.toFixed(4)})` : "";
    // the sky over the far edge; the haze thins out over the far third of the canvas (sooner in fog)
    const fog = (G.race && G.race.fogness) || 0;
    const bars = clamp((G.bars || 0) * 1.3, 0, 1), horizonY = g.screenY(0), fadeY = g.screenY(H * (0.2 + 0.25 * fog + 0.1 * bars)), solidY = g.screenY(H * 0.09 * bars);
    paintSky(G, W, H, cam.rot, horizonY, fadeY, solidY);
    S.sky.hidden = S.haze.hidden = k < 0.02;
    S.last = { W, H, tilt, cx: cam.cx, cy: cam.cy, z: cam.z, rot: cam.rot, eyeX: cam.eyeX, eyeY: cam.eyeY, horizonY };
    return cam;
  }

  // where a world point lands on the screen (CSS px from the stage's top left) under the current tilt: for tests
  function project(x, y) {
    const L = S.last; if (!S.on || !L) return null;
    const cr = Math.cos(L.rot), sr = Math.sin(L.rot), dx = x - L.cx, dy = y - L.cy;
    const lx = L.eyeX + (dx * cr - dy * sr) * L.z, ly = L.eyeY + (dx * sr + dy * cr) * L.z, g = geom(L.W, L.H, L.tilt, MARGIN * (S.k * S.k * (3 - 2 * S.k)));
    const Y = L.H - ly, f = g.f(Y);
    return [L.W / 2 + (lx - L.W / 2) * g.s * f, g.screenY(ly)];
  }

  const api = { apply, project, reset: restore, geom, palette, set centre(v) { S.centre = v; }, set resCap(v) { S.resCap = v; }, get state() { return { on: S.on, k: S.k, sp: S.sp, last: S.on ? S.last : null }; } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaCamera = api;
})(typeof self !== "undefined" ? self : globalThis);
