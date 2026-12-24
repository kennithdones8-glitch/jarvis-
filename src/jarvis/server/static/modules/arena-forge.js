// Paragon Clash, stage 1: "Orbital Forge". A foundry deck on the rim of an orbital station, high over a
// half-lit ocean world. Modelled geometry (bevelled deck plates, girders with flanges, braced trusses, smelter
// vessels, presses, pipe runs, catwalks, a docking arm) dressed with CC0 photo-scanned PBR materials from
// ambientCG and Poly Haven (see assets/arena-forge/CREDITS.md). Static geometry is merged per material.
// Depth layers, near to far: the deck (seams, drain grates, wear baked into the atlas) and its guard rail; the
// mid-ground gantry crane at z = -950 (legs at the frame edges, girder just under the HUD line, side platforms above
// head height, a swaying ladle off to the right) with coolant mains and cable bundles; ribbed hull walls with viewports
// at both ends (z = -1480); the machinery, station frame and space beyond. The middle of the frame behind the fighters
// is kept open and dark on purpose.
//   export function build(ctx) -> { group, key, front, rims, fog, exposure, bloom, envScene, envIntensity,
//                                    planet, ring, tick(cx, tick), setReflectorScale(s), ready, dispose() }
// ctx = { T, R, A, canvasTex, col, V, rnd, mesh, setShadow }
// The build is synchronous: materials start with flat fallback colours and pick up their texture maps when the
// WebP files arrive (one shader recompile per material); the glTF props are added when they load.

