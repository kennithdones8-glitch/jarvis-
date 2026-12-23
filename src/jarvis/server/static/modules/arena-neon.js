// Paragon Clash: "Neon Harbor" arena. A rainy night rooftop above a dense harbour city.
// Everything is procedural (canvas textures, geometry, shaders). Standalone module:
//   build(ctx) -> { group, key, front, rims, fog, exposure, bloom, envScene, envIntensity, tick(cx, t), dispose() }
// ctx = { T, R, A, canvasTex, col, V, rnd, mesh, setShadow, GLOW_TEX? }

export function build(ctx) {
  const { T, R, A, canvasTex, col, rnd, mesh, setShadow } = ctx;
  const STAGE_W = A.STAGE_W || 2000;
  const group = new T.Group(); group.name = 'arena-neon';
  const owned = { geo: new Set(), mat: new Set(), tex: new Set(), rt: [] };
  const own = (o) => { o.traverse(m => { if (m.geometry) owned.geo.add(m.geometry); if (m.material) [].concat(m.material).forEach(x => { owned.mat.add(x); for (const k in x) if (x[k] && x[k].isTexture) owned.tex.add(x[k]); if (x.uniforms) for (const u of Object.values(x.uniforms)) if (u.value && u.value.isTexture) owned.tex.add(u.value); }); }); return o; };
  const add = (o, parent = group) => { parent.add(o); return o; };
  // seeded random so the city is the same every match
  let seed = 7331;
  const sr = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const sR = (a, b) => a + sr() * (b - a);
  const tex = (w, h, draw, srgb = true) => { const t = canvasTex(w, h, draw, srgb); owned.tex.add(t); return t; };
  const BOXG = new T.BoxGeometry(1, 1, 1);

  // palette
  const NEON_M = '#ff2f8a', NEON_C = '#27e3ff', NEON_A = '#ffae3a', NEON_V = '#9b5cff';
  const FOG_C = col('#121729');
  const fog = new T.FogExp2(FOG_C.getHex(), 0.000068);

  // ---------------------------------------------------------------- shared shader bits
  const HASH = `
    float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float h11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }`;
  const fogU = () => T.UniformsUtils.clone(T.UniformsLib.fog);

  // ---------------------------------------------------------------- sky
  const skyTex = tex(2048, 1024, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#020309'); g.addColorStop(0.28, '#050812'); g.addColorStop(0.42, '#0b1222'); g.addColorStop(0.49, '#18203a');
    g.addColorStop(0.515, '#221f38'); g.addColorStop(0.56, '#12162a'); g.addColorStop(1, '#04050a');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    // low cloud deck lit from below by the city (warm sodium + a hint of magenta)
    c.filter = 'blur(22px)';
    for (let i = 0; i < 520; i++) {
      const y = h * (0.1 + Math.pow(sr(), 0.7) * 0.4), k = (y / h - 0.1) / 0.4;
      const warm = sr() < 0.25, pink = sr() < 0.3;
      c.fillStyle = warm ? `hsla(${sR(18, 30)},${sR(15, 30)}%,${4 + k * 11}%,${sR(0.12, 0.3)})` : pink ? `hsla(${sR(295, 325)},${sR(20, 35)}%,${4 + k * 12}%,${sR(0.12, 0.3)})` : `hsla(${sR(215, 235)},${sR(15, 30)}%,${4 + k * 14}%,${sR(0.15, 0.4)})`;
      c.beginPath(); c.ellipse(sR(0, w), y, sR(90, 420), sR(16, 60) * (0.4 + k), 0, 0, 7); c.fill();
    }
    c.filter = 'blur(40px)';
    for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(2,3,8,${sR(0.2, 0.5)})`; c.beginPath(); c.ellipse(sR(0, w), sR(0, h * 0.3), sR(200, 600), sR(40, 120), 0, 0, 7); c.fill(); }
    c.filter = 'none';
  });
  const sky = add(new T.Mesh(new T.SphereGeometry(42000, 48, 24), new T.MeshBasicMaterial({ map: skyTex, side: T.BackSide, fog: false, depthWrite: false })));
  sky.renderOrder = -10;

  // ---------------------------------------------------------------- instanced city (window shader)
  const cityMat = new T.ShaderMaterial({
    fog: true,
    uniforms: Object.assign(fogU(), { uTime: { value: 0 }, uGlow: { value: col('#231d2c') } }),
    vertexShader: `
      attribute vec3 aInfo; varying vec3 vW; varying vec3 vN; varying vec3 vInfo;
      #include <fog_pars_vertex>
      void main(){
        mat4 m = modelMatrix * instanceMatrix;
        vec4 w = m * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(m) * normal); vInfo = aInfo;
        vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uGlow; varying vec3 vW; varying vec3 vN; varying vec3 vInfo;
      #include <fog_pars_fragment>
      ${HASH}
      void main(){
        vec3 n = normalize(vN); float sd = vInfo.x, litR = vInfo.y, style = vInfo.z;
        vec3 base = mix(vec3(.018,.021,.03), vec3(.03,.028,.03), h11(sd*7.));
        // street glow from below and cool sky from above
        float up = clamp((vW.y + 2600.) / 3600., 0., 1.);
        vec3 c = base * (0.55 + 0.6 * up) + uGlow * (1. - up) * 0.35;
        if (n.y > .5) { gl_FragColor = vec4(base * .6, 1.);
        } else {
          vec2 uv = vec2(abs(n.x) > .5 ? vW.z : vW.x, vW.y);
          vec2 cs = style < .5 ? vec2(mix(40., 56., h11(sd*3.)), mix(74., 92., h11(sd*5.))) : style < 1.5 ? vec2(mix(90., 130., h11(sd*3.)), mix(70., 84., h11(sd*5.))) : vec2(36., 50.);
          vec2 q = uv / cs; vec2 cell = floor(q); vec2 f = fract(q);
          vec2 fw = fwidth(q);
          float ins = style < 1.5 ? smoothstep(.16, .16 + fw.x * 1.5, f.x) * smoothstep(.84, .84 - fw.x * 1.5, f.x) * smoothstep(.28, .28 + fw.y * 1.5, f.y) * smoothstep(.86, .86 - fw.y * 1.5, f.y)
                                  : smoothstep(.06, .1, f.x) * smoothstep(.94, .9, f.x) * smoothstep(.2, .3, f.y) * smoothstep(.9, .8, f.y);
          float r = h21(cell + sd * 91.7), fl = h21(vec2(cell.y * 1.7, sd * 13.1)), side = h21(vec2(floor(cell.x / 6.), sd + cell.y * .01));
          float lit = step(r, litR) * step(.18, fl) * step(.12, side);
          float hue = h21(cell * 1.3 + sd);
          vec3 wc = style > 1.5 ? vec3(.55, .75, 1.) : hue < .62 ? vec3(1., .58, .26) : hue < .86 ? vec3(.62, .8, 1.) : vec3(.85, 1., .86);
          float inten = mix(.3, 1., h21(cell + 3.3 + sd)) * mix(.65, 1.15, f.y);
          float cur = h21(cell * .7 + 9.1 + sd); if (cur < .3) { wc = mix(wc, vec3(1., .4, .2), .5); inten *= .45 + .4 * smoothstep(.2, .8, f.x); }
          if (style > .5 && style < 1.5) inten *= .25 + .75 * smoothstep(.0, .04, abs(f.x - .5));
          // the odd TV flicker
          if (hue > .985) inten *= .6 + .4 * sin(uTime * (6. + 10. * r) + r * 50.);
          float far = clamp(max(fw.x, fw.y) * 2.5 - .3, 0., 1.);  // windows below a pixel fade to an average
          float e = mix(ins * lit * inten, litR * .45 * .55, far);
          vec3 em = wc * e * (style > 1.5 ? .38 : .46);
          // dark glass reflects a little sky in unlit windows
          c += ins * (1. - lit) * vec3(.02, .025, .04) * (1. - far);
          // horizontal floor slabs
          c *= 1. - .35 * smoothstep(.0, .06, f.y) * smoothstep(.2, .1, f.y) * (1. - far);
          // a lit crown on a few towers
          float crown = step(.82, h11(sd * 19.)) * smoothstep(60., 0., abs(vW.y - vInfo.x * 0. - (floor(vW.y / 4000.) * 4000.)));
          gl_FragColor = vec4(c + em, 1.);
        }
        #include <fog_fragment>
      }`,
  });
  owned.mat.add(cityMat);
  function cityInstances(list) {
    const m = new T.InstancedMesh(BOXG, cityMat, list.length);
    const info = new Float32Array(list.length * 3), M4 = new T.Matrix4();
    list.forEach((b, i) => {
      M4.makeScale(b.w, b.top - b.base, b.d); M4.setPosition(b.x, (b.top + b.base) / 2, b.z); m.setMatrixAt(i, M4);
      info.set([b.seed ?? sr(), b.lit ?? sR(0.18, 0.5), b.style ?? (sr() < 0.6 ? 0 : sr() < 0.7 ? 1 : 2)], i * 3);
    });
    m.geometry = BOXG.clone(); m.geometry.setAttribute('aInfo', new T.InstancedBufferAttribute(info, 3));
    m.frustumCulled = false; owned.geo.add(m.geometry);
    return add(m);
  }
  const blocks = [];
  // near neighbours behind the fight (tops visible above the parapet), clustered left and right to leave a harbour view
  const near = [
    [-2300, -2900, 900, 800, 1500], [-1250, -2600, 700, 700, 560], [-520, -3300, 800, 900, 1150], [2450, -2500, 760, 700, 820],
    [3300, -3000, 900, 900, 1900], [4300, -2800, 900, 800, 700], [-3400, -3400, 1000, 900, 2300], [5200, -3300, 900, 900, 1400],
    [600, -4200, 700, 700, 160], [1500, -4600, 800, 800, 300], [1050, -3600, 500, 500, -120],
  ];
  for (const [x, z, w, d, top] of near) blocks.push({ x, z, w, d, top, base: -6000, lit: sR(0.3, 0.55) });
  // dense far city sloping down to the waterfront
  for (let i = 0; i < 230; i++) {
    const z = -5000 - Math.pow(sr(), 0.9) * 7000, x = sR(-9000, 11000), w = sR(350, 1000), d = sR(350, 900);
    const tall = sr() < 0.1, top = tall ? sR(600, 2600) : sR(-1300, 250) - (z + 5000) * -0.03;
    blocks.push({ x, z, w, d, top, base: -6000 });
  }
  // a few skyscrapers framing the view
  for (const [x, z, w, top] of [[-4200, -9000, 1100, 4200], [5600, -10000, 1300, 3600], [-1800, -12500, 900, 3000], [7800, -7000, 1000, 2800], [3000, -15000, 900, 2400]]) blocks.push({ x, z, w, d: w, top, base: -6000, style: 2, lit: 0.55 });
  cityInstances(blocks);

  // rooftop clutter on the city: water tanks + boxes (instanced, standard material so neon/fog reads)
  const clutterM = new T.MeshStandardMaterial({ color: col('#1b1d22'), roughness: 0.8, metalness: 0.2 });
  owned.mat.add(clutterM);
  {
    const tanks = [], boxes = [];
    blocks.forEach((b) => { if (b.z > -9000 && b.top > -500 && sr() < 0.55) { const n = 1 + Math.floor(sr() * 2); for (let k = 0; k < n; k++) { const tx = b.x + sR(-0.35, 0.35) * b.w, tz = b.z + sR(-0.3, 0.3) * b.d; if (sr() < 0.5) tanks.push([tx, b.top, tz, sR(50, 90)]); else boxes.push([tx, b.top, tz, sR(80, 220), sR(40, 110), sR(80, 200)]); } } });
    const tg = new T.CylinderGeometry(1, 1, 1, 12); owned.geo.add(tg);
    const tm = new T.InstancedMesh(tg, clutterM, tanks.length), bm = new T.InstancedMesh(BOXG, clutterM, boxes.length), M4 = new T.Matrix4();
    tanks.forEach(([x, y, z, r], i) => { M4.makeScale(r, r * 1.6, r); M4.setPosition(x, y + r * 0.8 + r * 0.9, z); tm.setMatrixAt(i, M4); });
    boxes.forEach(([x, y, z, w, h, d], i) => { M4.makeScale(w, h, d); M4.setPosition(x, y + h / 2, z); bm.setMatrixAt(i, M4); });
    add(tm); add(bm);
  }

  // ---------------------------------------------------------------- point lights in the distance (one draw call)
  const PTS = { p: [], c: [], s: [], b: [] };
  const pt = (x, y, z, c, s, blink = 0) => { PTS.p.push(x, y, z); const k = col(c); PTS.c.push(k.r, k.g, k.b); PTS.s.push(s); PTS.b.push(blink); };
  // aviation blinkers on tall blocks
  blocks.forEach(b => { if (b.top > 900) pt(b.x, b.top + 30, b.z, '#ff2a1a', 70, sR(0.6, 1)); });
  // harbour: cranes, ships, bridge, far shore
  const darkM = new T.MeshBasicMaterial({ color: col('#07080c'), fog: true }); owned.mat.add(darkM);
  const craneGeos = [];
  function crane(x, z, s, ry) {
    const parts = [];
    const bx = (w, h, d, px, py, pz, rz = 0) => { const g = new T.BoxGeometry(w, h, d); if (rz) g.rotateZ(rz); g.translate(px, py, pz); parts.push(g); };
    const H = 1900;
    for (const lx of [-260, 260]) for (const lz of [-200, 200]) bx(40, H, 40, lx, H / 2, lz);
    bx(600, 40, 40, 0, H * 0.45, -200); bx(600, 40, 40, 0, H * 0.45, 200); bx(40, 40, 440, -260, H * 0.45, 0); bx(40, 40, 440, 260, H * 0.45, 0);
    bx(2600, 70, 300, 500, H, 0); // boom + backreach
    bx(60, 700, 60, -80, H + 350, 0); bx(60, 700, 60, 80, H + 350, 0);
    bx(1500, 12, 12, 900, H + 350, 0, -0.42); bx(900, 12, 12, -500, H + 330, 0, 0.62);
    bx(160, 140, 160, -60, H - 110, 0);
    const g = ctx.mergeGeometries ? null : null;
    const m = new T.Matrix4().compose(new T.Vector3(x, -1700, z), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), ry), new T.Vector3(s, s, s));
    parts.forEach(p => { p.applyMatrix4(m); craneGeos.push(p); });
    const top = (lx, ly) => new T.Vector3(lx, ly, 0).applyMatrix4(m);
    let v = top(0, H + 720); pt(v.x, v.y, v.z, '#ff2a1a', 90, sR(0.5, 0.9));
    v = top(1780, H + 40); pt(v.x, v.y, v.z, '#ff3a20', 60, 0);
    for (let k = -700; k < 1800; k += 200) { v = top(k, H - 40); pt(v.x, v.y, v.z, '#ffc27a', 60, 0); }
    v = top(-60, H - 110); pt(v.x, v.y, v.z, '#ffe2b0', 60, 0);
  }
  crane(-2600, -12500, 1.5, 0.35); crane(-200, -13200, 1.35, 0.2); crane(1900, -12800, 1.55, -0.1); crane(4200, -13600, 1.3, 0.3); crane(6600, -12400, 1.5, -0.25);
  // ship hulls + deck lights
  function ship(x, z, len, s) {
    const g1 = new T.BoxGeometry(len, 260, 300); g1.translate(x, -1500 + 100, z); craneGeos.push(g1);
    const g2 = new T.BoxGeometry(220, 380, 260); g2.translate(x - len * 0.4, -1500 + 420, z); craneGeos.push(g2);
    for (let k = 0; k < len / 120; k++) { const sx = x - len * 0.45 + k * 120 + sR(-20, 20); if (sr() < 0.7) pt(sx, -1500 + 240 + sR(0, 40), z + 150, sr() < 0.8 ? '#ffcf8a' : '#d8ecff', 30 * s, 0); }
    for (let k = 0; k < 6; k++) pt(x - len * 0.4 + sR(-90, 90), -1500 + 300 + k * 50, z + 135, '#ffe0b0', 26 * s, 0);
    pt(x + len / 2, -1500 + 300, z, '#3dff6a', 50 * s, 0); pt(x - len / 2, -1500 + 650, z, '#ffffff', 50 * s, 0);
  }
  ship(-1200, -16500, 2600, 1); ship(4800, -19500, 3200, 1.1); ship(-6800, -21000, 2200, 1.2);
  // suspension bridge strung with lights
  {
    const zb = -25000, y0 = -1300, xa = -14000, xb = 9000, towers = [-8000, 3000];
    for (const tx of towers) { const g = new T.BoxGeometry(260, 3400, 260); g.translate(tx, y0 + 1700, zb); craneGeos.push(g); pt(tx, y0 + 3450, zb, '#ff2a1a', 150, 0.7); }
    const deck = new T.BoxGeometry(xb - xa, 80, 300); deck.translate((xa + xb) / 2, y0 + 400, zb); craneGeos.push(deck);
    for (let x = xa; x < xb; x += 120) pt(x, y0 + 450, zb + 160, '#ffcf8a', 55, 0);
    const span = (a, b, sag) => { for (let k = 0; k <= 40; k++) { const t = k / 40, x = a + (b - a) * t, y = y0 + 3350 - sag * 4 * t * (1 - t); pt(x, y, zb, '#e8f3ff', 60, 0); } };
    span(towers[0], towers[1], 2700); span(xa, towers[0], 1100); span(towers[1], xb, 1100);
  }
  // far shore: a shimmering ribbon of lights
  for (let i = 0; i < 900; i++) { const x = sR(-26000, 26000), z = sR(-31000, -34000), y = -1400 + Math.pow(sr(), 3) * 1600; pt(x, y, z, sr() < 0.75 ? '#ffc988' : sr() < 0.5 ? '#bfe1ff' : '#ff7ab8', sR(50, 90), 0); }
  // distant street lights between the far blocks
  for (let i = 0; i < 260; i++) pt(sR(-9000, 11000), sR(-900, -300), sR(-5000, -11000), '#ffb25a', sR(22, 40), 0);
  {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(PTS.p, 3)); g.setAttribute('color', new T.Float32BufferAttribute(PTS.c, 3));
    g.setAttribute('aSize', new T.Float32BufferAttribute(PTS.s, 1)); g.setAttribute('aBlink', new T.Float32BufferAttribute(PTS.b, 1));
    var ptsMat = new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 1500 }, uDen: { value: fog.density } },
      vertexShader: `attribute vec3 color; attribute float aSize; attribute float aBlink; uniform float uTime; uniform float uScale; uniform float uDen; varying vec3 vC;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv;
          float d = -mv.z; float f = 1. - exp(-uDen * uDen * d * d * .55);
          float b = aBlink > 0. ? smoothstep(.35, .5, fract(uTime * .5 * aBlink + position.x * .013)) * smoothstep(1., .85, fract(uTime * .5 * aBlink + position.x * .013)) : 1.;
          float px = aSize * uScale / d; gl_PointSize = clamp(px, 1.6, 40.);
          vC = color * b * (1. - .8 * f) * min(1., px / 1.6) * 1.4; }`,
      fragmentShader: `varying vec3 vC; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = exp(-d * d * 4.5); gl_FragColor = vec4(vC * a, 1.); }`,
    });
    const P = add(new T.Points(g, ptsMat)); P.frustumCulled = false; owned.geo.add(g); owned.mat.add(ptsMat);
  }
  {
    const g = ctx.mergeGeometries ? ctx.mergeGeometries(craneGeos) : (T.mergeGeometries ? T.mergeGeometries(craneGeos) : null);
    if (g) { add(new T.Mesh(g, darkM)); owned.geo.add(g); } else craneGeos.forEach(p => add(new T.Mesh(p, darkM)));
  }
  // harbour water: very dark, with vertical light streaks under ships and shore (the classic long reflections)
  {
    const water = add(new T.Mesh(new T.PlaneGeometry(80000, 26000), new T.MeshBasicMaterial({ color: col('#05060b'), fog: true })));
    water.rotation.x = -Math.PI / 2; water.position.set(0, -1500, -12000 - 13000);
    const streakT = tex(64, 256, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; for (let y = 0; y < h; y += 6) { const ww = w * (0.3 + 0.7 * Math.random()); c.globalAlpha = 0.4 + 0.6 * Math.random(); c.fillRect((w - ww) / 2 + rnd(-6, 6), y, ww, 3); } });
    const sm = new T.MeshBasicMaterial({ map: streakT, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false });
    owned.mat.add(sm);
    const streaks = [];
    for (let i = 0; i < 70; i++) { const x = sR(-24000, 24000), z = sR(-29000, -31000); streaks.push([x, z, sR(200, 600), sR(900, 1800), sr() < 0.7 ? '#ffb46a' : '#9fd0ff', 0.10]); }
    for (const [x, z] of [[-1200, -16300], [4800, -19300], [-6800, -20800]]) streaks.push([x, z, 2200, 900, '#ffc27a', 0.16]);
    for (let x = -14000; x < 9000; x += 900) streaks.push([x, -24800, 500, 1300, '#ffcf8a', 0.12]);
    for (const [x, z, w, len, c, a] of streaks) {
      const m = sm.clone(); m.color = col(c).multiplyScalar(a * 3); owned.mat.add(m);
      const p = add(new T.Mesh(new T.PlaneGeometry(w, len), m)); p.rotation.x = -Math.PI / 2; p.position.set(x, -1495, z + len / 2);
    }
  }

  // ---------------------------------------------------------------- atmosphere: mist sheets and distant rain curtains
  const mistTex = tex(512, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h); c.filter = 'blur(16px)';
    for (let i = 0; i < 90; i++) { const y = h * (0.35 + sr() * 0.45); c.fillStyle = `rgba(255,255,255,${sR(0.05, 0.16)})`; c.beginPath(); c.ellipse(sR(0, w), y, sR(40, 140), sR(10, 34), 0, 0, 7); c.fill(); }
    c.filter = 'none'; const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.3, 'rgba(0,0,0,0)'); g.addColorStop(0.8, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  mistTex.wrapS = T.RepeatWrapping;
  const mists = [];
  for (const [z, y, wd, ht, op, colr] of [[-1250, -250, 9000, 900, 0.22, '#30324a'], [-2200, 150, 16000, 1700, 0.38, '#2a2c40'], [-4600, 0, 22000, 2600, 0.5, '#262738'], [-8500, -500, 30000, 3200, 0.55, '#24222f'], [-11800, -1100, 40000, 2000, 0.6, '#2a2433']]) {
    const t = mistTex.clone(); t.needsUpdate = true; t.repeat.set(wd / 6000, 1); owned.tex.add(t);
    const m = new T.MeshBasicMaterial({ map: t, color: col(colr), transparent: true, opacity: op, depthWrite: false, fog: false });
    const p = add(new T.Mesh(new T.PlaneGeometry(wd, ht), m)); p.position.set(STAGE_W / 2, y, z); p.userData.v = sR(0.00002, 0.00006); mists.push(p); owned.mat.add(m);
  }
  const curtainTex = tex(256, 512, (c, w, h) => { c.clearRect(0, 0, w, h); for (let i = 0; i < 700; i++) { const x = rnd(0, w), y = rnd(0, h), l = rnd(20, 60); c.strokeStyle = `rgba(255,255,255,${rnd(0.05, 0.35)})`; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y); c.lineTo(x - l * 0.12, y + l); c.stroke(); } });
  curtainTex.wrapS = curtainTex.wrapT = T.RepeatWrapping;
  const curtains = [];
  for (const [z, op, rep] of [[-1500, 0.16, 5], [-3200, 0.12, 8]]) {
    const t = curtainTex.clone(); t.needsUpdate = true; t.repeat.set(rep * 2, rep * 0.6); owned.tex.add(t);
    const m = new T.MeshBasicMaterial({ map: t, color: col('#aab6cc'), transparent: true, opacity: op, depthWrite: false, blending: T.AdditiveBlending, fog: false });
    const p = add(new T.Mesh(new T.PlaneGeometry(9000, 3000), m)); p.position.set(STAGE_W / 2, 900, z); curtains.push(p); owned.mat.add(m);
  }
  // two slow searchlight beams sweeping the clouds
  const beamTex = tex(64, 256, (c, w, h) => { const g = c.createLinearGradient(0, h, 0, 0); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); const g2 = c.createLinearGradient(0, 0, w, 0); g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(0.5, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,1)'); c.globalCompositeOperation = 'destination-out'; c.fillStyle = g2; c.fillRect(0, 0, w, h); });
  const beams = [];
  for (const [x, z, c] of [[-3600, -9500, '#b9c8ff'], [6200, -11000, '#ffd2ea']]) {
    const m = new T.MeshBasicMaterial({ map: beamTex, color: col(c).multiplyScalar(0.10), transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false });
    const g = new T.PlaneGeometry(700, 16000); g.translate(0, 8000, 0);
    const b = add(new T.Mesh(g, m)); b.position.set(x, 200, z); beams.push(b); owned.mat.add(m); owned.geo.add(g);
  }

  // ---------------------------------------------------------------- neon signs (tubes on dark backing boards)
  function tubeTex(lines, color, w, h, opts = {}) {
    return tex(w, h, (c) => {
      c.clearRect(0, 0, w, h);
      if (opts.board) { c.fillStyle = opts.board; c.fillRect(0, 0, w, h); c.strokeStyle = 'rgba(255,255,255,.06)'; c.lineWidth = 6; c.strokeRect(8, 8, w - 16, h - 16); }
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.lineCap = 'round';
      const fs = opts.size || h * 0.6;
      c.font = `${opts.weight || 800} ${fs}px ${opts.font || '"Arial Black", Impact, sans-serif'}`;
      lines.forEach(([t, x, y, cc, s]) => {
        const f2 = s ? `${opts.weight || 800} ${s}px ${opts.font || '"Arial Black", Impact, sans-serif'}` : c.font; c.font = f2;
        c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = (s || fs) * 0.14; c.strokeText(t, x, y + 3);
        c.shadowColor = cc || color; c.shadowBlur = (s || fs) * 0.18; c.strokeStyle = cc || color; c.lineWidth = (s || fs) * 0.075; c.strokeText(t, x, y);
        c.shadowBlur = 0; c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = (s || fs) * 0.025; c.strokeText(t, x, y);
      });
      if (opts.extra) opts.extra(c, w, h);
    });
  }
  const signMats = [];
  function signMesh(t, w, h, k = 2.2) {
    const m = new T.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, color: col('#ffffff').multiplyScalar(k), fog: true });
    owned.mat.add(m); signMats.push(m); m.userData.k = k;
    return new T.Mesh(new T.PlaneGeometry(w, h), m);
  }
  const steel = new T.MeshStandardMaterial({ color: col('#2a2d34'), roughness: 0.45, metalness: 0.75 });
  const darkSteel = new T.MeshStandardMaterial({ color: col('#16181d'), roughness: 0.6, metalness: 0.6 });
  const concrete = new T.MeshStandardMaterial({ color: col('#3a3b40'), roughness: 0.82, metalness: 0.05 });
  owned.mat.add(steel); owned.mat.add(darkSteel); owned.mat.add(concrete);

  // hero neighbour building facades (standard material so the neon actually lights them)
  const facadeT = tex(512, 1024, (c, w, h) => {
    c.fillStyle = '#26272c'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { const v = sR(20, 60); c.fillStyle = `rgba(${v},${v},${v + 4},.25)`; c.fillRect(sR(0, w), sR(0, h), sR(1, 4), sR(1, 6)); }
    for (let y = 0; y < h; y += 40) { c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(0, y, w, 5); for (let x = 0; x < w; x += 32) { c.fillStyle = '#0b0d12'; c.fillRect(x + 6, y + 10, 20, 24); c.fillStyle = 'rgba(120,140,170,.07)'; c.fillRect(x + 6, y + 10, 20, 4); c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(x + 5, y + 34, 22, 3); } }
    c.filter = 'blur(6px)'; for (let i = 0; i < 30; i++) { c.fillStyle = `rgba(0,0,0,${sR(0.1, 0.3)})`; c.fillRect(sR(0, w), sR(0, h), sR(6, 20), sR(80, 300)); } c.filter = 'none';
  });
  const facadeE = tex(512, 1024, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 40) { const fl = sr() < 0.75; for (let x = 0; x < w; x += 32) { if (!fl || sr() < 0.55) continue; const warm = sr() < 0.65; const l = sR(25, 55); const g = c.createLinearGradient(0, y + 10, 0, y + 34); g.addColorStop(0, warm ? `hsl(30,65%,${l}%)` : `hsl(205,40%,${l}%)`); g.addColorStop(1, warm ? `hsl(20,60%,${l * 0.45}%)` : `hsl(215,40%,${l * 0.45}%)`); c.fillStyle = g; c.fillRect(x + 6, y + 10, 20, 24); if (sr() < 0.4) { c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(x + 6, y + 10, sR(4, 16), 24); } } }
  });
  facadeT.wrapS = facadeT.wrapT = facadeE.wrapS = facadeE.wrapT = T.RepeatWrapping;
  function heroBuilding(x, z, w, d, top, emI = 0.55) {
    const t1 = facadeT.clone(), t2 = facadeE.clone(); t1.needsUpdate = t2.needsUpdate = true;
    t1.repeat.set(w / 512, (top + 3000) / 1024); t2.repeat.copy(t1.repeat); owned.tex.add(t1); owned.tex.add(t2);
    const m = new T.MeshStandardMaterial({ map: t1, emissive: col('#ffffff'), emissiveMap: t2, emissiveIntensity: emI, roughness: 0.7, metalness: 0.15 });
    owned.mat.add(m);
    const b = add(new T.Mesh(BOXG, m)); b.scale.set(w, top + 3000, d); b.position.set(x, (top - 3000) / 2, z);
    // parapet cap
    const cap = add(new T.Mesh(BOXG, concrete)); cap.scale.set(w + 30, 30, d + 30); cap.position.set(x, top + 15, z);
    return b;
  }
  heroBuilding(-250, -2000, 900, 600, 190, 0.28);   // left neighbour, carries the magenta sign
  heroBuilding(2500, -1850, 820, 640, 980, 0.3);   // right neighbour, carries the vertical cyan blade sign
  heroBuilding(1150, -2600, 900, 600, -60, 0.28);

  // 1) magenta rooftop sign "KAIGAN" on a steel frame on the left neighbour
  {
    const sg = new T.Group(); sg.position.set(-250, 190, -1720);
    const t = tubeTex([['KAIGAN', 512, 118]], NEON_M, 1024, 256, { size: 170 });
    const s = signMesh(t, 900, 225, 2.3); s.position.set(0, 290, 4); sg.add(s);
    const board = mesh(new T.BoxGeometry(940, 250, 16), darkSteel); board.position.set(0, 290, -10); sg.add(board);
    for (const x of [-380, 0, 380]) { const p = mesh(new T.BoxGeometry(14, 420, 14), steel); p.position.set(x, 140, -16); sg.add(p); }
    for (const y of [60, 160]) { const p = mesh(new T.BoxGeometry(800, 10, 10), steel); p.position.set(0, y, -16); sg.add(p); }
    sg.rotation.y = 0.1; add(sg); var signM = s;
  }
  // 2) vertical blade sign "HOTEL MIRAI" in cyan on the right neighbour
  {
    const sg = new T.Group(); sg.position.set(2070, 400, -1700);
    const t = tubeTex([['H', 128, 70], ['O', 128, 180], ['T', 128, 290], ['E', 128, 400], ['L', 128, 510]], NEON_C, 256, 600, { size: 104, board: '#07090d' });
    const s = signMesh(t, 160, 375, 2.1); s.position.set(0, 0, 0); s.rotation.y = Math.PI / 2 - 0.0; sg.add(s);
    const s2 = signMesh(t, 160, 375, 2.1); s2.rotation.y = -Math.PI / 2; s2.position.x = -28; sg.add(s2);
    const box = mesh(new T.BoxGeometry(24, 390, 176), darkSteel); box.position.x = -14; sg.add(box);
    for (const y of [-150, 150]) { const a = mesh(new T.BoxGeometry(60, 10, 10), steel); a.position.set(-50, y, 0); sg.add(a); }
    // small horizontal sub-sign
    const t2 = tubeTex([['MIRAI', 256, 64]], NEON_V, 512, 128, { size: 84 });
    const s3 = signMesh(t2, 300, 75, 1.8); s3.position.set(-420, -100, 330); sg.add(s3);
    sg.rotation.y = -0.95; add(sg); var signC = s; var signC2 = s2; var signV = s3;
    s3.parent.remove(s3); s3.position.set(2500, 840, -1850 + 322); add(s3);
  }
  // 3) amber "PIER 9 / NOODLE" sign over the stairwell door on our roof
  const stair = new T.Group(); stair.position.set(1650, 0, -1500); add(stair);
  {
    const stT = tex(512, 320, (c, w, h) => {
      c.fillStyle = '#4a4b50'; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 5000; i++) { const v = sR(40, 110); c.fillStyle = `rgba(${v},${v},${v + 3},${sR(0.1, 0.3)})`; c.fillRect(sR(0, w), sR(0, h), sR(1, 3), sR(1, 3)); }
      c.fillStyle = 'rgba(0,0,0,.35)'; for (let x = 0; x < w; x += 128) c.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 106) c.fillRect(0, y, w, 2);
      c.filter = 'blur(3px)'; for (let i = 0; i < 40; i++) { const x = sR(0, w), l = sR(40, 220); const g = c.createLinearGradient(0, 0, 0, l); g.addColorStop(0, 'rgba(10,10,12,.45)'); g.addColorStop(1, 'rgba(10,10,12,0)'); c.fillStyle = g; c.fillRect(x, 0, sR(3, 12), l); }
      const g = c.createLinearGradient(0, h * 0.7, 0, h); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.5)'); c.fillStyle = g; c.fillRect(0, 0, w, h); c.filter = 'none';
      c.fillStyle = '#1d1f23'; c.fillRect(380, 40, 90, 60); c.fillStyle = '#0c0d10'; for (let y = 46; y < 96; y += 7) c.fillRect(384, y, 82, 3);
      c.fillStyle = 'rgba(200,190,170,.35)'; c.fillRect(250, 150, 40, 56); c.fillStyle = 'rgba(180,40,60,.4)'; c.fillRect(254, 156, 32, 14);
    });
    const stM = new T.MeshStandardMaterial({ map: stT, roughness: 0.8, bumpMap: stT, bumpScale: 0.6 }); owned.mat.add(stM);
    const box = mesh(new T.BoxGeometry(640, 380, 380), stM); box.position.y = 190; stair.add(box);
    for (const x of [230, 260]) { const pp = mesh(new T.CylinderGeometry(6, 6, 380, 8), darkSteel); pp.position.set(x, 190, 196); stair.add(pp); }
    const roofc = mesh(new T.BoxGeometry(680, 24, 420), darkSteel); roofc.position.y = 392; stair.add(roofc);
    const door = mesh(new T.BoxGeometry(110, 220, 6), new T.MeshStandardMaterial({ color: col('#20252c'), roughness: 0.4, metalness: 0.7 })); door.position.set(-150, 110, 192); stair.add(door); owned.mat.add(door.material);
    const lamp = new T.Mesh(new T.BoxGeometry(60, 10, 26), new T.MeshBasicMaterial({ color: col('#ffd8a0').multiplyScalar(2.5) })); lamp.position.set(-150, 240, 200); stair.add(lamp); owned.mat.add(lamp.material);
    const t = tubeTex([['NOODLE', 256, 64]], NEON_A, 512, 128, { size: 92 });
    const s = signMesh(t, 240, 60, 1.5); s.position.set(130, 310, 193); stair.add(s); var signA = s;
    // AC units on its roof
    for (const x of [-180, 120]) { const u = mesh(new T.BoxGeometry(200, 90, 150), darkSteel); u.position.set(x, 449, 0); stair.add(u); }
  }
  // ticker band on the right neighbour (scrolling LED text)
  const tickT = tex(2048, 64, (c, w, h) => {
    c.fillStyle = '#050608'; c.fillRect(0, 0, w, h); c.font = '700 44px "Arial Black", Impact, sans-serif'; c.textBaseline = 'middle';
    const msg = ' TYPHOON WARNING LIFTED  -  PIER 9 FERRY 23:40  -  PARAGON CLASH TONIGHT  -  NIGHT MARKET OPEN  -  ';
    c.fillStyle = '#ffb347'; c.fillText(msg, 10, h / 2 + 2);
    c.globalCompositeOperation = 'destination-in'; for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { c.fillStyle = 'rgba(0,0,0,1)'; c.fillRect(x, y, 3, 3); }
  });
  tickT.wrapS = T.RepeatWrapping; tickT.repeat.set(0.45, 1);
  {
    const m = new T.MeshBasicMaterial({ map: tickT, color: col('#ffffff').multiplyScalar(1.5), fog: true }); owned.mat.add(m);
    const p = add(new T.Mesh(new T.PlaneGeometry(820, 46), m)); p.position.set(2500, 640, -1850 + 322);
  }
  // distant signs on the near city blocks (dimmer, smaller)
  for (const [txt, c, x, y, z, w, k, ry] of [['SUSHI', NEON_M, -520, 900, -2840, 500, 1.6, 0], ['24H', NEON_C, 3300, 1450, -2540, 300, 1.6, 0], ['ORCA', NEON_V, -2300, 1150, -2490, 520, 1.5, 0], ['BAR', NEON_A, 4300, 520, -2390, 280, 1.5, 0], ['TIDE', NEON_C, 5200, 1100, -2840, 420, 1.4, 0], ['LUMEN', '#ff5a4a', -3400, 1900, -2940, 600, 1.4, 0]]) {
    const t = tubeTex([[txt, 256, 64]], c, 512, 128, { size: 96, board: 'rgba(6,7,10,.9)' });
    const s = signMesh(t, w, w / 4, k); s.position.set(x, y, z); s.rotation.y = ry; add(s);
  }

  // ---------------------------------------------------------------- our rooftop
  const fw = 12000, fz0 = 2600, fz1 = -560, fd = fz0 - fz1, fzc = (fz0 + fz1) / 2;
  const puddle = tex(1024, 1024, (c, w, h) => { // white = standing water
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    c.filter = 'blur(18px)';
    for (let i = 0; i < 34; i++) { c.fillStyle = `rgba(255,255,255,${sR(0.5, 0.95)})`; c.beginPath(); c.ellipse(sR(0, w), sR(0, h), sR(40, 170), sR(18, 70), sR(0, 3), 0, 7); c.fill(); }
    c.filter = 'blur(4px)'; c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 9;
    for (let k = 0; k <= 1024; k += 256) { c.beginPath(); c.moveTo(k, 0); c.lineTo(k, h); c.stroke(); c.beginPath(); c.moveTo(0, k); c.lineTo(w, k); c.stroke(); }
    c.filter = 'none';
    for (let i = 0; i < 1600; i++) { c.fillStyle = `rgba(255,255,255,${sR(0.05, 0.25)})`; c.fillRect(sR(0, w), sR(0, h), sR(2, 6), sR(2, 6)); }
  }, false);
  puddle.wrapS = puddle.wrapT = T.RepeatWrapping;
  const noiseT = tex(256, 256, (c, w, h) => { const im = c.createImageData(w, h); for (let i = 0; i < w * h; i++) { im.data[i * 4] = Math.random() * 255; im.data[i * 4 + 1] = Math.random() * 255; im.data[i * 4 + 2] = Math.random() * 255; im.data[i * 4 + 3] = 255; } c.putImageData(im, 0, 0); c.filter = 'blur(2px)'; c.drawImage(c.canvas, 0, 0); }, false);
  noiseT.wrapS = noiseT.wrapT = T.RepeatWrapping;
  const REP = new T.Vector2(fw / 1400, fd / 1400);
  // mirror with a wet-surface shader: rain ripples, micro-distortion, roughness blur stretched along the view
  const ReflShader = {
    name: 'WetFloorReflector',
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tMask: { value: null }, tNoise: { value: null }, uTime: { value: 0 }, uRep: { value: REP } },
    vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec2 vT; varying vec3 vW;
      void main(){ vUv = textureMatrix * vec4(position, 1.); vT = uv; vW = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform vec3 color; uniform sampler2D tDiffuse; uniform sampler2D tMask; uniform sampler2D tNoise; uniform float uTime; uniform vec2 uRep;
      varying vec4 vUv; varying vec2 vT; varying vec3 vW;
      ${HASH}
      vec2 ripples(vec2 p, float t){
        vec2 acc = vec2(0.);
        for (int L = 0; L < 2; L++) {
          float sc = L == 0 ? 55. : 85.;
          vec2 q = p / sc + float(L) * 17.3; vec2 id = floor(q); vec2 f = fract(q);
          float h = h21(id + float(L) * 5.1); vec2 c = vec2(h21(id + 3.1), h21(id + 7.7)) * .6 + .2;
          float ph = fract(t * (.55 + .5 * h) + h * 10.);
          vec2 d = f - c; float r = length(d) + 1e-4; float w = (r - ph * .45) * 30.;
          acc += d / r * sin(clamp(w, -3.1416, 3.1416)) * exp(-w * w * .25) * (1. - ph) * (1. - ph);
        }
        return acc;
      }
      void main(){
        float m = texture2D(tMask, vT * uRep).r;
        vec3 nz = texture2D(tNoise, vT * uRep * 5.).rgb - .5;
        vec2 rp = ripples(vW.xz, uTime);
        vec2 st = vUv.xy / vUv.w;
        st += nz.xy * mix(.012, .002, m) + rp * vec2(.004, .010) * (.4 + .6 * m);
        float rough = mix(1., .15, m);
        vec3 acc = vec3(0.); float ws = 0.;
        for (int i = 0; i < 9; i++) {
          float k = (float(i) - 4.) / 4.; float w = 1. - abs(k) * .55;
          vec2 o = vec2(k * .002 + nz.z * .002, k * .011 + .002) * rough;
          acc += texture2D(tDiffuse, st + o).rgb * w; ws += w;
        }
        vec3 c = acc / ws;
        vec3 V = normalize(cameraPosition - vW); float fr = .25 + .75 * pow(1. - clamp(V.y, 0., 1.), 4.);
        gl_FragColor = vec4(c * color * fr * mix(.6, 1., m), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  };
  const mirror = new T.Reflector(new T.PlaneGeometry(fw, fd), { textureWidth: 1024, textureHeight: 512, color: 0xb4bac8, clipBias: 0.003, shader: ReflShader, multisample: 0 });
  mirror.material.uniforms.tMask.value = puddle; mirror.material.uniforms.tNoise.value = noiseT;
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(STAGE_W / 2, -0.5, fzc); add(mirror);
  owned.rt.push(mirror);
  // concrete tiles over the mirror: transparent where the water stands
  const floorT = tex(1024, 1024, (c, w, h) => {
    c.fillStyle = '#1f2125'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 256) for (let x = 0; x < w; x += 256) { const v = sR(-8, 8); c.fillStyle = `rgb(${56 + v},${58 + v},${63 + v})`; c.fillRect(x + 4, y + 4, 248, 248); }
    for (let i = 0; i < 14000; i++) { const v = sR(20, 90); c.fillStyle = `rgba(${v},${v},${v + 3},${sR(0.06, 0.22)})`; c.fillRect(sR(0, w), sR(0, h), sR(1, 3), sR(1, 3)); }
    c.filter = 'blur(12px)'; for (let i = 0; i < 50; i++) { c.fillStyle = `rgba(8,9,12,${sR(0.12, 0.35)})`; c.beginPath(); c.ellipse(sR(0, w), sR(0, h), sR(30, 160), sR(20, 80), sR(0, 3), 0, 7); c.fill(); } c.filter = 'none';
    // faded safety paint
    c.globalAlpha = 0.25; c.fillStyle = '#b89a3a'; c.fillRect(0, 500, w, 14); c.globalAlpha = 1;
  });
  floorT.wrapS = floorT.wrapT = T.RepeatWrapping; floorT.repeat.copy(REP);
  const alphaT = tex(1024, 1024, (c, w, h) => { c.drawImage(puddle.image, 0, 0); c.globalCompositeOperation = 'difference'; c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'multiply'; c.fillStyle = '#8a8a8a'; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'lighter'; c.fillStyle = '#101010'; c.fillRect(0, 0, w, h); }, false);
  alphaT.wrapS = alphaT.wrapT = T.RepeatWrapping; alphaT.repeat.copy(REP);
  const roughT = tex(1024, 1024, (c, w, h) => { c.drawImage(puddle.image, 0, 0); c.globalCompositeOperation = 'difference'; c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'multiply'; c.fillStyle = '#8c8c8c'; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'lighter'; c.fillStyle = '#1a1a1a'; c.fillRect(0, 0, w, h); }, false);
  roughT.wrapS = roughT.wrapT = T.RepeatWrapping; roughT.repeat.copy(REP);
  const floorM = new T.MeshStandardMaterial({ map: floorT, alphaMap: alphaT, roughnessMap: roughT, roughness: 1, metalness: 0.0, transparent: true, bumpMap: noiseT, bumpScale: 0.6, envMapIntensity: 0.6 });
  owned.mat.add(floorM);
  const floor = add(new T.Mesh(new T.PlaneGeometry(fw, fd), floorM)); floor.rotation.x = -Math.PI / 2; floor.position.set(STAGE_W / 2, 0, fzc); floor.receiveShadow = true;
  // roof beyond the parapet (not mirrored; barely visible)
  {
    const t = floorT.clone(); t.needsUpdate = true; t.repeat.set(fw / 1400, 2400 / 1400); owned.tex.add(t);
    const m = new T.MeshStandardMaterial({ map: t, roughness: 0.35, metalness: 0, color: col('#9aa0aa') }); owned.mat.add(m);
    const p = add(new T.Mesh(new T.PlaneGeometry(fw, 2400), m)); p.rotation.x = -Math.PI / 2; p.position.set(STAGE_W / 2, 0, -560 - 1200); p.receiveShadow = true;
  }
  // parapet wall + rail + posts (merged)
  {
    const wallT = tex(512, 64, (c, w, h) => { c.fillStyle = '#3b3c41'; c.fillRect(0, 0, w, h); for (let i = 0; i < 2000; i++) { const v = sR(30, 80); c.fillStyle = `rgba(${v},${v},${v},.3)`; c.fillRect(sR(0, w), sR(0, h), 2, 2); } c.fillStyle = 'rgba(0,0,0,.4)'; for (let x = 0; x < w; x += 128) c.fillRect(x, 0, 3, h); const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.45)'); c.fillStyle = g; c.fillRect(0, 0, w, h); });
    wallT.wrapS = T.RepeatWrapping; wallT.repeat.set(fw / 500, 1);
    const wm = new T.MeshStandardMaterial({ map: wallT, roughness: 0.55, metalness: 0.05 }); owned.mat.add(wm);
    const wall = add(mesh(new T.BoxGeometry(fw, 54, 44), wm)); wall.position.set(STAGE_W / 2, 27, -540);
    const cap = add(mesh(new T.BoxGeometry(fw, 8, 54), steel)); cap.position.set(STAGE_W / 2, 58, -540);
    const parts = [];
    const r1 = new T.BoxGeometry(fw, 6, 6); r1.translate(STAGE_W / 2, 128, -540); parts.push(r1);
    const r2 = new T.BoxGeometry(fw, 4, 4); r2.translate(STAGE_W / 2, 94, -540); parts.push(r2);
    for (let x = -4000; x < 6000; x += 170) { const p = new T.BoxGeometry(6, 70, 6); p.translate(x, 94, -540); parts.push(p); }
    const g = T.mergeGeometries ? T.mergeGeometries(parts) : (ctx.mergeGeometries && ctx.mergeGeometries(parts));
    if (g) { const r = add(mesh(g, steel)); owned.geo.add(g); } else parts.forEach(p => add(mesh(p, steel)));
    // floor drain channel and conduit along the base of the wall
    const conduit = add(mesh(new T.CylinderGeometry(7, 7, fw, 10), darkSteel)); conduit.rotation.z = Math.PI / 2; conduit.position.set(STAGE_W / 2, 10, -508);
  }
  // rooftop machinery behind the parapet
  {
    const hvacT = tex(256, 256, (c, w, h) => { c.fillStyle = '#3c4048'; c.fillRect(0, 0, w, h); c.fillStyle = '#1a1c20'; for (let y = 10; y < h - 10; y += 10) c.fillRect(12, y, w - 24, 5); c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = 6; c.strokeRect(3, 3, w - 6, h - 6); });
    const hm = new T.MeshStandardMaterial({ map: hvacT, roughness: 0.5, metalness: 0.6 }); owned.mat.add(hm);
    for (const [x, z, w, h, d] of [[-260, -760, 300, 150, 200], [480, -900, 220, 120, 180], [2350, -820, 320, 170, 220], [-700, -1250, 260, 140, 200], [3100, -1150, 240, 130, 200]]) {
      const b = add(mesh(new T.BoxGeometry(w, h, d), hm)); b.position.set(x, h / 2, z);
      const fan = add(mesh(new T.CylinderGeometry(w * 0.28, w * 0.28, 10, 20), darkSteel)); fan.position.set(x, h + 5, z);
    }
    // water tower
    const tw = new T.Group(); tw.position.set(220, 0, -1450); add(tw);
    const woodT = tex(256, 256, (c, w, h) => { c.fillStyle = '#3a2a22'; c.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 14) { const v = sR(-10, 10); c.fillStyle = `rgb(${52 + v},${38 + v},${30 + v})`; c.fillRect(x, 0, 12, h); } c.fillStyle = '#1c1c1e'; for (const y of [40, 128, 216]) c.fillRect(0, y, w, 7); });
    woodT.wrapS = T.RepeatWrapping; woodT.repeat.set(3, 1);
    const wm = new T.MeshStandardMaterial({ map: woodT, roughness: 0.75 }); owned.mat.add(wm);
    const tank = mesh(new T.CylinderGeometry(150, 150, 260, 28), wm); tank.position.y = 420; tw.add(tank);
    const rc = mesh(new T.ConeGeometry(162, 90, 28), darkSteel); rc.position.y = 595; tw.add(rc);
    for (const [a, b] of [[-100, -100], [100, -100], [-100, 100], [100, 100]]) { const l = mesh(new T.CylinderGeometry(7, 7, 290, 8), steel); l.position.set(a, 145, b); tw.add(l); }
    for (const y of [90, 200]) for (const r of [0, Math.PI / 2]) { const xb = mesh(new T.BoxGeometry(280, 6, 6), steel); xb.position.y = y; xb.rotation.y = r; xb.position.z = r ? 0 : 100; xb.position.x = r ? 100 : 0; tw.add(xb); }
    // antenna mast + dish
    const ant = add(mesh(new T.CylinderGeometry(5, 10, 820, 8), steel)); ant.position.set(2750, 410, -1250);
    for (let y = 200; y < 800; y += 160) { const cr = add(mesh(new T.BoxGeometry(90, 4, 4), steel)); cr.position.set(2750, y, -1250); }
    var antBlink = add(new T.Mesh(new T.SphereGeometry(9, 10, 8), new T.MeshBasicMaterial({ color: col('#ff2418').multiplyScalar(3) }))); antBlink.position.set(2750, 828, -1250); owned.mat.add(antBlink.material);
    if (false) { const dish = add(mesh(new T.SphereGeometry(110, 20, 12, 0, Math.PI * 2, 0, 0.9), new T.MeshStandardMaterial({ color: col('#8a8e96'), roughness: 0.5, metalness: 0.4, side: T.DoubleSide }))); dish.position.set(-480, 260, -1550); dish.rotation.set(-1.1, 0.4, 0); owned.mat.add(dish.material);
    const dpole = add(mesh(new T.CylinderGeometry(8, 8, 200, 8), steel)); dpole.position.set(-480, 100, -1520); }
    // cable trays sagging between the stairwell and the antenna
    const pts = []; for (let k = 0; k <= 16; k++) { const t = k / 16; pts.push(new T.Vector3(1970 + t * 780, 360 - Math.sin(t * Math.PI) * 70 + t * 200, -1500 + t * 250)); }
    const cable = add(mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 24, 2.5, 5), darkSteel, false));
  }
  // foreground: low pipe rack at the near left/right edges to frame depth (kept below the fighters' feet line)
  {
    const pipeM = new T.MeshStandardMaterial({ color: col('#3a3532'), roughness: 0.4, metalness: 0.7 }); owned.mat.add(pipeM);
    for (const z of [760, 800]) { const p = add(mesh(new T.CylinderGeometry(9, 9, fw, 12), pipeM)); p.rotation.z = Math.PI / 2; p.position.set(STAGE_W / 2, 22, z); }
    for (let x = -4000; x < 6000; x += 600) { const s = add(mesh(new T.BoxGeometry(20, 34, 90), darkSteel)); s.position.set(x, 12, 780); }
  }

  // ---------------------------------------------------------------- rain (lines with a bright head, tinted by nearby neon) + floor splashes
  const RN = 2200, rp = new Float32Array(RN * 6), rc = new Float32Array(RN * 6);
  const rgeo = new T.BufferGeometry(); rgeo.setAttribute('position', new T.BufferAttribute(rp, 3)); rgeo.setAttribute('color', new T.BufferAttribute(rc, 3));
  const rainM = new T.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false });
  const rain = add(new T.LineSegments(rgeo, rainM)); rain.frustumCulled = false; owned.geo.add(rgeo); owned.mat.add(rainM);
  const cM = col(NEON_M), cC = col(NEON_C), cW = col('#9aa6ba'), tmpC = new T.Color();
  const drops = Array.from({ length: RN }, () => ({ x: 0, y: rnd(0, 1500), z: 0, v: 0, b: 0, c: new T.Color() }));
  const respawn = (d, cx, top) => {
    d.x = cx + rnd(-1500, 1500); d.z = rnd(-1400, 1000); d.y = top ? rnd(1300, 1600) : d.y; d.v = rnd(26, 36);
    const near = Math.max(0, 1 - Math.abs(d.z - 100) / 1600);
    d.b = rnd(0.08, 0.24) * (0.5 + near * 0.5);
    const m = Math.max(0, 1 - Math.hypot(d.x - -200, d.z + 1600) / 2000), cc = Math.max(0, 1 - Math.hypot(d.x - 2000, d.z + 1600) / 2000);
    d.c.copy(cW).lerp(cM, m * 0.6).lerp(cC, cc * 0.55).multiplyScalar(d.b);
  };
  drops.forEach(d => respawn(d, STAGE_W / 2, false));
  const SN = 90;
  const splashT = tex(64, 64, (c, w, h) => { c.clearRect(0, 0, w, h); c.strokeStyle = 'rgba(255,255,255,1)'; c.lineWidth = 3; c.beginPath(); c.arc(32, 32, 26, 0, 7); c.stroke(); c.filter = 'blur(2px)'; c.drawImage(c.canvas, 0, 0); });
  const splashM = new T.MeshBasicMaterial({ map: splashT, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false, color: col('#ffffff') });
  const splashG = new T.PlaneGeometry(1, 1); splashG.rotateX(-Math.PI / 2);
  const splash = add(new T.InstancedMesh(splashG, splashM, SN)); splash.frustumCulled = false; owned.geo.add(splashG); owned.mat.add(splashM);
  splash.instanceColor = new T.InstancedBufferAttribute(new Float32Array(SN * 3), 3);
  const sp = Array.from({ length: SN }, () => ({ x: 0, z: 0, t: rnd(0, 1), r: 1 }));
  // droplet crowns: tiny vertical flicks
  const crownG = new T.BufferGeometry(), cp = new Float32Array(SN * 2 * 6), ccl = new Float32Array(SN * 2 * 6);
  crownG.setAttribute('position', new T.BufferAttribute(cp, 3)); crownG.setAttribute('color', new T.BufferAttribute(ccl, 3));
  const crown = add(new T.LineSegments(crownG, rainM)); crown.frustumCulled = false; owned.geo.add(crownG);

  // ---------------------------------------------------------------- lights
  const hemi = add(new T.HemisphereLight(col('#3a4a6e'), col('#120f14'), 0.55));
  const key = new T.DirectionalLight(col('#d4e0ff'), 2.1); key.castShadow = true; setShadow(key);
  add(key); add(key.target);
  const front = new T.DirectionalLight(col('#b9c2d6'), 0.45); add(front); add(front.target);
  const lM = new T.PointLight(col(NEON_M), 9e5, 3600, 2); lM.position.set(-200, 470, -1450); add(lM);
  const lC = new T.PointLight(col(NEON_C), 6e5, 3600, 2); lC.position.set(2010, 430, -1460); add(lC);
  const lA = new T.PointLight(col('#ffb066'), 0.7e5, 1500, 2); lA.position.set(1600, 330, -1200); add(lA);
  const lV = new T.SpotLight(col('#7d8cff'), 4e5, 3200, 0.55, 0.8, 2); lV.position.set(1000, 1500, 900); lV.target.position.set(1000, 0, -100); add(lV); add(lV.target);
  const rims = [lM, lC, lA];
  const base = { lM: lM.intensity, lC: lC.intensity, lA: lA.intensity, sM: signM.material.color.clone(), sA: signA.material.color.clone() };

  // ---------------------------------------------------------------- environment for PBR reflections on the fighters
  const envScene = new T.Scene();
  envScene.background = col('#020306');
  {
    const p = (c, k, w, h, x, y, z, ry = 0, rx = 0) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: col(c).multiplyScalar(k), side: T.DoubleSide })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); envScene.add(m); };
    p('#3c4a6a', 0.55, 40, 40, 0, 12, 0, 0, Math.PI / 2);       // overcast night sky glow
    p(NEON_M, 3.2, 6, 2, -7, 3, -6, 0.6);                        // magenta sign
    p(NEON_C, 3.0, 2, 6, 7, 3, -5, -0.7);                         // cyan blade
    p('#ffb066', 1.6, 3, 1.2, 2, 1.5, -8);                         // amber
    p('#d4e0ff', 2.2, 6, 4, -6, 9, 7, 0.4, -0.6);                   // key floodlight
    p('#2a2230', 0.6, 60, 6, 0, 0, -14);                             // city horizon band
    p('#0b0c10', 1, 40, 40, 0, -2, 0, 0, -Math.PI / 2);              // wet floor (dark)
  }

  // ---------------------------------------------------------------- per frame
  let flick = 0, flickT = 0, lastT = 0;
  const M4 = new T.Matrix4();
  function tick(cx, t) {
    const dt = lastT ? Math.max(0, Math.min(4, t - lastT)) : 1; lastT = t;
    const time = t / 60;
    key.position.set(cx - 650, 1500, 1000); key.target.position.set(cx, 120, 0);
    front.position.set(cx + 300, 500, 1600); front.target.position.set(cx, 120, 0);
    lV.position.set(cx, 1500, 900); lV.target.position.set(cx, 0, -100);
    mirror.material.uniforms.uTime.value = time;
    cityMat.uniforms.uTime.value = time; ptsMat.uniforms.uTime.value = time;
    ptsMat.uniforms.uScale.value = (R.domElement.height || 720) / (2 * Math.tan(13 * Math.PI / 180));
    antBlink.visible = (t % 100) < 12;
    tickT.offset.x = (time * 0.035) % 1;
    for (const m of mists) m.material.map.offset.x = (m.material.map.offset.x + m.userData.v * dt * 60) % 1;
    for (const c of curtains) { c.material.map.offset.y = (c.material.map.offset.y + 0.012 * dt) % 1; c.position.x = cx; }
    beams.forEach((b, i) => { b.rotation.z = Math.sin(time * 0.11 + i * 2.3) * 0.5 + (i ? -0.15 : 0.15); b.rotation.y = 0.2 * Math.sin(time * 0.07 + i); });
    // the magenta sign stutters now and then (its light goes with it)
    if (flickT <= 0 && Math.random() < 0.004) flickT = 40 + Math.random() * 40;
    if (flickT > 0) { flickT -= dt; flick = Math.random() < 0.45 ? 0.15 : 1; } else flick = 1;
    lM.intensity = base.lM * (0.35 + 0.65 * flick); signM.material.color.copy(base.sM).multiplyScalar(0.25 + 0.75 * flick);
    const hum = 0.94 + 0.06 * Math.sin(time * 37.0) * Math.sin(time * 3.1);
    lA.intensity = base.lA * hum; signA.material.color.copy(base.sA).multiplyScalar(hum);
    // rain
    for (let k = 0; k < RN; k++) {
      const d = drops[k]; d.y -= d.v * dt; d.x -= 2.2 * dt;
      if (d.y < 0 || Math.abs(d.x - cx) > 1600) respawn(d, cx, true);
      const L = 46;
      rp[k * 6] = d.x; rp[k * 6 + 1] = d.y; rp[k * 6 + 2] = d.z; rp[k * 6 + 3] = d.x + 3.5; rp[k * 6 + 4] = d.y + L; rp[k * 6 + 5] = d.z;
      rc[k * 6] = d.c.r; rc[k * 6 + 1] = d.c.g; rc[k * 6 + 2] = d.c.b; rc[k * 6 + 3] = 0; rc[k * 6 + 4] = 0; rc[k * 6 + 5] = 0;
    }
    rgeo.attributes.position.needsUpdate = true; rgeo.attributes.color.needsUpdate = true;
    // splashes (only on our floor, in view)
    for (let k = 0; k < SN; k++) {
      const s = sp[k]; s.t += dt * 0.05;
      if (s.t >= 1) { s.t = 0; s.x = cx + rnd(-1100, 1100); s.z = rnd(-500, 520); s.r = rnd(10, 24); }
      const e = s.t, a = (1 - e) * (1 - e) * 0.32, r = s.r * (0.3 + e * 1.4);
      M4.makeScale(r, 1, r); M4.setPosition(s.x, 0.6, s.z); splash.setMatrixAt(k, M4);
      tmpC.setRGB(0.75 * a, 0.8 * a, 0.9 * a); splash.setColorAt(k, tmpC);
      const up = e < 0.35 ? e / 0.35 : 1, fa = e < 0.35 ? (1 - e / 0.35) * 0.5 : 0;
      for (let j = 0; j < 2; j++) {
        const o = (k * 2 + j) * 6, dx = (j ? 1 : -1) * (2 + e * 18);
        cp[o] = s.x + dx * 0.4; cp[o + 1] = 0.5; cp[o + 2] = s.z; cp[o + 3] = s.x + dx; cp[o + 4] = 4 + up * 14 - up * up * 6; cp[o + 5] = s.z;
        ccl[o] = ccl[o + 1] = ccl[o + 2] = 0; ccl[o + 3] = 0.55 * fa; ccl[o + 4] = 0.6 * fa; ccl[o + 5] = 0.7 * fa;
      }
    }
    splash.instanceMatrix.needsUpdate = true; splash.instanceColor.needsUpdate = true;
    crownG.attributes.position.needsUpdate = true; crownG.attributes.color.needsUpdate = true;
  }

  function dispose() {
    group.parent && group.parent.remove(group);
    group.traverse(o => { if (o.geometry) owned.geo.add(o.geometry); if (o.material) [].concat(o.material).forEach(m => owned.mat.add(m)); });
    owned.rt.forEach(r => r.dispose && r.dispose());
    owned.geo.forEach(g => g.dispose()); owned.mat.forEach(m => m.dispose()); owned.tex.forEach(t => t.dispose());
    BOXG.dispose();
    envScene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }

  return { group, key, front, rims, fog, exposure: 1.0, bloom: { strength: 0.42, radius: 0.45, threshold: 0.88 }, envScene, envIntensity: 0.55, tick, dispose, mirror };
}
