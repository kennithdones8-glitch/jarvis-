"use strict";
// Grand Prix Series: the single-seater car art (see games/kerbside/FORMULA.md, "Graphics" and "Realism round").
// racer-render.js hands every car with shape "formula" to drawCar(ctx, c, o, { G, glowSprite }).
//
// Scale: the road is 150 units ≈ 15 m, so 10 units ≈ 1 m. The car is a modern single-seater: 5.6 m long (front-wing
// tip +28 to rain light −28.8), 2.0 m wide over the rear tyres, 3.6 m wheelbase, tyres 0.7 m in diameter (fronts
// 0.3 m wide, rears 0.4 m). Top-down, nose along +x, drawn in layers so the sprites stay cached:
//   shadow  — one blurred silhouette for every car, cast away from the sun (SUN[tod] as racer-render.js uses it),
//             so it swings round the car as the car turns;
//   under   — shared: a tight contact shadow and ambient occlusion round the tyres, the carbon floor with a fine
//             twill weave, the diffuser and beam wing, the suspension arms;
//   wheels  — small cached sprites per compound, side, detail, rotation step and motion-blur level: rubber with
//             rounded shoulders, the compound band on the sidewall, the wheel cover (spokes, then a blurred disc);
//   body    — per livery, number and wing-damage step: paint with neutral volume shading, bare-carbon panels with the
//             weave, the livery pattern and its secondary details, a sponsor-free number panel on the nose, the
//             cockpit, helmet, head-protection bar, mirrors, front wing (four elements) and rear-wing main plane;
//   light   — shared per sun-relative angle (32 steps): diffuse fall-off, the specular streaks along the rounded
//             nose, engine cover and sidepods, and the clear-coat rim on the lit edge; it sweeps as the car turns;
//   weather — shared overlays faded by amount: wet sheen and spray grime on the rear in the rain, dust and rubber
//             building up over a race.
// Live on top: the rear-wing flap (opens with the overtake boost), brake glow, ERS glow, the rain light (flashing in
// the wet, lit at night), damage. Liveries are original (no real teams, sponsors or logos).
(function (root) {
  const SS = 4, SW = 64, SH = 32, LS = 3;   // body sprite: 64 x 32 world units at 4x; overlays at 3x
  const TYRE = { soft: "#df2b2b", medium: "#eec21c", hard: "#eceef0", inter: "#26a646", wet: "#2a72d8" };
  const PATTERNS = ["stripes", "sweep", "split", "arrow"];
  // the sun as racer-render.js has it: the direction shadows fall, per time of day
  const SUN = { day: [0.55, 0.75], dawn: [-1.3, 0.6], dusk: [1.5, 0.45], night: [0.12, 0.15] };
  const LIGHT = { day: 1, dawn: 0.8, dusk: 0.8, night: 0.5 }, SHADOW = { day: 0.55, dawn: 0.45, dusk: 0.45, night: 0.3 };
  // wheels: axle x, half track, tyre length seen from above (diameter) and width
  const WH = { fx: 17, fy: 8.4, fl: 7.0, fw: 3.0, rx: -19, ry: 8.0, rl: 7.2, rw: 4.0 };
  const DIM = { length: 56.8, width: 20, wheelbase: 36 };
  const cache = new Map(), wheels = new Map(), lights = new Map(), stats = { built: 0, under: 0, light: 0 };
  let under = null, shadowCv = null, wetCv = null, dirtCv = null, weave = null, doc = null;

  // ---------------------------------------------------------------- colour helpers
  const hexOk = (c) => /^#[0-9a-f]{6}$/i.test(c || "");
  const rgbOf = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const toHex = (r, g, b) => "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const shade = (h, f) => { const [r, g, b] = rgbOf(h); return f <= 1 ? toHex(r * f, g * f, b * f) : toHex(r + (255 - r) * (f - 1), g + (255 - g) * (f - 1), b + (255 - b) * (f - 1)); };
  const mix = (a, b, t) => { const p = rgbOf(a), q = rgbOf(b); return toHex(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t); };
  const lum = (h) => { const [r, g, b] = rgbOf(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rngOf = (seed) => { let s = (seed >>> 0) % 2147483647 || 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

  // A team's livery from its colours: base paint, a second colour (its own or a contrast), an accent and a pattern.
  function liveryOf(paint, paint2, pattern) {
    const p = hexOk(paint) ? paint.toLowerCase() : "#888888", light = lum(p) > 0.55;
    let p2 = hexOk(paint2) && paint2.toLowerCase() !== p && paint2 !== "#14100a" ? paint2.toLowerCase() : null;
    if (!p2) p2 = light ? mix(p, "#101828", 0.82) : mix(p, "#ffffff", 0.86);
    const accent = light ? "#14161c" : lum(p2) < 0.25 ? "#f4f4f2" : "#f4f4f2";
    return { paint: p, paint2: p2, accent, pattern: PATTERNS.includes(pattern) ? pattern : PATTERNS[hash(p) % PATTERNS.length] };
  }

  // ---------------------------------------------------------------- shapes (half outlines, mirrored and smoothed)
  // bodywork: rear crash structure and gearbox, coke-bottle sidepods, cockpit, the long nose onto the front wing
  const BODY = [[-24.6, 0], [-24.6, -1.5], [-21.5, -2.1], [-17.5, -2.7], [-14, -3.9], [-9.5, -5.6], [-4, -6.3], [0.6, -6.3], [1.6, -4.6], [3, -3.3], [7, -2.8], [12, -2.4], [17, -1.9], [22, -1.4], [25.8, -0.9], [27.6, 0]];
  // the floor: out beside the sidepods between the axles, in again ahead of the rear tyres
  const FLOOR = [[-22.6, 0], [-22.6, -4.4], [-15.4, -5.2], [-14.2, -7.2], [-2, -7.6], [8.5, -7.2], [11.8, -5.4], [13, -2.6], [13.2, 0]];
  function smooth(g, half) {
    const pts = [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [x, -y])], n = pts.length;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let m = mid(pts[n - 1], pts[0]); g.beginPath(); g.moveTo(m[0], m[1]);
    for (let i = 0; i < n; i++) { const p = pts[i], q = mid(p, pts[(i + 1) % n]); g.quadraticCurveTo(p[0], p[1], q[0], q[1]); }
    g.closePath();
  }
  function rr(g, x, y, w, h, r) { r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  const body = (g) => smooth(g, BODY);
  // a front-wing element: the centre section ahead, the tips swept back to the endplates
  function wingEl(g, x0, depth, span, sweep) {
    g.beginPath(); g.moveTo(x0 - sweep, -span); g.quadraticCurveTo(x0 + sweep, 0, x0 - sweep, span);
    g.lineTo(x0 - sweep - depth, span); g.quadraticCurveTo(x0 + sweep - depth, 0, x0 - sweep - depth, -span); g.closePath();
  }
  function canvas(w, h, s) {
    const cv = doc.createElement("canvas"); cv.width = Math.ceil(w * s); cv.height = Math.ceil(h * s);
    const g = cv.getContext("2d"); g.setTransform(s, 0, 0, s, cv.width / 2, cv.height / 2); return [cv, g];
  }
  // a fine 2x2 twill of carbon fibre, as a repeating pattern (one tow ≈ 0.25 units at 4x)
  function carbon(g, base = "#16171a") {
    if (!weave) {
      const cv = doc.createElement("canvas"); cv.width = cv.height = 4; const w = cv.getContext("2d");
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { w.fillStyle = ((x + y) % 4 < 2) ? "rgba(255,255,255,0.075)" : "rgba(0,0,0,0.12)"; w.fillRect(x, y, 1, 1); }
      weave = cv;
    }
    g.fillStyle = base; g.fill();
    const p = g.createPattern(weave, "repeat");
    if (p.setTransform && root.DOMMatrix) p.setTransform(new root.DOMMatrix().scale(1 / SS));
    g.fillStyle = p; g.fill();
  }
  const outlineAll = (g) => {   // the whole car's silhouette (for shadows)
    smooth(g, FLOOR); g.fill(); body(g); g.fill();
    for (const [x, y, l, w] of [[WH.fx, WH.fy, WH.fl, WH.fw], [WH.rx, WH.ry, WH.rl, WH.rw]]) for (const s of [-1, 1]) { rr(g, x - l / 2, s * y - w / 2, l, w, 1.2); g.fill(); }
    wingEl(g, 28, 6.2, 9.8, 1.2); g.fill(); g.fillRect(-28.3, -5.5, 5.8, 11);
  };

  // ---------------------------------------------------------------- shared sprites
  const SHW = 76, SHH = 40;
  function shadowSprite() {
    if (shadowCv) return shadowCv;
    const [cv, g] = canvas(SHW, SHH, LS);
    g.fillStyle = "rgba(0,0,0,1)";
    if ("filter" in g) { g.filter = `blur(${1.4 * LS}px)`; outlineAll(g); g.filter = "none"; }
    else for (let i = 3; i >= 0; i--) { g.save(); g.scale(1 + i * 0.02, 1 + i * 0.05); g.globalAlpha = 0.25; outlineAll(g); g.restore(); }
    return (shadowCv = cv);
  }
  function underSprite() {
    if (under) return under;
    const [cv, g] = canvas(SW, SH, SS); stats.under++;
    // contact shadow: tight and dark right under the floor and the tyre footprints; occlusion round the tyres
    g.save(); if ("filter" in g) g.filter = `blur(${0.7 * SS}px)`;
    g.fillStyle = "rgba(0,0,0,0.55)"; smooth(g, FLOOR); g.fill(); body(g); g.fill();
    for (const [x, y, l, w] of [[WH.fx, WH.fy, WH.fl, WH.fw], [WH.rx, WH.ry, WH.rl, WH.rw]]) for (const s of [-1, 1]) { g.fillStyle = "rgba(0,0,0,0.5)"; rr(g, x - l / 2 - 0.6, s * y - w / 2 - 0.6, l + 1.2, w + 1.2, 1.6); g.fill(); }
    g.filter = "none"; g.restore();
    // the carbon floor with its weave, a lit edge, the plank, the floor-edge fences
    smooth(g, FLOOR); carbon(g, "#121315");
    g.save(); smooth(g, FLOOR); g.clip();
    const fg = g.createLinearGradient(0, -7.6, 0, 7.6); fg.addColorStop(0, "rgba(255,255,255,0.14)"); fg.addColorStop(0.1, "rgba(255,255,255,0)"); fg.addColorStop(0.9, "rgba(0,0,0,0)"); fg.addColorStop(1, "rgba(0,0,0,0.3)");
    g.fillStyle = fg; g.fillRect(-23, -8, 37, 16);
    // occlusion where the tyres sit close to the floor (the "wheel wells" of an open-wheeler)
    for (const s of [-1, 1]) for (const x of [WH.rx + 4.2, WH.fx - 4]) { const rg = g.createRadialGradient(x, s * 7, 0, x, s * 7, 4); rg.addColorStop(0, "rgba(0,0,0,0.5)"); rg.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = rg; g.fillRect(x - 4, s * 7 - 4, 8, 8); }
    g.restore();
    smooth(g, FLOOR); g.strokeStyle = "rgba(170,176,186,0.45)"; g.lineWidth = 0.18; g.stroke();
    g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 0.22;
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(-2 - i * 2, s * 7.5); g.lineTo(-3.6 - i * 2, s * 6.3); g.stroke(); }
    // diffuser with strakes, and the beam wing above it
    g.fillStyle = "#0c0d0f"; rr(g, -25.4, -4.6, 3.4, 9.2, 0.6); g.fill();
    g.strokeStyle = "rgba(180,186,196,0.35)"; g.lineWidth = 0.16; for (const y of [-3.4, -1.7, 0, 1.7, 3.4]) { g.beginPath(); g.moveTo(-22, y); g.lineTo(-25.2, y * 1.1); g.stroke(); }
    g.beginPath(); g.rect(-24.4, -4.4, 1.1, 8.8); carbon(g, "#17181b");
    // suspension: wishbones and push/pull rods in carbon with a lit edge
    const arm = (x0, y0, x1, y1) => { g.strokeStyle = "#1b1c20"; g.lineWidth = 0.5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.strokeStyle = "rgba(210,215,225,0.32)"; g.lineWidth = 0.14; g.beginPath(); g.moveTo(x0, y0 - 0.14); g.lineTo(x1, y1 - 0.14); g.stroke(); };
    for (const s of [-1, 1]) {
      arm(13.6, s * 2.3, WH.fx, s * (WH.fy - 1.3)); arm(19.8, s * 1.8, WH.fx + 0.3, s * (WH.fy - 1.3)); arm(15.6, s * 2.4, WH.fx - 0.5, s * (WH.fy - 1.7));
      arm(-15.6, s * 3.2, WH.rx, s * (WH.ry - 1.8)); arm(-21.6, s * 1.8, WH.rx - 0.3, s * (WH.ry - 1.8)); arm(-17.4, s * 2.8, WH.rx + 0.6, s * (WH.ry - 2.2));
    }
    return (under = cv);
  }

  // The light layer for one sun-relative angle (light coming from lx, ly in the car's frame): diffuse fall-off,
  // specular streaks along each rounded volume, a clear-coat rim on the lit edge, glints on helmet and halo.
  function lightSprite(bucket) {
    let cv = lights.get(bucket);
    if (cv) return cv;
    let g; [cv, g] = canvas(SW, SH, LS); stats.light++;
    const a = bucket / 32 * Math.PI * 2, lx = Math.cos(a), ly = Math.sin(a);
    g.save(); body(g); g.clip();
    const dg = g.createLinearGradient(-lx * 8, -ly * 8, lx * 8, ly * 8);
    dg.addColorStop(0, "rgba(0,0,0,0.26)"); dg.addColorStop(0.5, "rgba(0,0,0,0)"); dg.addColorStop(1, "rgba(255,255,255,0.1)");
    g.fillStyle = dg; g.fillRect(-30, -10, 60, 20);
    // specular streaks: on a cylinder along x the highlight sits toward the light; it slides along the car with lx
    const streak = (x0, x1, yc, r, k) => {
      const y = yc + ly * r * 0.55, cx = (x0 + x1) / 2 + lx * (x1 - x0) * 0.22, rx = (x1 - x0) / 2, ry = 0.28 + r * 0.12;
      g.save(); g.translate(cx, y); g.scale(rx / ry, 1);
      const sg = g.createRadialGradient(0, 0, 0, 0, 0, ry * 2.2); sg.addColorStop(0, `rgba(255,255,255,${0.55 * k})`); sg.addColorStop(0.35, `rgba(255,255,255,${0.2 * k})`); sg.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = sg; g.beginPath(); g.arc(0, 0, ry * 2.2, 0, 7); g.fill(); g.restore();
    };
    streak(6, 27, 0, 1.6, 0.9);                       // nose
    streak(-23, -2, 0, 1.8, 0.8);                     // engine cover
    for (const s of [-1, 1]) streak(-13, 0.5, s * 4.5, 1.6, 0.7 + 0.3 * Math.max(0, -ly * s));   // sidepods
    // clear coat: the outline lit on the side facing the light, darkened on the far side
    g.lineWidth = 0.5;
    g.strokeStyle = "rgba(255,255,255,0.45)"; g.save(); g.translate(-lx * 0.35, -ly * 0.35); body(g); g.stroke(); g.restore();
    g.strokeStyle = "rgba(0,0,0,0.35)"; g.save(); g.translate(lx * 0.4, ly * 0.4); body(g); g.stroke(); g.restore();
    g.restore();
    // helmet and halo glints (outside the clip so they sit on top)
    const hg = g.createRadialGradient(2.9 + lx * 0.7, ly * 0.7, 0, 2.9 + lx * 0.7, ly * 0.7, 0.9); hg.addColorStop(0, "rgba(255,255,255,0.85)"); hg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = hg; g.fillRect(1, -2, 4, 4);
    g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = 0.22; g.lineCap = "round";
    const side = ly < 0 ? -1 : 1; g.beginPath(); g.moveTo(0.6, side * 2.75); g.bezierCurveTo(3.8, side * 3.35, 6.5, side * 2.4, 6.75, side * 0.2); g.stroke();
    // wing top surfaces catch the light as a band toward it
    g.fillStyle = `rgba(255,255,255,${0.1 + 0.12 * Math.max(0, lx)})`; g.beginPath(); wingEl(g, 23.9, 0.5, 9.0, 2.0); g.fill();
    g.fillStyle = `rgba(255,255,255,${0.1 + 0.12 * Math.max(0, -lx)})`; g.fillRect(-26.2, -5, 0.5, 10);
    lights.set(bucket, cv); return cv;
  }

  // Rain: a wet sheen (beaded streaks, darker saturated paint) and grey spray grime over the rear.
  function wetSprite() {
    if (wetCv) return wetCv;
    const [cv, g] = canvas(SW, SH, LS), r = rngOf(91);
    g.save(); body(g); g.clip();
    g.fillStyle = "rgba(8,14,26,0.12)"; g.fillRect(-30, -10, 60, 20);
    g.strokeStyle = "rgba(220,235,255,0.32)"; g.lineWidth = 0.18;
    for (let i = 0; i < 70; i++) { const x = -24 + r() * 50, y = (r() - 0.5) * 13; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 1 - r() * 2.5, y + (r() - 0.5) * 0.3); g.stroke(); }
    g.fillStyle = "rgba(235,245,255,0.55)"; for (let i = 0; i < 90; i++) { g.beginPath(); g.arc(-24 + r() * 50, (r() - 0.5) * 13, 0.1 + r() * 0.14, 0, 7); g.fill(); }
    const sg = g.createLinearGradient(-25, 0, -6, 0); sg.addColorStop(0, "rgba(110,108,102,0.32)"); sg.addColorStop(1, "rgba(110,108,102,0)");
    g.fillStyle = sg; g.fillRect(-25, -8, 19, 16);
    g.restore();
    g.fillStyle = "rgba(110,108,102,0.25)"; g.fillRect(-28.2, -5.4, 4.2, 10.8);   // the rear wing in the spray
    return (wetCv = cv);
  }
  // Dust and tyre rubber picked up over a race: on the floor edges, the lower sidepods, the wings, the rear.
  function dirtSprite() {
    if (dirtCv) return dirtCv;
    const [cv, g] = canvas(SW, SH, LS), r = rngOf(17);
    const speck = (x0, x1, y0, y1, n, col) => { g.fillStyle = col; for (let i = 0; i < n; i++) { g.beginPath(); g.arc(x0 + r() * (x1 - x0), y0 + r() * (y1 - y0), 0.08 + r() * 0.16, 0, 7); g.fill(); } };
    for (const s of [-1, 1]) {
      speck(-14, 2, s * 4.6, s * 7.5, 120, "rgba(70,62,52,0.55)");     // lower sidepods and floor edge
      speck(-24, -15, s * 1.2, s * 3, 50, "rgba(40,38,36,0.6)");        // rubber marbles behind the front tyres... on the gearbox
    }
    speck(21.5, 28, -9.6, 9.6, 140, "rgba(70,62,52,0.5)");              // front wing
    speck(-28.2, -22.6, -5.3, 5.3, 60, "rgba(55,50,44,0.55)");          // rear wing
    g.save(); body(g); g.clip(); const dg = g.createLinearGradient(0, -6.5, 0, 6.5); dg.addColorStop(0, "rgba(90,80,66,0.35)"); dg.addColorStop(0.2, "rgba(90,80,66,0)"); dg.addColorStop(0.8, "rgba(90,80,66,0)"); dg.addColorStop(1, "rgba(90,80,66,0.35)");
    g.fillStyle = dg; g.fillRect(-25, -7, 53, 14); g.restore();
    return (dirtCv = cv);
  }

  // ---------------------------------------------------------------- the body sprite (per livery, number, damage)
  function bodySprite(L, num, wingStep, wingSide) {
    const key = [L.paint, L.paint2, L.pattern, L.helmet || "", num, wingStep, wingStep ? wingSide : 0].join("|");
    let cv = cache.get(key);
    if (cv) return cv;
    if (cache.size > 120) cache.clear();
    let g; [cv, g] = canvas(SW, SH, SS); stats.built++;
    const P = L.paint, P2 = L.paint2, A = L.accent, CB = "#16171a";

    // --- front wing: four elements (main plane in carbon, the flaps in team colours), endplates, damage
    const lostL = wingStep > 0 ? wingSide : 0;
    g.save();
    if (wingStep === 1) { g.beginPath(); g.rect(-40, -20, 80, 40); g.moveTo(29, wingSide * 6.6); g.lineTo(29, wingSide * 12); g.lineTo(20, wingSide * 12); g.lineTo(20, wingSide * 8.2); g.lineTo(22.6, wingSide * 7.3); g.lineTo(25, wingSide * 7.9); g.closePath(); g.clip("evenodd"); }
    if (wingStep >= 2) { g.beginPath(); g.rect(-40, -20, 80, 40); g.moveTo(29, wingSide * 2.6); g.lineTo(29, wingSide * 12); g.lineTo(20, wingSide * 12); g.lineTo(20.6, wingSide * 5.8); g.lineTo(23.8, wingSide * 4.4); g.closePath(); g.clip("evenodd"); }
    wingEl(g, 28, 1.3, 9.5, 1.2); carbon(g, CB);
    wingEl(g, 26.3, 1.1, 9.4, 1.6); carbon(g, "#1b1c20");
    wingEl(g, 24.6, 1.2, 9.2, 2.0); g.fillStyle = P; g.fill();
    wingEl(g, 23.2, 1.0, 8.8, 2.4); g.fillStyle = P2; g.fill();
    g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 0.14; for (const [x, s] of [[26.1, 1.6], [24.6, 2], [23.2, 2.4]]) { g.beginPath(); g.moveTo(x - s, -9.3); g.quadraticCurveTo(x + s, 0, x - s, 9.3); g.stroke(); }
    for (const s of [-1, 1]) {
      if (s === lostL) continue;
      g.save(); g.beginPath(); g.moveTo(28.4, s * 9.9); g.lineTo(21.4, s * 9.9); g.quadraticCurveTo(20.6, s * 9.6, 20.8, s * 9.1); g.lineTo(28.4, s * 9.3); g.closePath(); carbon(g, CB); g.restore();
      g.fillStyle = A; g.fillRect(22.5, s * 9.62 - 0.1, 4.6, 0.2);
    }
    g.restore();
    if (wingStep >= 2) {   // a snapped flap hanging off, raw carbon at the break
      g.save(); g.translate(22.4, wingSide * 4.6); g.rotate(-wingSide * 0.55);
      g.fillStyle = P; g.fillRect(-0.6, wingSide > 0 ? 0 : -3.6, 1.2, 3.6); g.fillStyle = CB; g.fillRect(-0.6, wingSide > 0 ? 3.2 : -3.6, 1.2, 0.4); g.restore();
      g.strokeStyle = "#c9ccd2"; g.lineWidth = 0.14; g.beginPath(); g.moveTo(23.8, wingSide * 4.4); g.lineTo(24.4, wingSide * 4.9); g.lineTo(23.2, wingSide * 5.3); g.stroke();
    }

    // --- rear wing: pylon, main plane (the flap is drawn live)
    g.beginPath(); g.rect(-24.4, -0.7, 2.6, 1.4); carbon(g, CB);
    g.beginPath(); g.rect(-26.1, -5, 1.9, 10); g.fillStyle = P2; g.fill();
    const mg = g.createLinearGradient(-26.1, 0, -24.2, 0); mg.addColorStop(0, "rgba(0,0,0,0.35)"); mg.addColorStop(0.7, "rgba(255,255,255,0.14)"); mg.addColorStop(1, "rgba(0,0,0,0.3)");
    g.fillStyle = mg; g.fillRect(-26.1, -5, 1.9, 10);

    // --- bodywork in team paint
    body(g); g.fillStyle = P; g.fill();
    g.save(); body(g); g.clip();
    // bare carbon: the lower rear of the sidepods (the undercut) and the gearbox cover sides
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(-3, s * 4.9); g.quadraticCurveTo(-10, s * 4.4, -16, s * 2.6); g.lineTo(-16, s * 7); g.lineTo(-3, s * 7); g.closePath(); carbon(g, CB); }
    g.beginPath(); g.rect(-25, -3, 5.6, 6); carbon(g, CB);
    // the livery pattern in the second colour
    g.fillStyle = P2;
    if (L.pattern === "stripes") {
      g.fillRect(-21, -1.9, 49, 0.9); g.fillRect(-21, 1.0, 49, 0.9);
      g.fillStyle = A; g.fillRect(-21, -0.75, 49, 0.18); g.fillRect(-21, 0.57, 49, 0.18);
    } else if (L.pattern === "sweep") {
      for (const s of [-1, 1]) { g.beginPath(); g.moveTo(28, s * 0.3); g.bezierCurveTo(15, s * 0.6, 7, s * 3, -1, s * 6.6); g.lineTo(-8, s * 6.6); g.bezierCurveTo(-1, s * 3.4, 7, s * 1.7, 28, s * 1.4); g.closePath(); g.fill(); }
      g.strokeStyle = A; g.lineWidth = 0.22; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(28, s * 1.55); g.bezierCurveTo(7, s * 1.9, -1, s * 3.7, -8.4, s * 6.8); g.stroke(); }
    } else if (L.pattern === "split") {
      g.beginPath(); g.moveTo(-26, -8); g.lineTo(-1, -8); g.lineTo(5.5, 0); g.lineTo(-1, 8); g.lineTo(-26, 8); g.closePath(); g.fill();
      g.strokeStyle = A; g.lineWidth = 0.3; g.beginPath(); g.moveTo(-0.6, -8); g.lineTo(6, 0); g.lineTo(-0.6, 8); g.stroke();
    } else {   // arrow: a chevron down the nose, a band over the engine cover, blades along the sidepods
      g.beginPath(); g.moveTo(28, 0); g.lineTo(15, -2.4); g.lineTo(15, -0.9); g.lineTo(24, 0); g.lineTo(15, 0.9); g.lineTo(15, 2.4); g.closePath(); g.fill();
      g.fillRect(-22, -1.2, 17, 2.4); for (const s of [-1, 1]) { g.beginPath(); g.moveTo(-5, s * 1.3); g.lineTo(0.4, s * 6.4); g.lineTo(-2.4, s * 6.4); g.lineTo(-8, s * 1.3); g.closePath(); g.fill(); }
      g.fillStyle = A; g.fillRect(-22, -0.12, 17, 0.24);
    }
    // secondary detail: an accent pinstripe along each sidepod shoulder, a soft fade of the team colour at the rear
    g.strokeStyle = A; g.globalAlpha = 0.85; g.lineWidth = 0.16;
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(1.4, s * 5.6); g.quadraticCurveTo(-6, s * 6.1, -13, s * 4.1); g.stroke(); }
    g.globalAlpha = 1;
    const tg = g.createLinearGradient(-25, 0, -15, 0); tg.addColorStop(0, shade(P2, 0.7)); tg.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = tg; g.globalAlpha = 0.5; g.fillRect(-25, -4, 10, 8); g.globalAlpha = 1;
    // neutral volume shading: the nose/tub and engine cover round across, the sidepods as their own volumes
    const cyl = (yc, r, edge, hi) => { const lg = g.createLinearGradient(0, yc - r, 0, yc + r); lg.addColorStop(0, `rgba(0,0,0,${edge})`); lg.addColorStop(0.3, "rgba(0,0,0,0.04)"); lg.addColorStop(0.5, `rgba(255,255,255,${hi})`); lg.addColorStop(0.7, "rgba(0,0,0,0.04)"); lg.addColorStop(1, `rgba(0,0,0,${edge})`); return lg; };
    g.fillStyle = cyl(0, 3.3, 0.38, 0.08); g.fillRect(3, -3.3, 26, 6.6);
    for (const s of [-1, 1]) { g.fillStyle = cyl(s * 4.5, 2.2, 0.32, 0.06); g.fillRect(-16, s * 4.5 - 2.2, 18, 4.4); }
    // occlusion in the groove where the sidepods meet the tub, and ahead of the sidepods
    g.strokeStyle = "rgba(0,0,0,0.32)"; g.lineWidth = 0.4; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(1.2, s * 2.9); g.quadraticCurveTo(-6, s * 2.6, -15, s * 2.3); g.stroke(); }
    // cooling louvres on the sidepod tops
    g.fillStyle = "rgba(5,5,7,0.7)"; for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { g.save(); g.translate(-6 - i * 1.05, s * 4.3); g.rotate(s * 0.3); g.fillRect(-0.16, -0.85, 0.32, 1.7); g.restore(); }
    g.restore();
    // sidepod inlets: dark mouths under a lit lip
    for (const s of [-1, 1]) {
      g.fillStyle = "#050607"; g.beginPath(); g.moveTo(1.9, s * 3.4); g.quadraticCurveTo(2.2, s * 5.5, 1.0, s * 6.2); g.lineTo(0.2, s * 6.0); g.quadraticCurveTo(1.0, s * 5.0, 0.8, s * 3.5); g.closePath(); g.fill();
      g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 0.16; g.beginPath(); g.moveTo(2.0, s * 3.4); g.quadraticCurveTo(2.3, s * 5.5, 1.1, s * 6.3); g.stroke();
    }
    // engine cover: a raised spine from the airbox back with the fin
    const sp = g.createLinearGradient(0, -1.9, 0, 1.9); sp.addColorStop(0, shade(P, 0.6)); sp.addColorStop(0.45, shade(P, 1.12)); sp.addColorStop(1, shade(P, 0.58));
    g.fillStyle = sp; g.beginPath(); g.moveTo(-1.4, -1.9); g.quadraticCurveTo(-12, -1.6, -23.4, -0.6); g.lineTo(-23.4, 0.6); g.quadraticCurveTo(-12, 1.6, -1.4, 1.9); g.closePath(); g.fill();
    if (L.pattern === "stripes" || L.pattern === "arrow") { g.fillStyle = P2; g.globalAlpha = 0.9; g.fillRect(-22, -0.65, 18, 1.3); g.globalAlpha = 1; }
    g.fillStyle = shade(P2, 0.75); g.fillRect(-22.4, -0.17, 15, 0.34); g.fillStyle = "rgba(255,255,255,0.5)"; g.fillRect(-22.4, -0.17, 15, 0.1);
    // airbox over the roll hoop, the onboard camera
    g.fillStyle = shade(P, 0.85); g.beginPath(); g.ellipse(-0.6, 0, 2.1, 1.9, 0, 0, 7); g.fill();
    g.fillStyle = "#040506"; g.beginPath(); g.ellipse(0.1, 0, 1.0, 1.3, 0, 0, 7); g.fill();
    g.fillStyle = "#0e0f12"; rr(g, -2.6, -0.55, 1.1, 1.1, 0.25); g.fill(); g.fillStyle = "#e9c84a"; g.fillRect(-2.5, -0.15, 0.9, 0.3);
    // cockpit: the opening, padded surround, steering wheel glimpse, then the driver
    g.fillStyle = "#070708"; g.beginPath(); g.ellipse(3.8, 0, 3.4, 2.1, 0, 0, 7); g.fill();
    g.fillStyle = "#24262b"; for (const s of [-1, 1]) { rr(g, 0.8, s * 1.55 - 0.5, 2.6, 1.0, 0.35); g.fill(); }
    g.fillStyle = "#1a1b1f"; rr(g, 5.6, -0.9, 0.6, 1.8, 0.2); g.fill();
    const hb = L.helmet && hexOk(L.helmet) ? L.helmet : lum(P) > 0.6 ? P2 : "#f0f0ee";
    const hg = g.createRadialGradient(2.6, -0.5, 0.2, 2.9, 0, 1.6); hg.addColorStop(0, shade(hb, 1.25)); hg.addColorStop(0.65, hb); hg.addColorStop(1, shade(hb, 0.5));
    g.fillStyle = hg; g.beginPath(); g.arc(2.9, 0, 1.55, 0, 7); g.fill();
    g.save(); g.beginPath(); g.arc(2.9, 0, 1.55, 0, 7); g.clip();
    g.fillStyle = P; g.fillRect(1, -0.5, 4, 1.0); g.fillStyle = A; g.fillRect(1, -0.66, 4, 0.14); g.fillRect(1, 0.52, 4, 0.14);
    g.fillStyle = P2; g.beginPath(); g.arc(1.3, 0, 0.55, 0, 7); g.fill();
    g.restore();
    g.strokeStyle = "rgba(0,0,0,0.55)"; g.lineWidth = 0.12; g.beginPath(); g.arc(2.9, 0, 1.55, 0, 7); g.stroke();
    const vg = g.createLinearGradient(3.8, -1, 4.4, 1); vg.addColorStop(0, "#2a3a55"); vg.addColorStop(0.5, "#05070c"); vg.addColorStop(1, "#1a2436");
    g.fillStyle = vg; g.beginPath(); g.ellipse(4.0, 0, 0.5, 1.2, 0, 0, 7); g.fill();
    // head-protection bar: a titanium hoop in dark paint over the cockpit on a single front pillar
    g.lineCap = "round"; g.strokeStyle = "#0d0e10"; g.lineWidth = 0.95;
    g.beginPath(); g.moveTo(0.4, -2.55); g.bezierCurveTo(3.8, -3.15, 6.6, -2.2, 6.75, 0); g.bezierCurveTo(6.6, 2.2, 3.8, 3.15, 0.4, 2.55); g.stroke();
    g.beginPath(); g.moveTo(6.75, 0); g.lineTo(8.6, 0); g.stroke();
    g.strokeStyle = "#2c2e33"; g.lineWidth = 0.5;
    g.beginPath(); g.moveTo(0.4, -2.55); g.bezierCurveTo(3.8, -3.15, 6.6, -2.2, 6.75, 0); g.bezierCurveTo(6.6, 2.2, 3.8, 3.15, 0.4, 2.55); g.stroke();
    g.lineCap = "butt";
    // mirrors on stalks
    for (const s of [-1, 1]) { g.strokeStyle = CB; g.lineWidth = 0.28; g.beginPath(); g.moveTo(5.4, s * 2.9); g.lineTo(5.8, s * 5.0); g.stroke();
      g.fillStyle = P; g.beginPath(); g.ellipse(5.9, s * 5.3, 0.45, 0.8, 0, 0, 7); g.fill(); g.fillStyle = "rgba(10,14,22,0.9)"; g.beginPath(); g.ellipse(5.75, s * 5.3, 0.2, 0.55, 0, 0, 7); g.fill(); }
    // nose tip and the sponsor-free number panel
    g.fillStyle = shade(P2, 0.95); g.beginPath(); g.moveTo(27.6, 0); g.quadraticCurveTo(27.2, -0.7, 25.8, -0.95); g.lineTo(25.8, 0.95); g.quadraticCurveTo(27.2, 0.7, 27.6, 0); g.fill();
    const n = String(num == null ? "" : num).slice(0, 2).trim();
    if (n) {
      g.fillStyle = "#f4f3ee"; rr(g, 17.4, -1.35, 3.6, 2.7, 0.5); g.fill(); g.strokeStyle = A === "#f4f4f2" ? shade(P, 0.6) : A; g.lineWidth = 0.14; g.stroke();
      g.save(); g.translate(19.2, 0); g.rotate(Math.PI / 2); g.font = '700 2.6px "Rajdhani", system-ui, sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = "#111318"; g.fillText(n, 0, 0.18); g.restore();
    }
    // definition: a dark outer edge and a fine clear-coat line just inside it
    body(g); g.strokeStyle = "rgba(6,6,8,0.8)"; g.lineWidth = 0.32; g.stroke();
    g.save(); body(g); g.clip(); g.strokeStyle = "rgba(255,255,255,0.18)"; g.lineWidth = 0.3; body(g); g.stroke(); g.restore();
    // rear-wing endplates stand above everything, with team-colour panels
    for (const s of [-1, 1]) { g.save(); g.beginPath(); g.rect(-28.3, s * 5.25 - 0.32, 5.7, 0.64); carbon(g, CB); g.restore(); g.fillStyle = P; g.fillRect(-27.8, s * 5.25 - 0.16, 4.2, 0.32); g.fillStyle = A; g.fillRect(-27.8, s * 5.25 - 0.04, 1.6, 0.08); }
    cache.set(key, cv);
    return cv;
  }

  // ---------------------------------------------------------------- wheels
  // rubber with rounded shoulders, the compound band on both sidewalls (wider on the outside, where the TV camera
  // sees it), grooves on inters and wets, the wheel cover on the outboard face; blur 1 smears the sidewall marks and
  // spokes, blur 2 turns them into a steady disc
  function paintWheel(g, l, w, ph, comp, q, out, blur) {
    const col = TYRE[comp] || TYRE.medium;
    rr(g, -l / 2, -w / 2, l, w, 1.25); g.fillStyle = "#101113"; g.fill();
    g.save(); rr(g, -l / 2, -w / 2, l, w, 1.25); g.clip();
    const cg = g.createLinearGradient(0, -w / 2, 0, w / 2);   // shoulders roll away, the crown catches the light
    cg.addColorStop(0, "rgba(0,0,0,0.6)"); cg.addColorStop(0.22, "rgba(60,62,66,0.35)"); cg.addColorStop(0.5, "rgba(78,80,84,0.42)"); cg.addColorStop(0.78, "rgba(60,62,66,0.3)"); cg.addColorStop(1, "rgba(0,0,0,0.65)");
    g.fillStyle = cg; g.fillRect(-l / 2, -w / 2, l, w);
    const eg = g.createLinearGradient(-l / 2, 0, l / 2, 0);   // the ends curve down out of sight
    eg.addColorStop(0, "rgba(0,0,0,0.6)"); eg.addColorStop(0.2, "rgba(0,0,0,0)"); eg.addColorStop(0.8, "rgba(0,0,0,0)"); eg.addColorStop(1, "rgba(0,0,0,0.6)");
    g.fillStyle = eg; g.fillRect(-l / 2, -w / 2, l, w);
    if (comp === "inter" || comp === "wet") {
      const step = comp === "wet" ? 1.1 : 1.5;
      if (blur < 2) { g.fillStyle = `rgba(0,0,0,${blur ? 0.35 : 0.75})`; for (let k = -l / 2 + (ph % 1) * step; k < l / 2; k += step) { g.save(); g.translate(k, 0); g.rotate(0.5); g.fillRect(-0.12, -w * 0.4, blur ? 0.5 : 0.24, w * 0.35); g.restore(); g.save(); g.translate(k, 0); g.rotate(-0.5); g.fillRect(-0.12, w * 0.05, blur ? 0.5 : 0.24, w * 0.35); g.restore(); } }
      else { g.fillStyle = "rgba(0,0,0,0.25)"; g.fillRect(-l / 2, -w * 0.35, l, w * 0.7); }
    }
    g.restore();
    // compound bands
    const bo = 0.46, bi = 0.26, yo = out > 0 ? w / 2 - 0.08 - bo : -w / 2 + 0.08, yi = out > 0 ? -w / 2 + 0.1 : w / 2 - 0.1 - bi;
    g.fillStyle = col; g.fillRect(-l / 2 + 1.3, yo, l - 2.6, bo); g.globalAlpha = 0.7; g.fillRect(-l / 2 + 1.4, yi, l - 2.8, bi); g.globalAlpha = 1;
    if (q) {   // sidewall lettering going round with the wheel (smeared at speed)
      if (blur < 2) { g.fillStyle = blur ? "rgba(12,12,14,0.35)" : "rgba(12,12,14,0.85)"; for (let k = -l / 2 + 1.3 + (ph % 1) * 1.6; k < l / 2 - 1.5; k += 1.6) g.fillRect(k, yo, blur ? 1.2 : 0.4, bo); }
      else { g.fillStyle = "rgba(12,12,14,0.2)"; g.fillRect(-l / 2 + 1.3, yo, l - 2.6, bo); }
    }
    // wheel cover / rim on the outboard face
    const ry = out > 0 ? w / 2 : -w / 2 - 0.5, rl = l * 0.56;
    g.fillStyle = "#1c1d21"; rr(g, -rl / 2, ry, rl, 0.5, 0.2); g.fill();
    if (blur < 2) { g.fillStyle = blur ? "rgba(150,155,165,0.35)" : "rgba(170,176,186,0.7)"; for (let k = -rl / 2 + 0.3 + (ph % 1) * 0.9; k < rl / 2 - 0.2; k += 0.9) g.fillRect(k, ry + 0.1, blur ? 0.6 : 0.16, 0.3); }
    else { const rg = g.createLinearGradient(-rl / 2, 0, rl / 2, 0); rg.addColorStop(0, "rgba(120,125,135,0.2)"); rg.addColorStop(0.5, "rgba(190,195,205,0.45)"); rg.addColorStop(1, "rgba(120,125,135,0.2)"); g.fillStyle = rg; g.fillRect(-rl / 2, ry + 0.1, rl, 0.3); }
  }
  const PH = [6, 3, 1];
  function wheelSprite(l, w, ph, comp, q, out, blur) {
    const n = PH[blur], step = Math.floor((((ph % 1) + 1) % 1) * n) % n, key = comp + l + out + (q ? 1 : 0) + blur + "|" + step;
    let cv = wheels.get(key);
    if (cv) return cv;
    let g; [cv, g] = canvas(l + 1, w + 2, SS);
    paintWheel(g, l, w, step / n, comp, q, out, blur);
    wheels.set(key, cv); return cv;
  }
  function wheel(ctx, x, y, l, w, steer, ph, comp, q, out, blur) {
    const cv = wheelSprite(l, w, ph, comp, q, out, blur), dw = cv.width / SS, dh = cv.height / SS;
    if (!steer) { ctx.drawImage(cv, x - dw / 2, y - dh / 2, dw, dh); return; }
    ctx.save(); ctx.translate(x, y); ctx.rotate(steer); ctx.drawImage(cv, -dw / 2, -dh / 2, dw, dh); ctx.restore();
  }

  // ---------------------------------------------------------------- drawing one car
  function drawCar(ctx, c, o = {}, h = {}) {
    doc = doc || root.document;
    if (!doc || !ctx) return;
    const G = h.G, race = G && G.race, q = G && G.q ? G.q : { level: 1, glow: true }, f = c.f || {};
    const Lk = c.look || {}, L = liveryOf(Lk.paint || c.color, Lk.paint2, Lk.pattern || Lk.livery);
    L.helmet = Lk.helmet;
    const wing = clamp(+f.wing || 0, 0, 1), wingStep = wing > 0.6 ? 2 : wing > 0.2 ? 1 : 0, wingSide = hash(c.id || c.code || L.paint) % 2 ? 1 : -1;
    const num = Lk.number && String(Lk.number).trim() ? Lk.number : c.num;
    const B = bodySprite(L, num, wingStep, wingSide), U = underSprite(), S = shadowSprite();
    const tod = race && SUN[race.tod] ? race.tod : "day", sun = SUN[tod], t = race ? race.simT || 0 : 0, ph = c.wheelPh || 0, detail = q.level > 0;
    const comp = TYRE[f.tyre] ? f.tyre : Lk.tyre && TYRE[Lk.tyre] ? Lk.tyre : "medium";
    const ang = c.a || 0, ca = Math.cos(ang), sa = Math.sin(ang), spd = Math.abs(c.fwd || 0);
    const baseA = c.out ? 0.35 : o.ghost ? 0.4 : 1;
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(ang);
    // cast shadow, offset away from the sun in world space (so it turns round the car as the car turns)
    const k = 4.2, ox = sun[0] * k, oy = sun[1] * k, lx = ox * ca + oy * sa, ly = -ox * sa + oy * ca;
    ctx.globalAlpha = baseA * SHADOW[tod]; ctx.drawImage(S, lx - SHW / 2, ly - SHH / 2, SHW, SHH);
    ctx.globalAlpha = baseA;
    ctx.drawImage(U, -SW / 2, -SH / 2, SW, SH);
    const steer = clamp(c.steerIn || 0, -1, 1) * 0.36, blur = !detail || o.ghost ? 0 : spd > 380 ? 2 : spd > 160 ? 1 : 0;
    for (const s of [-1, 1]) {
      wheel(ctx, WH.rx, s * WH.ry, WH.rl, WH.rw, 0, ph, comp, detail, s, blur);
      wheel(ctx, WH.fx, s * WH.fy, WH.fl, WH.fw, steer, ph * 1.03, comp, detail, s, blur);
    }
    // brake discs glowing through the inner face of the wheels under heavy braking (fronts hotter)
    if (c.brakeOn && spd > 120 && !o.ghost) {
      const kb = clamp((spd - 120) / 380, 0.2, 1);
      ctx.fillStyle = `rgba(255,${120 + 60 * kb | 0},40,${0.55 + 0.4 * kb})`;
      for (const s of [-1, 1]) { ctx.fillRect(WH.fx - 1.1, s * (WH.fy - WH.fw / 2) - 0.3, 2.2, 0.6); ctx.fillRect(WH.rx - 0.9, s * (WH.ry - WH.rw / 2) - 0.28, 1.8, 0.56); }
      if (q.glow) { ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = baseA * 0.6 * kb; for (const s of [-1, 1]) ctx.drawImage(h.glowSprite("#ff7a2a"), WH.fx - 3, s * (WH.fy - WH.fw / 2) - 3, 6, 6); ctx.globalAlpha = baseA; ctx.globalCompositeOperation = "source-over"; }
    }
    // the body pitches under braking, squats on the throttle, rolls with the cornering load
    const sway = clamp((c.latAcc || 0) * 0.02, -0.5, 0.5), pitch = c.brakeOn ? 0.35 : c.thr ? -0.15 : 0;
    ctx.translate(pitch, sway);
    ctx.drawImage(B, -SW / 2, -SH / 2, SW, SH);
    // the light: from the side opposite the shadows, in the car's own frame, stepped in 32 angles
    if (detail) {
      const la = Math.atan2(-sun[1], -sun[0]) - ang, bucket = ((Math.round(la / (Math.PI * 2) * 32) % 32) + 32) % 32;
      ctx.globalAlpha = baseA * LIGHT[tod]; ctx.drawImage(lightSprite(bucket), -SW / 2, -SH / 2, SW, SH);
    }
    // weather on the car: rain sheen and spray grime, and dust and rubber building up over the race
    const wet = race ? race.wetness || 0 : c.wet ? 0.8 : 0;
    if (wet > 0.05 && detail) { ctx.globalAlpha = baseA * clamp(wet, 0, 1); ctx.drawImage(wetSprite(), -SW / 2, -SH / 2, SW, SH); }
    const dirt = c.dirt != null ? clamp(+c.dirt, 0, 1) : clamp(((c.laps || 0) + t / 240) / 14, 0, 0.5);
    if (dirt > 0.04 && q.level > 1) { ctx.globalAlpha = baseA * dirt; ctx.drawImage(dirtSprite(), -SW / 2, -SH / 2, SW, SH); }
    ctx.globalAlpha = baseA;
    // rear-wing flap: closed it overlaps the main plane; open (overtake boost) it stands up and shows the slot
    const open = c.f ? !!f.boostOn : !!c.boost;
    if (open) {
      ctx.fillStyle = "rgba(4,4,6,0.9)"; ctx.fillRect(-27.0, -5, 0.9, 10);
      ctx.fillStyle = shade(L.paint, 0.75); ctx.fillRect(-27.9, -5, 0.9, 10);
      ctx.fillStyle = "rgba(255,255,255,0.7)"; ctx.fillRect(-27.9, -5, 0.2, 10);
      if (detail) { ctx.fillStyle = "#62e0ff"; ctx.fillRect(-27.9, -0.4, 0.9, 0.8); }
    } else {
      ctx.fillStyle = L.paint; ctx.fillRect(-27.9, -5, 1.9, 10);
      ctx.fillStyle = "rgba(255,255,255,0.22)"; ctx.fillRect(-26.3, -5, 0.3, 10); ctx.fillStyle = "rgba(0,0,0,0.4)"; ctx.fillRect(-27.9, -5, 0.3, 10);
    }
    // ERS deploy: an electric glow from the central exhaust
    if (f.deploying && !o.ghost) {
      ctx.fillStyle = "rgba(140,230,255,0.9)"; ctx.beginPath(); ctx.ellipse(-25, 0, 0.8, 0.6, 0, 0, 7); ctx.fill();
      if (q.glow) { ctx.globalCompositeOperation = "lighter"; ctx.drawImage(h.glowSprite("#5ad2ffaa"), -30, -3.5, 7, 7); ctx.globalCompositeOperation = "source-over"; }
    }
    // the rain light: flashing in the wet, steady at night; brighter under braking
    const blink = (t * 4 | 0) % 2 === 0, lit = (wet > 0.3 && blink) || o.lights;
    ctx.fillStyle = "#16171a"; ctx.fillRect(-28.9, -0.75, 1.0, 1.5);
    ctx.fillStyle = lit ? "#ff3030" : c.brakeOn ? "#c62626" : "#5a1212"; ctx.fillRect(-28.8, -0.55, 0.7, 1.1);
    if (lit && q.glow && !o.ghost) { ctx.globalCompositeOperation = "lighter"; ctx.drawImage(h.glowSprite("#ff2a2a88"), -33.5, -4.5, 9, 9); ctx.globalCompositeOperation = "source-over"; }
    if (o.lights) { ctx.fillStyle = "#ff3a3a"; for (const s of [-1, 1]) ctx.fillRect(-28.2, s * 5.25 - 0.22, 0.44, 0.44); }
    if ((c.dmg || 0) > 0.1) damage(ctx, c);
    ctx.restore();
  }

  function damage(ctx, c) {
    const r = rngOf(hash(c.id || c.code || "x")), d = c.dmg;
    ctx.save(); body(ctx); ctx.clip();
    ctx.strokeStyle = "rgba(235,235,235,0.6)"; ctx.lineWidth = 0.2;
    for (let i = 0; i < Math.round(d * 10); i++) { const x = -16 + r() * 36, sd = r() > 0.5 ? 1 : -1, y = sd * (1.5 + r() * 4.5); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 1.2 + r() * 2.4, y + (r() - 0.5) * 0.9); ctx.stroke(); }
    if (d > 0.35) for (let i = 0; i < Math.round((d - 0.25) * 5); i++) {   // cracked carbon showing through the paint
      const x = -12 + r() * 14, y = (r() > 0.5 ? 1 : -1) * (3.5 + r() * 2.4);
      ctx.fillStyle = "rgba(14,14,16,0.75)"; ctx.beginPath(); ctx.ellipse(x, y, 1.3, 0.8, r(), 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.3)"; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.ellipse(x - 0.2, y - 0.2, 1.3, 0.8, r(), 3.6, 5.6); ctx.stroke();
    }
    ctx.restore();
  }

  const api = { drawCar, liveryOf, TYRE, PATTERNS, WH, DIM, SUN, stats, cacheSize: () => cache.size, wheelCacheSize: () => wheels.size, lightCacheSize: () => lights.size,
    clearCache: () => { cache.clear(); wheels.clear(); lights.clear(); under = shadowCv = wetCv = dirtCv = null; } };
  root.KerbsideFormulaArt = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