export function build(ctx) {
  const { T, R, A, canvasTex, col, V, setShadow } = ctx;
  const STAGE_W = A.STAGE_W;
  const group = new T.Group();
  group.name = 'arena-forge';
  const owned = []; // textures / render targets to free on dispose
  let alive = true;

  // deterministic layout: the arena looks the same every load
  let seed = 0x5eed1;
  const sr = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sra = (a, b) => a + sr() * (b - a);
  const tex = (w, h, draw, srgb = true) => { const t = canvasTex(w, h, draw, srgb); owned.push(t); return t; };

  const KEY_OFF = V(1050, 1250, 850);
  const SUN_DIR = V(0.78, 0.3, -0.5).normalize();
  const XC = STAGE_W / 2;

  // ================================================================== texture assets (CC0, WebP)
  const ASSET = (f) => new URL('../assets/arena-forge/' + f, import.meta.url).href;
  const texLoader = new T.TextureLoader();
  const pending = [];
  const aniso = Math.min(8, R.capabilities.getMaxAnisotropy ? R.capabilities.getMaxAnisotropy() : 4);
  const texCache = new Map(); // materials that share a texture set (the paint tints, steel/chrome) share the textures
  function loadTex(file, srgb) {
    if (texCache.has(file)) return texCache.get(file);
    const p = new Promise((res) => {
      texLoader.load(ASSET(file), (t) => {
        if (!alive) { t.dispose(); return res(null); }
        t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso;
        t.needsUpdate = true; owned.push(t); res(t);
      }, undefined, () => res(null));
    });
    texCache.set(file, p); return p;
  }
  // a PBR material whose maps (name_color / name_normal / name_arm) stream in; `fallback` is the flat colour used
  // until then (roughly the texture's average times the tint)
  function pbr(name, o = {}) {
    const tint = col(o.tint || '#ffffff');
    const m = new T.MeshStandardMaterial({ color: col(o.fallback || '#6a6e76'), roughness: o.rough ?? 0.6, metalness: o.metal ?? 0.8, envMapIntensity: o.env ?? 1 });
    if (o.alphaTest) { m.alphaTest = o.alphaTest; m.side = T.DoubleSide; }
    const p = Promise.all([loadTex(name + '_color.webp', true), loadTex(name + '_normal.webp', false), loadTex(name + '_arm.webp', false)]).then(([c, n, arm]) => {
      if (!alive || !c || !n || !arm) return;
      m.map = c; m.normalMap = n; m.normalScale.set(o.ns ?? 1, o.ns ?? 1);
      m.roughnessMap = arm; m.metalnessMap = arm; m.aoMap = arm; m.aoMapIntensity = o.ao ?? 1;
      m.roughness = o.roughK ?? 1; m.metalness = o.metalK ?? 1; m.color.copy(tint);
      m.needsUpdate = true;
    });
    pending.push(p);
    return m;
  }

  // ================================================================== procedural emissive textures (windows, solar cells)
  const WIN = tex(512, 64, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) {
      const r = sr(); if (r < 0.35) { c.fillStyle = 'rgb(6,8,12)'; c.fillRect(x + 6, 18, 20, 28); continue; }
      const warm = sr() < 0.6, l = sra(40, 70);
      const g = c.createLinearGradient(0, 18, 0, 46); g.addColorStop(0, warm ? `hsl(36,60%,${l}%)` : `hsl(205,55%,${l}%)`); g.addColorStop(1, warm ? `hsl(30,55%,${l * 0.55}%)` : `hsl(210,50%,${l * 0.55}%)`);
      c.fillStyle = g; c.fillRect(x + 6, 18, 20, 28);
    }
  });
  WIN.wrapS = WIN.wrapT = T.RepeatWrapping;
  const SOLAR = tex(256, 256, (c, w, h) => {
    c.fillStyle = '#0b1220'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 32) { const v = sra(-6, 6); c.fillStyle = `rgb(${22 + v},${38 + v},${70 + v})`; c.fillRect(x + 2, y + 2, 28, 28); c.fillStyle = 'rgba(120,150,200,.12)'; c.fillRect(x + 2, y + 2, 28, 1); }
  });
  SOLAR.wrapS = SOLAR.wrapT = T.RepeatWrapping;

  // ================================================================== materials (shared; one draw per material)
  const MAT = {
    dia: pbr('dia', { tint: '#c4ccd8', fallback: '#5e636b', ns: 1.2, env: 1, metalK: 0.6, roughK: 0.9 }),
    plate: pbr('plate', { tint: '#a8b0bc', fallback: '#4a4f58', ns: 1.0, roughK: 0.9, metalK: 0.35 }),
    blue: pbr('blue', { tint: '#d6deec', fallback: '#2b3e5a', ns: 1.0, metalK: 0.3, roughK: 0.85 }),
    paintW: pbr('paint', { tint: '#a4a9b0', fallback: '#84898f', ns: 0.8 }),
    paintY: pbr('paint', { tint: '#d89a1a', fallback: '#b8841a', ns: 0.8 }),
    paintR: pbr('paint', { tint: '#7a3428', fallback: '#5a2a22', ns: 0.8 }),
    steel: pbr('steel', { tint: '#aab2bc', fallback: '#80868e', ns: 0.7, roughK: 0.7, metalK: 0.75 }),
    chrome: pbr('steel', { tint: '#e4e8ee', fallback: '#c8ccd2', ns: 0.3, roughK: 0.3 }),
    grate: pbr('grate', { tint: '#b8c0cb', fallback: '#4a4e55', ns: 1.0, alphaTest: 0.5, metalK: 0.6 }),
    rubber: pbr('rubber', { tint: '#6a6e74', fallback: '#16171a', ns: 1.0, metal: 0 }),
    shutter: pbr('shutter', { tint: '#8f9aa8', fallback: '#5a626e', ns: 1.0, metalK: 0.5 }),
    coolant: pbr('paint', { tint: '#4f8fae', fallback: '#2f5f78', ns: 0.8, roughK: 0.8 }),
    haz: pbr('haz', { tint: '#ffffff', fallback: '#6b5a1e', ns: 0.8, metalK: 0.6 }),
    black: new T.MeshStandardMaterial({ color: col('#0b0c0f'), roughness: 0.7, metalness: 0.5 }),
    solar: new T.MeshStandardMaterial({ color: col('#ffffff'), map: SOLAR, roughness: 0.22, metalness: 0.6 }),
    win: new T.MeshStandardMaterial({ color: col('#20252e'), roughness: 0.3, metalness: 0.6, emissive: col('#ffffff'), emissiveMap: WIN, emissiveIntensity: 0.95 }),
    gCool: new T.MeshBasicMaterial({ color: col('#bfe2ff').multiplyScalar(1.15), toneMapped: false }),
    gBlue: new T.MeshBasicMaterial({ color: col('#49aefc').multiplyScalar(1.2), toneMapped: false }),
    gAmber: new T.MeshBasicMaterial({ color: col('#ffab3d').multiplyScalar(1.3), toneMapped: false }),
    gForge: new T.MeshBasicMaterial({ color: col('#ff6a1a').multiplyScalar(1.6), toneMapped: false }),
  };
  // world-projected UV scale (units per texture repeat) per material; materials missing here keep their own UVs
  const UVS = { dia: [180, 180], plate: [420, 420], blue: [520, 520], paintW: [260, 260], paintY: [200, 200], paintR: [260, 260], steel: [240, 240], chrome: [300, 300], grate: [90, 90], rubber: [120, 120], shutter: [260, 260], haz: [120, 30], coolant: [200, 200], black: [400, 400], solar: [260, 260] };

  // ================================================================== merged geometry builder
  const parts = new Map();
  const m4 = new T.Matrix4(), q = new T.Quaternion(), eul = new T.Euler(), vp = V(), vs = V();
  const BOXG = new T.BoxGeometry(1, 1, 1), CYLG = new T.CylinderGeometry(1, 1, 1, 20, 1), CYL12 = new T.CylinderGeometry(1, 1, 1, 12, 1), CYL8 = new T.CylinderGeometry(1, 1, 1, 8, 1), HEX = new T.CylinderGeometry(1, 1, 1, 6, 1), SPHG = new T.SphereGeometry(1, 24, 12), DOME = new T.SphereGeometry(1, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const BASE = [BOXG, CYLG, CYL12, CYL8, HEX, SPHG, DOME];
  function push(key, g, ownUV) { g.userData.ownUV = !!ownUV; if (!parts.has(key)) parts.set(key, []); parts.get(key).push(g); }
  function put(key, geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, uv = null) {
    const g = geo.clone();
    if (uv) { const a = g.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * uv[0], a.getY(i) * uv[1]); }
    m4.compose(vp.set(x, y, z), q.setFromEuler(eul.set(rx, ry, rz)), vs.set(sx, sy, sz)); g.applyMatrix4(m4);
    push(key, g, !!uv);
  }
  const box = (key, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, uv) => put(key, BOXG, x, y, z, rx, ry, rz, w, h, d, uv);
  // chamfered box (all 12 edges bevelled), cached per size
  const chamCache = new Map();
  function chamGeo(w, h, d, c) {
    const k = [w, h, d, c].map(v => v.toFixed(1)).join(':');
    if (chamCache.has(k)) return chamCache.get(k);
    c = Math.min(c, w / 2 - 0.01, h / 2 - 0.01, d / 2 - 0.01);
    const sw = w / 2 - c, sh = h / 2 - c, k2 = Math.min(c, sw * 0.9, sh * 0.9);
    const s = new T.Shape();
    s.moveTo(-sw + k2, -sh); s.lineTo(sw - k2, -sh); s.lineTo(sw, -sh + k2); s.lineTo(sw, sh - k2); s.lineTo(sw - k2, sh); s.lineTo(-sw + k2, sh); s.lineTo(-sw, sh - k2); s.lineTo(-sw, -sh + k2); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: Math.max(0.01, d - 2 * c), bevelEnabled: true, bevelThickness: c, bevelSize: c, bevelSegments: 1, curveSegments: 1 });
    g.translate(0, 0, -(d - 2 * c) / 2);
    chamCache.set(k, g); return g;
  }
  const cbox = (key, w, h, d, x, y, z, c = 2, rx = 0, ry = 0, rz = 0) => put(key, chamGeo(w, h, d, c), x, y, z, rx, ry, rz);
  // oriented placement: local +z along a->b, local +y towards `up`
  const _x = V(), _y = V(), _z = V();
  function basis(a, b, up = V(0, 1, 0)) {
    _z.subVectors(b, a); const L = _z.length(); _z.multiplyScalar(1 / L);
    _y.copy(up).addScaledVector(_z, -up.dot(_z)); if (_y.lengthSq() < 1e-6) { _y.set(1, 0, 0).addScaledVector(_z, -_z.x); } _y.normalize();
    _x.crossVectors(_y, _z);
    return { L, m: new T.Matrix4().makeBasis(_x, _y, _z).setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2) };
  }
  // I-beam (flanges + web) between two points; web lies in the plane of `up`
  const ibCache = new Map();
  function ibeam(key, a, b, h = 30, w = 18, up) {
    const { L, m } = basis(a, b, up);
    const k = h + ':' + w; let prof = ibCache.get(k);
    if (!prof) {
      const tf = Math.max(1.6, h * 0.1), tw = Math.max(1.2, w * 0.12), s = new T.Shape();
      s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, -h / 2 + tf); s.lineTo(tw / 2, -h / 2 + tf); s.lineTo(tw / 2, h / 2 - tf); s.lineTo(w / 2, h / 2 - tf); s.lineTo(w / 2, h / 2);
      s.lineTo(-w / 2, h / 2); s.lineTo(-w / 2, h / 2 - tf); s.lineTo(-tw / 2, h / 2 - tf); s.lineTo(-tw / 2, -h / 2 + tf); s.lineTo(-w / 2, -h / 2 + tf); s.closePath();
      prof = s; ibCache.set(k, s);
    }
    const g = new T.ExtrudeGeometry(prof, { depth: L, bevelEnabled: false }); g.translate(0, 0, -L / 2); g.applyMatrix4(m); push(key, g);
  }
  // square / rectangular tube between two points
  function bar(key, a, b, sx, sy = sx, up) { const { L, m } = basis(a, b, up); const g = BOXG.clone(); g.applyMatrix4(new T.Matrix4().makeScale(sx, sy, L)); g.applyMatrix4(m); push(key, g); }
  // round tube between two points (own UVs scaled to the material's world scale)
  function tube(key, a, b, r, seg = 12) {
    const { L, m } = basis(a, b, Math.abs(b.y - a.y) > 0.9 * a.distanceTo(b) ? V(1, 0, 0) : V(0, 1, 0));
    const base = seg >= 20 ? CYLG : seg >= 12 ? CYL12 : seg >= 8 ? CYL8 : HEX;
    const g = base.clone(); g.applyMatrix4(new T.Matrix4().makeRotationX(Math.PI / 2)); g.applyMatrix4(new T.Matrix4().makeScale(r, r, L));
    const s = UVS[key] || [100, 100], uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(2 * Math.PI * r / s[0])), uv.getY(i) * L / s[1]);
    g.applyMatrix4(m); push(key, g, true);
  }
  // pipe flange ring with bolt heads, centred at p, facing dir
  function flange(key, p, dir, r, t = 4, bolts = 8) {
    const a = p.clone().addScaledVector(dir, -t / 2), b = p.clone().addScaledVector(dir, t / 2);
    tube(key, a, b, r * 1.32, 16);
    if (bolts) { const { m } = basis(a, b); for (let k = 0; k < bolts; k++) { const ang = k / bolts * Math.PI * 2, o = V(Math.cos(ang) * r * 1.16, Math.sin(ang) * r * 1.16, t / 2 + 0.8).applyMatrix4(m); const g = HEX.clone(); g.applyMatrix4(new T.Matrix4().makeRotationX(Math.PI / 2)); g.applyMatrix4(new T.Matrix4().makeScale(r * 0.09 + 0.6, r * 0.09 + 0.6, 2.2)); const mm = m.clone().setPosition(o); g.applyMatrix4(mm); push('steel', g); } }
  }
  // a bolt head on a surface with outward normal n
  function bolt(p, n, s = 1.6) { const g = HEX.clone(); g.applyMatrix4(new T.Matrix4().makeScale(s, s * 0.7, s)); q.setFromUnitVectors(V(0, 1, 0), n); g.applyMatrix4(new T.Matrix4().compose(p, q, vs.set(1, 1, 1))); push('steel', g); }
  function worldUV(g, su, sv) {
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (ax >= ay && ax >= az) uv.setXY(i, z / su, y / sv); else if (ay >= az) uv.setXY(i, x / su, z / sv); else uv.setXY(i, x / su, y / sv);
    }
  }
  const meshes = {}; // key -> merged mesh (static)
  function flush(parent, receive = true) {
    for (const [key, list] of parts) {
      const geos = list.map((g) => {
        let h = g.index ? g.toNonIndexed() : g; if (h !== g) g.dispose();
        for (const a of Object.keys(h.attributes)) if (!['position', 'normal', 'uv'].includes(a)) h.deleteAttribute(a);
        if (!h.attributes.uv) h.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(h.attributes.position.count * 2), 2));
        if (!h.userData.ownUV && UVS[key]) worldUV(h, UVS[key][0], UVS[key][1]);
        return h;
      });
      const g = T.mergeGeometries(geos); geos.forEach(x => x.dispose());
      const m = new T.Mesh(g, MAT[key]); m.receiveShadow = receive; m.castShadow = false; m.matrixAutoUpdate = false; m.updateMatrix(); m.name = 'forge-' + key;
      parent.add(m); meshes[key] = m;
    }
    parts.clear();
  }

  // ================================================================== beacons / running lights (one Points draw)
  const beaconData = [];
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
      c.filter = 'blur(26px)';
      for (let i = 0; i < 520; i++) { const u = sr(), x = u * w, y = h * (0.28 + 0.16 * Math.sin(u * Math.PI * 2 + 0.6)) + (sr() - 0.5) * 120; const warm = sr() < 0.35; c.fillStyle = warm ? `rgba(90,70,60,${sra(0.04, 0.1)})` : `rgba(70,85,120,${sra(0.04, 0.11)})`; c.beginPath(); c.ellipse(x, y, sra(30, 120), sra(14, 50), sra(-0.4, 0.4), 0, 7); c.fill(); }
      for (let i = 0; i < 160; i++) { const u = sr(), x = u * w, y = h * (0.28 + 0.16 * Math.sin(u * Math.PI * 2 + 0.6)) + (sr() - 0.5) * 50; c.fillStyle = `rgba(1,1,3,${sra(0.15, 0.35)})`; c.beginPath(); c.ellipse(x, y, sra(20, 80), sra(5, 16), sra(-0.3, 0.3), 0, 7); c.fill(); }
      c.filter = 'none';
      for (let i = 0; i < 3500; i++) { const u = sr(), x = u * w, y = h * (0.28 + 0.16 * Math.sin(u * Math.PI * 2 + 0.6)) + (sr() - 0.5) * sra(20, 160); c.fillStyle = `rgba(200,210,235,${sra(0.08, 0.35)})`; c.fillRect(x, y, 1, 1); }
    });
    const m = new T.Mesh(new T.SphereGeometry(46000, 64, 32), new T.MeshBasicMaterial({ map: t, side: T.BackSide, fog: false, depthWrite: false }));
    m.position.set(XC, 0, 0); m.rotation.y = 0.9; m.renderOrder = -10;
    return m;
  })();
  group.add(sky);
  const stars = (() => {
    const n = 2600, pos = new Float32Array(n * 3), size = new Float32Array(n), tint = new Float32Array(n * 3), blink = new Float32Array(n * 3);
    const tints = [col('#9fb8ff'), col('#cfdcff'), col('#ffffff'), col('#ffe8c8'), col('#ffc89a')];
    for (let i = 0; i < n; i++) {
      const u = sr() * 2 - 1, a = sr() * Math.PI * 2, r = 42000, s = Math.sqrt(1 - u * u);
      pos.set([XC + Math.cos(a) * s * r, u * r, Math.sin(a) * s * r], i * 3);
      const b = Math.pow(sr(), 7); size[i] = (1.2 + b * 3.4) * 42000 / 800;
      const c = tints[(sr() * tints.length) | 0].clone().multiplyScalar(0.25 + b * 1.6 + sr() * 0.15); tint.set([c.r, c.g, c.b], i * 3);
      blink.set([sr() < 0.04 ? 2 : 0, sr(), sra(0.05, 0.2)], i * 3);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('size', new T.BufferAttribute(size, 1)); g.setAttribute('tint', new T.BufferAttribute(tint, 3)); g.setAttribute('blink', new T.BufferAttribute(blink, 3));
    const p = new T.Points(g, pointMat); p.frustumCulled = false; p.renderOrder = -9; return p;
  })();
  group.add(stars);

  // ================================================================== the planet (GPU-baked surface, separate cloud deck, atmosphere)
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
  const planetU = { tMap: { value: planetTex }, sunDir: { value: SUN_DIR.clone() }, cloudShift: { value: 0 }, cloudRot: { value: new T.Matrix3() } };
  const planet = new T.Mesh(new T.SphereGeometry(PR, 128, 96), new T.ShaderMaterial({
    uniforms: planetU, fog: false,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vP;
      void main(){ vUv = uv; vP = normal; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: NOISE + `uniform sampler2D tMap; uniform vec3 sunDir; uniform float cloudShift;
      varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vP;
      void main(){
        vec4 d = texture2D(tMap, vUv);
        vec3 N = normalize(vN), Vd = normalize(cameraPosition - vW), L = normalize(sunDir);
        float sea = 0.535;
        float land = smoothstep(sea, sea + 0.008, d.r);
        float lat = abs(vUv.y - 0.5) * 2.0;
        // relief: shade land by the height field's slope (finite differences along the texture)
        float hx = texture2D(tMap, vUv + vec2(0.0012, 0.0)).r - d.r, hy = texture2D(tMap, vUv + vec2(0.0, 0.0024)).r - d.r;
        vec3 T1 = normalize(cross(vec3(0.0, 1.0, 0.0), N) + 1e-4), B1 = cross(N, T1);
        vec3 Nl = normalize(N - (T1 * hx + B1 * hy) * 9.0 * land);
        vec3 ocean = mix(vec3(0.003, 0.014, 0.045), vec3(0.01, 0.06, 0.12), smoothstep(sea - 0.09, sea, d.r));
        ocean = mix(ocean, vec3(0.02, 0.12, 0.16), (1.0 - smoothstep(sea - 0.025, sea, d.r)) * 0.0 + smoothstep(sea - 0.02, sea, d.r) * 0.6);
        vec3 ground = mix(vec3(0.045, 0.065, 0.03), vec3(0.18, 0.14, 0.085), smoothstep(0.3, 0.7, d.a));
        ground = mix(ground, vec3(0.24, 0.2, 0.15), smoothstep(sea + 0.1, sea + 0.2, d.r));
        ground = mix(ground, vec3(0.42, 0.42, 0.44), smoothstep(sea + 0.2, sea + 0.26, d.r));
        float ice = smoothstep(0.8, 0.88, lat + (d.a - 0.5) * 0.25);
        vec3 alb = mix(ocean, ground, land); alb = mix(alb, vec3(0.7, 0.75, 0.8), ice);
        // cloud shadows from the separate cloud deck (same field, offset towards the sun)
        float cs = texture2D(tMap, vUv + vec2(cloudShift + 0.004, 0.002)).g;
        float shadow = 1.0 - 0.55 * smoothstep(0.5, 0.72, cs);
        float ndl = dot(Nl, L), lit = max(ndl, 0.0);
        vec3 sun = vec3(1.0, 0.97, 0.92) * 2.3;
        float tw = smoothstep(-0.06, 0.08, dot(N, L)) * (1.0 - smoothstep(0.08, 0.38, dot(N, L)));
        vec3 col = alb * sun * lit * shadow * mix(vec3(1.0), vec3(1.0, 0.55, 0.32), tw * 0.85);
        vec3 Hh = normalize(L + Vd);
        col += sun * pow(max(dot(N, Hh), 0.0), 90.0) * (1.0 - land) * (1.0 - ice) * shadow * max(dot(N, L), 0.0) * 0.8;
        col += sun * pow(max(dot(N, Hh), 0.0), 12.0) * (1.0 - land) * max(dot(N, L), 0.0) * 0.03;
        float night = 1.0 - smoothstep(-0.14, 0.04, dot(N, L));
        float coast = 1.0 - 0.8 * smoothstep(sea + 0.015, sea + 0.11, d.r);
        float cmask = land * (1.0 - ice) * coast * d.b;
        float city = 0.0;
        if (night * cmask > 0.01) { float f1 = n3(vP * 150.0), f2 = n3(vP * 410.0 + 3.0), f3 = n3(vP * 900.0 + 7.0);
          city = cmask * smoothstep(0.62, 0.95, f1 * 0.5 + f2 * 0.45 + f3 * 0.15) + cmask * 0.05; }
        col += vec3(1.0, 0.68, 0.36) * city * night * (1.0 - smoothstep(0.5, 0.7, cs) * 0.85) * 1.1;
        float mu = max(dot(N, Vd), 0.0), fr = pow(1.0 - mu, 3.0);
        float atmLit = smoothstep(-0.2, 0.45, dot(N, L));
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
  // cloud deck: a slightly larger shell, lit with a warm terminator and self-shadowed edges, drifting on its own
  const clouds = new T.Mesh(new T.SphereGeometry(PR * 1.006, 128, 96), new T.ShaderMaterial({
    uniforms: planetU, fog: false, transparent: true, depthWrite: false,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: NOISE + `uniform sampler2D tMap; uniform vec3 sunDir; uniform float cloudShift; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){
        vec2 uv = vUv + vec2(cloudShift, 0.0);
        float c = texture2D(tMap, uv).g, det = texture2D(tMap, uv * vec2(3.0, 3.0)).a;
        float a = smoothstep(0.48, 0.72, c + (det - 0.5) * 0.12);
        float edge = smoothstep(0.48, 0.6, c) - smoothstep(0.6, 0.78, c);
        vec3 N = normalize(vN), L = normalize(sunDir), Vd = normalize(cameraPosition - vW);
        float ndl = dot(N, L);
        float lit = smoothstep(-0.08, 0.35, ndl);
        float tw = smoothstep(-0.06, 0.06, ndl) * (1.0 - smoothstep(0.06, 0.32, ndl));
        vec3 sun = vec3(1.0, 0.97, 0.92) * 2.3;
        vec3 colr = vec3(0.86, 0.88, 0.92) * sun * lit * (0.7 + 0.3 * det) * mix(vec3(1.0), vec3(1.0, 0.5, 0.28), tw);
        colr *= 1.0 - edge * 0.25;
        float limb = pow(1.0 - max(dot(N, Vd), 0.0), 4.0);
        gl_FragColor = vec4(colr, a * 0.92 * (1.0 - limb * 0.6));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  clouds.position.copy(PC); clouds.rotation.copy(planet.rotation); clouds.renderOrder = -7.5; group.add(clouds);
  const atmos = new T.Mesh(new T.SphereGeometry(PR * 1.09, 96, 48), new T.ShaderMaterial({
    uniforms: { C: { value: PC }, Rp: { value: PR }, Hs: { value: PR * 0.022 }, sunDir: planetU.sunDir },
    side: T.BackSide, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 C; uniform float Rp; uniform float Hs; uniform vec3 sunDir; varying vec3 vW;
      void main(){ vec3 o = cameraPosition, d = normalize(vW - o); float t = dot(C - o, d); vec3 P = o + d * t; float h = length(P - C);
        float x = max(h - Rp, 0.0); float g = exp(-x / Hs) * 0.9 + exp(-x / (Hs * 4.0)) * 0.18;
        vec3 n = normalize(P - C); float s = smoothstep(-0.35, 0.55, dot(n, normalize(sunDir)));
        float sunset = smoothstep(-0.3, 0.0, dot(n, normalize(sunDir))) * (1.0 - smoothstep(0.0, 0.35, dot(n, normalize(sunDir))));
        vec3 c = mix(vec3(0.16, 0.42, 1.0), vec3(0.55, 0.78, 1.0), exp(-x / Hs)) * g * s * 1.15;
        c += vec3(1.0, 0.45, 0.2) * sunset * exp(-x / Hs) * 0.35;
        gl_FragColor = vec4(c, 1.0); }`,
  }));
  atmos.position.copy(PC); atmos.renderOrder = -7; group.add(atmos);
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

  // ================================================================== the deck: bevelled plates laid out to match the floor atlas
  // atlas (floor_color/normal/arm.webp): 1600 x 1080 world units, x repeats every 1600 from x = 200, z from -500 to 580
  const FLOOR_ROWS = [[-500, -430, 'haz', 0, [400, 400, 400, 400]], [-430, -330, 'dia', 100, [200, 200, 200, 200, 200, 200, 200, 200]],
    [-330, -110, 'main', 0, [400, 200, 400, 200, 400]], [-110, 110, 'main', 100, [300, 400, 400, 300, 200]], [110, 330, 'main', 250, [350, 400, 300, 300, 250]],
    [330, 370, 'chan', 0, [1600]], [370, 580, 'front', 150, [400, 400, 400, 400]]];
  const ATL = { x0: 200, w: 1600, z0: -500, d: 1080 };
  const floorGeo = (() => {
    const P = [], N = [], U = [];
    const tri = (a, b, c, n, vz) => { for (const p of [a, b, c]) { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); U.push((p[0] - ATL.x0) / ATL.w, 1 - ((p[2] - vz) - ATL.z0) / ATL.d); } };
    const quad = (a, b, c, d, vz) => { const n = V(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(V(d[0] - a[0], d[1] - a[1], d[2] - a[2])).normalize().toArray(); tri(a, b, c, n, vz); tri(a, c, d, n, vz); };
    // one plate: top inset by the chamfer, 45-degree chamfer down to the full outline, short sides into the seam
    const slab = (x0, x1, z0, z1, top, vz) => {
      const g = 1.6, c = 2.2, dep = 7; x0 += g; x1 -= g; z0 += g; z1 -= g;
      const t = [[x0 + c, top, z1 - c], [x1 - c, top, z1 - c], [x1 - c, top, z0 + c], [x0 + c, top, z0 + c]];
      const b = [[x0, top - c, z1], [x1, top - c, z1], [x1, top - c, z0], [x0, top - c, z0]];
      const s = b.map(p => [p[0], top - dep, p[2]]);
      quad(t[0], t[1], t[2], t[3], vz);
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(b[i], b[j], t[j], t[i], vz); quad(s[i], s[j], b[j], b[i], vz); }
    };
    for (let k = -2; k <= 1; k++) {
      const ox = ATL.x0 + k * ATL.w;
      for (const [z0, z1, kind, off, ws] of FLOOR_ROWS) { let x = ox + off; for (const w of ws) { slab(x, x + w, z0, z1, kind === 'chan' ? -3 : 0, 0); x += w; } }
      // the near apron (rarely seen): rows C-E again, textured from the same atlas rows
      for (const [z0, z1, , off, ws] of FLOOR_ROWS.slice(2, 5)) { let x = ox + off; for (const w of ws) { slab(x, x + w, z0 + 910, z1 + 910, 0, 910); x += w; } }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2));
    return g;
  })();
  // planar reflection: a Reflector renders the mirrored scene; the deck material samples it, blurred by roughness,
  // distorted by the normal map and weighted by Fresnel (the deck itself is hidden while the reflection renders)
  const fw = 4800, d0 = -500, d1 = 1240;
  const mirror = new T.Reflector(new T.PlaneGeometry(fw, d1 - d0), {
    textureWidth: 960, textureHeight: 480, clipBias: 0.003, multisample: 0,
    shader: { name: 'ForgeReflectorProxy', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
      vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }' },
  });
  mirror.material.colorWrite = false; mirror.material.depthWrite = false;
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(XC, 0, (d0 + d1) / 2); mirror.renderOrder = -100; mirror.updateMatrixWorld(true);
  group.add(mirror);
  const reflU = { tRefl: { value: mirror.getRenderTarget().texture }, reflMat: { value: new T.Matrix4() }, reflStr: { value: 0.75 } };
  const mirrorInv = mirror.matrixWorld.clone().invert();
  const floorMat = new T.MeshStandardMaterial({ color: col('#5c626c'), roughness: 0.45, metalness: 0.9, envMapIntensity: 0.9 });
  floorMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, reflU);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 reflMat; varying vec4 vRefl; varying float vUp;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\n  vRefl = reflMat * (modelMatrix * vec4(transformed, 1.0)); vUp = normalize(mat3(modelMatrix) * objectNormal).y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tRefl; uniform float reflStr; varying vec4 vRefl; varying float vUp;')
      .replace('#include <opaque_fragment>', `{
        vec3 vd = normalize(vViewPosition);
        float ndv = clamp(dot(normal, vd), 0.0, 1.0);
        float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
        vec2 dn = (normal - nonPerturbedNormal).xy;
        vec2 ruv = vRefl.xy / vRefl.w + dn * 0.035;
        float r = clamp(roughnessFactor, 0.04, 1.0);
        float spread = r * 0.05;
        vec3 acc = vec3(0.0); float ws = 0.0;
        for (int i = -2; i <= 2; i++) { float f = float(i) / 2.0; float w = exp(-f * f * 2.5);
          acc += texture2D(tRefl, ruv + vec2(f * spread * 0.18, f * spread)).rgb * w; ws += w; }
        acc /= ws;
        float gloss = pow(1.0 - r, 2.2);
        vec3 tintR = mix(vec3(1.0), diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 0.04)), metalnessFactor * 0.35);
        outgoingLight += acc * tintR * gloss * mix(0.22, 1.0, fres) * reflStr * smoothstep(0.7, 0.98, vUp) * mix(0.35, 1.0, metalnessFactor);
      }
      #include <opaque_fragment>`);
  };
  pending.push(Promise.all([loadTex('floor_color.webp', true), loadTex('floor_normal.webp', false), loadTex('floor_arm.webp', false)]).then(([c, n, arm]) => {
    if (!alive || !c || !n || !arm) return;
    floorMat.map = c; floorMat.normalMap = n; floorMat.normalScale.set(1.1, 1.1); floorMat.roughnessMap = arm; floorMat.metalnessMap = arm; floorMat.aoMap = arm;
    floorMat.color.set(col('#d4dae4')); floorMat.roughness = 1.25; floorMat.metalness = 0.6; floorMat.needsUpdate = true;
  }));
  const floor = new T.Mesh(floorGeo, floorMat); floor.receiveShadow = true; floor.matrixAutoUpdate = false; floor.name = 'forge-deck'; group.add(floor);
  const sub = new T.Mesh(new T.PlaneGeometry(fw, d1 - d0 + 60), MAT.black); sub.rotation.x = -Math.PI / 2; sub.position.set(XC, -6.5, (d0 + d1) / 2 - 30); group.add(sub);
  const hideInReflection = [floor, sub];
  // (the ring station is added to this list once built: its thin rim only produced streaks in the deck)
  {
    const ob = mirror.onBeforeRender;
    mirror.onBeforeRender = function (r, s, c) {
      for (const o of hideInReflection) o.visible = false;
      ob.call(this, r, s, c);
      for (const o of hideInReflection) o.visible = true;
      reflU.reflMat.value.multiplyMatrices(mirror.material.uniforms.textureMatrix.value, mirrorInv);
    };
  }
  // the light channel across the front of the fighting area: a recessed strip under a ribbed cover
  const X0 = XC - fw / 2, X1 = XC + fw / 2;
  box('gCool', fw, 0.8, 3, XC, -2.6, 350);
  for (let x = X0 + 10; x < X1; x += 32) box('steel', 2.2, 1.6, 36, x, -1.6, 350);
  // drain grates let into the back row of diamond plate (dark sump below, steel frame, a dim service light)
  for (let k = -1; k <= 1; k++) for (const gx of [500, 1300]) {
    const x = gx + 100 + k * 1600, z = -380;
    box('black', 192, 0.8, 92, x, 0.4, z);
    box('grate', 186, 0.5, 86, x, 1.3, z);
    for (const s of [-1, 1]) { box('steel', 192, 1.8, 3, x, 0.9, z + s * 45); box('steel', 3, 1.8, 92, x + s * 94.5, 0.9, z); }
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bolt(V(x + a * 94.5, 1.8, z + b * 45), V(0, 1, 0), 1.1);
    box('gAmber', 60, 0.3, 2, x, 0.85, z);
  }

  // ================================================================== deck edge: curb with hazard face, guard rail
  const EZ = -500; // deck edge (the fight floor ends here)
  cbox('plate', fw, 16, 42, XC, 4, EZ - 21, 2.5);               // curb
  for (let x = X0 + 20; x < X1; x += 80) bolt(V(x, 6, EZ + 0.6), V(0, 0, 1), 1.5); // bolted face
  box('dia', fw, 0.6, 36, XC, 12.3, EZ - 21, 0, 0, 0);          // tread on top
  cbox('plate', fw, 70, 30, XC, -30, EZ - 34, 3);              // fascia below
  const RZ = EZ - 24;
  for (let x = X0 + 40; x < X1; x += 160) {
    cbox('steel', 24, 3, 24, x, 13.8, RZ, 1);
    for (const [a, b] of [[-8, -8], [8, -8], [-8, 8], [8, 8]]) bolt(V(x + a, 15.4, RZ + b), V(0, 1, 0), 1.4);
    cbox('plate', 7, 108, 7, x, 69, RZ, 1.2);
    box('steel', 12, 6, 12, x, 120, RZ);
    // brackets for the rails
    box('steel', 3, 8, 10, x, 74, RZ + 5);
  }
  tube('paintY', V(X0, 124, RZ), V(X1, 124, RZ), 3.4, 12);
  tube('steel', V(X0, 74, RZ + 7), V(X1, 74, RZ + 7), 2.4, 8);
  box('plate', fw, 12, 2, XC, 21, RZ + 5);
  for (let x = X0 + 120; x < X1; x += 640) beacon(x, 128, RZ, '#ffb24a', 8, 2, sr(), 0.25);

  // ================================================================== service level beyond the rail: catwalks, pipe runs
  // grated catwalks on I-beam frames, either side of the arena (kept clear of the centre)
  function catwalk(xa, xb, z0, z1, y) {
    const zc = (z0 + z1) / 2, w = xb - xa, dz = z1 - z0;
    box('grate', w, 0.5, dz, (xa + xb) / 2, y, zc);
    ibeam('paintW', V(xa, y - 7, z0), V(xb, y - 7, z0), 14, 8, V(0, 1, 0));
    ibeam('paintW', V(xa, y - 7, z1), V(xb, y - 7, z1), 14, 8, V(0, 1, 0));
    for (let x = xa; x <= xb + 1; x += 120) ibeam('paintW', V(x, y - 6, z0), V(x, y - 6, z1), 10, 6, V(0, 1, 0));
    for (let x = xa + 20; x <= xb; x += 300) for (const z of [z0 + 6, z1 - 6]) { ibeam('paintW', V(x, -420, z), V(x, y - 14, z), 18, 14, V(0, 0, 1)); cbox('steel', 26, 4, 26, x, y - 15, z, 1); }
    for (let x = xa + 20; x <= xb - 280; x += 300) { bar('steel', V(x, y - 20, z0 + 6), V(x + 300, -300, z0 + 6), 4, 4, V(0, 0, 1)); }
    // handrails (front edge faces the arena)
    for (let x = xa + 10; x <= xb; x += 150) { tube('steel', V(x, y, z1 - 3), V(x, y + 105, z1 - 3), 2.2, 8); tube('steel', V(x, y, z0 + 3), V(x, y + 105, z0 + 3), 2.2, 8); }
    for (const z of [z1 - 3, z0 + 3]) { tube('steel', V(xa, y + 105, z), V(xb, y + 105, z), 2.6, 8); tube('steel', V(xa, y + 58, z), V(xb, y + 58, z), 1.8, 6); box('steel', w, 10, 1.2, (xa + xb) / 2, y + 5, z); }
  }
  catwalk(-1150, 320, -1240, -1090, 30);
  catwalk(1680, 3150, -1240, -1090, 30);
  // pipe runs on stanchions, crossing behind the whole arena low down (dark, below the fighters' heads)
  const PZ1 = -1330, PZ2 = -1385;
  const pipeRun = (y, z, r, key) => {
    tube(key, V(-1700, y, z), V(3700, y, z), r, 16);
    for (let x = -1600; x <= 3600; x += 400) flange('steel', V(x, y, z), V(1, 0, 0), r, 4, 8);
  };
  pipeRun(-26, PZ1, 15, 'plate'); pipeRun(10, PZ1 + 6, 9, 'steel'); pipeRun(-60, PZ2, 24, 'plate'); pipeRun(-6, PZ2 - 4, 7, 'steel');
  for (let x = -1500; x <= 3600; x += 400) {
    ibeam('paintW', V(x + 200, -400, PZ1 - 26), V(x + 200, 30, PZ1 - 26), 16, 12, V(0, 0, 1));
    bar('steel', V(x + 200 - 30, 22, PZ1 - 26), V(x + 200 + 30, 22, PZ1 - 26), 4, 4);
    box('steel', 6, 4, 90, x + 200, -44, PZ1 - 26);
  }
  // cable tray with bundled hoses along the run
  box('steel', 5200, 2, 34, 1000, 44, PZ1 - 60);
  for (const [dy, dz, r] of [[4, -10, 3.2], [4, 0, 2.6], [4, 9, 3.6], [10, -4, 2.4], [10, 5, 2.8]]) tube('rubber', V(-1600, 44 + dy, PZ1 - 60 + dz), V(3600, 44 + dy, PZ1 - 60 + dz), r, 6);

  // ================================================================== forge machinery (beyond the pipe runs)
  const MZ = -1720;
  // smelter vessels: plated cylinders with ribs, flanged seams, domed heads, a glowing sight band and a ladder
  function vessel(x, z, r, h, glow) {
    const y0 = -260, y1 = y0 + h;
    tube('plate', V(x, y0, z), V(x, y1, z), r, 24);
    for (let y = y0 + 60; y < y1 - 20; y += 70) tube('steel', V(x, y - 3, z), V(x, y + 3, z), r + 3, 20);
    flange('steel', V(x, y1 - 4, z), V(0, 1, 0), r * 0.98, 8, 16);
    put('plate', DOME, x, y1, z, 0, 0, 0, r, r * 0.45, r);
    tube('steel', V(x, y1 + r * 0.4, z), V(x, y1 + r * 0.4 + 40, z), r * 0.22, 16);
    flange('steel', V(x, y1 + r * 0.4 + 40, z), V(0, 1, 0), r * 0.22, 4, 8);
    if (glow) {
      tube('black', V(x, y1 - 92, z), V(x, y1 - 76, z), r + 1.5, 28);
      // sight windows: short emissive slots on the front face
      for (let k = -2; k <= 2; k++) { const a = k * 0.24, px = x + Math.sin(a) * (r + 2), pz = z + Math.cos(a) * (r + 2); box('gForge', 10, 9, 1, px, y1 - 84, pz, 0, a, 0); }
    }
    // ladder up the side facing the arena
    const lx = x + r * 0.55, lz = z + Math.sqrt(r * r - (r * 0.55) ** 2) + 10;
    for (const dx of [-12, 12]) tube('steel', V(lx + dx, y0 + 40, lz), V(lx + dx, y1 + 20, lz), 1.6, 6);
    for (let y = y0 + 60; y < y1; y += 22) tube('steel', V(lx - 12, y, lz), V(lx + 12, y, lz), 1.1, 6);
    // support skirt and anchor bolts
    cbox('plate', r * 2.4, 30, r * 2.4, x, y0 + 15, z, 3);
    // outlet pipe from the dome down into the run
    tube('steel', V(x - r * 0.6, y1 + 10, z + r * 0.3), V(x - r * 0.6, y1 + 60, z + r * 0.3), 9, 12);
    tube('steel', V(x - r * 0.6, y1 + 60, z + r * 0.3), V(x - r * 1.6, y1 + 60, z + r * 0.3), 9, 12);
    tube('steel', V(x - r * 1.6, y1 + 60, z + r * 0.3), V(x - r * 1.6, -40, z + r * 0.3), 9, 12);
    flange('steel', V(x - r * 0.6, y1 + 24, z + r * 0.3), V(0, 1, 0), 9, 3, 6);
    flange('steel', V(x - r * 1.6, y1 + 10, z + r * 0.3), V(0, 1, 0), 9, 3, 6);
  }
  vessel(-420, MZ - 120, 150, 560, true);
  vessel(380, MZ, 92, 380, false);
  vessel(1660, MZ, 92, 400, false);
  vessel(2440, MZ - 120, 150, 560, true);
  // the turbine-generator set behind the centre: long, low and dark (sits below the fighters' shoulders)
  {
    const x0 = 700, x1 = 1320, y = -60, z = MZ - 40, r = 78;
    tube('plate', V(x0, y, z), V(x1, y, z), r, 32);
    for (let x = x0 + 30; x < x1 - 20; x += 18) tube('black', V(x - 2.5, y, z), V(x + 2.5, y, z), r + 7, 20); // cooling fins
    for (const xx of [x0 + 20, x1 - 20]) tube('steel', V(xx - 10, y, z), V(xx + 10, y, z), r + 10, 32);
    cbox('blue', 150, 200, 210, x0 - 70, y - 20, z, 5);
    cbox('blue', 120, 170, 190, x1 + 60, y - 30, z, 5);
    for (const [xx, w] of [[x0 - 70, 150], [x1 + 60, 120]]) { cbox('plate', w - 30, 50, 4, xx, y + 30, z + 102, 1.5); for (let k = 0; k < 6; k++) box('black', w - 50, 2, 1, xx, y + 14 + k * 6, z + 104.5); }
    ibeam('paintW', V(x0 - 160, -150, z - 70), V(x1 + 140, -150, z - 70), 20, 16, V(0, 1, 0));
    ibeam('paintW', V(x0 - 160, -150, z + 70), V(x1 + 140, -150, z + 70), 20, 16, V(0, 1, 0));
    tube('steel', V(x1 + 120, y, z), V(x1 + 200, y, z), 30, 16);
    beacon(x0 - 70, y + 90, z + 106, '#59ff9a', 6, 0); beacon(x0 - 40, y + 90, z + 106, '#ffb24a', 6, 2, 0.3, 0.3);
  }
  // hydraulic forging presses (one each side): two columns, a crown, a moving ram on chrome rods
  const presses = [];
  function press(x, z, phase) {
    const y0 = -260, h = 640, y1 = y0 + h, cw = 190;
    for (const s of [-1, 1]) {
      cbox('paintW', 46, h, 60, x + s * cw / 2, (y0 + y1) / 2, z, 4);
      for (let y = y0 + 40; y < y1 - 40; y += 80) for (const dz of [-20, 20]) bolt(V(x + s * cw / 2, y, z + dz + 30.5), V(0, 0, 1), 2.2);
      box('black', 8, h - 120, 2, x + s * cw / 2, (y0 + y1) / 2, z + 30.6);
    }
    cbox('paintW', cw + 110, 90, 80, x, y1 + 20, z, 6);
    cbox('plate', cw + 60, 40, 90, x, y0 + 40, z, 4);
    cbox('steel', cw - 70, 30, 60, x, y0 + 75, z, 3); // die block
    box('haz', cw + 110, 14, 1, x, y1 + 46, z + 40.6, 0, 0, 0, [8, 1]);
    for (const dx of [-40, 40]) tube('steel', V(x + dx, y1 - 25, z), V(x + dx, y1 + 65, z), 20, 16);
    beacon(x - cw / 2 - 30, y1 + 70, z + 42, '#ff3b2f', 14, 1, sr(), 0.5);
    // moving part: ram + rods, its own small mesh (chrome + paint)
    const ram = new T.Group();
    const rg = [chamGeo(cw - 30, 70, 70, 5)], rodG = [];
    for (const dx of [-40, 40]) { const g = CYL12.clone(); g.applyMatrix4(new T.Matrix4().compose(V(dx, 150, 0), new T.Quaternion(), V(9, 230, 9))); rodG.push(g.toNonIndexed()); g.dispose(); }
    const rgm = T.mergeGeometries(rg.map(g => { const h2 = g.clone(); return h2; })); worldUV(rgm, 260, 260);
    const rodm = T.mergeGeometries(rodG); rodG.forEach(g => g.dispose());
    ram.add(new T.Mesh(rgm, MAT.paintY)); ram.add(new T.Mesh(rodm, MAT.chrome));
    ram.position.set(x, y1 - 160, z); group.add(ram);
    presses.push({ ram, y: y1 - 160, phase });
  }
  press(-860, -1560, 0);
  press(2860, -1560, 0.5);

  // ================================================================== catwalk dressing: cargo pods, gas racks, floodlight masts, cable drapes
  function container(x, y, z, w, h, d) {
    cbox('shutter', w - 8, h - 8, d - 8, x, y + h / 2, z, 2);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) cbox('paintW', 9, h, 9, x + a * (w / 2 - 4.5), y + h / 2, z + b * (d / 2 - 4.5), 1);
    for (const yy of [y + 4.5, y + h - 4.5]) for (const b of [-1, 1]) { cbox('paintW', w, 9, 9, x, yy, z + b * (d / 2 - 4.5), 1); cbox('paintW', 9, 9, d, x + b * (w / 2 - 4.5), yy, z, 1); }
    cbox('paintY', w * 0.3, 14, 1.5, x - w * 0.22, y + h * 0.7, z + d / 2 - 2, 0.5);
  }
  function gasRack(x, y, z, n) {
    for (let i = 0; i < n; i++) { const cx = x + (i - (n - 1) / 2) * 24, key = i % 3 === 1 ? 'paintW' : 'paintR'; tube(key, V(cx, y, z), V(cx, y + 110, z), 10, 16); put(key, DOME, cx, y + 110, z, 0, 0, 0, 10, 7, 10); tube('steel', V(cx, y + 116, z), V(cx, y + 126, z), 2.4, 8); }
    for (const yy of [y + 30, y + 85]) bar('steel', V(x - n * 13, yy, z + 12), V(x + n * 13, yy, z + 12), 3, 3);
    for (const s of [-1, 1]) bar('steel', V(x + s * n * 13, y, z + 12), V(x + s * n * 13, y + 100, z + 12), 4, 4);
  }
  function floodMast(x, y, z, face) {
    tube('steel', V(x, y, z), V(x, y + 400, z), 6, 12); cbox('plate', 30, 16, 30, x, y + 8, z, 2);
    bar('steel', V(x - 46, y + 396, z), V(x + 46, y + 396, z), 5, 5);
    for (const s of [-1, 1]) {
      const hx = x + s * 38, hy = y + 380, hz = z + 14;
      cbox('plate', 34, 26, 22, hx, hy, hz, 3, -0.35, face * 0.2, 0);
      box('gCool', 26, 18, 1, hx, hy - 3.5, hz + 11.5, -0.35, face * 0.2, 0);
      beacon(hx, hy - 4, hz + 16, '#e8f4ff', 34, 0);
    }
  }
  function drape(a, b, sag, r) {
    const mid = a.clone().lerp(b, 0.5); mid.y -= sag;
    const curve = new T.CatmullRomCurve3([a, a.clone().lerp(mid, 0.5).add(V(0, -sag * 0.25, 0)), mid, b.clone().lerp(mid, 0.5).add(V(0, -sag * 0.25, 0)), b]);
    const g = new T.TubeGeometry(curve, 24, r, 6, false); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * a.distanceTo(b) / 120, uv.getY(i));
    push('rubber', g, true);
  }
  container(-250, 30, -1170, 190, 120, 130); container(-250, 150, -1170, 190, 110, 130);
  gasRack(80, 30, -1210, 5); floodMast(300, 30, -1215, 1);
  floodMast(1700, 30, -1215, -1); gasRack(1950, 30, -1210, 4); container(2260, 30, -1170, 190, 120, 130);
  for (let x = -1500; x < 3600; x += 400) if (x < 300 || x > 1600) drape(V(x + 200, 18, PZ1 - 40), V(x + 600, 18, PZ1 - 40), 34, 2.6);

  // ================================================================== bulkhead pillars framing the bay (seen at the stage ends and when zoomed out)
  function pillar(x, z, face) {
    const y0 = -300, y1 = 1500, w = 150, d = 120, yc = (y0 + y1) / 2;
    cbox('blue', w, y1 - y0, d, x, yc, z, 6);
    for (const s of [-1, 1]) ibeam('paintW', V(x + s * (w / 2 + 14), y0, z + d / 2 - 14), V(x + s * (w / 2 + 14), y1, z + d / 2 - 14), 40, 28, V(1, 0, 0));
    // inset panels on the face: frame, recessed shutter infill, corner bolts
    for (let y = 40; y < y1 - 100; y += 190) {
      cbox('plate', w - 16, 170, 8, x, y + 85, z + d / 2 + 2, 3);
      cbox('shutter', w - 44, 140, 4, x, y + 85, z + d / 2 + 5, 1.5);
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bolt(V(x + a * (w / 2 - 16), y + 85 + b * 76, z + d / 2 + 6.4), V(0, 0, 1), 2);
    }
    // plinth with hazard band, a status panel and a vent
    cbox('plate', w + 70, 70, d + 50, x, 35, z, 5);
    box('haz', w + 70, 14, 0.6, x, 50, z + d / 2 + 25.4, 0, 0, 0, [6, 1]);
    cbox('black', 60, 36, 3, x - face * 20, 140, z + d / 2 + 8, 1.5); box('gBlue', 48, 3, 1, x - face * 20, 150, z + d / 2 + 9.8); box('gAmber', 14, 3, 1, x - face * 20 - 17, 138, z + d / 2 + 9.8);
    // conduit bundle up the side facing the arena, clamped every 120
    const cx = x + face * (w / 2 + 40);
    for (const [dx, r, key] of [[0, 7, 'steel'], [16, 5, 'rubber'], [-14, 4, 'paintR']]) tube(key, V(cx + dx * face * 0.3, y0, z + d / 2 - 30 + dx), V(cx + dx * face * 0.3, y1, z + d / 2 - 30 + dx), r, 10);
    for (let y = 80; y < y1; y += 120) cbox('steel', 20, 8, 50, cx, y, z + d / 2 - 30, 1.5);
    beacon(x, 230, z + d / 2 + 10, '#ff3b2f', 14, 1, sr(), 0.4);
    beacon(x + face * (w / 2 + 14), 620, z + d / 2 + 8, '#ffb24a', 12, 2, sr(), 0.25);
  }
  pillar(60, -1000, 1);
  pillar(1940, -1000, -1);

  // ================================================================== station frame: braced truss towers, rim girder
  function towerTruss(x, z, y0, y1, w) {
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * w / 2, z + b * w / 2]);
    for (const [cx, cz] of c) ibeam('paintW', V(cx, y0, cz), V(cx, y1, cz), 28, 24, V(0, 0, 1));
    const step = 220;
    for (let y = y0; y < y1; y += step) {
      for (let i = 0; i < 4; i++) {
        const [ax, az] = c[i], [bx, bz] = c[(i + 1) % 4];
        ibeam('plate', V(ax, y, az), V(bx, y, bz), 16, 12, V(0, 1, 0));
        const flip = ((y - y0) / step) % 2 ? 1 : 0;
        bar('plate', V(flip ? ax : bx, y, flip ? az : bz), V(flip ? bx : ax, Math.min(y + step, y1), flip ? bz : az), 8, 8);
      }
      for (const [cx, cz] of c) cbox('steel', 36, 10, 36, cx, y, cz, 2);
    }
    // cladding panels with inset frames on the lower part (the face towards the arena)
    for (let y = y0 + 20; y < Math.min(y1, 500); y += 220) {
      cbox('blue', w - 40, 190, 8, x, y + 100, z + w / 2 - 10, 3);
      cbox('plate', w - 80, 150, 4, x, y + 100, z + w / 2 - 4, 2);
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bolt(V(x + a * (w / 2 - 28), y + 100 + b * 84, z + w / 2 - 5.5), V(0, 0, 1), 2.2);
    }
  }
  towerTruss(-1200, -2150, -1400, 2800, 260);
  towerTruss(3200, -2150, -1400, 2800, 260);
  // rim girder: a Warren truss across the whole view at the station's edge (sits on the horizon, below eye level)
  {
    const z = -2600, yb = -230, yt = -60, xa = -3000, xb = 5000, step = 170;
    ibeam('plate', V(xa, yb, z), V(xb, yb, z), 30, 22, V(0, 1, 0));
    ibeam('plate', V(xa, yt, z), V(xb, yt, z), 30, 22, V(0, 1, 0));
    ibeam('plate', V(xa, yt, z - 120), V(xb, yt, z - 120), 24, 18, V(0, 1, 0));
    for (let x = xa, k = 0; x < xb; x += step, k++) {
      bar('plate', V(x, k % 2 ? yb : yt, z), V(x + step, k % 2 ? yt : yb, z), 10, 10);
      bar('plate', V(x, yt, z), V(x, yt, z - 120), 8, 8);
      if (k % 6 === 0) beacon(x, yt + 18, z + 10, '#cfe6ff', 12, 0);
      if (k % 12 === 3) beacon(x, yt + 22, z + 10, '#ff3b2f', 16, 1, sr(), 0.4);
    }
  }
  // the docking arm: three braced truss segments with hydraulic joints, reaching from the right tower to a moored
  // freighter in the upper right of the view
  {
    const pts = [V(3200, 420, -2150), V(3550, 760, -3500), V(3450, 780, -4800), V(3200, 700, -5960)];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = V().subVectors(b, a).normalize(), side = V().crossVectors(d, V(0, 1, 0)).normalize(), up = V().crossVectors(side, d).normalize();
      const s = 55, chords = [side.clone().multiplyScalar(s).addScaledVector(up, s), side.clone().multiplyScalar(-s).addScaledVector(up, s), up.clone().multiplyScalar(-s)];
      for (const o of chords) ibeam('paintW', a.clone().add(o), b.clone().add(o), 22, 18, up);
      const n = Math.round(a.distanceTo(b) / 160);
      for (let k = 0; k < n; k++) {
        const p0 = a.clone().lerp(b, k / n), p1 = a.clone().lerp(b, (k + 1) / n);
        for (let j = 0; j < 3; j++) { const o0 = chords[j], o1 = chords[(j + 1) % 3]; bar('plate', p0.clone().add(o0), p1.clone().add(o1), 7, 7); bar('plate', p0.clone().add(o0), p0.clone().add(o1), 7, 7); }
      }
      // hydraulic cylinder along the top of the segment
      const h0 = a.clone().lerp(b, 0.12).addScaledVector(up, s + 30), h1 = a.clone().lerp(b, 0.62).addScaledVector(up, s + 30), h2 = a.clone().lerp(b, 0.9).addScaledVector(up, s + 30);
      tube('paintY', h0, h1, 16, 16); tube('chrome', h1, h2, 8, 12);
      // joint hub
      tube('steel', b.clone().addScaledVector(side, -90), b.clone().addScaledVector(side, 90), 70, 24);
      tube('plate', b.clone().addScaledVector(side, -100), b.clone().addScaledVector(side, 100), 40, 16);
      beacon(b.x, b.y + 90, b.z, '#ffb24a', 30, 2, i * 0.3, 0.3);
    }
    tube('steel', V(3200, 420, -2150).addScaledVector(V(1, 0, 0), -120), V(3200, 420, -2150).addScaledVector(V(1, 0, 0), 120), 80, 24);
    // the freighter: a spine carrying framed cargo pods, a wedge-nosed command section, an engine block with bells
    // and radiator fins
    const fx = 2650, fy = 640, fz = -6300;
    cbox('plate', 1900, 90, 110, fx, fy, fz, 8);
    for (let k = 0; k < 7; k++) for (const [oy, oz] of [[105, 0], [-105, 0]]) { if ((k * 3 + oy) % 7 === 1) continue; container(fx - 700 + k * 225, fy + oy - (oy > 0 ? 50 : 70), fz + oz, 210, 120, 230); }
    for (let k = 0; k < 8; k++) cbox('steel', 26, 330, 26, fx - 790 + k * 225, fy, fz + 128, 3);
    // command section with a sloped nose and a glazed bridge band
    cbox('blue', 380, 280, 300, fx - 1120, fy + 30, fz, 16);
    { const sh = new T.Shape(); sh.moveTo(0, -140); sh.lineTo(0, 140); sh.lineTo(-150, 60); sh.lineTo(-190, -40); sh.lineTo(-120, -140); sh.closePath();
      const g = new T.ExtrudeGeometry(sh, { depth: 280, bevelEnabled: true, bevelThickness: 8, bevelSize: 8, bevelSegments: 1 }); g.translate(0, 0, -140);
      put('blue', g, fx - 1310, fy + 30, fz); g.dispose(); }
    box('win', 330, 22, 4, fx - 1130, fy + 110, fz + 152, 0, 0, 0, [1.2, 1]);
    box('win', 120, 18, 4, fx - 1400, fy + 80, fz + 150, 0, 0, 0, [0.4, 1]);
    cbox('plate', 260, 40, 320, fx - 1120, fy - 130, fz, 6);
    tube('steel', V(fx - 1180, fy + 170, fz), V(fx - 1180, fy + 420, fz), 6, 6); tube('steel', V(fx - 1060, fy + 170, fz - 40), V(fx - 1060, fy + 300, fz - 40), 4, 6);
    put('steel', DOME, fx - 1000, fy + 170, fz + 40, 0, 0, 0, 40, 24, 40);
    // engine block, four bells, radiators
    cbox('blue', 320, 320, 340, fx + 1080, fy, fz, 18);
    for (let k = 0; k < 3; k++) cbox('plate', 300, 12, 344, fx + 1080, fy - 100 + k * 100, fz, 3);
    const bell = new T.LatheGeometry([V(26, 0, 0), V(30, 20, 0), V(40, 60, 0), V(58, 110, 0), V(62, 118, 0)].map(p => new T.Vector2(p.x, p.y)), 20);
    for (const [dy, dz] of [[80, 85], [80, -85], [-80, 85], [-80, -85]]) {
      put('steel', bell, fx + 1240, fy + dy, fz + dz, 0, 0, -Math.PI / 2);
      put('black', CYLG, fx + 1352, fy + dy, fz + dz, 0, 0, Math.PI / 2, 54, 4, 54);
      beacon(fx + 1352, fy + dy, fz + dz, '#7fc4ff', 70, 2, sr(), 0.2);
    }
    bell.dispose();
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) box('steel', 220, 4, 120, fx + 900 + k * 20, fy + s * (180 + k * 10), fz - 40 + k * 30, s * 0.25, 0, s * 0.15);
    // docking collar where the arm grips the hull
    tube('plate', V(3200, 700, -6000), V(3200, 700, -6150), 70, 20); flange('steel', V(3200, 700, -6150), V(0, 0, -1), 70, 6, 12);
    beacon(fx - 1180, fy + 430, fz, '#ff3b2f', 50, 1, sr(), 0.5); beacon(fx, fy + 300, fz + 130, '#3bff7a', 40, 1, sr(), 0.5);
  }

  // ================================================================== deck-end consoles (seen when the camera reaches an end)
  const consoles = [];
  for (const [x, s] of [[-470, 1], [2470, -1]]) {
    cbox('plate', 150, 60, 100, x, 30, -380, 4);
    cbox('blue', 140, 160, 70, x, 150, -400, 6, -0.16, 0, 0);
    cbox('black', 112, 80, 4, x, 170, -364, 2, -0.16, 0, 0);
    box('gBlue', 100, 2, 2, x, 136, -361, -0.16, 0, 0);
    cbox('steel', 160, 8, 108, x, 64, -380, 2);
    box('haz', 150, 8, 0.6, x, 30, -329.6, 0, 0, 0, [4, 1]);
    tube('steel', V(x + 56 * s, 230, -400), V(x + 56 * s, 300, -400), 3, 8);
    beacon(x + 56 * s, 304, -400, '#ff3b2f', 14, 1, sr(), 0.5);
    consoles.push([x, s]);
  }

  // ================================================================== station superstructure (mid / far distance)
  const hab = (x, y, z, len, r) => {
    put('blue', CYLG, x, y, z, 0, 0, Math.PI / 2, r, len, r, [Math.round(2 * Math.PI * r / 520), len / 520]);
    for (let k = -len / 2 + 120; k < len / 2; k += 300) { put('plate', CYLG, x + k, y, z, 0, 0, Math.PI / 2, r * 1.05, 40, r * 1.05, [Math.round(2 * Math.PI * r / 420), 0.1]); put('steel', CYLG, x + k + 26, y, z, 0, 0, Math.PI / 2, r * 1.055, 8, r * 1.055, [8, 0.05]); }
    put('plate', SPHG, x - len / 2, y, z, 0, 0, 0, r * 0.45, r * 0.98, r * 0.98);
    put('plate', SPHG, x + len / 2, y, z, 0, 0, 0, r * 0.45, r * 0.98, r * 0.98);
    box('win', len - 200, r * 0.22, 6, x, y + r * 0.25, z + r * 0.98, 0, 0, 0, [(len - 200) / 260, 1]);
    box('win', len - 200, r * 0.22, 6, x, y - r * 0.2, z + r * 0.98, 0, 0, 0, [(len - 200) / 260, 1]);
    for (let k = -len / 2 + 300; k < len / 2; k += 600) beacon(x + k, y + r * 1.06, z, '#cfe6ff', 22, 0);
    // service truss along the top, radiator wings, a docking port and a dish: the module reads as hardware, not a can
    const ty = y + r + 50;
    for (const dz of [-40, 40]) bar('plate', V(x - len / 2 + 100, ty, z + dz), V(x + len / 2 - 100, ty, z + dz), 10, 10);
    for (let k = -len / 2 + 100, i = 0; k < len / 2 - 100; k += 120, i++) { bar('plate', V(x + k, ty, z - 40), V(x + k + 120, ty, z + 40), 6, 6); bar('plate', V(x + k, y + r * 0.9, z), V(x + k, ty, z + (i % 2 ? 40 : -40)), 6, 6); }
    for (const k of [-len * 0.25, len * 0.2]) { box('steel', 12, 12, 700, x + k, ty + 10, z); for (const s of [-1, 1]) box('solar', 220, 4, 300, x + k, ty + 10, z + s * 200, 0.15 * s, 0, 0); }
    put('plate', CYLG, x + len / 2 + r * 0.55, y, z, 0, 0, Math.PI / 2, r * 0.35, r * 0.4, r * 0.35);
    flange('steel', V(x + len / 2 + r * 0.75, y, z), V(1, 0, 0), r * 0.35, 10, 12);
    put('steel', DOME, x - len * 0.35, ty + 40, z, 0.6, 0, 0, 70, 18, 70); tube('steel', V(x - len * 0.35, ty, z), V(x - len * 0.35, ty + 40, z), 4, 6);
    beacon(x - len / 2 - r * 0.45, y, z, '#ff3b2f', 40, 1, sr(), 0.35);
    beacon(x + len / 2 + r * 0.45, y, z, '#3bff7a', 40, 1, sr(), 0.35);
  };
  hab(-1300, 420, -6200, 2600, 330);
  hab(-5600, -380, -8600, 2600, 300);
  // low skyline of the station's spine below the horizon (behind the fighters: dark, small lights only)
  for (let x = -7000; x <= 9000; x += sra(500, 900)) {
    const w = sra(300, 800), h = sra(120, 520), z = sra(-9500, -7500), y = -650 + h / 2;
    cbox(sr() < 0.5 ? 'plate' : 'blue', w, h, sra(300, 700), x, y, z, 12);
    if (sr() < 0.55) box('win', w * 0.8, 40, 6, x, y + h * sra(-0.2, 0.3), z + 200, 0, 0, 0, [w * 0.8 / 260, 1]);
    if (sr() < 0.4) { put('steel', CYL8, x + w * 0.3, y + h / 2 + 150, z, 0, 0, 0, 8, sra(200, 600), 8); beacon(x + w * 0.3, y + h / 2 + 300, z, '#ff3b2f', 40, 1, sr(), 0.4); }
    if (sr() < 0.5) beacon(x - w / 2, y + h / 2, z + 150, '#cfe6ff', 26, 0);
  }
  box('plate', 17000, 160, 500, 1000, -700, -8400);
  for (const [x, y, z, n] of [[8200, 2600, -16000, 5], [-9200, 1500, -19000, 4]]) {
    box('plate', 200, 200, 3800, x, y, z);
    for (let k = 0; k < n; k++) for (const s of [-1, 1]) { box('solar', 1400, 8, 640, x + s * 820, y, z - 1600 + k * 760, 0.35, 0, 0); box('steel', 1400, 14, 14, x + s * 820, y, z - 1600 + k * 760); }
    beacon(x, y + 120, z + 1900, '#ff3b2f', 120, 1, sr(), 0.3);
  }
  for (const [x, y, z, w] of [[-9500, 2300, -19000, 3200], [-3000, -1500, -15000, 2600], [12500, 300, -22000, 3600], [15500, 3600, -26000, 2600], [-14000, -600, -24000, 3000]]) {
    const r = w * 0.09;
    put('plate', CYLG, x, y, z, 0, 0, Math.PI / 2, r, w, r);
    put('blue', CYLG, x - w * 0.2, y, z, 0, 0, Math.PI / 2, r * 1.08, w * 0.25, r * 1.08);
    box('win', w * 0.6, r * 0.35, 6, x, y + r * 0.2, z + r, 0, 0, 0, [w * 0.6 / 300, 1]);
    for (const s of [-1, 1]) { box('steel', 40, r * 6, 40, x + w * 0.3, y + s * r * 3, z); box('solar', w * 0.35, 10, r * 2.2, x + w * 0.3, y + s * r * 5.2, z, 0.3, 0, 0); }
    for (let k = -w / 2; k <= w / 2; k += 500) beacon(x + k, y + r * 1.1, z, '#cfe6ff', 70, 0);
    beacon(x - w / 2, y, z, '#ff3b2f', 140, 1, sr(), 0.3);
    beacon(x + w / 2, y, z, '#3bff7a', 140, 1, sr(), 0.3);
  }
  // ================================================================== mid-ground foundry structure (between the rail and the machinery)
  // An underhung gantry crane spans the bay just under the HUD line: two braced portal legs at the frame edges, a
  // box girder with a service catwalk, coolant mains with flanges and valves, hanging cable bundles and status
  // lights. Its trolley carries the molten ladle (built after the static flush, it sways). Everything here is
  // merged into the shared material buckets above, so it costs no extra draw calls except the coolant paint.
  const GZ = -950, GY0 = 428, GY1 = 476, GX0 = -500, GX1 = 2500, LEGS = [150, 1850];
  const TOR = new T.TorusGeometry(1, 0.13, 6, 18);
  function handwheel(x, y, z, r, key = 'paintR') {
    put(key, TOR, x, y, z, 0, 0, 0, r, r, r * 1.4);
    for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3; box(key, r * 1.9, r * 0.12, r * 0.12, x, y, z, 0, 0, a); }
    put('steel', CYL8, x, y, z - r * 0.3, Math.PI / 2, 0, 0, r * 0.22, r * 0.8, r * 0.22);
  }
  function gauge(x, y, z, r) { put('steel', CYLG, x, y, z, Math.PI / 2, 0, 0, r, 3, r); put('gCool', CYL12, x, y, z + 1.6, Math.PI / 2, 0, 0, r * 0.78, 0.4, r * 0.78); box('black', r * 0.12, r * 0.7, 0.5, x, y + r * 0.2, z + 2, 0, 0, -0.6); }
  // portal legs: four flanged corner posts with X bracing, a plinth with hazard band, vents and a status panel
  for (const [i, lx] of LEGS.entries()) {
    const face = i ? -1 : 1, w = 74, ya = -420, yb = GY0;
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [lx + a * w / 2, GZ + b * w / 2]);
    for (const [cx, cz] of c) ibeam('plate', V(cx, ya, cz), V(cx, yb, cz), 16, 14, V(0, 0, 1));
    for (let y = ya + 40, k = 0; y < yb - 60; y += 120, k++) {
      for (let j = 0; j < 4; j++) { const [ax, az] = c[j], [bx, bz] = c[(j + 1) % 4]; bar('steel', V(ax, y, az), V(bx, y, bz), 5, 5); bar('steel', V(k % 2 ? ax : bx, y, k % 2 ? az : bz), V(k % 2 ? bx : ax, y + 120, k % 2 ? bz : az), 4, 4); }
      for (const [cx, cz] of c) bolt(V(cx, y, cz + 8), V(0, 0, 1), 1.5);
    }
    // head block where the leg meets the girder, knee braces into the girder
    cbox('blue', w + 30, 40, w + 20, lx, GY0 - 16, GZ, 3);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bolt(V(lx + a * (w / 2 + 6), GY0 - 16 + b * 12, GZ + w / 2 + 10.5), V(0, 0, 1), 2);
    for (const s of [-1, 1]) ibeam('plate', V(lx + s * w / 2, GY0 - 150, GZ + w / 2 - 6), V(lx + s * 170, GY0, GZ + w / 2 - 6), 12, 10, V(0, 0, 1));
    // plinth at catwalk level: hazard band, louvred vent, status panel with gauges
    cbox('plate', w + 50, 90, w + 50, lx, 0, GZ, 4);
    box('haz', w + 50, 16, 0.8, lx, 30, GZ + w / 2 + 25.6, 0, 0, 0, [6, 1]);
    for (let k = 0; k < 5; k++) box('black', 60, 3, 2, lx, -30 + k * 8, GZ + w / 2 + 25.4, 0.5, 0, 0);
    cbox('blue', 56, 70, 14, lx + face * 4, 120, GZ + w / 2 + 6, 2);
    cbox('black', 44, 26, 2, lx + face * 4, 136, GZ + w / 2 + 13.6, 1);
    box('gBlue', 36, 2.4, 1, lx + face * 4, 140, GZ + w / 2 + 14.8); box('gAmber', 10, 2.4, 1, lx + face * 4 - 12, 132, GZ + w / 2 + 14.8);
    gauge(lx + face * 4 - 12, 102, GZ + w / 2 + 14, 7); gauge(lx + face * 4 + 12, 102, GZ + w / 2 + 14, 7);
    beacon(lx + face * 4 + 16, 132, GZ + w / 2 + 16, '#59ff9a', 5, 0);
    beacon(lx + face * 4 + 16, 124, GZ + w / 2 + 16, '#ff3b2f', 5, 1, sr(), 0.7);
    beacon(lx, GY0 + 6, GZ + w / 2 + 14, '#ffb24a', 10, 2, sr(), 0.3);
    beacon(lx - face * (w / 2), 300, GZ + w / 2 + 4, '#ff3b2f', 8, 1, sr(), 0.45);
    // cable bundle clamped up the inside post
    const cx = lx + face * (w / 2 + 12);
    for (const [dz, r] of [[-6, 3.4], [2, 2.6], [9, 3]]) tube('rubber', V(cx, -300, GZ + w / 2 - 14 + dz), V(cx, GY0 - 30, GZ + w / 2 - 14 + dz), r, 6);
    for (let y = -200; y < GY0 - 40; y += 90) cbox('steel', 12, 6, 30, cx, y, GZ + w / 2 - 12, 1);
  }
  // side work platforms cantilevered off the legs at mid height: grate deck, guard rails, ladder down the leg
  for (const [i, lx] of LEGS.entries()) {
    const face = i ? -1 : 1, xa = lx + face * 40, xb = lx + face * 300, py = 322, z0 = GZ - 30, z1 = GZ + 60;
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb), xm = (x0 + x1) / 2;
    box('grate', x1 - x0, 0.6, z1 - z0, xm, py, (z0 + z1) / 2);
    for (const z of [z0, z1]) ibeam('plate', V(x0, py - 6, z), V(x1, py - 6, z), 12, 8, V(0, 1, 0));
    for (let x = x0; x <= x1 + 1; x += 65) ibeam('plate', V(x, py - 5, z0), V(x, py - 5, z1), 9, 6, V(0, 1, 0));
    bar('steel', V(xb, py - 10, z1 - 4), V(lx + face * 37, py - 150, z1 - 4), 5, 5, V(0, 0, 1));
    bar('steel', V(xb, py - 10, z0 + 4), V(lx + face * 37, py - 150, z0 + 4), 5, 5, V(0, 0, 1));
    for (let x = x0 + 6; x <= x1; x += 64) tube('steel', V(x, py, z1 - 3), V(x, py + 62, z1 - 3), 1.6, 6);
    tube('steel', V(xb, py, z0 + 3), V(xb, py + 62, z0 + 3), 1.6, 6); tube('steel', V(xb, py, (z0 + z1) / 2), V(xb, py + 62, (z0 + z1) / 2), 1.6, 6);
    tube('paintY', V(x0, py + 62, z1 - 3), V(x1, py + 62, z1 - 3), 2.2, 8); tube('steel', V(x0, py + 34, z1 - 3), V(x1, py + 34, z1 - 3), 1.3, 6);
    tube('paintY', V(xb, py + 62, z0 + 3), V(xb, py + 62, z1 - 3), 2.2, 8);
    box('haz', x1 - x0, 7, 0.6, xm, py + 3.5, z1 + 0.4, 0, 0, 0, [Math.round((x1 - x0) / 14), 1]);
    // ladder down the front of the leg
    const lz = GZ + 37 + 10, lxx = lx - face * 14;
    for (const d of [-11, 11]) tube('steel', V(lxx + d, -60, lz), V(lxx + d, py + 40, lz), 1.5, 6);
    for (let y = -40; y < py; y += 24) tube('steel', V(lxx - 11, y, lz), V(lxx + 11, y, lz), 1, 6);
    // a crate and a tool locker on the deck, a work lamp
    cbox('shutter', 46, 38, 40, xb - face * 50, py + 19, GZ + 5, 2); cbox('paintY', 20, 8, 1.5, xb - face * 50, py + 26, GZ + 25.5, 0.5);
    cbox('blue', 30, 70, 26, xa + face * 30, py + 35, GZ - 10, 2); box('black', 2, 50, 1, xa + face * 30, py + 35, GZ + 3.6);
    beacon(xb, py + 70, z1 - 3, '#ffb24a', 8, 2, sr(), 0.35);
  }
  // box girder: flanged top and bottom, stiffener ribs and bolt rows on the front web, hazard stripe on the soffit edge
  cbox('blue', GX1 - GX0, GY1 - GY0, 60, (GX0 + GX1) / 2, (GY0 + GY1) / 2, GZ, 3);
  for (const y of [GY0 + 2, GY1 - 2]) box('steel', GX1 - GX0, 4, 74, (GX0 + GX1) / 2, y, GZ);
  for (let x = GX0 + 40; x < GX1; x += 80) {
    box('steel', 4, GY1 - GY0 - 8, 4, x, (GY0 + GY1) / 2, GZ + 31.5);
    for (const y of [GY0 + 9, GY1 - 9]) bolt(V(x + 20, y, GZ + 30.5), V(0, 0, 1), 1.3);
  }
  box('haz', GX1 - GX0, 3.5, 0.8, (GX0 + GX1) / 2, GY0 + 5.75, GZ + 37.6, 0, 0, 0, [Math.round((GX1 - GX0) / 16), 1]); // thin: it sits right under the HUD
  // service catwalk along the front of the girder (grate deck, brackets, guard rail, toe board)
  const CW0 = GZ + 38, CW1 = GZ + 96, CY = GY1 + 2;
  box('grate', GX1 - GX0, 0.6, CW1 - CW0, (GX0 + GX1) / 2, CY, (CW0 + CW1) / 2);
  box('steel', GX1 - GX0, 6, 2, (GX0 + GX1) / 2, CY - 3, CW1);
  for (let x = GX0 + 30; x < GX1; x += 150) { bar('steel', V(x, GY0 + 14, CW0), V(x, CY - 2, CW1 - 2), 4, 4, V(0, 0, 1)); bar('steel', V(x, CY - 3, CW0), V(x, CY - 3, CW1), 4, 4); }
  for (let x = GX0 + 20; x < GX1; x += 120) tube('steel', V(x, CY, CW1 - 2), V(x, CY + 58, CW1 - 2), 1.6, 6);
  tube('paintY', V(GX0, CY + 58, CW1 - 2), V(GX1, CY + 58, CW1 - 2), 2.4, 8);
  tube('steel', V(GX0, CY + 32, CW1 - 2), V(GX1, CY + 32, CW1 - 2), 1.4, 6);
  box('steel', GX1 - GX0, 7, 1, (GX0 + GX1) / 2, CY + 4, CW1 - 1.5);
  // coolant mains along the girder face, dropping down both legs; flanges, clamps, valves, sight bands
  const CZ = GZ + 44;
  for (const [y, r] of [[GY0 - 14, 6.5], [GY0 - 30, 5]]) {
    tube('coolant', V(GX0, y, CZ - (r > 6 ? 0 : 10)), V(GX1, y, CZ - (r > 6 ? 0 : 10)), r, 12);
    for (let x = GX0 + 100; x < GX1; x += 300) flange('steel', V(x, y, CZ - (r > 6 ? 0 : 10)), V(1, 0, 0), r, 3, 6);
  }
  for (let x = GX0 + 25; x < GX1; x += 150) { bar('steel', V(x, GY0 - 36, CZ - 10), V(x, GY0, CZ - 10), 3, 3); box('steel', 4, 3, 26, x, GY0 - 8, CZ - 8); }
  for (let x = GX0 + 250; x < GX1; x += 600) if (x < 700 || x > 1300) { tube('gBlue', V(x - 7, GY0 - 14, CZ), V(x + 7, GY0 - 14, CZ), 6.9, 12); beacon(x, GY0 - 14, CZ + 8, '#49aefc', 10, 2, sr(), 0.2); }
  for (const [i, lx] of LEGS.entries()) {
    const face = i ? -1 : 1, px = lx - face * 52;
    for (const [dz, r, y] of [[0, 6.5, GY0 - 14], [-10, 5, GY0 - 30]]) {
      tube('coolant', V(px - face * (r > 6 ? 0 : 12), y, CZ + dz), V(px - face * (r > 6 ? 0 : 12), -300, CZ + dz), r, 12);
      put('coolant', SPHG, px - face * (r > 6 ? 0 : 12), y, CZ + dz, 0, 0, 0, r * 1.05, r * 1.05, r * 1.05);
      flange('steel', V(px - face * (r > 6 ? 0 : 12), 250, CZ + dz), V(0, 1, 0), r, 3, 6);
      flange('steel', V(px - face * (r > 6 ? 0 : 12), 40, CZ + dz), V(0, 1, 0), r, 3, 6);
    }
    // gate valve on the main drop
    cbox('steel', 22, 30, 22, px, 190, CZ, 2); put('steel', CYL12, px, 214, CZ, 0, 0, 0, 3, 30, 3);
    handwheel(px, 230, CZ + 2, 13); gauge(px - face * 18, 168, CZ + 12, 6);
    tube('gBlue', V(px, 300, CZ), V(px, 316, CZ), 6.9, 12);
  }
  // cable bundles drooping between hangers under the girder (kept off the centre, where the fighters read)
  const hang = (x) => { bar('steel', V(x, GY0 - 40, GZ + 6), V(x, GY0, GZ + 6), 3, 3); cbox('steel', 14, 6, 18, x, GY0 - 42, GZ + 6, 1); };
  for (const [xa, xb, sag] of [[-380, 60, 46], [520, 680, 30], [1940, 2380, 40]]) {
    hang(xa); hang(xb);
    for (const [dz, r, ds] of [[0, 2.8, 0], [7, 2.2, 6], [-6, 2.4, 10]]) drape(V(xa, GY0 - 44, GZ + 6 + dz), V(xb, GY0 - 44, GZ + 6 + dz), sag + ds, r);
  }
  // under-girder work lights (small cool points) and amber end markers
  for (let x = GX0 + 160; x < GX1; x += 320) if (x < 640 || x > 1360) { cbox('plate', 22, 8, 14, x, GY0 - 4, GZ + 22, 1.5); box('gCool', 16, 1, 9, x, GY0 - 8.6, GZ + 22); beacon(x, GY0 - 12, GZ + 24, '#e8f4ff', 9, 0); }
  // the trolley: underhung on the bottom flange, wheel trucks, hoist drum, motor housing
  const TX = 1460, TY = GY0 - 28;
  cbox('blue', 150, 34, 96, TX, TY, GZ, 4);
  for (const s of [-1, 1]) for (const d of [-1, 1]) { put('black', CYLG, TX + s * 54, GY0 - 6, GZ + d * 40, Math.PI / 2, 0, 0, 10, 8, 10); }
  cbox('blue', 56, 40, 70, TX - 92, TY + 2, GZ, 3);
  for (let k = 0; k < 4; k++) box('black', 2, 26, 60, TX - 121, TY + 2, GZ - 24 + k * 16);
  tube('steel', V(TX - 50, TY - 26, GZ), V(TX + 50, TY - 26, GZ), 15, 16);
  for (let x = TX - 44; x <= TX + 44; x += 8) tube('black', V(x - 1.2, TY - 26, GZ), V(x + 1.2, TY - 26, GZ), 15.8, 16);
  box('haz', 150, 6, 0.8, TX, TY - 13, GZ + 48.6, 0, 0, 0, [10, 1]);
  beacon(TX + 70, TY + 4, GZ + 50, '#ff3b2f', 10, 1, sr(), 0.6); beacon(TX - 70, TY + 4, GZ + 50, '#ffb24a', 10, 2, sr(), 0.4);

  // ribbed hull walls with viewports, closing the bay at both far sides (seen as the camera travels)
  const HZ = -1480;
  const bayGeo = (() => {
    const w = 220, h = 1500, s = new T.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.closePath();
    const rr = (x0, y0, x1, y1, r) => { const p = new T.Path(); p.moveTo(x0 + r, y0); p.lineTo(x1 - r, y0); p.quadraticCurveTo(x1, y0, x1, y0 + r); p.lineTo(x1, y1 - r); p.quadraticCurveTo(x1, y1, x1 - r, y1); p.lineTo(x0 + r, y1); p.quadraticCurveTo(x0, y1, x0, y1 - r); p.lineTo(x0, y0 + r); p.quadraticCurveTo(x0, y0, x0 + r, y0); return p; };
    s.holes.push(rr(-62, 560, 62, 980, 40));
    for (const y of [380, 1160]) { const p = new T.Path(); p.absarc(0, y, 26, 0, Math.PI * 2, true); s.holes.push(p); }
    const g = new T.ExtrudeGeometry(s, { depth: 16, bevelEnabled: true, bevelThickness: 2, bevelSize: 2, bevelSegments: 1, curveSegments: 10 });
    return g;
  })();
  function hullWall(xa, xb) {
    for (let x = xa; x < xb; x += 220) {
      put('blue', bayGeo, x + 110, -300, HZ, 0, 0, 0);
      // viewport surround, porthole rings
      for (const [w, h, y] of [[136, 8, 254], [136, 8, 686]]) box('steel', w, h, 10, x + 110, y, HZ + 20);
      for (const s of [-1, 1]) box('steel', 8, 440, 10, x + 110 + s * 68, 470, HZ + 20);
      for (const y of [80, 860]) put('steel', TOR, x + 110, y, HZ + 20, 0, 0, 0, 30, 30, 50);
      for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; for (const y of [80, 860]) bolt(V(x + 110 + Math.cos(a) * 36, y + Math.sin(a) * 36, HZ + 19), V(0, 0, 1), 1.6); }
      // horizontal stringers, seams and a louvred vent low on every other bay
      for (const y of [140, 1000]) box('plate', 220, 22, 8, x + 110, y, HZ + 20);
      if (((x - xa) / 220) % 2 === 0) for (let k = 0; k < 6; k++) box('black', 120, 3, 3, x + 110, 172 + k * 9, HZ + 19, 0.5, 0, 0);
      else { cbox('black', 60, 30, 3, x + 110, 200, HZ + 19, 1); box('gAmber', 46, 2.4, 1, x + 110, 206, HZ + 21); beacon(x + 130, 194, HZ + 24, sr() < 0.5 ? '#59ff9a' : '#ffb24a', 6, sr() < 0.5 ? 0 : 2, sr(), 0.3); }
      box('gBlue', 100, 2, 2, x + 110, 248, HZ + 26);
      // deep rib between bays
      ibeam('plate', V(x, -300, HZ + 30), V(x, 1220, HZ + 30), 60, 26, V(0, 0, 1));
      for (let y = -200; y < 1200; y += 160) bolt(V(x, y, HZ + 62), V(0, 0, 1), 2);
    }
    ibeam('plate', V(xb, -300, HZ + 30), V(xb, 1220, HZ + 30), 60, 26, V(0, 0, 1));
    box('haz', xb - xa, 16, 1, (xa + xb) / 2, -20, HZ + 22, 0, 0, 0, [Math.round((xb - xa) / 28), 1]);
    // ceiling header beam with rib knees
    cbox('blue', xb - xa + 60, 70, 90, (xa + xb) / 2, 1250, HZ + 20, 4);
  }
  hullWall(-930, -50);
  hullWall(2050, 2930);
  TOR.dispose(); bayGeo.dispose();

  flush(group);

  // ================================================================== the ring station (upper left), slowly turning
  const ring = new T.Group();
  {
    const tor = new T.TorusGeometry(2600, 170, 16, 128);
    const g0 = tor.toNonIndexed(); tor.dispose(); worldUV(g0, 900, 900);
    ring.add(new T.Mesh(g0, MAT.plate));
    const band = new T.Mesh(new T.TorusGeometry(2600, 174, 6, 128, Math.PI * 2), new T.MeshStandardMaterial({ color: col('#20252e'), roughness: 0.4, metalness: 0.6, emissive: col('#ffffff'), emissiveMap: (() => { const t = WIN.clone(); t.repeat.set(90, 1); t.wrapS = T.RepeatWrapping; t.needsUpdate = true; owned.push(t); return t; })(), emissiveIntensity: 1.1 }));
    band.scale.set(1, 1, 0.35); ring.add(band);
    const sp = []; for (let k = 0; k < 4; k++) { const g = new T.BoxGeometry(90, 2600 * 2, 90).toNonIndexed(); g.rotateZ(k * Math.PI / 4); sp.push(g); }
    const hub = new T.CylinderGeometry(380, 380, 700, 32).toNonIndexed(); hub.rotateX(Math.PI / 2); sp.push(hub);
    const spg = T.mergeGeometries(sp); sp.forEach(g => g.dispose()); worldUV(spg, 520, 520);
    ring.add(new T.Mesh(spg, MAT.blue));
  }
  ring.position.set(-4600, 2100, -15500); ring.rotation.set(1.2, 0.42, 0);
  group.add(ring); hideInReflection.push(ring);

  // ================================================================== a passing transport (crosses every ~45 s)
  const ship = new T.Group();
  {
    cbox('blue', 520, 80, 120, 0, 0, 0, 8);
    cbox('plate', 300, 50, 160, 60, -40, 0, 6);
    put('plate', CYL8, -330, 0, 0, 0, 0, Math.PI / 2, 48, 150, 64);
    cbox('plate', 160, 12, 520, 120, -10, 0, 3);
    cbox('paintY', 120, 82, 122, -120, 0, 0, 4);
    for (const s of [-1, 1]) put('black', CYLG, 290, -10, s * 40, 0, 0, Math.PI / 2, 30, 60, 30);
    flush(ship, false);
    const eng = new T.Points(new T.BufferGeometry(), pointMat);
    const ep = [[320, -10, 40, '#7fc4ff', 120, 0], [320, -10, -40, '#7fc4ff', 120, 0], [120, -10, 260, '#3bff7a', 50, 1], [120, -10, -260, '#ff3b2f', 50, 1], [-200, 45, 0, '#ffffff', 40, 1]];
    eng.geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(ep.flatMap(e => e.slice(0, 3))), 3));
    eng.geometry.setAttribute('size', new T.BufferAttribute(new Float32Array(ep.map(e => e[4])), 1));
    eng.geometry.setAttribute('tint', new T.BufferAttribute(new Float32Array(ep.flatMap(e => { const c = col(e[3]).multiplyScalar(1.3); return [c.r, c.g, c.b]; })), 3));
    eng.geometry.setAttribute('blink', new T.BufferAttribute(new Float32Array(ep.flatMap((e, i) => [e[5], i * 0.27, 0.8])), 3));
    eng.frustumCulled = false; ship.add(eng);
  }
  ship.scale.setScalar(1.6);
  group.add(ship); hideInReflection.push(ship);

  // ================================================================== the crane's ladle: hangs from the trolley, sways a little, molten charge
  const ladle = new T.Group();
  const LPY = TY - 41, RIM = -66, LR = 52, LH = 66; // pivot under the hoist drum; rim and body in local units
  {
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) tube('steel', V(a * 30, 0, b * 10), V(a * 8, -16, b * 4), 1.3, 6);
    cbox('paintY', 34, 20, 22, 0, -22, 0, 3);
    put('black', CYLG, 0, -19, 0, Math.PI / 2, 0, 0, 11, 24, 11);
    box('haz', 34, 4, 0.6, 0, -29, 11.4, 0, 0, 0, [3, 1]);
    put('steel', CYL8, 0, -35, 0, 0, 0, 0, 3.5, 8, 3.5);
    { const hk = new T.TorusGeometry(9, 2.6, 6, 14, Math.PI * 1.5); put('steel', hk, 0, -44, 0, 0, 0, Math.PI * 0.75); hk.dispose(); }
    // bail: cross bar and straps down to the trunnions
    cbox('paintW', 2 * LR + 34, 10, 14, 0, -52, 0, 2);
    for (const s of [-1, 1]) { cbox('paintW', 12, -52 - (RIM - 24) + 6, 14, s * (LR + 11), (-52 + RIM - 24) / 2, 0, 2); put('steel', CYLG, s * (LR + 6), RIM - 24, 0, 0, 0, Math.PI / 2, 9, 20, 9); bolt(V(s * (LR + 17.5), RIM - 24, 0), V(s, 0, 0), 3); }
    // body: lathe shell with reinforcing bands, a pouring lip, a slag-crusted rim
    const prof = [[0, RIM - LH], [LR - 14, RIM - LH], [LR - 4, RIM - LH + 8], [LR, RIM - LH + 26], [LR + 3, RIM - 6], [LR + 7, RIM - 2], [LR + 7, RIM + 2], [LR - 2, RIM + 2], [LR - 4, RIM - 10]].map(([r, y]) => new T.Vector2(r, y));
    const lg = new T.LatheGeometry(prof, 28); put('plate', lg, 0, 0, 0); lg.dispose();
    for (const y of [RIM - 18, RIM - 46]) tube('black', V(0, y - 3, 0), V(0, y + 3, 0), LR + 2.6, 28);
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; box('steel', 3, LH - 30, 3, Math.cos(a) * (LR + 1.5), RIM - LH / 2 - 6, Math.sin(a) * (LR + 1.5), 0, -a, 0); }
    cbox('plate', 26, 12, 30, LR - 2, RIM - 2, 20, 2, 0, -0.5, 0.25);
    box('gForge', 14, 1.6, 18, LR + 2, RIM + 3.2, 22, 0, -0.5, 0.25);
    for (const [ang, len] of [[0.35, 16], [0.55, 9], [0.8, 12], [-0.2, 6]]) box('gForge', 2.2, len, 2.2, Math.sin(ang) * (LR + 7.6), RIM - 2 - len / 2, Math.cos(ang) * (LR + 7.6), 0, ang, 0);
    tube('gForge', V(0, RIM + 1.4, 0), V(0, RIM + 2.6, 0), LR + 1, 28);
    flush(ladle, false);
  }
  const moltenMat = new T.ShaderMaterial({
    uniforms: { time: { value: 0 } }, fog: false, toneMapped: false,
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float time; varying vec2 vP;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
      void main(){ vec2 p = vP * 0.09;
        float a = n2(p + vec2(time * 0.21, time * 0.13)) * 0.6 + n2(p * 2.3 - vec2(time * 0.17, -time * 0.11)) * 0.4;
        float crust = smoothstep(0.52, 0.72, n2(p * 1.4 + vec2(-time * 0.05, time * 0.04)) * 0.7 + a * 0.3);
        vec3 hot = mix(vec3(1.0, 0.32, 0.05), vec3(1.9, 1.05, 0.42), smoothstep(0.35, 0.75, a));
        float edge = smoothstep(${(LR - 10).toFixed(1)}, ${(LR - 3).toFixed(1)}, length(vP));
        vec3 c = mix(hot, vec3(0.16, 0.05, 0.02), crust * 0.85 + edge * 0.6);
        gl_FragColor = vec4(c * 1.4, 1.0); }`,
  });
  { const mg = new T.CircleGeometry(LR - 2, 28); mg.rotateX(-Math.PI / 2); const m = new T.Mesh(mg, moltenMat); m.position.y = RIM - 7; ladle.add(m); }
  ladle.position.set(TX, LPY, GZ); group.add(ladle); hideInReflection.push(ladle);
  const LADLE_TOP = V(TX, LPY + RIM - 6, GZ);
  beacon(LADLE_TOP.x, LADLE_TOP.y + 4, LADLE_TOP.z + 6, '#ff7a2a', 80, 2, 0.1, 0.11);
  beacon(LADLE_TOP.x + LR, LADLE_TOP.y + 4, LADLE_TOP.z + 26, '#ffb060', 40, 2, 0.6, 0.27);
  // rising embers over the charge (one Points draw, animated in the shader)
  const embers = (() => {
    const n = 48, pos = new Float32Array(n * 3), sd = new Float32Array(n);
    for (let i = 0; i < n; i++) { const a = sr() * 6.283, r = Math.sqrt(sr()) * (LR - 8); pos.set([LADLE_TOP.x + Math.cos(a) * r, LADLE_TOP.y, LADLE_TOP.z + Math.sin(a) * r], i * 3); sd[i] = sr(); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('sd', new T.BufferAttribute(sd, 1));
    const m = new T.ShaderMaterial({
      uniforms: { time: { value: 0 }, scale: { value: 800 } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false, toneMapped: false,
      vertexShader: `attribute float sd; uniform float time; uniform float scale; varying float vA;
        void main(){ float t = fract(time * (0.18 + sd * 0.22) + sd * 7.0);
          vec3 p = position + vec3(sin(sd * 40.0 + t * 5.0) * 14.0 * t, t * (150.0 + sd * 120.0), cos(sd * 23.0 + t * 4.0) * 10.0 * t);
          vec4 mv = modelViewMatrix * vec4(p, 1.0); vA = smoothstep(0.0, 0.06, t) * (1.0 - t) * (1.0 - t);
          gl_PointSize = max(3.2 * scale / -mv.z, 1.2); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 6.0) * vA; gl_FragColor = vec4(vec3(1.0, 0.55, 0.18) * a * 1.6, 1.0); }`,
    });
    const p = new T.Points(g, m); p.frustumCulled = false; return p;
  })();
  group.add(embers); hideInReflection.push(embers);
  // one small warm light at the ladle: it reaches the girder, trolley and legs but stops well short of the fighters
  const ladleLight = new T.PointLight(col('#ff7a30'), 0, 720, 2); ladleLight.position.set(TX, LADLE_TOP.y - 10, GZ + 110); group.add(ladleLight);

  // ================================================================== glTF props (Poly Haven, CC0): pipe fittings, wall power boxes
  // pieces are merged per material after loading; positions in world units (1 unit = 1 cm)
  const gltfReady = (() => {
    if (!T.GLTFLoader) return Promise.resolve();
    const gl = new T.GLTFLoader(); if (T.MeshoptDecoder && gl.setMeshoptDecoder) gl.setMeshoptDecoder(T.MeshoptDecoder);
    const load = (f) => new Promise((res) => gl.load(ASSET(f), res, undefined, () => res(null)));
    const place = (gltf, items) => {
      if (!gltf || !alive) return;
      gltf.scene.updateMatrixWorld(true);
      const src = {}; gltf.scene.traverse((o) => { if (o.isMesh) src[o.name] = o; });
      const byMat = new Map();
      for (const [names, x, y, z, ry, s] of items) {
        // pieces are laid out side by side in the source file: re-centre each assembly on its footprint
        const os = names.map(n => src[n]).filter(Boolean); if (!os.length) continue;
        const bb = new T.Box3(); os.forEach(o => { o.geometry.computeBoundingBox(); bb.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); });
        const c = bb.getCenter(V());
        const xf = new T.Matrix4().compose(V(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(0, ry, 0)), V(s, s, s)).multiply(new T.Matrix4().makeTranslation(-c.x, -bb.min.y, -c.z));
        for (const o of os) {
          const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); g.applyMatrix4(xf);
          for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(a)) g.deleteAttribute(a);
          const h = g.index ? g.toNonIndexed() : g; if (h !== g) g.dispose();
          if (!byMat.has(o.material)) byMat.set(o.material, []); byMat.get(o.material).push(h);
        }
      }
      for (const [m, list] of byMat) {
        const g = T.mergeGeometries(list); list.forEach(x => x.dispose());
        m.envMapIntensity = 0.9;
        const mesh = new T.Mesh(g, m); mesh.matrixAutoUpdate = false; mesh.receiveShadow = true; group.add(mesh);
      }
      gltf.scene.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    };
    const P = 'modular_industrial_pipes_01_';
    return Promise.all([load('pipes.glb'), load('powerbox.glb')]).then(([pipes, pbox]) => {
      // flanged standpipes and valve assemblies on the catwalks and beside the vessels
      place(pipes, [
        [[P + 'pipe02'], -1020, 30, -1200, 0, 120], [[P + 'pipe02'], 160, 30, -1200, 0, 120], [[P + 'pipe08'], -700, 30, -1215, 0.6, 130],
        [[P + 'pipe02'], 1830, 30, -1200, 0, 120], [[P + 'pipe08'], 2300, 30, -1215, -0.5, 130], [[P + 'pipe03'], 2950, 30, -1205, 0, 120],
        [[P + 'pipe06'], -230, -120, -1560, 0, 150], [[P + 'pipe07'], 2250, -120, -1560, Math.PI, 150], [[P + 'pipe05'], 540, -40, -1600, 0, 140], [[P + 'pipe04'], 1500, -40, -1600, Math.PI, 140],
      ]);
      // electrical cabinets on the deck-end consoles and on the tower cladding
      const PB = ['power_box_01_box', 'power_box_01_door'];
      place(pbox, [[PB, -470 - 40, 4, -324, 0, 100], [PB, 2470 + 40, 4, -324, 0, 100], [PB, -1200, 120, -2016, 0, 150], [PB, 3200, 120, -2016, 0, 150]]);
    });
  })();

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
  group.add(dust); hideInReflection.push(dust, pring);

  // ================================================================== lights
  const hemi = new T.HemisphereLight(col('#3a4a6a'), col('#24272e'), 0.55); group.add(hemi);
  const key = new T.DirectionalLight(col('#fff1df'), 3.4);
  key.castShadow = true; setShadow(key); key.shadow.bias = -0.0003; key.shadow.radius = 2.5;
  group.add(key); group.add(key.target);
  const front = new T.DirectionalLight(col('#b9d3ff'), 0.55); group.add(front); group.add(front.target);
  const rimPlanet = new T.DirectionalLight(col('#5f9dff'), 1.5); rimPlanet.position.set(0, -300, -1000); group.add(rimPlanet); group.add(rimPlanet.target);
  const rimWarm = new T.DirectionalLight(col('#ffb070'), 0.55); rimWarm.position.set(-900, 500, -700); group.add(rimWarm); group.add(rimWarm.target);
  const rims = [rimPlanet, rimWarm];
  // set lights for the machinery beyond the rail: forge glow from the two big smelters and one cool bay light from
  // above. Their ranges end well short of the fight plane, so the fighters are lit by the pipeline's rig only.
  // one forge light serves both smelters: it sits by the one on the camera's side and fades out mid-stage
  const forgeLight = new T.PointLight(col('#ff7a30'), 0, 1300, 2); forgeLight.position.set(-420, 120, -1500); group.add(forgeLight);
  const bay = new T.SpotLight(col('#cfe0ff'), 8e6, 3600, 0.95, 0.7, 2); bay.position.set(XC, 1400, -700); bay.target.position.set(XC, -150, -1800); group.add(bay); group.add(bay.target);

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
    const pm = new T.MeshBasicMaterial({ color: col('#5a616e').multiplyScalar(0.5) });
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
    planet.rotation.y = 2.2 + sec * 0.0016; clouds.rotation.y = planet.rotation.y;
    planetU.cloudShift.value = sec * 0.00022;
    ring.rotation.z = sec * 0.012;
    // presses: slow stroke, a short pause at the bottom
    { const side = cx < XC ? -1 : 1, f = Math.min(1, Math.max(0, (Math.abs(cx - XC) - 150) / 300));
      forgeLight.position.x = side < 0 ? -420 : 2440; forgeLight.intensity = 9e5 * f * f * (0.85 + 0.15 * Math.sin(sec * 3.1) * Math.sin(sec * 7.3)); }
    moltenMat.uniforms.time.value = sec; embers.material.uniforms.time.value = sec; embers.material.uniforms.scale.value = sc;
    ladle.rotation.z = Math.sin(sec * 0.61) * 0.012; ladle.rotation.x = Math.sin(sec * 0.43 + 1.0) * 0.008;
    ladleLight.intensity = 0.9e5 * (0.88 + 0.12 * Math.sin(sec * 2.3) * Math.sin(sec * 5.9));
    for (const p of presses) { const k = (sec / 7 + p.phase) % 1; const s = k < 0.45 ? k / 0.45 : k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45; p.ram.position.y = p.y - 150 * (s * s * (3 - 2 * s)); }
    const per = 46, k = (sec % per) / per;
    ship.visible = k < 0.62;
    const u = k / 0.62;
    ship.position.set(14000 - u * 26000, 1700 + Math.sin(u * 3) * 120, -9500 + u * 1200);
    ship.rotation.set(0.05, -0.12, Math.sin(u * 3) * 0.04);
  }
  tick(XC, 0);

  function setReflectorScale(s) {
    const rt = mirror.getRenderTarget(); const w = Math.max(128, Math.round(960 * s)), h = Math.max(64, Math.round(480 * s));
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
  }

  function dispose() {
    alive = false;
    const maps = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];
    group.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { maps.forEach(k => m[k] && m[k].dispose()); m.dispose(); }); });
    Object.values(MAT).forEach(m => m.dispose()); floorMat.dispose();
    if (mirror.dispose) mirror.dispose();
    owned.forEach(t => t.dispose());
    envScene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    BASE.forEach(g => g.dispose()); chamCache.forEach(g => g.dispose());
  }

  const ready = Promise.all([...pending, gltfReady]).then(() => true);
  return {
    group, key, front, rims, fog, planet, ring, envScene, tick, dispose, setReflectorScale, ready,
    exposure: 1.0,
    envIntensity: 0.9,
    bloom: { strength: 0.36, radius: 0.42, threshold: 1.05 },
  };
}
