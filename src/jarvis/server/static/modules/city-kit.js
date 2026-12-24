// Paragon Clash: shared "harbour city" kit for the two city arenas (HARBOR ROOFTOP by day, NEON HARBOR by night).
// Real CC0 PBR texture sets (Poly Haven, see assets/arena-city/CREDITS.md) on modelled geometry built here
// (chamfered boxes, window bays with reveals/sills/mullions, cornices, railings, pipes, tanks), CC0 glTF props
// placed as instances, a far city of instanced towers, and a wet floor with a planar reflection.
// All static geometry is merged per material, so a whole arena costs a few dozen draw calls.
//
//   const city = createCity(ctx, 'day' | 'night');
//   city.group            add to the arena group (hidden until every texture/model has loaded: city.ready)
//   city.mats, city.B     shared materials and their geometry builders (arena modules may add more geometry
//                         before calling city.finish())
//   city.tick(cx, t)      per frame; city.setReflectorScale(s); city.dispose()

import { makeEnvScene } from './pipeline.js';

export const U = 95;                 // world units per metre (fighters are ~170 units tall)
const BASE = new URL('../assets/arena-city/', import.meta.url).href;
// textures / models are shared by both city arenas (one GPU upload); arena dispose() never frees them
const SHARED = { tex: new Map(), gltf: new Map() };

// ------------------------------------------------------------------ geometry builder (world-space UVs, merged output)
export class Builder {
  constructor(T, S = 200, win = false) {
    this.T = T; this.S = S; this.win = win;
    this.p = []; this.n = []; this.u = []; this.w = [];
    this.m = new T.Matrix4(); this.nm = new T.Matrix3();
    this.W = [0, 0, 0, 0];
    this._a = new T.Vector3(); this._b = new T.Vector3(); this._c = new T.Vector3(); this._n = new T.Vector3();
  }
  setM(m) { this.m.copy(m); this.nm.getNormalMatrix(m); return this; }
  reset() { this.m.identity(); this.nm.identity(); return this; }
  // world point / normal
  P(x, y, z) { return new this.T.Vector3(x, y, z).applyMatrix4(this.m); }
  N(x, y, z) { return new this.T.Vector3(x, y, z).applyMatrix3(this.nm).normalize(); }
  uvOf(p, n) {
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z), S = this.S;
    if (ay >= ax && ay >= az) return [p.x / S, -p.z / S];
    if (ax >= az) return [(n.x > 0 ? -p.z : p.z) / S, p.y / S];
    return [(n.z > 0 ? p.x : -p.x) / S, p.y / S];
  }
  vtx(p, n, uv) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(uv[0], uv[1]);
    if (this.win) this.w.push(this.W[0], this.W[1], this.W[2], this.W[3]);
  }
  // convex polygon from local points; ln = local normal (winding fixed automatically)
  poly(pts, ln, uvs) {
    const w = pts.map(q => this.P(q[0], q[1], q[2])), n = this.N(ln[0], ln[1], ln[2]);
    this._a.subVectors(w[1], w[0]); this._b.subVectors(w[2], w[0]); this._c.crossVectors(this._a, this._b);
    let idx = w.map((_, i) => i);
    if (this._c.dot(n) < 0) idx = idx.reverse();
    const uv = uvs || w.map(q => this.uvOf(q, n));
    if (this.win && uvs) { /* per-vertex window uv go into W.zw */ }
    for (let i = 1; i < idx.length - 1; i++) for (const k of [idx[0], idx[i], idx[i + 1]]) {
      if (this.win && this.Wuv) { this.W[2] = this.Wuv[k][0]; this.W[3] = this.Wuv[k][1]; }
      this.vtx(w[k], n, uv[k]);
    }
  }
  quad(a, b, c, d, n, uvs) { this.poly([a, b, c, d], n, uvs); }
  // axis aligned (in local space) box with optional chamfer b; skip: string of faces to omit, e.g. '-y-z'
  box(cx, cy, cz, sx, sy, sz, b = 0, skip = '') {
    const h = [sx / 2, sy / 2, sz / 2], c = [cx, cy, cz];
    b = Math.min(b, h[0] * 0.95, h[1] * 0.95, h[2] * 0.95);
    const key = (ax, s) => (s > 0 ? '+' : '-') + 'xyz'[ax];
    const pt = (ax, s) => [0, 1, 2].map(i => c[i] + s[i] * (i === ax ? h[i] : h[i] - b));
    for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) {
      if (skip.includes(key(ax, s))) continue;
      const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3, ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const pts = ring.map(([u, v]) => { const sg = [0, 0, 0]; sg[ax] = s; sg[a1] = u; sg[a2] = v; return pt(ax, sg); });
      const n = [0, 0, 0]; n[ax] = s; this.poly(pts, n);
    }
    if (b <= 0.01) return this;
    for (let e = 0; e < 3; e++) {           // 12 chamfer strips (e = axis the strip runs along)
      const a = (e + 1) % 3, cc = (e + 2) % 3;
      for (const sa of [-1, 1]) for (const sc of [-1, 1]) {
        const S0 = [0, 0, 0], S1 = [0, 0, 0]; S0[a] = S1[a] = sa; S0[cc] = S1[cc] = sc; S0[e] = -1; S1[e] = 1;
        const n = [0, 0, 0]; n[a] = sa; n[cc] = sc;
        this.poly([pt(a, S0), pt(a, S1), pt(cc, S1), pt(cc, S0)], n);
      }
    }
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) { const s = [sx, sy, sz]; this.poly([pt(0, s), pt(1, s), pt(2, s)], s); }
    return this;
  }
  // cylinder between local points a and b (smooth sides, flat caps)
  cyl(a, b, r, seg = 12, caps = true, r2 = r) {
    const T = this.T, A = new T.Vector3(...a), Bv = new T.Vector3(...b), ax = new T.Vector3().subVectors(Bv, A), len = ax.length(); ax.normalize();
    const t1 = Math.abs(ax.y) < 0.9 ? new T.Vector3(0, 1, 0).cross(ax).normalize() : new T.Vector3(1, 0, 0).cross(ax).normalize(), t2 = new T.Vector3().crossVectors(ax, t1);
    const S = this.S, ring = [];
    for (let i = 0; i <= seg; i++) { const q = (i / seg) * Math.PI * 2, d = t1.clone().multiplyScalar(Math.cos(q)).addScaledVector(t2, Math.sin(q)); ring.push(d); }
    for (let i = 0; i < seg; i++) {
      const d0 = ring[i], d1 = ring[i + 1];
      const p00 = this.P(...A.clone().addScaledVector(d0, r).toArray()), p01 = this.P(...A.clone().addScaledVector(d1, r).toArray());
      const p10 = this.P(...Bv.clone().addScaledVector(d0, r2).toArray()), p11 = this.P(...Bv.clone().addScaledVector(d1, r2).toArray());
      const n0 = this.N(d0.x, d0.y, d0.z), n1 = this.N(d1.x, d1.y, d1.z);
      const u0 = (i / seg) * 6.283 * r / S, u1 = ((i + 1) / seg) * 6.283 * r / S, v1 = len / S;
      this.vtx(p00, n0, [u0, 0]); this.vtx(p10, n0, [u0, v1]); this.vtx(p11, n1, [u1, v1]);
      this.vtx(p00, n0, [u0, 0]); this.vtx(p11, n1, [u1, v1]); this.vtx(p01, n1, [u1, 0]);
    }
    if (caps) for (const [C, s, rr] of [[A, -1, r], [Bv, 1, r2]]) {
      const pts = ring.slice(0, seg).map(d => C.clone().addScaledVector(d, rr).toArray());
      this.poly(pts, ax.clone().multiplyScalar(s).toArray());
    }
    return this;
  }
  // polyline tube with mitre-free joints (each segment its own cylinder plus a ball-ish joint ring)
  pipe(pts, r, seg = 10) { for (let i = 0; i < pts.length - 1; i++) this.cyl(pts[i], pts[i + 1], r, seg, i === 0 || i === pts.length - 2); return this; }
  // append a BufferGeometry (transformed by local matrix m, then the builder matrix)
  geo(g, m) {
    const T = this.T, src = g.index ? g.toNonIndexed() : g, pos = src.attributes.position, nor = src.attributes.normal, uv = src.attributes.uv;
    const M = new T.Matrix4().multiplyMatrices(this.m, m || new T.Matrix4()), NM = new T.Matrix3().getNormalMatrix(M), v = new T.Vector3(), n = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(M); n.fromBufferAttribute(nor, i).applyMatrix3(NM).normalize();
      this.vtx(v, n, uv ? [uv.getX(i), uv.getY(i)] : this.uvOf(v, n));
    }
    if (src !== g) src.dispose();
    return this;
  }
  count() { return this.p.length / 3; }
  build() {
    const T = this.T, g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.u, 2));
    if (this.win) g.setAttribute('aWin', new T.Float32BufferAttribute(this.w, 4));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// ------------------------------------------------------------------ the city
