"use strict";
// Kerbside Grand Prix — Grand Prix Series effects (see games/kerbside/FORMULA.md, "Graphics"). Only for race.mode
// "formula"; racer-render.js calls update(dt, race, { emit, K, G }) every frame and draw(ctx, race, { layer, … }) in
// a "ground" layer (under the cars) and an "above" layer (over the cars and props), both in world coordinates.
// The shared particles in racer-render.js already give every car its slide smoke, dust, light spray, nitro flame and
// sparks; this module adds what makes it look like a single-seater race:
//   rain     — the rooster tail (a dense plume off the rear tyres, thicker with speed, plus spray blobs and a mist
//              that lingers), front-wheel spray, the blinking rear rain light glowing through it, and a veil over the
//              screen when you follow another car through its spray;
//   sparks   — off the floor plank over the kerbs, on bumps and at top speed down the straights (glowing at night);
//   brakes   — lock-up smoke off one front tyre, a flat-spot puff when it lets go, short black lock-up lines;
//   rubber   — marbles building up off the racing line on the corners as the race goes on;
//   heat     — a haze shimmer behind the cars on the grid and in the pit lane;
//   rules    — an air wake while the overtake boost is open, an energy glow at the rear while ERS deploys, dust and
//              air-gun puffs at a pit stop and wheelspin smoke leaving the box (from c.f, read defensively);
//   finish   — the chequered flag waved at the line once the leader finishes, confetti over the winner, fireworks
//              over the finish and the podium; the safety car's lights only if racer-formula-view.js isn't there.
// One fixed pool of particles (capped by quality: Low 110, Medium 320, High 640, fewer with reduced motion), a
// capped ring of marbles and lock-up marks, and a few cached soft sprites. Canvas 2D only, no assets.
(function (root) {
  const doc = root.document;
  let TW = 150;
  try { TW = (typeof module !== "undefined" && module.exports ? require("./racer.js") : root.JarvisRacer).TW || 150; } catch (e) { TW = 150; }
  const now = () => (root.performance && root.performance.now ? root.performance.now() : Date.now()) / 1000;
  const rnd = Math.random, num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);

  // ---------------------------------------------------------------- Pool
  const PMAX = 640;
  const CAP = [110, 320, 640], MARBLES = [60, 260, 420], MARKS = [30, 90, 160];
  const P = { x: new Float32Array(PMAX), y: new Float32Array(PMAX), vx: new Float32Array(PMAX), vy: new Float32Array(PMAX),
    ux: new Float32Array(PMAX), uy: new Float32Array(PMAX), life: new Float32Array(PMAX), max: new Float32Array(PMAX), size: new Float32Array(PMAX), a: new Float32Array(PMAX),
    kind: new Uint8Array(PMAX), col: new Array(PMAX).fill(null), n: 0 };
  // kinds: the layer each one draws in, and how fast it slows down (per 1/60 s)
  const SPRAY = 1, MIST = 2, SPARK = 3, LOCK = 4, PIT = 5, FW = 6, WHEEL = 7;
  const ABOVE = [0, 1, 1, 1, 0, 0, 1, 1], DRAG = [1, 0.935, 0.975, 0.95, 0.95, 0.92, 0.968, 0.9];
  const MM = 420, MK = 160;
  const S = { race: null, cap: CAP[1], marb: new Float32Array(MM * 3), mN: 0, mHead: 0, mAcc: 0,
    mark: new Float32Array(MK * 5), kN: 0, kHead: 0, cars: new Map(), fin: null, fwT: 0, flashes: [], veil: 0,
    view: null, lastUpd: 0, lastDraw: 0, emitted: 0 };

  function reset(race) {
    P.n = 0; S.race = race; S.mN = S.mHead = 0; S.mAcc = 0; S.kN = S.kHead = 0; S.cars = new Map(); S.fin = null;
    S.fwT = 0; S.flashes = []; S.veil = 0; S.view = null;
  }
  function add(kind, x, y, vx, vy, life, size, a, col) {
    if (P.n >= S.cap) return -1;
    const i = P.n++; P.x[i] = x; P.y[i] = y; P.vx[i] = vx; P.vy[i] = vy; P.life[i] = life; P.max[i] = life; P.size[i] = size;
    P.a[i] = a; P.kind[i] = kind; P.col[i] = col || null; P.ux[i] = 0; P.uy[i] = 0; S.emitted++; return i;
  }
  const dragF = new Float32Array(8);
  function stepPool(dt) {
    for (let k = 1; k < 8; k++) dragF[k] = Math.pow(DRAG[k], dt * 60);
    for (let i = 0; i < P.n; i++) {
      P.life[i] -= dt;
      if (P.life[i] <= 0) {
        const j = --P.n;
        P.x[i] = P.x[j]; P.y[i] = P.y[j]; P.vx[i] = P.vx[j]; P.vy[i] = P.vy[j]; P.life[i] = P.life[j]; P.max[i] = P.max[j];
        P.size[i] = P.size[j]; P.a[i] = P.a[j]; P.ux[i] = P.ux[j]; P.uy[i] = P.uy[j]; P.kind[i] = P.kind[j]; P.col[i] = P.col[j]; P.col[j] = null; i--; continue;
      }
      const d = dragF[P.kind[i]]; P.vx[i] *= d; P.vy[i] *= d; P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt;
    }
    for (let i = S.flashes.length - 1; i >= 0; i--) if ((S.flashes[i][3] -= dt) <= 0) S.flashes.splice(i, 1);
  }
  function addMarble(x, y, s) {
    const i = S.mHead; S.marb[i * 3] = x; S.marb[i * 3 + 1] = y; S.marb[i * 3 + 2] = s;
    S.mHead = (S.mHead + 1) % S.mCap; S.mN = Math.min(S.mCap, S.mN + 1);
  }
  function addMark(x1, y1, x2, y2) {
    const i = S.kHead * 5; S.mark[i] = x1; S.mark[i + 1] = y1; S.mark[i + 2] = x2; S.mark[i + 3] = y2; S.mark[i + 4] = 1;
    S.kHead = (S.kHead + 1) % S.kCap; S.kN = Math.min(S.kCap, S.kN + 1);
  }

  // ---------------------------------------------------------------- Sprites (cached; none in Node)
  const sprites = {};
  function canvas(w, h) { if (!doc || !doc.createElement) return null; const c = doc.createElement("canvas"); c.width = w; c.height = h; return c; }
  function blob(night) {   // a soft round mist blob
    const k = "b" + (night ? 1 : 0); if (k in sprites) return sprites[k];
    const cv = canvas(48, 48); if (cv) {
      const g = cv.getContext("2d"), gr = g.createRadialGradient(24, 24, 0, 24, 24, 24), c = night ? "168,182,206" : "232,238,245";
      gr.addColorStop(0, `rgba(${c},0.85)`); gr.addColorStop(0.45, `rgba(${c},0.42)`); gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, 48, 48);
    }
    return (sprites[k] = cv);
  }
  function plume(night) {   // the rooster tail: dense at the tyres (right edge), widening and thinning behind (left)
    const k = "p" + (night ? 1 : 0); if (k in sprites) return sprites[k];
    const cv = canvas(160, 64); if (cv) {
      const g = cv.getContext("2d"), c = night ? "160,175,200" : "236,241,247";
      for (let i = 0; i < 14; i++) {
        const f = i / 13, x = 150 - f * 128, r = 9 + f * 21, a = 0.5 * (1 - f * 0.75);
        for (const yo of f < 0.35 ? [-12 + f * 20, 12 - f * 20] : [0]) {
          const gr = g.createRadialGradient(x, 32 + yo, 0, x, 32 + yo, r);
          gr.addColorStop(0, `rgba(${c},${a.toFixed(3)})`); gr.addColorStop(1, `rgba(${c},0)`);
          g.fillStyle = gr; g.beginPath(); g.arc(x, 32 + yo, r, 0, 7); g.fill();
        }
      }
    }
    return (sprites[k] = cv);
  }
  function glow(col) {   // an additive glow dot in one colour ("r,g,b")
    const k = "g" + col; if (k in sprites) return sprites[k];
    const cv = canvas(32, 32); if (cv) {
      const g = cv.getContext("2d"), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, `rgba(${col},0.95)`); gr.addColorStop(0.3, `rgba(${col},0.45)`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    }
    return (sprites[k] = cv);
  }

  // ---------------------------------------------------------------- Per-car state
  function carState(c) {
    let s = S.cars.get(c);
    if (!s) { s = { spray: 0, wheel: 0, lock: 0, side: 1, braking: false, prev: 0, pit: "none", launch: 0, lockAcc: 0, mx: NaN, my: NaN,
      wake: [], wakeT: 0, h: hashOf(c), idx: c.idx }; S.cars.set(c, s); }
    return s;
  }
  function hashOf(c) { let h = 7; for (const ch of String(c.id || c.code || c.num || "x")) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return (h % 1000) / 1000; }
  const topOf = (c) => (c.spec && c.spec.acc && c.spec.drag ? c.spec.acc / c.spec.drag : 1000);
  const fOf = (c) => (c.f && typeof c.f === "object" ? c.f : null);
  function rel(c, lx, ly) { const ca = Math.cos(c.a || 0), sa = Math.sin(c.a || 0); return [c.x + ca * lx - sa * ly, c.y + sa * lx + ca * ly]; }
  function qLevel(G) { return G && G.q && typeof G.q.level === "number" ? G.q.level : 1; }
  function inView(c, pad) { const v = S.view; return !v || (Math.abs(c.x - v.cx) < v.r + pad && Math.abs(c.y - v.cy) < v.r + pad); }

  // ---------------------------------------------------------------- Update
  function update(dt, race, o) {
    if (!race || race.mode !== "formula" || !Array.isArray(race.cars)) return;
    if (S.race !== race) reset(race);
    dt = Math.max(0, Math.min(0.05, num(dt, 0)));
    const G = (o && o.G) || null, emit = o && o.emit, K = (o && o.K) || {}, q = qLevel(G), reduce = !!(G && G.reduce);
    S.cap = Math.round(CAP[q] * (reduce ? 0.6 : 1)); S.mCap = MARBLES[q]; S.kCap = MARKS[q];
    if (S.mN > S.mCap) { S.mN = S.mCap; S.mHead %= S.mCap; } if (S.kN > S.kCap) { S.kN = S.kCap; S.kHead %= S.kCap; }
    S.lastUpd = now();
    if (dt <= 0) return;
    const wet = num(race.wetness, 0), running = race.state === "race" || race.state === "done", t = race.trk;
    const bumps = bumpsOf(t);
    let wetCars = 0;
    if (wet > 0.15) for (const c of race.cars) if (!c.out && !c.hidden && (c.fwd || 0) > 180 && inView(c, 200)) wetCars++;
    const share = Math.min(1, 7 / Math.max(1, wetCars)) * (q === 0 ? 0.35 : reduce ? 0.6 : 1);
    for (const c of race.cars) {
      const s = carState(c), f = fOf(c);
      if (c.out || c.hidden) { s.prev = 0; continue; }
      const sp = Math.max(0, num(c.fwd, 0)), top = topOf(c), spf = Math.min(1, sp / top), vis = inView(c, 260);
      const vx = num(c.vx, 0), vy = num(c.vy, 0), ca = Math.cos(c.a || 0), sa = Math.sin(c.a || 0);
      // the rooster tail and the front-wheel spray
      if (wet > 0.15 && sp > 140 && c.on !== false && vis && q > 0) {
        const k = Math.min(1, (sp - 140) / 520) * wet * share;
        s.spray += dt * 40 * k;
        while (s.spray >= 1) {
          s.spray--; const side = rnd() < 0.5 ? -1 : 1, [x, y] = rel(c, -17 - rnd() * 6, side * (8 + rnd() * 6)), m = 0.5 + rnd() * 0.25, j = (rnd() - 0.5) * 60;
          add(SPRAY, x, y, vx * m - ca * 40 - sa * j, vy * m - sa * 40 + ca * j, 0.6 + rnd() * 0.6, 7 + rnd() * 6, 0.22 + 0.3 * wet);
          if (rnd() < 0.22 && q > 1) add(MIST, x, y, vx * 0.18, vy * 0.18, 1.8 + rnd() * 1.2, 16 + rnd() * 8, 0.05 + 0.07 * wet);
        }
        s.wheel += dt * 30 * k;
        while (s.wheel >= 1) {
          s.wheel--; const side = rnd() < 0.5 ? -1 : 1, [x, y] = rel(c, 11, side * 14), out = 70 + rnd() * 80;
          add(WHEEL, x, y, vx * 0.8 - sa * side * out, vy * 0.8 + ca * side * out, 0.22 + rnd() * 0.15, 1.6, 0.5);
        }
      }
      // sparks off the floor plank: kerbs at speed, bumps, and now and then at top speed on the straights
      const low = f && f.setup && num(f.setup.ride, 0) < 0 ? 1.5 : 1;
      // a crest or bump on the track (fixed spots, so the whole pack sparks in the same places), the first bite of a
      // hard stop from top speed (the nose dips), the kerbs, and now and then flat out
      let crest = false;
      if (bumps && typeof c.idx === "number" && typeof s.idx === "number" && c.idx !== s.idx && sp > 380) {
        const N = bumps.length, d = ((c.idx - s.idx) % N + N) % N;
        if (d < 40) for (let k = 1; k <= d && !crest; k++) crest = bumps[(s.idx + k) % N] === 1;
      }
      s.idx = c.idx;
      const dive = !!c.brakeOn && !s.braking && sp > 560 && rnd() < 0.6;
      const hit = (crest && rnd() < 0.75 * low) || dive || (c.surf === "kerb" && sp > 260 && rnd() < dt * 9 * low) || (spf > 0.86 && rnd() < dt * 0.9 * low) || (sp > 480 && rnd() < dt * 0.2 * low);
      if (hit && vis) {
        const fx0 = dive ? 6 : -6, n = (q === 0 ? 2 : 5) + Math.floor(rnd() * (q === 0 ? 2 : 7));
        for (let i = 0; i < n; i++) {
          const [x, y] = rel(c, fx0 - rnd() * 8, (rnd() - 0.5) * 8), m = 0.55 + rnd() * 0.3, j = (rnd() - 0.5) * 140;
          const k = add(SPARK, x, y, vx * m - sa * j, vy * m + ca * j, 0.18 + rnd() * 0.3, 1, 1);
          if (k >= 0) { P.ux[k] = vx * (m - 1) - sa * j; P.uy[k] = vy * (m - 1) + ca * j; }   // its motion seen from the car
        }
      }
      // lock-ups: at the start of a hard stop there is a chance one front tyre locks (more with worn tyres, the wet,
      // or you sliding into it); smoke pours off it, a black line, then a flat-spot puff when it lets go
      const brk = !!c.brakeOn && sp > 200;
      if (brk && !s.braking && s.lock <= 0) {
        const wear = f ? num(f.wear, 0) : 0, p = 0.1 + 0.35 * wear + 0.25 * wet + (num(c.slip, 0) > 45 ? 0.3 : 0);
        if (rnd() < p) { s.lock = 0.25 + rnd() * 0.35; s.side = rnd() < 0.5 ? -1 : 1; s.mx = NaN; }
      }
      if (c.brakeOn && num(c.slip, 0) > 95 && sp > 120 && s.lock <= 0 && rnd() < dt * 3) { s.lock = 0.3; s.side = rnd() < 0.5 ? -1 : 1; s.mx = NaN; }
      s.braking = brk;
      if (s.lock > 0) {
        s.lock -= dt;
        const [x, y] = rel(c, 13, s.side * 12.6);
        if (c.brakeOn && sp > 50) {
          s.lockAcc += dt * (q === 0 ? 12 : 36);
          while (s.lockAcc >= 1) { s.lockAcc--; add(LOCK, x + (rnd() - 0.5) * 4, y + (rnd() - 0.5) * 4, vx * 0.22 + (rnd() - 0.5) * 30, vy * 0.22 + (rnd() - 0.5) * 30, 0.7 + rnd() * 0.5, 3.5 + rnd() * 2, 0.5); }
          if (!(Math.hypot(x - s.mx, y - s.my) < 6)) { if (s.mx === s.mx) addMark(s.mx, s.my, x, y); s.mx = x; s.my = y; }
        } else s.lock = 0;
        if (s.lock <= 0) for (let i = 0; i < (q === 0 ? 3 : 7); i++) add(LOCK, x, y, vx * 0.3 + (rnd() - 0.5) * 70, vy * 0.3 + (rnd() - 0.5) * 70, 0.9 + rnd() * 0.4, 5 + rnd() * 3, 0.6);
      }
      // pit stops: dust and air-gun puffs as the car drops into the box, tyre puffs during the stop, wheelspin out
      const ps = (f && f.pit && f.pit.state) || "none";
      if (ps !== s.pit) {
        if (ps === "stopped") for (const [lx, ly] of [[13, 12.6], [13, -12.6], [-15, 12.6], [-15, -12.6]]) for (let i = 0; i < (q === 0 ? 2 : 5); i++) {
          const [x, y] = rel(c, lx, ly), a = rnd() * 6.283, v = 30 + rnd() * 60; add(PIT, x, y, Math.cos(a) * v, Math.sin(a) * v, 0.5 + rnd() * 0.4, 3 + rnd() * 3, 0.5);
        }
        if (s.pit === "stopped" && ps !== "stopped") s.launch = 0.7;
        s.pit = ps;
      }
      if (ps === "stopped" && rnd() < dt * (q === 0 ? 2 : 6)) {
        const w = [[13, 12.6], [13, -12.6], [-15, 12.6], [-15, -12.6]][Math.floor(rnd() * 4)], [x, y] = rel(c, w[0], w[1]);
        for (let i = 0; i < 3; i++) add(PIT, x, y, (rnd() - 0.5) * 50, (rnd() - 0.5) * 50, 0.4 + rnd() * 0.2, 2.5, 0.45);
      }
      if (s.launch > 0) {
        s.launch -= dt;
        if (rnd() < (q === 0 ? 0.3 : 0.8)) for (const side of [-1, 1]) { const [x, y] = rel(c, -16, side * 12.6); add(LOCK, x, y, -ca * 60 + (rnd() - 0.5) * 40, -sa * 60 + (rnd() - 0.5) * 40, 0.8 + rnd() * 0.4, 4 + rnd() * 2, 0.45); }
      }
      // the overtake-boost air wake: recent rear-wing positions
      const W = s.wake;
      for (const p of W) p[3] += dt;
      while (W.length && W[0][3] > 0.45) W.shift();
      if (f && f.boostOn && sp > 150 && q > 0) {
        s.wakeT -= dt;
        if (s.wakeT <= 0) { s.wakeT = 0.03; const [x, y] = rel(c, -22, 0); W.push([x, y, c.a || 0, 0]); if (W.length > 18) W.shift(); }
      }
      s.prev = sp;
    }
    // marbles: rubber picked up on the corners is thrown off the line and builds up as the race goes on
    if (running && t && t.P && t.nrm && t.ANG && race.state === "race") {
      S.mAcc += dt * (q === 0 ? 1 : 2.6);
      while (S.mAcc >= 1) {
        S.mAcc--;
        const c = race.cars[Math.floor(rnd() * race.cars.length)];
        if (!c || c.out || c.hidden || num(c.fwd, 0) < 160 || typeof c.idx !== "number") continue;
        const N = t.N || t.P.length, i = ((c.idx + Math.floor(rnd() * 30) - 10) % N + N) % N, j = (i + 8) % N;
        let dA = t.ANG[j] - t.ANG[i]; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA < -Math.PI) dA += 2 * Math.PI;
        if (Math.abs(dA) < 0.12) continue;
        const outside = dA > 0 ? -1 : 1, lat = outside * (TW / 2 - 5 - Math.pow(rnd(), 1.6) * 30), [nx, ny] = t.nrm(i), p = t.P[i];
        for (let k = 0; k < 3; k++) addMarble(p[0] + nx * lat + (rnd() - 0.5) * 18, p[1] + ny * lat + (rnd() - 0.5) * 18, 1.2 + rnd() * 1.6);
      }
    }
    // the finish: once the leader is home, confetti over them and fireworks
    if (!S.fin) {
      let w = null; for (const c of race.cars) if (c.done && !c.out && (!w || num(c.finish, 1e9) < num(w.finish, 1e9))) w = c;
      if (w) {
        // practice and qualifying end under the flag too, but only a race or a sprint gets the party
        const sess = race.f && race.f.session, party = !sess || sess === "race" || sess === "sprint";
        S.fin = { t: num(race.simT, 0), wall: now(), c: w, party }; S.fwT = 0.4;
        if (party && typeof emit === "function" && K.confetti) for (let i = 0; i < (q === 0 ? 12 : reduce ? 20 : 40); i++) {
          const a = rnd() * 6.283, v = 40 + rnd() * 160; emit(K.confetti, w.x + (rnd() - 0.5) * 40, w.y + (rnd() - 0.5) * 40, num(w.vx, 0) * 0.6 + Math.cos(a) * v, num(w.vy, 0) * 0.6 + Math.sin(a) * v, 1.4 + rnd() * 0.6, 4 + rnd() * 2, CONF[i % CONF.length]);
        }
      }
    }
    fireworks(dt, race, G, false);
    for (let i = 0; i < S.kN; i++) S.mark[i * 5 + 4] = Math.max(0.35, S.mark[i * 5 + 4] - dt * 0.02);
    stepPool(dt);
  }
  // the crests of each circuit: about one track point in 70, never two close together (cached on the track)
  function bumpsOf(t) {
    if (!t || !t.N) return null;
    if (t.fxBumps && t.fxBumps.length === t.N) return t.fxBumps;
    const b = new Uint8Array(t.N); let last = -99;
    for (let i = 0; i < t.N; i++) { const h = ((i + 13) * 2654435761 >>> 0) % 1000; if (h < 15 && i - last > 25) { b[i] = 1; last = i; } }
    return (t.fxBumps = b);
  }
  const CONF = ["#e10600", "#ffffff", "#ffd23a", "#38c8ff", "#2ecc71", "#ff6ab4", "#ff8a1f"];
  const FWC = ["255,60,40", "255,196,40", "60,180,255", "170,90,255", "60,235,120", "255,90,200", "255,130,30"];

  // Fireworks over the finish (in the race) and over the podium.
  function fireworks(dt, race, G, podium) {
    const t = race.trk;
    if (!t || !t.P) return;
    let cx, cy, spread;
    if (podium && t.podium) { cx = t.podium.x; cy = t.podium.y; spread = 260; }
    else if (S.fin && S.fin.party && num(race.simT, 0) - S.fin.t < 14) {
      const p = t.P[0], [nx, ny] = t.nrm ? t.nrm(0) : [0, 1], side = t.gp && t.gp.pitSide === -1 ? -1 : 1;
      cx = p[0] - nx * side * (TW / 2 + 200); cy = p[1] - ny * side * (TW / 2 + 200); spread = 320;
    } else return;
    S.fwT -= dt;
    if (S.fwT > 0) return;
    const q = qLevel(G), reduce = !!(G && G.reduce);
    S.fwT = (reduce ? 1.1 : 0.45) + rnd() * 0.5;
    const x = cx + (rnd() - 0.5) * spread, y = cy + (rnd() - 0.5) * spread * 0.7, col = FWC[Math.floor(rnd() * FWC.length)], n = q === 0 ? 14 : reduce ? 22 : 40;
    const v0 = 150 + rnd() * 110;
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + rnd() * 0.15, v = v0 * (0.75 + rnd() * 0.3); add(FW, x, y, Math.cos(a) * v, Math.sin(a) * v, 1.1 + rnd() * 0.6, 2, 1, i % 5 === 0 ? "255,255,255" : col); }
    S.flashes.push([x, y, col, 0.35]);
  }

  // ---------------------------------------------------------------- Draw
  function draw(ctx, race, o) {
    if (!ctx || !race || race.mode !== "formula" || !Array.isArray(race.cars)) return;
    if (S.race !== race) reset(race);
    o = o || {};
    const G = o.G || null, q = num(o.q && o.q.level, qLevel(G)), night = !!o.night, reduce = !!(G && G.reduce), wet = num(race.wetness, 0);
    if (typeof o.cx === "number") S.view = { cx: o.cx, cy: o.cy, r: num(o.radius, 2000) };
    const wall = now(), mode = G && G.mode;
    if (o.layer === "above") {
      // update() isn't called on the podium or in replays: keep the pool moving on the wall clock
      if (wall - S.lastUpd > 0.1) {
        const dt = Math.min(0.05, Math.max(0, wall - (S.lastDraw || wall)));
        if (mode === "podium" && G && G.podium) fireworks(dt, race, G, true);
        if (dt > 0) stepPool(dt);
      }
      S.lastDraw = wall;
      drawAbove(ctx, race, o, G, q, night, reduce, wet, wall, mode);
    } else drawGround(ctx, race, o, q, night);
  }

  function visible(x, y, pad) { const v = S.view; return !v || (Math.abs(x - v.cx) < v.r + pad && Math.abs(y - v.cy) < v.r + pad); }

  function drawGround(ctx, race, o, q, night) {
    ctx.save();
    // marbles: dark rubber specks
    if (S.mN) {
      ctx.fillStyle = night ? "rgba(8,8,10,0.75)" : "rgba(22,20,18,0.8)"; ctx.beginPath();
      for (let i = 0; i < S.mN; i++) { const x = S.marb[i * 3], y = S.marb[i * 3 + 1], s = S.marb[i * 3 + 2]; if (visible(x, y, 10)) ctx.rect(x - s / 2, y - s / 2, s, s * 0.8); }
      ctx.fill();
    }
    // lock-up lines
    if (S.kN) {
      ctx.lineCap = "round"; ctx.lineWidth = 3.6;
      for (let i = 0; i < S.kN; i++) {
        const b = i * 5; if (!visible(S.mark[b], S.mark[b + 1], 20)) continue;
        ctx.strokeStyle = `rgba(14,14,14,${(0.55 * S.mark[b + 4]).toFixed(3)})`; ctx.beginPath(); ctx.moveTo(S.mark[b], S.mark[b + 1]); ctx.lineTo(S.mark[b + 2], S.mark[b + 3]); ctx.stroke();
      }
    }
    // lock-up and pit smoke
    const B = q > 0 ? blob(night) : null;
    for (let i = 0; i < P.n; i++) {
      const k = P.kind[i]; if (ABOVE[k]) continue;
      const f = P.life[i] / P.max[i], age = 1 - f, s = P.size[i] * (1 + age * (k === LOCK ? 3.2 : 2.2)), a = P.a[i] * f * Math.min(1, age * 8 + 0.3);
      if (B) { ctx.globalAlpha = a * (night ? 0.75 : 1); ctx.drawImage(B, P.x[i] - s, P.y[i] - s, s * 2, s * 2); }
      else { ctx.fillStyle = k === PIT ? `rgba(190,180,160,${(a * 0.6).toFixed(3)})` : `rgba(225,228,235,${(a * 0.6).toFixed(3)})`; ctx.beginPath(); ctx.arc(P.x[i], P.y[i], s, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }

  function drawAbove(ctx, race, o, G, q, night, reduce, wet, wall, mode) {
    ctx.save();
    const lighter = (on) => { ctx.globalCompositeOperation = on ? "lighter" : "source-over"; };
    // heat haze behind cars on the grid and in the pit lane (Medium and High, not with reduced motion)
    if (q > 0 && !reduce && ctx.getTransform && ctx.canvas) {
      const pts = [];
      const grid = race.state === "lights" || (race.state === "race" && num(race.t, 99) < 2.5);
      for (const c of race.cars) {
        if (pts.length >= (q > 1 ? 4 : 2) || c.out || c.hidden) continue;
        const f = fOf(c), pit = f && f.pit && f.pit.state && f.pit.state !== "none";
        if ((grid || pit) && num(c.fwd, 0) < 260 && visible(c.x, c.y, -40)) pts.push(rel(c, -36, 0));
      }
      if (pts.length) haze(ctx, pts, wall);
    }
    // the rooster tails: one plume per fast car in the wet, then the spray blobs and the lingering mist
    if (wet > 0.15) {
      const PL = plume(night);
      for (const c of race.cars) {
        if (c.out || c.hidden || !visible(c.x, c.y, 200)) continue;
        const sp = Math.max(0, num(c.fwd, 0)); if (sp < 150) continue;
        const k = Math.min(1, (sp - 150) / 550), len = 50 + 260 * k * (0.5 + 0.5 * wet), wid = 28 + 32 * k, s = carState(c);
        const fl = reduce || q === 0 ? 1 : 0.85 + 0.15 * Math.sin(wall * 23 + s.h * 40);
        ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.a || 0);
        ctx.globalAlpha = Math.min(1, (0.35 + 0.75 * k) * wet * fl * (night ? 0.85 : 1));
        if (PL) ctx.drawImage(PL, -16 - len, -wid / 2, len, wid);
        else { ctx.fillStyle = night ? "rgba(160,175,200,0.35)" : "rgba(236,241,247,0.35)"; ctx.beginPath(); ctx.ellipse(-16 - len / 2, 0, len / 2, wid / 2, 0, 0, 7); ctx.fill(); }
        ctx.restore();
      }
    }
    const B = q > 0 ? blob(night) : null;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < P.n; i++) {   // mist first (under), then the spray
      const k = P.kind[i]; if (pass === 0 ? k !== MIST : k !== SPRAY) continue;
      const f = P.life[i] / P.max[i], age = 1 - f, s = P.size[i] * (1 + age * (k === MIST ? 1.6 : 2.8)), a = P.a[i] * Math.min(1, age * 6 + 0.2) * f;
      if (B) { ctx.globalAlpha = a; ctx.drawImage(B, P.x[i] - s, P.y[i] - s, s * 2, s * 2); }
      else { ctx.fillStyle = `rgba(225,232,242,${(a * 0.6).toFixed(3)})`; ctx.beginPath(); ctx.arc(P.x[i], P.y[i], s, 0, 7); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    // front-wheel spray: fine streaks
    ctx.lineCap = "round"; ctx.lineWidth = 1.1; ctx.strokeStyle = night ? "rgba(190,205,230,0.45)" : "rgba(235,242,252,0.55)"; ctx.beginPath();
    for (let i = 0; i < P.n; i++) if (P.kind[i] === WHEEL) { ctx.moveTo(P.x[i], P.y[i]); ctx.lineTo(P.x[i] - P.vx[i] * 0.03, P.y[i] - P.vy[i] * 0.03); }
    ctx.stroke();
    // the blinking rear rain light glowing through the spray (and ERS deploying: an energy glow at the rear)
    const glowOk = q > 0;
    lighter(true);
    for (const c of race.cars) {
      if (c.out || c.hidden || !visible(c.x, c.y, 60)) continue;
      const f = fOf(c), s = carState(c);
      if ((wet > 0.3 || night) && glowOk && Math.floor(wall * 4 + s.h * 4) % 2 === 0) {
        const [x, y] = rel(c, -24, 0), r = wet > 0.3 ? 16 + 10 * wet : 9, R = glow("255,40,40");
        ctx.globalAlpha = wet > 0.3 ? 0.65 : 0.4;
        if (R) ctx.drawImage(R, x - r, y - r, r * 2, r * 2);
      }
      if (f && f.deploying && glowOk) {
        const [x, y] = rel(c, -20, 0), pul = reduce ? 1 : 0.8 + 0.2 * Math.sin(wall * 18 + s.h * 9), r = (night ? 20 : 13) * pul, E = glow("90,210,255");
        ctx.globalAlpha = night ? 0.7 : 0.45;
        if (E) ctx.drawImage(E, x - r, y - r, r * 2, r * 2);
      }
    }
    ctx.globalAlpha = 1;
    // sparks: white-hot streaks, a glow at night
    lighter(night);
    for (let b = 0; b < 3; b++) {
      ctx.strokeStyle = ["rgba(255,150,60,0.7)", "rgba(255,205,110,0.9)", "rgba(255,248,220,1)"][b]; ctx.lineWidth = [2.4, 2, 1.5][b]; ctx.beginPath();
      for (let i = 0; i < P.n; i++) {
        if (P.kind[i] !== SPARK) continue; const f = P.life[i] / P.max[i], bk = f > 0.66 ? 2 : f > 0.33 ? 1 : 0; if (bk !== b) continue;
        ctx.moveTo(P.x[i], P.y[i]); ctx.lineTo(P.x[i] - P.ux[i] * 0.07, P.y[i] - P.uy[i] * 0.07);
      }
      ctx.stroke();
    }
    if (night && glowOk) {
      const SG = glow("255,180,90"); let n = 0;
      if (SG) for (let i = 0; i < P.n && n < 40; i++) if (P.kind[i] === SPARK && (i & 1)) { n++; const r = 10 * P.life[i] / P.max[i] + 4; ctx.globalAlpha = 0.7; ctx.drawImage(SG, P.x[i] - r, P.y[i] - r, r * 2, r * 2); }
      ctx.globalAlpha = 1;
    }
    lighter(false);
    // overtake boost: an air wake off the rear wing tips
    for (const c of race.cars) {
      const s = S.cars.get(c), W = s && s.wake; if (!W || W.length < 2 || !visible(c.x, c.y, 200)) continue;
      ctx.lineWidth = 1.3;
      for (const side of [-1, 1]) {
        for (let i = 1; i < W.length; i++) {
          const p0 = W[i - 1], p1 = W[i], fade = Math.max(0, 1 - p1[3] / 0.45) * (i / W.length);
          ctx.strokeStyle = night ? `rgba(170,215,255,${(0.35 * fade).toFixed(3)})` : `rgba(240,248,255,${(0.45 * fade).toFixed(3)})`;
          ctx.beginPath(); ctx.moveTo(p0[0] - Math.sin(p0[2]) * side * 10, p0[1] + Math.cos(p0[2]) * side * 10); ctx.lineTo(p1[0] - Math.sin(p1[2]) * side * 10, p1[1] + Math.cos(p1[2]) * side * 10); ctx.stroke();
        }
      }
    }
    // the chequered flag waved at the line once the leader is home
    if (S.fin && (mode === "race" || mode === "replay" || !mode) && race.trk && race.trk.P) flag(ctx, race, reduce ? 0 : wall, night);
    // fireworks and their flashes
    if (P.n || S.flashes.length) {
      lighter(true);
      for (let i = 0; i < P.n; i++) {
        if (P.kind[i] !== FW) continue;
        const f = P.life[i] / P.max[i], tw = reduce || f > 0.35 || ((i + (wall * 20 | 0)) & 1) ? 1 : 0.35;
        ctx.strokeStyle = `rgba(${P.col[i] || "255,255,255"},${(Math.min(1, f * 1.6) * tw).toFixed(3)})`; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(P.x[i], P.y[i]); ctx.lineTo(P.x[i] - P.vx[i] * 0.08, P.y[i] - P.vy[i] * 0.08); ctx.stroke();
        if (glowOk && (i & 3) === 0) { const g = glow(P.col[i] || "255,255,255"), r = 9 * Math.min(1, f * 1.6) * tw + 2; if (g) { ctx.globalAlpha = 0.8; ctx.drawImage(g, P.x[i] - r, P.y[i] - r, r * 2, r * 2); ctx.globalAlpha = 1; } }
      }
      if (glowOk) for (const [x, y, col, l] of S.flashes) { const g = glow(col), r = 60 + (0.35 - l) * 200; ctx.globalAlpha = Math.min(1, l * 2.4) * (reduce ? 0.4 : 0.8); if (g) ctx.drawImage(g, x - r, y - r, r * 2, r * 2); }
      ctx.globalAlpha = 1; lighter(false);
    }
    // safety car lights, only when the Grand Prix view isn't drawing them
    const sc = race.f && race.f.sc;
    if (sc && (sc.state === "sc" || sc.state === "in") && !(root.KerbsideFormulaView && root.KerbsideFormulaView.drawWorld)) {
      const car = race.cars.find((c) => c.id === "SC");
      if (car && !car.hidden) {
        const on = Math.floor(wall * 4) % 2 === 0; lighter(true);
        for (const [dy, lit] of [[-5, on], [5, !on]]) { const [x, y] = rel(car, -2, dy), g = glow("255,170,40"), r = lit ? 22 : 6; ctx.globalAlpha = lit ? 0.9 : 0.3; if (g) ctx.drawImage(g, x - r, y - r, r * 2, r * 2); else { ctx.fillStyle = "rgba(255,170,40,0.8)"; ctx.beginPath(); ctx.arc(x, y, r / 3, 0, 7); ctx.fill(); } }
        ctx.globalAlpha = 1; lighter(false);
      }
    }
    // following through the spray: a veil over your screen when a fast car is just ahead of you in the wet
    if (mode === "race" && ctx.setTransform) {
      const me = race.cars[0]; let v = 0;
      if (me && wet > 0.2 && !me.out) {
        const ca = Math.cos(me.a || 0), sa = Math.sin(me.a || 0);
        for (const c of race.cars) {
          if (c === me || c.out || c.hidden || num(c.fwd, 0) < 220) continue;
          const dx = c.x - me.x, dy = c.y - me.y, al = dx * ca + dy * sa, lat = Math.abs(-dx * sa + dy * ca);
          if (al > 30 && al < 340 && lat < 70) v += (1 - al / 340) * (1 - lat / 70) * Math.min(1, (c.fwd - 220) / 400);
        }
        v = Math.min(1, v) * wet;
      }
      S.veil += (v - S.veil) * Math.min(1, 0.05 + (v > S.veil ? 0.06 : 0.03));
      if (S.veil > 0.01) {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
        ctx.fillStyle = night ? `rgba(110,120,140,${(0.2 * S.veil).toFixed(3)})` : `rgba(210,218,228,${(0.26 * S.veil).toFixed(3)})`;
        ctx.fillRect(0, 0, ctx.canvas ? ctx.canvas.width : 4096, ctx.canvas ? ctx.canvas.height : 4096);
      }
    }
    ctx.restore();
  }

  // Heat haze: copy a small patch of the picture behind each car and put it back in wobbling strips.
  let hz = null;
  function haze(ctx, pts, wall) {
    if (!hz) hz = canvas(128, 128); if (!hz) return;
    const m = ctx.getTransform(), sc = Math.hypot(m.a, m.b), side = Math.min(128, Math.max(16, Math.round(34 * sc))), g = hz.getContext("2d");
    const W = ctx.canvas.width, H = ctx.canvas.height;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    pts.forEach(([x, y], n) => {
      const sx = Math.round(m.a * x + m.c * y + m.e - side / 2), sy = Math.round(m.b * x + m.d * y + m.f - side / 2);
      if (sx < 2 || sy < 2 || sx + side > W - 2 || sy + side > H - 2) return;
      g.clearRect(0, 0, side, side); g.drawImage(ctx.canvas, sx, sy, side, side, 0, 0, side, side);
      const sh = Math.max(2, Math.round(side / 14)), amp = Math.max(1, sc * 0.9);
      for (let r = 0; r < side; r += sh) {
        const e = 1 - Math.abs(r + sh / 2 - side / 2) / (side / 2), off = Math.sin(wall * 13 + r * 0.45 + n * 2) * amp * e;
        ctx.globalAlpha = 0.7 * e; ctx.drawImage(hz, 0, r, side, sh, sx + off, sy + r, side, sh);
      }
    });
    ctx.restore();
  }

  // The chequered flag: on a pole at the pit wall side of the start line, swept back and forth over the track.
  function flag(ctx, race, wall, night) {
    const t = race.trk, p = t.P[0], [nx, ny] = t.nrm ? t.nrm(0) : [0, 1], side = t.gp && t.gp.pitSide === -1 ? -1 : 1;
    const x = p[0] + nx * side * (TW / 2 + 16), y = p[1] + ny * side * (TW / 2 + 16);
    if (!visible(x, y, 120)) return;
    const base = Math.atan2(-ny * side, -nx * side), sweep = base + Math.sin(wall * 5.2) * 0.85;
    ctx.save(); ctx.translate(x, y); ctx.scale(1.8, 1.8);
    ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.beginPath(); ctx.ellipse(3, 4, 6, 4, 0, 0, 7); ctx.fill();   // the marshal's shadow
    ctx.fillStyle = "#f2f2f2"; ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, 7); ctx.fill();
    ctx.rotate(sweep);
    ctx.strokeStyle = "#cfcfcf"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(44, 0); ctx.stroke();
    const cols = 7, rows = 5, cw = 4.4, rh = 4.4;
    for (let i = 0; i < cols; i++) {
      const w0 = Math.sin(wall * 11 - i * 0.9) * 1.8 * (i / cols), w1 = Math.sin(wall * 11 - (i + 1) * 0.9) * 1.8 * ((i + 1) / cols);
      for (let j = 0; j < rows; j++) {
        const dark = (i + j) % 2 === 0, x0 = 12 + i * cw, y0 = j * rh;
        ctx.fillStyle = dark ? "#111" : night ? "#dcdcdc" : "#fafafa";
        ctx.beginPath(); ctx.moveTo(x0, y0 + w0); ctx.lineTo(x0 + cw, y0 + w1); ctx.lineTo(x0 + cw, y0 + rh + w1); ctx.lineTo(x0, y0 + rh + w0); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }

  function stats() {
    const kinds = {}; for (let i = 0; i < P.n; i++) kinds[P.kind[i]] = (kinds[P.kind[i]] || 0) + 1;
    return { n: P.n, cap: S.cap, max: PMAX, marbles: S.mN, marbleCap: S.mCap, marks: S.kN, markCap: S.kCap, kinds, finished: !!S.fin, emitted: S.emitted, veil: S.veil };
  }
  S.mCap = MARBLES[1]; S.kCap = MARKS[1];

  const api = { update, draw, _stats: stats, _reset: () => reset(null), KINDS: { SPRAY, MIST, SPARK, LOCK, PIT, FW, WHEEL } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KerbsideFormulaFX = api;
})(typeof window !== "undefined" ? window : globalThis);
