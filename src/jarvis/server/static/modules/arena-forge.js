// Paragon Clash, stage 1: "Orbital Forge". A fighting deck on the rim of an orbital station, high over a
// half-lit ocean world. Everything is procedural (canvas textures, a GPU-baked planet, merged geometry).
//   export function build(ctx) -> { group, key, front, rims, fog, exposure, bloom, envScene, envIntensity,
//                                    planet, ring, tick(cx, tick), dispose() }
// ctx = { T, R, A, canvasTex, col, V, rnd, mesh, setShadow }

export function build(ctx) {
  const { T, R, A, canvasTex, col, V, setShadow } = ctx;
  const STAGE_W = A.STAGE_W;
  const group = new T.Group();
  group.name = 'arena-forge';
  const owned = []; // textures / render targets to free on dispose

  // deterministic layout: the arena looks the same every load
  let seed = 0x5eed1;
  const sr = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sra = (a, b) => a + sr() * (b - a);
  const tex = (w, h, draw, srgb = true) => { const t = canvasTex(w, h, draw, srgb); owned.push(t); return t; };

  // key-light direction (from the target towards the sun). The planet uses a slightly more side-on sun so it
  // reads as a dramatic half-lit world; the fighters get a more frontal key so faces stay readable.
  const KEY_OFF = V(1050, 1250, 850);
  const SUN_DIR = V(0.78, 0.3, -0.5).normalize();

  // ================================================================== procedural textures
  // painted hull panels: colour, roughness and bump drawn from one panel layout
  const HULL = (() => {
    const N = 1024, rects = [];
    const split = (x, y, w, h, d) => {
      if (d > 2 || (d > 0 && sr() < 0.3) || w < 90 || h < 90) { rects.push([x, y, w, h]); return; }
      if (w >= h ? sr() < 0.75 : sr() < 0.25) { const k = Math.round(w * sra(0.3, 0.7) / 16) * 16; split(x, y, k, h, d + 1); split(x + k, y, w - k, h, d + 1); }
      else { const k = Math.round(h * sra(0.3, 0.7) / 16) * 16; split(x, y, w, k, d + 1); split(x, y + k, w, h - k, d + 1); }
    };
    for (let y = 0; y < N; y += 256) for (let x = 0; x < N; x += 256) split(x, y, 256, 256, 0);
    const kinds = rects.map(() => { const r = sr(); return r < 0.08 ? 'vent' : r < 0.14 ? 'hatch' : r < 0.2 ? 'label' : 'plain'; });
    const vals = rects.map(() => sra(-16, 16)), rough = rects.map(() => sra(95, 175));
    const words = ['A-07', 'NO STEP', 'SEC 4', 'PRESS', 'H2O', 'GND', 'LOCK', 'C-12'];
    const colorTex = tex(N, N, (c) => {
      c.fillStyle = '#7d7d7d'; c.fillRect(0, 0, N, N);
      rects.forEach(([x, y, w, h], i) => {
        const v = 128 + vals[i]; const g = c.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, `rgb(${v + 6},${v + 6},${v + 7})`); g.addColorStop(1, `rgb(${v - 10},${v - 10},${v - 8})`);
        c.fillStyle = g; c.fillRect(x, y, w, h);
        if (kinds[i] === 'vent') { c.fillStyle = 'rgba(15,17,20,.85)'; for (let k = y + 14; k < y + h - 14; k += 9) c.fillRect(x + 14, k, w - 28, 4); }
        if (kinds[i] === 'hatch') { c.strokeStyle = 'rgba(20,20,24,.8)'; c.lineWidth = 3; c.strokeRect(x + 12, y + 12, w - 24, h - 24); c.fillStyle = 'rgba(30,30,34,.7)'; c.fillRect(x + w / 2 - 14, y + h - 30, 28, 8); }
        if (kinds[i] === 'label') { c.font = '700 18px monospace'; c.fillStyle = 'rgba(25,25,30,.55)'; c.fillText(words[i % words.length], x + 10, y + 26); c.fillStyle = 'rgba(200,120,40,.5)'; c.fillRect(x + 10, y + 32, Math.min(70, w - 20), 5); }
        // grime collecting under the panel's top seam
        const gg = c.createLinearGradient(0, y, 0, y + 40); gg.addColorStop(0, 'rgba(20,18,16,.22)'); gg.addColorStop(1, 'rgba(20,18,16,0)'); c.fillStyle = gg; c.fillRect(x, y, w, 40);
      });
      // seams: dark groove with a lit lip
      rects.forEach(([x, y, w, h]) => {
        c.fillStyle = 'rgba(10,11,13,.9)'; c.fillRect(x, y, w, 2); c.fillRect(x, y, 2, h);
        c.fillStyle = 'rgba(210,212,216,.35)'; c.fillRect(x, y + 2, w, 1); c.fillRect(x + 2, y, 1, h);
        if (w > 120 && h > 120) { c.fillStyle = 'rgba(15,15,18,.7)'; for (const [a, b] of [[8, 8], [w - 10, 8], [8, h - 10], [w - 10, h - 10]]) { c.beginPath(); c.arc(x + a, y + b, 2.2, 0, 7); c.fill(); } }
      });
      // streaks and soft blotches (weathering), scratches catching light
      for (let i = 0; i < 260; i++) { const x = sra(0, N), y = sra(0, N), l = sra(20, 120); const g = c.createLinearGradient(0, y, 0, y + l); g.addColorStop(0, `rgba(25,22,20,${sra(0.05, 0.16)})`); g.addColorStop(1, 'rgba(25,22,20,0)'); c.fillStyle = g; c.fillRect(x, y, sra(1, 4), l); }
      c.filter = 'blur(20px)'; for (let i = 0; i < 50; i++) { c.fillStyle = `rgba(${sr() < 0.5 ? '30,28,26' : '200,200,205'},${sra(0.03, 0.08)})`; c.beginPath(); c.ellipse(sra(0, N), sra(0, N), sra(40, 160), sra(30, 110), sra(0, 3), 0, 7); c.fill(); } c.filter = 'none';
      for (let i = 0; i < 500; i++) { c.strokeStyle = `rgba(225,228,232,${sra(0.05, 0.2)})`; c.lineWidth = 1; c.beginPath(); const x = sra(0, N), y = sra(0, N); c.moveTo(x, y); c.lineTo(x + sra(-14, 14), y + sra(-5, 5)); c.stroke(); }
    });
    const roughTex = tex(N, N, (c) => {
      c.fillStyle = '#888'; c.fillRect(0, 0, N, N);
      rects.forEach(([x, y, w, h], i) => { const v = rough[i] | 0; c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(x, y, w, h); });
      rects.forEach(([x, y, w, h]) => { c.fillStyle = '#eee'; c.fillRect(x, y, w, 3); c.fillRect(x, y, 3, h); });
      c.filter = 'blur(16px)'; for (let i = 0; i < 70; i++) { const v = sr() < 0.5 ? 60 : 230; c.fillStyle = `rgba(${v},${v},${v},.18)`; c.beginPath(); c.ellipse(sra(0, N), sra(0, N), sra(30, 140), sra(20, 90), sra(0, 3), 0, 7); c.fill(); } c.filter = 'none';
      for (let i = 0; i < 500; i++) { c.strokeStyle = 'rgba(40,40,40,.45)'; c.beginPath(); const x = sra(0, N), y = sra(0, N); c.moveTo(x, y); c.lineTo(x + sra(-14, 14), y + sra(-5, 5)); c.stroke(); }
    }, false);
    const bumpTex = tex(N, N, (c) => {
      c.fillStyle = '#909090'; c.fillRect(0, 0, N, N);
      rects.forEach(([x, y, w, h], i) => {
        c.fillStyle = '#000'; c.fillRect(x, y, w, 3); c.fillRect(x, y, 3, h);
        if (kinds[i] === 'vent') { c.fillStyle = '#303030'; for (let k = y + 14; k < y + h - 14; k += 9) c.fillRect(x + 14, k, w - 28, 4); }
        if (kinds[i] === 'hatch') { c.strokeStyle = '#202020'; c.lineWidth = 3; c.strokeRect(x + 12, y + 12, w - 24, h - 24); }
        if (w > 120 && h > 120) { c.fillStyle = '#fff'; for (const [a, b] of [[8, 8], [w - 10, 8], [8, h - 10], [w - 10, h - 10]]) { c.beginPath(); c.arc(x + a, y + b, 2.5, 0, 7); c.fill(); } }
      });
    }, false);
    for (const t of [colorTex, roughTex, bumpTex]) t.wrapS = t.wrapT = T.RepeatWrapping;
    return { map: colorTex, rough: roughTex, bump: bumpTex };
  })();

  // fine brushed grain for rails and structural steel
  const BRUSH = (() => {
    const N = 512;
    const c1 = tex(N, N, (c) => {
      c.fillStyle = '#8a8a8a'; c.fillRect(0, 0, N, N);
      for (let i = 0; i < 2200; i++) { const v = sra(95, 175) | 0; c.strokeStyle = `rgba(${v},${v},${v},${sra(0.15, 0.45)})`; c.lineWidth = sra(0.5, 1.5); const y = sra(0, N); c.beginPath(); c.moveTo(0, y); c.lineTo(N, y + sra(-1.5, 1.5)); c.stroke(); }
      c.filter = 'blur(12px)'; for (let i = 0; i < 30; i++) { c.fillStyle = `rgba(40,38,36,${sra(0.05, 0.14)})`; c.beginPath(); c.ellipse(sra(0, N), sra(0, N), sra(20, 90), sra(10, 40), 0, 0, 7); c.fill(); } c.filter = 'none';
    });
    const c2 = tex(N, N, (c) => {
      c.fillStyle = '#6a6a6a'; c.fillRect(0, 0, N, N);
      for (let i = 0; i < 1500; i++) { const v = sra(70, 140) | 0; c.strokeStyle = `rgba(${v},${v},${v},.5)`; const y = sra(0, N); c.beginPath(); c.moveTo(0, y); c.lineTo(N, y + sra(-1.5, 1.5)); c.stroke(); }
    }, false);
    for (const t of [c1, c2]) t.wrapS = t.wrapT = T.RepeatWrapping;
    return { map: c1, rough: c2 };
  })();

  // the deck: 250-unit brushed steel tiles (grain alternates), grooves, bolts, vents and boot scuffs.
  // colour, roughness, and an alpha map that sets how much of the mirror underneath shows through.
  const DECK = (() => {
    const N = 1024, S = 256, tiles = [];
    for (let ty = 0; ty < 4; ty++) for (let tx = 0; tx < 4; tx++) tiles.push({ x: tx * S, y: ty * S, dir: (tx + ty) % 2, v: sra(-9, 9), r: sra(0, 1), vent: sr() < 0.09 });
    const scuffs = Array.from({ length: 140 }, () => ({ x: sra(0, N), y: sra(0, N), r: sra(10, 60), a0: sra(0, 6.3), len: sra(0.4, 1.6), w: sra(1, 3) }));
    const grain = (c, t, lo, hi, al) => {
      c.save(); c.beginPath(); c.rect(t.x, t.y, S, S); c.clip();
      for (let i = 0; i < 520; i++) {
        const v = sra(lo, hi) | 0; c.strokeStyle = `rgba(${v},${v},${v},${sra(al * 0.4, al)})`; c.lineWidth = sra(0.6, 1.6); c.beginPath();
        if (t.dir) { const y = t.y + sra(0, S); c.moveTo(t.x, y); c.lineTo(t.x + S, y + sra(-2, 2)); } else { const x = t.x + sra(0, S); c.moveTo(x, t.y); c.lineTo(x + sra(-2, 2), t.y + S); }
        c.stroke();
      }
      c.restore();
    };
    const vent = (c, t, fill) => { c.fillStyle = fill; for (let k = t.y + 40; k < t.y + S - 40; k += 14) c.fillRect(t.x + 40, k, S - 80, 7); };
    const colorTex = tex(N, N, (c) => {
      c.fillStyle = '#3a3d42'; c.fillRect(0, 0, N, N);
      for (const t of tiles) {
        const b = 96 + t.v; const g = c.createLinearGradient(t.x, t.y, t.x + S, t.y + S);
        g.addColorStop(0, `rgb(${b + 6},${b + 8},${b + 12})`); g.addColorStop(1, `rgb(${b - 6},${b - 4},${b})`);
        c.fillStyle = g; c.fillRect(t.x, t.y, S, S);
        grain(c, t, 70, 150, 0.35);
        if (t.vent) vent(c, t, 'rgba(8,9,11,.92)');
        // bevel: lit top-left lip, dark bottom-right
        c.fillStyle = 'rgba(220,225,235,.22)'; c.fillRect(t.x + 4, t.y + 4, S - 8, 2); c.fillRect(t.x + 4, t.y + 4, 2, S - 8);
        c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(t.x + 4, t.y + S - 6, S - 8, 2); c.fillRect(t.x + S - 6, t.y + 4, 2, S - 8);
        for (const [a, d] of [[18, 18], [S - 18, 18], [18, S - 18], [S - 18, S - 18]]) {
          c.fillStyle = 'rgba(30,32,36,.9)'; c.beginPath(); c.arc(t.x + a, t.y + d, 5, 0, 7); c.fill();
          c.fillStyle = 'rgba(170,175,185,.6)'; c.beginPath(); c.arc(t.x + a - 1, t.y + d - 1, 2.5, 0, 7); c.fill();
        }
      }
      // grooves with grime
      c.fillStyle = '#0b0c0e'; for (let k = 0; k <= N; k += S) { c.fillRect(k - 3, 0, 6, N); c.fillRect(0, k - 3, N, 6); }
      c.filter = 'blur(6px)'; c.strokeStyle = 'rgba(15,14,12,.35)'; c.lineWidth = 10; for (let k = 0; k <= N; k += S) { c.beginPath(); c.moveTo(k, 0); c.lineTo(k, N); c.moveTo(0, k); c.lineTo(N, k); c.stroke(); } c.filter = 'none';
      // boot scuffs: thin dark arcs, a few bright polish marks
      for (const s of scuffs) { c.strokeStyle = sr() < 0.7 ? `rgba(20,20,22,${sra(0.08, 0.22)})` : `rgba(210,215,225,${sra(0.06, 0.16)})`; c.lineWidth = s.w; c.beginPath(); c.arc(s.x, s.y, s.r, s.a0, s.a0 + s.len); c.stroke(); }
      c.filter = 'blur(28px)'; for (let i = 0; i < 26; i++) { c.fillStyle = `rgba(18,17,16,${sra(0.05, 0.14)})`; c.beginPath(); c.ellipse(sra(0, N), sra(0, N), sra(40, 170), sra(30, 110), sra(0, 3), 0, 7); c.fill(); } c.filter = 'none';
    });
    const roughTex = tex(N, N, (c) => {
      c.fillStyle = '#fff'; c.fillRect(0, 0, N, N);
      for (const t of tiles) { const v = (60 + t.r * 45) | 0; c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(t.x + 4, t.y + 4, S - 8, S - 8); grain(c, t, v - 20, v + 30, 0.4); if (t.vent) vent(c, t, '#f0f0f0'); }
      for (const s of scuffs) { c.strokeStyle = 'rgba(200,200,200,.5)'; c.lineWidth = s.w + 1; c.beginPath(); c.arc(s.x, s.y, s.r, s.a0, s.a0 + s.len); c.stroke(); }
      c.filter = 'blur(28px)'; for (let i = 0; i < 30; i++) { c.fillStyle = `rgba(200,200,200,${sra(0.08, 0.2)})`; c.beginPath(); c.ellipse(sra(0, N), sra(0, N), sra(40, 170), sra(30, 110), sra(0, 3), 0, 7); c.fill(); } c.filter = 'none';
    }, false);
    const alphaTex = tex(N, N, (c) => { // white = opaque deck, darker = more mirror
      c.fillStyle = '#fff'; c.fillRect(0, 0, N, N);
      for (const t of tiles) { const v = (150 + t.r * 50) | 0; c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(t.x + 5, t.y + 5, S - 10, S - 10); if (t.vent) vent(c, t, '#fff'); }
      for (const s of scuffs) { c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = s.w + 1; c.beginPath(); c.arc(s.x, s.y, s.r, s.a0, s.a0 + s.len); c.stroke(); }
      c.filter = 'blur(28px)'; for (let i = 0; i < 30; i++) { c.fillStyle = `rgba(255,255,255,${sra(0.1, 0.25)})`; c.beginPath(); c.ellipse(sra(0, N), sra(0, N), sra(40, 170), sra(30, 110), sra(0, 3), 0, 7); c.fill(); } c.filter = 'none';
    }, false);
    const bumpTex = tex(N, N, (c) => {
      c.fillStyle = '#a0a0a0'; c.fillRect(0, 0, N, N);
      for (const t of tiles) { grain(c, t, 120, 180, 0.5); if (t.vent) vent(c, t, '#202020'); for (const [a, d] of [[18, 18], [S - 18, 18], [18, S - 18], [S - 18, S - 18]]) { c.fillStyle = '#fff'; c.beginPath(); c.arc(t.x + a, t.y + d, 5, 0, 7); c.fill(); } }
      c.fillStyle = '#000'; for (let k = 0; k <= N; k += S) { c.fillRect(k - 3, 0, 6, N); c.fillRect(0, k - 3, N, 6); }
    }, false);
    for (const t of [colorTex, roughTex, alphaTex, bumpTex]) t.wrapS = t.wrapT = T.RepeatWrapping;
    return { map: colorTex, rough: roughTex, alpha: alphaTex, bump: bumpTex };
  })();

  // worn hazard stripes for the deck lip
  const HAZ = tex(512, 64, (c, w, h) => {
    c.fillStyle = '#d9a400'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#121212'; for (let x = -64; x < w + 64; x += 64) { c.beginPath(); c.moveTo(x, h); c.lineTo(x + 32, 0); c.lineTo(x + 64, 0); c.lineTo(x + 32, h); c.closePath(); c.fill(); }
    for (let i = 0; i < 700; i++) { c.fillStyle = `rgba(${sr() < 0.6 ? '150,150,155' : '40,36,30'},${sra(0.15, 0.55)})`; c.fillRect(sra(0, w), sra(0, h), sra(1, 6), sra(1, 3)); }
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(0.1, 'rgba(0,0,0,0)'); g.addColorStop(0.8, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.45)'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.filter = 'blur(10px)'; for (let i = 0; i < 18; i++) { c.fillStyle = `rgba(30,25,20,${sra(0.1, 0.3)})`; c.beginPath(); c.ellipse(sra(0, w), sra(0, h), sra(10, 50), sra(6, 20), 0, 0, 7); c.fill(); } c.filter = 'none';
  });
  HAZ.wrapS = T.RepeatWrapping;

  // one row of station windows (emissive): mostly dim, some lit warm or cool
  const WIN = tex(512, 64, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) {
      const r = sr(); if (r < 0.35) { c.fillStyle = 'rgb(6,8,12)'; c.fillRect(x + 6, 18, 20, 28); continue; }
      const warm = sr() < 0.6, l = sra(40, 70);
      const g = c.createLinearGradient(0, 18, 0, 46); g.addColorStop(0, warm ? `hsl(36,60%,${l}%)` : `hsl(205,55%,${l}%)`); g.addColorStop(1, warm ? `hsl(30,55%,${l * 0.55}%)` : `hsl(210,50%,${l * 0.55}%)`);
      c.fillStyle = g; c.fillRect(x + 6, 18, 20, 28);
    }
  });
  WIN.wrapS = T.RepeatWrapping;

  // solar array cells
  const SOLAR = tex(256, 256, (c, w, h) => {
    c.fillStyle = '#0b1220'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 32) { const v = sra(-6, 6); c.fillStyle = `rgb(${22 + v},${38 + v},${70 + v})`; c.fillRect(x + 2, y + 2, 28, 28); c.fillStyle = 'rgba(120,150,200,.12)'; c.fillRect(x + 2, y + 2, 28, 1); }
  });
  SOLAR.wrapS = SOLAR.wrapT = T.RepeatWrapping;

  // ================================================================== materials
  const std = (o) => new T.MeshStandardMaterial(o);
  const MAT = {
    hull: std({ color: col('#a3a8b0'), map: HULL.map, roughnessMap: HULL.rough, bumpMap: HULL.bump, bumpScale: 1.2, roughness: 1, metalness: 0.45 }),
    dark: std({ color: col('#4b515c'), map: HULL.map, roughnessMap: HULL.rough, bumpMap: HULL.bump, bumpScale: 1.2, roughness: 0.9, metalness: 0.75 }),
    accent: std({ color: col('#b0622c'), map: HULL.map, roughnessMap: HULL.rough, bumpMap: HULL.bump, bumpScale: 1, roughness: 1, metalness: 0.25 }),
    steel: std({ color: col('#a2aab6'), map: BRUSH.map, roughnessMap: BRUSH.rough, roughness: 0.75, metalness: 0.9 }),
    black: std({ color: col('#15181d'), roughness: 0.55, metalness: 0.6 }),
    solar: std({ color: col('#ffffff'), map: SOLAR, roughness: 0.22, metalness: 0.6 }),
    haz: std({ map: HAZ, roughness: 0.62, metalness: 0.2, bumpMap: HAZ, bumpScale: 0.4 }),
    win: std({ color: col('#20252e'), roughness: 0.3, metalness: 0.6, emissive: col('#ffffff'), emissiveMap: WIN, emissiveIntensity: 1.25 }),
    gCool: new T.MeshBasicMaterial({ color: col('#d4ecff').multiplyScalar(1.5), toneMapped: false }),
    gSlot: new T.MeshBasicMaterial({ color: col('#9fcaff').multiplyScalar(0.85), toneMapped: false }),
    gBlue: new T.MeshBasicMaterial({ color: col('#49aefc').multiplyScalar(1.4), toneMapped: false }),
    gAmber: new T.MeshBasicMaterial({ color: col('#ffab3d').multiplyScalar(1.3), toneMapped: false }),
  };
  // texture scale in world units (u, v) for world-projected UVs; null keeps the geometry's own (scaled) UVs
  const UVS = { hull: [600, 600], dark: [600, 600], accent: [600, 600], steel: [300, 300], black: [400, 400], solar: [260, 260] };

  // ================================================================== merged geometry builder
  const parts = new Map();
  const m4 = new T.Matrix4(), q = new T.Quaternion(), eul = new T.Euler(), vp = V(), vs = V();
  const BOXG = new T.BoxGeometry(1, 1, 1), CYLG = new T.CylinderGeometry(1, 1, 1, 20, 1), CYL8 = new T.CylinderGeometry(1, 1, 1, 8, 1), SPHG = new T.SphereGeometry(1, 24, 12);
  function put(key, geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, uv = null) {
    const g = geo.clone();
    if (uv) { const a = g.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * uv[0], a.getY(i) * uv[1]); }
    m4.compose(vp.set(x, y, z), q.setFromEuler(eul.set(rx, ry, rz)), vs.set(sx, sy, sz)); g.applyMatrix4(m4);
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key).push(g);
  }
  const box = (key, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, uv) => put(key, BOXG, x, y, z, rx, ry, rz, w, h, d, uv);
  const cylX = (key, r, len, x, y, z, seg8) => put(key, seg8 ? CYL8 : CYLG, x, y, z, 0, 0, Math.PI / 2, r, len, r);
  const cylY = (key, r, len, x, y, z, seg8) => put(key, seg8 ? CYL8 : CYLG, x, y, z, 0, 0, 0, r, len, r);
  const cylZ = (key, r, len, x, y, z, seg8) => put(key, seg8 ? CYL8 : CYLG, x, y, z, Math.PI / 2, 0, 0, r, len, r);
  // a beam between two points (square section)
  const beam = (key, s, a, b) => {
    const d = V().subVectors(b, a), L = d.length(), mid = V().addVectors(a, b).multiplyScalar(0.5);
    const g = BOXG.clone(); g.applyMatrix4(m4.makeScale(s, L, s));
    q.setFromUnitVectors(V(0, 1, 0), d.normalize()); g.applyMatrix4(m4.compose(mid, q, vs.set(1, 1, 1)));
    if (!parts.has(key)) parts.set(key, []); parts.get(key).push(g);
  };
  function worldUV(g, su, sv) {
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (ax >= ay && ax >= az) uv.setXY(i, z / su, y / sv); else if (ay >= az) uv.setXY(i, x / su, z / sv); else uv.setXY(i, x / su, y / sv);
    }
  }
  function flush(parent, opts = {}) {
    for (const [key, list] of parts) {
      const g = T.mergeGeometries(list);
      list.forEach(x => x.dispose());
      if (UVS[key]) worldUV(g, UVS[key][0], UVS[key][1]);
      const m = new T.Mesh(g, MAT[key]); m.receiveShadow = !!opts.receive; m.castShadow = false; m.matrixAutoUpdate = false; m.updateMatrix();
      parent.add(m);
    }
    parts.clear();
  }

  // ================================================================== beacons / running lights (one Points draw)
  const beaconData = [];
  // mode: 0 steady, 1 strobe (short flash), 2 slow pulse
  const beacon = (x, y, z, color, size, mode = 0, phase = sr(), rate = 1) => beaconData.push({ x, y, z, c: col(color), size, mode, phase, rate });
  const POINT_VS = `attribute float size; attribute vec3 tint; attribute vec3 blink; uniform float time; uniform float scale;
    varying vec3 vC; varying float vA;
    void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0);
      float b = 1.0;
      if (blink.x > 0.5 && blink.x < 1.5) { float t = fract(time * blink.z + blink.y); b = smoothstep(0.0, 0.02, t) * (1.0 - smoothstep(0.05, 0.16, t)) + 0.04; }
      else if (blink.x > 1.5) { b = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(6.2831 * (time * blink.z + blink.y)), 2.0); }
      vA = b; vC = tint;
      gl_PointSize = max(size * scale / -mv.z, 1.6); gl_Position = projectionMatrix * mv; }`;
  const POINT_FS = `varying vec3 vC; varying float vA;
    void main(){ vec2 p = gl_PointCoord - 0.5; float d = length(p) * 2.0; if (d > 1.0) discard;
      float core = exp(-d * d * 18.0), halo = exp(-d * d * 4.0) * 0.35;
      gl_FragColor = vec4(vC * (core * 1.6 + halo) * vA, 1.0); }`;
  const pointMat = new T.ShaderMaterial({ uniforms: { time: { value: 0 }, scale: { value: 800 } }, vertexShader: POINT_VS, fragmentShader: POINT_FS, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false, toneMapped: false });

  // ================================================================== sky: deep space, faint galactic band, stars
  const sky = (() => {
    const t = tex(2048, 1024, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#010103'); g.addColorStop(0.45, '#02030a'); g.addColorStop(0.6, '#040714'); g.addColorStop(1, '#010103');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      // galactic band: a soft diagonal river of dust with dark lanes
      c.filter = 'blur(26px)';
      for (let i = 0; i < 520; i++) { const u = sr(), x = u * w, y = h * (0.28 + 0.16 * Math.sin(u * Math.PI * 2 + 0.6)) + (sr() - 0.5) * 120; const warm = sr() < 0.35; c.fillStyle = warm ? `rgba(90,70,60,${sra(0.04, 0.1)})` : `rgba(70,85,120,${sra(0.04, 0.11)})`; c.beginPath(); c.ellipse(x, y, sra(30, 120), sra(14, 50), sra(-0.4, 0.4), 0, 7); c.fill(); }
      for (let i = 0; i < 160; i++) { const u = sr(), x = u * w, y = h * (0.28 + 0.16 * Math.sin(u * Math.PI * 2 + 0.6)) + (sr() - 0.5) * 50; c.fillStyle = `rgba(1,1,3,${sra(0.15, 0.35)})`; c.beginPath(); c.ellipse(x, y, sra(20, 80), sra(5, 16), sra(-0.3, 0.3), 0, 7); c.fill(); }
      c.filter = 'none';
      for (let i = 0; i < 3500; i++) { const u = sr(), x = u * w, y = h * (0.28 + 0.16 * Math.sin(u * Math.PI * 2 + 0.6)) + (sr() - 0.5) * sra(20, 160); c.fillStyle = `rgba(200,210,235,${sra(0.08, 0.35)})`; c.fillRect(x, y, 1, 1); }
    });
    const m = new T.Mesh(new T.SphereGeometry(46000, 64, 32), new T.MeshBasicMaterial({ map: t, side: T.BackSide, fog: false, depthWrite: false }));
    m.position.set(STAGE_W / 2, 0, 0); m.rotation.y = 0.9; m.renderOrder = -10;
    return m;
  })();
  group.add(sky);
  const stars = (() => {
    const n = 2600, pos = new Float32Array(n * 3), size = new Float32Array(n), tint = new Float32Array(n * 3), blink = new Float32Array(n * 3);
    const tints = [col('#9fb8ff'), col('#cfdcff'), col('#ffffff'), col('#ffe8c8'), col('#ffc89a')];
    for (let i = 0; i < n; i++) {
      const u = sr() * 2 - 1, a = sr() * Math.PI * 2, r = 42000, s = Math.sqrt(1 - u * u);
      pos.set([STAGE_W / 2 + Math.cos(a) * s * r, u * r, Math.sin(a) * s * r], i * 3);
      const b = Math.pow(sr(), 7); size[i] = (1.2 + b * 3.4) * 42000 / 800; // pixels at distance via scale
      const c = tints[(sr() * tints.length) | 0].clone().multiplyScalar(0.25 + b * 1.6 + sr() * 0.15); tint.set([c.r, c.g, c.b], i * 3);
      blink.set([sr() < 0.04 ? 2 : 0, sr(), sra(0.05, 0.2)], i * 3);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('size', new T.BufferAttribute(size, 1)); g.setAttribute('tint', new T.BufferAttribute(tint, 3)); g.setAttribute('blink', new T.BufferAttribute(blink, 3));
    const p = new T.Points(g, pointMat); p.frustumCulled = false; p.renderOrder = -9; return p;
  })();
  group.add(stars);

  // ================================================================== the planet (GPU-baked surface, night lights, clouds)
  const PR = 9000, PC = V(7200, -5200, -34000);
  const NOISE = `
    float h3(vec3 p){ p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
    float fbm(vec3 p, int oct){ float s = 0.0, a = 0.5, nrm = 0.0; for (int i = 0; i < 9; i++) { if (i >= oct) break; s += a * n3(p); nrm += a; p = p * 2.03 + vec3(3.1, 1.7, 5.3); a *= 0.5; } return s / nrm; }`;
  const planetTex = (() => {
    const rt = new T.WebGLRenderTarget(2048, 1024, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.ClampToEdgeWrapping, depthBuffer: false });
    owned.push(rt);
    const sc = new T.Scene(), oc = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mat = new T.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: NOISE + `
        varying vec2 vUv;
        void main(){
          float th = (1.0 - vUv.y) * 3.14159265, ph = vUv.x * 6.2831853;
          vec3 p = vec3(-cos(ph) * sin(th), cos(th), sin(ph) * sin(th));
          vec3 w = vec3(fbm(p * 1.6 + 1.3, 4), fbm(p * 1.6 + 7.1, 4), fbm(p * 1.6 + 3.7, 4)) - 0.5;
          float h = fbm(p * 1.9 + w * 1.9, 8);
          vec3 cw = vec3(fbm(p * 2.5 + 9.0, 4), fbm(p * 2.5 + 2.0, 4), fbm(p * 2.5 + 5.0, 4)) - 0.5;
          vec3 cp = p * vec3(2.2, 5.5, 2.2) + cw * 3.2;
          float c = fbm(cp + 11.0, 8);
          c = c * (0.75 + 0.5 * fbm(p * 1.2 + 21.0, 3));
          float city = smoothstep(0.4, 0.7, fbm(p * 4.0 + 4.0, 4)) * 0.75 + 0.25 * smoothstep(0.5, 0.8, fbm(p * 11.0 + 9.0, 3));
          float det = fbm(p * 12.0 + 5.0, 5);
          gl_FragColor = vec4(h, clamp(c, 0.0, 1.0), clamp(city, 0.0, 1.0), det);
        }`,
    });
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), mat); sc.add(quad);
    const prev = R.getRenderTarget(); R.setRenderTarget(rt); R.render(sc, oc); R.setRenderTarget(prev);
    quad.geometry.dispose(); mat.dispose();
    return rt.texture;
  })();
  const planetU = { tMap: { value: planetTex }, sunDir: { value: SUN_DIR.clone() }, cloudShift: { value: 0 } };
  const planet = new T.Mesh(new T.SphereGeometry(PR, 128, 96), new T.ShaderMaterial({
    uniforms: planetU, fog: false,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vP;
      void main(){ vUv = uv; vP = normal; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: NOISE + `uniform sampler2D tMap; uniform vec3 sunDir; uniform float cloudShift;
      varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vP;
      void main(){
        vec4 d = texture2D(tMap, vUv);
        float cl = texture2D(tMap, vUv + vec2(cloudShift, 0.0)).g;
        vec3 N = normalize(vN), Vd = normalize(cameraPosition - vW), L = normalize(sunDir);
        float sea = 0.535;
        float land = smoothstep(sea, sea + 0.008, d.r);
        float lat = abs(vUv.y - 0.5) * 2.0;
        vec3 ocean = mix(vec3(0.003, 0.014, 0.045), vec3(0.008, 0.05, 0.11), smoothstep(sea - 0.09, sea, d.r));
        vec3 ground = mix(vec3(0.045, 0.06, 0.03), vec3(0.17, 0.13, 0.08), smoothstep(0.3, 0.7, d.a));
        ground = mix(ground, vec3(0.30, 0.26, 0.20), smoothstep(sea + 0.1, sea + 0.22, d.r));
        float ice = smoothstep(0.8, 0.88, lat + (d.a - 0.5) * 0.25);
        vec3 alb = mix(ocean, ground, land); alb = mix(alb, vec3(0.7, 0.75, 0.8), ice);
        float cc = smoothstep(0.5, 0.7, cl);
        vec3 albC = mix(alb, vec3(0.82, 0.85, 0.9), cc * 0.95);
        float ndl = dot(N, L), lit = max(ndl, 0.0);
        vec3 sun = vec3(1.0, 0.97, 0.92) * 2.3;
        float tw = smoothstep(-0.06, 0.08, ndl) * (1.0 - smoothstep(0.08, 0.38, ndl));
        vec3 col = albC * sun * (lit + 0.0) * mix(vec3(1.0), vec3(1.0, 0.55, 0.32), tw * 0.85);
        vec3 Hh = normalize(L + Vd);
        col += sun * pow(max(dot(N, Hh), 0.0), 70.0) * (1.0 - land) * (1.0 - cc) * lit * 0.5;
        float night = 1.0 - smoothstep(-0.14, 0.04, ndl);
        float coast = 1.0 - 0.8 * smoothstep(sea + 0.015, sea + 0.11, d.r);
        float cmask = land * (1.0 - ice) * coast * d.b;
        float city = 0.0;
        if (night * cmask > 0.01) { float f1 = n3(vP * 150.0), f2 = n3(vP * 410.0 + 3.0);
          city = cmask * smoothstep(0.62, 0.95, f1 * 0.55 + f2 * 0.55) + cmask * 0.06; }
        col += vec3(1.0, 0.7, 0.4) * city * night * (1.0 - cc * 0.9) * 0.9;
        float mu = max(dot(N, Vd), 0.0), fr = pow(1.0 - mu, 3.0);
        float atmLit = smoothstep(-0.2, 0.45, ndl);
        vec3 atm = vec3(0.22, 0.48, 1.0);
        col = mix(col, atm * atmLit * 1.2, clamp(fr, 0.0, 1.0) * 0.8);
        col += atm * atmLit * 0.035 + vec3(0.002, 0.004, 0.01);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  planet.position.copy(PC); planet.rotation.set(0.25, 2.2, 0.32); planet.renderOrder = -8;
  group.add(planet);
  // atmosphere shell: brightness from the view ray's closest approach to the planet, lit side only
  const atmos = new T.Mesh(new T.SphereGeometry(PR * 1.09, 96, 48), new T.ShaderMaterial({
    uniforms: { C: { value: PC }, Rp: { value: PR }, Hs: { value: PR * 0.022 }, sunDir: planetU.sunDir },
    side: T.BackSide, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 C; uniform float Rp; uniform float Hs; uniform vec3 sunDir; varying vec3 vW;
      void main(){ vec3 o = cameraPosition, d = normalize(vW - o); float t = dot(C - o, d); vec3 P = o + d * t; float h = length(P - C);
        float x = max(h - Rp, 0.0); float g = exp(-x / Hs) * 0.9 + exp(-x / (Hs * 4.0)) * 0.18;
        vec3 n = normalize(P - C); float s = smoothstep(-0.35, 0.55, dot(n, normalize(sunDir)));
        vec3 c = mix(vec3(0.16, 0.42, 1.0), vec3(0.55, 0.78, 1.0), exp(-x / Hs)) * g * s * 1.15;
        gl_FragColor = vec4(c, 1.0); }`,
  }));
  atmos.position.copy(PC); atmos.renderOrder = -7; group.add(atmos);
  // a faint planetary ring, shadowed by the planet
  const pring = new T.Mesh(new T.RingGeometry(PR * 1.5, PR * 2.35, 256, 1), new T.ShaderMaterial({
    uniforms: { C: { value: PC }, Rp: { value: PR }, sunDir: planetU.sunDir, rIn: { value: PR * 1.5 }, rOut: { value: PR * 2.35 } },
    side: T.DoubleSide, transparent: true, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vL; varying vec3 vW; void main(){ vL = position; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 C; uniform float Rp; uniform vec3 sunDir; uniform float rIn; uniform float rOut; varying vec3 vL; varying vec3 vW;
      float hs(float x){ return fract(sin(x * 127.1) * 43758.5453); }
      float bands(float x){ float s = 0.0; for (int i = 0; i < 4; i++) { float f = pow(2.6, float(i)) * 22.0; float k = floor(x * f); s += mix(hs(k + float(i) * 17.0), hs(k + 1.0 + float(i) * 17.0), smoothstep(0.0, 1.0, fract(x * f))) / pow(1.6, float(i)); } return s / 2.2; }
      void main(){ float x = (length(vL.xy) - rIn) / (rOut - rIn);
        float a = smoothstep(0.0, 0.06, x) * (1.0 - smoothstep(0.86, 1.0, x)) * (0.25 + 0.75 * bands(x));
        a *= 1.0 - 0.85 * (1.0 - smoothstep(0.0, 0.025, abs(x - 0.63)));
        vec3 L = normalize(sunDir), oc = vW - C; float b = dot(oc, L), c = dot(oc, oc) - Rp * Rp;
        float sh = (b < 0.0 && b * b - c > 0.0) ? 0.06 : 1.0;
        vec3 colr = mix(vec3(0.55, 0.5, 0.44), vec3(0.8, 0.76, 0.7), bands(x * 1.7 + 0.3)) * sh * 0.95;
        gl_FragColor = vec4(colr, a * 0.55); }`,
  }));
  pring.position.copy(PC); pring.rotation.set(-Math.PI / 2 + 0.085, 0, 0.3); pring.renderOrder = -6; group.add(pring);

  // ================================================================== deck
  const fw = 12000, d0 = -500, d1 = 2600, fd = d1 - d0, fz = (d0 + d1) / 2;
  const mirror = new T.Reflector(new T.PlaneGeometry(fw, fd), {
    textureWidth: 960, textureHeight: 480, color: 0x8a93a3, clipBias: 0.003, multisample: 0,
    shader: {
      name: 'ForgeDeckReflector',
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
      vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW;
        #include <common>
        void main(){ vUv = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform vec3 color; uniform sampler2D tDiffuse; varying vec4 vUv; varying vec3 vW;
        void main(){
          vec2 uv = vUv.xy / vUv.w;
          // glossy (not mirror) deck: a blur stretched along the view's vertical, like brushed polished steel
          vec3 s = vec3(0.0); float wsum = 0.0;
          for (int i = -3; i <= 3; i++) { float f = float(i) / 3.0; float w = exp(-f * f * 2.2);
            s += texture2D(tDiffuse, uv + vec2(f * 0.0025, f * 0.016)).rgb * w;
            s += texture2D(tDiffuse, uv + vec2(-f * 0.0035, f * 0.009)).rgb * w * 0.6; wsum += w * 1.6; }
          s /= wsum;
          vec3 V = normalize(cameraPosition - vW); float ct = clamp(V.y, 0.0, 1.0);
          float fres = 0.06 + 0.94 * pow(1.0 - ct, 5.0);
          gl_FragColor = vec4(s * color * fres * 1.25, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(STAGE_W / 2, -0.5, fz); group.add(mirror);
  const rep = (t, k) => { const c = t.clone(); c.repeat.set(fw / k, fd / k); c.needsUpdate = true; owned.push(c); return c; };
  const floorMat = std({ color: col('#d6dce6'), map: rep(DECK.map, 1000), roughnessMap: rep(DECK.rough, 1000), roughness: 1, metalness: 0.55, bumpMap: rep(DECK.bump, 1000), bumpScale: 0.9, alphaMap: rep(DECK.alpha, 1000), transparent: true, opacity: 1 });
  floorMat.envMapIntensity = 0.8;
  const floor = new T.Mesh(new T.PlaneGeometry(fw, fd), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(STAGE_W / 2, 0, fz); floor.receiveShadow = true; group.add(floor);

  // deck lip: hazard band, kick plate, inlaid light strip, railing
  const near = new T.Group(); group.add(near);
  const X0 = STAGE_W / 2 - fw / 2, X1 = STAGE_W / 2 + fw / 2, XC = STAGE_W / 2;
  box('haz', fw, 26, 30, XC, 13, -500, 0, 0, 0, [fw / 420, 1]);
  box('dark', fw, 8, 40, XC, -4, -505);
  box('steel', fw, 3, 16, XC, 1, -472);           // light-strip housing
  box('gCool', fw, 1.6, 4, XC, 2.2, -472);
  box('steel', fw, 2, 10, XC, 0.6, 330);
  box('gBlue', fw, 1.2, 3, XC, 1.4, 330);
  for (let x = -4000; x <= 6000; x += 250) {
    box('steel', 8, 118, 8, x, 85, -506);
    box('dark', 30, 10, 24, x, 30, -506);
    if (((x / 250) | 0) % 4 === 0) { box('black', 14, 10, 12, x, 148, -506); beacon(x, 148, -499, '#ffb24a', 9, 2, sr(), 0.25); }
  }
  cylX('steel', 4.5, fw, XC, 142, -506);
  cylX('steel', 3, fw, XC, 92, -506);
  // service consoles on the deck beyond the fighters' walls (seen when the camera reaches an end)
  for (const [x, s] of [[-430, 1], [2430, -1]]) {
    box('dark', 120, 70, 90, x, 35, -360);
    box('hull', 110, 150, 60, x, 145, -380, -0.18, 0, 0);
    box('black', 90, 60, 4, x, 160, -347, -0.18, 0, 0);
    box('gBlue', 84, 3, 3, x, 136, -343, -0.18, 0, 0);
    box('accent', 120, 8, 92, x, 74, -360);
    beacon(x + 46 * s, 222, -380, '#ff3b2f', 14, 1, sr(), 0.5);
    box('black', 8, 30, 8, x + 46 * s, 205, -380);
  }
  flush(near, { receive: true });

  // ================================================================== pylons + overhead gantry (near background)
  const mid = new T.Group(); group.add(mid);
  const PZ = -1750;
  for (const px of [-520, 1000, 2520]) {
    const H0 = -1400, H1 = 1900, Hh = H1 - H0, yc = (H0 + H1) / 2;
    box('dark', 180, Hh, 180, px, yc, PZ);
    // chamfered corner posts give the column a silhouette
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box('steel', 22, Hh, 22, px + sx * 96, yc, PZ + sz * 96);
    // recessed light slot on the front face
    box('black', 34, Hh, 8, px, yc, PZ + 92);
    for (let y = H0 + 80; y < H1 - 100; y += 210) box('gSlot', 5, 150, 4, px, y, PZ + 95);
    // collars and service rings
    for (let y = -300; y < H1 - 200; y += 420) {
      box('hull', 230, 44, 230, px, y, PZ);
      box('accent', 234, 8, 234, px, y - 26, PZ);
      box('dark', 250, 6, 250, px, y + 25, PZ);
    }
    // side buttresses and pipe runs
    for (const s of [-1, 1]) {
      box('hull', 40, 700, 120, px + s * 110, 0, PZ);
      box('dark', 30, 220, 140, px + s * 110, 400, PZ, 0, 0, s * 0.3);
      cylY('steel', 7, Hh, px + s * 72, yc, PZ + 104, true);
      cylY('dark', 11, Hh, px + s * 46, yc, PZ + 108, true);
    }
    // cap with mast and beacon
    box('hull', 260, 90, 260, px, H1 + 45, PZ);
    cylY('steel', 5, 260, px, H1 + 220, PZ);
    beacon(px, H1 + 360, PZ, '#ff3b2f', 26, 1, sr(), 0.45);
    beacon(px + 92, 120, PZ + 100, '#8fd0ff', 10, 0);
    beacon(px - 92, 120, PZ + 100, '#8fd0ff', 10, 0);
  }
  // overhead gantry truss spanning the pylons
  const GY0 = 780, GY1 = 930, GZ0 = PZ + 60, GZ1 = PZ - 60;
  for (const y of [GY0, GY1]) for (const z of [GZ0, GZ1]) box('steel', 6400, 18, 18, XC, y, z);
  for (let x = -2200; x <= 4200; x += 160) {
    box('dark', 12, GY1 - GY0, 12, x, (GY0 + GY1) / 2, GZ0); box('dark', 12, GY1 - GY0, 12, x, (GY0 + GY1) / 2, GZ1);
    const k = ((x / 160) | 0) % 2 ? 1 : -1;
    beam('dark', 9, V(x, k > 0 ? GY1 : GY0, GZ0), V(x + 160, k > 0 ? GY0 : GY1, GZ0));
    beam('dark', 9, V(x, k > 0 ? GY0 : GY1, GZ1), V(x + 160, k > 0 ? GY1 : GY0, GZ1));
    if (((x / 160) | 0) % 5 === 0) { box('black', 60, 14, 50, x, GY0 - 14, PZ); box('gCool', 46, 2, 36, x, GY0 - 22, PZ); }
  }
  // a cable tray hanging under the gantry
  box('dark', 6400, 10, 40, XC, GY0 - 60, PZ + 20);
  for (let x = -2100; x <= 4100; x += 320) box('steel', 4, 60, 4, x, GY0 - 30, PZ + 20);
  for (let x = -2000; x <= 4000; x += 640) beacon(x, GY0 - 40, PZ + 70, '#ffffff', 8, 2, sr(), 0.18);
  flush(mid);

  // ================================================================== station superstructure (mid distance)
  const far = new T.Group(); group.add(far);
  // big hab module on the left, ribbed, with a window band
  const hab = (x, y, z, len, r) => {
    cylX('hull', r, len, x, y, z);
    for (let k = -len / 2 + 120; k < len / 2; k += 300) { cylX('dark', r * 1.05, 40, x + k, y, z); cylX('accent', r * 1.055, 8, x + k + 26, y, z); }
    put('hull', SPHG, x - len / 2, y, z, 0, 0, 0, r * 0.45, r * 0.98, r * 0.98);
    put('hull', SPHG, x + len / 2, y, z, 0, 0, 0, r * 0.45, r * 0.98, r * 0.98);
    box('win', len - 200, r * 0.22, 6, x, y + r * 0.25, z + r * 0.98, 0, 0, 0, [(len - 200) / 260, 1]);
    box('win', len - 200, r * 0.22, 6, x, y - r * 0.2, z + r * 0.98, 0, 0, 0, [(len - 200) / 260, 1]);
    for (let k = -len / 2 + 300; k < len / 2; k += 600) beacon(x + k, y + r * 1.06, z, '#cfe6ff', 22, 0);
    beacon(x - len / 2 - r * 0.45, y, z, '#ff3b2f', 40, 1, sr(), 0.35);
    beacon(x + len / 2 + r * 0.45, y, z, '#3bff7a', 40, 1, sr(), 0.35);
  };
  hab(-2700, 420, -5200, 3200, 380);
  hab(-5200, -380, -8200, 2600, 300);
  // upper right: a container freighter moored to a docking arm
  {
    const fx = 4300, fy = 1250, fz = -7200, L = 2600;
    box('dark', L, 70, 70, fx, fy, fz);
    for (let k = -L / 2 + 420; k < L / 2 - 420; k += 235) for (const [oy, oz] of [[110, 0], [-110, 0], [0, 125], [0, -125]]) {
      if (sr() < 0.12) continue;
      box(sr() < 0.35 ? 'accent' : sr() < 0.6 ? 'hull' : 'dark', 220, 140, 140, fx + k, fy + oy, fz + oz);
    }
    box('hull', 380, 380, 380, fx + L / 2 - 160, fy, fz);
    box('dark', 120, 420, 420, fx + L / 2 + 40, fy, fz);
    for (const [oy, oz] of [[110, 110], [-110, 110], [110, -110], [-110, -110]]) { cylX('black', 70, 140, fx + L / 2 + 160, fy + oy, fz + oz); beacon(fx + L / 2 + 235, fy + oy, fz + oz, '#7fc4ff', 70, 2, sr(), 0.2); }
    box('hull', 300, 220, 260, fx - L / 2 + 120, fy + 60, fz);
    box('win', 220, 40, 6, fx - L / 2 + 110, fy + 110, fz + 132, 0, 0, 0, [0.9, 1]);
    put('hull', CYL8, fx - L / 2 - 80, fy + 30, fz, 0, 0, Math.PI / 2, 120, 160, 140);
    beacon(fx - L / 2 + 120, fy + 190, fz, '#ff3b2f', 50, 1, sr(), 0.5);
    beacon(fx, fy + 200, fz + 130, '#3bff7a', 40, 1, sr(), 0.5);
    // docking arm down to the station spine
    const a = V(fx - 300, fy - 120, fz), b = V(fx - 900, -400, fz - 1600);
    for (const o of [V(-50, 0, -50), V(50, 0, -50), V(-50, 0, 50), V(50, 0, 50)]) beam('dark', 22, a.clone().add(o), b.clone().add(o));
    for (let k = 0.05; k < 1; k += 0.1) { const p = a.clone().lerp(b, k); box('steel', 120, 10, 120, p.x, p.y, p.z); if (k < 0.8) beacon(p.x, p.y, p.z + 70, '#ffb24a', 30, 2, k, 0.3); }
    box('hull', 260, 200, 260, a.x, a.y - 40, a.z);
  }
  // low skyline of the station's spine below the horizon (behind the fighters: kept dark, small lights only)
  for (let x = -7000; x <= 9000; x += sra(500, 900)) {
    const w = sra(300, 800), h = sra(120, 520), z = sra(-9500, -7500), y = -650 + h / 2;
    box('dark', w, h, sra(300, 700), x, y, z);
    if (sr() < 0.55) box('win', w * 0.8, 40, 6, x, y + h * sra(-0.2, 0.3), z + 200, 0, 0, 0, [w * 0.8 / 260, 1]);
    if (sr() < 0.4) { cylY('steel', 8, sra(200, 600), x + w * 0.3, y + h / 2 + 150, z, true); beacon(x + w * 0.3, y + h / 2 + 300, z, '#ff3b2f', 40, 1, sr(), 0.4); }
    if (sr() < 0.5) beacon(x - w / 2, y + h / 2, z + 150, '#cfe6ff', 26, 0);
  }
  box('dark', 17000, 160, 500, 1000, -700, -8400);
  // solar arrays, upper right, far
  for (const [x, y, z, n] of [[8200, 2600, -16000, 5], [-9200, 1500, -19000, 4]]) {
    box('dark', 200, 200, 3800, x, y, z);
    for (let k = 0; k < n; k++) for (const s of [-1, 1]) { box('solar', 1400, 8, 640, x + s * 820, y, z - 1600 + k * 760, 0.35, 0, 0); box('steel', 1400, 14, 14, x + s * 820, y, z - 1600 + k * 760); }
    beacon(x, y + 120, z + 1900, '#ff3b2f', 120, 1, sr(), 0.3);
  }
  // distant station clusters: module, truss stub, solar wings, running lights
  for (const [x, y, z, w] of [[-9500, 2300, -19000, 3200], [-3000, -1500, -15000, 2600], [12500, 300, -22000, 3600], [15500, 3600, -26000, 2600], [-14000, -600, -24000, 3000]]) {
    const r = w * 0.09;
    cylX('dark', r, w, x, y, z);
    cylX('hull', r * 1.08, w * 0.25, x - w * 0.2, y, z);
    box('win', w * 0.6, r * 0.35, 6, x, y + r * 0.2, z + r, 0, 0, 0, [w * 0.6 / 300, 1]);
    for (const s of [-1, 1]) {
      box('steel', 40, r * 6, 40, x + w * 0.3, y + s * r * 3, z);
      box('solar', w * 0.35, 10, r * 2.2, x + w * 0.3, y + s * r * 5.2, z, 0.3, 0, 0);
    }
    for (let k = -w / 2; k <= w / 2; k += 500) beacon(x + k, y + r * 1.1, z, '#cfe6ff', 70, 0);
    beacon(x - w / 2, y, z, '#ff3b2f', 140, 1, sr(), 0.3);
    beacon(x + w / 2, y, z, '#3bff7a', 140, 1, sr(), 0.3);
  }
  flush(far);

  // ================================================================== the ring station (upper left), slowly turning
  const ring = new T.Group();
  {
    const tor = new T.TorusGeometry(2600, 170, 16, 128);
    const g0 = tor.clone(); worldUV(g0, 900, 900);
    const shell = new T.Mesh(g0, MAT.dark); ring.add(shell);
    const band = new T.Mesh(new T.TorusGeometry(2600, 174, 6, 128, Math.PI * 2), new T.MeshStandardMaterial({ color: col('#20252e'), roughness: 0.4, metalness: 0.6, emissive: col('#ffffff'), emissiveMap: (() => { const t = WIN.clone(); t.repeat.set(90, 1); t.wrapS = T.RepeatWrapping; t.needsUpdate = true; owned.push(t); return t; })(), emissiveIntensity: 1.1, transparent: false }));
    band.scale.set(1, 1, 0.35); ring.add(band);
    for (let k = 0; k < 4; k++) { const sp = new T.Mesh(new T.BoxGeometry(90, 2600 * 2, 90), MAT.hull); sp.rotation.z = k * Math.PI / 4; ring.add(sp); }
    const hub = new T.Mesh(new T.CylinderGeometry(380, 380, 700, 32), MAT.hull); hub.rotation.x = Math.PI / 2; ring.add(hub);
    const hubC = new T.Mesh(new T.CylinderGeometry(200, 200, 900, 24), MAT.dark); hubC.rotation.x = Math.PI / 2; ring.add(hubC);
    tor.dispose();
  }
  ring.position.set(-4600, 2100, -15500); ring.rotation.set(1.2, 0.42, 0);
  group.add(ring);

  // ================================================================== a passing transport (crosses every ~45 s)
  const ship = new T.Group();
  {
    box('hull', 520, 80, 120, 0, 0, 0);
    box('dark', 300, 50, 160, 60, -40, 0);
    put('hull', CYL8, -330, 0, 0, 0, 0, Math.PI / 2, 48, 150, 64);
    box('dark', 160, 12, 520, 120, -10, 0);
    box('accent', 120, 82, 122, -120, 0, 0);
    for (const s of [-1, 1]) cylX('black', 30, 60, 290, -10, s * 40);
    flush(ship);
    const eng = new T.Points(new T.BufferGeometry(), pointMat);
    const ep = [[320, -10, 40, '#7fc4ff', 120, 0], [320, -10, -40, '#7fc4ff', 120, 0], [120, -10, 260, '#3bff7a', 50, 1], [120, -10, -260, '#ff3b2f', 50, 1], [-200, 45, 0, '#ffffff', 40, 1]];
    eng.geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(ep.flatMap(e => e.slice(0, 3))), 3));
    eng.geometry.setAttribute('size', new T.BufferAttribute(new Float32Array(ep.map(e => e[4])), 1));
    eng.geometry.setAttribute('tint', new T.BufferAttribute(new Float32Array(ep.flatMap(e => { const c = col(e[3]).multiplyScalar(1.3); return [c.r, c.g, c.b]; })), 3));
    eng.geometry.setAttribute('blink', new T.BufferAttribute(new Float32Array(ep.flatMap((e, i) => [e[5], i * 0.27, 0.8])), 3));
    eng.frustumCulled = false; ship.add(eng);
  }
  ship.scale.setScalar(1.6);
  group.add(ship);

  // ================================================================== beacons (built last: all of them in one draw)
  const beacons = (() => {
    const n = beaconData.length, pos = new Float32Array(n * 3), size = new Float32Array(n), tint = new Float32Array(n * 3), blink = new Float32Array(n * 3);
    beaconData.forEach((b, i) => { pos.set([b.x, b.y, b.z], i * 3); size[i] = b.size; tint.set([b.c.r * 1.4, b.c.g * 1.4, b.c.b * 1.4], i * 3); blink.set([b.mode, b.phase, b.mode === 1 ? b.rate * 1.2 : b.rate], i * 3); });
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('size', new T.BufferAttribute(size, 1)); g.setAttribute('tint', new T.BufferAttribute(tint, 3)); g.setAttribute('blink', new T.BufferAttribute(blink, 3));
    const p = new T.Points(g, pointMat); p.frustumCulled = false; return p;
  })();
  group.add(beacons);

  // ================================================================== drifting dust motes catching the sun
  const dust = (() => {
    const n = 260, pos = new Float32Array(n * 3), ph = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos.set([sra(-1800, 3800), sra(-50, 1200), sra(-1600, 300)], i * 3); ph[i] = sr() * 100; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('ph', new T.BufferAttribute(ph, 1));
    const m = new T.ShaderMaterial({
      uniforms: { time: { value: 0 }, scale: { value: 800 } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false,
      vertexShader: `attribute float ph; uniform float time; uniform float scale; varying float vA;
        void main(){ vec3 p = position + vec3(sin(time * 0.05 + ph) * 60.0 + time * 4.0, sin(time * 0.07 + ph * 1.3) * 40.0, cos(time * 0.04 + ph) * 50.0);
          p.x = mod(p.x + 1800.0, 5600.0) - 1800.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); vA = 0.5 + 0.5 * sin(time * 0.6 + ph * 7.0);
          gl_PointSize = max(2.4 * scale / -mv.z, 1.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 5.0) * vA * 0.32; gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * a, 1.0); }`,
    });
    const p = new T.Points(g, m); p.frustumCulled = false; return p;
  })();
  group.add(dust);

  // ================================================================== lights
  const hemi = new T.HemisphereLight(col('#3a4a6a'), col('#24272e'), 0.55); group.add(hemi);
  const key = new T.DirectionalLight(col('#fff1df'), 3.4);
  key.castShadow = true; setShadow(key); key.shadow.bias = -0.0003; key.shadow.radius = 2.5;
  group.add(key); group.add(key.target);
  const front = new T.DirectionalLight(col('#b9d3ff'), 0.55); group.add(front); group.add(front.target);
  // cool bounce from the planet below/behind, and a faint warm kick from the deck's practical lights
  const rimPlanet = new T.DirectionalLight(col('#5f9dff'), 1.5); rimPlanet.position.set(0, -300, -1000); group.add(rimPlanet); group.add(rimPlanet.target);
  const rimWarm = new T.DirectionalLight(col('#ffb070'), 0.55); rimWarm.position.set(-900, 500, -700); group.add(rimWarm); group.add(rimWarm.target);
  const rims = [rimPlanet, rimWarm];

  const fog = new T.Fog(col('#070d1c'), 5000, 52000);

  // ================================================================== environment for reflections (PMREM'd by the renderer)
  const envScene = (() => {
    const s = new T.Scene();
    const geo = new T.SphereGeometry(50, 32, 16), c = [], top = col('#04060c'), hor = col('#0a0f1c'), bot = col('#12161e');
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 50; const k = y > 0 ? hor.clone().lerp(top, y) : hor.clone().lerp(bot, Math.min(1, -y * 2)); c.push(k.r, k.g, k.b); }
    geo.setAttribute('color', new T.Float32BufferAttribute(c, 3));
    s.add(new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide })));
    const sunD = KEY_OFF.clone().normalize().multiplyScalar(40);
    const sun = new T.Mesh(new T.SphereGeometry(2.2, 16, 8), new T.MeshBasicMaterial({ color: col('#fff2e0').multiplyScalar(60) })); sun.position.copy(sunD); s.add(sun);
    const glow = new T.Mesh(new T.SphereGeometry(7, 16, 8), new T.MeshBasicMaterial({ color: col('#fff0dc').multiplyScalar(1.2) })); glow.position.copy(sunD.clone().multiplyScalar(1.05)); s.add(glow);
    const pl = new T.Mesh(new T.SphereGeometry(26, 32, 16), new T.MeshBasicMaterial({ color: col('#2b5fae').multiplyScalar(0.7) })); pl.position.set(14, -30, -34); s.add(pl);
    // station panels and strip lights all around, so metals always have something to reflect
    const pm = new T.MeshBasicMaterial({ color: col('#5a616e').multiplyScalar(0.35) });
    for (const [x, y, z, w, h, d] of [[-30, 8, -20, 6, 30, 16], [30, 10, 24, 6, 24, 20], [0, 34, 0, 40, 2, 40], [-20, 4, 34, 24, 14, 4], [25, -4, -30, 18, 10, 4]]) { const b = new T.Mesh(new T.BoxGeometry(w, h, d), pm); b.position.set(x, y, z); s.add(b); }
    const lm = new T.MeshBasicMaterial({ color: col('#d8ecff').multiplyScalar(3) });
    for (const [x, y, z, w] of [[-26, 16, -12, 24], [0, 30, -26, 30], [24, 6, 30, 20]]) { const b = new T.Mesh(new T.BoxGeometry(w, 0.6, 0.6), lm); b.position.set(x, y, z); s.add(b); }
    return s;
  })();

  // ================================================================== animation
  const drawSize = new T.Vector2();
  const tanHalf = Math.tan(13 * Math.PI / 180);
  function tick(cx, t) {
    key.target.position.set(cx, 120, 0); key.position.copy(key.target.position).add(KEY_OFF);
    front.target.position.set(cx, 140, 0); front.position.set(cx - 500, 520, 1600);
    rimPlanet.target.position.set(cx, 150, 0); rimPlanet.position.set(cx + 500, -250, -1200);
    rimWarm.target.position.set(cx, 150, 0); rimWarm.position.set(cx - 900, 450, -800);
    const sec = t / 60;
    R.getDrawingBufferSize(drawSize);
    const sc = drawSize.y / 2 / tanHalf / 1.6;
    pointMat.uniforms.time.value = sec; pointMat.uniforms.scale.value = sc;
    dust.material.uniforms.time.value = sec; dust.material.uniforms.scale.value = sc;
    planet.rotation.y = 2.2 + sec * 0.0016;
    planetU.cloudShift.value = sec * 0.00022;
    ring.rotation.z = sec * 0.012;
    // transport: crosses right-to-left high in the mid distance, then waits
    const per = 46, k = (sec % per) / per;
    ship.visible = k < 0.62;
    const u = k / 0.62;
    ship.position.set(14000 - u * 26000, 1700 + Math.sin(u * 3) * 120, -9500 + u * 1200);
    ship.rotation.set(0.05, -0.12, Math.sin(u * 3) * 0.04);
  }
  tick(STAGE_W / 2, 0);

  function dispose() {
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); });
    if (mirror.dispose) mirror.dispose();
    owned.forEach(t => t.dispose());
    envScene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    [BOXG, CYLG, CYL8, SPHG].forEach(g => g.dispose());
  }

  return {
    group, key, front, rims, fog, planet, ring, envScene, tick, dispose,
    exposure: 1.0,
    envIntensity: 0.9,
    bloom: { strength: 0.38, radius: 0.42, threshold: 0.86 },
  };
}
