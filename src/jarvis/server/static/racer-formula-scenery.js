"use strict";
// Grand Prix Series: the circuit scenery (see games/kerbside/FORMULA.md, "Graphics"). Every Grand Prix venue gets
// the furniture of a modern single-seater circuit, laid out from the track itself (deterministic per track key):
//   - a pit building with team garages behind the pit lane, a hospitality deck on top of it carrying the circuit's
//     name, a race control tower at the line, the paddock behind (team trucks and motorhomes), timing stands on the
//     pit wall (when the pit lane is drawn);
//   - a start gantry with five red lights that follow the start sequence, a painted start line and 16 numbered grid
//     boxes;
//   - tiered grandstands with crowds, canopies and waving flags along the main straight and at the big braking
//     zones; catch fencing with hoardings in front of them; spectators on the banks at the slow corners;
//   - TV towers, marshal posts with signal lights, light masts (all round a street circuit, along the main straight
//     elsewhere), one footbridge over the track, invented advertising boards;
//   - tyre walls with a coloured belt in front of the barriers at the slow corners, painted tarmac run-off with
//     coloured stripes at the fast ones (the gravel stays where it is), sausage kerbs at the chicanes.
// Three entry points, called by racer-render.js for any track with a `gp` block:
//   props(t, ctx)        when the 2.5D props are built: adds boxes (shaded and shadowed by the renderer), sets the
//                        spectators on the banks (t.crowd) and the lights that cut through the night (t.lamps);
//   paintWorld(g, t, o)  at the end of the cached world picture: clears the plot (trees, the default stand and
//                        gantry, anything left on the pit apron), paints pads and quays, apron, run-off, tyre walls,
//                        kerbs, grid and shadows, and keeps the harbour's animated glints off the quays;
//   drawLive(ctx, race, o) every frame, "above" layer: stands and their crowds, garages, fences, flags, marshal and
//                        mast lights, the gantry and its start lights (the "ground" layer has nothing to add).
// Nothing is placed on the racing surface or the pit lane strip, and every 2.5D prop stands outside the barriers
// (the gantry and the footbridge span the track overhead). Plain Canvas 2D, no images; Node can load it for tests.
(function (root) {
  const R = typeof module !== "undefined" && module.exports ? require("./racer.js") : root.JarvisRacer;
  const TW = (R && R.TW) || 150, SP = (R && R.SP) || 12;
  const K = 0.0011;                       // the renderer's 2.5D lean per unit of height
  const BARRIER = TW / 2 + 98;            // the steel barrier on these circuits (from the centreline)
  const OUT = BARRIER + 7;                // the nearest a 2.5D prop's footprint may come to any centreline
  const PIT_STRIP = [TW / 2 + 12, TW / 2 + 68];   // the pit lane strip (the Screens agent draws it 90–140 out)
  const LIGHT_STEP = 0.7;                 // one more red light every 0.7 s (the same as the on-screen lights and their beeps), all out at the go
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------- Small helpers
  function mulberry(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  }
  function hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; }
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);
  const wi = (t, i) => ((Math.round(i) % t.N) + t.N) % t.N;
  const idxOf = (t, f) => wi(t, Math.round(f * t.N));
  const at = (t, i, l) => { const k = wi(t, i), p = t.P[k], n = t.nrm(k); return [p[0] + n[0] * l, p[1] + n[1] * l]; };
  const bendAt = (t, i) => wrapA(t.ANG[wi(t, i + 6)] - t.ANG[wi(t, i - 6)]);
  const turnAt = (t, i, n) => wrapA(t.ANG[wi(t, i + n)] - t.ANG[wi(t, i)]);
  function rect(x, y, a, w, d) {   // the same corner order as the renderer's boxBase: 0-1 is the v = -d/2 edge
    const c = Math.cos(a), s = Math.sin(a), hw = w / 2, hd = d / 2;
    return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
  }
  function grow(P, s) {   // push every corner out (s > 0) or in along its diagonal
    const cx = P.reduce((a, q) => a + q[0], 0) / P.length, cy = P.reduce((a, q) => a + q[1], 0) / P.length;
    return P.map(([x, y]) => { const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1; return [x + (dx / l) * s, y + (dy / l) * s]; });
  }
  function hit(A, B) {   // separating axis test for two convex polygons
    for (const P of [A, B]) for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], nx = b[1] - a[1], ny = a[0] - b[0];
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const q of A) { const v = q[0] * nx + q[1] * ny; if (v < a0) a0 = v; if (v > a1) a1 = v; }
      for (const q of B) { const v = q[0] * nx + q[1] * ny; if (v < b0) b0 = v; if (v > b1) b1 = v; }
      if (a1 < b0 || b1 < a0) return false;
    }
    return true;
  }
  function distPoly(P, x, y) {   // 0 inside a convex polygon, else the distance to its edge
    let inside = true, best = Infinity, sg = 0;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], cr = ex * (y - a[1]) - ey * (x - a[0]);
      if (cr !== 0) { if (!sg) sg = Math.sign(cr); else if (Math.sign(cr) !== sg) inside = false; }
      const l2 = ex * ex + ey * ey || 1, k = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / l2));
      { const qx = a[0] + ex * k - x, qy = a[1] + ey * k - y, dd = qx * qx + qy * qy; if (dd < best) best = dd; }
    }
    return inside ? 0 : Math.sqrt(best);
  }
  function within(list, x, y, m) {   // is (x, y) within m of any footprint in the list? (bounding circles first)
    for (const f of list) {
      if (f.r === undefined) { const P = f.P; f.cx = P.reduce((a, q) => a + q[0], 0) / P.length; f.cy = P.reduce((a, q) => a + q[1], 0) / P.length; f.r = Math.max(...P.map((q) => Math.hypot(q[0] - f.cx, q[1] - f.cy))); }
      if (Math.abs(x - f.cx) > f.r + m || Math.abs(y - f.cy) > f.r + m) continue;
      if (distPoly(f.P, x, y) < m) return true;
    }
    return false;
  }
  function inPoly(P, x, y) {   // even-odd rule: any simple polygon
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    return c;
  }
  function edgeDist(P, x, y) {
    let best = Infinity;
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1, k = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / l2)); { const qx = a[0] + ex * k - x, qy = a[1] + ey * k - y, dd = qx * qx + qy * qy; if (dd < best) best = dd; } }
    return Math.sqrt(best);
  }
  function hull(pts) {   // monotone chain
    pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], hi = [];
    for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
    return lo.slice(0, -1).concat(hi.slice(0, -1));
  }
  const ccw = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s < 0 ? P.slice().reverse() : P; };
  const shadeCache = new Map();
  function shade(hex, f) {
    const k = hex + "|" + f.toFixed(2); let v = shadeCache.get(k);
    if (v) return v;
    const n = parseInt(hex.slice(1), 16), m = (x) => Math.max(0, Math.min(255, Math.round(x * f)));
    v = `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`; shadeCache.set(k, v); return v;
  }
  const glowCache = new Map();
  function glowSprite(col) {
    let cv = glowCache.get(col);
    if (cv || !root.document) return cv || null;
    cv = root.document.createElement("canvas"); cv.width = cv.height = 64;
    const g = cv.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, col); gr.addColorStop(0.35, col.replace(/[\d.]+\)$/, "0.35)")); gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); glowCache.set(col, cv); return cv;
  }

  // The centreline in a coarse grid: distance to the nearest point of any part of the track, fast.
  function tgrid(t) {
    if (t._gpsGrid) return t._gpsGrid;
    const C = 160, m = new Map();
    t.P.forEach((p, i) => { const k = Math.floor(p[0] / C) * 8191 + Math.floor(p[1] / C); if (!m.has(k)) m.set(k, []); m.get(k).push(i); });
    return (t._gpsGrid = { C, m });
  }
  function near(t, x, y) {   // [distance, index] of the nearest centreline point (Infinity beyond ~320 units)
    const { C, m } = tgrid(t), gx = Math.floor(x / C), gy = Math.floor(y / C);
    let bd = Infinity, bi = -1;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const l = m.get((gx + a) * 8191 + gy + b); if (!l) continue;
      for (const i of l) { const p = t.P[i], d = (p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y); if (d < bd) { bd = d; bi = i; } }
    }
    return [Math.sqrt(bd), bi];
  }
  // Is (x, y) on the pit lane strip (lateral distance between lo and hi on the pit side, inside the pit range)?
  function inPit(t, L, x, y, lo, hi) {
    const [, i] = near(t, x, y); if (i < 0) return false;
    const k = wi(t, i - L.iIn); if (k > L.len + 3 && k < t.N - 3) return false;
    const p = t.P[i], n = t.nrm(i), lat = ((x - p[0]) * n[0] + (y - p[1]) * n[1]) * L.side;
    return lat > (lo === undefined ? PIT_STRIP[0] : lo) && lat < (hi === undefined ? PIT_STRIP[1] : hi);
  }

  // ---------------------------------------------------------------- Venue style
  const STYLE = {
    park: { wall: "#eceff2", roof: "#9fabb8", deck: "#28466a", deckRoof: "#dde3ea", tower: "#25313f", towerRoof: "#e4e8ec", pad: "#8a8d91", paddock: "#5f6368", riser: "#b9bcc0", canopy: "#f3f5f7", neon: "#8fd8ff", quay: false },
    water: { wall: "#ebe6da", roof: "#7c8995", deck: "#1c3a50", deckRoof: "#cdd6dd", tower: "#1d2c3a", towerRoof: "#dfe5ea", pad: "#a39d90", paddock: "#6b6a66", riser: "#c4bfb3", canopy: "#ffffff", neon: "#3ef2ff", quay: true },
    rock: { wall: "#dcd2c2", roof: "#8b7f6f", deck: "#3b342d", deckRoof: "#d2c9b8", tower: "#2e2a26", towerRoof: "#e0d8c8", pad: "#958c7e", paddock: "#686259", riser: "#bdb4a5", canopy: "#efe8db", neon: "#ffcf5a", quay: false },
  };
  const SEATS = [["#2f6fbd", "#e9edf2"], ["#d23c3c", "#f2f2f2"], ["#ef7d22", "#3a3d44"], ["#1d9a6c", "#e8e4d8"], ["#7b3fc4", "#d8b04a"], ["#2a62d4", "#f2c230"], ["#b3122e", "#d9dde3"], ["#13a3a0", "#f4f4f2"]];
  const STRIPES = [["#c8352b", "#f2f2ee", "#2f6fbd"], ["#1d8a5c", "#f2f2ee", "#d23c3c"], ["#2f6fbd", "#f2f2ee", "#e9b23a"], ["#c8352b", "#f2f2ee", "#1d8a5c"]];
  const BELTS = ["#d3372b", "#2f6fbd", "#1d9a6c", "#e9b23a", "#f2f2f2"];
  const SHIRTS = ["#e9c44a", "#d23c3c", "#2f7de1", "#f2f2f2", "#1d9a6c", "#ef7d22", "#b36bff"];
  const FLAGS = [["#d23c3c", "#f2f2f2"], ["#2f6fbd", "#f2c230"], ["#1d9a6c", "#f2f2f2"], ["#202124", "#e9c44a"], ["#7b3fc4", "#f2f2f2"], ["#ef7d22", "#2f6fbd"]];
  // invented advertisers only: the series' own sponsors plus a few more made-up names
  const EXTRA_BRANDS = ["VELMORA", "OSKEN ENERGY", "TOLVERA", "QUAYSTONE", "BRISK & ORR", "LUMENHALE", "CARRADINE OIL", "NORTHWICK"];
  const BRAND_COLS = [["#e9c44a", "#141210"], ["#1d9a6c", "#ffffff"], ["#1f6fd6", "#ffffff"], ["#ef7d22", "#151210"], ["#d23c3c", "#ffffff"], ["#2b2320", "#f1d9b0"], ["#f2f2f2", "#1b2a4a"], ["#6a2ca0", "#ffffff"]];
  function brands() {
    const D = root.KerbsideFormulaData, out = [];
    if (D && D.SPONSORS) for (const s of Object.values(D.SPONSORS)) if (s && s.name) out.push(String(s.name).toUpperCase());
    return out.concat(EXTRA_BRANDS);
  }
  function teamList() {
    const D = root.KerbsideFormulaData, out = [];
    if (D && D.TEAMS) for (const tm of Object.values(D.TEAMS)) if (tm && /^#[0-9a-f]{6}$/i.test(tm.color || "")) out.push([tm.color, /^#[0-9a-f]{6}$/i.test(tm.color2 || "") ? tm.color2 : "#e8e8e8"]);
    return out.length ? out : [["#b3122e", "#d9dde3"], ["#13a3a0", "#f4f4f2"], ["#ef6a1a", "#16181c"], ["#2a62d4", "#f2c230"], ["#7b3fc4", "#d8b04a"], ["#1f7a46", "#efe6cf"], ["#8b9198", "#ff4f8b"]];
  }

  // ---------------------------------------------------------------- Layout (pure geometry, cached on the track)
  function layout(t) {
    if (!t || !t.P || !t.N) return null;
    if (t._gps && t._gps.key === t.key) return t._gps;
    const N = t.N, g = t.gp || {}, rand = mulberry(hash(t.key) ^ 0x9e3779b9);
    const decor = STYLE[t.decor] ? t.decor : "park", S = STYLE[decor], street = g.character === "street";
    const side = g.pitSide === -1 ? -1 : 1;
    let iIn = idxOf(t, num(g.pitIn, 0.93)), iOut = idxOf(t, num(g.pitOut, 0.06)), len = (iOut - iIn + N) % N;
    if (len < 24 || len > N / 2) { iIn = idxOf(t, 0.93); iOut = idxOf(t, 0.06); len = (iOut - iIn + N) % N; }
    const h = hash(t.key), seat = SEATS[h % SEATS.length], stripe = STRIPES[(h >> 3) % STRIPES.length], belt = BELTS[(h >> 5) % BELTS.length];
    const L = { key: t.key, side, iIn, iOut, len, iBox: idxOf(t, num(g.boxes, 0.985)), decor, S, street, seat, stripe, belt,
      boxes: [], foot: [], keep: [], pads: [], pit: [], deck: [], garages: [], tower: null, stands: [], fences: [], marshals: [], tv: [], masts: [],
      bridge: null, gantry: null, crowd: [], lamps: [], runoff: [], tyres: [], belts: [], sausages: [], grid: [], logos: [], flags: [] };
    const inPitRange = (i, m) => { const k = wi(t, i - iIn); return k <= len + m || k >= N - m; };
    const DF = dfield(t);
    // the distance to the nearest centreline from (x, y), which is part of the track round point i: when the distance
    // field says the nearest stretch there is that same one, that's all we need; otherwise ask exactly
    const nearOwn = (x, y, i) => { const k = DF.cell(x, y); if (k >= 0 && DF.ni[k] >= 0 && Math.abs(wi(t, DF.ni[k] - i + N / 2) - N / 2) < 30 && DF.d[k] > 260) return 1e9; return near(t, x, y)[0]; };
    // the podium the renderer builds stays where it is: keep clear of it
    if (t.podium && t.podium.steps) for (const st of t.podium.steps) L.keep.push(rect(st.x, st.y, t.podium.a - Math.PI / 2, 54, 46));
    const clearOf = (P, need) => {   // every corner, edge midpoint and the centre at least `need` from any centreline
      const pts = P.concat(P.map((q, i) => [(q[0] + P[(i + 1) % P.length][0]) / 2, (q[1] + P[(i + 1) % P.length][1]) / 2]));
      pts.push([P.reduce((a, q) => a + q[0], 0) / P.length, P.reduce((a, q) => a + q[1], 0) / P.length]);
      return pts.every(([x, y]) => near(t, x, y)[0] >= need);
    };
    const bbOf = (f) => f.bb || (f.bb = bbox(f.P));
    const free = (P) => {
      const s = grow(P, -2.5), [x0, y0, x1, y1] = bbox(s);
      for (const f of L.foot) { const b = bbOf(f); if (b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1) continue; if (hit(f.P, s)) return false; }
      return !L.keep.some((f) => hit(f, s));
    };
    // a footprint facing the track: centre `l` out from point i on side s, u along the track, -v toward the track
    const place = (i, s, l, w, d) => { const [x, y] = at(t, i, s * l), a = t.ANG[wi(t, i)] + (s > 0 ? 0 : Math.PI); return { x, y, a, w, d, P: rect(x, y, a, w, d) }; };
    // a footprint spanning points i0..i1 (the chord between them, so neighbours butt up even where spacing varies)
    const placeSpan = (i0, i1, s, l, d) => {
      const a0 = at(t, i0, s * l), a1 = at(t, i1, s * l), w = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) + 0.6, ang = Math.atan2(a1[1] - a0[1], a1[0] - a0[0]);
      const x = (a0[0] + a1[0]) / 2, y = (a0[1] + a1[1]) / 2, a = ang + (s > 0 ? 0 : Math.PI);
      return { x, y, a, w, d, P: rect(x, y, a, w, d) };
    };
    const addBox = (f, hgt, col, roof, extra, kind) => {
      const b = { k: "box", x: f.x, y: f.y, w: f.w, d: f.d, h: hgt, a: f.a, col, roof, gps: kind || 1, ...(extra || {}) };
      L.boxes.push(b); L.foot.push({ P: f.P, kind: kind || "box", h: hgt }); return b;
    };

    // --- the pit building: garages in front, a hospitality deck behind, along the straight part of the pit lane
    const ramp = 11, segN = 12, GPS = 6;   // 12 points (~144 units) a block, six garages in each
    for (let k = ramp + 1; k + segN <= len - ramp - 1; k += segN) {
      const i = wi(t, iIn + k + segN / 2), f = placeSpan(iIn + k, iIn + k + segN, side, BARRIER + 5 + 24, 48);
      if (!clearOf(f.P, BARRIER + 3) || !free(f.P)) continue;
      addBox(f, 26, S.wall, S.roof, null, "pit");
      const seg = { ...f, i, k, h: 26 }; L.pit.push(seg);
      for (let j = 0; j < GPS; j++) L.garages.push({ seg, j, n: GPS, k: k + (j + 0.5) * (segN / GPS) });
      const dk = placeSpan(iIn + k, iIn + k + segN, side, BARRIER + 5 + 48 + 12, 24);
      if (clearOf(dk.P, BARRIER + 3) && free(dk.P)) { addBox(dk, 44, S.deck, S.deckRoof, { neon: S.neon }, "deck"); L.deck.push({ ...dk, i, k, h: 44 }); }
      L.pads.push({ P: grow(rect(f.x, f.y, f.a, f.w + 2, 48), 1), kind: "pit" });
      L.pads.push({ P: grow(dk.P, 2), kind: "pit" });
    }
    // the apron in front of the garages (between the lane and the barrier), painted concrete
    if (L.pit.length) L.apron = [L.pit[0].k - segN / 2, L.pit[L.pit.length - 1].k + segN / 2];
    // --- race control: a glass tower behind the deck at the line (or as close to it as fits)
    for (const di of [0, 6, -6, 12, -12, 18, -18]) {
      const i = wi(t, di); if (!inPitRange(i, -ramp)) continue;
      const f = place(i, side, BARRIER + 5 + 72 + 22, 40, 40);
      if (clearOf(f.P, BARRIER + 3) && free(f.P)) { addBox(f, 100, S.tower, S.towerRoof, { windows: true }, "tower"); L.tower = { ...f, i, h: 100 }; L.pads.push({ P: grow(f.P, 6), kind: "pit" }); break; }
    }
    // --- the paddock: team trucks and motorhomes in rows behind the pit building
    const teams = teamList(), padStrip = [];
    if (L.pit.length) {
      const k0 = L.pit[0].k, k1 = L.pit[L.pit.length - 1].k + segN, lo = BARRIER + 5 + 72 + 6;
      for (let k = k0; k <= k1; k += 2) {   // how deep the paddock can go at each point before it nears other track
        const i = wi(t, iIn + k); let far = lo;
        for (let l = lo + 10; l <= lo + 150; l += 10) { const [x, y] = at(t, i, side * l); if (near(t, x, y)[0] < Math.max(OUT + 6, Math.min(l - 4, OUT + 40))) break; far = l; }
        padStrip.push([i, far]);
      }
      for (let j = 1; j < padStrip.length - 1; j++) padStrip[j][2] = Math.min(padStrip[j - 1][1], padStrip[j][1], padStrip[j + 1][1]);
      padStrip[0][2] = padStrip[0][1]; padStrip[padStrip.length - 1][2] = padStrip[padStrip.length - 1][1];
      L.paddock = { lo, strip: padStrip.map(([i, , f]) => [i, f]) };
      if (L.paddock.strip.length > 1) { const st = L.paddock.strip; L.paddockPoly = ccw(st.map(([i]) => at(t, i, side * (lo - 8))).concat(st.map(([i, f]) => at(t, i, side * (f + 10))).reverse())); }
      const kBox = wi(t, L.iBox - iIn), order = [];
      for (let j = 0; j < 16; j++) order.push(kBox + (j % 2 ? 1 : -1) * Math.ceil(j / 2) * 6 - 3);
      let n = 0;
      for (const kc of order) {
        if (n >= teams.length * 2 || kc < k0 || kc > k1) continue;
        const tm = teams[Math.floor(n / 2) % teams.length], i = wi(t, iIn + kc);
        const tr = place(i, side, lo + 14, 56, 15), mh = place(i, side, lo + 46, 46, 28);
        if (clearOf(tr.P, OUT + 6) && free(tr.P) && clearOf(mh.P, OUT + 6) && free(mh.P)) {
          addBox(tr, 20, tm[0], tm[1], null, "truck"); addBox(mh, 26, tm[1], tm[0], null, "motorhome"); n++;
        }
      }
    }
    // --- the start/finish gantry over the line: legs on the pit wall and on the far verge
    L.gantry = { i: 0, l0: -side * (TW / 2 + 27), l1: side * (TW / 2 + 10), h: 54 };
    // --- the start line and the grid boxes (16 of them, numbered)
    if (t.slots) L.grid = t.slots(16).map((s, n) => ({ x: s.x, y: s.y, a: s.a, n: n + 1 }));
    { const p = t.P[0], a = t.ANG[0]; L.startLine = { x: p[0] - Math.cos(a) * 18, y: p[1] - Math.sin(a) * 18, a }; }

    // --- grandstands: a chain along the main straight (opposite the pits) and a few at the big braking zones
    const stand = (i, s, w, d, hgt, rows, extra) => {
      const f = placeSpan(i - w / SP / 2, i + w / SP / 2, s, OUT + 6 + d / 2, d);
      if (!clearOf(f.P, OUT + 2) || !free(f.P)) return null;
      w = f.w;
      const st = { ...f, i, s, h: hgt, rows, front: 4, ends: [true, true], canopy: false, flags: false, seat, people: null, ...(extra || {}) };
      L.foot.push({ P: f.P, kind: "stand", h: hgt }); L.pads.push({ P: grow(f.P, 5), kind: "stand", st }); L.stands.push(st);
      // spectators on the tiers: [u, row, phase] grouped by shirt
      const groups = SHIRTS.map(() => []), fill = st.full || 0.86;
      for (let r = 0; r < rows; r++) for (let u = -w / 2 + 3; u < w / 2 - 2; u += 4.4) if (rand() < fill) groups[Math.floor(rand() * SHIRTS.length)].push(u + (rand() - 0.5) * 1.2, r, rand() * TAU);
      st.people = groups.map((a) => new Float32Array(a));
      return st;
    };
    const chain = (list) => { for (let j = 0; j < list.length; j++) { const a = list[j], b = list[j + 1]; if (a && b && Math.abs(wi(t, b.i - a.i)) <= 9) { a.ends[a.s > 0 ? 1 : 0] = false; b.ends[b.s > 0 ? 0 : 1] = false; } } };
    const fenceRun = (i0, i1, s, ads) => { const pts = []; for (let i = i0; i <= i1; i++) { if (pts.length >= 40) { L.fences.push({ pts: pts.slice(), ads }); pts.splice(0, pts.length - 1); } const [x, y] = at(t, i, s * (BARRIER + 3)); if (near(t, x, y)[0] < BARRIER + 1 || (s === side && inPit(t, L, x, y, 0, BARRIER))) { if (pts.length > 2) L.fences.push({ pts: pts.slice(), ads }); pts.length = 0; continue; } pts.push([x, y]); } if (pts.length > 2) L.fences.push({ pts: pts.slice(), ads }); };
    const main = [];
    for (let k = -44; k <= 28; k += 8) { const st = stand(wi(t, k), -side, 8 * SP, 56, 40, 8, { canopy: true, flags: (k / 8) % 2 === 0 }); main.push(st); }
    chain(main);
    if (main.some(Boolean)) fenceRun(-50, 34, -side, true);
    // braking zones: a long straight into a big turn, best first, well apart
    const zones = [];
    for (let i = 0; i < N; i += 2) {
      const T = Math.abs(turnAt(t, i, 22)), str = Math.abs(wrapA(t.ANG[wi(t, i)] - t.ANG[wi(t, i - 40)]));
      if (T > 1.0 && str < 0.22 && !inPitRange(i, 30)) zones.push({ i, T, sc: T - str * 2 });
    }
    zones.sort((a, b) => b.sc - a.sc);
    L.zones = [];
    for (const z of zones) if (L.zones.length < 3 && L.zones.every((q) => Math.abs(wrapA((q.i - z.i) / N * TAU)) * N / TAU > 90)) L.zones.push(z);
    for (const z of L.zones) {
      const s = turnAt(t, z.i, 22) > 0 ? -1 : 1, list = [];   // the outside of the coming turn
      z.s = s;
      for (let k = -34; k <= -10; k += 8) list.push(stand(wi(t, z.i + k), s, 8 * SP, 44, 30, 6, { flags: k === -34 }));
      chain(list);
      if (list.some(Boolean)) fenceRun(z.i - 40, z.i - 4, s, true);
      // a TV tower at the start of the braking zone, spectators on the bank past the turn-in
      const tv = place(wi(t, z.i - 44), s, OUT + 14, 10, 10);
      if (clearOf(tv.P, OUT + 2) && free(tv.P)) { addBox(tv, 72, "#5d6168", "#2b2d31", null, "tv"); L.tv.push({ ...tv, h: 72 }); }
    }
    // a second grandstand complex: the best remaining corner with room on its outside for a long chain of stands
    {
      const used = [0, ...L.zones.map((z) => z.i)], cand = [];
      for (let i = 0; i < N; i += 4) { const T = Math.abs(turnAt(t, i, 22)); if (T > 0.75 && !inPitRange(i, 40) && used.every((u) => Math.abs(wrapA((u - i) / N * TAU)) * N / TAU > 110)) cand.push({ i, T }); }
      cand.sort((a, b) => b.T - a.T);
      for (const c of cand.slice(0, 12)) {
        const s = turnAt(t, c.i, 22) > 0 ? -1 : 1, list = [];
        for (let k = -50; k <= -10; k += 8) list.push(stand(wi(t, c.i + k), s, 8 * SP, 60, 44, 9, { canopy: true, flags: k % 16 === 0 }));
        if (list.filter(Boolean).length < 3) { for (const st of list) if (st) { L.stands.splice(L.stands.indexOf(st), 1); L.foot.splice(L.foot.findIndex((f) => f.P === st.P), 1); L.pads.splice(L.pads.findIndex((p) => p.kind === "stand" && p.st === st), 1); } continue; }
        chain(list); fenceRun(c.i - 56, c.i - 4, s, true);
        L.complex = { i: c.i, s }; L.zones.push({ i: c.i, s, T: c.T, complex: true });
        break;
      }
    }
    // big screens on the inside of the corners, facing the stands across the track
    for (const z of L.zones) {
      const s = -(z.s || (turnAt(t, z.i, 22) > 0 ? -1 : 1));
      for (const k of [-24, -16, -32]) {
        const f = place(wi(t, z.i + k), s, OUT + 26, 50, 5);
        if (clearOf(f.P, OUT + 2) && free(f.P)) { addBox(f, 46, "#202328", "#2c3036", { board: [String(t.name || "").split(" ")[0].toUpperCase() + " LIVE", "#0e1a2e", "#ffffff"], face: -1 }, "screen"); break; }
      }
    }
    // street circuits: catch fencing along the outside of every straight, hoardings at its foot
    if (street) for (let i = 0; i < N; i += 24) {
      if (inPitRange(i, 20) || Math.abs(turnAt(t, i, 24)) > 0.2) continue;
      const s = turnAt(t, i + 24, 20) > 0 ? -1 : 1;
      if (!L.fences.some((f) => f.pts.some(([x, y]) => { const [px, py] = at(t, i + 12, s * (BARRIER + 3)); return Math.abs(x - px) + Math.abs(y - py) < 60; }))) fenceRun(i, i + 24, s, true);
    }
    // --- spectators on the banks at the slowest corners (behind the fence, never on the water)
    const slow = [];
    for (let i = 0; i < N; i += 3) { const T = Math.abs(turnAt(t, i, 10)); if (T > 0.7 && !inPitRange(i, 20)) slow.push({ i, T }); }
    slow.sort((a, b) => b.T - a.T);
    const banks = [];
    for (const c of slow) if (banks.length < 5 && banks.every((b) => Math.abs(wrapA((b.i - c.i) / N * TAU)) * N / TAU > 60)) banks.push(c);
    L.banks = banks;
    for (const b of banks) {
      const s = turnAt(t, b.i, 10) > 0 ? -1 : 1; let placed = 0;
      for (let n = 0; n < 220 && placed < 90; n++) {
        const i = b.i - 4 + Math.floor(rand() * 18), l = OUT + 2 + rand() * 40, [x, y] = at(t, i, s * l), d = near(t, x, y)[0];
        if (d < OUT || (decor === "water" && d > TW / 2 + 140)) continue;
        if (within(L.foot, x, y, 6)) continue;
        L.crowd.push(x, y, Math.floor(rand() * SHIRTS.length), rand() * 6); placed++;
      }
      if (placed > 10) fenceRun(b.i - 6, b.i + 16, s, false);
    }
    // a row standing at the fence in front of each stand chain
    for (const st of L.stands) for (let u = -st.w / 2 + 3; u < st.w / 2 - 2; u += 5) {
      if (rand() < 0.35) continue;
      const v = -st.d / 2 - 3 - rand() * 2, c = Math.cos(st.a), sn = Math.sin(st.a), x = st.x + u * c - v * sn, y = st.y + u * sn + v * c;
      if (near(t, x, y)[0] >= OUT - 2) L.crowd.push(x, y, Math.floor(rand() * SHIRTS.length), rand() * 6);
    }
    // --- the footbridge: one straight, well away from the start, clear on both sides
    L.bridges = [];
    const okSpan = new Map();   // can a bridge span the track at i (nothing else within its reach)? asked once per point
    const spanOk = (i) => { if (!okSpan.has(i)) { let ok = true; for (let l = -250; l <= 250 && ok; l += 10) { const [x, y] = at(t, i, l), k = DF.cell(x, y), own = k >= 0 && Math.abs(wi(t, DF.ni[k] - i + N / 2) - N / 2) < 30 && DF.d[k] < 380; if (!(own && Math.abs(l) < 200) && near(t, x, y)[0] < Math.min(Math.abs(l), OUT + 10) - 4) ok = false; } okSpan.set(i, ok); } return okSpan.get(i); };
    for (const target of [0.5, 0.25, 0.78]) {
      if (L.bridges.length >= Math.max(2, Math.round(N / 900))) break;
      let best = null;
      for (let i = Math.floor(N * 0.12); i < N * 0.9; i += 4) {
        if (best && -Math.abs(i - N * target) <= best.sc) continue;
        if (L.bridges.some((b) => Math.abs(wi(t, b.i - i + N / 2) - N / 2) < N * 0.15)) continue;
        if (Math.abs(bendAt(t, i)) > 0.06 || Math.abs(turnAt(t, i - 12, 24)) > 0.15) continue;
        if (L.zones.some((z) => Math.abs(wi(t, z.i - i + N / 2) - N / 2) < 60) || L.banks.some((z) => Math.abs(wi(t, z.i - i + N / 2) - N / 2) < 30)) continue;
        if (t.tunnel && Math.abs(wi(t, t.tunnel[0] + 15 - i + N / 2) - N / 2) < 50) continue;
        const ok = spanOk(i);
        const f = place(i, 1, 0, 16, 2 * (BARRIER + 52)), e0 = place(i, 1, BARRIER + 64, 22, 24), e1 = place(i, -1, BARRIER + 64, 22, 24);
        if (!ok || !free(e0.P) || !free(e1.P) || !free(grow(rect(f.x, f.y, f.a, 16, 2 * BARRIER), 0))) continue;
        const sc = -Math.abs(i - N * target);
        if (!best || sc > best.sc) best = { i, sc, f, e0, e1 };
      }
      if (best) {
        const { i, f, e0, e1 } = best;
        addBox(f, 38, "#cfd3d8", L.bridges.length ? "#9b2f2f" : "#2f5d9e", null, "bridge");
        addBox(e0, 40, "#cfd3d8", "#9aa3ad", null, "stair"); addBox(e1, 40, "#cfd3d8", "#9aa3ad", null, "stair");
        const br = { ...f, i, h: 38 }; L.bridges.push(br); if (!L.bridge) L.bridge = br;
        L.pads.push({ P: grow(e0.P, 6), kind: "stair" }, { P: grow(e1.P, 6), kind: "stair" });
      }
    }
    // --- marshal posts round the lap (the far side of the pits when there's a choice)
    const posts = Math.max(12, Math.round(N * SP / 320));
    for (let m = 0, n = 1; m < posts; m++) {
      const i0 = Math.floor((m + 0.5) * N / posts);
      for (const s of [-side, side]) {
        if (s === side && inPitRange(i0, 12)) continue;
        const f = place(i0, s, OUT + 12, 14, 10);
        if (clearOf(f.P, OUT + 2) && free(f.P)) { addBox(f, 14, "#eeeeee", "#f08a24", null, "marshal"); L.marshals.push({ ...f, i: i0, s, h: 14, n: n++ }); break; }
      }
    }
    // --- TV towers on the main straight
    for (const di of [-60, 40]) {
      const f = place(wi(t, di), -side, OUT + 70, 10, 10);
      if (clearOf(f.P, OUT + 2) && free(f.P)) { addBox(f, 72, "#5d6168", "#2b2d31", null, "tv"); L.tv.push({ ...f, h: 72 }); }
    }
    // --- light masts: all round a street circuit, along the main straight elsewhere
    const mast = (i, s, l) => { const f = place(i, s, l, 6, 6); if (clearOf(f.P, OUT) && free(f.P)) { addBox(f, 120, "#8d939b", "#5e646c", null, "mast"); L.masts.push({ ...f, i, s, h: 120 }); return true; } return false; };
    if (street) { for (let i = 20, s = -side; i < N; i += 44, s = -s) if (!inPitRange(i, 6) || s !== side) mast(i, s, OUT + 4) || mast(i, -s, OUT + 4); }
    for (let k = -56; k <= 40; k += 16) mast(wi(t, k), -side, OUT + 64);
    // --- big advertising boards on the straights (invented brands), facing the track
    const B = brands();
    for (let i = 40, n = 0; i < N - 40; i += 61) {
      if (Math.abs(turnAt(t, i, 12)) > 0.12 || inPitRange(i, 20)) continue;
      const s = n % 2 ? side : -side, f = place(i, s, OUT + 9, 110, 6);
      if (!clearOf(f.P, OUT + 2) || !free(f.P)) continue;
      const bc = BRAND_COLS[(n + h) % BRAND_COLS.length];
      addBox(f, 34, "#2a2c31", "#3a3d44", { board: [B[(n * 3 + h) % B.length], bc[0], bc[1]], face: -1 }, "board"); n++;
    }

    // --- ground paint: painted run-off at the fast corners, tyre walls at the slow ones, sausage kerbs at chicanes
    const gravelNear = (i) => { for (let j = -6; j <= 6; j++) if (Math.abs(bendAt(t, i + j)) > 0.32) return true; return false; };
    const selfOk = (i, s, l0, l1) => { for (let l = l0; l <= l1; l += 8) { const [x, y] = at(t, i, s * l); if (near(t, x, y)[0] < l - 3) return false; if (inPit(t, L, x, y, 0, BARRIER + 1)) return false; } return true; };
    let run = null;
    for (let i = 0; i <= N; i++) {
      const b = bendAt(t, i), fast = i < N && Math.abs(b) > 0.1 && Math.abs(b) <= 0.32 && !gravelNear(i) && !inPitRange(i, 14), s = b > 0 ? -1 : 1;
      if (fast && selfOk(i, s, TW / 2 + 17, TW / 2 + 68) && run && run.s === s) run.idx.push(i);
      else { if (run && run.idx.length >= 6) L.runoff.push(run); run = fast && selfOk(i, s, TW / 2 + 17, TW / 2 + 68) ? { s, idx: [i] } : null; }
    }
    for (const r of L.runoff) for (let j = 6; j < r.idx.length - 8; j += 16) L.logos.push({ i: r.idx[j], s: r.s, text: B[(j + r.idx[0]) % B.length] });
    const tyreIdx = new Map();
    for (let i = 0; i < N; i += 2) {
      const T = turnAt(t, i, 14); if (Math.abs(T) < 0.6) continue;
      const s = T > 0 ? -1 : 1;
      for (let k = -2; k <= 16; k++) tyreIdx.set(wi(t, i + k), s);
    }
    let brun = null;
    for (let i = 0; i <= N; i++) {
      const s = tyreIdx.get(i % N), ok = s !== undefined && i < N && selfOk(i, s, TW / 2 + 74, TW / 2 + 92);
      if (ok) {
        for (const du of [-3, 3]) for (const l of [TW / 2 + 82.5, TW / 2 + 90.5]) {
          const [x, y] = at(t, i, s * l), a = t.ANG[i]; L.tyres.push([x + Math.cos(a) * du, y + Math.sin(a) * du]);
        }
        if (brun && brun.s === s) brun.idx.push(i); else { if (brun && brun.idx.length > 2) L.belts.push(brun); brun = { s, idx: [i] }; }
      } else { if (brun && brun.idx.length > 2) L.belts.push(brun); brun = null; }
    }
    for (let i = 0; i < N; i += 2) {   // a chicane: a bend, then one the other way within a few car lengths
      const bw = (k) => wrapA(t.ANG[wi(t, k + 9)] - t.ANG[wi(t, k - 9)]);
      const b1 = bw(i); if (Math.abs(b1) < 0.35 || inPitRange(i, 10)) continue;
      let j2 = -1; for (let j = 8; j <= 30; j += 2) { const b2 = bw(i + j); if (Math.abs(b2) > 0.35 && Math.sign(b2) !== Math.sign(b1)) { j2 = i + j; break; } }
      if (j2 < 0 || L.sausages.some((q) => Math.abs(wrapA((q.i - i) / N * TAU)) * N / TAU < 40)) continue;
      for (const [j, b] of [[i, b1], [j2, bw(j2)]]) {
        const s = b > 0 ? 1 : -1, [x, y] = at(t, j, s * (TW / 2 + 18)), a = t.ANG[wi(t, j)];
        if (near(t, x, y)[0] >= TW / 2 + 12 && !inPit(t, L, x, y, 0, BARRIER)) L.sausages.push({ i: wi(t, j), x, y, a });
      }
    }
    // --- the night: the circuit's own lamps (minus any standing in the pit lane), lights along the garages, masts
    const base = [];
    for (let i = 3; i < N; i += 32) { const [nx, ny] = t.nrm(i), s = (i / 32) % 2 ? 1 : -1, p = t.P[i]; base.push([p[0] + nx * s * (TW / 2 + 22), p[1] + ny * s * (TW / 2 + 22)]); }
    L.baseLamps = base;
    for (const seg of L.pit) { const c = Math.cos(seg.a), s = Math.sin(seg.a); L.lamps.push([seg.x + s * 20, seg.y - c * 20]); }
    for (const m of L.masts) L.lamps.push([m.x, m.y]);
    { const [x, y] = at(t, 0, L.gantry.l0 - Math.sign(L.gantry.l0) * 4); L.lamps.push([x, y]); }
    // catch fencing on posts along every straight (painted: from the air it is posts and a shadow)
    L.fenceLines = [];
    const fenceClear = (x, y, i) => { const k = DF.cell(x, y); if (k >= 0 && DF.ni[k] >= 0 && Math.abs(wi(t, DF.ni[k] - i + N / 2) - N / 2) < 12 && DF.d[k] < BARRIER + 40) { let other = false; for (const dk of [-DF.nx - 1, -DF.nx + 1, DF.nx - 1, DF.nx + 1]) { const j = DF.ni[k + dk]; if (j >= 0 && Math.abs(wi(t, j - i + N / 2) - N / 2) > 40) other = true; } if (!other) return true; } return near(t, x, y)[0] >= BARRIER + 2; };
    for (const s2 of [-1, 1]) {
      let cur = [];
      const flush = () => { if (cur.length > 2) L.fenceLines.push({ pts: cur, b: bbox(cur, 20) }); cur = []; };
      for (let i = 0; i <= N; i += 3) {
        const [x, y] = at(t, i, s2 * (BARRIER + 4));
        const ok = i < N && Math.abs(bendAt(t, i)) < 0.12 && !(s2 === side && inPitRange(i, 14)) && fenceClear(x, y, i) && !within(L.foot, x, y, 4);
        if (ok) cur.push([x, y]); else flush();
      }
      flush();
    }
    landscape(t, L, addBox);
    return (t._gps = L);
  }

  // ---------------------------------------------------------------- Landscape: the venue beyond the fences
  // A coarse distance field to the centreline (40-unit cells, the nearest point propagated in two passes) and an
  // occupancy grid let everything find room on a circuit of any size. Built once per track, all seeded from the key.
  function dfield(t) {
    if (t._gpsDF && t._gpsDF.key === t.key) return t._gpsDF;
    const C = 40, ox = t.OX, oy = t.OY, nx = Math.ceil(t.WW / C) + 1, ny = Math.ceil(t.WH / C) + 1, n = nx * ny;
    const d = new Float32Array(n).fill(1e9), ni = new Int32Array(n).fill(-1), occ = new Uint8Array(n);
    const tryI = (k, i) => { const p = t.P[i], x = p[0] - ox - ((k % nx) + 0.5) * C, y = p[1] - oy - (((k / nx) | 0) + 0.5) * C, dd = Math.sqrt(x * x + y * y); if (dd < d[k]) { d[k] = dd; ni[k] = i; } };
    t.P.forEach((p, i) => {
      const gx = Math.floor((p[0] - ox) / C), gy = Math.floor((p[1] - oy) / C);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const x = gx + a, y = gy + b; if (x >= 0 && y >= 0 && x < nx && y < ny) tryI(y * nx + x, i); }
    });
    const P = t.P, relax = (k, j) => {
      const i = ni[j]; if (i < 0 || i === ni[k]) return;
      const p = P[i], x = p[0] - ox - ((k % nx) + 0.5) * C, y = p[1] - oy - (((k / nx) | 0) + 0.5) * C, dd = Math.sqrt(x * x + y * y);
      if (dd < d[k]) { d[k] = dd; ni[k] = i; }
    };
    const pass = (dir) => {
      for (let yy = 0; yy < ny; yy++) for (let xx = 0; xx < nx; xx++) {
        const x = dir > 0 ? xx : nx - 1 - xx, y = dir > 0 ? yy : ny - 1 - yy, k = y * nx + x, py = y - dir;
        if (x - dir >= 0 && x - dir < nx) relax(k, k - dir);
        if (py >= 0 && py < ny) { const r = py * nx + x; relax(k, r); if (x > 0) relax(k, r - 1); if (x < nx - 1) relax(k, r + 1); }
      }
    };
    pass(1); pass(-1); pass(1);
    const cell = (x, y) => { const gx = Math.floor((x - ox) / C), gy = Math.floor((y - oy) / C); return gx < 0 || gy < 0 || gx >= nx || gy >= ny ? -1 : gy * nx + gx; };
    return (t._gpsDF = { key: t.key, C, ox, oy, nx, ny, d, ni, occ, cell, dist: (x, y) => { const k = cell(x, y); return k < 0 ? 0 : d[k]; } });
  }
  function bbox(P, m) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    m = m || 0; return [x0 - m, y0 - m, x1 + m, y1 + m];
  }
  const TREES = {
    park: [["#24562c", "#33733a", "#4f9446"], ["#1f4d2a", "#2c6634", "#467f40"], ["#2d5f2a", "#3f7d35", "#62a04e"], ["#6b4f1d", "#9a7228", "#c99a3c"], ["#7a3f1c", "#a85a26", "#d4823a"]],
    rock: [["#1c3f2a", "#2a5735", "#3e7244"], ["#24452c", "#35603a", "#4d7c4a"], ["#4d5a2a", "#66743a", "#86924c"], ["#6e5a2c", "#8f7638", "#b1954a"]],
    water: [["#245a2e", "#347a3c", "#56a052"], ["#2a6430", "#3d8840", "#64ae58"], ["#3d5f22", "#55802e", "#7aa646"]],
  };
  const CROPS = { park: ["#c9b45a", "#7fa046", "#a4b85a", "#8a6a3e", "#b9c46e", "#6e9a3e"], rock: ["#a99a5a", "#8c8a4c", "#9c7a4a", "#7c8448", "#b4a466"], water: ["#8fb058", "#b8b466", "#7aa04a"] };
  const CARS = ["#e9e9ea", "#202227", "#8d9299", "#b51f24", "#2a4f8f", "#d8d2c2", "#3f6e4a", "#5a5f66", "#c7a23a", "#1d1f24", "#9fa6ad", "#7a1e2c"];
  const TENTS = ["#e05a3a", "#2f7de1", "#f2c230", "#3aa86b", "#f2f2f2", "#ef7d22", "#8f5fd6", "#2bb3c0"];
  const BUILD = { water: [["#c9b9a0", "#8d7d6a"], ["#d8cdb8", "#9a8e7a"], ["#b98a6a", "#7d5c46"], ["#e3ddd0", "#a29a8a"], ["#a7b4bf", "#6f7c88"], ["#cfa88a", "#93705a"], ["#8fa0a8", "#5d6d75"], ["#e8d9b0", "#a8956a"]] };

  function landscape(t, L, addBox) {
    const F = dfield(t);
    F.occ = new Uint8Array(F.nx * F.ny);   // a fresh occupancy grid for this layout
    const N = t.N;
    const { C, nx, ny, d, occ } = F, rand = mulberry(hash(t.key + "/land") ^ 0x51ed270b), decor = L.decor;
    const FG = root.KerbsideFormulaGround, gw = FG && typeof FG.isWater === "function" ? FG.isWater : null;
    const seaLine = TW / 2 + 160;   // the harbour circuits' ground ends here (the sea beyond), unless the ground module says otherwise
    const water = (x, y) => (gw ? !!gw(t, x, y) : decor === "water" && F.dist(x, y) > seaLine);
    const A = { trees: [], fields: [], lakes: [], roads: [], parks: [], camps: [], village: [], helipads: [], blocks: [], hills: [], clear: [], svcPads: [] };
    L.land = A;
    const cellsOf = (P, m) => { const [x0, y0, x1, y1] = bbox(P, m + C), out = [];
      for (let gy = Math.max(0, Math.floor((y0 - F.oy) / C)); gy <= Math.min(ny - 1, Math.floor((y1 - F.oy) / C)); gy++)
        for (let gx = Math.max(0, Math.floor((x0 - F.ox) / C)); gx <= Math.min(nx - 1, Math.floor((x1 - F.ox) / C)); gx++) {
          const x = F.ox + (gx + 0.5) * C, y = F.oy + (gy + 0.5) * C; if (inPoly(P, x, y) || edgeDist(P, x, y) < m + C * 0.71) out.push(gy * nx + gx);
        }
      return out; };
    const claim = (P, code, m) => { for (const k of cellsOf(P, m || 0)) if (!occ[k]) occ[k] = code; };
    const freeP = (P, minD, onLand, m) => {
      for (const k of cellsOf(P, m || 0)) if (occ[k] || d[k] < minD) return false;
      for (const [x, y] of P) if (F.dist(x, y) < minD - C) return false;
      if (onLand) { const [x0, y0, x1, y1] = bbox(P); for (let x = x0; x <= x1; x += 40) for (let y = y0; y <= y1; y += 40) if (inPoly(P, x, y) && water(x, y)) return false; }
      return true;
    };
    for (const f of L.foot) claim(f.P, 1, 24);
    for (const p of L.pads) claim(p.P, 1, 12);
    for (const k of L.keep) claim(k, 1, 20);
    if (L.paddockPoly) claim(L.paddockPoly, 1, 10);
    for (const s of L.stands) claim(grow(s.P, 30), 1, 0);
    const area = t.WW * t.WH, scale = Math.max(1, area / 13e6);   // 1 for today's tracks, ~7 for a full-size world

    // --- the access road: from the paddock to the edge of the map, round the circuit where it can, under it where not
    {
      const start = L.paddockPoly ? (() => { const st = L.paddock.strip, m = st[st.length >> 1]; return at(t, m[0], L.side * (m[1] + 30)); })() : at(t, 0, -L.side * (OUT + 120));
      const s0 = F.cell(start[0], start[1]);
      if (s0 >= 0) {
        const n = nx * ny, cost = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
        let hk = new Int32Array(1024), hc = new Float64Array(1024), hn = 0;
        const push = (k, c) => {
          if (hn === hk.length) { const a = new Int32Array(hn * 2), b = new Float64Array(hn * 2); a.set(hk); b.set(hc); hk = a; hc = b; }
          let i = hn++; while (i > 0) { const q = (i - 1) >> 1; if (hc[q] <= c) break; hk[i] = hk[q]; hc[i] = hc[q]; i = q; } hk[i] = k; hc[i] = c;
        };
        const pop = () => {
          const k0 = hk[0]; hn--; const lk = hk[hn], lc = hc[hn]; let i = 0;
          for (;;) { const l = 2 * i + 1; if (l >= hn) break; const r = l + 1, m = r < hn && hc[r] < hc[l] ? r : l; if (hc[m] >= lc) break; hk[i] = hk[m]; hc[i] = hc[m]; i = m; }
          hk[i] = lk; hc[i] = lc; return k0;
        };
        const wet = new Uint8Array(n); for (let k = 0; k < n; k++) wet[k] = water(F.ox + ((k % nx) + 0.5) * C, F.oy + (((k / nx) | 0) + 0.5) * C) ? 1 : 0;
        const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.42], [1, -1, 1.42], [-1, 1, 1.42], [-1, -1, 1.42]];
        cost[s0] = 0; push(s0, 0); let end = -1;
        while (hn) {
          const c = hc[0], k = pop(); if (c > cost[k]) continue;
          const x = k % nx, y = (k / nx) | 0;
          if (x === 0 || y === 0 || x === nx - 1 || y === ny - 1) { end = k; break; }
          for (let q = 0; q < 8; q++) {
            const e = NB[q], j = (y + e[1]) * nx + x + e[0], step = e[2] * (1 + (d[j] < OUT + 40 ? 40 : 0) + (occ[j] === 1 ? 6 : 0) + (wet[j] ? 3 : 0));
            if (c + step < cost[j]) { cost[j] = c + step; prev[j] = k; push(j, c + step); }
          }
        }
        if (end >= 0) {
          const cells = []; for (let k = end; k >= 0; k = prev[k]) cells.push(k);
          cells.reverse();
          const pts = cells.filter((_, j) => j % 3 === 0 || j === cells.length - 1).map((k) => [F.ox + ((k % nx) + 0.5) * C, F.oy + (Math.floor(k / nx) + 0.5) * C]);
          const sm = pts.map((p, j) => j === 0 || j === pts.length - 1 ? p : [(pts[j - 1][0] + 2 * p[0] + pts[j + 1][0]) / 4, (pts[j - 1][1] + 2 * p[1] + pts[j + 1][1]) / 4]);
          sm.unshift(start);
          // split where the road dives under the track: painted pieces and tunnel portals
          const runs = []; let cur = [];
          for (const p of sm) { if (F.dist(p[0], p[1]) < OUT + 30 || near(t, p[0], p[1])[0] < OUT + 20) { if (cur.length > 1) runs.push(cur); cur = []; } else cur.push(p); }
          if (cur.length > 1) runs.push(cur);
          for (const r of runs) { A.roads.push({ pts: r, w: 26, b: bbox(r, 30) }); for (let j = 0; j < r.length - 1; j++) { const a = r[j], b = r[j + 1], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), len = Math.hypot(b[0] - a[0], b[1] - a[1]); claim(rect((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, ang, len + 10, 40), 3, 0); } }
          A.roadPath = sm;
        }
      }
    }
    // a free rectangle somewhere: walk outward from a point in a spiral of tries
    const findRect = (cx, cy, w, h, ang, minD, onLand, tries, spread) => {
      for (let n = 0; n < tries; n++) {
        const r = spread * Math.sqrt(n / tries), a = n * 2.399, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (x < t.OX + w || y < t.OY + h || x > t.OX + t.WW - w || y > t.OY + t.WH - h) continue;
        const P = rect(x, y, ang, w, h); if (freeP(P, minD, onLand)) return { P, x, y, a: ang, w, h };
      }
      return null;
    };
    // --- car parks beside the road, full of cars
    const parkN = Math.round(Math.min(6, 2 + scale * 0.6));
    if (A.roadPath) for (let j = Math.min(4, A.roadPath.length - 2); j >= 0 && j < A.roadPath.length - 1 && A.parks.length < parkN; j += 3) {
      const a = A.roadPath[j], b = A.roadPath[Math.min(A.roadPath.length - 1, j + 1)], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      for (const s of [1]) {
        const w = 220 + Math.floor(rand() * 4) * 40, h = 140 + Math.floor(rand() * 3) * 34, f = findRect(a[0], a[1], w, h, ang, OUT + 120, decor !== "water", 50, 420);
        if (!f) continue;
        const { x, y, P } = f;
        claim(P, 3, 8);
        const cars = [], rows = Math.floor((h - 12) / 26);
        for (let r = 0; r < rows; r++) for (const side2 of [-1, 1]) for (let u = -w / 2 + 6; u < w / 2 - 6; u += 6.2) {
          if (rand() < 0.16) continue;
          const v = -h / 2 + 12 + r * 26 + (side2 > 0 ? 13 : 4.5), c = Math.cos(ang), sn = Math.sin(ang);
          cars.push([u + (rand() - 0.5) * 0.6, v, Math.floor(rand() * CARS.length)]);   // park-local: across the bay rows
        }
        A.parks.push({ P, x, y, a: ang, w, h, rows, cars, b: bbox(P, 4) }); A.clear.push(P); break;
      }
    }
    const p0 = at(t, 0, L.side * (OUT + 200)), mainAng = t.ANG[0];
    // --- a hospitality village of marquees behind the main grandstand
    {
      let f = null;
      for (const [i0, s0, spread] of [[-8, -L.side, 700], [-8, L.side, 1000], [Math.round(N * 0.1), -L.side, 1200], [-Math.round(N * 0.1), -L.side, 1200]]) {
        const q = at(t, i0, s0 * (OUT + 190)); f = findRect(q[0], q[1], 200, 110, t.ANG[wi(t, i0)], OUT + 90, true, 220, spread); if (f) break;
      }
      if (f) {
        claim(f.P, 3, 6); A.clear.push(f.P);
        const c = Math.cos(f.a), s = Math.sin(f.a), tents = [];
        for (let u = -f.w / 2 + 24; u < f.w / 2 - 10; u += 40) for (let v = -f.h / 2 + 22; v < f.h / 2 - 10; v += 34) tents.push([f.x + u * c - v * s, f.y + u * s + v * c, f.a, 30, 22]);
        A.village.push({ ...f, tents, b: bbox(f.P, 6) });
      }
    }
    // --- service buildings near the paddock: a media centre, a medical centre, sheds, a helipad
    {
      const svc = [["media", 130, 64, 34, "#2a3a4c", "#d6dde4"], ["medical", 56, 40, 16, "#f2f2f2", "#e8ecef"], ["shed", 70, 34, 18, "#8f969e", "#6f767e"], ["shed", 50, 30, 14, "#a8a092", "#857d70"]];
      for (const [kind, w, h, hh, col, roof] of svc) {
        const f = findRect(p0[0], p0[1], w + 30, h + 30, mainAng, OUT + 60, true, 220, 900);
        if (!f) continue;
        claim(f.P, 1, 10); A.clear.push(f.P);
        const P = rect(f.x, f.y, f.a, w, h), b = addBox({ x: f.x, y: f.y, a: f.a, w, d: h, P }, hh, col, roof, kind === "media" ? { windows: true } : null, kind);
        A.svcPads.push({ P: rect(f.x, f.y, f.a, w + 16, h + 16), b: bbox(f.P, 10) });
        if (kind === "medical") L.medical = b;
      }
      const hp = findRect(p0[0], p0[1], 80, 80, 0, OUT + 80, true, 200, 1000);
      if (hp) { claim(hp.P, 3, 6); A.clear.push(hp.P); A.helipads.push({ x: hp.x, y: hp.y, r: 32, b: bbox(hp.P, 4) }); }
    }
    // --- a campsite of tents and caravans (not on the harbour circuits)
    if (decor !== "water") for (let n = 0; n < Math.min(3, Math.round(scale)); n++) {
      const q = A.roadPath ? A.roadPath[Math.min(A.roadPath.length - 1, 6 + n * 10)] : p0;
      const f = findRect(q[0], q[1], 260 + rand() * 80, 180 + rand() * 60, rand() * 0.6 - 0.3, OUT + 220, true, 240, 1600);
      if (!f) continue;
      claim(f.P, 3, 10); A.clear.push(f.P);
      const c = Math.cos(f.a), s = Math.sin(f.a), items = [];
      for (let u = -f.w / 2 + 12; u < f.w / 2 - 8; u += 15) for (let v = -f.h / 2 + 12; v < f.h / 2 - 8; v += 15) {
        if (Math.abs(v) < 8 || rand() < 0.3) continue;   // a track down the middle, some gaps
        const x = f.x + (u + (rand() - 0.5) * 6) * c - (v + (rand() - 0.5) * 6) * s, y = f.y + (u + (rand() - 0.5) * 6) * s + (v + (rand() - 0.5) * 6) * c;
        items.push([x, y, f.a + (rand() - 0.5) * 0.6, rand() < 0.22 ? -1 : Math.floor(rand() * TENTS.length)]);
      }
      A.camps.push({ ...f, items, b: bbox(f.P, 6) });
    }
    // --- the city round a street circuit: blocks of buildings on a street grid, streetlamps and parked cars
    if (L.street) {
      const B = 170, ST = 34, step = B + ST, gox = t.OX + (hash(t.key) % step), goy = t.OY + ((hash(t.key) >> 8) % step), H = hash(t.key);
      const pal = BUILD.water; let nb = 0;
      for (let by = goy; by < t.OY + t.WH - step; by += step) for (let bx = gox; bx < t.OX + t.WW - step; bx += step) {
        const cx = bx + step / 2, cy = by + step / 2, P = rect(cx, cy, 0, B, B), outer = rect(cx, cy, 0, step, step);
        const dc = F.dist(cx, cy);
        if (dc > 1300 || !freeP(outer, OUT + 40, false, -C * 0.7)) continue;
        claim(outer, 3, -C * 0.7);
        const lots = [], split = rand();
        // one to four lots per block, each a building of its own height and colour
        const parts = split < 0.07 ? [] : split < 0.25 ? [[0, 0, B, B]] : split < 0.6 ? [[-B / 4, 0, B / 2, B], [B / 4, 0, B / 2, B]] : [[-B / 4, -B / 4, B / 2, B / 2], [B / 4, -B / 4, B / 2, B / 2], [-B / 4, B / 4, B / 2, B / 2], [B / 4, B / 4, B / 2, B / 2]];
        for (const [u, v, w, h] of parts) {
          const inset = 12 + rand() * 6, bw = w - inset * 2, bh = h - inset * 2; if (bw < 30 || bh < 30) continue;
          const near2 = dc < 700, hh = (near2 ? 30 : 50) + Math.floor(rand() * (near2 ? 50 : 110)), pc = pal[Math.floor(rand() * pal.length)];
          lots.push({ x: cx + u, y: cy + v, w: bw, h: bh, hh, pc, P: rect(cx + u, cy + v, 0, bw, bh), dc });
        }
        const lamps = [], parked = [];
        for (const [ex, ey, ang] of [[0, -B / 2 - 4, 0], [0, B / 2 + 4, 0], [-B / 2 - 4, 0, Math.PI / 2], [B / 2 + 4, 0, Math.PI / 2]]) {
          for (let s2 = -B / 2 + 14; s2 < B / 2 - 10; s2 += 9.5) {
            const x = cx + ex + (ang ? 0 : s2), y = cy + ey + (ang ? s2 : 0);
            if (rand() < 0.45) parked.push([x + (ang ? (ex > 0 ? 6 : -6) : 0), y + (ang ? 0 : (ey > 0 ? 6 : -6)), ang, Math.floor(rand() * CARS.length)]);
          }
          for (let s2 = -B / 2 + 20; s2 < B / 2; s2 += 60) lamps.push([cx + ex + (ang ? 0 : s2), cy + ey + (ang ? s2 : 0)]);
        }
        const trees = [];
        for (let s2 = -B / 2 + 30; s2 < B / 2 - 20; s2 += 42) if (rand() < 0.6) trees.push([cx + s2, cy - B / 2 - 1]);
        A.blocks.push({ x: cx, y: cy, B, ST, P, outer, lots, parked, lamps, b: bbox(outer, 60), dc });
        for (const [x, y] of trees) A.trees.push([x, y, 7 + rand() * 3, 0, Math.floor(rand() * 2)]);
        A.clear.push(outer);
      }
      // the nearest buildings stand up in 2.5D (props); the rest are painted roofs with their shadows
      const all = A.blocks.flatMap((bl) => bl.lots).sort((a, b) => a.dc - b.dc);
      all.forEach((lt, j) => {
        if (j < 140) { addBox({ x: lt.x, y: lt.y, a: 0, w: lt.w, d: lt.h, P: lt.P }, lt.hh, lt.pc[0], lt.pc[1], lt.hh > 70 && j % 3 === 0 ? { windows: true } : null, "city"); lt.prop = true; }
      });
      void H;
    }
    // --- a lake in the biggest open space of the park circuits
    if (decor === "park") for (let n = 0; n < Math.min(3, Math.round(scale * 0.6) + 1); n++) {
      let best = -1, bd = 0;
      for (let k = 0; k < nx * ny; k++) if (!occ[k] && d[k] > bd && d[k] < 5000) { const gx = k % nx, gy = Math.floor(k / nx); if (gx > 3 && gy > 3 && gx < nx - 4 && gy < ny - 4) { bd = d[k]; best = k; } }
      if (best < 0 || bd < OUT + 330) break;
      const cx = F.ox + ((best % nx) + 0.5) * C, cy = F.oy + (Math.floor(best / nx) + 0.5) * C, R0 = Math.min(560, bd - OUT - 200), pts = [];
      const ph = [rand() * TAU, rand() * TAU, rand() * TAU];
      for (let j = 0; j < 36; j++) { const a = j / 36 * TAU, r = R0 * (0.78 + 0.14 * Math.sin(a * 2 + ph[0]) + 0.08 * Math.sin(a * 3 + ph[1]) + 0.05 * Math.sin(a * 5 + ph[2])); pts.push([cx + Math.cos(a) * r * 1.15, cy + Math.sin(a) * r * 0.85]); }
      claim(pts, 2, 40); A.clear.push(pts);
      A.lakes.push({ pts, b: bbox(pts, 40), x: cx, y: cy, r: R0 });
    }
    // --- fields with hedgerows (park), terraced vineyards and dry pasture (rock), kept back from the circuit
    if (decor !== "water") {
      const crops = CROPS[decor] || CROPS.park, fang = (rand() - 0.5) * 0.8, ca = Math.cos(fang), sa = Math.sin(fang), FS = 300;
      const span = Math.hypot(t.WW, t.WH), cx0 = t.OX + t.WW / 2, cy0 = t.OY + t.WH / 2;
      for (let v = -span / 2; v < span / 2; v += FS) for (let u = -span / 2; u < span / 2;) {
        const w = FS * (0.7 + rand() * 0.9); u += w;
        const x = cx0 + (u - w / 2) * ca - v * sa, y = cy0 + (u - w / 2) * sa + v * ca;
        if (x < t.OX || y < t.OY || x > t.OX + t.WW || y > t.OY + t.WH) continue;
        const P = rect(x, y, fang, w - 14, FS - 14);
        if (rand() < 0.15 || !freeP(P, OUT + 300, true)) continue;
        claim(P, 4, 0);
        if (decor === "park") for (let e = 0; e < 4; e++) { const a = P[e], b = P[(e + 1) % 4], n = Math.hypot(b[0] - a[0], b[1] - a[1]) / 26; for (let j = 0; j < n; j++) if (rand() < 0.3) A.trees.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n, 7 + rand() * 6, 0, Math.floor(rand() * 3)]); }
        A.fields.push({ P, x, y, a: fang + (rand() < 0.5 ? 0 : Math.PI / 2), col: crops[Math.floor(rand() * crops.length)], rows: decor === "rock" ? 7 : 5 + Math.floor(rand() * 6), hedge: decor === "park" || rand() < 0.4, b: bbox(P, 12) });
      }
    }
    // --- hills suggested by soft light and shade, kept off the circuit itself
    if (decor !== "water") for (let n = 0; n < 60 * Math.min(4, scale); n++) {
      const x = t.OX + rand() * t.WW, y = t.OY + rand() * t.WH, dd = F.dist(x, y), r = Math.min(700, dd - OUT - 60);
      if (r < 140) continue;
      A.hills.push([x, y, r, rand() < 0.5 ? 1 : -1, [x - r, y - r, x + r, y + r]]);
    }
    // --- trees: belts behind the fences, copses in the fields' corners, singles; species and shades vary
    {
      const sp = decor === "rock" ? 19 : 17, maxN = Math.round(8000 * Math.min(4, scale)), species = TREES[decor] || TREES.park;
      const noise = (x, y) => Math.sin(x * 0.0031 + Math.sin(y * 0.0023) * 2.1) + Math.sin(y * 0.0037 - x * 0.0011 + 1.7) + 0.6 * Math.sin((x + y) * 0.0079);
      const cnt0 = A.trees.length, off = hash(t.key) & 1023, per = (C * C) / (sp * sp);
      const NN = nx * ny, stride = [7919, 104729, 1299709].find((pr) => NN % pr) || 1;   // a scrambled order, so a cap thins evenly
      for (let pass = 0; pass < 2; pass++) for (let jj = 0; jj < NN && A.trees.length - cnt0 < maxN; jj++) {
        const k = (jj * stride) % NN;
        if (occ[k] && occ[k] !== 4) continue;
        const dd = d[k]; if (dd < OUT + 45 || (pass === 0) !== (dd < 1400)) continue;   // the circuit's surroundings first
        const x0 = F.ox + (k % nx) * C, y0 = F.oy + ((k / nx) | 0) * C, nz = noise(x0 + C / 2 + off, y0 + C / 2);
        const want = occ[k] === 4 ? -9 : nz + (dd < OUT + 220 ? 0.9 : 0) - (decor === "rock" ? 0.1 : 0.6);
        if (want <= 0) continue;
        const cnt = Math.round(per * Math.min(0.85, want * 0.6) + (rand() - 0.5));
        for (let j = 0; j < cnt; j++) {
          const px = x0 + rand() * C, py = y0 + rand() * C;
          if ((decor === "water" && water(px, py)) || (dd < OUT + 90 && near(t, px, py)[0] < OUT + 30)) continue;
          const kind = decor === "rock" ? (rand() < 0.6 ? 1 : 0) : rand() < 0.12 ? 1 : 0, r = kind ? 7 + rand() * 6 : 9 + rand() * 9;
          const pk = rand(), ci = species.length > 3 ? (pk < 0.33 ? 0 : pk < 0.64 ? 1 : pk < 0.93 ? 2 : pk < 0.98 ? 3 : 4) % species.length : Math.floor(pk * species.length);
          A.trees.push([px, py, r, kind, ci]);
        }
      }
      // poplar rows along the access road on the park circuits
      if (A.roadPath && decor === "park") for (let j = 2; j < A.roadPath.length - 1; j++) {
        const a = A.roadPath[j], b = A.roadPath[j + 1], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s2 = 0; s2 < len; s2 += 22) for (const sd of [-1, 1]) {
          const x = a[0] + Math.cos(ang) * s2 - Math.sin(ang) * 24 * sd, y = a[1] + Math.sin(ang) * s2 + Math.cos(ang) * 24 * sd, k = F.cell(x, y);
          if (k >= 0 && !occ[k] && d[k] > OUT + 40) A.trees.push([x, y, 6 + rand() * 2, 2, Math.floor(rand() * 2)]);
        }
      }
    }
    // rock outcrops and scree on the mountain circuits
    A.rocks = [];
    if (decor === "rock") for (let k = 0; k < nx * ny; k++) {
      if (occ[k] || d[k] < OUT + 70 || rand() > 0.05) continue;
      const x0 = F.ox + (k % nx) * C, y0 = F.oy + ((k / nx) | 0) * C, n = 2 + Math.floor(rand() * 6);
      for (let j = 0; j < n; j++) A.rocks.push([x0 + rand() * C, y0 + rand() * C, 3 + rand() * (j ? 6 : 13), rand() * TAU]);
    }
    A.rockBox = A.rocks.map(([x, y, r]) => [x - r - 20, y - r - 20, x + r + 20, y + r + 20]);
    // spatial buckets for the painters (tiles paint only what touches them)
    const T = A.trees.map((tr) => [tr[0] - tr[2] - 30, tr[1] - tr[2] - 30, tr[0] + tr[2] + 30, tr[1] + tr[2] + 30]);
    A.treeBox = T;
    return A;
  }

  // ---------------------------------------------------------------- props(t, ctx): the 2.5D boxes
  function props(t, ctx) {
    const L = layout(t); if (!L || !ctx || !ctx.add) return;
    // the renderer's own scenery that would stand in ours goes now, before any shadow is painted (when the props list
    // is handed to us; otherwise on the first paintWorld)
    if (Array.isArray(ctx.props)) clearPlot(t, L, ctx.props);
    for (const b of L.boxes) ctx.add(b);
    t.crowd = new Float32Array(L.crowd);
    const stands = L.foot.filter((f) => f.kind === "stand"), keepLamp = ([x, y]) => !inPit(t, L, x, y, 0, BARRIER + 4) && !within(stands, x, y, 4);
    if (t._gpsLamps !== L) { t.lamps = (t.lamps || L.baseLamps).filter(keepLamp).concat(L.lamps); t._gpsLamps = L; }
  }

  // ---------------------------------------------------------------- paintWorld(g, t, o): the static picture
  // Does the ground module paint this itself? (its exported flags; without any, it leaves these to the scenery)
  function groundOwns(k) {
    const FG = root.KerbsideFormulaGround, f = FG && (FG.flags || FG.FLAGS || FG.owns || FG.paints);
    return !!(f && (Array.isArray(f) ? f.includes(k) : f[k]));
  }
  function clearPlot(t, L, list) {   // remove the base scenery that would stand inside our buildings or on the pit apron
    list = list || t.props; if (!list) return;
    const builds = L.foot.filter((f) => f.kind !== "stand"), stands = L.foot.filter((f) => f.kind === "stand"), F = t._gpsDF;
    if (L._cleared === list) return;
    L._cleared = list;
    for (let j = list.length - 1; j >= 0; j--) {
      const p = list[j]; if (p.gps) continue;
      if (p.k === "box" && (p.plinth || p.tunnel || p.bridge)) continue;
      let drop = !!(p.gantry || p.stand);
      if (!drop) {
        const r = p.k === "box" ? Math.hypot(p.w || 0, p.d || 0) / 2 : (p.r || 10);
        drop = within(builds, p.x, p.y, r + 4) || within(stands, p.x, p.y, r + 26) || within(L.pads, p.x, p.y, r * 0.6)
          || inPit(t, L, p.x, p.y, 0, BARRIER + r) || (L.bridges || []).some((br) => distPoly(rect(br.x, br.y, br.a, 16 + 2 * r, 2 * BARRIER + 140), p.x, p.y) === 0)
          || (!!F && (() => { const k = F.cell(p.x, p.y); return k >= 0 && F.occ[k] >= 2; })());
      }
      if (drop) list.splice(j, 1);
    }
  }
  const poly = (g, P) => { g.beginPath(); P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  function strip(g, t, idx, l) { g.beginPath(); idx.forEach((i, j) => { const [x, y] = at(t, i, l); j ? g.lineTo(x, y) : g.moveTo(x, y); }); }
  // ---------------------------------------------------------------- Painting the landscape (static, tile by tile)
  const smooth = (g, P) => {   // a closed curve through the midpoints of a polygon's edges
    const n = P.length, m = (i) => [(P[i][0] + P[(i + 1) % n][0]) / 2, (P[i][1] + P[(i + 1) % n][1]) / 2], s = m(n - 1);
    g.beginPath(); g.moveTo(s[0], s[1]); for (let i = 0; i < n; i++) { const e = m(i); g.quadraticCurveTo(P[i][0], P[i][1], e[0], e[1]); } g.closePath();
  };
  const quadPath = (g, x, y, a, w, h) => { const c = Math.cos(a), s = Math.sin(a), hw = w / 2, hh = h / 2;
    g.moveTo(x - hw * c + hh * s, y - hw * s - hh * c); g.lineTo(x + hw * c + hh * s, y + hw * s - hh * c); g.lineTo(x + hw * c - hh * s, y + hw * s + hh * c); g.lineTo(x - hw * c - hh * s, y - hw * s + hh * c); g.closePath(); };
  function paintLand(g, t, L, o, vis) {
    const A = L.land; if (!A) return;
    const sun = o.sun || [0.55, 0.75], night = o.tod === "night", shadowCol = night ? "rgba(0,0,0,0.16)" : "rgba(10,20,40,0.24)";
    // hills: broad light and shade
    for (const [x, y, r, sg, b] of A.hills) {
      if (!vis(b)) continue;
      const gr = g.createRadialGradient(x - sun[0] * r * 0.3 * sg, y - sun[1] * r * 0.3 * sg, 0, x, y, r);
      gr.addColorStop(0, sg > 0 ? "rgba(255,250,210,0.09)" : "rgba(10,30,10,0.11)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    // fields: crop rows inside hedgerows
    for (const f of A.fields) {
      if (!vis(f.b)) continue;
      g.fillStyle = f.col; poly(g, f.P); g.fill();
      g.save(); poly(g, f.P); g.clip();
      const c = Math.cos(f.a), s = Math.sin(f.a), R0 = Math.hypot(f.b[2] - f.b[0], f.b[3] - f.b[1]) / 2 + 10;
      g.strokeStyle = "rgba(40,30,10,0.13)"; g.lineWidth = f.rows * 0.45; g.beginPath();
      for (let v = -R0; v < R0; v += f.rows) { g.moveTo(f.x - R0 * c - v * s, f.y - R0 * s + v * c); g.lineTo(f.x + R0 * c - v * s, f.y + R0 * s + v * c); }
      g.stroke();
      g.fillStyle = "rgba(255,255,220,0.06)"; g.beginPath(); g.ellipse(f.x + c * 30, f.y + s * 30, 90, 50, f.a, 0, TAU); g.fill();
      g.restore();
      if (f.hedge) { poly(g, f.P); g.strokeStyle = "#2e4f24"; g.lineWidth = 7; g.stroke(); poly(g, f.P); g.strokeStyle = "#456f32"; g.lineWidth = 3; g.stroke(); }
      else { poly(g, f.P); g.strokeStyle = "rgba(60,50,30,0.35)"; g.lineWidth = 2; g.stroke(); }
    }
    // lakes: a sandy shore, reeds, deep water in the middle
    for (const k of A.lakes) {
      if (!vis(k.b)) continue;
      smooth(g, k.pts); g.strokeStyle = "#b7ad86"; g.lineWidth = 26; g.stroke();
      g.strokeStyle = "#5c7d39"; g.lineWidth = 12; g.stroke();
      g.fillStyle = "#2f7088"; g.fill();
      const inner = k.pts.map(([x, y]) => [k.x + (x - k.x) * 0.72, k.y + (y - k.y) * 0.72]);
      smooth(g, inner); g.fillStyle = "#245d74"; g.fill();
      g.strokeStyle = "rgba(255,255,255,0.18)"; g.lineWidth = 1.5; g.beginPath();
      for (let j = 0; j < 14; j++) { const a = j * 2.4, r = k.r * 0.5 * ((j * 37) % 10) / 10, x = k.x + Math.cos(a) * r, y = k.y + Math.sin(a) * r * 0.7; g.moveTo(x - 12, y); g.quadraticCurveTo(x, y - 3, x + 12, y); }
      g.stroke();
    }
    // the city: streets, pavements and courtyards, the distant buildings as roofs (the near ones are props); every
    // layer is one path for all the blocks in view
    const BL = A.blocks.filter((bl) => vis(bl.b));
    if (BL.length) {
      const rectP = (x0, y0, x1, y1) => { g.moveTo(x0, y0); g.lineTo(x1, y0); g.lineTo(x1, y1); g.lineTo(x0, y1); g.closePath(); };
      const layer = (col, fn) => { g.fillStyle = col; g.beginPath(); for (const bl of BL) fn(bl); g.fill(); };
      layer("#46494e", (bl) => { const h = (bl.B + bl.ST) / 2; rectP(bl.x - h, bl.y - h, bl.x + h, bl.y + h); });
      layer("#aca79c", (bl) => { const h = bl.B / 2 + 5; rectP(bl.x - h, bl.y - h, bl.x + h, bl.y + h); });
      layer("#8f8b83", (bl) => { const h = bl.B / 2; rectP(bl.x - h, bl.y - h, bl.x + h, bl.y + h); });
      layer("#4f7a3a", (bl) => { if (!bl.lots.length) { const h = bl.B / 2 - 10; rectP(bl.x - h, bl.y - h, bl.x + h, bl.y + h); } });
      g.strokeStyle = "rgba(255,255,255,0.45)"; g.lineWidth = 1.4; g.setLineDash([10, 10]); g.beginPath();
      for (const bl of BL) { const h = (bl.B + bl.ST) / 2, x0 = bl.x - h, y0 = bl.y - h; g.moveTo(x0, y0); g.lineTo(x0 + 2 * h, y0); g.moveTo(x0, y0); g.lineTo(x0, y0 + 2 * h); }
      g.stroke(); g.setLineDash([]);
      layer("rgba(255,255,255,0.55)", (bl) => { const h = (bl.B + bl.ST) / 2, x0 = bl.x - h, y0 = bl.y - h; for (let k = -10; k <= 10; k += 5) rectP(x0 + k - 1.2, y0 + bl.ST / 2 + 4, x0 + k + 1.2, y0 + bl.ST / 2 + 16); });
      const sun = o.sun || [0.55, 0.75], lots = []; for (const bl of BL) for (const lt of bl.lots) if (!lt.prop) lots.push(lt);
      g.fillStyle = o.tod === "night" ? "rgba(0,0,0,0.16)" : "rgba(10,20,40,0.26)"; g.beginPath();
      for (const lt of lots) {   // the shadow of an axis-aligned block: its outline swept along the sun
        const sx = sun[0] * lt.hh * 0.5, sy = sun[1] * lt.hh * 0.5, x0 = lt.x - lt.w / 2, y0 = lt.y - lt.h / 2, x1 = lt.x + lt.w / 2, y1 = lt.y + lt.h / 2;
        g.moveTo(x0, y0); g.lineTo(x1, y0); g.lineTo(x1 + sx, y0 + sy); g.lineTo(x1 + sx, y1 + sy); g.lineTo(x0 + sx, y1 + sy); g.lineTo(x0, y1); g.closePath();
      }
      g.fill();
      const byCol = new Map(); for (const lt of lots) { if (!byCol.has(lt.pc[1])) byCol.set(lt.pc[1], []); byCol.get(lt.pc[1]).push(lt); }
      for (const [col, list] of byCol) { g.fillStyle = col; g.beginPath(); for (const lt of list) rectP(lt.x - lt.w / 2, lt.y - lt.h / 2, lt.x + lt.w / 2, lt.y + lt.h / 2); g.fill(); }
      g.fillStyle = "rgba(255,255,255,0.12)"; g.beginPath(); for (const lt of lots) rectP(lt.x - lt.w / 2 + 4, lt.y - lt.h / 2 + 4, lt.x + lt.w / 2 - 4, lt.y + lt.h / 2 - 4); g.fill();
      g.fillStyle = "rgba(0,0,0,0.18)"; g.beginPath(); for (const lt of lots) { rectP(lt.x - 6, lt.y - 4, lt.x + 2, lt.y + 2); rectP(lt.x + 8, lt.y + 6, lt.x + 13, lt.y + 11); } g.fill();
      // street furniture: lamp posts on the pavements (their shadows too), bins and kiosks now and then
      g.fillStyle = "rgba(10,20,40,0.22)"; g.beginPath(); for (const bl of BL) for (const [x, y] of bl.lamps) { g.moveTo(x, y); g.lineTo(x + sun[0] * 14, y + sun[1] * 14); g.lineTo(x + sun[0] * 14 + 1.2, y + sun[1] * 14 + 1.2); g.lineTo(x + 1.2, y + 1.2); g.closePath(); } g.fill();
      g.fillStyle = "#2b2d31"; g.beginPath(); for (const bl of BL) for (const [x, y] of bl.lamps) rectP(x - 1.4, y - 1.4, x + 1.4, y + 1.4); g.fill();
      g.fillStyle = "#d9d3c2"; g.beginPath(); for (const bl of BL) if ((Math.round(bl.x + bl.y) & 3) === 0) { const x = bl.x - bl.B / 2 + 8, y = bl.y - bl.B / 2 - 1; rectP(x, y - 3, x + 9, y + 3); } g.fill();
    }
    // the access road (its pieces between tunnels under the track), verges and markings
    for (const r of A.roads) {
      if (!vis(r.b)) continue;
      const path = () => { g.beginPath(); r.pts.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y))); };
      g.lineJoin = "round"; g.lineCap = "butt";
      path(); g.strokeStyle = "rgba(120,112,90,0.55)"; g.lineWidth = r.w + 10; g.stroke();
      path(); g.strokeStyle = "#4b4e53"; g.lineWidth = r.w; g.stroke();
      path(); g.strokeStyle = "rgba(255,255,255,0.5)"; g.lineWidth = 1.4; g.setLineDash([12, 12]); g.stroke(); g.setLineDash([]);
      for (const e of [r.pts[0], r.pts[r.pts.length - 1]]) if (L.land && e !== A.roadPath[A.roadPath.length - 1] && near(t, e[0], e[1])[0] < OUT + 80) { g.fillStyle = "#1c1d20"; g.beginPath(); g.arc(e[0], e[1], r.w * 0.55, 0, TAU); g.fill(); }
    }
    // service pads, the hospitality village, the helipad
    for (const p of A.svcPads) if (vis(p.b)) { g.fillStyle = "#9c9d9a"; poly(g, p.P); g.fill(); }
    for (const v of A.village) {
      if (!vis(v.b)) continue;
      g.fillStyle = "#c9c2ad"; poly(g, v.P); g.fill();
      g.fillStyle = shadowCol; g.beginPath(); for (const [x, y, a, w, h] of v.tents) quadPath(g, x + sun[0] * 6, y + sun[1] * 6, a, w, h); g.fill();
      for (const [x, y, a, w, h] of v.tents) {
        g.fillStyle = "#f4f2ec"; g.beginPath(); quadPath(g, x, y, a, w, h); g.fill();
        g.fillStyle = "rgba(0,0,0,0.12)"; g.beginPath(); quadPath(g, x - Math.sin(a) * h / 4, y + Math.cos(a) * h / 4, a, w, h / 2); g.fill();
      }
    }
    for (const hp of A.helipads) {
      if (!vis(hp.b)) continue;
      g.fillStyle = "#5d6064"; g.beginPath(); g.arc(hp.x, hp.y, hp.r, 0, TAU); g.fill();
      g.strokeStyle = "#f2f2f2"; g.lineWidth = 2; g.beginPath(); g.arc(hp.x, hp.y, hp.r - 5, 0, TAU); g.stroke();
      g.fillStyle = "#f2c230"; g.fillRect(hp.x - 9, hp.y - 11, 4, 22); g.fillRect(hp.x + 5, hp.y - 11, 4, 22); g.fillRect(hp.x - 5, hp.y - 2, 10, 4);
    }
    // car parks: bays and rows of cars
    for (const p of A.parks) {
      if (!vis(p.b)) continue;
      g.fillStyle = "#55585d"; poly(g, p.P); g.fill(); poly(g, p.P); g.strokeStyle = "rgba(0,0,0,0.25)"; g.lineWidth = 3; g.stroke();
      const c = Math.cos(p.a), s = Math.sin(p.a);
      g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 0.8; g.beginPath();
      for (let r = 0; r < p.rows; r++) for (let u = -p.w / 2 + 6 - 3.1; u < p.w / 2 - 6; u += 6.2) { const v0 = -p.h / 2 + 12 + r * 26, v1 = v0 + 17.5; g.moveTo(p.x + u * c - v0 * s, p.y + u * s + v0 * c); g.lineTo(p.x + u * c - v1 * s, p.y + u * s + v1 * c); }
      g.stroke();
    }
    // cars: rectangles in each car park's own frame, and along the city kerbs (axis-aligned there)
    const carSet = (list, local) => {
      const sh = sun.map((v) => v * 2);
      g.fillStyle = shadowCol; for (const c of list) { const [u, v, a] = local ? [c[0], c[1], 1] : c; const w = a ? 4.6 : 9.2, h = a ? 9.2 : 4.6; g.fillRect(u - w / 2 + (local ? 0 : sh[0]), v - h / 2 + (local ? 1.5 : sh[1]), w, h); }
      const by = CARS.map(() => []); for (const c of list) by[local ? c[2] : c[3]].push(c);
      by.forEach((l2, ci) => { if (!l2.length) return; g.fillStyle = CARS[ci]; for (const c of l2) { const [u, v, a] = local ? [c[0], c[1], 1] : c; const w = a ? 4.2 : 8.8, h = a ? 8.8 : 4.2; g.fillRect(u - w / 2, v - h / 2, w, h); } });
      g.fillStyle = "rgba(20,26,34,0.5)"; for (const c of list) { const [u, v, a] = local ? [c[0], c[1], 1] : c; const w = a ? 3.4 : 3.6, h = a ? 3.6 : 3.4; g.fillRect(u - w / 2, v - h / 2, w, h); }
    };
    for (const p of A.parks) {
      if (!vis(p.b) || !p.cars.length) continue;
      g.save(); g.translate(p.x, p.y); g.rotate(p.a); carSet(p.cars, true); g.restore();
    }
    const parked = []; for (const bl of A.blocks) if (vis(bl.b)) for (const cr of bl.parked) parked.push(cr);
    if (parked.length) carSet(parked, false);
    // campsites: worn grass, tents and caravans
    for (const cp of A.camps) {
      if (!vis(cp.b)) continue;
      g.fillStyle = "rgba(150,140,92,0.28)"; smooth(g, grow(cp.P, 10)); g.fill();
      g.fillStyle = "rgba(170,160,120,0.6)"; g.beginPath(); quadPath(g, cp.x, cp.y, cp.a, cp.w - 10, 7); g.fill();
      g.fillStyle = shadowCol; g.beginPath(); for (const [x, y, a, k] of cp.items) quadPath(g, x + sun[0] * 2.5, y + sun[1] * 2.5, a, k < 0 ? 11 : 7, k < 0 ? 5 : 6); g.fill();
      for (const [x, y, a, k] of cp.items) {
        g.fillStyle = k < 0 ? "#efefe8" : TENTS[k]; g.beginPath(); quadPath(g, x, y, a, k < 0 ? 11 : 7, k < 0 ? 5 : 6); g.fill();
        if (k >= 0) { g.strokeStyle = "rgba(0,0,0,0.25)"; g.lineWidth = 0.8; g.beginPath(); g.moveTo(x - Math.cos(a) * 3.5, y - Math.sin(a) * 3.5); g.lineTo(x + Math.cos(a) * 3.5, y + Math.sin(a) * 3.5); g.stroke(); }
      }
    }
  }
  // catch fencing on posts along the straights: from the air, a thin rail, its posts and a soft shadow
  function paintFences(g, L, o, vis) {
    const sun = o.sun || [0.55, 0.75];
    for (const f of L.fenceLines || []) {
      if (!vis(f.b)) continue;
      const P = f.pts;
      g.beginPath(); P.forEach(([x, y], i) => (i ? g.lineTo(x + sun[0] * 11, y + sun[1] * 11) : g.moveTo(x + sun[0] * 11, y + sun[1] * 11)));
      g.strokeStyle = o.tod === "night" ? "rgba(0,0,0,0.1)" : "rgba(10,20,40,0.13)"; g.lineWidth = 2.5; g.stroke();
      g.beginPath(); P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokeStyle = "rgba(205,210,214,0.8)"; g.lineWidth = 1; g.stroke();
      g.fillStyle = "#4a4e54";
      for (let j = 0; j < P.length - 1; j++) { const a = P[j], b = P[j + 1], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12)); for (let k = 0; k < n; k++) g.fillRect(a[0] + (b[0] - a[0]) * k / n - 1, a[1] + (b[1] - a[1]) * k / n - 1, 2, 2); }
    }
  }
  function paintRocks(g, L, o, vis) {
    const A = L.land; if (!A || !A.rocks || !A.rocks.length) return;
    const sun = o.sun || [0.55, 0.75], list = A.rocks.filter((_, i) => vis(A.rockBox[i]));
    if (!list.length) return;
    const shape = (x, y, r, a, f, ox, oy) => { g.moveTo(x + ox + Math.cos(a) * r * f, y + oy + Math.sin(a) * r * f); for (let j = 1; j < 7; j++) { const b = a + j * TAU / 7, rr = r * f * (0.75 + 0.25 * Math.sin(j * 2.3 + a)); g.lineTo(x + ox + Math.cos(b) * rr, y + oy + Math.sin(b) * rr); } g.closePath(); };
    g.fillStyle = "rgba(20,20,10,0.28)"; g.beginPath(); for (const [x, y, r, a] of list) shape(x, y, r, a, 1, sun[0] * r * 0.7, sun[1] * r * 0.7); g.fill();
    for (const [col, f, k] of [["#6f6a60", 1, 0], ["#8f897c", 0.75, 0.2], ["#b3ac9e", 0.4, 0.4]]) { g.fillStyle = col; g.beginPath(); for (const [x, y, r, a] of list) shape(x, y, r, a, f, -sun[0] * r * k, -sun[1] * r * k); g.fill(); }
  }
  // trees: shadows first, then each species' canopy in three tones lit from the sun's side
  // Trees are stamped from small cached sprites (shadow and three-tone canopy, lit from the sun's side): one per
  // species, kind and whole-unit radius, made once per sun angle.
  const treeSprites = new Map();
  function treeSprite(pal, kind, r, sun, night) {
    const key = pal[0] + kind + r + sun[0].toFixed(2) + sun[1].toFixed(2) + (night ? "n" : "");
    let sp = treeSprites.get(key); if (sp) return sp;
    const l = r * (kind === 2 ? 2.6 : 1.1), pad = 2, S0 = Math.ceil(r + Math.max(Math.abs(sun[0]), Math.abs(sun[1])) * l + pad), size = S0 * 2, PX = 2;
    const cv = root.document.createElement("canvas"); cv.width = cv.height = size * PX;
    const g = cv.getContext("2d"); g.scale(PX, PX); g.translate(S0, S0);
    g.fillStyle = night ? "rgba(0,0,0,0.18)" : "rgba(10,25,20,0.3)"; g.beginPath(); g.ellipse(sun[0] * l, sun[1] * l, r, r * 0.85, 0, 0, TAU); g.fill();
    for (let tone = 0; tone < 3; tone++) {
      const f = tone === 0 ? 1 : tone === 1 ? 0.72 : 0.36, ox = -sun[0] * r * tone * 0.18, oy = -sun[1] * r * tone * 0.18;
      g.fillStyle = pal[tone]; g.beginPath();
      if (kind === 1) { const R2 = r * f, n = 7; g.moveTo(ox + R2, oy); for (let j = 1; j <= n * 2; j++) { const a = j * Math.PI / n, rr = j % 2 ? R2 * 0.62 : R2; g.lineTo(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr); } }
      else { g.arc(ox, oy, r * f, 0, TAU); if (tone === 0) for (let j = 0; j < 5; j++) { const a = j * 1.26; g.moveTo(Math.cos(a) * r * 0.72 + r * 0.32, Math.sin(a) * r * 0.72); g.arc(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72, r * 0.32, 0, TAU); } }
      g.fill();
    }
    sp = { cv, S0, size }; treeSprites.set(key, sp); return sp;
  }
  function paintTrees(g, L, o, vis) {
    const A = L.land; if (!A || !A.trees.length || !root.document) return;
    const sun = o.sun || [0.55, 0.75], sp = TREES[L.decor] || TREES.park, night = o.tod === "night";
    for (let i = 0; i < A.trees.length; i++) {
      if (!vis(A.treeBox[i])) continue;
      const [x, y, r, k, c] = A.trees[i], s = treeSprite(sp[c % sp.length], k, Math.max(4, Math.round(r)), sun, night);
      g.drawImage(s.cv, x - s.S0, y - s.S0, s.size, s.size);
    }
  }

  function paintWorld(g, t, o) {
    const L = layout(t); if (!L || !g) return;
    o = o || {};
    const S = L.S, tod = o.tod || "day", sun = o.sun || [0.55, 0.75], side = L.side;
    clearPlot(t, L);
    const tile = o.tile && isFinite(o.tile.x) ? o.tile : null;   // painting one tile: skip what doesn't touch it
    const vis = (b) => !tile || !(b[2] < tile.x || b[0] > tile.x + tile.w || b[3] < tile.y || b[1] > tile.y + tile.h);
    g.save(); g.lineJoin = "round"; g.lineCap = "butt";
    paintLand(g, t, L, o, vis);
    g.lineJoin = "round"; g.lineCap = "butt";
    // pads: concrete (a quay on the harbour circuits) under the buildings and stands, asphalt in the paddock
    const padCol = S.pad, edge = S.quay ? "#5d5a53" : "rgba(0,0,0,0.18)";
    const padPolys = L.pads.map((p) => ccw(p.P));
    if (L.paddockPoly) {
      const P = L.paddockPoly;
      g.fillStyle = edge; poly(g, grow(P, 3)); g.fill();
      g.fillStyle = S.paddock; poly(g, P); g.fill();
    }
    for (const P of padPolys) { g.fillStyle = edge; poly(g, grow(P, 3)); g.fill(); }
    for (const P of padPolys) { g.fillStyle = padCol; poly(g, P); g.fill(); }
    if (S.quay) {   // bollards along the quay edges
      g.fillStyle = "#2b2d31";
      for (const P of padPolys) for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length], n = Math.hypot(b[0] - a[0], b[1] - a[1]) / 30; for (let s = 0.5; s < n; s++) { g.beginPath(); g.arc(a[0] + (b[0] - a[0]) * s / n, a[1] + (b[1] - a[1]) * s / n, 1.8, 0, TAU); g.fill(); } }
    }
    // paddock markings: parking bays and a walkway line
    if (L.paddock) {
      g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 1.5;
      for (const [i, f] of L.paddock.strip) if (i % 4 === 0 && f > L.paddock.lo + 90) { const [x0, y0] = at(t, i, side * (L.paddock.lo + 74)), [x1, y1] = at(t, i, side * (L.paddock.lo + 90)); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
      g.setLineDash([14, 10]); strip(g, t, L.paddock.strip.map(([i]) => i), side * (L.paddock.lo + 66)); g.strokeStyle = "rgba(255,230,120,0.4)"; g.lineWidth = 2; g.stroke(); g.setLineDash([]);
    }
    // the apron between the pit lane and the barrier (the garages' forecourt)
    if (L.apron) {
      const idx = []; for (let k = L.apron[0]; k <= L.apron[1]; k++) idx.push(wi(t, L.iIn + k));
      strip(g, t, idx, side * (TW / 2 + 82)); g.strokeStyle = "#a6a8ab"; g.lineWidth = 28; g.stroke();
      g.strokeStyle = "rgba(0,0,0,0.12)"; g.lineWidth = 1;
      for (let j = 0; j < idx.length; j += 2) { const [x0, y0] = at(t, idx[j], side * (TW / 2 + 68.5)), [x1, y1] = at(t, idx[j], side * (TW / 2 + 95.5)); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
    }
    // painted run-off: tarmac with a striped edge and a coloured band, brand names along it (unless the ground does it)
    const [cA, cB, cC] = L.stripe;
    if (!groundOwns("runoff")) for (const r of L.runoff) {
      strip(g, t, r.idx, r.s * (TW / 2 + 42)); g.strokeStyle = "#5c6066"; g.lineWidth = 52; g.stroke();
      strip(g, t, r.idx, r.s * (TW / 2 + 31)); g.strokeStyle = cC; g.lineWidth = 6; g.stroke();
      strip(g, t, r.idx, r.s * (TW / 2 + 66)); g.strokeStyle = "rgba(255,255,255,0.7)"; g.lineWidth = 2.5; g.stroke();
      for (let j = 0; j < r.idx.length - 1; j++) {   // blocks of the striped edge
        const i = r.idx[j], q = r.idx[j + 1], a0 = at(t, i, r.s * (TW / 2 + 17)), a1 = at(t, q, r.s * (TW / 2 + 17)), b0 = at(t, i, r.s * (TW / 2 + 25)), b1 = at(t, q, r.s * (TW / 2 + 25));
        g.fillStyle = Math.floor(i / 2) % 2 ? cA : cB; poly(g, [a0, a1, b1, b0]); g.fill();
      }
    }
    g.font = '700 20px "Rajdhani", system-ui, sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
    if (!groundOwns("runoff")) for (const lg of L.logos) {
      const [x, y] = at(t, lg.i, lg.s * (TW / 2 + 49)); g.save(); g.translate(x, y); g.rotate(t.ANG[lg.i]);
      g.fillStyle = "rgba(255,255,255,0.55)"; g.fillText(lg.text, 0, 0); g.restore();
    }
    // tyre walls: a coloured belt facing the track, two rows of tyres behind it
    if (!groundOwns("tyres")) for (const b of L.belts) { strip(g, t, b.idx, b.s * (TW / 2 + 77.5)); g.strokeStyle = "rgba(0,0,0,0.3)"; g.lineWidth = 5; g.stroke(); strip(g, t, b.idx, b.s * (TW / 2 + 77)); g.strokeStyle = L.belt; g.lineWidth = 3.5; g.stroke(); }
    if (!groundOwns("tyres")) for (const [x, y] of L.tyres) { g.fillStyle = "#17181a"; g.beginPath(); g.arc(x, y, 3.8, 0, TAU); g.fill(); g.fillStyle = "#34373b"; g.beginPath(); g.arc(x - 0.6, y - 0.6, 1.7, 0, TAU); g.fill(); }
    // sausage kerbs on the inside of the chicanes
    if (!groundOwns("sausages")) for (const s of L.sausages) {
      g.save(); g.translate(s.x, s.y); g.rotate(s.a);
      g.fillStyle = "rgba(0,0,0,0.3)"; g.beginPath(); g.ellipse(1.5, 2, 16, 4.6, 0, 0, TAU); g.fill();
      g.fillStyle = "#f2c230"; g.beginPath(); g.ellipse(0, 0, 16, 4.2, 0, 0, TAU); g.fill();
      g.fillStyle = "#1b1b1d"; for (let u = -11; u <= 11; u += 5.5) g.fillRect(u - 1.2, -3.6, 2.4, 7.2);
      g.fillStyle = "rgba(255,255,255,0.35)"; g.fillRect(-13, -2.8, 26, 1.2);
      g.restore();
    }
    // the start line and the numbered grid boxes
    { const s = L.startLine; g.save(); g.translate(s.x, s.y); g.rotate(s.a); g.fillStyle = "rgba(250,250,250,0.92)"; g.fillRect(-2.5, -TW / 2 + 3, 5, TW - 6); g.restore(); }
    for (const s of L.grid) {
      g.save(); g.translate(s.x, s.y); g.rotate(s.a);
      g.strokeStyle = "rgba(255,255,255,0.85)"; g.lineWidth = 3;
      g.beginPath(); g.moveTo(10, -16); g.lineTo(28, -16); g.lineTo(28, 16); g.lineTo(10, 16); g.stroke();
      g.rotate(Math.PI / 2); g.fillStyle = "rgba(255,255,255,0.75)"; g.font = '700 15px "Rajdhani", system-ui, sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(String(s.n), 0, 26); g.restore();
    }
    // the harbour's animated glints skip water cells our quays now cover (the renderer caches them on t.water)
    if (S.quay) {
      const m = t.water instanceof Map ? t.water : (t.water = new Map()), cell = 90;
      for (const P of padPolys.concat(L.paddockPoly ? [L.paddockPoly] : [])) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        for (let x = x0 - cell; x <= x1 + cell; x += 22) for (let y = y0 - cell; y <= y1 + cell; y += 22) if (inPoly(P, x, y) || edgeDist(P, x, y) < 30) m.set(((x / cell) | 0) * 100003 + ((y / cell) | 0), false);
      }
    }
    // shadows: our boxes again where the pads covered them, and the stands, gantry and fences we draw live
    g.fillStyle = tod === "night" ? "rgba(0,0,0,0.16)" : "rgba(10,20,40,0.26)";
    const shadow = (P, hgt) => { const sx = sun[0] * hgt * 0.5, sy = sun[1] * hgt * 0.5; poly(g, hull(P.concat(P.map(([x, y]) => [x + sx, y + sy])))); g.fill(); };
    g.save(); g.beginPath();
    const A = L.land || { blocks: [], parks: [], svcPads: [] };
    for (const P of padPolys.concat(L.paddockPoly ? [L.paddockPoly] : [], A.blocks.filter((b) => vis(b.b)).map((b) => ccw(b.outer)), A.parks.filter((p) => vis(p.b)).map((p) => ccw(p.P)), A.svcPads.map((p) => ccw(p.P)))) { P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); }
    g.clip();
    for (const b of L.boxes) { const R0 = rect(b.x, b.y, b.a, b.w, b.d); if (vis(bbox(R0, b.h * 0.6 + 10))) shadow(R0, b.h); }
    g.restore();
    for (const st of L.stands) shadow(st.P, st.h + (st.canopy ? 14 : 0));
    { const G0 = L.gantry, a = at(t, G0.i, G0.l0), b = at(t, G0.i, G0.l1), an = t.ANG[0], c = Math.cos(an) * 5, s = Math.sin(an) * 5; shadow([[a[0] - c, a[1] - s], [a[0] + c, a[1] + s], [b[0] + c, b[1] + s], [b[0] - c, b[1] - s]], G0.h); }
    g.strokeStyle = tod === "night" ? "rgba(0,0,0,0.1)" : "rgba(10,20,40,0.14)"; g.lineWidth = 3;
    for (const f of L.fences) { g.beginPath(); f.pts.forEach(([x, y], i) => (i ? g.lineTo(x + sun[0] * 9, y + sun[1] * 9) : g.moveTo(x + sun[0] * 9, y + sun[1] * 9))); g.stroke(); }
    // gantry leg footings
    g.fillStyle = "#3a3d42"; for (const l of [L.gantry.l0, L.gantry.l1]) { const [x, y] = at(t, 0, l); g.fillRect(x - 4, y - 4, 8, 8); }
    paintFences(g, L, o, vis);
    paintRocks(g, L, o, vis);
    paintTrees(g, L, o, vis);
    g.restore();
  }

  // ---------------------------------------------------------------- drawLive(ctx, race, o): every frame
  const teamCache = new WeakMap();
  function teamColours(race) {
    let v = teamCache.get(race); if (v) return v;
    const seen = new Set(); v = [];
    for (const c of race.cars || []) {
      const tm = (c.f && c.f.team) || (c.formula && c.formula.team) || c.team || c.id;
      if (seen.has(tm) || c.sc || c.safetyCar) continue; seen.add(tm); v.push((c.look && c.look.paint) || c.color || "#888888");
    }
    v = v.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 10); teamCache.set(race, v); return v;
  }
  function garageTeams(race, L, t) {   // which garages are open, and in whose colours (next to each team's pit box)
    const key = "_gpsGar"; if (race[key] && race[key].L === L) return race[key].m;
    const cols = teamColours(race), m = new Map(), k0 = wi(t, L.iBox - L.iIn), taken = new Set();
    cols.forEach((col, j) => {
      const kt = Math.max(11, Math.min(L.len - 11, Math.round(k0 + (j - (cols.length - 1) / 2) * 3)));
      let best = -1, bd = Infinity;
      L.garages.forEach((gr, n) => { const d = Math.abs(gr.k - kt); if (!taken.has(n) && d < bd) { bd = d; best = n; } });
      if (best >= 0) { taken.add(best); m.set(best, col); }
    });
    try { Object.defineProperty(race, key, { value: { L, m }, enumerable: false, configurable: true, writable: true }); } catch (e) { /* frozen */ }
    return m;
  }
  function litCount(race) { return race && race.state === "lights" ? Math.max(0, Math.min(5, Math.floor(num(race.lightsT, 0) / LIGHT_STEP))) : 0; }

  function drawLive(ctx, race, o) {
    const t = race && race.trk; if (!t || !t.gp || !ctx) return;
    const L = layout(t); if (!L) return;
    o = o || {};
    const cx = num(o.cx, 0), cy = num(o.cy, 0), radius = num(o.radius, 2000), time = o.G && o.G.reduce ? 0 : num(o.time, race.simT || 0), lvl = o.q && typeof o.q.level === "number" ? o.q.level : 1;
    const night = !!o.night || o.tod === "night", dusk = !!o.dusk || o.tod === "dusk", dim = night ? 0.5 : dusk ? 0.82 : o.tod === "dawn" ? 0.9 : 1, lit = night || dusk;
    const vis = (x, y, r) => Math.abs(x - cx) < radius + r && Math.abs(y - cy) < radius + r;
    const up = (x, y, hh) => [x + (x - cx) * hh * K, y + (y - cy) * hh * K];
    const loc = (f, u, v) => { const c = Math.cos(f.a), s = Math.sin(f.a); return [f.x + u * c - v * s, f.y + u * s + v * c]; };
    const lup = (f, u, v, hh) => { const [x, y] = loc(f, u, v); return up(x, y, hh); };
    const fillQ = (P, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) ctx.lineTo(P[i][0], P[i][1]); ctx.closePath(); ctx.fill(); };
    const facing = (f, nu, nv, u, v) => { const c = Math.cos(f.a), s = Math.sin(f.a), ox = nu * c - nv * s, oy = nu * s + nv * c, [x, y] = loc(f, u, v); return (cx - x) * ox + (cy - y) * oy > 0; };
    ctx.save();
    if (o.layer === "ground") { ctx.restore(); return; }   // (the quays are kept clear of the harbour's glints in paintWorld)
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    const glows = [];
    // --- garages: from above a roof panel over each (team colours over the open ones by the pit boxes) and an
    //     awning over the forecourt; on the face toward the lane, open doors or closed shutters
    const gar = garageTeams(race, L, t);
    const segs = new Map();
    L.garages.forEach((gr, n) => { if (vis(gr.seg.x, gr.seg.y, gr.seg.w)) { if (!segs.has(gr.seg)) segs.set(gr.seg, []); segs.get(gr.seg).push([gr, n]); } });
    const qp = (P) => { ctx.moveTo(P[0][0], P[0][1]); for (let i = 1; i < 4; i++) ctx.lineTo(P[i][0], P[i][1]); ctx.closePath(); };
    for (const [f, list] of segs) {
      const span = (gr) => [-f.w / 2 + (gr.j + 0.1) * f.w / gr.n, -f.w / 2 + (gr.j + 0.9) * f.w / gr.n], v = -f.d / 2 - 0.2, front = facing(f, 0, -1, 0, -f.d / 2);
      const open = list.filter(([, n]) => gar.has(n)), shut = list.filter(([, n]) => !gar.has(n));
      // closed garages: one roof stripe path and (facing you) one path of shutters
      ctx.fillStyle = shade(L.S.roof, dim * 0.86); ctx.beginPath();
      for (const [gr] of shut) { const [u0, u1] = span(gr); qp([lup(f, u0, -f.d / 2, f.h), lup(f, u1, -f.d / 2, f.h), lup(f, u1, -f.d / 2 + 16, f.h), lup(f, u0, -f.d / 2 + 16, f.h)]); }
      ctx.fill();
      if (front) {
        ctx.fillStyle = shade("#b7bcc3", dim); ctx.beginPath();
        for (const [gr] of shut) { const [u0, u1] = span(gr); qp([lup(f, u0, v, 0), lup(f, u1, v, 0), lup(f, u1, v, 17), lup(f, u0, v, 17)]); }
        ctx.fill();
      }
      // open garages: a roof panel and an awning in the team's colour, the lit doorway
      for (const [gr, n] of open) {
        const col = gar.get(n), [u0, u1] = span(gr);
        fillQ([lup(f, u0 - 0.2, -f.d / 2, f.h), lup(f, u1 + 0.2, -f.d / 2, f.h), lup(f, u1 + 0.2, -f.d / 2 + 16, f.h), lup(f, u0 - 0.2, -f.d / 2 + 16, f.h)], shade(col, dim));
        fillQ([lup(f, u0, -f.d / 2, 19), lup(f, u1, -f.d / 2, 19), lup(f, u1, -f.d / 2 - 6, 19), lup(f, u0, -f.d / 2 - 6, 19)], shade(col, dim * 0.92));
        ctx.fillStyle = lit ? "#fff3d6" : shade("#ffffff", dim * 0.9); const [x, y] = lup(f, (u0 + u1) / 2, -f.d / 2 + 8, f.h + 0.1); ctx.fillRect(x - 3, y - 1.2, 6, 2.4);
        if (!front) continue;
        const b0 = lup(f, u0, v, 0), b1 = lup(f, u1, v, 0), t1 = lup(f, u1, v, 17), t0 = lup(f, u0, v, 17);
        fillQ([b0, b1, t1, t0], lit ? "#fff0cf" : shade("#2a2d33", dim));
        fillQ([lup(f, u0, v, 11), lup(f, u1, v, 11), t1, t0], shade(col, lit ? 1 : dim));
      }
    }
    // paddock trucks and motorhomes: a cab, a window strip
    if (!L.vehicles) L.vehicles = L.boxes.filter((b) => b.gps === "truck" || b.gps === "motorhome");
    if (lvl > 0) for (const b of L.vehicles) {
      if (!vis(b.x, b.y, 40)) continue;
      if (b.gps === "truck") fillQ([lup(b, b.w / 2 - 11, -b.d / 2, b.h), lup(b, b.w / 2, -b.d / 2, b.h), lup(b, b.w / 2, b.d / 2, b.h), lup(b, b.w / 2 - 11, b.d / 2, b.h)], shade("#22252a", dim));
      else { fillQ([lup(b, -b.w / 2 + 3, -b.d / 2 + 3, b.h), lup(b, b.w / 2 - 3, -b.d / 2 + 3, b.h), lup(b, b.w / 2 - 3, -b.d / 2 + 7, b.h), lup(b, -b.w / 2 + 3, -b.d / 2 + 7, b.h)], lit ? "#ffe0a0" : shade("#33475c", dim)); }
    }
    // --- the deck's glass band, the tower's control room, the circuit's name across the deck roofs
    for (const f of L.deck) {
      if (!vis(f.x, f.y, 70) || !facing(f, 0, -1, 0, -f.d / 2)) continue;
      fillQ([lup(f, -f.w / 2, -f.d / 2, 30), lup(f, f.w / 2, -f.d / 2, 30), lup(f, f.w / 2, -f.d / 2, 41), lup(f, -f.w / 2, -f.d / 2, 41)], lit ? "#ffe3a8" : shade("#3f6f9a", dim));
    }
    if (L.tower && vis(L.tower.x, L.tower.y, 140)) {
      const f = L.tower;
      for (const [nu, nv, u0, v0, u1, v1] of [[0, -1, -20, -20, 20, -20], [1, 0, 20, -20, 20, 20], [0, 1, 20, 20, -20, 20], [-1, 0, -20, 20, -20, -20]]) {
        if (!facing(f, nu, nv, (u0 + u1) / 2, (v0 + v1) / 2)) continue;
        fillQ([lup(f, u0, v0, 82), lup(f, u1, v1, 82), lup(f, u1, v1, 96), lup(f, u0, v0, 96)], lit ? "#9fe6ff" : shade("#4f8fbf", dim));
      }
    }
    if (lvl > 0 && L.deck.length && root.document) drawName(ctx, t, L, up, dim);
    // --- timing stands on the pit wall (only where the pit lane and its wall are drawn)
    if (race.mode === "formula" && lvl > 0) {
      const cols = teamColours(race);
      for (let j = 0; j < cols.length && j < 10; j++) {
        const i = wi(t, L.iBox + (j - (cols.length - 1) / 2) * 3), [x, y] = at(t, i, L.side * (TW / 2 + 10)); if (!vis(x, y, 30)) continue;
        const f = { x, y, a: t.ANG[i] }, hh = 11;
        fillQ([lup(f, -6, -2.2, hh), lup(f, 6, -2.2, hh), lup(f, 6, 2.2, hh), lup(f, -6, 2.2, hh)], shade(cols[j], dim));
        fillQ([lup(f, -6, -2.2, hh + 0.1), lup(f, 6, -2.2, hh + 0.1), lup(f, 6, -0.9, hh + 0.1), lup(f, -6, -0.9, hh + 0.1)], lit ? "#c8ecff" : shade("#2b2f36", dim));
      }
    }
    // --- grandstands: concrete risers, seat rows, the crowd, canopies and flags
    for (const st of L.stands) if (vis(st.x, st.y, st.w)) drawStand(ctx, st, { up, lup, fillQ, facing, dim, lvl, time, race, lit });
    // --- catch fencing (mesh, posts, top rail) with hoardings along the bottom
    if (lvl > 0) for (const f of L.fences) {
      const P = f.pts, m = P[P.length >> 1]; if (!vis(m[0], m[1], P.length * SP)) continue;
      const T = P.map(([x, y]) => up(x, y, 22));
      if (f.ads) for (let j = 0; j < P.length - 1; j++) {
        const lo0 = P[j], lo1 = P[j + 1], hi0 = up(lo0[0], lo0[1], 6), hi1 = up(lo1[0], lo1[1], 6);
        fillQ([lo0, lo1, hi1, hi0], shade(BRAND_COLS[(Math.floor(j / 4) + L.key.length) % BRAND_COLS.length][0], dim));
      }
      ctx.fillStyle = night ? "rgba(120,130,150,0.12)" : "rgba(205,212,220,0.2)"; ctx.beginPath();
      P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); for (let i = T.length - 1; i >= 0; i--) ctx.lineTo(T[i][0], T[i][1]); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = shade("#7a8088", dim); ctx.lineWidth = 0.9; ctx.beginPath();
      for (let i = 0; i < P.length; i += 2) { ctx.moveTo(P[i][0], P[i][1]); ctx.lineTo(T[i][0], T[i][1]); }
      ctx.stroke();
      ctx.strokeStyle = shade("#d9dde2", dim); ctx.lineWidth = 1.3; ctx.beginPath(); T.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    }
    // --- marshal posts: a signal light toward the track (green, flashing yellow under a safety car), the marshal
    const sc = race.f && race.f.sc && race.f.sc.state, yellow = sc === "sc" || sc === "vsc" || sc === "in" || !!(race.f && race.f.yellow), blink = Math.floor(time * 3) % 2 === 0;
    for (const m of L.marshals) {
      if (!vis(m.x, m.y, 40)) continue;
      const col = yellow ? (blink ? "#ffd23a" : "#4a3f10") : "#35e06a";
      fillQ([lup(m, -4, -5.2, 7), lup(m, 4, -5.2, 7), lup(m, 4, -5.2, 12), lup(m, -4, -5.2, 12)], lit || yellow ? col : shade(col, 0.85));
      const [mx, my] = lup(m, 9, -8, 6); ctx.fillStyle = shade("#ff7a1a", dim); ctx.beginPath(); ctx.arc(mx, my, 2.6, 0, TAU); ctx.fill();
      ctx.fillStyle = shade("#f2f2f2", dim); ctx.beginPath(); ctx.arc(mx, my, 1.2, 0, TAU); ctx.fill();
      if (lvl > 1 && (lit || yellow)) glows.push([...lup(m, 0, -5.2, 10), 14, yellow ? "rgba(255,210,58,0.7)" : "rgba(60,255,120,0.55)"]);
    }
    // --- the medical centre's red cross on its roof
    if (L.medical && vis(L.medical.x, L.medical.y, 60)) {
      const m = L.medical, z = m.h + 0.2;
      fillQ([lup(m, -9, -3, z), lup(m, 9, -3, z), lup(m, 9, 3, z), lup(m, -9, 3, z)], shade("#d8262b", dim));
      fillQ([lup(m, -3, -9, z), lup(m, 3, -9, z), lup(m, 3, 9, z), lup(m, -3, 9, z)], shade("#d8262b", dim));
    }
    // --- TV towers: a platform, a camera and its operator on top
    for (const tv of L.tv) {
      if (!vis(tv.x, tv.y, 90)) continue;
      const [x, y] = lup(tv, 0, 0, tv.h + 2); ctx.fillStyle = shade("#1d1f23", dim); ctx.fillRect(x - 3, y - 2, 6, 4);
      const [lx, ly] = lup(tv, 0, -6, tv.h + 3); ctx.strokeStyle = shade("#1d1f23", dim); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(lx, ly); ctx.stroke();
      const [ox, oy] = lup(tv, 2.5, 2.5, tv.h + 4); ctx.fillStyle = shade("#2f7de1", dim); ctx.beginPath(); ctx.arc(ox, oy, 2.2, 0, TAU); ctx.fill();
    }
    // --- light masts: a bank of floodlights on top, glowing after dark
    for (const m of L.masts) {
      if (!vis(m.x, m.y, 150)) continue;
      const f = { x: m.x, y: m.y, a: m.a }, P = [lup(f, -10, -3, m.h + 2), lup(f, 10, -3, m.h + 2), lup(f, 10, 3, m.h + 2), lup(f, -10, 3, m.h + 2)];
      fillQ(P, shade("#3a3e44", dim));
      ctx.fillStyle = lit ? "#fff6dc" : shade("#cfd5dc", dim);
      for (let u = -8; u <= 8; u += 4) { const [x, y] = lup(f, u, -1, m.h + 3); ctx.fillRect(x - 1.4, y - 1.4, 2.8, 2.8); }
      if (lit && lvl > 0) glows.push([...lup(f, 0, 0, m.h + 3), 46, "rgba(255,240,200,0.55)"]);
    }
    // --- the footbridge: railings along both edges of the deck
    if (L.bridge && vis(L.bridge.x, L.bridge.y, L.bridge.d / 2 + 40)) {
      const f = L.bridge, hh = f.h + 5;
      ctx.strokeStyle = shade("#f2f4f6", dim); ctx.lineWidth = 1.4; ctx.beginPath();
      for (const u of [-f.w / 2 + 0.6, f.w / 2 - 0.6]) { const a = lup(f, u, -f.d / 2, hh), b = lup(f, u, f.d / 2, hh); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
      ctx.lineWidth = 0.8; ctx.beginPath();
      for (let v = -f.d / 2; v <= f.d / 2; v += 14) for (const u of [-f.w / 2 + 0.6, f.w / 2 - 0.6]) { const a = lup(f, u, v, f.h), b = lup(f, u, v, hh); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
    }
    // --- the start gantry and its five red lights
    drawGantry(ctx, t, L, race, { up, fillQ, dim, lit, lvl, cx, cy, glows });
    flushGlows(ctx, glows);
    ctx.restore();
  }

  // Glows are gathered through the frame and stamped in one additive pass (one composite switch, not one per lamp).
  function flushGlows(ctx, list) {
    if (!list.length) return;
    const op = ctx.globalCompositeOperation; ctx.globalCompositeOperation = "lighter";
    for (const [x, y, r, col] of list) { const s = glowSprite(col); if (s) ctx.drawImage(s, x - r, y - r, r * 2, r * 2); }
    ctx.globalCompositeOperation = op; list.length = 0;
  }

  function drawStand(ctx, st, h) {
    const { up, lup, fillQ, facing, dim, lvl, time, race, lit } = h, w = st.w, d = st.d, rows = st.rows;
    const zOf = (r) => (r < 0 ? 0 : st.front + (r + 1) * (st.h - st.front) / rows), vOf = (r) => -d / 2 + r * d / rows;
    const riser = shade(L_RISER(st), dim * 0.92), seatA = shade(st.seat[0], dim), seatB = shade(st.seat[1], dim);
    // the seating, its risers and the crowd come from a cached picture of the tiers (two of them: the crowd on its feet
    // when cars pass), mapped onto the sloped plane of the stand with one drawImage; the front wall below it
    fillQ([lup(st, -w / 2, -d / 2, 0), lup(st, w / 2, -d / 2, 0), lup(st, w / 2, -d / 2, st.front), lup(st, -w / 2, -d / 2, st.front)], riser);
    let near = false;
    if (lvl > 0) for (const c of race.cars || []) if (Math.abs(c.x - st.x) < 320 && Math.abs(c.y - st.y) < 320) { near = true; break; }
    const tex = standTex(st, dim, lvl > 0), img = tex[near && Math.floor(time * 7) % 2 ? 1 : 0];
    if (img) {
      const A0 = lup(st, -w / 2, -d / 2, st.front + (st.h - st.front) / rows), B0 = lup(st, w / 2, -d / 2, st.front + (st.h - st.front) / rows), C0 = lup(st, -w / 2, d / 2, st.h);
      ctx.save(); ctx.transform((B0[0] - A0[0]) / img.width, (B0[1] - A0[1]) / img.width, (C0[0] - A0[0]) / img.height, (C0[1] - A0[1]) / img.height, A0[0], A0[1]);
      ctx.drawImage(img, 0, 0); ctx.restore();
    }
    void seatA; void seatB;
    // the ends of a chain and the back wall, when they face you
    const prof = (u) => { const P = [lup(st, u, -d / 2, 0)]; for (let r = 0; r < rows; r++) { P.push(lup(st, u, vOf(r), zOf(r))); P.push(lup(st, u, vOf(r + 1), zOf(r))); } P.push(lup(st, u, d / 2, 0)); return P; };
    const endCol = shade(L_RISER(st), dim * 0.78);
    if (st.ends[0] && facing(st, -1, 0, -w / 2, 0)) fillQ(prof(-w / 2), endCol);
    if (st.ends[1] && facing(st, 1, 0, w / 2, 0)) fillQ(prof(w / 2), endCol);
    if (facing(st, 0, 1, 0, d / 2)) fillQ([lup(st, -w / 2, d / 2, 0), lup(st, w / 2, d / 2, 0), lup(st, w / 2, d / 2, st.h), lup(st, -w / 2, d / 2, st.h)], shade(L_RISER(st), dim * 0.7));
    if (st.canopy) {   // a membrane roof over the back rows, its front edge darker
      const zc = st.h + 14, va = -d / 2 + d * 0.5, P = [lup(st, -w / 2 - 0.5, va, zc), lup(st, w / 2 + 0.5, va, zc), lup(st, w / 2 + 0.5, d / 2 + 3, zc), lup(st, -w / 2 - 0.5, d / 2 + 3, zc)];
      ctx.strokeStyle = shade("#6b7078", dim); ctx.lineWidth = 1.5; ctx.beginPath();
      for (const u of [-w / 2 + 2, 0, w / 2 - 2]) { const a = lup(st, u, d / 2, st.h), b = lup(st, u, d / 2, zc); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
      fillQ(P, shade(st.canopyCol || "#f3f5f7", dim));
      ctx.strokeStyle = shade("#9aa1aa", dim); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(P[0][0], P[0][1]); ctx.lineTo(P[1][0], P[1][1]); ctx.stroke();
      if (lit) { ctx.fillStyle = "rgba(255,236,190,0.85)"; for (let u = -w / 2 + 6; u < w / 2; u += 12) { const [x, y] = lup(st, u, va + 1, zc - 0.5); ctx.fillRect(x - 1.5, y - 1, 3, 2); } }
    }
    if (st.flags && lvl > 0) for (const [u, fl] of [[-w / 2 + 2, 0], [w / 2 - 2, 1]]) {   // flags on poles at the back corners
      const base = lup(st, u, d / 2 + 1, st.h + (st.canopy ? 14 : 0)), top = lup(st, u, d / 2 + 1, st.h + (st.canopy ? 14 : 0) + 24);
      ctx.strokeStyle = shade("#d9dde2", dim); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(base[0], base[1]); ctx.lineTo(top[0], top[1]); ctx.stroke();
      const F = FLAGS[(st.i + fl * 3) % FLAGS.length], wx = 0.85, wy = 0.52, pts = [];
      for (let j = 0; j <= 4; j++) { const wave = Math.sin(time * 5 + j * 1.3 + st.i) * 1.6 * (j / 4); pts.push([top[0] + wx * j * 4 - wy * wave, top[1] + wy * j * 4 + wx * wave]); }
      for (const [k, col] of [[0, F[0]], [1, F[1]]]) {
        ctx.fillStyle = shade(col, dim); ctx.beginPath();
        pts.forEach(([x, y], j) => (j ? ctx.lineTo(x - wy * 3 * k, y + wx * 3 * k) : ctx.moveTo(x - wy * 3 * k, y + wx * 3 * k)));
        for (let j = pts.length - 1; j >= 0; j--) ctx.lineTo(pts[j][0] - wy * 3 * (k + 1), pts[j][1] + wx * 3 * (k + 1));
        ctx.closePath(); ctx.fill();
      }
    }
  }
  const L_RISER = (st) => st.riserCol || "#bfc2c6";
  // The tiers seen from above: rows of seats in the stand's colours, a darker riser line between rows, and the crowd.
  function standTex(st, dim, crowd) {
    const key = dim.toFixed(2) + (crowd ? "c" : "");
    if (st._tex && st._tex.key === key) return st._tex.cv;
    if (!root.document) return [null, null];
    const PX = 2, W = Math.max(8, Math.ceil(st.w * PX)), H = Math.max(8, Math.ceil(st.d * PX)), rows = st.rows, rh = st.d / rows, out = [];
    for (let f = 0; f < 2; f++) {
      const cv = root.document.createElement("canvas"); cv.width = W; cv.height = H;
      const g = cv.getContext("2d"); g.scale(PX, PX);
      for (let r = 0; r < rows; r++) {
        g.fillStyle = shade(st.seat[r % 2], dim); g.fillRect(0, r * rh, st.w, rh);
        g.fillStyle = shade("#5d6066", dim); g.fillRect(0, r * rh, st.w, 0.9);   // the step up from the row in front
      }
      g.fillStyle = shade("#9aa0a8", dim); for (let u = st.w / 6; u < st.w; u += st.w / 6) g.fillRect(u - 0.8, 0, 1.6, st.d);   // aisles
      if (crowd && st.people) st.people.forEach((arr, ci) => {
        g.fillStyle = shade(SHIRTS[ci], dim); g.beginPath();
        for (let k = 0; k < arr.length; k += 3) { const x = arr[k] + st.w / 2, y = (arr[k + 1] + 0.55) * rh - (f && (k / 3) % 3 === 0 ? 0.9 : 0); g.rect(x - 1.5, y - 1.5, 3, 3); }
        g.fill();
      });
      if (crowd && st.people) {
        g.fillStyle = shade("#d9b08c", dim); g.beginPath();
        st.people.forEach((arr) => { for (let k = 0; k < arr.length; k += 3) { const x = arr[k] + st.w / 2, y = (arr[k + 1] + 0.55) * rh - 1.6 - (f && (k / 3) % 3 === 0 ? 1.2 : 0); g.rect(x - 0.9, y - 0.9, 1.8, 1.8); } });
        g.fill();
      }
      out.push(cv);
    }
    st._tex = { key, cv: out };
    return out;
  }

  // The circuit's name in big letters across the deck roofs nearest the line (a sprite mapped onto each roof).
  const nameCache = new Map();
  function drawName(ctx, t, L, up, dim) {
    const fonts = root.document.fonts, ready = !fonts || fonts.status === "loaded";
    let N = nameCache.get(t.key);
    if (!N || (!N.ready && ready)) {
      const decks = L.deck.slice().sort((a, b) => Math.abs(wi(t, a.i + t.N / 2) - t.N / 2) - Math.abs(wi(t, b.i + t.N / 2) - t.N / 2)).slice(0, 4);
      if (!decks.length) return;
      const text = String(t.name || "").toUpperCase(), px = 3, total = decks.reduce((s, f) => s + f.w, 0);
      const cv = root.document.createElement("canvas"); cv.width = Math.ceil(total * px); cv.height = Math.ceil(24 * px);
      const g = cv.getContext("2d"); g.fillStyle = "rgba(255,255,255,0.92)"; g.textAlign = "center"; g.textBaseline = "middle";
      let fs = 15 * px; g.font = `700 ${fs}px "Rajdhani", system-ui, sans-serif`;
      while (g.measureText(text).width > cv.width * 0.92 && fs > 6) { fs -= 2; g.font = `700 ${fs}px "Rajdhani", system-ui, sans-serif`; }
      g.fillText(text, cv.width / 2, cv.height / 2 + px);
      // slices run along -u (so the letters stand up away from the track): order the decks that way
      const c = Math.cos(decks[0].a), s = Math.sin(decks[0].a);
      decks.sort((a, b) => -(a.x * c + a.y * s) + (b.x * c + b.y * s));
      N = { cv, decks, px, ready }; nameCache.set(t.key, N);
    }
    let sx = 0;
    for (const f of N.decks) {
      const sw = f.w * N.px;
      const c = Math.cos(f.a), s = Math.sin(f.a), at2 = (u, v) => up(f.x + u * c - v * s, f.y + u * s + v * c, f.h);
      const o = at2(f.w / 2, f.d / 2), ex = at2(-f.w / 2, f.d / 2), ey = at2(f.w / 2, -f.d / 2);
      ctx.save(); ctx.globalAlpha = dim < 0.6 ? 0.75 : 1;
      ctx.transform((ex[0] - o[0]) / sw, (ex[1] - o[1]) / sw, (ey[0] - o[0]) / N.cv.height, (ey[1] - o[1]) / N.cv.height, o[0], o[1]);
      ctx.drawImage(N.cv, sx, 0, sw, N.cv.height, 0, 0, sw, N.cv.height);
      ctx.restore();
      sx += sw;
    }
  }

  function drawGantry(ctx, t, L, race, h) {
    const { up, fillQ, dim, lvl } = h, G0 = L.gantry, i = G0.i, a = t.ANG[i], ca = Math.cos(a), sa = Math.sin(a), n = t.nrm(i), p = t.P[i];
    const pt = (l, along) => [p[0] + n[0] * l + ca * along, p[1] + n[1] * l + sa * along];
    const lo = Math.min(G0.l0, G0.l1), hi = Math.max(G0.l0, G0.l1), H = G0.h;
    // legs: two posts each, then the beam (its upstream face toward the cars coming to the line) and its top
    ctx.strokeStyle = shade("#3b3f46", dim); ctx.lineWidth = 3;
    ctx.beginPath();
    for (const l of [lo, hi]) for (const al of [-3.5, 3.5]) { const b = pt(l, al), tp = up(b[0], b[1], H); ctx.moveTo(b[0], b[1]); ctx.lineTo(tp[0], tp[1]); }
    ctx.stroke();
    const Q = (l0, l1, a0, a1, z) => [up(...pt(l0, a0), z), up(...pt(l1, a0), z), up(...pt(l1, a1), z), up(...pt(l0, a1), z)];
    const [mx, my] = pt(0, -6);
    if ((h.cx - mx) * -ca + (h.cy - my) * -sa > 0) fillQ([up(...pt(lo, -6), H - 9), up(...pt(hi, -6), H - 9), up(...pt(hi, -6), H), up(...pt(lo, -6), H)], shade("#23252a", dim));
    fillQ(Q(lo - 2, hi + 2, -6, 6, H), shade("#2c2f35", dim));
    // the light panel: five columns of two lamps, filling left to right one every 0.8 s, all out at the go
    const nLit = litCount(race), pw = 5 * 16 + 8;
    fillQ(Q(-pw / 2, pw / 2, -5, 5, H + 1), "#101114");
    if (race.state === "lights" || (race.state === "race" && num(race.t, 9) < 0.6)) fillQ(Q(-pw / 2, pw / 2, -6.5, -5, H + 1), "#d8201f");
    for (let c = 0; c < 5; c++) for (const al of [-2.4, 2.4]) {
      const [x, y] = up(...pt((c - 2) * 16, al), H + 2), on = c < nLit;
      ctx.fillStyle = on ? "#ff2a1f" : "#3a1818"; ctx.beginPath(); ctx.arc(x, y, 3.3, 0, TAU); ctx.fill();
      if (on) { ctx.fillStyle = "#ffd0c4"; ctx.beginPath(); ctx.arc(x - 0.8, y - 0.8, 1.1, 0, TAU); ctx.fill(); }
    }
    if (nLit && lvl > 0) for (let c = 0; c < nLit; c++) h.glows.push([...up(...pt((c - 2) * 16, 0), H + 2), 20, "rgba(255,40,30,0.9)"]);
  }

  const api = { props, paintWorld, drawLive, litCount, LIGHT_STEP, _layout: layout, _near: near, _inPit: inPit, _rect: rect, _K: K, BARRIER, PIT_STRIP };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaScenery = api;
})(typeof window !== "undefined" ? window : globalThis);
