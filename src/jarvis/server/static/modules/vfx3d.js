// Paragon Clash: 3D combat effects. Pure presentation: reads the fight state (G.fx, G.proj, G.sup, fighters) and
// draws sparks, embers, dust, smoke, debris, flashes, shockwaves, limb/weapon trails, beams, the black hole, missiles
// and KO bursts inside the 3D scene (depth-tested, so effects sit around the fighters instead of on top of them).
//
//   const vfx = createVFX({ T, scene, cam, R, A, col, V, GLOW_TEX });
//   vfx.onFx(entry, attackerOrNull)  once per new G.fx entry
//   vfx.trail(fighter, hero)         per fighter per frame, after hero.update
//   vfx.onKO(fighter)                once when a round ends by KO
//   vfx.tick(dtSeconds)              every render (after the calls above)
//   vfx.shake() -> [x, y]            smooth camera shake in screen pixels (from G.shake)
//   vfx.clear(), vfx.dispose()
//
// No per-frame allocation: every particle lives in two fixed-size instanced pools, rings/ribbons/beams are pooled meshes.

export function createVFX(ctx) {
  const { T, scene, A } = ctx;
  const G = A.G, GROUND = A.GROUND;
  const tmpC = new T.Color(), v0 = new T.Vector3(), v1 = new T.Vector3(), v2 = new T.Vector3();
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const wy = (gy) => GROUND - gy; // game y (down) -> world y (up)
  const RGB = new Map();
  const rgb = (hex) => { let v = RGB.get(hex); if (!v) { tmpC.set(hex || '#ffffff'); v = [tmpC.r, tmpC.g, tmpC.b]; RGB.set(hex, v); } return v; };
  const glowOf = (f) => (f && f.def && f.def.c && f.def.c.glow) || '#ffffff';
  const objs = [];
  // effects live on layer 1, which only the main camera sees: the wet-floor Reflector's camera renders layer 0,
  // so effects are not drawn a second time into the reflection (a big fill-rate saving in software GL)
  ctx.cam.layers.enable(1);
  const add = (o, reflect) => { if (!reflect && !o.isLight) o.layers.set(1); scene.add(o); objs.push(o); return o; };

  // ------------------------------------------------------------------ shared GLSL
  const NOISE = `
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }`;

  // ------------------------------------------------------------------ particle pools
  // kinds: 0 glow, 1 spark (streak along velocity, head at the particle), 2 smoke, 3 debris, 4 ray (from the centre out),
  //        5 ember (glow that flickers), 6 lens (tapered both ends: slashes, afterimage limbs), 7 confetti
  const K = { GLOW: 0, SPARK: 1, SMOKE: 2, DEBRIS: 3, RAY: 4, EMBER: 5, LENS: 6, CONF: 7 };
  const STRIDE = 26;
  // field offsets
  const X = 0, Y = 1, Z = 2, VX = 3, VY = 4, VZ = 5, AGE = 6, LIFE = 7, W0 = 8, W1 = 9, STR = 10, KIND = 11, ROT = 12, SPIN = 13,
    CR = 14, CG = 15, CB = 16, A0 = 17, DRAG = 18, GRAV = 19, LEN = 20, HEAT = 21, SEED = 22, DELAY = 23, FLOOR = 24, GROW = 25;
  const PV = `
    attribute vec3 iPos; attribute vec4 iVel; attribute vec4 iShape; attribute vec4 iCol;
    varying vec2 vP; varying vec4 vCol; varying float vKind; varying float vHeat; varying float vSeed;
    void main(){
      vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
      float kind = iShape.z;
      vec2 dir = vec2(cos(iShape.w), sin(iShape.w));
      if (kind > 0.5 && kind < 1.5) { vec3 vv = (modelViewMatrix * vec4(iVel.xyz, 0.0)).xyz; float s = length(vv.xy); if (s > 1e-3) dir = vv.xy / s; }
      vec2 perp = vec2(-dir.y, dir.x);
      float hw = iShape.x * 0.5, hl = max(iShape.y, iShape.x) * 0.5;
      vec2 off = dir * position.x * hl + perp * position.y * hw;
      if (kind > 0.5 && kind < 1.5) off -= dir * (hl - hw);
      if (kind > 3.5 && kind < 4.5) off += dir * hl;
      mv.xy += off;
      vP = position.xy; vCol = iCol; vKind = kind; vHeat = iVel.w; vSeed = fract(iShape.w * 0.1591);
      gl_Position = projectionMatrix * mv;
    }`;
  const PF = `
    varying vec2 vP; varying vec4 vCol; varying float vKind; varying float vHeat; varying float vSeed;
    ${NOISE}
    void main(){
      vec2 p = vP; float a = 0.0; vec3 c = vCol.rgb; float mx = max(c.r, max(c.g, c.b));
      if (vKind < 0.5 || (vKind > 4.5 && vKind < 5.5)) {          // glow / ember
        float r2 = dot(p, p);
        a = max(0.0, 1.0 - r2); a = a * a * (0.3 + 0.7 * exp(-r2 * 5.0));
        c = mix(c, vec3(mx * 1.15), vHeat * exp(-r2 * 9.0));
      } else if (vKind < 1.5 || (vKind > 3.5 && vKind < 4.5)) {   // spark / ray: needle
        float along = p.x * 0.5 + 0.5;
        float prof = vKind < 1.5 ? along : 1.0 - along * 0.92;
        float q = abs(p.y) / max(prof, 1e-3);
        a = (1.0 - smoothstep(0.35, 1.0, q)) * (vKind < 1.5 ? smoothstep(0.0, 0.5, along) : 1.0 - along * along);
        c = mix(c, vec3(mx * 1.2), vHeat * (1.0 - smoothstep(0.0, 0.45, q)));
      } else if (vKind < 2.5) {                                   // smoke
        float r = length(p);
        float n = vnoise(p * 2.1 + vSeed * 37.0) * 0.6 + vnoise(p * 4.3 - vSeed * 19.0) * 0.4;
        a = (1.0 - smoothstep(0.15, 1.0, r + (n - 0.5) * 0.8)) * (0.75 + 0.25 * n);
        c *= 0.8 + 0.4 * (p.y * 0.5 + 0.5);
      } else if (vKind < 3.5) {                                   // debris chunk
        float d = max(abs(p.x) * 0.95 + abs(p.y) * 0.45, abs(p.y) * 1.05 + abs(p.x) * 0.25 + (vSeed - 0.5) * 0.3 * p.x);
        a = 1.0 - smoothstep(0.72, 0.84, d);
        c *= 0.65 + 0.6 * (p.y * 0.5 + 0.5);
      } else if (vKind < 6.5) {                                   // lens: tapered both ends
        float w = 1.0 - p.x * p.x;
        float q = abs(p.y) / max(w, 1e-3);
        a = (1.0 - smoothstep(0.3, 1.0, q)) * smoothstep(0.0, 0.15, w);
        c = mix(c, vec3(mx * 1.2), vHeat * (1.0 - smoothstep(0.0, 0.35, q)));
      } else {                                                    // confetti
        a = step(abs(p.x), 0.9) * step(abs(p.y), 0.55);
        c *= 0.7 + 0.5 * step(0.0, p.y);
      }
      a *= vCol.a;
      if (a < 0.004) discard;
      gl_FragColor = vec4(c, a);
    }`;
  function makePool(cap, additive, order) {
    const base = new T.PlaneGeometry(2, 2);
    const geo = new T.InstancedBufferGeometry();
    geo.index = base.index; geo.setAttribute('position', base.attributes.position);
    const at = (n) => { const a = new T.InstancedBufferAttribute(new Float32Array(cap * n), n); a.setUsage(T.DynamicDrawUsage); return a; };
    const aPos = at(3), aVel = at(4), aShape = at(4), aCol = at(4);
    geo.setAttribute('iPos', aPos); geo.setAttribute('iVel', aVel); geo.setAttribute('iShape', aShape); geo.setAttribute('iCol', aCol);
    geo.instanceCount = 0;
    const mat = new T.ShaderMaterial({ vertexShader: PV, fragmentShader: PF, transparent: true, depthWrite: false, depthTest: true,
      blending: additive ? T.AdditiveBlending : T.NormalBlending, fog: false });
    const mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = order;
    add(mesh);
    return { cap, n: 0, d: new Float32Array(cap * STRIDE), geo, mesh, mat, base, aPos, aVel, aShape, aCol, attrs: [aPos, aVel, aShape, aCol], additive };
  }
  const ADD = makePool(2400, true, 6);   // light: sparks, flashes, embers, energy
  const ALP = makePool(700, false, 5);   // matter: dust, smoke, debris, confetti

  // spawn scratch (filled by sp(), consumed by emit())
  const S = new Float32Array(STRIDE);
  function sp(kind, x, y, z) {
    S.fill(0); S[KIND] = kind; S[X] = x; S[Y] = y; S[Z] = z; S[LIFE] = 20; S[W0] = 10; S[W1] = -1; S[CR] = S[CG] = S[CB] = 1; S[A0] = 1;
    S[DRAG] = 0.94; S[SEED] = Math.random() * 6.283; S[ROT] = S[SEED]; S[GROW] = 1; return S;
  }
  const vel = (vx, vy, vz) => { S[VX] = vx; S[VY] = vy; S[VZ] = vz; };
  const colr = (c, k = 1, a = 1) => { S[CR] = c[0] * k; S[CG] = c[1] * k; S[CB] = c[2] * k; S[A0] = a; };
  function emit(P) {
    let i = P.n;
    if (i >= P.cap) i = (Math.random() * P.cap) | 0; else P.n++;
    if (S[W1] < 0) S[W1] = S[W0];
    P.d.set(S, i * STRIDE);
  }

  function stepPool(P, dt) {
    const d = P.d;
    for (let i = 0; i < P.n;) {
      const o = i * STRIDE;
      if (d[o + DELAY] > 0) { d[o + DELAY] -= dt; i++; continue; }
      d[o + AGE] += dt;
      if (d[o + AGE] >= d[o + LIFE]) { P.n--; if (i !== P.n) d.copyWithin(o, P.n * STRIDE, P.n * STRIDE + STRIDE); continue; }
      const dr = Math.pow(d[o + DRAG], dt);
      d[o + VX] *= dr; d[o + VY] *= dr; d[o + VZ] *= dr;
      d[o + VY] -= d[o + GRAV] * dt;
      d[o + X] += d[o + VX] * dt; d[o + Y] += d[o + VY] * dt; d[o + Z] += d[o + VZ] * dt;
      d[o + ROT] += d[o + SPIN] * dt;
      if (d[o + FLOOR] > 0 && d[o + Y] < d[o + FLOOR]) { d[o + Y] = d[o + FLOOR]; d[o + VY] = -d[o + VY] * 0.3; d[o + VX] *= 0.55; d[o + VZ] *= 0.55; d[o + SPIN] *= 0.5; }
      i++;
    }
  }
  function uploadPool(P) {
    const d = P.d, pos = P.aPos.array, vl = P.aVel.array, sh = P.aShape.array, cl = P.aCol.array;
    let n = 0;
    for (let i = 0; i < P.n; i++) {
      const o = i * STRIDE;
      if (d[o + DELAY] > 0) continue;
      const u = d[o + AGE] / d[o + LIFE], kind = d[o + KIND];
      let w = d[o + W0] + (d[o + W1] - d[o + W0]) * (1 - Math.pow(1 - u, d[o + GROW] > 0 ? 2.2 : 1)), len = d[o + LEN], al;
      const vx = d[o + VX], vy = d[o + VY], vz = d[o + VZ];
      switch (kind) {
        case 0: al = (1 - u) * (1 - u); break;
        case 1: { const s = Math.sqrt(vx * vx + vy * vy); len = w + s * d[o + STR]; al = 1 - u * u; w *= 1 - u * 0.4; break; }
        case 2: al = Math.min(1, u * 7) * (1 - u) * (1 - u * 0.3); break;
        case 3: case 7: al = 1 - clamp((u - 0.75) * 4, 0, 1); break;
        case 4: al = Math.pow(1 - u, 1.6); len *= 0.55 + 0.45 * (1 - Math.pow(1 - u, 3)); w *= 1 - u * 0.6; break;
        case 5: al = (1 - u) * (0.55 + 0.45 * Math.sin(d[o + SEED] * 3 + d[o + AGE] * 0.9)); break;
        case 6: al = u < 0.2 ? 1 : Math.pow((1 - u) / 0.8, 1.4); len *= 0.35 + 0.65 * Math.min(1, u * 5); break;
        default: al = 1;
      }
      const a = al * d[o + A0];
      if (a <= 0.003) continue;
      pos[n * 3] = d[o + X]; pos[n * 3 + 1] = d[o + Y]; pos[n * 3 + 2] = d[o + Z];
      vl[n * 4] = vx; vl[n * 4 + 1] = vy; vl[n * 4 + 2] = vz; vl[n * 4 + 3] = d[o + HEAT];
      sh[n * 4] = w; sh[n * 4 + 1] = len; sh[n * 4 + 2] = kind; sh[n * 4 + 3] = d[o + ROT];
      cl[n * 4] = d[o + CR]; cl[n * 4 + 1] = d[o + CG]; cl[n * 4 + 2] = d[o + CB]; cl[n * 4 + 3] = a;
      n++;
    }
    P.geo.instanceCount = n;
    for (const at of P.attrs) { at.clearUpdateRanges(); if (n) { at.addUpdateRange(0, n * at.itemSize); at.needsUpdate = true; } }
    return n;
  }

  // ------------------------------------------------------------------ shockwave rings (floor and air)
  const RV = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const RF = `
    uniform vec3 uCol; uniform float uR, uW, uA, uSeed, uFloor; varying vec2 vP;
    void main(){
      float r = length(vP); if (r > 1.0) discard;
      float d = (r - uR) / uW;
      float ring = exp(-d * d);
      float ang = atan(vP.y, vP.x);
      float br = 0.7 + 0.3 * sin(ang * 9.0 + uSeed) * sin(ang * 4.0 - uSeed * 2.0);
      float inner = uFloor * smoothstep(uR, 0.0, r) * 0.06 * step(r, uR);
      float a = (ring * br + inner) * uA;
      gl_FragColor = vec4(uCol * (1.0 + ring * 0.5), a);
    }`;
  const RING_GEO = new T.PlaneGeometry(2, 2);
  const rings = [];
  for (let i = 0; i < 12; i++) {
    const m = new T.Mesh(RING_GEO, new T.ShaderMaterial({ vertexShader: RV, fragmentShader: RF, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
      uniforms: { uCol: { value: new T.Color() }, uR: { value: 0 }, uW: { value: 0.05 }, uA: { value: 0 }, uSeed: { value: 0 }, uFloor: { value: 0 } } }));
    m.visible = false; m.frustumCulled = false; m.renderOrder = 7; add(m);
    rings.push({ m, u: m.material.uniforms, age: 0, life: 1, r: 1, a: 0, w: 0.05, delay: 0 });
  }
  let ringNext = 0;
  function ring(x, y, z, r, c, life, opts) {
    const R = rings[ringNext++ % rings.length];
    R.age = 0; R.life = life; R.r = r; R.a = (opts && opts.a) || 1; R.w = (opts && opts.w) || 0.06; R.delay = (opts && opts.delay) || 0;
    R.m.position.set(x, y, z); R.m.scale.setScalar(r);
    const floor = opts && opts.floor;
    if (floor) R.m.rotation.set(-Math.PI / 2, 0, 0); else R.m.rotation.set(rnd(-0.35, 0.35), (opts && opts.yaw) || rnd(-0.6, 0.6), 0);
    R.u.uFloor.value = floor ? 1 : 0; R.u.uSeed.value = Math.random() * 6;
    const k = (opts && opts.k) || 1.6, cc = rgb(c); R.u.uCol.value.setRGB(cc[0] * k, cc[1] * k, cc[2] * k);
    R.m.visible = false; R.live = true;
  }
  function stepRings(dt) {
    for (const R of rings) {
      if (!R.live) continue;
      if (R.delay > 0) { R.delay -= dt; continue; }
      R.age += dt; const u = R.age / R.life;
      if (u >= 1) { R.live = false; R.m.visible = false; continue; }
      R.m.visible = true;
      R.u.uR.value = 0.95 * (1 - Math.pow(1 - u, 3));
      R.u.uW.value = R.w * (1 - u * 0.6) + 0.008;
      R.u.uA.value = R.a * Math.pow(1 - u, 1.5);
    }
  }

  // ------------------------------------------------------------------ lights (fixed count: no shader recompiles)
  const lights = [0, 1, 2].map(() => add(new T.PointLight(0xffffff, 0, 1200, 2)));
  const lightK = [0.7, 0.7, 0.7];
  let lightNext = 0;
  function flashLight(x, y, z, c, intensity, keep = 0.7) {
    // reuse the dimmest light so a small hit never steals a super's light
    let best = 0; for (let i = 1; i < 3; i++) if (lights[i].intensity < lights[best].intensity) best = i;
    const L = lights[best]; lightNext++;
    L.color.set(c).lerp(tmpC.set('#ffffff'), 0.3); L.position.set(x, y, z); L.intensity = Math.max(L.intensity * 0.5, intensity); lightK[best] = keep;
  }
  const fxLight = add(new T.PointLight(0xffffff, 0, 900, 2)); // follows beams, holes and projectiles

  // ------------------------------------------------------------------ flash plane: lights up the arena BEHIND the fighters
  const flashPlane = add(new T.Mesh(new T.PlaneGeometry(30000, 20000), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, fog: false })));
  flashPlane.position.z = -180; flashPlane.renderOrder = 2; flashPlane.visible = false;
  let flashCol = '#ffffff';

  // ------------------------------------------------------------------ ribbons (limb and weapon trails)
  const NS = 12, NSEG = 28; // history samples, rendered segments
  const TV = `attribute vec2 aUv; varying vec2 vUv; void main(){ vUv = aUv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const TF = `
    uniform vec3 uCol; uniform float uA, uTime; varying vec2 vUv;
    ${NOISE}
    void main(){
      float across = clamp(1.0 - abs(vUv.y), 0.0, 1.0); // [nan-guard] pow() of a negative is NaN on real GPUs
      float fade = pow(clamp(1.0 - vUv.x, 0.0, 1.0), 1.4);
      float core = pow(across, 6.0);
      float n = 0.75 + 0.25 * vnoise(vec2(vUv.x * 9.0 - uTime * 0.4, vUv.y * 2.0));
      float a = (pow(across, 1.6) * 0.55 * n + core * 0.7) * fade * uA;
      if (a < 0.004) discard;
      vec3 c = mix(uCol, vec3(max(uCol.r, max(uCol.g, uCol.b)) * 1.2), core * fade);
      gl_FragColor = vec4(c, a);
    }`;
  function makeRibbon() {
    const pos = new Float32Array(NSEG * 2 * 3), uv = new Float32Array(NSEG * 2 * 2), idx = [];
    for (let i = 0; i < NSEG; i++) { uv[i * 4] = i / (NSEG - 1); uv[i * 4 + 1] = 1; uv[i * 4 + 2] = i / (NSEG - 1); uv[i * 4 + 3] = -1; }
    for (let i = 0; i < NSEG - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const geo = new T.BufferGeometry();
    const pa = new T.BufferAttribute(pos, 3); pa.setUsage(T.DynamicDrawUsage);
    geo.setAttribute('position', pa); geo.setAttribute('aUv', new T.BufferAttribute(uv, 2)); geo.setIndex(idx);
    const mat = new T.ShaderMaterial({ vertexShader: TV, fragmentShader: TF, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
      uniforms: { uCol: { value: new T.Color() }, uA: { value: 0 }, uTime: { value: 0 } } });
    const m = new T.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 8; m.visible = false; add(m);
    const H = []; for (let i = 0; i < NS; i++) H.push({ a: new T.Vector3(), b: new T.Vector3(), t: -1e9 });
    return { m, geo, pa, H, head: 0, count: 0, limb: -1, prev: [new T.Vector3(), new T.Vector3(), new T.Vector3(), new T.Vector3()], hasPrev: false, weapon: false, width: 20, ttl: 7, alpha: 1, lastT: -1, on: false };
  }
  const ribbons = [makeRibbon(), makeRibbon()];
  const HEAVY = { H: 1, HF: 1, SW: 1, JH: 1, L3: 1, GR: 1 };
  const cand = [new T.Vector3(), new T.Vector3(), new T.Vector3(), new T.Vector3()];
  let clock = 0; // sim time in game ticks

  function limbPoints(f, hero) {
    if (hero && hero.fists && hero.feet) { cand[0].copy(hero.fists[0]); cand[1].copy(hero.fists[1]); cand[2].copy(hero.feet[0]); cand[3].copy(hero.feet[1]); return; }
    const sk = A.skel(f, f.pose || A.POSE.idle);
    const P = [sk.h1, sk.h2, sk.f1, sk.f2];
    for (let i = 0; i < 4; i++) cand[i].set(f.x + P[i][0], wy(f.y + P[i][1]), 18);
    if (hero && hero.fists) { cand[0].copy(hero.fists[0]); cand[1].copy(hero.fists[1]); }
  }
  function trail(f, hero) {
    const rb = ribbons[(f.i | 0) & 1];
    const m = f.move, sup = G.sup;
    let mode = 0;
    if (f.st === 'attack' && m && !m.proj && !m.beam && !m.teleport && !m.throwProp && f.mf >= m.s - 1 && f.mf < m.s + m.a + 2) mode = m.key === 'SP' ? 3 : HEAVY[m.key] ? 2 : 1;
    if (f.st === 'super' && sup && sup.A === f && (sup.ph === 'go' || sup.ph === 'cine') && f.id !== 'volt' && f.id !== 'graven') mode = 3;
    const weapon = !!(hero && hero.blade && hero.blade.visible && mode);
    limbPoints(f, hero);
    if (mode) {
      if (rb.limb < 0 && !weapon) {
        // lock onto the limb that is moving fastest (relative to the hips), as the 2D swoosh does
        if (rb.hasPrev) { let best = -1, bi = -1; for (let i = 0; i < 4; i++) { const d = cand[i].distanceToSquared(rb.prev[i]); if (d > best) { best = d; bi = i; } } if (best > 36) rb.limb = bi; }
      }
      if (weapon) rb.limb = 9; else if (rb.limb >= 4) rb.limb = -1; // blade put away mid-move: back to limb tracking
      if (rb.limb >= 0 && clock !== rb.lastT) {
        rb.lastT = clock;
        const s = rb.H[rb.head = (rb.head + 1) % NS]; s.t = clock;
        if (weapon) { hero.blade.updateWorldMatrix(true, false); s.a.set(-0.3, 0, 0); hero.blade.localToWorld(s.a); s.b.set(0.5, 0, 0); hero.blade.localToWorld(s.b); }
        else s.a.copy(cand[rb.limb]);
        rb.count = Math.min(NS, rb.count + 1);
        rb.weapon = weapon; rb.width = mode === 1 ? 9 : mode === 2 ? 22 : 30; rb.alpha = mode === 1 ? 0.45 : mode === 2 ? 0.8 : 1; rb.ttl = mode === 1 ? 5 : 8;
        rb.m.material.uniforms.uCol.value.set(mode === 1 ? '#fff4d8' : glowOf(f)).multiplyScalar(mode === 1 ? 1.0 : 1.7);
        rb.on = true;
      }
    } else rb.limb = -1;
    for (let i = 0; i < 4; i++) rb.prev[i].copy(cand[i]);
    rb.hasPrev = true;
  }
  const LIVE = new Array(NS); let liveN = 0;
  const q = (k) => LIVE[k < 0 ? 0 : k > liveN - 1 ? liveN - 1 : k];
  const cr = (a, b, c, d, t) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  function buildRibbon(rb) {
    if (!rb.on) { rb.m.visible = false; return; }
    // collect live samples newest -> oldest
    let n = 0;
    for (let k = 0; k < rb.count; k++) { const s = rb.H[(rb.head - k + NS) % NS]; if (clock - s.t <= rb.ttl) LIVE[n++] = s; else break; }
    if (n < 2) { rb.m.visible = false; if (!n) rb.on = false; return; }
    rb.m.visible = true;
    const pos = rb.pa.array, live = LIVE;
    const ageHead = clock - live[0].t;
    liveN = n;
    for (let j = 0; j < NSEG; j++) {
      const u = j / (NSEG - 1), fi = u * (n - 1), i = Math.min(n - 2, Math.floor(fi)), t = fi - i;
      const A0 = q(i - 1), B0 = q(i), C0 = q(i + 1), D0 = q(i + 2);
      const ax = cr(A0.a.x, B0.a.x, C0.a.x, D0.a.x, t), ay = cr(A0.a.y, B0.a.y, C0.a.y, D0.a.y, t), az = cr(A0.a.z, B0.a.z, C0.a.z, D0.a.z, t);
      let bx, by, bz;
      if (rb.weapon) { bx = cr(A0.b.x, B0.b.x, C0.b.x, D0.b.x, t); by = cr(A0.b.y, B0.b.y, C0.b.y, D0.b.y, t); bz = cr(A0.b.z, B0.b.z, C0.b.z, D0.b.z, t); }
      else {
        // camera-facing strip around the limb path
        const nx = q(i + 1).a.x - q(i).a.x, ny = q(i + 1).a.y - q(i).a.y;
        const l = Math.hypot(nx, ny) || 1, wv = rb.width * (1 - u * 0.75) * 0.5;
        const px = -ny / l * wv, py = nx / l * wv;
        bx = ax - px; by = ay - py; bz = az; pos[j * 6] = ax + px; pos[j * 6 + 1] = ay + py; pos[j * 6 + 2] = az;
        pos[j * 6 + 3] = bx; pos[j * 6 + 4] = by; pos[j * 6 + 5] = bz; continue;
      }
      pos[j * 6] = bx; pos[j * 6 + 1] = by; pos[j * 6 + 2] = bz; pos[j * 6 + 3] = ax; pos[j * 6 + 4] = ay; pos[j * 6 + 5] = az;
    }
    rb.pa.needsUpdate = true;
    rb.m.material.uniforms.uA.value = rb.alpha * clamp(1 - ageHead / rb.ttl, 0, 1);
    rb.m.material.uniforms.uTime.value = clock;
  }

  // ------------------------------------------------------------------ beams (Voltcase), black hole and orb (Graven)
  const BF = `
    uniform vec3 uCol; uniform float uA, uTime, uLen; varying vec2 vUv;
    ${NOISE}
    void main(){
      float y = abs(vUv.y * 2.0 - 1.0), x = vUv.x;
      float n = vnoise(vec2(x * uLen * 0.012 - uTime * 0.55, vUv.y * 4.0)) * 0.6 + vnoise(vec2(x * uLen * 0.03 - uTime * 1.3, vUv.y * 9.0)) * 0.4;
      float core = exp(-y * y * 40.0);
      float glow = exp(-y * y * 4.0) * (0.45 + 0.55 * n);
      float fade = smoothstep(0.0, 0.03, x) * (1.0 - smoothstep(0.96, 1.0, x));
      vec3 c = uCol * glow * 1.1 + mix(uCol, vec3(1.0), 0.6) * core * 1.25;
      float a = (glow * 0.7 + core) * fade * uA;
      if (a < 0.004) discard;
      gl_FragColor = vec4(c, a);
    }`;
  const beam = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShaderMaterial({ vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: BF, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
    uniforms: { uCol: { value: new T.Color('#7fe0ff') }, uA: { value: 0 }, uTime: { value: 0 }, uLen: { value: 600 } } }));
  beam.frustumCulled = false; beam.visible = false; beam.renderOrder = 8; add(beam, true);
  // black hole: an opaque dark core sitting BEHIND the victim, with a tilted accretion disk around them
  const holeCore = add(new T.Mesh(new T.SphereGeometry(1, 32, 16), new T.MeshBasicMaterial({ color: 0x000000, fog: false })));
  holeCore.visible = false;
  const DF = `
    uniform vec3 uCol; uniform float uA, uTime; varying vec2 vUv;
    ${NOISE}
    void main(){
      vec2 p = vUv * 2.0 - 1.0; float r = length(p); if (r > 1.0 || r < 0.32) discard;
      float ang = atan(p.y, p.x);
      float sw = vnoise(vec2(ang * 3.0 + uTime * 0.12 + r * 6.0, r * 5.0 - uTime * 0.05)) ;
      float band = smoothstep(0.32, 0.45, r) * (1.0 - smoothstep(0.55, 1.0, r));
      float a = band * (0.35 + 0.65 * sw) * uA;
      vec3 c = mix(uCol, vec3(1.0, 0.92, 1.0), (1.0 - smoothstep(0.36, 0.55, r)) * 0.8) * (1.0 + 1.2 * (1.0 - smoothstep(0.35, 0.6, r)));
      gl_FragColor = vec4(c, a);
    }`;
  const disk = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({ vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: DF, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
    uniforms: { uCol: { value: new T.Color('#c77dff').multiplyScalar(1.4) }, uA: { value: 0 }, uTime: { value: 0 } } }));
  disk.frustumCulled = false; disk.visible = false; disk.renderOrder = 8; add(disk);
  const orbCore = add(new T.Mesh(new T.SphereGeometry(1, 20, 12), new T.MeshBasicMaterial({ color: 0x07020d, fog: false })));
  orbCore.visible = false;

  // ------------------------------------------------------------------ effect recipes
  const WHITE = [1, 1, 1];
  const mixc = (c, k, out) => { out[0] = c[0] + (1 - c[0]) * k; out[1] = c[1] + (1 - c[1]) * k; out[2] = c[2] + (1 - c[2]) * k; return out; };
  const tc = [0, 0, 0];
  function sparkBurst(x, y, z, c, n, speed, opts = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = rnd(speed * 0.3, speed), el = rnd(-0.8, 0.8);
      sp(K.SPARK, x, y, z + rnd(-10, 10)); vel(Math.cos(a) * v * Math.cos(el), Math.sin(a) * v * Math.cos(el) + 1.5, Math.sin(el) * v);
      S[LIFE] = rnd(10, 20) * (opts.life || 1); S[W0] = opts.w || 3; S[STR] = opts.str || 2.4; S[GRAV] = 0.35; S[DRAG] = 0.93; S[HEAT] = 0.8;
      colr(c, opts.k || 2.2, 1); emit(ADD);
    }
  }
  function embers(x, y, z, c, n, spread, opts = {}) {
    for (let i = 0; i < n; i++) {
      sp(K.EMBER, x + rnd(-spread, spread), y + rnd(-spread, spread) * 0.7, z + rnd(-spread, spread) * 0.6);
      vel(rnd(-2, 2) * (opts.v || 1), rnd(0.5, 3) * (opts.v || 1), rnd(-1.5, 1.5));
      S[LIFE] = rnd(24, 50) * (opts.life || 1); S[W0] = rnd(4, 9); S[W1] = S[W0] * 0.4; S[GRAV] = -0.03; S[DRAG] = 0.95; S[HEAT] = 0.5;
      colr(c, opts.k || 2.0, 0.9); emit(ADD);
    }
  }
  function motes(x, y, z, c, n, speed, opts = {}) { // energy motes radiating out (hero colour)
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, el = rnd(-1, 1), v = rnd(speed * 0.4, speed);
      sp(K.GLOW, x, y, z); vel(Math.cos(a) * v, Math.sin(a) * v, el * v * 0.8);
      S[LIFE] = rnd(14, 26) * (opts.life || 1); S[W0] = rnd(6, 13) * (opts.size || 1); S[W1] = S[W0] * 0.3; S[DRAG] = 0.9; S[HEAT] = 0.6;
      colr(c, opts.k || 1.8, 0.85); emit(ADD);
    }
  }
  function flash(x, y, z, c, size, life, k = 1.6, whiten = 0.45) {
    sp(K.GLOW, x, y, z); S[LIFE] = life; S[W0] = size * 0.55; S[W1] = size; S[HEAT] = 1; colr(mixc(c, whiten, tc), k, 1); emit(ADD);
  }
  function rays(x, y, z, c, n, len, w, life, k = 1.8) {
    const off = Math.random() * 6.283;
    for (let i = 0; i < n; i++) {
      sp(K.RAY, x, y, z + 2); S[ROT] = off + (i / n) * 6.283 + rnd(-0.25, 0.25); S[LEN] = len * rnd(0.6, 1.15); S[W0] = w * rnd(0.7, 1.2); S[LIFE] = life; S[HEAT] = 1;
      colr(mixc(c, 0.35, tc), k, 0.95); emit(ADD);
    }
  }
  function smoke(x, y, z, size, n, opts = {}) {
    const c = opts.c || DUSTC;
    for (let i = 0; i < n; i++) {
      sp(K.SMOKE, x + rnd(-size, size) * 0.5, y + rnd(0, size * 0.3), z + rnd(-size, size) * 0.5);
      const a = Math.random() * 6.283; vel(Math.cos(a) * rnd(0.5, 2.5) * (opts.v || 1), rnd(0.2, 1.4) * (opts.up || 1), Math.sin(a) * rnd(0.5, 2) * (opts.v || 1));
      S[LIFE] = rnd(28, 50) * (opts.life || 1); S[W0] = size * rnd(0.6, 1); S[W1] = size * rnd(1.8, 2.6); S[DRAG] = 0.93; S[GRAV] = -0.015; S[SPIN] = rnd(-0.03, 0.03);
      colr(c, 1, (opts.a || 0.32) * rnd(0.7, 1)); emit(ALP);
    }
  }
  function debris(x, y, z, n, power, opts = {}) {
    const c = opts.c || DEBRISC;
    for (let i = 0; i < n; i++) {
      sp(K.DEBRIS, x + rnd(-20, 20), y + 2, z + rnd(-30, 30));
      const a = rnd(0.25, Math.PI - 0.25); vel(Math.cos(a) * rnd(1, 5) * power, Math.sin(a) * rnd(3, 8) * power, rnd(-3, 3) * power);
      S[LIFE] = rnd(30, 55); S[W0] = rnd(3, 8) * (opts.size || 1); S[GRAV] = 0.45; S[DRAG] = 0.98; S[SPIN] = rnd(-0.4, 0.4); S[FLOOR] = 2;
      colr(c, rnd(0.7, 1.2), 1); emit(ALP);
    }
  }
  let DUSTC = [0.42, 0.42, 0.47], DEBRISC = [0.22, 0.22, 0.25];

  // ---- impact by tier: 0 block, 1 light, 2 heavy, 3 special, 4 super hit, 5 super finish
  function onHit(info) {
    const x = info.x, y = wy(info.y), z = 36, tier = info.tier | 0;
    const c = rgb(info.col || '#ffffff'), ec = rgb(info.energy || info.col || '#ffffff');
    if (tier === 0) { // guard: a cool blue shield ripple, no light spill on the defender
      flash(x, y, z, c, 70, 5, 1.2, 0.3);
      ring(x, y, z - 4, 56, '#9fd7ff', 10, { a: 0.9, w: 0.08, k: 1.3, yaw: (info.face || 1) * 0.9 });
      flashLight(x, y, 240, '#9fd7ff', 0.2e5, 0.6);
      return;
    }
    const T_ = [null,
      { fl: 62, fll: 5, ray: 4, rl: 55, rw: 7, li: 0.11e5 },  // impact lights: a hot kick on the contact, not a white-out of the victim
      { fl: 120, fll: 7, ray: 6, rl: 115, rw: 11, li: 0.22e5 },
      { fl: 140, fll: 7, ray: 7, rl: 135, rw: 12, li: 0.3e5 },
      { fl: 120, fll: 6, ray: 5, rl: 95, rw: 8, li: 0.16e5 },
      { fl: 180, fll: 7, ray: 9, rl: 200, rw: 15, li: 0.5e5 }][tier];
    // the big glow sits BEHIND the contact point: the body occludes it, so it reads as a halo around the silhouette;
    // only a small hot core is drawn in front (none for the rapid super hits, which would otherwise bury the victim)
    flash(x, y, -30, tier >= 3 ? ec : c, T_.fl, T_.fll, tier >= 3 ? 1.6 : 1.4, tier >= 3 ? 0.3 : 0.45);
    if (tier !== 4) flash(x, y, z, c, T_.fl * 0.32, T_.fll - 1, 1.6, 0.6);
    rays(x, y, z, tier >= 3 ? ec : c, T_.ray, T_.rl, T_.rw, T_.fll + 1, tier >= 3 ? 2.0 : 1.7);
    flashLight(x, y, 250, tier >= 3 ? info.energy || info.col : info.col, T_.li, tier >= 5 ? 0.8 : 0.58);
    if (tier >= 2) embers(x, y, 10, tier >= 3 ? ec : c, tier >= 5 ? 26 : 6, 30, { v: tier >= 5 ? 2.5 : 1.4 });
    if (tier >= 3) motes(x, y, 20, ec, tier >= 5 ? 26 : 12, tier >= 5 ? 9 : 6, { size: tier >= 5 ? 1.5 : 1 });
    if (tier >= 5) { ring(x, y, 20, 230, info.energy || info.col, 18, { a: 0.9, w: 0.05, k: 1.5 }); ring(x, y, 20, 150, '#ffffff', 12, { a: 0.6, w: 0.04, k: 1.2 }); if (G.F.length) shock(x, 300, info.energy || info.col, 26); }
  }
  function shock(x, r, c, life, opts = {}) {
    ring(x, 3, 0, r, c, life, { floor: true, a: opts.a || 0.9, w: 0.045, k: 1.5 });
    smoke(x, 6, 0, 34, opts.dust || 8, { v: 2.2, a: 0.28 });
    debris(x, 2, 0, opts.debris || 8, 1);
  }
  function onKO(f) {
    const x = f.x, y = wy(f.y - 120 * ((f.def && f.def.scale) || 1)), other = G.F.find(o => o !== f), c = glowOf(other), cc = rgb(c);
    flash(x, y, 50, cc, 300, 10, 1.4, 0.4);
    rays(x, y, 40, cc, 12, 320, 16, 14, 1.6);
    sparkBurst(x, y, 30, cc, 46, 15, { life: 2.2, str: 2.6, w: 3.5 });
    embers(x, y, 0, cc, 40, 60, { v: 1.6, life: 2.2 });
    motes(x, y, 20, cc, 30, 10, { life: 1.8, size: 1.5 });
    ring(x, y, 30, 300, c, 26, { a: 1, w: 0.05, k: 1.6 });
    ring(x, y, 30, 200, '#ffffff', 20, { a: 0.6, w: 0.04, k: 1.2, delay: 3 });
    ring(x, 3, 0, 420, c, 34, { floor: true, a: 0.9, w: 0.04, k: 1.5, delay: 2 });
    ring(x, 3, 0, 260, '#ffffff', 26, { floor: true, a: 0.5, w: 0.04, k: 1.2, delay: 6 });
    smoke(x, 6, 0, 40, 10, { v: 2.5, a: 0.3, life: 1.5 });
    flashLight(x, y, 280, c, 1.0e5, 0.9);
    flashCol = c; koGlow = 1;
  }
  let koGlow = 0;

  // ---- map one 2D fx entry to its 3D counterpart
  const fr = { dust: 0, dustX: 0, sparks: 0, shock: 0 };
  function attackerNear(x) {
    let best = null, bd = 1e9;
    for (const f of G.F) { if (!(f.st === 'attack' || f.st === 'super')) continue; const d = Math.abs(f.x - x); if (d < bd) { bd = d; best = f; } }
    return best;
  }
  function onFx(e, atk) {
    const x = e.x, y = wy(e.y);
    switch (e.k) {
      case 'spark': {
        const c = rgb(e.col), sup = G.sup;
        if (sup && sup.A && sup.A.id === 'flailo' && sup.ph === 'cine' && e.life >= 18 && Math.abs(e.vx) < 7) { // confetti tornado
          sp(K.CONF, x, y, rnd(-60, 60)); vel(e.vx * 0.8, -e.vy * 0.8, rnd(-3, 3)); S[LIFE] = e.life * 1.6; S[W0] = rnd(5, 8); S[GRAV] = 0.08; S[DRAG] = 0.96; S[SPIN] = rnd(-0.5, 0.5);
          colr(c, 1.1, 1); emit(ALP); break;
        }
        sp(K.SPARK, x, y, rnd(-8, 30)); const s = Math.hypot(e.vx, e.vy);
        vel(e.vx, -e.vy, rnd(-0.7, 0.7) * s);
        S[LIFE] = e.life; S[W0] = s > 8 ? 3.4 : 2.6; S[STR] = 2.6; S[GRAV] = 0.35; S[DRAG] = 0.94; S[HEAT] = 0.85; colr(c, 2.3, 1); emit(ADD);
        if (Math.random() < 0.25) { sp(K.EMBER, x, y, rnd(-10, 30)); vel(e.vx * 0.4, -e.vy * 0.4 + 0.5, rnd(-1, 1)); S[LIFE] = e.life * 1.8; S[W0] = rnd(3, 6); S[W1] = 1; S[GRAV] = 0.05; S[DRAG] = 0.95; S[HEAT] = 0.5; colr(c, 2, 0.9); emit(ADD); }
        fr.sparks++;
        break;
      }
      case 'star': { // the heart of every hit (burst() emits ring + star + sparks)
        const a = atk || attackerNear(x), sup = G.sup;
        let tier = e.r >= 100 ? 2 : 1;
        if (a && a.move && a.move.key === 'SP') tier = 3;
        if (sup && (sup.ph === 'cine' || sup.ph === 'end')) tier = e.r >= 100 && sup.ph === 'end' && G.flash > 0.3 ? 5 : 4;
        const energy = a ? glowOf(a) : e.col;
        onHit({ x: e.x, y: e.y, tier, col: e.col, energy });
        break;
      }
      case 'ring': {
        if (e.col === '#9fd7ff' && e.r === 70) { const a = attackerNear(x); onHit({ x: e.x, y: e.y, tier: 0, col: e.col, face: a ? -a.face : 1 }); break; }
        // EX / launch / throw rings: a ring of energy in the fight plane
        const big = e.r >= 100;
        ring(x, y, 10, e.r * (big ? 0.95 : 0.8), e.col, e.life * 1.1, { a: big ? 0.85 : 0.6, w: big ? 0.05 : 0.07, k: 1.5 });
        if (e.r >= 110) { motes(x, y, 10, rgb(e.col), 10, 6); }
        break;
      }
      case 'slash': {
        const c = rgb(e.col);
        sp(K.LENS, x, y, 30); S[ROT] = -e.a; S[LEN] = e.r * 2.3; S[W0] = 9 + e.r * 0.05; S[W1] = 4; S[LIFE] = e.life; S[HEAT] = 1; colr(c, 2.0, 1); emit(ADD);
        sp(K.LENS, x, y, 26); S[ROT] = -e.a + 0.06; S[LEN] = e.r * 1.9; S[W0] = 26; S[W1] = 12; S[LIFE] = e.life * 0.8; colr(c, 1.0, 0.35); emit(ADD);
        for (let i = 0; i < 5; i++) { const t = rnd(-1, 1), px = x + Math.cos(-e.a) * e.r * t, py = y + Math.sin(-e.a) * e.r * t; sp(K.SPARK, px, py, rnd(0, 40)); vel(Math.cos(-e.a) * rnd(-6, 6), rnd(-2, 4), rnd(-3, 3)); S[LIFE] = rnd(8, 14); S[W0] = 2.5; S[STR] = 2.4; S[GRAV] = 0.3; S[HEAT] = 0.8; colr(c, 2.2, 1); emit(ADD); }
        break;
      }
      case 'shock': { // ground slam: a shockwave rolling along the floor, debris and dust kicked up
        ring(x, 3, 0, e.r * 1.2, e.col, e.life * 1.15, { floor: true, a: 1, w: 0.05, k: 1.6 });
        if (fr.shock++) break; // stacked shockwaves (Aerion's slam fires three at once): one burst of matter and light
        ring(x, 3, 0, e.r * 0.75, '#ffffff', e.life * 0.8, { floor: true, a: 0.4, w: 0.035, k: 1.2, delay: 2 });
        debris(x, 2, 0, 14, 1.3);
        smoke(x, 8, -20, 40, 8, { v: 3.2, a: 0.22, up: 0.6 });
        sparkBurst(x, 10, 0, rgb(e.col), 10, 10, { life: 1.3 });
        flashLight(x, 60, 220, e.col, 0.35e5, 0.75);
        break;
      }
      case 'blast': { // energy blast: glowing ball, motes, a puff of light
        const c = rgb(e.col);
        flash(x, y, 30, c, e.r * 2.1, e.life, 1.5, 0.3);
        sp(K.GLOW, x, y, 28); S[LIFE] = e.life * 0.5; S[W0] = e.r * 0.5; S[W1] = e.r * 0.8; S[HEAT] = 1; colr(WHITE, 1.4, 0.8); emit(ADD);
        motes(x, y, 20, c, Math.min(18, 6 + (e.r / 12) | 0), 4 + e.r / 30);
        ring(x, y, 20, e.r * 1.1, e.col, e.life * 0.9, { a: 0.55, w: 0.06, k: 1.4 });
        flashLight(x, y, 240, e.col, 0.3e5 + e.r * 200, 0.78);
        break;
      }
      case 'dust': {
        fr.dust++; fr.dustX = x;
        sp(K.SMOKE, x + rnd(-6, 6), Math.max(4, y + 4), rnd(-55, 12)); vel(e.vx * 0.9, -e.vy * 0.6 + 0.3, rnd(-1.2, 1.2));
        S[LIFE] = e.life * 1.7; S[W0] = e.r * 2.2; S[W1] = e.r * 5.2; S[DRAG] = 0.94; S[GRAV] = -0.012; S[SPIN] = rnd(-0.03, 0.03);
        colr(DUSTC, 1, fr.dust > 10 ? 0.18 : 0.28); emit(ALP);
        if (Math.random() < 0.35) debris(x, 2, 0, 1, 0.7, { size: 0.7 });
        break;
      }
      default: break; // text stays 2D
    }
  }

  // ------------------------------------------------------------------ continuous effects (beams, holes, projectiles, supers)
  let lastProjEmit = 0;
  const PROJ_COL = { hook: '#3ff0e0', shuriken: '#ffb347', well: '#c77dff', wave: '#ffd86a', gust: '#ffb21f', prop: '#ff9a3d' };
  function showBeam(x0, y0, x1, w, a, c) {
    const len = Math.abs(x1 - x0); if (len < 4) { beam.visible = false; return; }
    beam.visible = true; beam.position.set((x0 + x1) / 2, y0, 6); beam.scale.set(len, w, 1);
    beam.rotation.set(0, 0, x1 < x0 ? Math.PI : 0);
    const u = beam.material.uniforms; u.uA.value = a; u.uTime.value = clock; u.uLen.value = len; u.uCol.value.set(c).multiplyScalar(1.3);
  }
  function continuous(dt, emitNow) {
    // ---- Voltcase beams (special and super)
    beam.visible = false; let fxL = 0;
    const S_ = G.sup;
    for (const f of G.F) {
      const m = f.move;
      if (f.st === 'attack' && m && m.beam && f.mf >= m.s && f.mf < m.s + m.a) {
        const s = f.def.scale, hx = f.x + f.face * 66 * s, hy = wy(f.y - 180 * s), o = G.F.find(q => q !== f);
        let x1 = hx + f.face * 650 * s;
        if (o && Math.sign(o.x - hx) === f.face && Math.abs(o.x - hx) < 650 * s && Math.abs(wy(o.y - 150 * o.def.scale) - hy) < 110 && o.st !== 'down') x1 = o.x - f.face * 22;
        const k = Math.min(1, (f.mf - m.s + 1) / 2);
        showBeam(hx, hy, x1, 44 * s * k, 0.9, glowOf(f));
        if (emitNow) { flash(hx, hy, 20, rgb(glowOf(f)), 60, 3, 1.4, 0.5); if (x1 !== hx + f.face * 650 * s) { sparkBurst(x1, hy, 30, rgb(glowOf(f)), 2, 8); flash(x1, hy, 34, rgb(glowOf(f)), 70, 3, 1.3, 0.4); } }
        fxL = 1; fxLight.position.set((hx + x1) / 2, hy, 160); fxLight.color.set(glowOf(f));
      }
    }
    if (S_ && S_.beam > 0 && S_.A) {
      const A_ = S_.A, D = S_.D, s = A_.def.scale, hx = A_.x + A_.face * 66 * s, hy = wy(A_.y - 158 * s), big = S_.ph === 'cine';
      let x1 = hx + A_.face * 1400;
      if (D && Math.sign(D.x - hx) === A_.face && Math.abs(D.x - hx) < 1400 && Math.abs(D.y - A_.y) < 220) x1 = D.x - A_.face * (big ? 28 : 22);
      showBeam(hx, hy, x1, (big ? 74 : 46) * S_.beam, Math.min(1, S_.beam * 1.1), glowOf(A_));
      if (emitNow) {
        flash(hx, hy, 24, rgb(glowOf(A_)), big ? 110 : 80, 3, 1.4, 0.5);
        if (x1 !== hx + A_.face * 1400) {
          sparkBurst(x1, hy + rnd(-20, 20), 34, rgb('#bff6ff'), big ? 4 : 2, 11, { str: 2.8 });
          if (Math.random() < 0.5) motes(x1, hy, 30, rgb(glowOf(A_)), 2, 5);
          flash(x1, hy, 38, rgb(glowOf(A_)), big ? 90 : 70, 3, 1.25, 0.35);
        }
      }
      fxL = big ? 1.0 : 0.8; fxLight.position.set((hx + x1) / 2, hy, 180); fxLight.color.set(glowOf(A_));
    }
    // ---- Graven: travelling orb, then the pocket black hole
    orbCore.visible = false; holeCore.visible = false; disk.visible = false;
    if (S_ && S_.orb != null && S_.ph === 'go') {
      const ox = S_.orb, oy = wy(S_.A.y - 120);
      orbCore.visible = true; orbCore.position.set(ox, oy, 0); orbCore.scale.setScalar(17);
      if (emitNow) { flash(ox, oy, -6, rgb('#c77dff'), 120, 4, 1.3, 0.1); for (let i = 0; i < 2; i++) { const a = Math.random() * 6.283; sp(K.GLOW, ox + Math.cos(a) * 60, oy + Math.sin(a) * 60, rnd(-20, 20)); vel(-Math.cos(a) * 4 + S_.A.face * 8, -Math.sin(a) * 4, 0); S[LIFE] = 10; S[W0] = 8; S[W1] = 3; S[DRAG] = 0.95; colr(rgb('#d9a8ff'), 1.8, 0.9); emit(ADD); } }
      fxL = 0.8; fxLight.position.set(ox, oy, 120); fxLight.color.set('#c77dff');
    }
    if (S_ && S_.hole) {
      const h = S_.hole, hx = h.x, hy = wy(h.y), r = h.r;
      holeCore.visible = true; holeCore.position.set(hx, hy, -70); holeCore.scale.setScalar(Math.max(1, r * 0.42));
      disk.visible = true; disk.position.set(hx, hy, -10); disk.scale.setScalar(r * 1.45); disk.rotation.set(-1.22, 0, 0.12 * Math.sin(clock * 0.03));
      disk.material.uniforms.uA.value = Math.min(1, r / 60); disk.material.uniforms.uTime.value = clock;
      if (emitNow) for (let i = 0; i < 3; i++) { // matter spiralling in
        const a = Math.random() * 6.283, rr = r * rnd(1.3, 2.2);
        sp(K.SPARK, hx + Math.cos(a) * rr, hy + Math.sin(a) * rr * 0.4, Math.sin(a) * rr * 0.5);
        vel(-Math.cos(a) * 6 - Math.sin(a) * 7, -Math.sin(a) * 2.4 + Math.cos(a) * 2.8, -Math.sin(a) * 3); S[LIFE] = 16; S[W0] = 2.6; S[STR] = 2.2; S[DRAG] = 1.0; S[HEAT] = 0.7;
        colr(rgb(i ? '#c77dff' : '#f1d6ff'), 2.0, 0.9); emit(ADD);
      }
      fxL = 1; fxLight.position.set(hx, hy, 150); fxLight.color.set('#b070ff');
    }
    // ---- Voltcase missiles
    if (S_ && S_.miss && emitNow) for (const m of S_.miss) {
      if (m.t > 18) continue; const k = m.t / 18;
      const x = m.x + (m.tx - m.x) * k, y = wy(m.y + (m.ty - m.y) * k - Math.sin(k * Math.PI) * 160);
      flash(x, y, 30, rgb('#ffb070'), 46, 3, 1.6, 0.5);
      sp(K.EMBER, x, y, 26); vel(rnd(-1, 1), rnd(-1, 1), 0); S[LIFE] = 12; S[W0] = 10; S[W1] = 4; S[HEAT] = 0.6; colr(rgb('#ff9a3d'), 2.2, 0.9); emit(ADD);
      smoke(x, y, 20, 12, 1, { c: [0.5, 0.5, 0.55], a: 0.35, v: 0.3, up: 0.3, life: 0.7 });
    }
    // ---- super charge: motes drawn into the attacker
    if (S_ && S_.ph === 'pose' && emitNow && S_.A) {
      const A_ = S_.A, cx = A_.x, cy = wy(A_.y - 120 * A_.def.scale), c = rgb(glowOf(A_));
      for (let i = 0; i < 2; i++) { const a = Math.random() * 6.283, r = rnd(110, 220); sp(K.GLOW, cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.sin(a * 2) * 60); vel(-Math.cos(a) * r / 14, -Math.sin(a) * r / 14, 0); S[LIFE] = 13; S[W0] = 5; S[W1] = 11; S[DRAG] = 1; S[HEAT] = 0.7; colr(c, 2.0, 0.9); emit(ADD); }
      if (S_.t === 1) { ring(cx, 3, 0, 260, glowOf(A_), 24, { floor: true, a: 0.9, w: 0.05, k: 1.5 }); flashCol = glowOf(A_); }
    }
    // ---- Aerion's sky carry: wind rushing past
    if (S_ && S_.sky > 0.2 && emitNow) for (let i = 0; i < 3; i++) {
      sp(K.SPARK, G.cam.x + rnd(-700, 700), wy(G.cam.y) + rnd(0, 900) + GROUND * 0.5, rnd(-200, 120)); vel(0, -rnd(40, 60), 0); S[LIFE] = 10; S[W0] = 2; S[STR] = 2.5; S[DRAG] = 1; S[HEAT] = 0.2;
      colr(WHITE, 0.9, 0.35 * S_.sky); emit(ADD);
    }
    // ---- projectiles: energy trails that live in the scene
    let projL = null;
    if (emitNow) for (const p of G.proj) {
      const c = PROJ_COL[p.kind] || '#ffffff', cc = rgb(c), x = p.x, y = wy(p.y);
      if (p.kind === 'prop') { smoke(x, y, 0, 14, 1, { c: [0.35, 0.33, 0.33], a: 0.4, v: 0.3, life: 0.6 }); sparkBurst(x, y, 10, cc, 1, 4); }
      else if (p.kind === 'well') { for (let i = 0; i < 2; i++) { const a = Math.random() * 6.283, r = rnd(50, 90); sp(K.GLOW, x + Math.cos(a) * r, y + Math.sin(a) * r * 0.35, Math.sin(a) * r * 0.6); vel(-Math.cos(a) * 3.5 - Math.sin(a) * 3, -Math.sin(a) * 1.2 + Math.cos(a), -Math.sin(a) * 2); S[LIFE] = 14; S[W0] = 7; S[W1] = 2; S[DRAG] = 1; colr(cc, 2.0, 0.85); emit(ADD); } }
      else {
        sp(K.GLOW, x, y, rnd(-6, 6)); vel(-p.vx * 0.05, rnd(-0.4, 0.4), 0); S[LIFE] = 9; S[W0] = p.kind === 'gust' ? 40 : 22; S[W1] = 6; colr(cc, 1.4, 0.55); emit(ADD);
        if (Math.random() < 0.6) { sp(K.SPARK, x, y + rnd(-10, 10), rnd(-10, 10)); vel(-p.vx * 0.3 + rnd(-1, 1), rnd(-1.5, 1.5), rnd(-1, 1)); S[LIFE] = 10; S[W0] = 2.2; S[STR] = 2; S[HEAT] = 0.6; S[GRAV] = 0.1; colr(cc, 2.0, 0.9); emit(ADD); }
      }
      if (!projL) projL = p;
    }
    if (projL && !fxL) { fxL = projL.kind === 'prop' ? 0.4 : 0.3; fxLight.position.set(projL.x, wy(projL.y), 220); fxLight.color.set(PROJ_COL[projL.kind] || '#ffffff'); }
    if (!emitNow && G.proj.length && !fxL) fxL = fxLight.intensity / 1.5e5;
    fxLight.intensity = fxL * 0.5e5;
  }

  // ------------------------------------------------------------------ afterimages (f.trail): energy silhouettes
  const seenTrail = new WeakSet();
  const SEG = [['hip', 'nk'], ['nk', 'hd'], ['sh', 'e1'], ['e1', 'h1'], ['sh2', 'e2'], ['e2', 'h2'], ['hf', 'k1'], ['k1', 'f1'], ['hb', 'k2'], ['k2', 'f2']];
  const ghost = {}; let ghostN = 0;
  function afterimages() {
    for (const f of G.F) for (const t of f.trail) {
      if (seenTrail.has(t)) continue; seenTrail.add(t);
      if ((ghostN++ & 1) && !G.sup) continue; // every other dash ghost is plenty
      Object.assign(ghost, f); ghost.x = t.x; ghost.y = t.y; ghost.face = t.face || f.face; ghost.grounded = true;
      let sk; try { sk = A.skel(ghost, t.pose); } catch (e) { continue; }
      const c = rgb(glowOf(f)), s = (f.def && f.def.scale) || 1, life = t.t * 1.4;
      for (const [a, b] of SEG) {
        const pa = sk[a], pb = sk[b]; if (!pa || !pb) continue;
        const ax = t.x + pa[0], ay = wy(t.y + pa[1]), bx = t.x + pb[0], by = wy(t.y + pb[1]);
        const len = Math.hypot(bx - ax, by - ay);
        sp(K.LENS, (ax + bx) / 2, (ay + by) / 2, -12); S[ROT] = Math.atan2(by - ay, bx - ax); S[LEN] = len + 26 * s; S[W0] = 13 * s; S[LIFE] = life; S[HEAT] = 0.4; S[GROW] = 0;
        colr(c, 1.1, G.sup ? 0.22 : 0.14); emit(ADD);
      }
    }
  }

  // ------------------------------------------------------------------ per-frame
  let lastTick = -1, emitAcc = 0, frameDust = 0;
  let shx = 0, shy = 0;
  function simDelta(dt) {
    if (typeof window !== 'undefined' && typeof window.__vfxClock === 'function') { const t = window.__vfxClock(); const d = lastTick < 0 ? 0 : t - lastTick; lastTick = t; return clamp(d, 0, 6); }
    if (G.paused || G.screen !== 'fight') return 0;
    return clamp(dt, 0, 0.1) * 60 * (G.slow > 0 ? 1 / 3 : 1);
  }
  function tick(dt) {
    const d = simDelta(dt);
    // group-level reactions gathered from this frame's fx entries
    if (fr.dust >= 10) { ring(fr.dustX, 3, 0, 170 + fr.dust * 5, '#b9c2d6', 22, { floor: true, a: 0.35, w: 0.05, k: 1 }); debris(fr.dustX, 2, 0, 6, 0.9); }
    fr.dust = 0; fr.sparks = 0; fr.shock = 0;
    afterimages();
    clock += d; emitAcc += d;
    const emitNow = emitAcc >= 1; if (emitNow) emitAcc = Math.min(emitAcc - 1, 1);
    continuous(d, emitNow);
    stepPool(ADD, d); stepPool(ALP, d);
    stepRings(d);
    for (let i = 0; i < 3; i++) { lights[i].intensity *= Math.pow(lightK[i], d); if (lights[i].intensity < 200) lights[i].intensity = 0; }
    // G.flash: light the world behind the fighters instead of whiting out the screen
    koGlow *= Math.pow(0.93, d);
    const fl = Math.max(G.flash || 0, koGlow * 0.5);
    flashPlane.visible = fl > 0.01; flashPlane.position.x = G.cam.x;
    flashPlane.material.color.set(flashCol).lerp(tmpC.set('#ffffff'), 0.55); flashPlane.material.opacity = fl * 0.42;
    if ((G.flash || 0) <= 0.01 && koGlow < 0.05) flashCol = '#ffffff';
    uploadPool(ADD); uploadPool(ALP);
    for (const rb of ribbons) buildRibbon(rb);
    // smooth shake (pixels on screen), a touch gentler than the raw jitter
    const a = (G.shake || 0) * 0.75;
    shx = a * (0.62 * Math.sin(clock * 2.13) + 0.38 * Math.sin(clock * 3.71 + 1.3));
    shy = a * (0.62 * Math.sin(clock * 2.57 + 0.5) + 0.38 * Math.sin(clock * 4.29 + 2.1));
    if (G.stage != null) { DUSTC = G.stage ? [0.62, 0.58, 0.55] : [0.4, 0.41, 0.46]; DEBRISC = G.stage ? [0.4, 0.37, 0.34] : [0.2, 0.2, 0.23]; }
  }
  const shakeOut = [0, 0];
  function shake() { shakeOut[0] = shx; shakeOut[1] = shy; return shakeOut; }
  function clear() {
    ADD.n = 0; ALP.n = 0; ADD.geo.instanceCount = 0; ALP.geo.instanceCount = 0;
    for (const R of rings) { R.live = false; R.m.visible = false; }
    for (const rb of ribbons) { rb.on = false; rb.count = 0; rb.limb = -1; rb.m.visible = false; }
    for (const L of lights) L.intensity = 0; fxLight.intensity = 0; flashPlane.visible = false; koGlow = 0;
    beam.visible = holeCore.visible = disk.visible = orbCore.visible = false;
  }
  function dispose() {
    for (const o of objs) { scene.remove(o); if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }
    ADD.base.dispose(); ALP.base.dispose(); RING_GEO.dispose();
  }
  const stats = () => ({ add: ADD.n, alpha: ALP.n, drawnAdd: ADD.geo.instanceCount, drawnAlpha: ALP.geo.instanceCount });
  return { tick, onFx, onHit, onKO, trail, shake, clear, dispose, stats };
}
