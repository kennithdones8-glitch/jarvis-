"use strict";
// Grand Prix Series: the ground of a Grand Prix circuit, as seen from a TV helicopter (see games/kerbside/FORMULA.md,
// "Realism round"). racer-render.js's paintWorld calls paintBase(g, t, o) for every track with a `gp` block, before the
// prop shadows and KerbsideFormulaScenery.paintWorld; when it returns true the standard ground is skipped. It paints,
// bottom up: the land (grass with mowing stripes and large soft light and shade, a dry lake bed, the sea and its rock
// revetment on the harbour circuits), worn verges at the corner exits, service roads, gravel traps outside the slow
// corners (raked, with tyre tracks through them), the narrow asphalt apron, the steel or concrete barriers with their
// ambient occlusion and a cast shadow along o.sun, the asphalt (fine aggregate, resurfaced sections, seams and
// patches, a darker rubbered racing line that runs out-in-out through the corners, wheel tracks, lock-up marks into
// the braking zones and wheelspin marks out of the hairpins, marbles off line, lighter dust at the edges; wet: darker
// and cooler with standing water), the white edge lines, kerbs (flat red/white or blue/white blocks with a bevel and a
// shadow, inside from turn-in to exit, outside on the exit, longer on fast corners), the chequered finish line and the
// lamp bases. The scenery paints the pit building, stands, gantry, painted run-off, tyre walls, sausage kerbs, the
// start line and the numbered grid boxes; the View draws the pit lane live.
//
// Every surface matches the physics in racer.js (road to TW/2, kerb or apron to TW/2 + 17, gravel outside the bends
// to TW/2 + 90, the wall at TW/2 + 98). All randomness is seeded from the track and laid out once per track (cached on
// t._fground); with o.tile = { x, y, w, h } (world units) only what touches the tile is drawn, with the same pixels as
// a whole-world paint. Plain Canvas 2D; small procedural textures become repeating patterns anchored to the world.
(function (root) {
  const TAU = Math.PI * 2;
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function mulberry(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  }
  function hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h; }
  const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);

  // ---------------------------------------------------------------- Palettes
  const LAND = {   // grass and its mowing stripes; earth for worn patches; the gravel
    park: { grass: "#4e8034", blobL: "rgba(230,240,160,0.05)", blobD: "rgba(10,40,8,0.06)", light: "rgba(214,236,150,0.085)", dark: "rgba(18,52,10,0.09)", earth: "#7a6644", gravel: "#cbb994", gravelDark: "#9c8a66", field: 0.34 },
    water: { grass: "#4f8236", blobL: "rgba(230,240,160,0.05)", blobD: "rgba(10,40,8,0.06)", light: "rgba(214,236,150,0.08)", dark: "rgba(18,52,10,0.09)", earth: "#7d6a48", gravel: "#cdbd98", gravelDark: "#a08e6a", field: 0.6 },
    rock: { grass: "#7b8446", blobL: "rgba(235,215,150,0.06)", blobD: "rgba(40,40,10,0.06)", light: "rgba(240,226,160,0.08)", dark: "rgba(52,44,14,0.09)", earth: "#8f7550", gravel: "#c3ad84", gravelDark: "#957d58", field: -0.4 },
  };
  const KERBS = [["#d3302a", "#f2f0ea"], ["#2b5fc0", "#f2f0ea"], ["#d3302a", "#f2f0ea"], ["#d3302a", "#f4f1e8"]];

  // ---------------------------------------------------------------- Textures (small seeded canvases, cached)
  const texCache = new Map();
  function canvas(w, h) {
    if (typeof OffscreenCanvas !== "undefined" && typeof document === "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  // draw a small blob on a repeating tile, wrapped round its edges so the tile has no seams
  function wrapDraw(S, x, y, r, fn) { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) if (x + dx > -r && x + dx < S + r && y + dy > -r && y + dy < S + r) fn(x + dx, y + dy); }
  function tex(key, make) { let c = texCache.get(key); if (!c) { c = make(); texCache.set(key, c); } return c; }
  // pixel buffers: textures are written straight into ImageData (thousands of specks cost a few milliseconds)
  const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  function buffer(S, base) { const d = new Float32Array(S * S * 4); for (let k = 0; k < S * S; k++) { d[k * 4] = base ? base[0] : 0; d[k * 4 + 1] = base ? base[1] : 0; d[k * 4 + 2] = base ? base[2] : 0; d[k * 4 + 3] = base ? 255 : 0; } return d; }
  function over(d, S, x, y, c, a) {   // paint colour c at alpha a over pixel (x, y), wrapping round the tile
    x = ((x % S) + S) % S; y = ((y % S) + S) % S; const k = (y * S + x) * 4, da = d[k + 3] / 255, oa = a + da * (1 - a);
    if (oa <= 0) return;
    for (let j = 0; j < 3; j++) d[k + j] = (c[j] * a + d[k + j] * da * (1 - a)) / oa;
    d[k + 3] = oa * 255;
  }
  function toCanvas(d, S) { const c = canvas(S, S), g = c.getContext("2d"), img = g.createImageData(S, S); for (let k = 0; k < d.length; k++) img.data[k] = d[k]; g.putImageData(img, 0, 0); return c; }
  const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
  function asphaltTex(base, seed, S = 192) {   // fine aggregate: every pixel a stone or a gap, lighter chips, faint soft blotches
    return tex("asph" + base + seed + S, () => {
      const d = buffer(S, rgb(base)), r = mulberry(seed);
      for (let i = 0; i < 40; i++) { const x = r() * S, y = r() * S, rad = 3 + r() * 9, a = 0.012 + r() * 0.02, light = r() > 0.5;
        for (let dy = -Math.ceil(rad); dy <= rad; dy++) for (let dx = -Math.ceil(rad); dx <= rad; dx++) if (dx * dx + dy * dy <= rad * rad) over(d, S, Math.round(x + dx), Math.round(y + dy), light ? WHITE : BLACK, light ? a : a * 1.3); }
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { if (r() > 0.42) continue; const v = r(); if (v > 0.56) over(d, S, x, y, WHITE, 0.04 + r() * 0.09); else over(d, S, x, y, BLACK, 0.06 + r() * 0.12); }
      const chip = [220, 215, 205];
      for (let i = 0; i < S * S * 0.012; i++) { const x = (r() * S) | 0, y = (r() * S) | 0, a = 0.1 + r() * 0.14, big = r() > 0.6; over(d, S, x, y, chip, a); if (big) { over(d, S, x + 1, y, chip, a * 0.7); over(d, S, x, y + 1, chip, a * 0.6); } }
      return toCanvas(d, S);
    });
  }
  function gravelTex(base, dark, seed) {   // rounded pebbles of mixed colour, lit from one side, packed, with darker gaps
    return tex("grav" + base + seed, () => {
      const S = 96, B = rgb(base), D = rgb(dark), d = buffer(S, [D[0] * 0.45 + B[0] * 0.55, D[1] * 0.45 + B[1] * 0.55, D[2] * 0.45 + B[2] * 0.55]), r = mulberry(seed);
      const cols = [B, B, rgb("#e4dccb"), rgb("#b9a888"), rgb("#8f8576"), rgb("#d8c6a0"), rgb("#a79a87"), rgb("#efe7d6")];
      for (let i = 0; i < 2600; i++) {
        const x = r() * S, y = r() * S, rad = 0.6 + r() * 0.9, col = cols[(r() * cols.length) | 0], R2 = Math.ceil(rad);
        for (let dy = -R2; dy <= R2; dy++) for (let dx = -R2; dx <= R2; dx++) {
          const q = (dx * dx + dy * dy) / (rad * rad); if (q > 1.15) continue;
          const px = Math.round(x + dx), py = Math.round(y + dy), lit = 1 + (-dx - dy) * 0.07;
          over(d, S, px, py, [col[0] * lit, col[1] * lit, col[2] * lit], q > 0.8 ? 0.55 : 1);
        }
        over(d, S, Math.round(x + R2), Math.round(y + R2), [40, 30, 15], 0.25);   // its shadow in the gaps
      }
      return toCanvas(d, S);
    });
  }
  function bladeTex(seed, dry) {   // transparent blades of light and dark grass, a few dry tufts
    return tex("blade" + seed + dry, () => {
      const S = 128, d = buffer(S, null), r = mulberry(seed), L = [225, 250, 170], Dk = [0, 28, 0], Dry = dry ? [200, 180, 120] : [240, 240, 200];
      for (let i = 0; i < 2600; i++) {
        const v = r(), x = r() * S, y = r() * S, h = 1.5 + r() * 2.5, lean = (r() - 0.5) * 0.9;
        const [c, a] = v > 0.6 ? [L, 0.05 + r() * 0.09] : v > 0.12 ? [Dk, 0.05 + r() * 0.1] : [Dry, dry ? 0.1 + r() * 0.1 : 0.06 + r() * 0.06];
        for (let k = 0; k < h; k++) over(d, S, Math.round(x + lean * k), Math.round(y + k), c, a);
      }
      return toCanvas(d, S);
    });
  }
  function concreteTex(seed) {   // slabs of pale concrete: speckle and a joint grid
    return tex("conc" + seed, () => {
      const S = 120, d = buffer(S, rgb("#9a9b97")), r = mulberry(seed);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const light = r() > 0.5, a = 0.02 + r() * 0.04; for (let y = j * 30; y < j * 30 + 30; y++) for (let x = i * 30; x < i * 30 + 30; x++) over(d, S, x, y, light ? WHITE : BLACK, a); }
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { if (r() > 0.26) continue; over(d, S, x, y, r() > 0.5 ? WHITE : BLACK, 0.04 + r() * 0.08); }
      for (let k = 0; k < S; k += 30) for (let m = 0; m < S; m++) { over(d, S, k, m, BLACK, 0.1); over(d, S, m, k, BLACK, 0.1); }
      return toCanvas(d, S);
    });
  }
  function waterTex(seed, deep) {   // the sea: soft ripples
    return tex("water" + seed + deep, () => {
      const S = 160, c = canvas(S, S), g = c.getContext("2d"), r = mulberry(seed);
      g.fillStyle = deep; g.fillRect(0, 0, S, S);
      for (let i = 0; i < 240; i++) { const x = r() * S, y = r() * S, w = 6 + r() * 16, a = r() > 0.5 ? 0.05 : -0.06;
        wrapDraw(S, x, y, w, (px, py) => { g.strokeStyle = a > 0 ? `rgba(220,240,255,${a})` : `rgba(0,20,40,${-a})`; g.lineWidth = 1 + r(); g.beginPath(); g.moveTo(px - w, py); g.quadraticCurveTo(px, py - 2.5, px + w, py); g.stroke(); }); }
      return c;
    });
  }
  function grassTex(base, seed, dry, light, vertical) {   // an opaque grass tile: base colour, mown stripes (128 units a period), blades
    return tex("grass" + base + seed + dry + light + vertical, () => {
      const S = 256, c = canvas(S, S), g = c.getContext("2d"); g.fillStyle = base; g.fillRect(0, 0, S, S);
      const gr = vertical ? g.createLinearGradient(0, 0, 128, 0) : g.createLinearGradient(0, 0, 0, 128);
      gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(0.05, light); gr.addColorStop(0.45, light); gr.addColorStop(0.5, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; for (let k = 0; k < S; k += 128) { g.save(); if (vertical) g.translate(k, 0); else g.translate(0, k); g.fillRect(0, 0, vertical ? 128 : S, vertical ? S : 128); g.restore(); }
      const b = bladeTex(seed, dry); for (let x = 0; x < S; x += 128) for (let y = 0; y < S; y += 128) g.drawImage(b, x, y);
      const r = mulberry(seed ^ 99); for (let i = 0; i < 900; i++) { g.fillStyle = r() > 0.5 ? "rgba(225,250,170,0.06)" : "rgba(0,30,0,0.07)"; g.fillRect(r() * S, r() * S, 1, 2 + r() * 2); }
      return c;
    });
  }
  // ---------------------------------------------------------------- Layout: everything placed once per track
  function layout(t, TW) {
    const FR = root.KerbsideFormula;   // the race rules' pit geometry (cached on t by them), before the signature
    if (FR && FR.geometry && !t._fgeo) { try { FR.geometry(t); } catch (e) { /* no rules: the gp block decides */ } }
    const sig = t.key + ":" + (t._fgeo ? t._fgeo.pin + "/" + t._fgeo.side : "") + ":" + t.N + ":" + TW + ":" + t.P[0][0].toFixed(2) + ":" + t.P[t.N >> 1][1].toFixed(2);
    if (t._fground && t._fground.sig === sig) return t._fground;
    const N = t.N, P = t.P, gp = t.gp || {}, seed = hash(t.key) ^ 0x51ed27, rand = mulberry(seed);
    const wi = (i) => ((Math.round(i) % N) + N) % N;
    const NR = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) { const n = t.nrm(i); NR[i * 2] = n[0]; NR[i * 2 + 1] = n[1]; }
    const at = (i, l) => { const k = wi(i); return [P[k][0] + NR[k * 2] * l, P[k][1] + NR[k * 2 + 1] * l]; };
    // a spatial grid over the centreline: the nearest point and its distance
    const C = 160, grid = new Map();
    P.forEach((p, i) => { const k = Math.floor(p[0] / C) * 8191 + Math.floor(p[1] / C); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    let nd = 0, ni = -1;   // near(): the nearest centreline point to (x, y) and its distance (also left in nd, ni)
    const nearQ = (x, y) => {
      const gx = Math.floor(x / C), gy = Math.floor(y / C); let bd = Infinity, bi = -1;
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const l = grid.get((gx + a) * 8191 + gy + b); if (!l) continue;
        for (let k = 0; k < l.length; k++) { const i = l[k], p = P[i], dx = p[0] - x, dy = p[1] - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; bi = i; } } }
      nd = Math.sqrt(bd); ni = bi;
    };
    const near = (x, y) => { nearQ(x, y); return [nd, ni]; };
    // how far out from point i on side s the ground still belongs to this stretch of road (not to a neighbouring one)
    const reach = (i, s, max) => {
      const p = P[i], nx = NR[i * 2] * s, ny = NR[i * 2 + 1] * s;
      for (let l = 84; l <= max + 11; l += 12) { const L = Math.min(l, max); nearQ(p[0] + nx * L, p[1] + ny * L);
        const di = Math.abs(((ni - i) % N + N + N / 2) % N - N / 2); if (di > 12 && nd < L - 2) return Math.max(TW / 2, (nd + L) / 2 - 8); }
      return max;
    };
    const B = new Float32Array(N); for (let i = 0; i < N; i++) B[i] = wrapA(t.ANG[wi(i + 6)] - t.ANG[wi(i - 6)]);   // the same bend the physics uses
    const smooth = (src, sig) => {   // a circular gaussian blur
      const out = new Float32Array(N), R = Math.ceil(sig * 3), w = []; let ws = 0;
      for (let k = -R; k <= R; k++) { const v = Math.exp(-k * k / (2 * sig * sig)); w.push(v); ws += v; }
      for (let i = 0; i < N; i++) { let s = 0; for (let k = -R; k <= R; k++) s += src[wi(i + k)] * w[k + R]; out[i] = s / ws; }
      return out;
    };
    // the racing line: a difference of gaussians on the bend (out, in to a slightly late apex, out), clamped to the road
    const G1 = smooth(B, 5), G2 = smooth(B, 20), raw = new Float32Array(N), lim = TW / 2 - 21;
    for (let i = 0; i < N; i++) raw[i] = clamp(95 * (G1[wi(i - 2)] - 0.82 * G2[i]), -lim, lim);
    const line = smooth(raw, 4);
    // the pit lane: the race rules' own geometry (the View draws the lane from it), else the scenery's, else the gp block
    let pit = null;
    const tryGet = (f) => { try { return f(); } catch (e) { return null; } };
    const FS = root.KerbsideFormulaScenery;
    const geo = FR && FR.geometry ? tryGet(() => FR.geometry(t)) : null, SL = !geo && FS && FS._layout ? tryGet(() => FS._layout(t)) : null;
    if (geo && isFinite(geo.pin) && isFinite(geo.len) && geo.len > 0) pit = { iIn: geo.pin, len: geo.len, side: geo.side === -1 ? -1 : 1 };
    else if (SL && isFinite(SL.iIn)) pit = { iIn: SL.iIn, len: SL.len, side: SL.side };
    else { const iIn = wi(num(gp.pitIn, 0.93) * N), iOut = wi(num(gp.pitOut, 0.06) * N), len = (iOut - iIn + N) % N; pit = len >= 24 && len <= N / 2 ? { iIn, len, side: gp.pitSide === -1 ? -1 : 1 } : null; }
    const inPit = (i, s, m) => { if (!pit || s !== pit.side) return false; const k = (wi(i) - pit.iIn + N) % N; return k <= pit.len + m || k >= N - m; };
    const street = gp.character === "street", decor = LAND[t.decor] ? t.decor : "park";
    const O = { sig, N, TW, at, near, NR, B, line, G1, pit, street, decor, seed, inPit, wi };
    // chunks of road with their bounding boxes, for painting only what touches a tile
    const CH = 16; O.CH = CH; O.chunks = [];
    for (let i0 = 0; i0 < N; i0 += CH) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = i0; i <= Math.min(N, i0 + CH); i++) { const p = P[wi(i)]; x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      O.chunks.push([x0, y0, x1, y1]); }
    // reach of the ground on each side (out to the barrier) and where the barrier stands on its own
    const WALL = TW / 2 + 98;
    O.reach = [new Float32Array(N), new Float32Array(N)];
    for (let i = 0; i < N; i += 2) for (const s of [-1, 1]) { const v = reach(i, s, WALL + 70), a = O.reach[s > 0 ? 1 : 0]; a[i] = v; if (i > 0) a[i - 1] = Math.min(a[i - 2], v); }
    for (const a of O.reach) if (N % 2 === 0) a[N - 1] = Math.min(a[N - 2], a[0]);
    O.wall = [new Uint8Array(N), new Uint8Array(N)];
    for (let i = 0; i < N; i++) for (const s of [-1, 1]) O.wall[s > 0 ? 1 : 0][i] = O.reach[s > 0 ? 1 : 0][i] >= WALL + 2 ? 1 : 0;
    // corners: runs of the same sign with |bend| over 0.3, with the apex (the sharpest point)
    O.corners = [];
    const KB = 0.2;   // a corner for kerbs and rubber (gentler than the physics' 0.3: the apron there grips the same)
    { let i = 0; while (i < N && Math.abs(B[i]) >= KB) i++; const start = i;   // begin outside a corner
      for (let k = 0; k < N; k++) { const j = wi(start + k); if (Math.abs(B[j]) < KB) continue;
        const s = Math.sign(B[j]), idx = []; let m = k;
        while (m < N && Math.abs(B[wi(start + m)]) >= KB && Math.sign(B[wi(start + m)]) === s) { idx.push(wi(start + m)); m++; }
        let apex = idx[0]; for (const q of idx) if (Math.abs(B[q]) > Math.abs(B[apex])) apex = q;
        O.corners.push({ s, i0: start + k, i1: start + m - 1, apex: start + k + idx.indexOf(apex), peak: Math.abs(B[apex]) }); k = m - 1; } }
    // kerbs: inside from turn-in to exit (physics: |bend| >= 0.3), outside on the exit (longer on fast corners), never in the pit lane
    O.kerbs = [];
    const kc = KERBS[hash(t.key) % KERBS.length];
    for (const c of O.corners) {
      const ins = { s: c.s, i0: c.i0 - 2, i1: c.i1 + 2, w: 11, col: kc };
      if (!inPit(c.i0, c.s, 4) && !inPit(c.i1, c.s, 4)) O.kerbs.push(ins);
      const fast = 1 - clamp((c.peak - 0.2) / 1.2, 0, 1), ext = Math.round(6 + 22 * fast);
      const out = { s: -c.s, i0: c.peak >= 0.55 ? Math.min(c.apex, c.i0 + Math.round((c.i1 - c.i0) * 0.3)) : c.apex, i1: c.i1 + ext, w: 11, col: kc, outer: true, green: fast > 0.45 && c.peak >= 0.32 };
      if (!inPit(out.i0, out.s, 4) && !inPit(out.i1, out.s, 4)) O.kerbs.push(out);
    }
    // gravel traps on the outside of the slow corners (physics: |bend| >= 0.32 out to TW/2 + 90)
    O.gravel = [];
    for (const c of O.corners) {
      if (c.peak < 0.32) continue;
      const s = -c.s, idx = [], outer = [];
      let a = c.i0, b = c.i1; while (Math.abs(B[wi(a)]) >= 0.32 === false && a < b) a++; while (Math.abs(B[wi(b)]) < 0.32 && b > a) b--;
      a -= 3; b += 6 + Math.round(c.peak * 6);
      if (inPit(a, s, 6) || inPit(b, s, 6)) continue;
      const r0 = rand() * 10;
      for (let i = a; i <= b; i++) {
        const u = (i - a) / Math.max(1, b - a), taper = Math.min(1, Math.min(u, 1 - u) * (b - a) / 6), wob = Math.sin(i * 0.21 + r0) * 5 + Math.sin(i * 0.07 + r0 * 2) * 6;
        const max = Math.min(TW / 2 + 90 + wob, O.reach[s > 0 ? 1 : 0][wi(i)] - 4);
        idx.push(i); outer.push(Math.max(TW / 2 + 18, TW / 2 + 17 + (max - TW / 2 - 17) * Math.sqrt(Math.max(0, taper))));
      }
      const tracks = [];   // a car or two that went straight on
      const nt = c.peak > 0.8 ? 2 : 1;
      for (let k = 0; k < nt; k++) { const i0 = a + 2 + Math.floor(rand() * Math.max(1, (b - a) * 0.5)), l0 = TW / 2 - 4 - rand() * 10, len = 10 + rand() * 14, dl = 50 + rand() * 30, bend = (rand() - 0.5) * 30; tracks.push({ i0, l0, len, dl, bend, a: 0.18 + rand() * 0.16 }); }
      O.gravel.push({ s, idx, outer, tracks, seed: (rand() * 1e9) | 0 });
    }
    // worn verges: earth showing through the grass where cars run wide at the exits
    O.worn = [];
    for (const c of O.corners) {
      const s = -c.s; if (c.peak >= 0.32 || inPit(c.i1, s, 10)) continue;
      for (let k = 0; k < 5 + Math.floor(rand() * 5); k++) { const i = c.apex + Math.floor(rand() * (c.i1 - c.apex + 14)), l = TW / 2 + 20 + rand() * 18;
        if (O.reach[s > 0 ? 1 : 0][wi(i)] < l + 20) continue;
        const [x, y] = at(i, s * l); O.worn.push([x, y, 6 + rand() * 14, 3 + rand() * 5, t.ANG[wi(i)] + (rand() - 0.5) * 0.4, 0.12 + rand() * 0.2]); }
    }
    // resurfacing, transverse joints, repair patches, a longitudinal paving seam here and there
    const darkA = rand() > 0.5;
    O.resurf = []; for (let k = 0; k < 3 + Math.floor(rand() * 3); k++) { const i0 = Math.floor(rand() * N), n = 40 + Math.floor(rand() * 120); O.resurf.push([i0, n, (k % 2 === 0) === darkA ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.045)"]); }
    O.tones = []; for (let k = 0; k < Math.round(N / 160); k++) { const i0 = Math.floor(rand() * N), n = 50 + Math.floor(rand() * 220), w = TW * (0.35 + rand() * 0.6), l = (rand() - 0.5) * (TW - w); O.tones.push([i0, n, l, w, rand() > 0.5 ? `rgba(255,250,240,${0.015 + rand() * 0.025})` : `rgba(0,0,0,${0.02 + rand() * 0.035})`]); }
    O.patches = []; for (let k = 0; k < Math.round(N / 40); k++) { const i = Math.floor(rand() * N), l = (rand() - 0.5) * (TW - 30), w = 14 + rand() * 30, h = 8 + rand() * 22; const [x, y] = at(i, l); O.patches.push([x, y, w, h, t.ANG[i] + (rand() < 0.2 ? Math.PI / 2 : 0), rand() > 0.35 ? 0.1 + rand() * 0.07 : -0.05]); }
    O.seams = []; for (let k = 0; k < 4; k++) { const i0 = Math.floor(rand() * N), n = 60 + Math.floor(rand() * 200), l = (rand() > 0.5 ? 1 : -1) * (TW / 4 + (rand() - 0.5) * 10); O.seams.push([i0, n, l]); }
    O.cracks = []; for (let k = 0; k < Math.round(N / 30); k++) { const i = Math.floor(rand() * N), l = (rand() - 0.5) * (TW - 20); const [x, y] = at(i, l), pts = [[x, y]]; let a = rand() * TAU, px = x, py = y;
      for (let s = 0; s < 3 + rand() * 4; s++) { a += (rand() - 0.5) * 1.4; px += Math.cos(a) * (2 + rand() * 4); py += Math.sin(a) * (2 + rand() * 4); pts.push([px, py]); } O.cracks.push(pts); }
    // tyre marks: lock-ups into the braking zones of the big stops, wheelspin out of the slow corners
    O.skids = [];
    const sk = (i0, n, l0, dl, w, a, gap, two) => { const pts = []; for (let k = 0; k <= n; k++) { const i = i0 + k, u = k / Math.max(1, n); pts.push([i, l0 + dl * u * u]); } O.skids.push({ pts, w, a, gap, two }); };
    for (const c of O.corners) {
      if (c.peak < 0.55 || inPit(c.apex, 1, 0) && inPit(c.apex, -1, 0)) continue;
      const brake = Math.round(14 + 26 * clamp(c.peak / 1.6, 0, 1));
      for (let k = 0; k < 3 + Math.floor(c.peak * 5); k++) {
        const end = c.i0 - 2 - Math.floor(rand() * 10), n = 6 + Math.floor(rand() * brake), i0 = end - n, l0 = line[wi(i0)] + (rand() - 0.5) * 16;
        sk(i0, n, l0, (line[wi(end)] - line[wi(i0)]) * 0.6 + (rand() - 0.5) * 8, 2 + rand() * 1.6, 0.14 + rand() * 0.22, 15.5, rand() > 0.45);
      }
      if (c.peak > 0.9) for (let k = 0; k < 2 + Math.floor(rand() * 3); k++) {
        const i0 = c.apex + Math.floor(rand() * 4), n = 8 + Math.floor(rand() * 10), l0 = line[wi(i0)] + (rand() - 0.5) * 8;
        sk(i0, n, l0, -c.s * (12 + rand() * 18), 2.6 + rand() * 1.2, 0.22 + rand() * 0.2, 14, true);
      }
    }
    // marbles: little rubber pellets off line in the corners (outside the line at the apex, both sides on the exit)
    const mb = [];
    for (const c of O.corners) for (let i = c.i0; i <= c.i1 + 10; i++) for (let k = 0; k < 3; k++) {
      const j = wi(i), side = -c.s, l = side * (Math.abs(line[j]) * 0 + TW / 2 - 6 - rand() * 26);
      if (Math.abs(l - line[j]) < 22) continue; const [x, y] = at(j, l); mb.push(x, y, 0.6 + rand() * 0.9); }
    O.marbles = new Float32Array(mb);
    // standing water (in the rain): along the edges where it drains, and on the inside of the slow corners
    O.puddles = [];
    for (let k = 0; k < Math.round(N / 14); k++) { const i = Math.floor(rand() * N), edge = rand() < 0.7, l = edge ? (rand() > 0.5 ? 1 : -1) * (TW / 2 - 6 - rand() * 16) : (rand() - 0.5) * (TW - 40);
      const [x, y] = at(i, l); O.puddles.push([x, y, 10 + rand() * 30, 4 + rand() * 9, t.ANG[i] + (rand() - 0.5) * 0.3]); }
    // marshal access: a gap in the barrier screened by an overlapping section, and a service road behind it
    O.access = [];
    for (const s of [-1, 1]) { const W = O.wall[s > 0 ? 1 : 0]; let run = 0;
      for (let k = 0; k < N * 2 && O.access.length < 10; k++) { const i = wi(k); const ok = W[i] && Math.abs(B[i]) < 0.12 && !inPit(i, s, 30) && O.reach[s > 0 ? 1 : 0][i] >= WALL + 60;
        run = ok ? run + 1 : 0;
        if (run === 70 && k >= N * 0.1 && !O.access.some((q) => Math.abs(((q.i - i) % N + N + N / 2) % N - N / 2) < 140)) { O.access.push({ s, i: wi(i - 30), road: 50 }); run = 0; } } }
    // soft light and shade across the land: blobs of three rings each (cheap flat fills that read as soft gradients)
    { const r = mulberry(seed ^ 0x7a11), n = Math.round(t.WW * t.WH / (360 * 360)), b = [];
      for (let k = 0; k < n; k++) { const x = t.OX + r() * t.WW, y = t.OY + r() * t.WH, rx = 120 + r() * 300, ry = rx * (0.45 + r() * 0.5); b.push([x, y, rx, ry, r() * Math.PI, r() > 0.5 ? 1 : 0]); }
      O.blobs = b; }
    // finish line
    O.finish = 0;
    return (t._fground = O);
  }

  // ---------------------------------------------------------------- Painting helpers
  function visibleRanges(O, tile, margin) {   // index ranges [i0, i1] (unwrapped) of chunks that touch the tile (whole lap: null)
    if (!tile) return null;
    const { chunks, CH, N } = O, x0 = tile.x - margin, y0 = tile.y - margin, x1 = tile.x + tile.w + margin, y1 = tile.y + tile.h + margin;
    const vis = chunks.map((c) => c[2] >= x0 && c[0] <= x1 && c[3] >= y0 && c[1] <= y1);
    if (vis.every(Boolean)) return null;
    const out = [], M = chunks.length;
    for (let k = 0; k < M; k++) {
      if (!vis[k] || vis[(k - 1 + M) % M]) continue;
      let e = k; while (vis[(e + 1) % M] && e + 1 < k + M) e++;
      out.push([k * CH - CH, Math.min((e + 1) * CH + CH, k * CH - CH + N + 2 * CH)]);
    }
    return out;
  }
  function boxHits(tile, x, y, r) { return !tile || (x + r >= tile.x && x - r <= tile.x + tile.w && y + r >= tile.y && y - r <= tile.y + tile.h); }

  function paintBase(g, t, o) {
    if (!g || !t || !t.P || !t.N) return false;
    o = o || {};
    const TW = num(o.TW, 150), O = layout(t, TW), N = O.N, at = O.at, wi = O.wi, tile = o.tile || null;
    const tod = o.tod || "day", wet = !!o.wet, sun = o.sun || [0.55, 0.75], night = tod === "night", dusk = tod === "dusk" || tod === "dawn";
    const LP = LAND[O.decor], water = t.decor === "water", street = O.street;
    const X0 = tile ? tile.x : t.OX, Y0 = tile ? tile.y : t.OY, XW = tile ? tile.w : t.WW, YH = tile ? tile.h : t.WH;
    const ranges = visibleRanges(O, tile, 340), wide = visibleRanges(O, tile, 700);
    const inRanges = (rg, i) => { if (!rg) return true; for (const [a, b] of rg) { const k = ((i - a) % N + N) % N; if (k <= b - a) return true; } return false; };
    // path along the road at a lateral offset (a function of the index or a constant), over the visible ranges
    const lane = (rg, lat) => {
      const L = typeof lat === "function" ? lat : () => lat;
      g.beginPath();
      if (!rg) { for (let i = 0; i < N; i++) { const [x, y] = at(i, L(i)); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); return; }
      for (const [a, b] of rg) for (let i = a; i <= b; i++) { const [x, y] = at(i, L(wi(i))); i > a ? g.lineTo(x, y) : g.moveTo(x, y); }
    };
    const run = (i0, i1, lat) => { const L = typeof lat === "function" ? lat : () => lat; g.beginPath(); for (let i = i0; i <= i1; i++) { const [x, y] = at(i, L(i)); i > i0 ? g.lineTo(x, y) : g.moveTo(x, y); } };
    const runVisible = (i0, i1, m) => { for (let i = i0; i <= i1; i += 4) { const p = t.P[wi(i)]; if (boxHits(tile, p[0], p[1], m)) return true; } const p = t.P[wi(i1)]; return boxHits(tile, p[0], p[1], m); };
    const band = (i0, i1, l0, l1) => { g.beginPath(); for (let i = i0; i <= i1; i++) { const [x, y] = at(i, typeof l0 === "function" ? l0(i) : l0); i > i0 ? g.lineTo(x, y) : g.moveTo(x, y); } for (let i = i1; i >= i0; i--) { const [x, y] = at(i, typeof l1 === "function" ? l1(i) : l1); g.lineTo(x, y); } g.closePath(); };
    // patterns are anchored to whole device pixels (the world origin may sit at a fractional pixel) and sampled without
    // smoothing: crisp texels, and a cheap blit; tiles share the fractional part of their origin, so they match
    const M0 = g.getTransform ? g.getTransform() : null, align = M0 && M0.a === 1 && M0.d === 1 && !M0.b && !M0.c && typeof DOMMatrix !== "undefined";
    const pat = (cv) => { const p = g.createPattern(cv, "repeat"); if (p && align && p.setTransform) p.setTransform(new DOMMatrix([1, 0, 0, 1, Math.round(M0.e) - M0.e, Math.round(M0.f) - M0.f])); return p; };
    const WALL = TW / 2 + 98, APRON = TW / 2 + 17;

    const PF = o._prof; let last = PF ? performance.now() : 0;
    const mark = PF ? (n) => { g.getImageData(0, 0, 1, 1); const now = performance.now(); PF[n] = (PF[n] || 0) + now - last; last = now; } : () => {};
    g.save();
    if (tile) { g.beginPath(); g.rect(tile.x, tile.y, tile.w, tile.h); g.clip(); }
    g.lineJoin = "round"; g.lineCap = "round"; g.imageSmoothingEnabled = false;

    // ------------------------------------------------ 1. the land
    const grassPat = pat(grassTex(LP.grass, O.seed & 255, O.decor === "rock", LP.light, (O.seed & 1) === 1));
    const blobs = (light, dark) => {   // the soft light and shade, rings drawn as one path per colour and ring
      for (const ring of [1, 0.55]) for (const sd of [0, 1]) {
        g.beginPath(); let any = false;
        for (const [x, y, rx, ry, a, li] of O.blobs) { if (li !== sd || !boxHits(tile, x, y, rx)) continue; g.moveTo(x + Math.cos(a) * rx * ring, y + Math.sin(a) * rx * ring); g.ellipse(x, y, rx * ring, ry * ring, a, 0, TAU); any = true; }
        if (any) { g.fillStyle = sd ? light : dark; g.fill(); }
      }
    };
    if (!water) {
      g.fillStyle = grassPat; g.fillRect(X0, Y0, XW, YH);
      mark("fill");
      blobs(LP.blobL, LP.blobD);
      mark("stripes");
      if (O.decor === "rock") {   // a dry plain: sandy earth showing through
        const r = mulberry(O.seed ^ 77); g.fillStyle = "rgba(160,134,92,0.09)"; g.beginPath();
        for (let k = 0; k < 220; k++) { const x = t.OX + r() * t.WW, y = t.OY + r() * t.WH, rx = 40 + r() * 160, ry = 20 + r() * 70, a = r() * 3;
          if (!boxHits(tile, x, y, rx)) continue; g.moveTo(x + Math.cos(a) * rx, y + Math.sin(a) * rx); g.ellipse(x, y, rx, ry, a, 0, TAU); }
        g.fill();
      }
      mark("rock");
    } else {
      // the sea: everything further than TW/2 + 160 from the road (where the renderer puts its glints), then a rock
      // revetment at the shore and the land as wide strokes along the road
      g.fillStyle = pat(waterTex(O.seed & 255, "#1b5d82")); g.fillRect(X0, Y0, XW, YH);
      mark("fill");
      lane(wide, 0); g.strokeStyle = "rgba(70,160,175,0.3)"; g.lineWidth = TW + 2 * 245; g.stroke();
      lane(wide, 0); g.strokeStyle = "#3b3935"; g.lineWidth = TW + 2 * 178; g.stroke();
      lane(wide, 0); g.strokeStyle = pat(gravelTex("#8a857c", "#4a4640", O.seed ^ 5)); g.lineWidth = TW + 2 * 175; g.stroke();   // the rock revetment
      lane(wide, 0); g.strokeStyle = street ? pat(concreteTex(O.seed & 63)) : grassPat; g.lineWidth = TW + 2 * 160; g.stroke();
      for (const s of [-1, 1]) { lane(wide, s * (TW / 2 + 160)); g.strokeStyle = street ? "rgba(228,224,214,0.9)" : "rgba(52,70,30,0.45)"; g.lineWidth = 3; g.stroke(); }   // the quay coping
    }
    if (wet) { g.fillStyle = "rgba(0,18,12,0.1)"; g.fillRect(X0, Y0, XW, YH); }   // soaked grass and earth read darker
    mark("sea");
    // mowing stripes along the verges (inside the barriers) and a dusting of grass colour change near the road
    if (!street || !water) for (const s of [-1, 1]) for (let k = 0; k < 5; k++) {
      const l = TW / 2 + 22 + k * 16;
      lane(ranges, (i) => s * Math.min(l, O.reach[s > 0 ? 1 : 0][i] - 6)); g.strokeStyle = k % 2 ? LP.dark : LP.light; g.lineWidth = 16; g.lineCap = "butt"; g.stroke(); g.lineCap = "round";
    }
    mark("mow");
    // worn verges
    for (const [x, y, rx, ry, a, al] of O.worn) { if (!boxHits(tile, x, y, rx * 1.1 + 4)) continue; g.fillStyle = LP.earth; g.globalAlpha = al; g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, TAU); g.fill(); g.globalAlpha = al * 0.6; g.beginPath(); g.ellipse(x + rx * 0.4, y, rx * 0.6, ry * 0.7, a, 0, TAU); g.fill(); }
    g.globalAlpha = 1;
    mark("worn");
    // service roads behind the barrier at the marshal access points
    for (const ac of O.access) {
      const i0 = ac.i - ac.road, i1 = ac.i + ac.road, s = ac.s, l = WALL + 34;
      if (!runVisible(i0, i1, 300)) continue;
      run(i0, i1, s * l); g.strokeStyle = "rgba(0,0,0,0.15)"; g.lineWidth = 20; g.stroke(); g.strokeStyle = "#7d7a72"; g.lineWidth = 16; g.stroke();
      g.strokeStyle = pat(asphaltTex("#6f6d68", O.seed ^ 3, 96)); g.lineWidth = 15; g.stroke();
      const [x0, y0] = at(ac.i + 2, s * (WALL - 6)), [x1, y1] = at(ac.i + 8, s * l);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.strokeStyle = "#7d7a72"; g.lineWidth = 12; g.stroke();
    }

    mark("service");
    // ------------------------------------------------ 2. gravel traps
    const gTex = pat(gravelTex(LP.gravel, LP.gravelDark, O.seed & 127));
    for (const gr of O.gravel) {
      const i0 = gr.idx[0], i1 = gr.idx[gr.idx.length - 1], s = gr.s, outer = (i) => s * gr.outer[i - i0];
      if (!runVisible(i0, i1, 260)) continue;
      g.save(); g.translate(sun[0] * 1.5, sun[1] * 1.5); band(i0, i1, s * (APRON - 2), (i) => outer(i) + s * 1.5); g.fillStyle = "rgba(60,48,26,0.5)"; g.fill(); g.restore();   // the lip where gravel meets grass
      band(i0, i1, s * (APRON - 2), outer); g.fillStyle = gTex; g.fill();
      g.save(); g.clip();
      // raked lines along the trap, then the odd car track through it
      for (let l = APRON + 6; l < WALL; l += 5.5) { run(i0, i1, s * l); g.strokeStyle = "rgba(255,250,235,0.13)"; g.lineWidth = 1.4; g.stroke(); run(i0, i1, s * (l + 1.6)); g.strokeStyle = "rgba(60,45,20,0.11)"; g.lineWidth = 1.2; g.stroke(); }
      for (const tr of gr.tracks) for (const off of [-8, 8]) {
        g.beginPath();
        for (let k = 0; k <= 12; k++) { const u = k / 12, i = tr.i0 + u * tr.len, l = s * (tr.l0 + tr.dl * u + off * (1 - u * 0.2)) + tr.bend * u * u, [x, y] = at(Math.round(i), l); k ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.strokeStyle = `rgba(70,52,28,${tr.a})`; g.lineWidth = 4.5; g.stroke(); g.strokeStyle = `rgba(255,245,220,${tr.a * 0.5})`; g.lineWidth = 1; g.stroke();
      }
      // a softer edge: darker gravel near the grass, grass blades growing in at the edge
      band(i0, i1, outer, (i) => outer(i) - s * 5); g.fillStyle = "rgba(70,60,40,0.16)"; g.fill();
      g.restore();
    }

    mark("gravel");
    // ------------------------------------------------ 3. the pit side (concrete) and the apron round the road
    if (O.pit) {
      const { iIn, len, side } = O.pit, i0 = iIn - 6, i1 = iIn + len + 6;
      if (runVisible(i0, i1, 300)) {
        band(i0, i1, side * (TW / 2), side * (WALL + 4)); g.fillStyle = "#8a8b88"; g.fill(); g.fillStyle = pat(concreteTex((O.seed >> 3) & 63)); g.fill();
      }
    }
    lane(ranges, 0); g.strokeStyle = "rgba(0,0,0,0.22)"; g.lineWidth = TW + 2 * 17 + 3; g.stroke();     // grass lip / shadow at the apron edge
    const apronTex = pat(asphaltTex(wet ? "#43464b" : "#5a5c5f", O.seed ^ 9, 128));
    lane(ranges, 0); g.strokeStyle = apronTex; g.lineWidth = TW + 2 * 17; g.stroke();

    mark("apron");
    // ------------------------------------------------ 4. barriers: ambient occlusion, a shadow cast along the sun, the rail or wall
    const concrete = street;
    const wallRuns = [];
    for (const s of [-1, 1]) { const W = O.wall[s > 0 ? 1 : 0]; let a = -1;
      // start outside a run so runs don't break at index 0
      let st = 0; while (st < N && W[st]) st++; if (st === N) { wallRuns.push({ s, i0: 0, i1: N, closed: true }); continue; }
      for (let k = 1; k <= N; k++) { const i = st + k, on = !!W[wi(i)] && !O.access.some((q) => q.s === s && ((wi(i) - q.i + N) % N) < 6);
        if (on && a < 0) a = i; if (!on && a >= 0) { if (i - a > 2) wallRuns.push({ s, i0: a, i1: i - 1 }); a = -1; } } }
    for (const ac of O.access) wallRuns.push({ s: ac.s, i0: ac.i - 6, i1: ac.i + 12, l: WALL + 12 });
    const wallH = concrete ? 9 : 6, shx = sun[0] * wallH * 0.5, shy = sun[1] * wallH * 0.5;
    for (const w of wallRuns) {
      if (!runVisible(w.i0, w.i1, 260)) continue;
      const l = w.s * (w.l || WALL), pitW = O.inPit(w.i0, w.s, 0) && O.inPit(w.i1, w.s, 0);
      const path = () => (w.closed ? lane(ranges, l) : run(w.i0, w.i1, l));
      path(); g.strokeStyle = "rgba(0,0,0,0.13)"; g.lineWidth = 12; g.stroke();                               // ambient occlusion
      g.save(); g.translate(shx, shy); path(); g.strokeStyle = night ? "rgba(0,0,0,0.18)" : "rgba(10,20,40,0.3)"; g.lineWidth = concrete || pitW ? 7 : 4; g.stroke(); g.restore();
      path(); g.lineCap = "butt";
      if (concrete || pitW) { g.strokeStyle = "#b9b6ae"; g.lineWidth = 6; g.stroke(); path(); g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = 2; g.stroke(); }
      else { g.strokeStyle = "#8d949b"; g.lineWidth = 3.4; g.stroke(); path(); g.strokeStyle = "rgba(235,240,245,0.75)"; g.lineWidth = 1.2; g.stroke(); }
      g.lineCap = "round";
      if (!concrete && !pitW) { g.fillStyle = "#33363a"; for (let i = w.i0; i <= w.i1; i += 2) { const [x, y] = at(i, l + w.s * 2.5); if (boxHits(tile, x, y, 3)) g.fillRect(x - 1.2, y - 1.2, 2.4, 2.4); } }
      else if (concrete) { g.strokeStyle = "rgba(40,42,46,0.55)"; g.lineWidth = 1; for (let i = w.i0; i <= w.i1; i += 3) { const [x0, y0] = at(i, l - w.s * 3), [x1, y1] = at(i, l + w.s * 3); if (boxHits(tile, x0, y0, 4)) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); } } }
    }

    mark("barrier");
    // ------------------------------------------------ 5. the asphalt
    const base = wet ? "#30343a" : "#474a4f";
    lane(ranges, 0); g.strokeStyle = pat(asphaltTex(base, O.seed & 1023)); g.lineWidth = TW; g.stroke();
    mark("asphalt");
    g.lineCap = "butt";   // large-scale tone along the lap: older and newer lanes of asphalt, soft-edged
    for (const [i0, n, l, w, col] of O.tones) { if (!runVisible(i0, i0 + n, 260)) continue; run(i0, i0 + n, l); g.strokeStyle = col; g.lineWidth = w; g.stroke(); g.lineWidth = w * 0.6; g.stroke(); }
    g.lineCap = "round";
    mark("tone");
    // resurfaced sections with crisp joints, large-scale tone along the lap
    g.lineCap = "butt";
    for (const [i0, n, col] of O.resurf) { if (!runVisible(i0, i0 + n, 200)) continue; run(i0, i0 + n, 0); g.strokeStyle = col; g.lineWidth = TW; g.stroke();
      for (const i of [i0, i0 + n]) { const [x0, y0] = at(i, -TW / 2), [x1, y1] = at(i, TW / 2); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.strokeStyle = "rgba(0,0,0,0.3)"; g.lineWidth = 1.2; g.stroke(); } }
    for (const [i0, n, l] of O.seams) { if (!runVisible(i0, i0 + n, 200)) continue; run(i0, i0 + n, l); g.strokeStyle = "rgba(0,0,0,0.16)"; g.lineWidth = 1.1; g.stroke(); run(i0, i0 + n, l + 1); g.strokeStyle = "rgba(255,255,255,0.04)"; g.lineWidth = 1; g.stroke(); }
    for (const [x, y, w, h, a, v] of O.patches) { if (!boxHits(tile, x, y, Math.hypot(w, h) / 2 + 2)) continue;
      const ca = Math.cos(a), sa = Math.sin(a), P4 = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([u, q]) => [x + u * ca - q * sa, y + u * sa + q * ca]);
      g.beginPath(); P4.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py))); g.closePath();
      g.fillStyle = v > 0 ? `rgba(0,0,0,${v})` : `rgba(255,255,255,${-v})`; g.fill(); g.strokeStyle = "rgba(0,0,0,0.18)"; g.lineWidth = 0.8; g.stroke(); }
    g.lineCap = "round";
    g.strokeStyle = "rgba(0,0,0,0.13)"; g.lineWidth = 0.6;
    for (const pts of O.cracks) { const [x, y] = pts[0]; if (!boxHits(tile, x, y, 50)) continue; g.beginPath(); pts.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke(); }
    mark("resurf");
    // dust off line: lighter near both edges
    for (const s of [-1, 1]) { lane(ranges, s * (TW / 2 - 13)); g.strokeStyle = wet ? "rgba(255,255,255,0.02)" : "rgba(230,225,210,0.05)"; g.lineWidth = 22; g.stroke(); lane(ranges, s * (TW / 2 - 6)); g.strokeStyle = wet ? "rgba(255,255,255,0.015)" : "rgba(230,225,210,0.05)"; g.lineWidth = 9; g.stroke(); }
    mark("dust");
    // the rubbered racing line: a broad darker band, darker and narrower where the cars load the tyres, two wheel tracks
    const line = O.line, G1 = O.G1;
    lane(ranges, (i) => line[i]); g.strokeStyle = wet ? "rgba(0,0,0,0.14)" : "rgba(0,0,0,0.13)"; g.lineWidth = 40; g.stroke();
    lane(ranges, (i) => line[i]); g.strokeStyle = "rgba(0,0,0,0.08)"; g.lineWidth = 26; g.stroke();
    for (const off of [-8.5, 8.5]) { lane(ranges, (i) => line[i] + off); g.strokeStyle = "rgba(0,0,0,0.07)"; g.lineWidth = 5; g.stroke(); }
    g.lineCap = "butt";
    for (const c of O.corners) {   // the heavy rubber from the braking zone to the exit
      const i0 = c.i0 - 16, i1 = c.i1 + 6; if (!runVisible(i0, i1, 160)) continue;
      const k = clamp(c.peak / 1.2, 0.2, 1);
      run(i0 + 6, i1 - 2, (i) => line[wi(i)]); g.strokeStyle = `rgba(0,0,0,${0.06 + 0.07 * k})`; g.lineWidth = 30; g.stroke();
      run(i0 + 10, i1 - 5, (i) => line[wi(i)]); g.strokeStyle = `rgba(0,0,0,${0.05 + 0.06 * k})`; g.lineWidth = 20; g.stroke();
    }
    g.lineCap = "round";
    mark("rubber");
    // tyre marks
    for (const sk of O.skids) {
      const i0 = sk.pts[0][0], i1 = sk.pts[sk.pts.length - 1][0]; if (!runVisible(i0, i1, 120)) continue;
      for (const off of sk.two ? [-sk.gap / 2, sk.gap / 2] : [sk.gap / 2]) {
        const n = sk.pts.length;
        for (let k = 1; k < n; k++) {   // fade in along the mark
          const [ia, la] = sk.pts[k - 1], [ib, lb] = sk.pts[k], [xa, ya] = at(ia, la + off), [xb, yb] = at(ib, lb + off);
          g.strokeStyle = `rgba(14,14,16,${sk.a * Math.min(1, (k + 1) / (n * 0.5))})`; g.lineWidth = sk.w; g.beginPath(); g.moveTo(xa, ya); g.lineTo(xb, yb); g.stroke();
        }
      }
    }
    mark("skids");
    // marbles
    { const M = O.marbles; g.fillStyle = wet ? "rgba(10,10,12,0.25)" : "rgba(16,16,18,0.42)";
      for (let k = 0; k < M.length; k += 3) { const x = M[k], y = M[k + 1]; if (tile && (x < X0 - 3 || x > X0 + XW + 3 || y < Y0 - 3 || y > Y0 + YH + 3)) continue; g.fillRect(x, y, M[k + 2], M[k + 2]); } }
    mark("marbles");
    // wet: a cool sheen and standing water
    if (wet) {
      lane(ranges, 0); g.strokeStyle = "rgba(110,140,180,0.09)"; g.lineWidth = TW; g.stroke();
      lane(ranges, (i) => line[i]); g.strokeStyle = "rgba(170,195,225,0.05)"; g.lineWidth = 30; g.stroke();
      for (const [x, y, rx, ry, a] of O.puddles) { if (!boxHits(tile, x, y, rx + 4)) continue;
        const ca = Math.cos(a), sa = Math.sin(a), hx = x - rx * 0.25 * ca + ry * 0.3 * sa, hy = y - rx * 0.25 * sa - ry * 0.3 * ca;
        g.fillStyle = "rgba(20,26,34,0.28)"; g.beginPath(); g.ellipse(x, y, rx + 2, ry + 1.5, a, 0, TAU); g.fill();
        g.fillStyle = "rgba(150,175,210,0.22)"; g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, TAU); g.fill();
        g.fillStyle = "rgba(220,235,255,0.12)"; g.beginPath(); g.ellipse(hx, hy, rx * 0.5, ry * 0.35, a, 0, TAU); g.fill(); }
    }

    mark("wet");
    // ------------------------------------------------ 6. white lines at the edges of the road
    g.lineCap = "butt";
    for (const s of [-1, 1]) { lane(ranges, s * (TW / 2 - 2)); g.strokeStyle = wet ? "rgba(225,228,232,0.85)" : "rgba(244,243,238,0.94)"; g.lineWidth = 3.4; g.stroke(); }
    g.lineCap = "round";

    mark("lines");
    // ------------------------------------------------ 7. kerbs
    for (const kb of O.kerbs) {
      const { s, i0, i1, w, col } = kb; if (!runVisible(i0, i1, 200)) continue;
      const lo = s * (TW / 2 - 0.5), wOf = (i) => { const u = Math.min(i - i0, i1 - i) / 3; return w * clamp(u, 0.25, 1); }, hi = (i) => s * (TW / 2 - 0.5 + wOf(i));
      if (kb.green) { band(i0 + 2, i1, (i) => hi(i), (i) => s * (TW / 2 + 16)); g.fillStyle = "#2f7b4a"; g.fill(); g.fillStyle = "rgba(255,255,255,0.06)"; g.fill(); }
      // shadow on the ground beyond the raised outer edge
      g.save(); g.translate(sun[0] * 1.6, sun[1] * 1.6); band(i0, i1, (i) => hi(i) - s * 2, hi); g.fillStyle = night ? "rgba(0,0,0,0.25)" : "rgba(10,15,30,0.38)"; g.fill(); g.restore();
      for (let i = i0; i < i1; i++) {
        const a0 = at(i, lo), a1 = at(i + 1, lo), b1 = at(i + 1, hi(i + 1)), b0 = at(i, hi(i));
        if (!boxHits(tile, a0[0], a0[1], 30)) continue;
        g.fillStyle = ((i % N) + N) % 2 ? col[0] : col[1]; g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(a1[0], a1[1]); g.lineTo(b1[0], b1[1]); g.lineTo(b0[0], b0[1]); g.closePath(); g.fill();
      }
      // bevel: a bright lip on the track side, the slope darkening outward, a hard outer edge; wear on the kerb top
      run(i0, i1, (i) => lo + s * 1.2); g.strokeStyle = "rgba(255,255,255,0.32)"; g.lineWidth = 1.6; g.lineCap = "butt"; g.stroke();
      band(i0, i1, (i) => lo + s * wOf(i) * 0.55, hi); g.fillStyle = "rgba(0,0,0,0.13)"; g.fill();
      run(i0, i1, (i) => hi(i) - s * 0.7); g.strokeStyle = "rgba(0,0,0,0.4)"; g.lineWidth = 1.3; g.stroke();
      run(i0 + 1, i1 - 1, (i) => lo + s * wOf(i) * 0.35); g.strokeStyle = "rgba(20,20,22,0.16)"; g.lineWidth = 4; g.stroke();   // rubber on the kerb
      g.lineCap = "round";
    }

    mark("kerbs");
    // ------------------------------------------------ 8. finish line: a chequered band across the road just past the start line
    { const i = O.finish, a = t.ANG[i], p = t.P[i];
      if (boxHits(tile, p[0], p[1], TW)) {
        const sq = 5, n = Math.floor((TW - 6) / sq), ca = Math.cos(a), sa = Math.sin(a);
        for (let r = 0; r < 2; r++) for (let c = 0; c < n; c++) {
          const u0 = 2 + r * sq, v0 = -TW / 2 + 3 + c * sq, Q = [[u0, v0], [u0 + sq, v0], [u0 + sq, v0 + sq], [u0, v0 + sq]].map(([u, v]) => [p[0] + u * ca - v * sa, p[1] + u * sa + v * ca]);
          g.fillStyle = (r + c) % 2 ? "rgba(18,18,20,0.95)" : "rgba(246,246,242,0.95)"; g.beginPath(); Q.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py))); g.closePath(); g.fill();
        }
      } }
    // lamp bases
    if (o.lampsOf) for (const [x, y] of o.lampsOf(t)) if (boxHits(tile, x, y, 8)) { g.fillStyle = "rgba(0,0,0,0.2)"; g.fillRect(x - 4, y - 4, 9, 9); g.fillStyle = "#9a9b98"; g.fillRect(x - 4.5, y - 4.5, 8, 8); g.fillStyle = "#3a3c40"; g.beginPath(); g.arc(x - 0.5, y - 0.5, 2.2, 0, TAU); g.fill(); }
    // dusk and night: a touch of cool shade baked in (the darkness itself is live)
    if (night || dusk) { g.fillStyle = night ? "rgba(10,18,40,0.10)" : "rgba(40,24,30,0.05)"; g.fillRect(X0, Y0, XW, YH); }
    g.restore(); mark("end");
    return true;
  }

  const api = { paintBase, _layout: layout };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaGround = api;
})(typeof window !== "undefined" ? window : globalThis);