export function createCity(ctx, mode = 'night') {
  const { T, R, col } = ctx;
  // 'night' (NEON HARBOR) and 'dusk' (HARBOR ROOFTOP storm) share the lit-city look; 'day' is kept as an option
  const night = mode !== 'day', dusk = mode === 'dusk';
  const group = new T.Group(); group.name = 'city-' + mode; group.visible = false;
  const owned = { geo: [], mat: [], tex: [], rt: [] };
  const pending = [];
  const waiting = new Set();   // labels of assets still loading (debug: city.waiting)
  const track = (label, p) => { waiting.add(label); p.then(() => waiting.delete(label)); return p; };
  const mul = (s) => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const rnd = mul(night ? 4242 : 4242);   // same city in both stages
  const rr = (a, b) => a + rnd() * (b - a);
  const lin = (hex) => col(hex);
  const aniso = Math.min(8, R.capabilities.getMaxAnisotropy ? R.capabilities.getMaxAnisotropy() : 4);

  // ---------------------------------------------------------------- loading
  const loader = new T.TextureLoader();
  function tx(file, srgb = false) {
    const key = file + (srgb ? '|s' : '');
    if (SHARED.tex.has(key)) { const e = SHARED.tex.get(key); pending.push(e.p); return e.t; }
    let res; const p = new Promise(r => { res = r; });
    const t = loader.load(BASE + 'tex/' + file + '.webp', () => res(), undefined, () => { console.warn('[city] texture failed', file); res(); });
    t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    SHARED.tex.set(key, { t, p }); pending.push(track(file, p));
    return t;
  }
  const gltfLoader = new T.GLTFLoader();
  // (no meshopt: the packed models are plain glb + WebP)
  function model(name) {
    if (!SHARED.gltf.has(name)) SHARED.gltf.set(name, fetch(BASE + 'models/' + name + '.glb').then(r => r.arrayBuffer()).then(buf => gltfLoader.parseAsync(buf, BASE + 'models/')).then(g => g.scene).catch(e => { console.warn('[city] model failed', name, e && e.message); return null; }));
    const p = SHARED.gltf.get(name); pending.push(track(name, p)); return p;
  }

  // ---------------------------------------------------------------- PBR materials (one per texture set) + their builders
  const mats = {}, B = {};
  function pbr(key, set, S, o = {}) {
    const orm = tx(set + '_orm');
    const m = new T.MeshStandardMaterial({
      name: 'city-' + key, map: tx(set + '_d', true), normalMap: tx(set + '_n'), roughnessMap: orm, metalnessMap: orm, aoMap: orm,
      color: lin(o.color || '#ffffff'), roughness: o.rough ?? 1, metalness: o.metal ?? 1, envMapIntensity: o.env ?? 1, aoMapIntensity: o.ao ?? 1,
    });
    m.normalScale.set(o.ns ?? 1, o.ns ?? 1);
    owned.mat.push(m); mats[key] = m; B[key] = new Builder(T, S);
    return m;
  }
  // texture world sizes from the scans' real dimensions
  pbr('concrete', 'concrete', 2.0 * U, { color: night ? '#8d8f96' : '#b4b2ad', metal: 0 });
  pbr('trim', 'concrete', 1.4 * U, { color: night ? '#9a9aa0' : '#d2cec6', metal: 0, rough: 0.9 });
  pbr('brick', 'brick', 1.0 * U, { color: night ? '#9a8b86' : '#c9b8b0', metal: 0 });
  pbr('facade', 'facade', 2.09 * U, { color: night ? '#7d828c' : '#9aa0aa', metal: 0, rough: 0.9 });
  pbr('facade2', 'facade2', 2.0 * U, { color: night ? '#8a8a84' : '#b8b5a8', metal: 0 });
  pbr('steel', 'steel', 1.6 * U, { color: night ? '#9aa0aa' : '#b8bcc4', rough: 1, metal: 1, env: 1.2 });
  pbr('paint', 'paint', 1.6 * U, { color: night ? '#4a5560' : '#c8cfc8', rough: 1, metal: 1, env: 1 });   // painted steel (green scan, tinted)
  pbr('yellow', 'paint', 1.6 * U, { color: '#ffd24a', rough: 1, metal: 1 });                                // safety-painted steel
  pbr('corr', 'corrugated', 1.2 * U, { color: night ? '#8c9098' : '#c4c6c8', metal: 1, env: 1.1 });
  pbr('shutter', 'shutter', 1.4 * U, { color: night ? '#7a8088' : '#aab0b6', metal: 1 });
  pbr('tread', 'tread', 0.5 * U, { color: night ? '#8a8a8a' : '#a8a8a8', metal: 1, env: 1.2 });
  // the painted steel scan is green: neutralise it towards grey for railings/pipes
  for (const k of ['paint', 'yellow']) mats[k].onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
      vec4 sampledDiffuseColor = texture2D( map, vMapUv );
      float lum = dot(sampledDiffuseColor.rgb, vec3(.3,.59,.11)) * 2.2; vec3 rust = sampledDiffuseColor.rgb - vec3(lum*.45);
      diffuseColor.rgb *= mix(vec3(lum), sampledDiffuseColor.rgb * 1.6, step(.12, max(rust.r, 0.)));
      #endif`);
  };
  // glass with lit rooms behind (interior mapping); per-window seed in aWin
  const glassM = new T.MeshStandardMaterial({ name: 'city-glass', color: lin(night ? '#0b0d12' : '#2a3038'), roughness: night ? 0.12 : 0.08, metalness: 0.0, envMapIntensity: night ? 1.4 : 1.6 });
  const winU = { uLit: { value: dusk ? 0.26 : night ? 0.42 : 0.12 }, uWinE: { value: night ? 1.25 : 0.35 }, uTime: { value: 0 } };
  glassM.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, winU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aWin; varying vec4 vWin; varying vec3 vWP; varying vec3 vWN;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWin = aWin; vWP = (modelMatrix * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uLit, uWinE, uTime; varying vec4 vWin; varying vec3 vWP; varying vec3 vWN;
      float wh(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
      vec3 room(){
        float sd = vWin.x; vec2 uv = clamp(vWin.zw, 0.001, .999);
        if (sd <= 0.) return vec3(0.);
        float lit = step(wh(sd * 3.1), uLit * vWin.y);
        vec3 N = normalize(vWN); vec3 Tg = normalize(cross(vec3(0., 1., 0.), N));
        vec3 Vd = normalize(vWP - cameraPosition);
        vec3 rd = vec3(dot(Vd, Tg), Vd.y * 1.6, max(-dot(Vd, N), .05));
        rd.xy = sign(rd.xy + 1e-7) * max(abs(rd.xy), vec2(1e-3));
        vec3 ro = vec3(uv, 0.); float D = .9;
        vec3 far = vec3(rd.x > 0. ? 1. : 0., rd.y > 0. ? 1. : 0., D);
        vec3 tq = (far - ro) / rd; float t = min(min(tq.x, tq.y), tq.z); vec3 hp = ro + rd * t;
        float h = wh(sd * 7.3);
        vec3 lc = h < .5 ? vec3(1., .66, .38) : h < .78 ? vec3(.7, .82, 1.) : h < .9 ? vec3(1., .86, .7) : vec3(.6, 1., .8);
        vec3 c;
        if (t == tq.z) { c = lc * .5 * (.7 + .4 * hp.y); float fur = step(hp.y, .3 + .15 * wh(floor(hp.x * 3. + sd * 11.))); c *= mix(1., .2, fur); }
        else if (t == tq.y) c = rd.y > 0. ? lc * (1.2 - .5 * hp.z) : lc * .18;
        else c = lc * .32 * (.5 + .5 * hp.z / D) * (.6 + .4 * hp.y);
        float bl = wh(sd * 5.7);
        if (bl < .35) { float cov = .25 + .6 * wh(sd * 9.1); if (uv.y > 1. - cov) c = lc * (.28 + .22 * step(.45, fract(uv.y * 18.))); }
        else if (bl < .55) { float cw = .12 + .2 * wh(sd * 2.9); c *= smoothstep(cw - .04, cw, uv.x) * smoothstep(1. - cw + .04, 1. - cw, uv.x) * .85 + .15; }
        float tv = step(.965, wh(sd * 1.7)); c += tv * vec3(.3, .45, 1.) * (.6 + .4 * sin(uTime * 9. + sd * 40.)) * .5;
        return c * lit * uWinE * (.55 + .9 * wh(sd * 2.3));
      }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += room();');
  };
  owned.mat.push(glassM); mats.glass = glassM; B.glass = new Builder(T, 100, true);
  // emissive (neon / lamps) materials are made by the arena modules

  // ---------------------------------------------------------------- building generator
  // Facade grid on a face: origin (x,z) of the face's left edge, direction 'front'(+z) | 'left'(-x) | 'right'(+x)
  // style: brick (punched sash windows), modern (ribbon windows), tower (curtain wall)
  const M4 = () => new T.Matrix4();
  let winSeed = 1;
  function facadeFace(o) {
    const { wall, w, y0, y1, fh, style } = o;
    const mWall = B[wall], mTrim = B[o.trim || 'trim'], mG = B.glass, mF = B[o.frame || 'steel'];
    const m = o.m; [mWall, mTrim, mG, mF].forEach(b => b.setM(m));
    const bays = Math.max(1, Math.round(w / (o.bay || 130))), bw = w / bays;
    const floors = Math.floor((y1 - y0) / fh);
    const ww = bw * (o.winW || 0.5), wh = fh * (o.winH || 0.55), rev = o.reveal || 10;
    const litBias = o.lit ?? 1;
    if (style === 'tower') {
      // curtain wall: one glass sheet per bay/floor with vertical fins and floor spandrels
      for (let f = 0; f < floors; f++) {
        const yb = y0 + f * fh;
        for (let i = 0; i < bays; i++) {
          const x0 = i * bw;
          mG.W = [winSeed++ * 0.6180339 % 997 + 1, litBias, 0, 0];
          mG.Wuv = [[0, 0], [1, 0], [1, 1], [0, 1]];
          mG.quad([x0 + 2, yb + fh * 0.18, -4], [x0 + bw - 2, yb + fh * 0.18, -4], [x0 + bw - 2, yb + fh, -4], [x0 + 2, yb + fh, -4], [0, 0, 1]);
          mG.Wuv = null;
        }
        mWall.box(w / 2, yb + fh * 0.09, 0, w, fh * 0.18, 6, 0, '-z');               // spandrel band
      }
      for (let i = 0; i <= bays; i++) mF.box(i * bw, (y0 + y0 + floors * fh) / 2, 6, 5, floors * fh, 16, 1.5, '-z');  // fins
      return { floors, bays, bw };
    }
    // wall surface with openings (piers + spandrels), recessed windows with reveals, sills, heads, mullions
    for (let f = 0; f < floors; f++) {
      const yb = y0 + f * fh, wy0 = yb + (fh - wh) * 0.45, wy1 = wy0 + wh;
      mWall.quad([0, yb, 0], [w, yb, 0], [w, wy0, 0], [0, wy0, 0], [0, 0, 1]);        // below windows
      mWall.quad([0, wy1, 0], [w, wy1, 0], [w, yb + fh, 0], [0, yb + fh, 0], [0, 0, 1]); // above windows
      if (style === 'modern') {
        // ribbon: glass runs the whole width between slim piers
        for (let i = 0; i < bays; i++) {
          const x0 = i * bw + 4, x1 = (i + 1) * bw - 4;
          mWall.quad([i * bw, wy0, 0], [x0, wy0, 0], [x0, wy1, 0], [i * bw, wy1, 0], [0, 0, 1]);
          mWall.quad([x1, wy0, 0], [(i + 1) * bw, wy0, 0], [(i + 1) * bw, wy1, 0], [x1, wy1, 0], [0, 0, 1]);
          mWall.quad([x0, wy0, 0], [x0, wy0, -rev], [x0, wy1, -rev], [x0, wy1, 0], [1, 0, 0]);
          mWall.quad([x1, wy0, 0], [x1, wy0, -rev], [x1, wy1, -rev], [x1, wy1, 0], [-1, 0, 0]);
          mTrim.quad([x0, wy0, 0], [x1, wy0, 0], [x1, wy0, -rev], [x0, wy0, -rev], [0, 1, 0]);
          mTrim.quad([x0, wy1, 0], [x1, wy1, 0], [x1, wy1, -rev], [x0, wy1, -rev], [0, -1, 0]);
          mG.W = [winSeed++ * 0.6180339 % 997 + 1, litBias, 0, 0]; mG.Wuv = [[0, 0], [1, 0], [1, 1], [0, 1]];
          mG.quad([x0, wy0, -rev], [x1, wy0, -rev], [x1, wy1, -rev], [x0, wy1, -rev], [0, 0, 1]); mG.Wuv = null;
          mF.box((x0 + x1) / 2, (wy0 + wy1) / 2, -rev + 1.5, 3, wh, 3, 0, '-z');              // centre mullion
          mF.box((x0 + x1) / 2, wy0 + 3, -rev + 2, x1 - x0, 4, 4, 0, '-z');
        }
        mTrim.box(w / 2, yb + fh - 4, 3, w + 6, 8, 10, 1.5, '-z');                     // slab edge
        continue;
      }
      for (let i = 0; i < bays; i++) {
        const cx = (i + 0.5) * bw, x0 = cx - ww / 2, x1 = cx + ww / 2;
        mWall.quad([i * bw, wy0, 0], [x0, wy0, 0], [x0, wy1, 0], [i * bw, wy1, 0], [0, 0, 1]);
        mWall.quad([x1, wy0, 0], [(i + 1) * bw, wy0, 0], [(i + 1) * bw, wy1, 0], [x1, wy1, 0], [0, 0, 1]);
        // reveals
        mWall.quad([x0, wy0, 0], [x0, wy0, -rev], [x0, wy1, -rev], [x0, wy1, 0], [1, 0, 0]);
        mWall.quad([x1, wy0, 0], [x1, wy0, -rev], [x1, wy1, -rev], [x1, wy1, 0], [-1, 0, 0]);
        mWall.quad([x0, wy1, 0], [x1, wy1, 0], [x1, wy1, -rev], [x0, wy1, -rev], [0, -1, 0]);
        // stone sill and head
        mTrim.box(cx, wy0 - 3, 4, ww + 14, 7, rev + 8, 0, '-z');
        mTrim.box(cx, wy1 + 6, 2, ww + 10, 12, 5, 0, '-z');
        // glass (two sashes) + frame
        mG.W = [winSeed++ * 0.6180339 % 997 + 1, litBias, 0, 0]; mG.Wuv = [[0, 0], [1, 0], [1, 1], [0, 1]];
        mG.quad([x0, wy0, -rev], [x1, wy0, -rev], [x1, wy1, -rev], [x0, wy1, -rev], [0, 0, 1]); mG.Wuv = null;
        const fw = 2.6, fz = -rev + 1.5;
        mF.box(cx, wy0 + fw / 2, fz, ww, fw, 3, 0, '-z'); mF.box(cx, wy1 - fw / 2, fz, ww, fw, 3, 0, '-z');
        mF.box(x0 + fw / 2, (wy0 + wy1) / 2, fz, fw, wh, 3, 0, '-z'); mF.box(x1 - fw / 2, (wy0 + wy1) / 2, fz, fw, wh, 3, 0, '-z');
        mF.box(cx, (wy0 + wy1) / 2, fz + 1, ww, 4, 4, 0, '-z');                                   // meeting rail
        if (o.mull !== false) mF.box(cx, (wy0 + wy1) / 2, fz, 2.2, wh, 2.5, 0, '-z');
        if (o.ac && rnd() < 0.08 && f > 0) { mF.box(cx, wy0 - 30, 22, 70, 46, 40, 3); }  // window AC unit
      }
      if (o.course && f % o.course === o.course - 1) mTrim.box(w / 2, yb + fh - 5, 4, w + 8, 10, 12, 2, '-z');
    }
    // pilasters at both ends
    mWall.box(6, (y0 + y0 + floors * fh) / 2, 5, 12, floors * fh, 10, 2, '-z');
    mWall.box(w - 6, (y0 + y0 + floors * fh) / 2, 5, 12, floors * fh, 10, 2, '-z');
    return { floors, bays, bw };
  }
  // full building: front + optional side faces + cornice + roof
  function building(o) {
    const { x0, x1, z, d, top, style, wall } = o;
    const y0 = o.base ?? -2400, fh = o.fh || (style === 'tower' ? 300 : style === 'modern' ? 290 : 300);
    const floors = Math.floor((top - y0) / fh), yTop = y0 + floors * fh, w = x1 - x0;
    const faceM = (side) => {
      const m = M4();
      if (side === 'front') m.makeTranslation(x0, 0, z);
      else if (side === 'right') m.makeRotationY(Math.PI / 2).premultiply(M4().makeTranslation(x1, 0, z));
      else m.makeRotationY(-Math.PI / 2).premultiply(M4().makeTranslation(x0, 0, z - d));
      return m;
    };
    const fo = Object.assign({}, o, { y0, y1: yTop, fh, style });
    facadeFace(Object.assign({}, fo, { m: faceM('front'), w }));
    for (const s of o.sides || []) facadeFace(Object.assign({}, fo, { m: faceM(s), w: d, lit: (o.lit ?? 1) * 0.8 }));
    // back / hidden sides as plain wall (cheap, only if requested)
    const mWall = B[wall], mTrim = B[o.trim || 'trim'];
    [mWall, mTrim, B.steel, B.corr, B.concrete].forEach(b => b.reset());
    if (!(o.sides || []).includes('left') && o.closeLeft) mWall.quad([x0, y0, z], [x0, y0, z - d], [x0, yTop, z - d], [x0, yTop, z], [-1, 0, 0]);
    if (!(o.sides || []).includes('right') && o.closeRight) mWall.quad([x1, y0, z], [x1, y0, z - d], [x1, yTop, z - d], [x1, yTop, z], [1, 0, 0]);
    // cornice: stepped profile + parapet + coping (front and visible sides)
    const cx = (x0 + x1) / 2, cz = z - d / 2;
    if (style === 'brick') {
      mTrim.box(cx, yTop + 8, cz, w + 14, 16, d + 14, 3);
      mTrim.box(cx, yTop + 24, cz, w + 26, 16, d + 26, 3);
      mTrim.box(cx, yTop + 34, cz, w + 34, 6, d + 34, 2);
      mWall.box(cx, yTop + 34 + 45, cz, w + 10, 90, d + 10, 0, '-y');
      mTrim.box(cx, yTop + 34 + 94, cz, w + 22, 10, d + 22, 3);
      // dentils under the cornice
      for (let x = x0 + 10; x < x1 - 5; x += 22) mTrim.box(x, yTop - 6, z + 4, 10, 12, 8, 0, '-z-y');
    } else if (style === 'modern') {
      mTrim.box(cx, yTop + 40, cz, w + 8, 80, d + 8, 2, '-y');
      B.steel.box(cx, yTop + 84, cz, w + 14, 8, d + 14, 2);
    } else {
      // tower crown: setback + fins + mast
      B.steel.box(cx, yTop + 60, cz, w - 40, 120, d - 40, 3, '-y');
      B.steel.box(cx, yTop + 125, cz, w - 20, 10, d - 20, 2);
      for (let x = x0 + 30; x < x1 - 20; x += 60) B.steel.box(x, yTop + 190, z - 20, 8, 140, 30, 2);
    }
    // roof deck (visible from above when below the eye line)
    B.concrete.box(cx, yTop + 1, cz, w, 2, d, 0, '-y');
    return { yTop, floors, roofY: yTop + (style === 'brick' ? 133 : style === 'modern' ? 88 : 130) };
  }
  // rooftop furniture for a building roof (water tower, hut, boxes) -> silhouettes against the sky
  function roofClutter(x, y, z, kind) {
    if (kind === 'tank') {
      const r = rr(70, 95), h = rr(140, 190), leg = rr(90, 150);
      for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.steel.cyl([x + dx * r * 0.7, y, z + dz * r * 0.7], [x + dx * r * 0.62, y + leg, z + dz * r * 0.62], 5, 6, false);
      B.steel.cyl([x - r * 0.7, y + leg * 0.5, z + r * 0.7], [x + r * 0.7, y + leg * 0.5, z + r * 0.7], 2.5, 5, false);
      B.steel.cyl([x - r * 0.7, y + leg * 0.2, z + r * 0.7], [x + r * 0.7, y + leg * 0.8, z + r * 0.7], 2, 5, false);
      B.steel.cyl([x - r * 0.7, y + leg * 0.8, z + r * 0.7], [x + r * 0.7, y + leg * 0.2, z + r * 0.7], 2, 5, false);
      B.steel.box(x, y + leg + 4, z, r * 2.1, 8, r * 2.1, 2);
      B.corr.cyl([x, y + leg + 8, z], [x, y + leg + 8 + h, z], r, 20, false);
      for (let k = 1; k < 5; k++) B.steel.cyl([x, y + leg + 8 + h * k / 5 - 2, z], [x, y + leg + 8 + h * k / 5 + 2, z], r + 1.5, 20, false);
      B.steel.cyl([x, y + leg + 8 + h, z], [x, y + leg + 8 + h + r * 0.55, z], r + 4, 20, true, 6);
      B.steel.cyl([x, y + leg + 8 + h + r * 0.55, z], [x, y + leg + 8 + h + r * 0.55 + 10, z], 6, 8, true);
    } else if (kind === 'hut') {
      const w = rr(140, 220), d = rr(120, 180), h = rr(170, 230);
      B.concrete.box(x, y + h / 2, z, w, h, d, 2, '-y');
      B.trim.box(x, y + h + 5, z, w + 10, 10, d + 10, 2);
      B.shutter.box(x - w * 0.2, y + 95, z + d / 2 + 1, 70, 190, 3, 0, '-z');
      B.steel.box(x + w * 0.3, y + h + 30, z, 60, 50, 60, 3);   // vent on top
    } else if (kind === 'boxes') {
      for (let k = 0; k < 3; k++) B.steel.box(x + rr(-80, 80), y + 25, z + rr(-50, 50), rr(50, 110), rr(40, 70), rr(40, 80), 3, '-y');
      B.steel.cyl([x + rr(-60, 60), y, z + rr(-40, 40)], [x, y + rr(80, 160), z], 3, 5, false);
    } else if (kind === 'antenna') {
      B.steel.cyl([x, y, z], [x, y + rr(200, 420), z], 4, 6, false, 2);
      B.steel.cyl([x, y, z], [x + 60, y + 2, z + 40], 2, 4, false);
    }
  }

  // ---------------------------------------------------------------- the stage: OUR rooftop (shared layout)
  const FLOOR = { x0: -1700, x1: 3700, z0: -655, z1: 820 };
  // parapet + coping + railing along the back
  B.concrete.box(1000, 52, -690, FLOOR.x1 - FLOOR.x0, 104, 70, 3, '-y');
  B.trim.box(1000, 112, -690, FLOOR.x1 - FLOOR.x0, 16, 86, 3);
  B.steel.box(1000, 4, -650, FLOOR.x1 - FLOOR.x0, 8, 10, 1.5, '-y');           // base flashing trim
  for (let x = FLOOR.x0 + 40; x < FLOOR.x1; x += 190) {
    B.paint.cyl([x, 120, -690], [x, 222, -690], 3.6, 8, false);
    B.paint.box(x, 121.5, -690, 18, 3, 18, 1);
    for (let k = 0; k < 4; k++) B.paint.cyl([x - 9 + (k & 1) * 18, 122, -699 + (k >> 1) * 18], [x - 9 + (k & 1) * 18, 125, -699 + (k >> 1) * 18], 1.6, 6, true);
  }
  B.paint.cyl([FLOOR.x0, 224, -690], [FLOOR.x1, 224, -690], 4.2, 10, false);
  B.paint.cyl([FLOOR.x0, 172, -690], [FLOOR.x1, 172, -690], 2.6, 8, false);
  B.paint.cyl([FLOOR.x0, 146, -690], [FLOOR.x1, 146, -690], 2.0, 8, false);
  // conduit and process pipes along the parapet foot, with U-brackets and flanges
  for (const [y, r, z] of [[14, 6, -630], [34, 9, -612], [16, 4, -598]]) {
    B.paint.cyl([FLOOR.x0, y, z], [FLOOR.x1, y, z], r, 12, false);
    for (let x = FLOOR.x0 + 60; x < FLOOR.x1; x += 160) B.steel.box(x, y / 2, z, 8, y + r, r * 2 + 6, 1);
    if (r > 5) for (let x = FLOOR.x0 + 130; x < FLOOR.x1; x += 480) B.steel.cyl([x - 3, y, z], [x + 3, y, z], r + 3.5, 14, true);
  }
  // scupper boxes in the parapet + downspout heads
  for (const x of [420, 1580]) { B.steel.box(x, 22, -650, 46, 26, 14, 2); B.steel.box(x, 22, -645, 34, 16, 6, 1); }

  // the floor (one big slab) with its wet/reflective shader
  const floorS = 3.0 * U;
  const floorT = { d: tx('floor_d', true), n: tx('floor_n'), orm: tx('floor_orm') };
  // wetness / grime / markings mask painted once (canvas), sampled in world space
  const decal = ctx.canvasTex(2048, 1024, (c, w, h) => {
    // R: puddles  G: paint (markings)  B: grime/darkening  A: scratches
    c.fillStyle = 'rgba(0,0,0,0)'; c.clearRect(0, 0, w, h);
    const X = (x) => (x - FLOOR.x0) / (FLOOR.x1 - FLOOR.x0) * w, Z = (z) => (z - FLOOR.z0) / (FLOOR.z1 - FLOOR.z0) * h;
    // grime (blue channel) and puddles (red) as soft blobs
    c.globalCompositeOperation = 'lighter';
    c.filter = 'blur(14px)';
    for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(0,0,${(rr(20, 90)) | 0},1)`; c.beginPath(); c.ellipse(rr(0, w), rr(0, h), rr(20, 140), rr(10, 60), rr(0, 3), 0, 7); c.fill(); }
    c.fillStyle = 'rgba(0,0,120,1)'; c.fillRect(0, Z(-655), w, Z(-560) - Z(-655));            // dirt along the parapet
    c.filter = 'blur(6px)';
    for (let i = 0; i < 110; i++) { c.fillStyle = `rgba(${(rr(150, 255)) | 0},0,0,1)`; c.beginPath(); c.ellipse(rr(0, w), rr(Z(-640), Z(700)), rr(30, 150), rr(10, 40), rr(-0.2, 0.2), 0, 7); c.fill(); }
    for (let i = 0; i < 160; i++) { c.fillStyle = `rgba(${(rr(60, 160)) | 0},0,0,1)`; c.beginPath(); c.ellipse(rr(0, w), rr(0, h), rr(6, 30), rr(3, 14), rr(0, 3), 0, 7); c.fill(); }
    c.filter = 'none';
    // painted markings (green channel): walkway line, hatched keep-clear zones, arrows, a stencil code
    c.fillStyle = 'rgba(0,255,0,1)';
    c.fillRect(X(-1600), Z(-505), X(3600) - X(-1600), 7); c.fillRect(X(-1600), Z(-485), X(3600) - X(-1600), 3);
    const hatch = (x0, x1, z0, z1) => { c.save(); c.beginPath(); c.rect(X(x0), Z(z0), X(x1) - X(x0), Z(z1) - Z(z0)); c.clip(); for (let x = X(x0) - 200; x < X(x1) + 200; x += 22) { c.beginPath(); c.moveTo(x, Z(z1)); c.lineTo(x + 60, Z(z0)); c.lineTo(x + 70, Z(z0)); c.lineTo(x + 10, Z(z1)); c.fill(); } c.restore(); c.strokeStyle = 'rgba(0,255,0,1)'; c.lineWidth = 4; c.strokeRect(X(x0), Z(z0), X(x1) - X(x0), Z(z1) - Z(z0)); };
    hatch(-300, 260, -330, -250); hatch(1760, 2420, -330, -260);
    c.font = '700 34px Impact, sans-serif'; c.textAlign = 'center';
    c.save(); c.translate(X(1000), Z(-560)); c.scale(1.6, 0.9); c.fillText('R07  ROOF ACCESS', 0, 0); c.restore();
    for (const x of [600, 1400]) { c.save(); c.translate(X(x), Z(-545)); c.beginPath(); c.moveTo(-30, 0); c.lineTo(20, 0); c.lineTo(20, -10); c.lineTo(42, 6); c.lineTo(20, 22); c.lineTo(20, 12); c.lineTo(-30, 12); c.fill(); c.restore(); }
    // big faded landing circle out in front (only partly visible)
    c.lineWidth = 9; c.strokeStyle = 'rgba(0,200,0,1)'; c.beginPath(); c.ellipse(X(1000), Z(380), X(1000) - X(560), Z(380) - Z(-20), 0, 0, 7); c.stroke();
    // wear the paint away (scratches + scuffs eat green)
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 16000; i++) { c.fillStyle = `rgba(0,0,0,${rr(0.2, 0.9)})`; c.fillRect(rr(0, w), rr(0, h), rr(2, 18), rr(1, 5)); }
    c.filter = 'blur(8px)'; for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(0,0,0,${rr(0.3, 0.8)})`; c.beginPath(); c.ellipse(rr(0, w), rr(0, h), rr(20, 90), rr(8, 30), rr(0, 3), 0, 7); c.fill(); } c.filter = 'none';
    c.globalCompositeOperation = 'lighter';
    // scratches (alpha channel stays as base; we draw thin white lines into a separate pass below)
  }, false);
  decal.wrapS = decal.wrapT = T.ClampToEdgeWrapping; decal.anisotropy = aniso; owned.tex.push(decal);
  const floorU = {
    tRefl: { value: null }, uRM: { value: new T.Matrix4() }, tDecal: { value: decal }, uTime: { value: 0 },
    uWet: { value: dusk ? 0.95 : night ? 0.85 : 0.8 }, uReflK: { value: night ? 1.0 : 1.0 }, uPaint: { value: lin(night ? '#a08638' : '#a89040') },
    uBox: { value: new T.Vector4(FLOOR.x0, FLOOR.z0, FLOOR.x1 - FLOOR.x0, FLOOR.z1 - FLOOR.z0) }, uRes: { value: new T.Vector2(1024, 512) },
  };
  const floorM = new T.MeshStandardMaterial({ name: 'city-floor', map: floorT.d, normalMap: floorT.n, roughnessMap: floorT.orm, aoMap: floorT.orm, metalness: 0, roughness: 1, color: lin(night ? '#8a8d94' : '#b0b0ae'), envMapIntensity: night ? 0.35 : 0.5 });
  floorM.normalScale.set(1.2, 1.2);
  floorM.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, floorU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFW;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvFW = (modelMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D tRefl, tDecal; uniform mat4 uRM; uniform float uTime, uWet, uReflK; uniform vec3 uPaint; uniform vec4 uBox; uniform vec2 uRes;
      varying vec3 vFW; float gPud, gPaint, gGrime;
      float fh21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec2 ripples(vec2 p, float t){
        vec2 acc = vec2(0.);
        for (int L = 0; L < 2; L++) {
          float sc = L == 0 ? 40. : 63.;
          vec2 q = p / sc + float(L) * 17.3; vec2 id = floor(q); vec2 f = fract(q);
          float h = fh21(id + float(L) * 5.1); vec2 c = vec2(fh21(id + 3.1), fh21(id + 7.7)) * .6 + .2;
          float ph = fract(t * (.7 + .5 * h) + h * 10.);
          vec2 d = f - c; float r = length(d) + 1e-4; float w = (r - ph * .45) * 30.;
          acc += d / r * sin(clamp(w, -3.1416, 3.1416)) * exp(-w * w * .25) * (1. - ph) * (1. - ph);
        }
        return acc;
      }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 dm = texture2D(tDecal, (vFW.xz - uBox.xy) / uBox.zw); dm.rgb *= dm.a;
        gPud = smoothstep(.25, .75, dm.r) * uWet; gPaint = dm.g; gGrime = dm.b;
        diffuseColor.rgb = mix(diffuseColor.rgb, uPaint * (.55 + .45 * diffuseColor.r * 2.), gPaint * .7);
        diffuseColor.rgb *= 1. - gGrime * .45;
        diffuseColor.rgb *= mix(1., .55, uWet * .6 + gPud * .3);          // wet surfaces darken`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, roughnessFactor * .55 + gPaint * .1, uWet);
        roughnessFactor = mix(roughnessFactor, .04, gPud);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, gPud * .92));`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectSpecular *= mix(1., .08, max(gPud, uWet * .5));`)
      .replace('#include <opaque_fragment>', `
        {
          vec4 rp = uRM * vec4(vFW, 1.);
          vec2 st = rp.xy / rp.w;
          vec2 rip = ripples(vFW.xz, uTime) * gPud;
          vec3 nv = normal;                                         // view-space normal (perturbed)
          st += nv.xy * .03 * (1. - gPud) + rip * vec2(.004, .012);
          float rough = clamp(roughnessFactor, 0., 1.);
          vec3 acc = vec3(0.); float ws = 0.;
          for (int i = 0; i < 7; i++) {
            float k = (float(i) - 3.) / 3.; float w = 1. - abs(k) * .5;
            acc += texture2D(tRefl, st + vec2(k * .002, k * .03 + .004) * rough).rgb * w; ws += w;
          }
          vec3 refl = acc / ws;
          vec3 Vw = normalize(cameraPosition - vFW);
          float F = .03 + .97 * pow(1. - clamp(Vw.y, 0., 1.), 5.);
          float gloss = pow(1. - rough, 2.);
          outgoingLight += refl * F * gloss * uReflK * (.35 + .65 * max(gPud, uWet * .6));
        }
        #include <opaque_fragment>`);
  };
  owned.mat.push(floorM); mats.floor = floorM;
  const floorG = new Builder(T, floorS);
  floorG.quad([FLOOR.x0, 0, FLOOR.z0], [FLOOR.x1, 0, FLOOR.z0], [FLOOR.x1, 0, FLOOR.z1], [FLOOR.x0, 0, FLOOR.z1], [0, 1, 0]);
  const floorGeo = floorG.build(); owned.geo.push(floorGeo);
  const floor = new T.Mesh(floorGeo, floorM); floor.renderOrder = 1; floor.name = 'city-floor'; floor.receiveShadow = true; group.add(floor);
  // planar reflection: an invisible Reflector renders the mirrored scene; the floor samples it
  const refl = new T.Reflector(new T.PlaneGeometry(1, 1), { textureWidth: 768, textureHeight: 384, clipBias: 0.003, multisample: 0 });
  refl.rotation.x = -Math.PI / 2; refl.position.set(1000, 0, 0); refl.scale.set(1e-4, 1e-4, 1); refl.frustumCulled = false; refl.renderOrder = -20;
  refl.material.colorWrite = false; refl.material.depthWrite = false;
  group.add(refl); owned.rt.push(refl);
  floorU.tRefl.value = refl.getRenderTarget().texture;
  const reflHide = [floor];
  const rb = refl.onBeforeRender;
  const invRW = new T.Matrix4();
  refl.onBeforeRender = function (...a) {
    const vis = reflHide.map(o => o.visible); reflHide.forEach(o => { o.visible = false; });
    rb.apply(this, a);
    reflHide.forEach((o, i) => { o.visible = vis[i]; });
    invRW.copy(refl.matrixWorld).invert();
    floorU.uRM.value.multiplyMatrices(refl.material.uniforms.textureMatrix.value, invRW);
  };
  function setReflectorScale(s) {
    const k = Math.max(0.25, Math.min(1, s || 1));
    refl.getRenderTarget().setSize(Math.round(768 * k), Math.round(384 * k));
  }

  // ---------------------------------------------------------------- neighbouring buildings (the "set")
  // left: old brick block with fire escape, side face visible
  const bLeft = building({ x0: -1500, x1: 140, z: -1180, d: 900, top: 820, style: 'brick', wall: 'brick', bay: 150, winW: 0.48, winH: 0.58, course: 3, sides: ['right'], ac: true, lit: 0.9 });
  // right: modern block (dark tile, ribbon windows) rising into the frame
  const bRight = building({ x0: 1880, x1: 3100, z: -1320, d: 1000, top: 1700, style: 'modern', wall: 'facade', bay: 160, winH: 0.58, sides: ['left'], lit: 1.1 });
  // centre: lower buildings so the harbour skyline opens up behind the fight
  const bC1 = building({ x0: 180, x1: 980, z: -2050, d: 700, top: -60, style: 'brick', wall: 'facade2', bay: 140, winW: 0.5, course: 2, sides: ['right'], lit: 0.7 });
  const bC2 = building({ x0: 1080, x1: 1820, z: -2350, d: 800, top: 120, style: 'brick', wall: 'brick', bay: 150, course: 3, sides: ['left'], lit: 0.7 });
  const bC3 = building({ x0: 620, x1: 1400, z: -3300, d: 900, top: 520, style: 'modern', wall: 'facade', bay: 150, lit: 0.8 });
  const bC4 = building({ x0: -700, x1: 300, z: -2900, d: 900, top: 1150, style: 'modern', wall: 'facade2', bay: 170, sides: ['right'], lit: 0.8 });
  const bC5 = building({ x0: 2000, x1: 2900, z: -3000, d: 900, top: 2100, style: 'tower', wall: 'facade', bay: 120, lit: 0.9 });
  const bC6 = building({ x0: 1480, x1: 2100, z: -3900, d: 700, top: 900, style: 'brick', wall: 'facade2', bay: 140, course: 2, lit: 0.7 });
  const bC7 = building({ x0: -1600, x1: -760, z: -3600, d: 800, top: 1500, style: 'tower', wall: 'facade', bay: 110, lit: 0.8 });
  roofClutter(420, bC1.roofY, -2300, 'tank'); roofClutter(780, bC1.roofY, -2250, 'boxes'); roofClutter(300, bC1.roofY, -2500, 'hut');
  roofClutter(1600, bC2.roofY, -2600, 'tank'); roofClutter(1250, bC2.roofY, -2550, 'hut'); roofClutter(1450, bC2.roofY, -2450, 'boxes');
  roofClutter(900, bC3.roofY, -3500, 'antenna'); roofClutter(1150, bC3.roofY, -3550, 'boxes');
  roofClutter(1700, bC6.roofY, -4100, 'tank'); roofClutter(-400, bC4.roofY, -3200, 'boxes'); roofClutter(-600, bLeft.roofY, -1500, 'tank');
  roofClutter(2500, bC5.roofY + 120, -3300, 'antenna');
  // fire-escape anchor points on the left block's right side face (x = 140)
  const fireEscape = { x: 140, z: -1180 - 450, y0: -2400, fh: 300, floors: bLeft.floors };

  const craneLamps = [];
  // ---------------------------------------------------------------- the harbour: container cranes on the waterfront + overhead cables
  for (const [x, z, ry] of [[600, -7200, 0.25], [1900, -7800, -0.15], [3300, -7400, 0.1]]) {
    const m = new T.Matrix4().makeRotationY(ry).setPosition(x, -900, z);
    const b = B.steel; b.setM(m);
    for (const [lx, lz] of [[-220, -140], [220, -140], [-220, 140], [220, 140]]) b.box(lx, 700, lz, 34, 1400, 34, 4);
    b.box(0, 1400, -140, 480, 40, 40, 4); b.box(0, 1400, 140, 480, 40, 40, 4);
    b.box(0, 900, -140, 440, 22, 22, 3); b.box(0, 900, 140, 440, 22, 22, 3);
    b.box(-200, 1440, 0, 1900, 46, 60, 4);                    // boom (out over the water, to the left)
    b.box(-30, 1500, 0, 160, 70, 120, 4);                     // machinery house
    b.cyl([140, 1430, 0], [140, 1760, 0], 14, 6, false);       // A-frame
    b.cyl([140, 1760, 0], [-1050, 1460, 0], 5, 4, false); b.cyl([140, 1760, 0], [700, 1460, 0], 5, 4, false);
    for (let k = -1000; k < 700; k += 120) b.cyl([k, 1418, -26], [k + 60, 1462, -26], 3, 4, false), b.cyl([k, 1418, 26], [k + 60, 1462, 26], 3, 4, false);
    b.reset();
    for (const q of [[140, 1768, 0], [-1140, 1470, 0]]) craneLamps.push(new T.Vector3(...q).applyMatrix4(m));
  }
  // sagging power/data cables across the gap (thin catenaries)
  const cable = (a, bp, sag, r = 1.4) => { const pts = []; for (let k = 0; k <= 14; k++) { const t = k / 14; pts.push([a[0] + (bp[0] - a[0]) * t, a[1] + (bp[1] - a[1]) * t - Math.sin(t * Math.PI) * sag, a[2] + (bp[2] - a[2]) * t]); } B.steel.pipe(pts, r, 4); };
  cable([140, 690, -1190], [1080, 300, -2360], 120); cable([140, 640, -1200], [1300, 280, -2360], 140, 1.2);
  cable([1880, 900, -1330], [1500, 260, -2360], 90, 1.2);

  // ---------------------------------------------------------------- far city: instanced towers with a window shader
  const BOXG = new T.BoxGeometry(1, 1, 1); owned.geo.push(BOXG);
  const farU = Object.assign(T.UniformsUtils.clone(T.UniformsLib.fog), { uTime: { value: 0 }, uNight: { value: night ? 1 : 0 }, uSky: { value: lin(dusk ? '#283242' : night ? '#20263a' : '#8f969e') }, uBase: { value: lin(night ? '#0b0d13' : '#5d636b') } });
  const farM = new T.ShaderMaterial({
    fog: true, uniforms: farU,
    vertexShader: `attribute vec4 aInfo; varying vec3 vW; varying vec3 vN; varying vec4 vInfo; varying vec3 vL;
      #include <fog_pars_vertex>
      void main(){ mat4 m = modelMatrix * instanceMatrix; vec4 w = m * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(m) * normal); vInfo = aInfo; vL = position;
        vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform float uTime, uNight; uniform vec3 uSky, uBase; varying vec3 vW; varying vec3 vN; varying vec4 vInfo; varying vec3 vL;
      #include <fog_pars_fragment>
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float h11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
      void main(){
        vec3 n = normalize(vN); float sd = vInfo.x, litR = vInfo.y, style = vInfo.z;
        vec3 base = uBase * mix(.75, 1.25, h11(sd * 7.)) * (style > 1.5 ? .8 : 1.);
        float up = clamp((vW.y + 2000.) / 4000., 0., 1.);
        vec3 c = base * (.6 + .5 * up) * (n.y > .5 ? 1.15 : (abs(n.x) > .5 ? .8 : 1.));
        if (n.y < .5) {
          vec2 uv = vec2(abs(n.x) > .5 ? vW.z : vW.x, vW.y);
          vec2 cs = style < .5 ? vec2(mix(40., 56., h11(sd*3.)), mix(70., 90., h11(sd*5.))) : style < 1.5 ? vec2(mix(90., 130., h11(sd*3.)), mix(66., 80., h11(sd*5.))) : vec2(34., 48.);
          vec2 q = uv / cs; vec2 cell = floor(q); vec2 f = fract(q); vec2 fw = fwidth(q);
          float ins = style < 1.5 ? smoothstep(.16, .16 + fw.x * 1.5, f.x) * smoothstep(.84, .84 - fw.x * 1.5, f.x) * smoothstep(.28, .28 + fw.y * 1.5, f.y) * smoothstep(.86, .86 - fw.y * 1.5, f.y)
                                  : smoothstep(.06, .1, f.x) * smoothstep(.94, .9, f.x) * smoothstep(.2, .3, f.y) * smoothstep(.9, .8, f.y);
          float far = clamp(max(fw.x, fw.y) * 2.5 - .3, 0., 1.);
          // vertical bands of glass / concrete give the façades structure even far away
          float band = step(.5, fract(uv.x / (cs.x * mix(3., 6., h11(sd * 13.)))));
          c *= .85 + .15 * band;
          vec3 glass = mix(uSky * .55, uSky * .9, f.y) * (1. - uNight * .85);
          c = mix(c, glass, ins * (1. - far) * .8);
          float r = h21(cell + sd * 91.7), fl = h21(vec2(cell.y * 1.7, sd * 13.1)), side = h21(vec2(floor(cell.x / 6.), sd + cell.y * .01));
          float lit = step(r, litR) * step(.18, fl) * step(.12, side);
          float hue = h21(cell * 1.3 + sd);
          vec3 wc = style > 1.5 ? vec3(.55, .75, 1.) : hue < .62 ? vec3(1., .6, .3) : hue < .86 ? vec3(.65, .8, 1.) : vec3(.85, 1., .86);
          float inten = mix(.3, 1., h21(cell + 3.3 + sd)) * mix(.65, 1.15, f.y);
          if (hue > .985) inten *= .6 + .4 * sin(uTime * (6. + 10. * r) + r * 50.);
          float e = mix(ins * lit * inten, litR * .45 * .55, far);
          c += wc * e * mix(.06, .5, uNight);
          c *= 1. - .3 * smoothstep(.0, .06, f.y) * smoothstep(.2, .1, f.y) * (1. - far);
          // aircraft warning light / crown strip on tall ones
          float tall = step(1200., vInfo.w);
          c += uNight * tall * vec3(1., .2, .15) * 3. * smoothstep(14., 0., length(vec2(vW.y - vInfo.w + 20., 0.))) * step(.5, fract(uTime * .5 + sd));
        }
        gl_FragColor = vec4(c, 1.);
        #include <fog_fragment>
      }`,
  });
  owned.mat.push(farM);
  {
    const list = [];
    for (let i = 0; i < 260; i++) {
      const z = -4800 - Math.pow(rnd(), 0.85) * 9000, x = rr(-9000, 11000), w = rr(320, 900), d = rr(320, 800);
      const tall = rnd() < 0.12, top = tall ? rr(900, 3400) : rr(-900, 700) + (z + 4800) * 0.02;
      list.push({ x, z, w, d, top, base: -6000, lit: rr(0.15, 0.5), style: rnd() < 0.55 ? 0 : rnd() < 0.7 ? 1 : 2 });
    }
    for (const [x, z, w, top] of [[-4200, -9000, 1100, 4600], [5600, -10000, 1300, 3900], [-1800, -12500, 900, 3300], [7800, -7000, 1000, 3000], [3400, -15000, 900, 2600], [1200, -8200, 700, 2700]]) list.push({ x, z, w, d: w, top, base: -6000, style: 2, lit: 0.5 });
    const m = new T.InstancedMesh(BOXG, farM, list.length), info = new Float32Array(list.length * 4), mm = new T.Matrix4();
    list.forEach((b, i) => { mm.makeScale(b.w, b.top - b.base, b.d); mm.setPosition(b.x, (b.top + b.base) / 2, b.z); m.setMatrixAt(i, mm); info.set([rnd() * 50 + 1, b.lit, b.style, b.top], i * 4); });
    const g = BOXG.clone(); g.setAttribute('aInfo', new T.InstancedBufferAttribute(info, 4)); m.geometry = g; owned.geo.push(g);
    m.frustumCulled = false; m.name = 'city-far'; m.renderOrder = 6; group.add(m); reflHide.push(m);
    // spires on the skyline towers (merged)
    const sp = new Builder(T, 200);
    for (const b of list.filter(b => b.style === 2 && b.top > 2400)) { sp.box(b.x, b.top + 60, b.z, b.w * 0.6, 120, b.d * 0.6); sp.cyl([b.x, b.top + 120, b.z], [b.x, b.top + 520, b.z], 14, 6, false, 3); }
    const sg = sp.build(); owned.geo.push(sg);
    const sm = new T.MeshStandardMaterial({ color: lin(night ? '#11131a' : '#6e747c'), roughness: 0.6, metalness: 0.6 }); owned.mat.push(sm);
    const spires = new T.Mesh(sg, sm); spires.renderOrder = 6; group.add(spires); reflHide.push(spires);
  }

  // ---------------------------------------------------------------- glTF props (instanced)
  const instances = [];
  // place(model, node|null, list of {x,y,z,ry,s}) after load; one InstancedMesh per primitive
  function place(name, node, list, opts = {}) {
    model(name).then(scene => {
      if (!scene) return;
      scene.updateMatrixWorld(true);
      const root = node ? scene.getObjectByName(node) : scene;
      if (!root) { console.warn('[city] node missing', name, node); return; }
      const inv = new T.Matrix4().copy(opts.raw === false ? scene.matrixWorld : root.matrixWorld).invert();
      root.traverse(o => {
        if (!o.isMesh) return;
        const local = new T.Matrix4().multiplyMatrices(inv, o.matrixWorld);
        const im = new T.InstancedMesh(o.geometry, o.material, list.length), mm = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler();
        list.forEach((p, i) => {
          e.set(p.rx || 0, p.ry || 0, p.rz || 0); q.setFromEuler(e);
          mm.compose(new T.Vector3(p.x, p.y, p.z), q, new T.Vector3(1, 1, 1).multiplyScalar((p.s || 1) * U)); mm.multiply(local);
          im.setMatrixAt(i, mm);
        });
        im.computeBoundingSphere(); im.name = 'city-' + name; im.renderOrder = 2;
        if (opts.env != null) [].concat(o.material).forEach(m => { m.envMapIntensity = opts.env; });
        group.add(im); instances.push(im);
      });
    });
  }

  // ---------------------------------------------------------------- OUR rooftop: structures and equipment (both stages)
  // stair bulkhead (left), HVAC deck + water tower (right), duct run, lamp posts, drains, barrels
  {
    const hx0 = -420, hx1 = 250, hz0 = -655, hz1 = -350, hh = 330, hcx = (hx0 + hx1) / 2, hcz = (hz0 + hz1) / 2;
    B.concrete.box(hcx, hh / 2, hcz, hx1 - hx0, hh, hz1 - hz0, 3, '-y');
    B.trim.box(hcx, 9, hcz, hx1 - hx0 + 8, 18, hz1 - hz0 + 8, 2, '-y');
    B.trim.box(hcx, hh + 7, hcz, hx1 - hx0 + 18, 14, hz1 - hz0 + 18, 3);
    // door: frame, leaf, kick plate, handle, canopy with tie rods
    const dx = 40, dw = 104, dhh = 222;
    B.steel.box(dx - dw / 2 - 5, dhh / 2, hz1 + 3, 10, dhh + 10, 8, 1.5); B.steel.box(dx + dw / 2 + 5, dhh / 2, hz1 + 3, 10, dhh + 10, 8, 1.5);
    B.steel.box(dx, dhh + 5, hz1 + 3, dw + 20, 10, 8, 1.5);
    B.shutter.box(dx, dhh / 2, hz1 - 1, dw, dhh, 4, 0, '-z');
    B.steel.box(dx, 18, hz1 + 1.5, dw - 8, 30, 2, 0.5, '-z');
    B.steel.cyl([dx + dw / 2 - 14, 105, hz1 + 2], [dx + dw / 2 - 14, 105, hz1 + 9], 2.2, 8, true); B.steel.box(dx + dw / 2 - 22, 105, hz1 + 9, 18, 3.5, 3.5, 1);
    B.steel.box(dx, 262, hz1 + 34, dw + 70, 7, 70, 2);
    B.steel.cyl([dx - dw / 2 - 25, 262, hz1 + 66], [dx - dw / 2 - 25, 312, hz1 + 2], 1.6, 6, false); B.steel.cyl([dx + dw / 2 + 25, 262, hz1 + 66], [dx + dw / 2 + 25, 312, hz1 + 2], 1.6, 6, false);
    // louvred vent
    B.steel.box(-250, 190, hz1 + 2, 120, 90, 6, 1.5);
    for (let k = 0; k < 8; k++) B.steel.box(-250, 152 + k * 10.5, hz1 + 5, 108, 2.2, 7, 0.4);
    // conduit up the wall + junction boxes
    B.paint.cyl([-120, 0, hz1 + 8], [-120, 300, hz1 + 8], 4, 8, false); B.steel.box(-120, 140, hz1 + 9, 36, 46, 14, 2);
    B.paint.cyl([-120, 300, hz1 + 8], [-120, 300, hz1 - 40], 4, 8, false);
    // right side face: cage ladder to the roof
    for (const dz of [-24, 24]) B.steel.cyl([hx1 + 14, 0, -500 + dz], [hx1 + 14, hh + 60, -500 + dz], 2.4, 6, false);
    for (let y = 26; y < hh + 50; y += 30) B.steel.cyl([hx1 + 14, y, -524], [hx1 + 14, y, -476], 1.5, 5, false);
    for (let y = 200; y < hh + 60; y += 40) B.steel.cyl([hx1 + 14, y, -524], [hx1 + 58, y, -500], 1.2, 4, false), B.steel.cyl([hx1 + 58, y, -500], [hx1 + 14, y, -476], 1.2, 4, false);
    for (const dz of [-524, -476]) B.steel.cyl([hx1, 330, dz], [hx1 + 14, 330, dz], 1.8, 5, false);
    // mast + dish on the bulkhead roof
    B.steel.cyl([-300, hh + 14, -560], [-300, hh + 330, -560], 5, 8, true, 3);
    B.steel.cyl([-300, hh + 220, -560], [-262, hh + 245, -540], 2, 5, false);
    B.steel.cyl([-262, hh + 245, -540], [-238, hh + 262, -528], 36, 16, true, 4);
    for (const [a, b2] of [[[-300, hh + 14, -560], [-360, hh + 14, -620]], [[-300, hh + 14, -560], [-230, hh + 14, -600]]]) B.steel.cyl(a, b2, 2, 4, false);
    B.steel.cyl([-300, hh + 150, -560], [-360, hh + 14, -620], 1.2, 4, false); B.steel.cyl([-300, hh + 150, -560], [-230, hh + 14, -600], 1.2, 4, false);
    // condensers on the bulkhead roof (silhouettes above the door)
    place('aircon', null, [{ x: -180, y: hh + 14, z: -470, s: 1.35 }, { x: -60, y: hh + 14, z: -470, s: 1.35 }]);
    place('security_light', null, [{ x: dx - dw / 2 - 40, y: 236, z: hz1 + 1, s: 1.0 }]);
    place('utility_box_02', null, [{ x: hx1 + 24, y: 40, z: -410, ry: Math.PI / 2, s: 1.0 }]);
    place('barrel', null, [{ x: 330, y: 0, z: -560, ry: 0.4, s: 1.0 }, { x: 400, y: 0, z: -600, ry: 1.9, s: 1.0 }, { x: 345, y: 88, z: -560, ry: 1.0, s: 1.0 }]);
  }
  {
    // HVAC deck: steel frame, tread plate, yellow guard rail, steps
    const x0 = 1660, x1 = 2300, z0 = -650, z1 = -380, h = 34, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    B.steel.box(cx, h / 2 - 2, cz, x1 - x0, h - 4, z1 - z0, 2, '-y');
    B.tread.box(cx, h - 2, cz, x1 - x0 + 4, 4, z1 - z0 + 4, 1);
    for (let x = x0 + 20; x < x1; x += 120) B.steel.box(x, h / 2, z1 + 2, 8, h, 4, 1);
    for (let x = x0 + 10; x <= x1 - 10; x += 150) B.yellow.cyl([x, h, z1 - 8], [x, h + 106, z1 - 8], 3, 8, false);
    B.yellow.cyl([x0 + 10, h + 106, z1 - 8], [x1 - 10, h + 106, z1 - 8], 3.4, 8, true); B.yellow.cyl([x0 + 10, h + 58, z1 - 8], [x1 - 10, h + 58, z1 - 8], 2.4, 8, true);
    B.yellow.box(cx, h + 6, z1 - 8, x1 - x0 - 20, 10, 2, 0.5);
    for (let k = 0; k < 2; k++) { B.steel.box(x0 - 40 - k * 0, 8 + k * 0, z1 - 80, 60, 16, 110, 1.5); }
    B.tread.box(x0 - 40, 17, z1 - 80, 62, 2, 112, 0.5);
    place('aircon', null, [{ x: 1760, y: h, z: -560, s: 1.5 }, { x: 1930, y: h, z: -560, s: 1.5 }, { x: 2100, y: h, z: -560, s: 1.5 }]);
    place('utility_box_01', null, [{ x: 2240, y: h, z: -600, s: 1.1 }]);
    place('barrel', null, [{ x: 1580, y: 0, z: -590, ry: 2.2 }]);
    // refrigerant lines from the condensers into the parapet chase
    for (const x of [1760, 1930, 2100]) B.paint.pipe([[x + 30, h + 20, -585], [x + 30, h + 20, -620], [x + 30, 90, -620], [x + 30, 90, -640]], 2.6, 6);
    B.paint.cyl([1700, 90, -640], [2280, 90, -640], 5, 10, true);
    // water tower behind the deck (on its own steel stand)
    const tx0 = 2140, tz = -560, r = 118, legH = 250, th = 250;
    for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      B.steel.box(tx0 + ax * r * 0.72, legH / 2 + h, tz + az * r * 0.72, 12, legH, 12, 2);
      B.steel.box(tx0 + ax * r * 0.72, h + 4, tz + az * r * 0.72, 30, 8, 30, 2);
    }
    for (const yy of [h + 90, h + 180]) { B.steel.box(tx0, yy, tz + r * 0.72, r * 1.44, 8, 6, 1); B.steel.box(tx0 + r * 0.72, yy, tz, 6, 8, r * 1.44, 1); B.steel.box(tx0 - r * 0.72, yy, tz, 6, 8, r * 1.44, 1); }
    B.steel.cyl([tx0 - r * 0.72, h + 90, tz + r * 0.72 + 4], [tx0 + r * 0.72, h + 180, tz + r * 0.72 + 4], 2, 5, false);
    B.steel.cyl([tx0 + r * 0.72, h + 90, tz + r * 0.72 + 4], [tx0 - r * 0.72, h + 180, tz + r * 0.72 + 4], 2, 5, false);
    B.steel.box(tx0, h + legH + 6, tz, r * 2.3, 12, r * 2.3, 3);
    const ty = h + legH + 12;
    B.corr.cyl([tx0, ty, tz], [tx0, ty + th, tz], r, 28, false);
    for (let k = 0; k <= 4; k++) B.steel.cyl([tx0, ty + th * k / 4 - 3, tz], [tx0, ty + th * k / 4 + 3, tz], r + 2.5, 28, false);
    B.steel.cyl([tx0, ty + th, tz], [tx0, ty + th + 70, tz], r + 6, 28, true, 8);
    B.steel.cyl([tx0, ty + th + 70, tz], [tx0, ty + th + 84, tz], 10, 8, true, 6);
    for (const dx of [-20, 20]) B.steel.cyl([tx0 + dx, h + 30, tz + r + 8], [tx0 + dx, ty + th + 20, tz + r + 8], 2.2, 6, false);
    for (let y = h + 50; y < ty + th; y += 30) B.steel.cyl([tx0 - 20, y, tz + r + 8], [tx0 + 20, y, tz + r + 8], 1.4, 4, false);
    B.paint.pipe([[tx0 - 30, ty, tz + 40], [tx0 - 30, h + 30, tz + 40], [tx0 - 30, h + 30, -640]], 7, 10);
  }
  // duct run on the bulkhead roof (a silhouette on the left, away from mid-screen)
  {
    const s = 1.5, z = -610, y = 330 + 14 + 0.19 * U * s, step = 0.95 * U * s, list = [];
    for (let x = -400; x + step <= 230; x += step) list.push({ x, y, z, ry: Math.PI / 2, s });
    place('airduct', 'modular_airduct_circular_double', list);
    place('airduct', 'modular_airduct_circular_fan', [{ x: -400, y, z, ry: -Math.PI / 2, s }]);
    for (let x = -360; x < 230; x += 130) B.steel.box(x, 330 + 14 + 8, z, 16, 16, 50, 1);
  }
  // lamp posts (heads glow at night)
  const lampHeads = [];
  for (const [x, z] of [[540, -610], [1500, -610]]) {
    B.paint.cyl([x, 0, z], [x, 380, z], 5.5, 10, false, 4);
    B.paint.box(x, 6, z, 30, 12, 30, 2);
    B.paint.cyl([x, 380, z], [x + 70, 404, z + 30], 3, 6, false);
    B.steel.box(x + 78, 404, z + 34, 54, 12, 30, 3);
    lampHeads.push([x + 78, 396, z + 34]);
  }
  // floor drains (square grates)
  for (const [x, z] of [[700, -420], [1330, -420]]) {
    B.steel.box(x, 1, z, 64, 2, 64, 1, '-y');
    for (let k = -3; k <= 3; k++) B.steel.box(x + k * 8, 2.2, z, 3, 1.6, 54, 0.4, '-y');
    B.steel.box(x, 2.5, z - 28, 60, 1.5, 4, 0.4, '-y'); B.steel.box(x, 2.5, z + 28, 60, 1.5, 4, 0.4, '-y');
  }
  place('manhole', null, [{ x: 1010, y: -0.5, z: -470, s: 1.2 }]);
  // fire escape on the left block's street face (seen above the bulkhead)
  {
    const fe = fireEscape, s = 300 / (4.0 * U), plats = [], stairs = [], rails = [], zf = -1180;
    for (const fx of [-250]) for (let f = 1; f <= fe.floors; f++) {
      const y = fe.y0 + f * fe.fh - 2; if (y < -700) continue;
      plats.push({ x: fx, y: y - 0.07 * U * s, z: zf + 0.51 * U * s, ry: Math.PI, s });
      rails.push({ x: fx, y: y + 0.71 * U * s, z: zf + 0.27 * U * s, ry: Math.PI, s });
      if (f < fe.floors) stairs.push({ x: fx, y: y - 1.6 * U * s + fe.fh, z: zf + 0.23 * U * s, ry: Math.PI, s });
    }
    place('fire_escape', 'modular_fire_escape_platform_middle', plats);
    place('fire_escape', 'modular_fire_escape_railing_middle', rails);
    place('fire_escape', 'modular_fire_escape_stairs', stairs);
  }

  // ---------------------------------------------------------------- signage (geometry shared; lit only at night)
  // one canvas atlas for every sign face -> a single draw call; neon tube outlines per colour
  const SIGNS = [
    { id: 'hotel', txt: 'HOTEL', vert: true, color: '#ff2f8a', rect: [0, 0, 256, 1024] },
    { id: 'ramen', txt: 'KAIJU RAMEN', color: '#27e3ff', rect: [256, 0, 1024, 256], sub: 'open late' },
    { id: 'bill', txt: 'PARAGON', color: '#ffae3a', rect: [256, 256, 1024, 512], bill: true },
    { id: 'open', txt: 'OPEN 24H', color: '#ffae3a', rect: [1280, 0, 768, 256] },
    { id: 'exit', txt: 'EXIT', color: '#3dff7a', rect: [1280, 256, 384, 192] },
    { id: 'noodle', txt: 'NOODLE BAR', color: '#ff2f8a', rect: [1280, 512, 768, 256] },
    { id: 'clash', txt: 'CLASH', color: '#9b5cff', rect: [1280, 768, 768, 256] },
  ];
  const atlas = ctx.canvasTex(2048, 1024, (c) => {
    c.fillStyle = night ? '#030306' : '#1c1d22'; c.fillRect(0, 0, 2048, 1024);
    for (const s of SIGNS) {
      const [x, y, w, h] = s.rect;
      c.save(); c.beginPath(); c.rect(x + 4, y + 4, w - 8, h - 8); c.clip();
      c.fillStyle = s.bill ? (night ? '#120a18' : '#2a2630') : (night ? '#06060a' : '#26272c'); c.fillRect(x, y, w, h);
      if (s.bill && !(dusk)) {
        // billboard art: diagonal energy streaks + slogan
        for (let k = 0; k < 9; k++) { c.fillStyle = k % 2 ? 'rgba(255,90,160,.55)' : 'rgba(80,200,255,.5)'; c.beginPath(); c.moveTo(x + k * 130 - 200, y + h); c.lineTo(x + k * 130 - 80, y + h); c.lineTo(x + k * 130 + 260, y); c.lineTo(x + k * 130 + 140, y); c.fill(); }
        c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(x, y + h * 0.3, w, h * 0.42);
      }
      c.textAlign = 'center'; c.textBaseline = 'middle';
      const lit = night && (!dusk || s.id === 'hotel' || s.id === 'exit');   // the storm has knocked out most of the signs
      const draw = (txt, cx, cy, size) => {
        c.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
        if (lit) {
          c.shadowColor = s.color; c.shadowBlur = size * 0.35; c.strokeStyle = s.color; c.lineWidth = size * 0.09; c.strokeText(txt, cx, cy);
          c.shadowBlur = size * 0.15; c.strokeText(txt, cx, cy); c.shadowBlur = 0;
          c.strokeStyle = '#fff6fb'; c.lineWidth = size * 0.03; c.strokeText(txt, cx, cy);
        } else {
          c.fillStyle = s.color; c.globalAlpha = night ? 0.16 : 0.55; c.fillText(txt, cx, cy); c.globalAlpha = 1;
          c.strokeStyle = night ? 'rgba(120,125,135,.35)' : 'rgba(230,235,240,.75)'; c.lineWidth = size * 0.035; c.strokeText(txt, cx, cy);
        }
      };
      if (s.vert) { const L = s.txt.split(''); L.forEach((ch, i) => draw(ch, x + w / 2, y + 110 + i * (h - 200) / (L.length - 1), 170)); }
      else if (s.bill) { draw(s.txt, x + w / 2, y + h * 0.5, 190); c.font = '700 44px sans-serif'; c.fillStyle = dusk ? 'rgba(120,110,100,.3)' : night ? '#ffd9a0' : '#e8e0d0'; c.shadowBlur = 0; c.fillText('THE ARENA NEVER SLEEPS', x + w / 2, y + h * 0.84); }
      else { draw(s.txt, x + w / 2, y + h * (s.sub ? 0.42 : 0.5), Math.min(h * 0.62, w / (s.txt.length * 0.62))); if (s.sub) { c.font = 'italic 700 40px sans-serif'; c.fillStyle = lit || !night ? s.color : 'rgba(90,100,110,.35)'; c.fillText(s.sub, x + w / 2, y + h * 0.84); } }
      c.restore();
    }
  }, true);
  atlas.anisotropy = aniso; owned.tex.push(atlas);
  const signM = night ? new T.MeshBasicMaterial({ map: atlas, color: new T.Color(1.45, 1.45, 1.45), fog: true }) : new T.MeshStandardMaterial({ map: atlas, roughness: 0.35, metalness: 0.1, envMapIntensity: 0.8 });
  signM.name = 'city-signs'; owned.mat.push(signM); mats.signs = signM; B.signs = new Builder(T, 100);
  // neon tube materials (bright at night, dead grey glass by day)
  const tubeCols = { m: '#ff2f8a', c: '#27e3ff', a: '#ffae3a', g: '#3dff7a', v: '#9b5cff' };
  for (const k in tubeCols) {
    const m = night ? new T.MeshBasicMaterial({ color: lin(tubeCols[k]).multiplyScalar(dusk && k !== 'm' && k !== 'g' ? 0.18 : 4.5) }) : new T.MeshStandardMaterial({ color: lin(tubeCols[k]).lerp(lin('#9aa0a8'), 0.6), roughness: 0.2, metalness: 0, transparent: false });
    m.name = 'city-neon-' + k; owned.mat.push(m); mats['neon_' + k] = m; B['neon_' + k] = new Builder(T, 100);
  }
  const lampM = night ? new T.MeshBasicMaterial({ color: new T.Color(6, 5.2, 4.2) }) : new T.MeshStandardMaterial({ color: lin('#d8dde2'), roughness: 0.15, emissive: lin('#ffffff'), emissiveIntensity: 0.15 });
  lampM.name = 'city-lamp'; owned.mat.push(lampM); mats.lamp = lampM; B.lamp = new Builder(T, 100);
  for (const [x, y, z] of lampHeads) B.lamp.box(x, y - 3, z, 46, 4, 24, 1);
  for (const v of craneLamps) (night ? B.neon_m : B.lamp).box(v.x, v.y, v.z, 16, 16, 16);
  // a sign: backing cabinet (steel), face (atlas quad), neon tube outline, brackets; m = placement matrix (face local +z)
  const signAt = (id, m, w, h, tube, opts = {}) => {
    const s = SIGNS.find(q => q.id === id), [ax, ay, aw, ah] = s.rect, u0 = ax / 2048, u1 = (ax + aw) / 2048, v0 = 1 - (ay + ah) / 1024, v1 = 1 - ay / 1024;
    const dpt = opts.depth || 24;
    for (const b of [B.steel, B.signs, B['neon_' + tube], B.paint]) b.setM(m);
    B.steel.box(0, 0, -dpt / 2, w + 16, h + 16, dpt, 3);
    B.signs.quad([-w / 2, -h / 2, 1], [w / 2, -h / 2, 1], [w / 2, h / 2, 1], [-w / 2, h / 2, 1], [0, 0, 1], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    const r = opts.tubeR || 2.6, o = 5, P = [[-w / 2 - o, -h / 2 - o, 6], [w / 2 + o, -h / 2 - o, 6], [w / 2 + o, h / 2 + o, 6], [-w / 2 - o, h / 2 + o, 6], [-w / 2 - o, -h / 2 - o, 6]];
    B['neon_' + tube].pipe(P, r, 6);
    for (let k = 0; k < 4; k++) { const px = P[k]; B.steel.box(px[0], px[1], 3, 6, 6, 6, 1); }
    if (opts.brackets) for (const bx of [-w * 0.35, w * 0.35]) B.paint.cyl([bx, -h / 2 - 8, -dpt], [bx, -h / 2 - 8 - opts.brackets, -dpt - 10], 3, 6, false), B.paint.cyl([bx, h / 2 + 8, -dpt], [bx, h / 2 + 8 + 30, -dpt - 10], 3, 6, false);
    for (const b of [B.steel, B.signs, B['neon_' + tube], B.paint]) b.reset();
  };
  const at = (x, y, z, ry = 0) => new T.Matrix4().makeRotationY(ry).setPosition(x, y, z);
  signAt('hotel', at(215, 420, -1330), 92, 380, 'm', { depth: 30 });           // blade sign on the brick block
  B.steel.box(170, 420 + 150, -1345, 90, 8, 8, 1); B.steel.box(170, 420 - 150, -1345, 90, 8, 8, 1);
  signAt('ramen', at(2300, 520, -1300), 520, 130, 'c', { depth: 26 });          // on the modern block
  signAt('bill', at(-250, 640, -2880), 700, 350, 'a', { depth: 30, brackets: 60 }); // billboard high on the far-left block
  signAt('open', at(1745, 240, -2335), 130, 44, 'a');                          // little shop sign low in the centre
  signAt('exit', at(40, 300, -347), 70, 34, 'g', { depth: 12, tubeR: 1.4 });   // over the bulkhead door
  signAt('noodle', at(2560, 260, -1305), 300, 100, 'm');
  signAt('clash', at(2450, 760, -2985), 340, 112, 'v', { depth: 30 });         // on the right tower, below the HUD band
  // strip lights tracing the tower edges (night accent)
  B.neon_c.cyl([2895, -400, -2992], [2895, 2100, -2992], 2, 6, false);
  B.neon_v.cyl([-1595, 600, -3592], [-1595, 1500, -3592], 3, 6, false);
  const signLights = { hotel: [215, 420, -1250], ramen: [2300, 520, -1220], exit: [40, 300, -300], lamps: lampHeads };

  // ---------------------------------------------------------------- environment probe for PBR reflections
  const envScene = makeEnvScene(T, dusk
    ? { sky: '#1a2230', horizon: '#3a3440', ground: '#08090c', panels: [{ color: '#ffb066', intensity: 1.8, dir: [0.1, 0.25, -1], size: 34 }, { color: '#9fb4d8', intensity: 1.5, dir: [-0.5, 1, 0.3], size: 36 }, { color: '#ff2f8a', intensity: 1.4, dir: [-0.8, 0.3, -0.5], size: 20 }, { color: '#ff3a2a', intensity: 1.2, dir: [0.9, 0.4, -0.4], size: 10 }] }
    : night
    ? { sky: '#121a30', horizon: '#3a2a48', ground: '#0a0a10', panels: [{ color: '#ff3a8c', intensity: 3.2, dir: [-0.7, 0.25, -0.7], size: 30 }, { color: '#2ee6ff', intensity: 3.0, dir: [0.8, 0.3, -0.6], size: 24 }, { color: '#ffb066', intensity: 1.6, dir: [0.2, 0.15, -1], size: 40 }, { color: '#c8d4ff', intensity: 1.4, dir: [-0.4, 1, 0.5], size: 30 }] }
    : { sky: '#c4cad2', horizon: '#9aa1aa', ground: '#3a3c40', panels: [{ color: '#ffffff', intensity: 2.0, dir: [-0.3, 1, -0.4], size: 60 }, { color: '#dfe6ee', intensity: 1.2, dir: [0.5, 0.4, -0.8], size: 40 }] });

  // ---------------------------------------------------------------- finish: merge builders into meshes
  function finish() {
    for (const k in B) {
      if (!B[k].count()) continue;
      const g = B[k].build(); owned.geo.push(g);
      const m = new T.Mesh(g, mats[k]); m.name = 'city-' + k; m.receiveShadow = false; m.castShadow = false;
      // draw near-to-far so early depth rejects hidden pixels (three sorts by material before depth otherwise)
      m.renderOrder = k === 'glass' ? 4 : /^(neon|signs|lamp)/.test(k) ? 5 : 3;
      group.add(m);
    }
  }
  const ready = () => Promise.all(pending.slice()).then(() => new Promise(r => setTimeout(r, 0)));

  // ---------------------------------------------------------------- per frame
  function tick(cx, t) {
    const time = t / 60;
    floorU.uTime.value = time; winU.uTime.value = time; farU.uTime.value = time;
  }
  function dispose() {
    owned.geo.forEach(g => g.dispose()); owned.mat.forEach(m => m.dispose()); owned.tex.forEach(t => t.dispose());
    owned.rt.forEach(r => r.dispose && r.dispose());
    instances.forEach(im => im.dispose && im.dispose());   // instance buffers only; glTF geometry/materials are shared
    envScene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    group.removeFromParent();
  }
  return { waiting, group, mats, B, Builder, signLights, SIGNS, tx, model, place, finish, ready, tick, dispose, setReflectorScale, envScene, floor, refl, reflHide, floorU, winU, farU, FLOOR, fireEscape, owned, rnd, rr, lin, building, roofClutter };
}

