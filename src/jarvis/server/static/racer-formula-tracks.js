"use strict";
// Grand Prix Series: the eight circuits of the open-wheel championship (see games/kerbside/FORMULA.md). Each one is an
// ordinary JarvisRacer track (closed Catmull-Rom control points, resampled by racer.js) plus a `gp` block: where it
// is, how many laps make a short / medium / long race, where the pit lane, boxes, sectors and overtake-boost zones
// sit (as lap fractions from the start/finish line), its numbered and named corners, its character and its chance of
// rain. All names and places are invented. Plain data: the tests load it in Node.
//
// The circuits are full size (1 unit ≈ 10 cm, so a 5 km lap is about 50,000 units) and are drawn the way a circuit
// designer would: a closed polygon of straights whose vertices are rounded off with true arcs.
//   [x, y, radius, name]   a vertex; radius 0 = a point on a straight (the first vertex is the start/finish line)
// A name numbers the corner (Turn 1, 2, …); "+" continues the previous corner (a double apex: one number, two arcs);
// a radius with no name is an unnumbered kink. Esses, chicanes and tightening corners are vertices close together.
(function (root) {
  const R = typeof module !== "undefined" && module.exports ? require("./racer.js") : root.JarvisRacer;
  if (!R) return;
  const STEP = 200;   // control points every ≤200 units: an evenly spaced spline follows the arcs exactly

  // Polygon with filleted vertices → evenly spaced control points along the straights and arcs, and the lap
  // fraction of each corner's apex. Reports fillets that don't fit their straights (`bad`).
  function build(def) {
    const V = def.pts, n = V.length, pts = [], arcs = [], bad = [];
    const unit = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); return [dx / l, dy / l, l]; };
    const geo = V.map((v, i) => {
      const p = V[(i - 1 + n) % n], q = V[(i + 1) % n], [ax, ay, la] = unit(p, v), [bx, by, lb] = unit(v, q);
      const cross = ax * by - ay * bx, th = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))), r = v[2] || 0;
      const T = r && th > 1e-6 ? r * Math.tan(th / 2) : 0;
      return { v, ax, ay, bx, by, la, lb, th, d: cross >= 0 ? 1 : -1, r, T };
    });
    geo.forEach((g, i) => { const h = geo[(i + 1) % n]; if (g.T + h.T > g.lb + 1e-6) bad.push(i); });
    let s = 0, x = V[0][0], y = V[0][1];
    pts.push([x, y]);
    // a point too close to the last one would kink the spline: keep them at least 30 units apart
    const put = (px, py) => { const l = pts[pts.length - 1]; if (Math.hypot(px - l[0], py - l[1]) >= 30) pts.push([px, py]); };
    const lineTo = (tx, ty) => { const L = Math.hypot(tx - x, ty - y), k = Math.ceil(L / STEP); if (L < 1) return;
      for (let j = 1; j <= k; j++) put(x + (tx - x) * j / k, y + (ty - y) * j / k); s += L; x = tx; y = ty; };
    for (let m = 1; m <= n; m++) {
      const g = geo[m % n], [vx, vy] = g.v;
      if (!g.T) { lineTo(vx, vy); continue; }
      lineTo(vx - g.ax * g.T, vy - g.ay * g.T);
      // centre of the arc: to the inside of the turn
      const cx = x - g.ay * g.r * g.d, cy = y + g.ax * g.r * g.d, a0 = Math.atan2(y - cy, x - cx), L = g.r * g.th;
      const k = Math.max(1, Math.ceil(L / Math.min(STEP, g.r * 0.35))), s0 = s;
      for (let j = 1; j <= k; j++) { const a = a0 + g.d * g.th * j / k; put(cx + Math.cos(a) * g.r, cy + Math.sin(a) * g.r); }
      x = vx + g.bx * g.T; y = vy + g.by * g.T; s += L;
      arcs.push({ name: g.v[3], s0, s1: s, deg: Math.round(g.th / Math.PI * 180) * g.d, r: g.r });
    }
    const last = pts[pts.length - 1];
    if (Math.hypot(last[0] - pts[0][0], last[1] - pts[0][1]) < 60) pts.pop();
    // a corner's apex: halfway through its arcs (for a double apex, halfway along the two arcs, not the straight between)
    const corners = [];
    for (const a of arcs) {
      if (!a.name) continue;
      if (a.name === "+" && corners.length) corners[corners.length - 1].arcs.push(a);
      else corners.push({ n: corners.length + 1, name: a.name, arcs: [a] });
    }
    const apex = (c) => { let h = c.arcs.reduce((m, a) => m + a.s1 - a.s0, 0) / 2;
      for (const a of c.arcs) { if (h <= a.s1 - a.s0) return a.s0 + h; h -= a.s1 - a.s0; } return c.arcs[0].s0; };
    return { ctrl: pts.map(([px, py]) => [Math.round(px), Math.round(py)]), length: s, bad, arcs,
      corners: corners.map((c) => ({ n: c.n, name: c.name, at: +(apex(c) / s).toFixed(4) })) };
  }

  const CIRCUITS = {
    "gp-1": { name: "Solvarra Park Circuit", decor: "park",
      blurb: "Season opener in the parkland: flat-out sweepers, a long back straight and nowhere to hide a slow car.",
      pts: [[4070, 400, 0], [8170, 400, 1500, "Abbotsmere"], [9570, 1810, 900, "Linden"],
        [10980, 2240, 800, "Linden"], [11300, 3900, 200, "Kingsway Chicane"], [11050, 4200, 200, "Kingsway Chicane"],
        [11080, 8190, 180, "Bastion"], [10330, 8300, 180, "+"], [10110, 5920, 700, "Oakmoor"],
        [8390, 5700, 600, "Heron"], [8170, 3540, 500, "Spinney"], [6010, 3320, 800, "Chapel"],
        [5580, 5490, 1300, "Kestrel"], [7090, 8080, 1100, "The Long Bank"], [1910, 7760, 350, "Cartwright's"],
        [1480, 6460, 350, "+"], [2020, 4080, 450, "Pavilion"], [4390, 3750, 500, "Lakeside"],
        [4610, 1920, 600, "Boathouse"], [3100, 1810, 200, "Founders'"], [2770, 2080, 200, "Founders'"],
        [400, 2080, 450, "Mere"], [400, 400, 500, "Clocktower"]],
      gp: { place: "Solvarra, Aldmark", character: "fast", rain: 0.2, laps: { short: 3, medium: 7, long: 13 },
        pitSide: 1, pitIn: 0.945, pitOut: 0.042, boxes: 0.994, sectors: [0.33, 0.666],
        boost: [{ detect: 0.971, from: 0.007, to: 0.064 }, { detect: 0.172, from: 0.208, to: 0.269 }, { detect: 0.55, from: 0.586, to: 0.627 }] } },
    "gp-2": { name: "Port Celandre Street Circuit", decor: "water",
      blurb: "Right-angle corners round the old harbour blocks; brake late, kiss the kerbs and keep it off the quay.",
      pts: [[3072, 7867, 0], [6277, 7867, 3000], [9270, 8300, 3000, "Promenade"], [11193, 7975, 200, "Quayside"],
        [11300, 4945, 1800, "The Tunnel"], [10445, 2781, 1800, "+"], [10552, 616, 180, "Marina"],
        [9911, 400, 180, "+"], [8415, 2132, 250, "Casino"], [6919, 2240, 180, "Chandler's"],
        [7025, 6244, 200, "Customs"], [4781, 6460, 200, "Old Exchange"], [4461, 616, 200, "Cathedral"],
        [2858, 508, 250, "Lantern"], [2110, 1915, 200, "Castle"], [2110, 3105, 160, "Castle"],
        [1041, 3105, 160, "Castle"], [1041, 4729, 200, "Fishmarket"], [1469, 5162, 200, "Fishmarket"],
        [1469, 6352, 250, "Arsenal"], [400, 6352, 220, "Rope Walk"], [400, 7867, 300, "Lighthouse"]],
      gp: { place: "Port Celandre, Meridonia", character: "street", rain: 0.3, laps: { short: 3, medium: 7, long: 12 },
        pitSide: -1, pitIn: 0.956, pitOut: 0.044, boxes: 0, sectors: [0.333, 0.665],
        boost: [{ detect: 0.971, from: 0.007, to: 0.163 }, { detect: 0.413, from: 0.449, to: 0.51 }, { detect: 0.548, from: 0.584, to: 0.685 }] } },
    "gp-3": { name: "Kestrow Ridge", decor: "rock",
      blurb: "Blind esses round the old quarry rim and a looping hairpin: a test of patience, braking and rhythm.",
      pts: [[6243, 8300, 0], [2086, 8300, 200, "Quarry Gate"], [1861, 6494, 500, "Ridgeback"],
        [512, 5817, 500, "Ridgeback"], [400, 4011, 600, "Ridgeback"], [737, 851, 1300, "Summit"],
        [1973, 400, 400, "+"], [5232, 851, 2200], [7255, 513, 400, "Lookout"], [8378, 1754, 220, "Corkscrew"],
        [9502, 1980, 220, "Corkscrew"], [11300, 2431, 800, "Tor"], [11300, 5140, 200, "Lime Kiln"],
        [7929, 4011, 500, "Hollow"], [6356, 4237, 500, "+"], [3659, 4463, 300, "Bowl"], [3434, 2657, 300, "Spur"],
        [2198, 2657, 250, "Wren"], [2198, 5027, 400, "Sett"], [6131, 6043, 1500], [9502, 6269, 600, "Foundry"],
        [11075, 7397, 500], [11300, 8300, 300, "Long Drop"]],
      gp: { place: "Kestrow, Highmarch", character: "technical", rain: 0.35, laps: { short: 3, medium: 6, long: 11 },
        pitSide: 1, pitIn: 0.952, pitOut: 0.037, boxes: 0.994, sectors: [0.333, 0.667],
        boost: [{ detect: 0.223, from: 0.259, to: 0.332 }, { detect: 0.518, from: 0.554, to: 0.607 }, { detect: 0.884, from: 0.92, to: 0.987 }] } },
    "gp-4": { name: "Lake Orvane Autodrome", decor: "water",
      blurb: "The longest straight on the calendar ends in a hairpin by the lake; the stadium twists back to the line.",
      pts: [[7631, 8300, 0], [2019, 8300, 250, "Lakeview"], [1371, 6381, 900, "Willow"], [400, 4801, 900, "Willow"],
        [508, 2770, 1500], [1155, 400, 600, "Reedbed"], [11300, 400, 200, "Orvane Hairpin"], [11300, 1077, 200, "+"],
        [9357, 1190, 450, "Ferry"], [9465, 2996, 400, "Pier"], [7631, 3447, 600, "Reeds"],
        [6551, 2319, 350, "Heron"], [4393, 2544, 400, "Boathouse"], [4393, 5027, 600, "Marsh"],
        [5796, 6156, 450, "Twin Oaks"], [6444, 6720, 450, "+"], [8710, 6720, 220, "Arena"],
        [8710, 7510, 220, "Arena"], [10868, 7510, 300, "Grandstand"], [10868, 8300, 300, "+"]],
      gp: { place: "Orvane, Taldrin", character: "mixed", rain: 0.25, laps: { short: 3, medium: 7, long: 13 },
        pitSide: 1, pitIn: 0.946, pitOut: 0.042, boxes: 0.994, sectors: [0.333, 0.672],
        boost: [{ detect: 0.971, from: 0.007, to: 0.102 }, { detect: 0.274, from: 0.31, to: 0.49 }] } },
    "gp-5": { name: "Ventara Flats", decor: "rock",
      blurb: "Dry lake bed, open horizon: the fastest lap of the year, with kinks taken flat if you dare.",
      pts: [[3470, 400, 0], [8340, 400, 4000, "Mirage"], [11090, 1270, 900, "Sirocco"], [11300, 3900, 200, "Dune"],
        [11050, 4200, 200, "Dune"], [10660, 7110, 1200, "Saltpan"], [8760, 8190, 1600],
        [4950, 8300, 160, "Dust Bowl"], [4740, 7540, 160, "+"], [7490, 6460, 900, "Caravan"],
        [7700, 4510, 220, "Scorpion"], [7380, 4190, 220, "Scorpion"], [7490, 2780, 600, "Oasis"],
        [4320, 2560, 1600, "Mesa"], [2620, 4300, 900, "Gully"], [2200, 7540, 300, "Tumbleweed"],
        [510, 7760, 350, "Cactus"], [400, 2780, 2500], [510, 400, 500, "Last Light"]],
      gp: { place: "Ventara, Sorrel Coast", character: "fast", rain: 0.05, laps: { short: 4, medium: 7, long: 13 },
        pitSide: 1, pitIn: 0.955, pitOut: 0.042, boxes: 0.999, sectors: [0.32, 0.667],
        boost: [{ detect: 0.971, from: 0.007, to: 0.139 }, { detect: 0.31, from: 0.346, to: 0.4 }, { detect: 0.763, from: 0.799, to: 0.917 }] } },
    "gp-6": { name: "Thistlewood Circuit", decor: "park",
      blurb: "Esses through the old forest, a Z-chicane and a hairpin: every corner leads into the next.",
      pts: [[11300, 5590, 0], [11300, 400, 170, "Woodcutter"], [10630, 400, 170, "+"], [10630, 2430, 300, "Spinney"],
        [9080, 2430, 450, "Bramble"], [8190, 3560, 450, "Bramble"], [6850, 3670, 450, "Bramble"],
        [5960, 4800, 600, "Bramble"], [3510, 4910, 300, "Thistle"], [3290, 400, 250, "Fernhill"],
        [400, 400, 300, "Old Oak"], [400, 4690, 180, "Badger's"], [960, 5250, 180, "Badger's"],
        [960, 8190, 220, "Mill"], [4850, 8190, 600, "Weir"], [5960, 6720, 450, "Heronry"],
        [8630, 6720, 250, "Kingfisher"], [8850, 8300, 300, "Lodge"], [11300, 8300, 400, "Paddock"]],
      gp: { place: "Thistlewood, Eldmere", character: "technical", rain: 0.4, laps: { short: 3, medium: 7, long: 13 },
        pitSide: -1, pitIn: 0.958, pitOut: 0.044, boxes: 0.001, sectors: [0.333, 0.667],
        boost: [{ detect: 0.971, from: 0.007, to: 0.098 }, { detect: 0.321, from: 0.357, to: 0.424 }, { detect: 0.479, from: 0.515, to: 0.582 }] } },
    "gp-7": { name: "Bryn Calder Harbour", decor: "water",
      blurb: "Night lights on the seafront: a flat-out promenade, a lighthouse hairpin and the narrow lanes of the old port.",
      pts: [[3888, 8300, 0], [9556, 8300, 3000, "Breakwater"], [11300, 7728, 180, "Lighthouse Hairpin"],
        [11082, 6926, 180, "+"], [8684, 6354, 220, "Ferry Steps"], [8793, 4293, 220, "Customs House"],
        [10428, 2919, 220, "Ropewalk"], [10428, 400, 200, "Bell Tower"], [7376, 629, 250, "Abbey"],
        [6068, 2461, 200, "Market Cross"], [6068, 5209, 200, "Fountain"], [3452, 5209, 200, "Chapel Steps"],
        [3452, 2232, 250, "Tanners"], [2798, 858, 220, "Gallows"], [400, 743, 250, "Watchman"],
        [400, 3606, 200, "Fish Quay"], [836, 4064, 200, "Fish Quay"], [836, 8300, 300, "Harbour Bend"]],
      gp: { place: "Bryn Calder, Isles of Vey", character: "street", rain: 0.45, laps: { short: 3, medium: 7, long: 13 },
        pitSide: -1, pitIn: 0.947, pitOut: 0.044, boxes: 0.996, sectors: [0.333, 0.667],
        boost: [{ detect: 0.971, from: 0.007, to: 0.15 }, { detect: 0.59, from: 0.626, to: 0.667 }, { detect: 0.814, from: 0.85, to: 0.915 }] } },
    "gp-8": { name: "Halvard Pass", decor: "rock",
      blurb: "The finale climbs the pass: a plunging main straight, switchbacks up the mountain and a hairpin at the summit.",
      pts: [[11300, 3726, 0], [11300, 7988, 320, "Avalanche"], [8139, 8300, 2400, "Glacier"],
        [5087, 7676, 2400, "Glacier"], [2253, 7988, 420, "Larchwood"], [400, 4974, 200, "Hollin Hairpin"],
        [1163, 4662, 200, "+"], [5741, 5805, 700, "Shepherd's"], [6831, 5389, 200, "Raven Hairpin"],
        [6613, 4766, 200, "+"], [2253, 3311, 600, "Eagle's Nest"], [1817, 2271, 600, "Eagle's Nest"],
        [509, 1024, 220, "Summit"], [1163, 400, 220, "+"], [4869, 712, 2500, "Cloudline"],
        [8030, 504, 500, "Belvedere"], [8139, 4142, 300, "Chamois"], [9556, 4142, 300, "+"],
        [9883, 816, 450, "Gendarme"], [11300, 712, 450, "Crest"]],
      gp: { place: "Halvard Pass, Kaldoria", character: "mixed", rain: 0.3, laps: { short: 3, medium: 6, long: 12 },
        pitSide: 1, pitIn: 0.958, pitOut: 0.039, boxes: 0.999, sectors: [0.332, 0.667],
        boost: [{ detect: 0.925, from: 0.956, to: 0.993 }, { detect: 0.057, from: 0.093, to: 0.243 }, { detect: 0.602, from: 0.638, to: 0.743 }] } },
  };

  const KEYS = Object.keys(CIRCUITS);
  for (const k of KEYS) {
    const c = CIRCUITS[k], b = build(c);
    R.TRACKS[k] = { name: c.name, blurb: c.blurb, decor: c.decor, ctrl: b.ctrl, gp: { ...c.gp, length: Math.round(b.length), corners: b.corners } };
  }
  const info = (key) => {
    const t = R.TRACKS[key];
    if (!t || !t.gp) return null;
    return { key, name: t.name, blurb: t.blurb, decor: t.decor, round: KEYS.indexOf(key) + 1, ...JSON.parse(JSON.stringify(t.gp)) };   // a copy
  };
  const api = { KEYS, info, build, DEFS: CIRCUITS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaTracks = api;
})(typeof window !== "undefined" ? window : globalThis);
