// Paragon Clash: "Harbor Rooftop" arena (stage 0) as a standalone module.
// Overcast, raining, a silver break in the clouds. Everything is procedural: a baked cloud sky, a real-scale city
// in layered haze, a cluttered wet rooftop, a concrete floor with puddles that reflect (one planar reflection,
// broken up by wetness, blur and rain ripples in the floor shader), rain streaks, splashes and drifting mist.
// build(ctx) returns the stage object paragon3d.js expects.

export function build(ctx) {
  const { T, R, A, canvasTex, mesh, setShadow } = ctx;
  const SW = A.STAGE_W;
  const group = new T.Group();
  group.name = 'arena-roof';
  const owned = { tex: [], rt: [], geo: [], mat: [] };

  // ------------------------------------------------------------------ helpers
  const mulberry = (s) => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const rand = mulberry(90210);
  const rr = (a, b) => a + rand() * (b - a);
  const lin = (r, g, b) => new T.Color().setRGB(r, g, b); // linear working space
  const tex = (w, h, draw, srgb = true, rep = true) => { const t = canvasTex(w, h, draw, srgb); if (rep) t.wrapS = t.wrapT = T.RepeatWrapping; owned.tex.push(t); return t; };
  const grain = (c, w, h, amp, mono = true) => { // per-pixel noise
    const d = c.getImageData(0, 0, w, h), p = d.data;
    for (let i = 0; i < p.length; i += 4) { const n = (Math.random() - 0.5) * amp; p[i] += n; p[i + 1] += mono ? n : (Math.random() - 0.5) * amp; p[i + 2] += mono ? n : (Math.random() - 0.5) * amp; }
    c.putImageData(d, 0, 0);
  };
  const blobs = (c, w, h, n, rmin, rmax, style, blur, wrap = true) => {
    c.filter = `blur(${blur}px)`;
    for (let i = 0; i < n; i++) {
      const x = Math.random() * w, y = Math.random() * h, rx = rmin + Math.random() * (rmax - rmin), ry = rx * (0.3 + Math.random() * 0.7), a = Math.random() * 3;
      c.fillStyle = typeof style === 'function' ? style() : style;
      for (const [ox, oy] of wrap ? [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]] : [[0, 0]]) { c.beginPath(); c.ellipse(x + ox, y + oy, rx, ry, a, 0, 7); c.fill(); }
    }
    c.filter = 'none';
  };
  const streaks = (c, w, h, n, alpha, len) => { // rain run-off streaks down a wall
    for (let i = 0; i < n; i++) {
      const x = Math.random() * w, y = Math.random() * h, l = len * (0.4 + Math.random()), ww = 1 + Math.random() * 5;
      const g = c.createLinearGradient(0, y, 0, y + l); g.addColorStop(0, `rgba(20,22,24,${alpha * Math.random()})`); g.addColorStop(1, 'rgba(20,22,24,0)');
      c.fillStyle = g; c.fillRect(x, y, ww, l);
    }
  };
  // geometry with uvs scaled to world units, and a per-vertex colour (tint, top/bottom grime)
  function paint(g, tint = [1, 1, 1], top = 1, bottom = 1) {
    const n = g.attributes.position.count, p = g.attributes.position, nr = g.attributes.normal, c = new Float32Array(n * 3);
    let y0 = Infinity, y1 = -Infinity; for (let i = 0; i < n; i++) { y0 = Math.min(y0, p.getY(i)); y1 = Math.max(y1, p.getY(i)); }
    for (let i = 0; i < n; i++) {
      const t = (p.getY(i) - y0) / Math.max(1e-3, y1 - y0), up = nr.getY(i) > 0.9 ? top : 1, k = up * (bottom + (1 - bottom) * t);
      c[i * 3] = tint[0] * k; c[i * 3 + 1] = tint[1] * k; c[i * 3 + 2] = tint[2] * k;
    }
    g.setAttribute('color', new T.BufferAttribute(c, 3));
    return g;
  }
  function boxUV(w, h, d, tw, th, ou = 0, ov = 0, capUV = null) {
    const g = new T.BoxGeometry(w, h, d), uv = g.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      if (capUV && (f === 2 || f === 3)) uv.setXY(i, capUV[0], capUV[1]);
      else uv.setXY(i, ou + uv.getX(i) * dims[f][0] / tw, ov + uv.getY(i) * dims[f][1] / th);
    }
    return g;
  }
  function cylUV(r0, r1, h, seg, tw, th, open = false) {
    const g = new T.CylinderGeometry(r0, r1, h, seg, 1, open), uv = g.attributes.uv;
    const circ = 2 * Math.PI * Math.max(r0, r1);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * circ / tw, uv.getY(i) * h / th);
    return g;
  }
  // batches of static geometry merged per material (few draw calls)
  const batches = {};
  function batch(key, mat, opts = {}) { batches[key] = { mat, geos: [], cast: opts.cast !== false, receive: opts.receive !== false }; }
  const M4 = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), S1 = new T.Vector3(1, 1, 1), P = new T.Vector3();
  function put(key, g, x, y, z, rx = 0, ry = 0, rz = 0, tint, top = 1, bottom = 1) {
    if (!g.attributes.color || tint) paint(g, tint || [1, 1, 1], top, bottom);
    M4.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S1); g.applyMatrix4(M4);
    batches[key].geos.push(g);
  }
  function flush() {
    for (const k in batches) {
      const b = batches[k]; if (!b.geos.length) continue;
      const g = T.mergeGeometries(b.geos, false); b.geos.forEach(x => x.dispose());
      g.computeBoundingSphere();
      const m = mesh(g, b.mat, b.cast); m.receiveShadow = b.receive; m.name = 'roof-' + k;
      group.add(m); owned.geo.push(g);
    }
  }
  const std = (o) => { const m = new T.MeshStandardMaterial(o); owned.mat.push(m); return m; };

  // ------------------------------------------------------------------ palette (linear)
  const HOR = lin(0.175, 0.205, 0.245);   // horizon haze
  const ZEN = lin(0.052, 0.062, 0.078);   // heavy cloud bellies
  const SUN = new T.Vector3(-0.42, 0.13, -0.9).normalize(); // the bright break in the clouds (behind, upper left)
  const FOG = HOR.clone().multiplyScalar(0.97);

  // ------------------------------------------------------------------ sky (baked once into a half-float target)
  const NOISE = `
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 7; i++) { s += a * vn(p); p = m * p + 3.7; a *= .5; } return s; }
`;
  const SKY = NOISE + `
uniform vec3 uHor, uZen, uSun;
vec3 sky(vec3 d){
  float e = d.y, eu = max(e, 0.);
  vec2 cp = d.xz / (eu + .07) * 1.15 + vec2(4.0, 0.0);
  vec2 q = vec2(fbm(cp * .45 + vec2(1.7, 9.2)), fbm(cp * .45 + vec2(8.3, 2.8)));
  float n = fbm(cp * .9 + q * 2.2);
  float fine = fbm(cp * 3.2 + q * 4.0 + 11.);
  float th = clamp((n - .34) * 2.4 + (fine - .5) * .55, 0., 1.);
  float s = max(dot(d, uSun), 0.);
  float glow = pow(s, 7.), core = pow(s, 40.);
  vec3 thin = mix(uHor, vec3(.42, .45, .49), .35), thick = uZen;
  vec3 c = mix(thin, thick, smoothstep(0., 1., th));
  float lit = (1. - th);
  c += vec3(.80, .84, .88) * glow * lit * lit * 1.6;
  c += vec3(1.0, .99, .96) * core * (1. - th * .85) * 2.4;
  c += vec3(.55, .58, .62) * glow * smoothstep(.2, .5, th) * (1. - smoothstep(.5, .85, th)) * .7; // silver edges
  // rain shafts hanging under the cloud base
  float az = atan(d.x, -d.z);
  float sh = smoothstep(.45, .8, fbm(vec2(az * 9., 1.3))) * exp(-eu * 14.);
  c = mix(c, uHor * .8, sh * .35);
  c = mix(c, uHor, exp(-eu * 11.));
  // the city's farthest edge, lost in haze
  float b = floor(az * 160.), bh = .002 + pow(h21(vec2(b, 7.)), 4.) * .028 + .004 * vn(vec2(az * 30., 2.));
  c = mix(c, uHor * .86, step(e, bh) * .7);
  if (e < 0.) c = mix(uHor * .86, uHor * .6, clamp(-e * 3., 0., 1.));
  return c;
}`;
  const skyU = { uHor: { value: HOR }, uZen: { value: ZEN }, uSun: { value: SUN } };
  const SKYZ = -60000, SKYW = 70000, SKYH = 32000, SKYY = 0, EYE = new T.Vector3(SW / 2, 260, 1560);
  const skyRT = new T.WebGLRenderTarget(2048, 1024, { type: T.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  owned.rt.push(skyRT);
  {
    const bm = new T.ShaderMaterial({
      uniforms: { ...skyU, uPlane: { value: new T.Vector4(SW / 2, SKYW, SKYY, SKYH) }, uEye: { value: EYE }, uZ: { value: SKYZ } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: SKY + `
uniform vec4 uPlane; uniform vec3 uEye; uniform float uZ; varying vec2 vUv;
void main(){ vec3 P = vec3(uPlane.x + (vUv.x - .5) * uPlane.y, uPlane.z + (vUv.y - .5) * uPlane.w, uZ);
  gl_FragColor = vec4(sky(normalize(P - uEye)) + (h21(gl_FragCoord.xy) - .5) / 400., 1.); }`,
      depthTest: false, depthWrite: false,
    });
    const bs = new T.Scene(), q = new T.Mesh(new T.PlaneGeometry(2, 2), bm); q.frustumCulled = false; bs.add(q);
    const prev = R.getRenderTarget(); R.setRenderTarget(skyRT); R.render(bs, new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)); R.setRenderTarget(prev);
    q.geometry.dispose(); bm.dispose();
  }
  const skyMat = new T.MeshBasicMaterial({ map: skyRT.texture, fog: false, depthWrite: false }); owned.mat.push(skyMat);
  const skyPlane = new T.Mesh(new T.PlaneGeometry(SKYW, SKYH), skyMat); owned.geo.push(skyPlane.geometry);
  skyPlane.position.set(SW / 2, SKYY, SKYZ); group.add(skyPlane);

  // overcast environment for image-based lighting: the same sky as seen from the roof, a dark wet city below
  const envScene = new T.Scene();
  {
    const em = new T.ShaderMaterial({
      uniforms: skyU, side: T.BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: SKY + `
varying vec3 vD;
void main(){ vec3 d = normalize(vD); vec3 c = sky(d);
  float az = atan(d.x, -d.z), b = floor(az * 24.), bh = .03 + h21(vec2(b, 3.)) * .12;     // surrounding towers
  c = mix(c, uHor * .55, step(d.y, bh) * step(-.02, d.y));
  if (d.y < -.02) c = mix(uHor * .45, uZen * .7, clamp(-d.y * 2., 0., 1.));                   // wet roof below
  gl_FragColor = vec4(c, 1.); }`,
    });
    envScene.add(new T.Mesh(new T.SphereGeometry(50, 64, 32), em));
  }

  // ------------------------------------------------------------------ facades (real scale: bay 300, storey 680 units)
  const TW = 1200, TH = 2720; // a tile is 4 bays x 4 storeys
  function facade(style, mode) {
    return tex(512, 1024, (c, w, h) => {
      const r = mulberry(style * 7919 + 13), BW = w / 4, FH = h / 4, alb = mode === 'a', rough = mode === 'r', emi = mode === 'e';
      const gray = (v) => `rgb(${v | 0},${v | 0},${v | 0})`;
      const F = (css, x, y, ww, hh) => { c.fillStyle = css; c.fillRect(x, y, ww, hh); };
      const lit = (x, y, ww, hh, p) => { const on = r() < p, l = 0.5 + r() * 0.5; if (emi && on) { const g = c.createLinearGradient(0, y, 0, y + hh); g.addColorStop(0, `rgba(255,205,150,${l})`); g.addColorStop(1, `rgba(255,185,120,${l * 0.5})`); c.fillStyle = g; c.fillRect(x, y, ww, hh); } return on; };
      const glass = (x, y, ww, hh, k) => { // reflective pane: lighter at the top (sky), darker below
        const g = c.createLinearGradient(0, y, 0, y + hh); g.addColorStop(0, `rgb(${92 * k | 0},${104 * k | 0},${118 * k | 0})`); g.addColorStop(1, `rgb(${38 * k | 0},${46 * k | 0},${56 * k | 0})`);
        c.fillStyle = g; c.fillRect(x, y, ww, hh);
      };
      if (style === 0) { // glass curtain wall
        F(alb ? '#767d86' : rough ? gray(120) : '#000', 0, 0, w, h);
        for (let f = 0; f < 4; f++) for (let b = 0; b < 4; b++) {
          const x = b * BW, y = f * FH, k = 0.8 + r() * 0.35, blind = r() < 0.35, bl = r() * 0.5;
          if (alb) { F(`rgb(${40 * k | 0},${47 * k | 0},${56 * k | 0})`, x + 3, y + FH * 0.76, BW - 6, FH * 0.22); glass(x + 3, y + 3, BW - 6, FH * 0.72, k);
            if (blind) { c.fillStyle = 'rgba(190,190,180,.18)'; for (let yy = y + 6; yy < y + 6 + FH * 0.72 * bl; yy += 3) c.fillRect(x + 4, yy, BW - 8, 1); } }
          if (rough) { F(gray(80), x + 3, y + FH * 0.76, BW - 6, FH * 0.22); F(gray(22), x + 3, y + 3, BW - 6, FH * 0.72); }
          if (emi) F('#000', x, y, BW, FH);
          lit(x + 3, y + 3, BW - 6, FH * 0.72, 0.1);
          if (alb) { F('rgba(150,158,168,.6)', x + BW / 2 - 1, y, 2, FH * 0.75); }
        }
        if (alb) streaks(c, w, h, 90, 0.18, 260);
      } else if (style === 1) { // board-formed concrete, punched windows
        if (alb) { F('#77736c', 0, 0, w, h); grain(c, w, h, 26); blobs(c, w, h, 30, 20, 90, () => `rgba(60,58,54,${Math.random() * 0.15})`, 18); }
        else F(rough ? gray(232) : '#000', 0, 0, w, h);
        for (let f = 0; f < 4; f++) for (let b = 0; b < 4; b++) {
          const x = b * BW + BW * 0.17, y = f * FH + FH * 0.2, ww = BW * 0.66, hh = FH * 0.52, k = 0.75 + r() * 0.35;
          if (alb) { F('rgba(20,20,22,.85)', x - 4, y - 5, ww + 8, hh + 8); glass(x, y, ww, hh, k); F('#b3afa6', x - 6, y + hh + 2, ww + 12, 7);
            for (const sx of [x - 4, x + ww + 1]) { const g = c.createLinearGradient(0, y + hh + 9, 0, y + hh + 9 + FH * 0.55); g.addColorStop(0, 'rgba(30,30,32,.45)'); g.addColorStop(1, 'rgba(30,30,32,0)'); c.fillStyle = g; c.fillRect(sx, y + hh + 9, 4, FH * 0.55); }
            F('rgba(30,34,40,.8)', x + ww / 2 - 1, y, 3, hh); }
          if (rough) F(gray(30), x, y, ww, hh);
          if (emi) F('#000', x, y, ww, hh);
          lit(x, y, ww, hh, 0.09);
        }
        if (alb) { c.fillStyle = 'rgba(0,0,0,.16)'; for (let f = 0; f < 4; f++) c.fillRect(0, f * FH + FH - 3, w, 3); }
      } else if (style === 2) { // old harbour brick warehouse
        if (alb) {
          F('#5d3a2f', 0, 0, w, h);
          for (let y = 0; y < h; y += 7) for (let x = -(y / 7 % 2) * 11; x < w; x += 22) { const v = Math.random() * 30 - 15; c.fillStyle = `rgb(${96 + v | 0},${58 + v * 0.6 | 0},${46 + v * 0.5 | 0})`; c.fillRect(x + 1, y + 1, 20, 5); }
          grain(c, w, h, 18); streaks(c, w, h, 140, 0.35, 300); blobs(c, w, h, 20, 40, 140, () => `rgba(20,16,14,${Math.random() * 0.25})`, 22);
        } else F(rough ? gray(236) : '#000', 0, 0, w, h);
        for (let f = 0; f < 4; f++) for (let b = 0; b < 4; b++) {
          const x = b * BW + BW * 0.2, y = f * FH + FH * 0.22, ww = BW * 0.6, hh = FH * 0.58, k = 0.7 + r() * 0.3, broken = r();
          if (alb) { F('#9a948a', x - 6, y - 12, ww + 12, 12); F('#8e887e', x - 4, y + hh, ww + 8, 6); F('#2c3432', x, y, ww, hh);
            for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) { const pk = k * (0.8 + Math.random() * 0.4); glass(x + 3 + i * (ww - 3) / 3, y + 3 + j * (hh - 3) / 4, (ww - 3) / 3 - 3, (hh - 3) / 4 - 3, broken < 0.1 && i === 1 && j === 2 ? 0.3 : pk); } }
          if (rough) { F(gray(150), x, y, ww, hh); for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) F(gray(35), x + 3 + i * (ww - 3) / 3, y + 3 + j * (hh - 3) / 4, (ww - 3) / 3 - 3, (hh - 3) / 4 - 3); }
          if (emi) F('#000', x, y, ww, hh);
          lit(x + 3, y + 3, ww - 6, hh - 6, 0.06);
        }
      } else { // ribbon windows: concrete spandrels and continuous glass bands
        if (alb) { F('#8a8986', 0, 0, w, h); grain(c, w, h, 16); } else F(rough ? gray(210) : '#000', 0, 0, w, h);
        for (let f = 0; f < 4; f++) {
          const y = f * FH + FH * 0.38, hh = FH * 0.56, k = 0.85 + r() * 0.25;
          if (alb) { glass(0, y, w, hh, k); for (let x = 0; x < w; x += 32) F('rgba(120,126,132,.9)', x, y, 3, hh); F('rgba(0,0,0,.35)', 0, y, w, 4); }
          if (rough) F(gray(26), 0, y, w, hh);
          if (emi) F('#000', 0, y, w, hh);
          for (let b = 0; b < 8; b++) lit(b * 64 + 3, y, 58, hh, 0.07);
        }
        if (alb) streaks(c, w, h, 110, 0.22, 200);
      }
    }, mode !== 'r');
  }
  const lam = (o) => { const m = new T.MeshLambertMaterial(o); owned.mat.push(m); return m; }; // distant: diffuse only, cheap
  const FAC = [0, 1, 2, 3].map(s => lam({ map: facade(s, 'a'), emissiveMap: facade(s, 'e'), emissive: new T.Color('#ffd6aa'), emissiveIntensity: 0.45, vertexColors: true }));
  FAC.forEach((m, i) => batch('fac' + i, m, { cast: false, receive: false }));

  // generic weathered concrete (caps, clutter, our bulkhead and parapet)
  const CONC = tex(512, 512, (c, w, h) => {
    c.fillStyle = '#8a8781'; c.fillRect(0, 0, w, h); grain(c, w, h, 34);
    blobs(c, w, h, 26, 20, 110, () => `rgba(${Math.random() < 0.5 ? '50,48,44' : '150,146,140'},${Math.random() * 0.18})`, 20);
    streaks(c, w, h, 160, 0.4, 220);
    c.fillStyle = 'rgba(0,0,0,.18)'; for (let y = 0; y < h; y += 128) c.fillRect(0, y, w, 2); // form-work lines
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(30,30,30,${Math.random() * 0.4})`; c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 0, 7); c.fill(); }
  });
  const capMat = lam({ map: CONC, vertexColors: true });
  batch('cap', capMat, { cast: false, receive: false });
  const darkFarMat = lam({ color: '#505458', vertexColors: true });
  batch('farmetal', darkFarMat, { cast: false, receive: false });

  // ------------------------------------------------------------------ the city: three depth layers + harbour cranes
  const BASE = -9000;
  function building(x, zf, w, d, top, style, clutter) {
    const h = top - BASE, k = 0.5 + rand() * 0.25, tint = [k * rr(0.95, 1.05), k, k * rr(0.95, 1.08)];
    const g = boxUV(w, h, d, TW, TH, Math.floor(rand() * 4) / 4, Math.floor(rand() * 4) / 4 - ((h / TH) % 1), [0.005, 0.005]);
    put('fac' + style, g, x, BASE + h / 2, zf - d / 2, 0, 0, 0, tint, 0.35, 0.55);
    // parapet / cornice band hides the cut through the top storey
    put('cap', boxUV(w + 40, 110, d + 40, 700, 700), x, top + 30, zf - d / 2, 0, 0, 0, [0.85, 0.85, 0.85], 0.6, 0.7);
    if (rand() < 0.5) put('cap', boxUV(w + 20, 40, d + 20, 700, 700), x, top - 260, zf - d / 2, 0, 0, 0, [0.7, 0.7, 0.72]);
    if (!clutter) return;
    // rooftop clutter (seen in silhouette against the clouds)
    const nP = 1 + (rand() * 3 | 0);
    for (let i = 0; i < nP; i++) { const pw = rr(0.15, 0.35) * w, ph = rr(250, 620), pd = rr(0.2, 0.4) * d; put('cap', boxUV(pw, ph, pd, 700, 700), x + rr(-0.3, 0.3) * w, top + ph / 2, zf - d * rr(0.3, 0.7), 0, 0, 0, [0.78, 0.78, 0.8], 0.7); }
    if (rand() < 0.55) { // timber water tank on legs, the classic harbour-city skyline
      const tx = x + rr(-0.35, 0.35) * w, tz = zf - d * rr(0.3, 0.6), tr = rr(150, 230), legs = rr(220, 420);
      put('cap', cylUV(tr, tr, tr * 2.1, 16, 700, 700), tx, top + legs + tr * 1.05, tz, 0, 0, 0, [0.62, 0.48, 0.4]);
      put('cap', new T.ConeGeometry(tr * 1.08, tr * 0.6, 16), tx, top + legs + tr * 2.1 + tr * 0.3, tz, 0, 0, 0, [0.5, 0.4, 0.34]);
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) put('farmetal', new T.BoxGeometry(16, legs, 16), tx + a * tr * 0.6, top + legs / 2, tz + b * tr * 0.6);
    }
    if (rand() < 0.45) { const mh = rr(500, 1400); put('farmetal', new T.CylinderGeometry(6, 12, mh, 6), x + rr(-0.4, 0.4) * w, top + mh / 2, zf - d * 0.5); }
  }
  // midground: neighbours across the street, roofs near our eye line
  for (let x = -5200; x < 7400;) { const w = rr(1700, 3600); building(x + w / 2, rr(-4300, -6200), w, rr(2200, 4200), rand() < 0.8 ? rr(-900, 450) : rr(800, 1500), [1, 2, 2, 3, 0][rand() * 5 | 0], true); x += w + rr(250, 1300); }
  // far: the business district
  for (let x = -10500; x < 12500;) { const w = rr(2400, 5200), tall = rand() < 0.22; building(x + w / 2, rr(-9500, -14500), w, rr(2500, 5000), tall ? rr(2600, 5200) : rr(200, 1900), [0, 0, 1, 3, 3, 2][rand() * 6 | 0], !tall); x += w + rr(300, 2200); }
  // very far: towers in the haze
  for (let x = -20000; x < 23000;) { const w = rr(3000, 7500), tall = rand() < 0.35; building(x + w / 2, rr(-19000, -30000), w, rr(3000, 6000), tall ? rr(5000, 11000) : rr(1500, 4200), [0, 3, 1, 0][rand() * 4 | 0], false); x += w + rr(500, 3500); }
  // harbour gantry cranes far right, over the water
  for (const [cx0, cz, s] of [[13500, -19000, 1], [17800, -24000, 0.9], [-12500, -27000, 0.8]]) {
    const tint = [0.55, 0.32, 0.26], H0 = 2600 * s, sp = 1500 * s;
    for (const a of [-1, 1]) for (const b of [-1, 1]) put('farmetal', new T.BoxGeometry(70 * s, H0 - BASE, 70 * s), cx0 + a * sp / 2, (H0 + BASE) / 2, cz + b * 500 * s, 0, 0, 0, tint);
    put('farmetal', new T.BoxGeometry(sp + 200, 120 * s, 1100 * s), cx0, H0, cz, 0, 0, 0, tint);
    put('farmetal', new T.BoxGeometry(5200 * s, 90 * s, 90 * s), cx0 - 1300 * s, H0 + 600 * s, cz, 0, 0, 0, tint);
    put('farmetal', new T.BoxGeometry(60 * s, 900 * s, 60 * s), cx0 + 300 * s, H0 + 450 * s, cz, 0, 0, 0.25, tint);
    put('farmetal', new T.BoxGeometry(400 * s, 260 * s, 400 * s), cx0 + 500 * s, H0 + 190 * s, cz, 0, 0, 0, [0.6, 0.6, 0.62]);
  }

  // ------------------------------------------------------------------ our rooftop: props, parapet, railing
  const roofTex = {
    ac: tex(512, 256, (c, w, h) => { // painted sheet-metal condenser side with louvres
      c.fillStyle = '#9c9e98'; c.fillRect(0, 0, w, h); grain(c, w, h, 14);
      for (let y = 30; y < h - 26; y += 10) { c.fillStyle = 'rgba(30,32,34,.55)'; c.fillRect(24, y, w - 48, 4); c.fillStyle = 'rgba(230,230,225,.25)'; c.fillRect(24, y + 4, w - 48, 1); }
      c.strokeStyle = 'rgba(40,40,40,.6)'; c.lineWidth = 3; c.strokeRect(20, 24, w - 40, h - 46);
      c.fillStyle = '#c8c6bc'; c.fillRect(w - 120, 6, 80, 14);
      streaks(c, w, h, 50, 0.35, 120);
      for (let i = 0; i < 14; i++) { const x = Math.random() * w, g = c.createLinearGradient(0, h * 0.6, 0, h); g.addColorStop(0, 'rgba(120,60,30,0)'); g.addColorStop(1, 'rgba(110,55,25,.45)'); c.fillStyle = g; c.fillRect(x, h * 0.6, 3 + Math.random() * 6, h * 0.4); }
    }),
    grille: tex(256, 256, (c, w, h) => { // fan guard seen from above
      c.fillStyle = '#16181a'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#2c2f33'; for (let i = 0; i < 3; i++) { c.save(); c.translate(128, 128); c.rotate(i * 2.09); c.beginPath(); c.ellipse(52, 0, 58, 22, 0.3, 0, 7); c.fill(); c.restore(); }
      c.strokeStyle = 'rgba(150,152,150,.85)'; c.lineWidth = 2; for (let r = 14; r < 126; r += 9) { c.beginPath(); c.arc(128, 128, r, 0, 7); c.stroke(); }
      for (let i = 0; i < 8; i++) { c.save(); c.translate(128, 128); c.rotate(i * Math.PI / 4); c.fillStyle = 'rgba(150,152,150,.9)'; c.fillRect(0, -1.5, 126, 3); c.restore(); }
    }, true, false),
    wood: tex(512, 512, (c, w, h) => { // weathered cedar staves
      c.fillStyle = '#4a3529'; c.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 16) { const v = Math.random() * 24 - 12; c.fillStyle = `rgb(${74 + v | 0},${54 + v * 0.8 | 0},${42 + v * 0.6 | 0})`; c.fillRect(x + 1, 0, 14, h); c.fillStyle = 'rgba(0,0,0,.5)'; c.fillRect(x, 0, 1.5, h); }
      for (let i = 0; i < 600; i++) { c.fillStyle = `rgba(${Math.random() < 0.5 ? '20,14,10' : '120,100,85'},${Math.random() * 0.2})`; c.fillRect(Math.random() * w, Math.random() * h, 1, 8 + Math.random() * 40); }
      streaks(c, w, h, 80, 0.5, 260); grain(c, w, h, 16);
    }),
    door: tex(256, 512, (c, w, h) => { // painted steel door
      c.fillStyle = '#3e4f55'; c.fillRect(0, 0, w, h); grain(c, w, h, 12);
      c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 3; c.strokeRect(22, 24, w - 44, h * 0.42); c.strokeRect(22, h * 0.5, w - 44, h * 0.44);
      c.fillStyle = '#a8a69e'; c.fillRect(w - 52, h * 0.47, 32, 10);
      c.fillStyle = '#c9b545'; c.fillRect(30, 40, 90, 34); c.fillStyle = '#222'; c.font = '700 22px sans-serif'; c.fillText('ROOF', 42, 66);
      blobs(c, w, h, 12, 6, 30, () => `rgba(110,60,30,${Math.random() * 0.5})`, 4, false); streaks(c, w, h, 30, 0.4, 200);
    }),
  };
  const galv = std({ color: '#9aa0a4', roughness: 0.42, metalness: 0.85, vertexColors: true });
  const darkM = std({ color: '#3a3d41', roughness: 0.55, metalness: 0.5, vertexColors: true });
  const concM = std({ map: CONC, roughness: 0.92, metalness: 0, vertexColors: true });
  const acM = std({ map: roofTex.ac, roughness: 0.55, metalness: 0.35, vertexColors: true });
  const woodM = std({ map: roofTex.wood, roughness: 0.85, metalness: 0, vertexColors: true });
  const grilleM = std({ map: roofTex.grille, roughness: 0.5, metalness: 0.5, vertexColors: true });
  const doorM = std({ map: roofTex.door, roughness: 0.5, metalness: 0.4, vertexColors: true });
  const glassM = std({ color: '#3a4652', roughness: 0.1, metalness: 0.3, vertexColors: true, envMapIntensity: 1.5 });
  for (const [k, m] of [['galv', galv], ['dark', darkM], ['conc', concM], ['ac', acM], ['wood', woodM], ['grille', grilleM], ['door', doorM], ['glass', glassM]]) batch(k, m);

  const PZ = -1450; // far edge of our roof
  // parapet wall, coping, railing
  put('conc', boxUV(15000, 100, 60, 700, 700), SW / 2, 50, PZ, 0, 0, 0, [0.9, 0.9, 0.9], 1, 0.6);
  put('dark', new T.BoxGeometry(15000, 10, 80), SW / 2, 105, PZ + 4, 0, 0, 0, [1.5, 1.5, 1.55]);
  for (let x = -5400; x < 7600; x += 360) put('galv', new T.BoxGeometry(7, 110, 7), x, 165, PZ + 10);
  for (const y of [218, 165]) put('galv', new T.CylinderGeometry(4, 4, 15000, 8), SW / 2, y, PZ + 10, 0, 0, Math.PI / 2);
  // pipe run along the parapet, on sleepers
  for (const [y, r, z, t] of [[34, 10, PZ + 90, [0.9, 0.9, 0.9]], [40, 15, PZ + 130, [0.55, 0.45, 0.4]]]) put('galv', new T.CylinderGeometry(r, r, 15000, 12), SW / 2, y, z, 0, 0, Math.PI / 2, t);
  for (let x = -5200; x < 7400; x += 520) put('dark', new T.BoxGeometry(24, 22, 110), x, 11, PZ + 110);

  // stair bulkhead (left)
  { const bx = 40, bz = -1180, bw = 560, bh = 500, bd = 400, fz = bz + bd / 2;
    put('conc', boxUV(bw, bh, bd, 700, 700, 0.3, 0), bx, bh / 2, bz, 0, 0, 0, [0.82, 0.8, 0.78], 1, 0.75);
    put('dark', new T.BoxGeometry(bw + 50, 24, bd + 50), bx, bh + 12, bz, 0, 0, 0, [1.3, 1.3, 1.32]);
    put('door', new T.BoxGeometry(190, 400, 6), bx + 110, 200, fz + 2);
    put('dark', new T.BoxGeometry(14, 412, 12), bx + 8, 206, fz + 3); put('dark', new T.BoxGeometry(14, 412, 12), bx + 212, 206, fz + 3); put('dark', new T.BoxGeometry(218, 14, 12), bx + 110, 406, fz + 3);
    put('dark', new T.BoxGeometry(46, 26, 28), bx + 110, 448, fz + 14);
    put('galv', new T.CylinderGeometry(6, 6, 470, 8), bx - 200, 235, fz + 10); // conduit
    put('dark', new T.BoxGeometry(60, 80, 30), bx - 200, 300, fz + 18, 0, 0, 0, [0.7, 0.72, 0.75]); // junction box
    put('galv', new T.CylinderGeometry(16, 16, 170, 12), bx + 180, bh + 85, bz - 60); put('galv', new T.CylinderGeometry(34, 26, 30, 12), bx + 180, bh + 180, bz - 60);
    put('galv', new T.CylinderGeometry(12, 12, 120, 10), bx - 150, bh + 60, bz - 120); put('galv', new T.ConeGeometry(30, 26, 10), bx - 150, bh + 133, bz - 120);
  }
  // lamp over the door: warm sodium glow on the wall and a pool of light on the wet floor
  const lampLens = new T.Mesh(new T.BoxGeometry(34, 10, 18), new T.MeshStandardMaterial({ color: '#2a2016', emissive: new T.Color('#ffb46a'), emissiveIntensity: 6, toneMapped: true }));
  lampLens.position.set(150, 432, -970 + 18); group.add(lampLens); owned.geo.push(lampLens.geometry); owned.mat.push(lampLens.material);
  // its glow is a soft additive card (no real light: every extra light costs every lit pixel)
  const glowTex = tex(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,190,120,.9)'); g.addColorStop(0.3, 'rgba(255,160,90,.25)'); g.addColorStop(1, 'rgba(255,150,80,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); }, true, false);
  const lamp = new T.Mesh(new T.PlaneGeometry(420, 420), new T.MeshBasicMaterial({ map: glowTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0.7 }));
  lamp.position.set(150, 400, -955); group.add(lamp); owned.geo.push(lamp.geometry); owned.mat.push(lamp.material);
  const pool = new T.Mesh(new T.PlaneGeometry(700, 360), new T.MeshBasicMaterial({ map: glowTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0.45, polygonOffset: true, polygonOffsetFactor: -3 }));
  pool.rotation.x = -Math.PI / 2; pool.position.set(150, 1, -820); group.add(pool); owned.geo.push(pool.geometry); owned.mat.push(pool.material);

  // condensers (left of centre)
  function acUnit(x, z, s = 1, ry = 0) {
    const w = 270 * s, h = 150 * s, d = 190 * s;
    put('ac', boxUV(w, h, d, w, h), x, h / 2 + 10, z, 0, ry);
    put('grille', new T.CylinderGeometry(68 * s, 68 * s, 6, 24), x + Math.cos(ry) * w * 0.22, h + 13, z - Math.sin(ry) * w * 0.22, 0, ry);
    put('dark', new T.TorusGeometry(68 * s, 4, 6, 24), x + Math.cos(ry) * w * 0.22, h + 15, z - Math.sin(ry) * w * 0.22, Math.PI / 2, 0, 0);
    for (const a of [-1, 1]) put('dark', new T.BoxGeometry(w + 10, 10, 24), x, 5, z + a * d * 0.35, 0, ry);
    put('galv', new T.CylinderGeometry(7, 7, 200, 8), x - w / 2 - 30, 40, z - d * 0.2, Math.PI / 2, 0, 0, [0.75, 0.55, 0.4]);
  }
  acUnit(560, -1200); acUnit(860, -1260, 0.9); acUnit(-760, -1150, 1.1, 0.2); acUnit(2700, -1150, 1, -0.3);
  // pyramid skylight (right of centre)
  { const sx = 1340, sz = -1180;
    put('conc', boxUV(440, 50, 300, 700, 700), sx, 25, sz, 0, 0, 0, [0.75, 0.75, 0.75]);
    const py = new T.ConeGeometry(210, 120, 4, 1); py.rotateY(Math.PI / 4); py.scale(1, 1, 0.68); put('glass', py, sx, 110, sz);
    const e1 = new T.ConeGeometry(214, 122, 4, 1, true); e1.rotateY(Math.PI / 4); e1.scale(1, 1, 0.69); const ed = new T.EdgesGeometry(e1); e1.dispose();
    const edges = new T.LineSegments(ed, new T.LineBasicMaterial({ color: '#8a9096' })); edges.position.set(sx, 110, sz); group.add(edges); owned.geo.push(ed); owned.mat.push(edges.material);
  }
  // vents
  for (const [x, z, s] of [[1080, -1000, 1], [1660, -1320, 1.2], [-420, -1330, 1]]) {
    put('galv', new T.CylinderGeometry(26 * s, 26 * s, 90 * s, 12), x, 45 * s, z); put('galv', new T.CylinderGeometry(50 * s, 50 * s, 10, 14), x, 94 * s, z); put('galv', new T.ConeGeometry(52 * s, 24 * s, 14), x, 110 * s, z);
  }
  { const tx = 720, tz = -1060; put('galv', new T.CylinderGeometry(34, 34, 60, 14), tx, 30, tz); const sp = new T.SphereGeometry(48, 16, 10); sp.scale(1, 0.85, 1); put('galv', sp, tx, 90, tz, 0, 0, 0, [0.85, 0.85, 0.85]); }
  // water tower (right)
  { const tx = 2060, tz = -1230, lg = 330, tr = 210, th = 400;
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) put('dark', new T.BoxGeometry(20, lg, 20), tx + a * 150, lg / 2, tz + b * 150);
    for (const a of [-1, 1]) { put('dark', new T.BoxGeometry(8, 420, 8), tx + a * 150, lg / 2, tz + 150, 0, 0, 0.78); put('dark', new T.BoxGeometry(8, 420, 8), tx + a * 150, lg / 2, tz - 150, 0, 0, -0.78); }
    put('dark', new T.BoxGeometry(400, 16, 400), tx, lg + 8, tz);
    put('wood', cylUV(tr, tr * 1.04, th, 32, 900, 500), tx, lg + 16 + th / 2, tz);
    put('wood', new T.ConeGeometry(tr * 1.12, 120, 32), tx, lg + 16 + th + 60, tz, 0, 0, 0, [0.7, 0.62, 0.58]);
    for (let i = 0; i < 5; i++) put('dark', new T.TorusGeometry(tr * (1.04 - i * 0.01) + 3, 3.5, 6, 40), tx, lg + 40 + i * 85, tz, Math.PI / 2, 0, 0);
    for (const a of [-1, 1]) put('galv', new T.BoxGeometry(5, lg + th, 5), tx - 110 + a * 22, (lg + th) / 2, tz + tr - 10);
    for (let y = 30; y < lg + th; y += 34) put('galv', new T.BoxGeometry(44, 4, 4), tx - 110, y, tz + tr - 10);
  }
  // satellite dish on the parapet
  { const dx = 1560, dz = PZ + 40; put('galv', new T.CylinderGeometry(5, 5, 160, 8), dx, 80, dz);
    const dg = new T.SphereGeometry(80, 20, 8, 0, Math.PI * 2, 0, 0.75); dg.rotateX(-1.1); dg.rotateY(-0.5); put('galv', dg, dx, 175, dz - 20, 0, 0, 0, [1.4, 1.4, 1.4]); }

  // ------------------------------------------------------------------ floor: wet concrete with real puddles
  const FT = 1600; // floor texture tile (4 x 4 slabs of 400 units)
  const slabs = (c, w, h, mode) => {
    const s = w / 4, r = mulberry(77);
    if (mode === 'a') { c.fillStyle = '#4f4e4b'; c.fillRect(0, 0, w, h); }
    else if (mode === 'h') { c.fillStyle = '#808080'; c.fillRect(0, 0, w, h); }
    else { c.fillStyle = 'rgb(215,215,215)'; c.fillRect(0, 0, w, h); }
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = (r() - 0.5) * 26; if (mode === 'a') { c.fillStyle = `rgb(${92 + v | 0},${91 + v | 0},${88 + v | 0})`; c.fillRect(x * s + 3, y * s + 3, s - 6, s - 6); } }
    if (mode === 'a') { grain(c, w, h, 30); blobs(c, w, h, 50, 20, 120, () => `rgba(${Math.random() < 0.6 ? '40,40,38' : '150,148,140'},${Math.random() * 0.22})`, 16); }
    if (mode === 'h') grain(c, w, h, 60);
    if (mode === 'r') grain(c, w, h, 50);
    // joints
    c.fillStyle = mode === 'a' ? 'rgba(30,30,29,.75)' : mode === 'h' ? '#303030' : '#d0d0d0';
    for (let i = 0; i <= 4; i++) { c.fillRect(i * s - 2, 0, 4, h); c.fillRect(0, i * s - 2, w, 4); }
    // tar-sealed cracks (shiny)
    const cr = mulberry(5);
    for (let i = 0; i < 9; i++) {
      let x = cr() * w, y = cr() * h, a = cr() * 6.28; c.beginPath(); c.moveTo(x, y);
      for (let k = 0; k < 14; k++) { a += (cr() - 0.5) * 1.2; x += Math.cos(a) * 14; y += Math.sin(a) * 14; c.lineTo(x, y); }
      c.lineWidth = 2 + cr() * 4; c.strokeStyle = mode === 'a' ? 'rgba(18,18,18,.85)' : mode === 'h' ? 'rgba(40,40,40,1)' : 'rgba(70,70,70,1)'; c.stroke();
    }
    // a drain with rust bloom
    const dx = s * 2, dy = s * 2;
    if (mode === 'a') { const g = c.createRadialGradient(dx, dy, 4, dx, dy, 90); g.addColorStop(0, 'rgba(90,50,25,.55)'); g.addColorStop(1, 'rgba(90,50,25,0)'); c.fillStyle = g; c.fillRect(dx - 90, dy - 90, 180, 180); c.fillStyle = '#1b1b1b'; c.fillRect(dx - 22, dy - 22, 44, 44); c.fillStyle = '#4a4a48'; for (let i = -18; i < 20; i += 7) c.fillRect(dx + i, dy - 20, 3, 40); }
    if (mode === 'h') { c.fillStyle = '#303030'; c.fillRect(dx - 22, dy - 22, 44, 44); }
    if (mode === 'a') { c.fillStyle = 'rgba(190,170,90,.35)'; c.fillRect(s * 0.2, s * 3.45, s * 1.6, 14); } // faded painted line
  };
  const fAlb = tex(1024, 1024, (c, w, h) => slabs(c, w, h, 'a'));
  const fHgt = tex(1024, 1024, (c, w, h) => slabs(c, w, h, 'h'), false);
  const fRgh = tex(1024, 1024, (c, w, h) => slabs(c, w, h, 'r'), false);
  const PT = 5200; // puddle mask tile
  const fPud = tex(1024, 1024, (c, w, h) => {
    const mr = Math.random; Math.random = mulberry(4242);
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    blobs(c, w, h, 60, 40, 160, () => `rgba(255,255,255,${0.15 + Math.random() * 0.25})`, 40);      // damp patches
    blobs(c, w, h, 70, 14, 70, () => `rgba(255,255,255,${0.55 + Math.random() * 0.45})`, 12);       // puddles
    // a long shallow puddle through the fight zone (x 700..1350, z -150..250), wrapping across the tile seam
    c.filter = 'blur(10px)'; c.fillStyle = 'rgba(255,255,255,.95)';
    for (const [x, z, rx, rz] of [[1000, 40, 300, 70], [780, -60, 140, 50], [1260, 140, 160, 55], [1600, -40, 120, 40], [450, 180, 110, 45]])
      for (const oy of [0, h, -h]) { c.beginPath(); c.ellipse(x / PT * w, z / PT * h + oy, rx / PT * w, rz / PT * h, 0, 0, 7); c.fill(); }
    c.filter = 'none'; Math.random = mr;
  }, false);
  fPud.minFilter = T.LinearFilter; fPud.generateMipmaps = false;
  for (const t of [fAlb, fHgt, fRgh]) t.repeat.set(1, 1);

  const FW = 15000, FZ0 = PZ, FZ1 = 2600, FD = FZ1 - FZ0;
  const floorGeo = new T.PlaneGeometry(FW, FD); owned.geo.push(floorGeo);
  { const uv = floorGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * FW / FT, uv.getY(i) * FD / FT); }
  // the reflection: one Reflector, nearly invisible itself (a 1-unit strip), sampled by the floor shader
  const stripGeo = new T.PlaneGeometry(5000, 1); owned.geo.push(stripGeo);
  const mirror = new T.Reflector(stripGeo, { textureWidth: 1024, textureHeight: 512, clipBias: 0.003, multisample: 0 });
  mirror.material.colorWrite = false; mirror.material.depthWrite = false;
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(SW / 2, 0, FZ0 + FD / 2); group.add(mirror);
  const floorU = { tRefl: { value: mirror.getRenderTarget().texture }, reflMat: mirror.material.uniforms.textureMatrix, tPud: { value: fPud }, uPT: { value: 1 / PT }, uTime: { value: 0 } };
  const floorM = std({ map: fAlb, bumpMap: fHgt, bumpScale: 1.6, roughnessMap: fRgh, roughness: 1, metalness: 0, envMapIntensity: 0.14 });
  floorM.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, floorU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 reflMat; varying vec4 vRefl; varying vec3 vWP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRefl = reflMat * vec4(transformed, 1.); vWP = (modelMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D tRefl, tPud; uniform float uPT, uTime; varying vec4 vRefl; varying vec3 vWP;
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 ripple(vec2 p, float t){ // rain rings: x,y = slope, z = crest
  vec3 o = vec3(0.);
  for (int k = 0; k < 2; k++) {
    float sc = k == 0 ? 58. : 37.; vec2 q = p / sc + float(k) * 17.3, id = floor(q), f = fract(q) - .5;
    float h = h21(id), ph = fract(t * (0.8 + h * .5) + h * 7.);
    vec2 d = f - (vec2(h21(id + 3.1), h21(id + 7.7)) - .5) * .5; float r = length(d), rad = ph * .55;
    float w = sin((r - rad) * 70.) * smoothstep(.09, 0., abs(r - rad)) * (1. - ph) * (1. - ph);
    o += vec3(d / max(r, 1e-3) * w, max(w, 0.));
  }
  return o;
}
float pudM = 0., dampM = 0.;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{ float pw = texture2D(tPud, vWP.xz * uPT).r, hg = texture2D(bumpMap, vBumpMapUv).r;
  float w = pw + (.5 - hg) * .5;
  pudM = smoothstep(.5, .58, w); dampM = .6 + .4 * smoothstep(.04, .35, pw);
  diffuseColor.rgb *= mix(.9, .42, dampM);                 // soaked concrete is darker
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .35, pudM); }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, roughnessFactor * .75, dampM); roughnessFactor = mix(roughnessFactor, .2, pudM);`)
      .replace('#include <normal_fragment_maps>', T.ShaderChunk.normal_fragment_maps.replace('dHdxy_fwd()', 'dHdxy_fwd() * (1. - pudM)'))
      .replace('#include <opaque_fragment>', `
{ vec3 rp = ripple(vWP.xz, uTime) * pudM;
  vec3 Vd = normalize(cameraPosition - vWP); float F = .02 + .98 * pow(1. - clamp(Vd.y, 0., 1.), 5.);
  vec2 ruv = clamp(vRefl.xy / vRefl.w + rp.xy * .006, .002, .998);
  float hx = texture2D(bumpMap, vBumpMapUv + vec2(.002, 0.)).r - texture2D(bumpMap, vBumpMapUv).r;
  vec3 sharp = texture2D(tRefl, ruv).rgb;
  // damp concrete: a soft reflection smeared vertically, broken up by the surface texture
  vec2 j = vec2(hx * .05, 0.);
  vec3 soft = (texture2D(tRefl, ruv + j + vec2(0., .016)).rgb + texture2D(tRefl, ruv - j + vec2(.003, .038)).rgb) * .5;
  float rough = texture2D(roughnessMap, vRoughnessMapUv).g;
  outgoingLight += soft * vec3(.8, .84, .9) * F * dampM * (1. - pudM) * .28 * (1.1 - rough);
  outgoingLight = mix(outgoingLight, sharp * vec3(.8, .84, .9) + rp.z * .04, min(1., F * pudM * 1.2));
}
#include <opaque_fragment>`);
  };
  const floor = new T.Mesh(floorGeo, floorM); floor.rotation.x = -Math.PI / 2; floor.position.copy(mirror.position); floor.receiveShadow = true; group.add(floor);

  // soft contact shadows (ambient occlusion) under everything standing on the roof
  const aoTex = tex(128, 128, (c, w, h) => { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); c.filter = 'blur(14px)'; c.fillStyle = '#fff'; c.fillRect(30, 30, w - 60, h - 60); c.filter = 'none'; }, false, false);
  const aoMat = new T.MeshBasicMaterial({ color: 0x000000, alphaMap: aoTex, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); owned.mat.push(aoMat);
  const aoGeos = [];
  for (const [x, z, w, d, o] of [[40, -1180, 820, 640, 1], [560, -1200, 400, 300, 0.8], [860, -1260, 380, 280, 0.8], [-760, -1150, 400, 320, 0.8], [2700, -1150, 400, 320, 0.8], [1340, -1180, 560, 420, 0.7], [2060, -1230, 520, 520, 0.7], [SW / 2, PZ + 80, 15000, 260, 1], [720, -1060, 140, 140, 0.6], [1080, -1000, 120, 120, 0.5]]) {
    const g = new T.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); g.translate(x, 0.8, z);
    const n = g.attributes.position.count, c = new Float32Array(n * 3).fill(1); g.setAttribute('color', new T.BufferAttribute(c, 3)); aoGeos.push(g);
  }
  const aoG = T.mergeGeometries(aoGeos); aoGeos.forEach(g => g.dispose()); owned.geo.push(aoG);
  const ao = new T.Mesh(aoG, aoMat); ao.renderOrder = 1; group.add(ao);

  flush();

  // ------------------------------------------------------------------ atmosphere: mist banks and distant rain curtains
  const mistTex = tex(512, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    blobs(c, w, h, 70, 30, 110, () => `rgba(255,255,255,${0.08 + Math.random() * 0.2})`, 22, false);
    c.globalCompositeOperation = 'destination-in';
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, 'rgba(0,0,0,.6)'); g.addColorStop(0.8, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    c.fillStyle = g; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'source-over';
  });
  mistTex.wrapT = T.ClampToEdgeWrapping;
  const mists = [];
  for (const [z, y0, y1, wdt, op, k] of [[-3300, -2400, 700, 16000, 0.55, 1.15], [-8800, -3000, 2200, 30000, 0.5, 1.1], [-18000, -4500, 4200, 50000, 0.45, 1.05]]) {
    const m = new T.MeshBasicMaterial({ map: mistTex.clone(), color: HOR.clone().multiplyScalar(k), transparent: true, opacity: op, depthWrite: false, fog: true });
    m.map.wrapS = T.RepeatWrapping; m.map.repeat.set(wdt / 9000, 1); m.map.needsUpdate = true; owned.tex.push(m.map); owned.mat.push(m);
    const p = new T.Mesh(new T.PlaneGeometry(wdt, y1 - y0), m); p.position.set(SW / 2, (y0 + y1) / 2, z); p.renderOrder = -1; group.add(p); owned.geo.push(p.geometry); mists.push(p);
  }
  const sheetTex = tex(256, 1024, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) { const x = Math.random() * w, y = Math.random() * h, l = 40 + Math.random() * 140; const g = c.createLinearGradient(0, y, 0, y + l); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(255,255,255,${0.2 + Math.random() * 0.5})`); c.fillStyle = g; c.fillRect(x, y, 1.2, l); }
  });
  const sheets = [];
  for (const [z, wdt, hgt, y, op, rep] of [[-2300, 9000, 3000, 900, 0.22, [7, 1.6]], [-5200, 16000, 6000, 1200, 0.18, [9, 2]]]) {
    const m = new T.MeshBasicMaterial({ map: sheetTex.clone(), color: lin(0.62, 0.66, 0.7), transparent: true, opacity: op, depthWrite: false, fog: true });
    m.map.repeat.set(...rep); m.map.needsUpdate = true; owned.tex.push(m.map); owned.mat.push(m);
    const p = new T.Mesh(new T.PlaneGeometry(wdt, hgt), m); p.position.set(SW / 2, y, z); group.add(p); owned.geo.push(p.geometry); sheets.push(p);
  }

  // ------------------------------------------------------------------ rain streaks + splashes
  const NR = 2200, rPos = new Float32Array(NR * 6), rCol = new Float32Array(NR * 8), drops = [];
  for (let i = 0; i < NR; i++) {
    const z = rr(FZ0 + 10, 1250), near = z > 700;
    drops.push({ x: rr(-1800, 1800), y: rr(0, 1600), z, v: rr(30, 40), a: near ? rr(0.06, 0.14) : rr(0.16, 0.34), l: near ? 2.6 : 1.7 });
  }
  const rainGeo = new T.BufferGeometry();
  rainGeo.setAttribute('position', new T.BufferAttribute(rPos, 3).setUsage(T.DynamicDrawUsage));
  rainGeo.setAttribute('color', new T.BufferAttribute(rCol, 4));
  for (let i = 0; i < NR; i++) { const d = drops[i]; rCol.set([0.75, 0.8, 0.85, 0, 0.75, 0.8, 0.85, d.a], i * 8); }
  const rainMat = new T.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }); owned.mat.push(rainMat); owned.geo.push(rainGeo);
  const rain = new T.LineSegments(rainGeo, rainMat); rain.frustumCulled = false; group.add(rain);

  const NS = 420, sPos = new Float32Array(NS * 3), sAge = new Float32Array(NS).fill(-1), sSize = new Float32Array(NS);
  const splGeo = new T.BufferGeometry();
  splGeo.setAttribute('position', new T.BufferAttribute(sPos, 3).setUsage(T.DynamicDrawUsage));
  splGeo.setAttribute('aT', new T.BufferAttribute(sAge, 1).setUsage(T.DynamicDrawUsage));
  splGeo.setAttribute('aS', new T.BufferAttribute(sSize, 1));
  const splMat = new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uCol: { value: lin(0.7, 0.75, 0.8) } },
    vertexShader: `attribute float aT, aS; varying float vT;
void main(){ vT = aT; vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv; gl_PointSize = aT < 0. ? 0. : aS * (.6 + aT) * 1400. / -mv.z; }`,
    fragmentShader: `uniform vec3 uCol; varying float vT;
void main(){ vec2 p = gl_PointCoord * 2. - 1.;
  float ring = smoothstep(.16, 0., abs(length(vec2(p.x, (p.y - .55) * 3.2)) - vT * .85));            // crown ring on the ground
  float spray = smoothstep(.22, 0., abs(abs(p.x) - .25 - vT * .25)) * smoothstep(.65, .2 - vT * .5, p.y) * step(-.2 + vT * .4, p.y) * .7; // two flicks thrown up
  float a = max(ring, spray) * (1. - vT) * .55; if (a < .01) discard;
  gl_FragColor = vec4(uCol, a); }`,
  });
  owned.mat.push(splMat); owned.geo.push(splGeo);
  const splash = new T.Points(splGeo, splMat); splash.frustumCulled = false; group.add(splash);
  let sNext = 0;

  // the floor must not appear in its own reflection (it samples it), nor its decals
  const reflHide = [floor, ao, splash, rain, ...mists, ...sheets]; // (mist and rain sheets are not worth a second draw in the puddles)
  const rb = mirror.onBeforeRender;
  mirror.onBeforeRender = function (...a) { reflHide.forEach(o => { o.visible = false; }); rb.apply(this, a); reflHide.forEach(o => { o.visible = true; }); };

  // ------------------------------------------------------------------ lights
  const hemi = new T.HemisphereLight(lin(0.62, 0.68, 0.76), lin(0.08, 0.085, 0.09), 0.32); group.add(hemi);
  const key = new T.DirectionalLight(lin(1.0, 0.97, 0.93), 4.6);
  key.castShadow = true; setShadow(key);
  { const c = key.shadow.camera; c.left = -1500; c.right = 1500; c.top = 1350; c.bottom = -650; c.near = 10; c.far = 6000; c.updateProjectionMatrix(); key.shadow.bias = -0.0005; key.shadow.normalBias = 1.5; }
  group.add(key, key.target);
  const front = new T.DirectionalLight(lin(0.78, 0.84, 0.92), 0.55); group.add(front, front.target);
  const back = new T.DirectionalLight(lin(0.85, 0.9, 1.0), 1.6); group.add(back, back.target);     // the cloud break behind: edge light
  const rimL = new T.PointLight(lin(0.75, 0.85, 1.0), 3.6e5, 2600, 2); group.add(rimL);
  const fog = new T.FogExp2(FOG, 0.000072);

  // ------------------------------------------------------------------ per frame
  function tick(cx, tk) {
    const t = tk / 60;
    key.position.set(cx - 1350, 1500, 450); key.target.position.set(cx, 120, -250);
    front.position.set(cx + 350, 420, 1700); front.target.position.set(cx, 160, 0);
    back.position.set(cx - 500, 1900, -1300); back.target.position.set(cx, 180, 0);
    rimL.position.set(cx + 650, 560, -650);
    lamp.material.opacity = 0.7 * (0.95 + 0.05 * Math.sin(t * 31) * Math.sin(t * 7.3));
    floorU.uTime.value = t;
    mists.forEach((m, i) => { m.material.map.offset.x = t * (0.004 + i * 0.002); });
    sheets.forEach((s, i) => { s.material.map.offset.y = t * (1.6 - i * 0.5); s.material.map.offset.x = -t * 0.08; s.position.x = cx; });
    // rain
    let spawned = 0;
    for (let i = 0; i < NR; i++) {
      const d = drops[i]; d.y -= d.v;
      if (d.y < 0) {
        if (spawned < 26 && Math.random() < 0.55) { const k = sNext++ % NS; sPos[k * 3] = cx + d.x; sPos[k * 3 + 1] = 1; sPos[k * 3 + 2] = d.z; sAge[k] = 0; sSize[k] = rr(14, 26); spawned++; }
        d.y = rr(1300, 1700); d.x = rr(-1800, 1800);
      }
      const x = cx + d.x - d.y * 0.1, l = d.v * d.l;
      rPos[i * 6] = x + l * 0.1; rPos[i * 6 + 1] = d.y + l; rPos[i * 6 + 2] = d.z; rPos[i * 6 + 3] = x; rPos[i * 6 + 4] = d.y; rPos[i * 6 + 5] = d.z;
    }
    rainGeo.attributes.position.needsUpdate = true;
    for (let k = 0; k < NS; k++) if (sAge[k] >= 0) { sAge[k] += 0.11; if (sAge[k] >= 1) sAge[k] = -1; }
    splGeo.attributes.position.needsUpdate = true; splGeo.attributes.aT.needsUpdate = true; splGeo.attributes.aS.needsUpdate = true;
  }

  function dispose() {
    owned.geo.forEach(g => g.dispose()); owned.mat.forEach(m => m.dispose()); owned.tex.forEach(t => t.dispose()); owned.rt.forEach(r => r.dispose());
    mirror.dispose(); key.shadow.dispose && key.shadow.dispose();
    envScene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    group.removeFromParent();
  }

  tick(SW / 2, 0);
  group.userData.parts = { mists, sheets, rain, splash, floor, mirror, ao, sky: skyPlane, lamp, rims: [rimL], back, front, city: group.children.filter(o => /roof-(fac|cap|farmetal)/.test(o.name)), props: group.children.filter(o => /roof-(galv|dark|conc|ac|wood|grille|door|glass)/.test(o.name)) };
  return { group, key, front, rims: [rimL, back], fog, exposure: 0.9, bloom: { strength: 0.16, radius: 0.35, threshold: 0.92 }, envScene, envIntensity: 0.45, tick, dispose };
}