// ------------------------------------------------------------------ rain streaks + floor splashes (both city stages)
// opts: { n, color, tints: [{ x, z, r, color, k }], bright }
export function makeRain(ctx, parent, opts = {}) {
  const { T, col } = ctx;
  const N = opts.n || 1800, pos = new Float32Array(N * 6), clr = new Float32Array(N * 6);
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage)); g.setAttribute('color', new T.BufferAttribute(clr, 3));
  const m = new T.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false });
  const rain = new T.LineSegments(g, m); rain.frustumCulled = false; rain.name = 'city-rain'; parent.add(rain);
  const base = col(opts.color || '#9aa6ba'), tints = (opts.tints || []).map(t => Object.assign({}, t, { c: col(t.color) })), bright = opts.bright ?? 1;
  const drops = Array.from({ length: N }, () => ({ x: 0, y: Math.random() * 1500, z: 0, v: 0, c: new T.Color() }));
  const respawn = (d, cx, top) => {
    d.x = cx + (Math.random() * 2 - 1) * 1500; d.z = -1300 + Math.random() * 2300; if (top) d.y = 1300 + Math.random() * 300; d.v = 26 + Math.random() * 10;
    const near = Math.max(0, 1 - Math.abs(d.z - 100) / 1600), b = (0.08 + Math.random() * 0.16) * (0.5 + near * 0.5) * bright;
    d.c.copy(base); for (const t of tints) d.c.lerp(t.c, Math.max(0, 1 - Math.hypot(d.x - t.x, d.z - t.z) / t.r) * t.k);
    d.c.multiplyScalar(b);
  };
  drops.forEach(d => respawn(d, 1000, false));
  // splashes: points with a crown-ring sprite shader
  const NS = 360, sPos = new Float32Array(NS * 3), sAge = new Float32Array(NS).fill(-1), sSize = new Float32Array(NS);
  const sg = new T.BufferGeometry();
  sg.setAttribute('position', new T.BufferAttribute(sPos, 3).setUsage(T.DynamicDrawUsage));
  sg.setAttribute('aT', new T.BufferAttribute(sAge, 1).setUsage(T.DynamicDrawUsage));
  sg.setAttribute('aS', new T.BufferAttribute(sSize, 1));
  const sm = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uCol: { value: col(opts.splash || '#8a94a6') } },
    vertexShader: `attribute float aT, aS; varying float vT;
      void main(){ vT = aT; vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv; gl_PointSize = aT < 0. ? 0. : aS * (.6 + aT) * 1400. / -mv.z; }`,
    fragmentShader: `uniform vec3 uCol; varying float vT;
      void main(){ vec2 p = gl_PointCoord * 2. - 1.;
        float ring = smoothstep(.16, 0., abs(length(vec2(p.x, (p.y - .55) * 3.2)) - vT * .85));
        float spray = smoothstep(.22, 0., abs(abs(p.x) - .25 - vT * .25)) * smoothstep(.65, .2 - vT * .5, p.y) * step(-.2 + vT * .4, p.y) * .7;
        float a = max(ring, spray) * (1. - vT) * .5; if (a < .01) discard;
        gl_FragColor = vec4(uCol * a, 1.); }`,
  });
  const splash = new T.Points(sg, sm); splash.frustumCulled = false; splash.name = 'city-splash'; parent.add(splash);
  let sNext = 0, lastT = 0;
  function tick(cx, t) {
    const dt = lastT ? Math.max(0, Math.min(4, t - lastT)) : 1; lastT = t;
    let spawned = 0;
    for (let k = 0; k < N; k++) {
      const d = drops[k]; d.y -= d.v * dt; d.x -= 2.2 * dt;
      if (d.y < 0) {
        if (d.z > -640 && spawned < 24 && Math.random() < 0.6) { const i = sNext++ % NS; sPos[i * 3] = d.x; sPos[i * 3 + 1] = 1; sPos[i * 3 + 2] = d.z; sAge[i] = 0; sSize[i] = 14 + Math.random() * 12; spawned++; }
        respawn(d, cx, true);
      } else if (Math.abs(d.x - cx) > 1600) respawn(d, cx, true);
      const L = 46, o = k * 6;
      pos[o] = d.x; pos[o + 1] = d.y; pos[o + 2] = d.z; pos[o + 3] = d.x + 3.5; pos[o + 4] = d.y + L; pos[o + 5] = d.z;
      clr[o] = d.c.r; clr[o + 1] = d.c.g; clr[o + 2] = d.c.b; clr[o + 3] = clr[o + 4] = clr[o + 5] = 0;
    }
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    for (let k = 0; k < NS; k++) if (sAge[k] >= 0) { sAge[k] += 0.11 * dt; if (sAge[k] >= 1) sAge[k] = -1; }
    sg.attributes.position.needsUpdate = true; sg.attributes.aT.needsUpdate = true; sg.attributes.aS.needsUpdate = true;
  }
  function dispose() { g.dispose(); m.dispose(); sg.dispose(); sm.dispose(); }
  return { rain, splash, tick, dispose };
}
