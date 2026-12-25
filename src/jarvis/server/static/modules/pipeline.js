// Paragon Clash: shared rendering pipeline.
// Owns everything between "the scene is built" and "pixels on screen": per-stage image-based lighting, a
// fighter-following cinematic light rig, a tight shadow frustum, contact shadows, MSAA + bloom + a filmic grade,
// quality presets with an adaptive governor, offscreen snapshots (portraits without a second WebGL context) and
// context-loss detection. It only uses what three-bundle.js exports.
//
//   const pipe = createPipeline({ T, R, scene, cam, A, col, V, canvas?, onLost? });
//   pipe.setStage({ id, key, front, rims, fog, exposure, bloom:{strength,radius,threshold}, envScene?, envIntensity?,
//                   grade?:{lift,gamma,gain,shadows,highlights,saturation,contrast,vignette}, fill?, fillColor?,
//                   rimStrength?, contact?:{color,opacity}, floorY?, setReflectorScale?(s) });
//   per frame: pipe.beforeRender(fighters /* [{x, y, face, hero}] world coords, y = height of the feet */, camX); pipe.render();
//   pipe.resize(cssW, cssH); pipe.setQuality('low'|'medium'|'high'|'auto'); pipe.stats(); pipe.dispose();
//   pipe.snapshot(scene, camera, w, h, { exposure }) -> 2D canvas (tone mapped, sRGB, straight alpha)
//   costumeShaderPatch(shader) — per-zone sheen/clearcoat/specular + baked body occlusion for the costume shader.

const QKEY = 'pc3d-quality';
const PRESETS = {
  //        pixel ratio cap, MSAA samples, shadow map, bloom, reflector scale, contact shadows
  low:    { pr: 1.0, samples: 0, shadow: 1024, bloom: false, refl: 0.35, fxaa: true, sharp: 0.35, ao: 0, dof: 0 },
  medium: { pr: 1.5, samples: 2, shadow: 1024, bloom: true, refl: 0.5, fxaa: false, sharp: 0.7, ao: 8, dof: 10 },
  high:   { pr: 2.0, ss: 1.5, samples: 4, shadow: 2048, bloom: true, refl: 1.0, fxaa: false, sharp: 0.85, ao: 12, dof: 16 },
};
const TIERS = ['low', 'medium', 'high'];

export function isMobileDevice() {
  const touch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  const small = Math.min(screen.width || 9999, screen.height || 9999) <= 900;
  return touch && small;
}

// ------------------------------------------------------------------ environment scenes
// A cheap HDR "light probe" scene: a gradient dome plus a few emissive softboxes. Feed it to setStage as envScene so
// fighters reflect the arena's own colours instead of a generic studio.
//   opts = { sky, horizon, ground, panels: [{ color, intensity, dir:[x,y,z], size }] }
export function makeEnvScene(T, opts = {}) {
  const s = new T.Scene();
  const sky = new T.Color(opts.sky || '#40485a'), hor = new T.Color(opts.horizon || '#6a6f7a'), gnd = new T.Color(opts.ground || '#1a1c22');
  const geo = new T.SphereGeometry(100, 48, 24), p = geo.attributes.position, c = new Float32Array(p.count * 3), tc = new T.Color();
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 100;
    if (y >= 0) tc.copy(hor).lerp(sky, Math.pow(y, 0.6)); else tc.copy(hor).lerp(gnd, Math.min(1, Math.pow(-y, 0.35)));
    c[i * 3] = tc.r; c[i * 3 + 1] = tc.g; c[i * 3 + 2] = tc.b;
  }
  geo.setAttribute('color', new T.BufferAttribute(c, 3));
  s.add(new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, toneMapped: false })));
  for (const pn of opts.panels || []) {
    const d = new T.Vector3(...pn.dir).normalize(), sz = pn.size || 30;
    const m = new T.Mesh(new T.PlaneGeometry(sz, sz * (pn.aspect || 0.6)), new T.MeshBasicMaterial({ color: new T.Color(pn.color).multiplyScalar(pn.intensity || 4), side: T.DoubleSide, fog: false, toneMapped: false }));
    m.position.copy(d).multiplyScalar(80); m.lookAt(0, 0, 0); s.add(m);
  }
  return s;
}

// ------------------------------------------------------------------ final pass: tone map + grade + vignette (+ FXAA)
const GRADE_FRAG = `
precision highp float;
uniform sampler2D tDiffuse;
uniform vec3 uLift, uGamma, uGain, uShTint, uHiTint;
uniform float uSat, uContrast, uVig, uAspect, uTime, uGradeOn, uSharp;
uniform vec2 uTexel;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
varying vec2 vUv;
float h12(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 tm(vec3 c) {
  #if defined( ACES_FILMIC_TONE_MAPPING )
  c = ACESFilmicToneMapping(c);
  #elif defined( AGX_TONE_MAPPING )
  c = AgXToneMapping(c);
  #elif defined( NEUTRAL_TONE_MAPPING )
  c = NeutralToneMapping(c);
  #elif defined( REINHARD_TONE_MAPPING )
  c = ReinhardToneMapping(c);
  #elif defined( LINEAR_TONE_MAPPING )
  c = LinearToneMapping(c);
  #endif
  return c;
}
float lum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
void main() {
  vec4 src = texture2D(tDiffuse, vUv);
  #ifdef FXAA
  { // cheap edge-directed blend on tone-mapped luma (only used when MSAA is off)
    float lM = lum(src.rgb); lM = lM / (1. + lM);
    vec3 cN = texture2D(tDiffuse, vUv + vec2(0., uTexel.y)).rgb, cS = texture2D(tDiffuse, vUv - vec2(0., uTexel.y)).rgb;
    vec3 cE = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.)).rgb, cW = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.)).rgb;
    float lN = lum(cN), lS = lum(cS), lE = lum(cE), lW = lum(cW); lN /= 1. + lN; lS /= 1. + lS; lE /= 1. + lE; lW /= 1. + lW;
    float mn = min(lM, min(min(lN, lS), min(lE, lW))), mx = max(lM, max(max(lN, lS), max(lE, lW)));
    if (mx - mn > max(.04, mx * .12)) {
      vec2 dir = vec2(-(lN - lS), lE - lW);
      float rd = 1. / (min(abs(dir.x), abs(dir.y)) + max((lN + lS + lE + lW) * .03, 1. / 128.));
      dir = clamp(dir * rd, -4., 4.) * uTexel;
      vec4 a = .5 * (texture2D(tDiffuse, vUv + dir * (1. / 3. - .5)) + texture2D(tDiffuse, vUv + dir * (2. / 3. - .5)));
      vec4 b = a * .5 + .25 * (texture2D(tDiffuse, vUv - dir * .5) + texture2D(tDiffuse, vUv + dir * .5));
      float lb = lum(b.rgb); lb /= 1. + lb;
      src = (lb < mn || lb > mx) ? a : b;
    }
  }
  #endif
  vec3 c = tm(src.rgb);
  if (uSharp > 0.) { // contrast-adaptive sharpening: restores texture and edge crispness lost to MSAA / bloom, no halos
    vec3 a = tm(texture2D(tDiffuse, vUv + vec2(0., uTexel.y)).rgb), b = tm(texture2D(tDiffuse, vUv - vec2(0., uTexel.y)).rgb);
    vec3 d = tm(texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.)).rgb), e = tm(texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.)).rgb);
    vec3 mn = min(c, min(min(a, b), min(d, e))), mx = max(c, max(max(a, b), max(d, e)));
    vec3 amp = sqrt(clamp(min(mn, 1. - mx) / max(mx, vec3(1e-4)), 0., 1.));
    vec3 w = -amp / mix(8., 5., uSharp);
    c = clamp((c + (a + b + d + e) * w) / (1. + 4. * w), 0., 1.);
  }
  #ifdef SRGB_TRANSFER
  c = sRGBTransferOETF(vec4(c, 1.)).rgb;
  #endif
  if (uGradeOn > .5) {
    float l = lum(c);
    c *= mix(uShTint, uHiTint, smoothstep(.04, .7, l));          // split toning (cool shadows / warm highlights etc.)
    c = uGain * (c + uLift * (1. - c));                            // lift / gain
    c = pow(max(c, 0.), 1. / uGamma);                              // gamma
    c = mix(c, c * c * (3. - 2. * c), uContrast);                  // gentle filmic S-curve
    l = lum(c); c = max(mix(vec3(l), c, uSat), 0.);                // saturation
    vec2 d = (vUv - .5) * vec2(uAspect, 1.) / vec2(uAspect * .5 + .5, 1.);
    c *= 1. - uVig * smoothstep(.45, 1.15, length(d));             // vignette
  }
  c += (h12(gl_FragCoord.xy + fract(uTime) * 61.) - .5) / 255.;    // dither: no banding in dark gradients
  gl_FragColor = vec4(c, src.a);
}`;

// cinema pass (HDR, before bloom): depth-only ambient occlusion + background depth of field.
// Reads the scene colour and the depth buffer the main render already wrote: one extra full-screen pass, no scene re-render.
const CINEMA_FRAG = `
precision highp float;
uniform sampler2D tDiffuse, tDepth;
uniform vec2 uTexel, uTanFov;
uniform float uNear, uFar, uFocus, uAO, uAORad, uDof, uDofPx;
varying vec2 vUv;
float viewZ(float d) { return uNear * uFar / (uFar - d * (uFar - uNear)); }
vec3 viewPos(vec2 uv) { float z = viewZ(texture2D(tDepth, uv).r); return vec3((uv * 2. - 1.) * uTanFov * z, -z); }
const float GA = 2.39996323;
// [nan-guard] an over-bright hit flash can overflow the 16-bit colour buffer to Inf on real GPUs; bloom then
// smears Inf/NaN across the whole frame and the screen goes black. Clean every pixel before bloom sees it.
vec3 safeC(vec3 c) { c = max(c, vec3(0.)); return vec3(c.r == c.r ? min(c.r, 64.) : 0., c.g == c.g ? min(c.g, 64.) : 0., c.b == c.b ? min(c.b, 64.) : 0.); }
void main() {
  vec4 col = texture2D(tDiffuse, vUv); col.rgb = safeC(col.rgb); col.a = col.a == col.a ? clamp(col.a, 0., 1.) : 1.;
  float d0 = texture2D(tDepth, vUv).r;
  if (d0 >= 0.99999) { gl_FragColor = col; return; } // sky
  vec3 P = viewPos(vUv), Nc = cross(dFdx(P), dFdy(P)), N = dot(Nc, Nc) > 1e-12 ? normalize(Nc) : vec3(0., 0., 1.);
  float z = -P.z;
  #ifdef AO_SAMPLES
  { // scalable ambient occlusion: contact darkening in creases, under arms, where feet meet the floor
    float rPx = uAORad / (z * uTanFov.y) * .5 / uTexel.y, occ = 0., spin = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.283;
    for (int i = 0; i < AO_SAMPLES; i++) {
      float t = (float(i) + .5) / float(AO_SAMPLES), a = float(i) * GA + spin;
      vec2 o = vec2(cos(a), sin(a)) * t * rPx * uTexel;
      vec3 v = viewPos(vUv + o) - P; float vv = dot(v, v);
      occ += max(0., dot(v, N) - .015 * z) / (vv + .01 * uAORad * uAORad) * max(0., 1. - vv / (uAORad * uAORad * 1.4));
    }
    occ = clamp(occ * uAORad * 2. / float(AO_SAMPLES), 0., 1.);
    col.rgb *= 1. - uAO * occ;
  }
  #endif
  #ifdef DOF_SAMPLES
  { // background depth of field: everything behind the fight plane softens with distance; fighters stay sharp
    float coc = clamp((z - uFocus * 1.4) / (uFocus * 2.4), 0., 1.) * uDof * 0.55; // [crisp] light touch: backgrounds stay readable // gentle: the arenas keep their detail
    if (coc > .02) {
      vec3 acc = col.rgb; float wsum = 1.;
      for (int i = 0; i < DOF_SAMPLES; i++) {
        float t = sqrt((float(i) + .5) / float(DOF_SAMPLES)), a = float(i) * GA;
        vec2 uv = vUv + vec2(cos(a), sin(a)) * t * coc * uDofPx * uTexel;
        float zs = viewZ(texture2D(tDepth, uv).r), cs = clamp((zs - uFocus * 1.2) / (uFocus * 1.8), 0., 1.) * uDof;
        float w = clamp(cs / coc * 1.5, 0., 1.); // nearer, sharper samples (the fighters) do not bleed into the blur
        acc += safeC(texture2D(tDiffuse, uv).rgb) * w; wsum += w;
      }
      col.rgb = acc / wsum;
    }
  }
  #endif
  col.rgb = safeC(col.rgb);
  gl_FragColor = col;
}`;

// snapshot pass: tone map + sRGB + un-premultiply (portraits keep straight alpha for drawImage)
const SNAP_FRAG = `
precision highp float;
uniform sampler2D tDiffuse;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  c.rgb /= max(c.a, 1e-4);
  c.rgb = ACESFilmicToneMapping(c.rgb);
  gl_FragColor = sRGBTransferOETF(vec4(c.rgb, 1.));
  gl_FragColor.a = c.a;
}`;
const QUAD_VERT = `
precision highp float;
uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix;
attribute vec3 position; attribute vec2 uv; varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

const DEFAULT_GRADE = { lift: [0.012, 0.014, 0.02], gamma: [1, 1, 1], gain: [1, 1, 1], shadows: [0.97, 1.0, 1.04], highlights: [1.03, 1.0, 0.97], saturation: 1.06, contrast: 0.14, vignette: 0.28 };

// ------------------------------------------------------------------ contact shadow texture
function blobTexture(T) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 10; i++) { const t = i / 10, a = Math.exp(-t * t * 3.2) * (1 - t * t); gr.addColorStop(t, `rgba(255,255,255,${a.toFixed(3)})`); }
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const tex = new T.CanvasTexture(c); return tex;
}

export function createPipeline(ctx) {
  const { T, R, scene, cam } = ctx;
  const canvas = ctx.canvas || R.domElement;
  const V = ctx.V || ((x = 0, y = 0, z = 0) => new T.Vector3(x, y, z));
  const mobile = isMobileDevice();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const canFloatMSAA = R.capabilities.isWebGL2 && (R.extensions.has('EXT_color_buffer_float') || R.extensions.has('EXT_color_buffer_half_float'));
  let lost = false;

  R.outputColorSpace = T.SRGBColorSpace;
  R.toneMapping = T.ACESFilmicToneMapping;
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFSoftShadowMap;
  R.info.autoReset = false; // one frame = several composer passes; stats() reports the whole frame

  // ---------------------------------------------------------------- composer (MSAA HDR target)
  if (ctx.composer) { try { ctx.composer.renderTarget1.dispose(); ctx.composer.renderTarget2.dispose(); } catch (e) { /* ignore */ } }
  const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: canFloatMSAA ? 4 : 0 });
  rt.texture.name = 'pc3d.scene';
  const composer = new T.EffectComposer(R, rt);
  // The chain renders into readBuffer only (RenderPass and bloom do not swap; the last pass goes to the screen),
  // so the second target never gets allocated. It must not be multisampled in case a pass that swaps is added.
  composer.renderTarget1.samples = 0;
  let sceneDepth = composer.renderTarget2.depthTexture = new T.DepthTexture(4, 4); sceneDepth.type = T.UnsignedIntType; // the composer renders the scene into its read buffer (renderTarget2)
  const renderPass = new T.RenderPass(scene, cam);
  composer.addPass(renderPass);
  const cinema = new T.ShaderPass({ uniforms: {
    tDiffuse: { value: null }, tDepth: { value: sceneDepth }, uTexel: { value: new T.Vector2(1 / 1280, 1 / 720) }, uTanFov: { value: new T.Vector2(1, 1) },
    uNear: { value: cam.near }, uFar: { value: cam.far }, uFocus: { value: 1000 }, uAO: { value: 0.55 }, uAORad: { value: 26 }, uDof: { value: 1 }, uDofPx: { value: 7 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: CINEMA_FRAG, defines: { AO_SAMPLES: 12, DOF_SAMPLES: 16 } });
  cinema.material.extensions = { derivatives: true };
  composer.addPass(cinema); window.__cinema = cinema; // test hook (perf comparisons)
  const cineDefs = (ao, dof) => { const d = cinema.material.defines, k = (ao || 0) + ':' + (dof || 0);
    if (cinema.userData === k) return; cinema.userData = k;
    delete d.AO_SAMPLES; delete d.DOF_SAMPLES; if (ao) d.AO_SAMPLES = ao; if (dof) d.DOF_SAMPLES = dof;
    cinema.enabled = true; /* [nan-guard] always on: it also cleans bad pixels before bloom */ cinema.material.needsUpdate = true; };
  const bloom = new T.UnrealBloomPass(new T.Vector2(256, 256), 0.4, 0.45, 1.15);
  composer.addPass(bloom);
  const out = new T.OutputPass();
  Object.assign(out.uniforms, {
    uLift: { value: new T.Vector3() }, uGamma: { value: new T.Vector3(1, 1, 1) }, uGain: { value: new T.Vector3(1, 1, 1) },
    uShTint: { value: new T.Vector3(1, 1, 1) }, uHiTint: { value: new T.Vector3(1, 1, 1) },
    uSat: { value: 1 }, uContrast: { value: 0 }, uVig: { value: 0 }, uAspect: { value: 16 / 9 }, uTime: { value: 0 }, uGradeOn: { value: 1 }, uSharp: { value: 0.6 },
    uTexel: { value: new T.Vector2(1 / 1280, 1 / 720) },
  });
  out.material.fragmentShader = GRADE_FRAG;
  out.material.needsUpdate = true;
  composer.addPass(out);
  const setFXAA = (on) => {
    // OutputPass rebuilds its defines only when tone mapping or colour space change; keep our flag across that
    const d = out.material.defines || (out.material.defines = {});
    if (!!d.FXAA === on) return;
    if (on) d.FXAA = ''; else delete d.FXAA;
    out.material.needsUpdate = true;
  };
  const outRender = out.render.bind(out);
  out.render = (r, w, rb, dt, m) => { const f = out.material.defines && 'FXAA' in out.material.defines; outRender(r, w, rb, dt, m); if (f) setFXAA(true); };

  // ---------------------------------------------------------------- environment (per stage, cached)
  const pmrem = new T.PMREMGenerator(R);
  const envCache = new Map();
  let roomEnv = null;
  function envFor(st) {
    const k = st.envScene || 'room';
    if (envCache.has(k)) return envCache.get(k);
    let tex;
    if (st.envScene) tex = pmrem.fromScene(st.envScene, 0.04).texture;
    else { if (!roomEnv) roomEnv = pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture; tex = roomEnv; }
    envCache.set(k, tex);
    return tex;
  }

  // ---------------------------------------------------------------- cinematic character rig
  // one shadowless camera-side spot that covers the fighters (and pools softly on the floor at their feet)
  const fill = new T.SpotLight(0xffffff, 0, 0, 0.5, 0.9, 2);
  fill.castShadow = false; scene.add(fill); scene.add(fill.target);
  // one back light per fighter: a shadowless spot at body height directly behind and slightly outside, aimed at the
  // upper body. The beam is nearly horizontal, so it rims the silhouette and only grazes the floor around the feet
  // (a little coloured spill that ties the fighter to the ground) instead of washing the arena.
  const rimSpots = [0, 1].map(() => { const l = new T.SpotLight(0xffffff, 0, 0, 0.42, 0.75, 2); l.castShadow = false; scene.add(l); scene.add(l.target); return l; });

  // ---------------------------------------------------------------- contact shadows
  const blobTex = blobTexture(T);
  const blobGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const contactMat = new T.MeshBasicMaterial({ map: blobTex, color: 0x07080c, transparent: true, depthWrite: false, opacity: 1, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, toneMapped: false });
  const blobs = [];
  const blobGroup = new T.Group(); blobGroup.name = 'pc3d.contact'; scene.add(blobGroup);
  function blob(i) {
    while (blobs.length <= i) {
      const m = new T.Mesh(blobGeo, contactMat.clone()); m.renderOrder = 3; m.frustumCulled = false; m.castShadow = m.receiveShadow = false;
      blobGroup.add(m); blobs.push(m);
    }
    return blobs[i];
  }

  // ---------------------------------------------------------------- state
  let stage = null, grade = DEFAULT_GRADE, contactOn = true;
  // [smooth] auto mode starts where this machine can hold 60 fps: integrated / software GPUs start at medium,
  // and the tier the governor settled on last visit wins over both guesses
  const weakGpu = (() => { try { const gl = R.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
    return /intel|uhd|iris|hd graphics|swiftshader|llvmpipe|software|mali|adreno|powervr|basic render/.test(name) && !/apple m\d/.test(name); } catch (e) { return false; } })();
  // one stored value: the chosen quality, and after ':' the tier auto mode last settled on (e.g. 'auto:medium')
  let saved = ''; try { saved = String(localStorage.getItem(QKEY) || ''); } catch (e) { /* private mode */ }
  let autoTier = PRESETS[saved.split(':')[1]] ? saved.split(':')[1] : '';
  const autoStart = () => autoTier || (mobile || weakGpu ? 'medium' : 'high');
  const store = () => { try { localStorage.setItem(QKEY, quality + (autoTier ? ':' + autoTier : '')); } catch (e) { /* private mode */ } };
  let quality = 'auto', tier = 'high', prScale = 1, cssW = 0, cssH = 0;
  { const q = saved.split(':')[0]; if (q === 'auto' || PRESETS[q]) quality = q; }
  tier = autoStart();
  const st = { frames: 0, lastT: 0, ema: 16.7, slow: 0, fast: 0, renderMs: 0, changes: 0 };

  function applyGrade(g) {
    const G = Object.assign({}, DEFAULT_GRADE, g || {}), u = out.uniforms, v3 = (a, d) => Array.isArray(a) ? a : (typeof a === 'number' ? [a, a, a] : d);
    u.uLift.value.fromArray(v3(G.lift, [0, 0, 0])); u.uGamma.value.fromArray(v3(G.gamma, [1, 1, 1])); u.uGain.value.fromArray(v3(G.gain, [1, 1, 1]));
    u.uShTint.value.fromArray(v3(G.shadows, [1, 1, 1])); u.uHiTint.value.fromArray(v3(G.highlights, [1, 1, 1]));
    u.uSat.value = G.saturation; u.uContrast.value = G.contrast; u.uVig.value = G.vignette;
    grade = G;
  }
  applyGrade(DEFAULT_GRADE);

  function setStage(s) {
    if (!s || s === stage) return;
    stage = s;
    R.toneMappingExposure = s.exposure ?? 1.0;
    const b = Object.assign({ strength: 0.4, radius: 0.45, threshold: 1.15 }, s.bloom || {});
    bloom.strength = b.strength; bloom.radius = b.radius * 0.7; bloom.threshold = b.threshold; // [crisp] tighter glow, less haze
    scene.environment = envFor(s);
    scene.environmentIntensity = s.envIntensity ?? 0.55;
    if (s.fog !== undefined) scene.fog = s.fog;
    applyGrade(s.grade);
    const cc = s.contact || {};
    contactMat.color.set(cc.color || '#06070b'); blobs.forEach(m => m.material.color.copy(contactMat.color));
    contactOn = cc.enabled !== false;
    // fighter back lights take the arena's rim colours (stage.rimColors, else the colours of stage.rims)
    const rc = s.rimColors || (s.rims && s.rims.length ? s.rims.map(l => l.color) : ['#9fc8ff', '#ffb27a']);
    rimSpots.forEach((l, i) => l.color.set(rc[Math.min(i, rc.length - 1)]));
    fill.color.set(s.fillColor || (s.front ? s.front.color : 0xffffff));
    if (s.key) { s.key.castShadow = true; applyShadowSize(); }
    s.setReflectorScale?.(PRESETS[tier].refl * (quality === 'auto' ? Math.min(1, prScale + 0.15) : 1));
  }

  function applyShadowSize() {
    const k = stage && stage.key; if (!k) return;
    const n = PRESETS[tier].shadow;
    if (k.shadow.mapSize.x !== n) { k.shadow.mapSize.set(n, n); if (k.shadow.map) { k.shadow.map.dispose(); k.shadow.map = null; } }
  }

  // ---------------------------------------------------------------- per frame
  const tA = V(), fwd = V(), rgt = V(), upv = V(), WUP = V(0, 1, 0), corner = V();
  function heroHeight(h) { return h && h.k ? 19.5 * h.k : h && h.s ? 330 * h.s : 360; }
  function feetOf(f) {
    const h = f.hero, res = [];
    if (h && h.human && h.bones && h.rig) {
      const face = f.face || 1, rp = h.rig.position, k = h.k || 19, floorY = (stage && stage.floorY) || 0;
      for (const bi of [10, 11]) {
        const b = h.bones[bi].position; // rig space (rig is only mirrored in x); standing ankles sit ~0.72k above the sole
        res.push({ x: rp.x + face * (b.x + 0.85 * k), z: b.z * 0.95, h: Math.max(0, rp.y + b.y - 0.75 * k - floorY), len: 3.2 * k, wid: 1.35 * k });
      }
      // hips (body blob centre)
      const hip = h.bones[0].position;
      return { feet: res, cx: rp.x + face * hip.x, k };
    }
    if (h && h.parts) {
      for (const s of [1, 2]) { const ft = h.parts[s] && h.parts[s].foot; if (ft) res.push({ x: ft.position.x, z: ft.position.z, h: Math.max(0, ft.position.y - 10 * (h.s || 1)), len: 52 * (h.s || 1), wid: 26 * (h.s || 1) }); }
    }
    return { feet: res, cx: f.x, k: 17 * ((h && h.s) || 1) };
  }

  function beforeRender(fighters = [], camX = 0) {
    if (!stage || lost) return;
    const floorY = stage.floorY || 0;
    // bounds of everything that should cast crisp shadows
    let x0 = Infinity, x1 = -Infinity, top = 0, air = 0;
    for (const f of fighters) { const hh = heroHeight(f.hero); x0 = Math.min(x0, f.x); x1 = Math.max(x1, f.x); top = Math.max(top, f.y + hh); air = Math.max(air, f.y); }
    if (!fighters.length) { x0 = camX - 300; x1 = camX + 300; top = 400; }
    const mid = (x0 + x1) / 2, span = x1 - x0;

    // ---- key light: keep the authored direction, aim at the fighters, fit the ortho shadow box tightly
    const key = stage.key;
    if (key) {
      fwd.subVectors(key.position, key.target.position); if (fwd.lengthSq() < 1) fwd.set(-0.4, 1, 0.6); fwd.normalize();
      key.target.position.set(mid, floorY + 120, 0); key.target.updateMatrixWorld();
      key.position.copy(key.target.position).addScaledVector(fwd, 3000); key.updateMatrixWorld();
      // light-space basis (camera looks along -fwd)
      const lookDir = tA.copy(fwd).negate();
      rgt.crossVectors(lookDir, WUP); if (rgt.lengthSq() < 1e-6) rgt.set(1, 0, 0); rgt.normalize(); upv.crossVectors(rgt, lookDir).normalize();
      const pad = 170, zp = 150;
      let lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity, d0 = Infinity, d1 = -Infinity;
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? x1 + pad : x0 - pad, i & 2 ? top + 60 : floorY - 4, i & 4 ? zp : -zp).sub(key.position);
        const lx = corner.dot(rgt), ly = corner.dot(upv), d = corner.dot(lookDir);
        lx0 = Math.min(lx0, lx); lx1 = Math.max(lx1, lx); ly0 = Math.min(ly0, ly); ly1 = Math.max(ly1, ly); d0 = Math.min(d0, d); d1 = Math.max(d1, d);
      }
      const n = key.shadow.mapSize.x, q = 128;
      const w = Math.ceil((lx1 - lx0) / q) * q, hgt = Math.ceil((ly1 - ly0) / q) * q, tx = w / n, ty = hgt / n;
      const cxl = Math.round(((lx0 + lx1) / 2) / tx) * tx, cyl = Math.round(((ly0 + ly1) / 2) / ty) * ty;
      const c = key.shadow.camera;
      c.left = cxl - w / 2; c.right = cxl + w / 2; c.bottom = cyl - hgt / 2; c.top = cyl + hgt / 2;
      c.near = Math.max(1, d0 - 400); c.far = d1 + 900;
      c.updateProjectionMatrix();
      key.shadow.bias = -0.00025; key.shadow.normalBias = Math.max(tx, ty) * 1.1;
      key.shadow.radius = 3;
    }

    // ---- fill: a soft camera-side spot that covers both fighters
    const camPos = cam.position;
    const fy = floorY + 150 + air * 0.5;
    fill.position.set(camX + (mid - camX) * 0.4 + 260, floorY + 720 + air * 0.4, Math.max(900, camPos.z * 0.85));
    fill.target.position.set(mid, fy, 0); fill.target.updateMatrixWorld();
    const fd = fill.position.distanceTo(fill.target.position);
    fill.angle = Math.min(0.85, Math.atan((span / 2 + 330) / fd) * 1.1); fill.penumbra = 0.95;
    fill.intensity = (stage.fill ?? 0.55) * fd * fd;

    // ---- rims: one back light per outermost fighter, constant irradiance at the fighter wherever they are
    const sorted = fighters.slice().sort((a, b) => a.x - b.x);
    for (let i = 0; i < 2; i++) {
      const L = rimSpots[i], f = i === 0 ? sorted[0] : sorted[sorted.length - 1], side = i === 0 ? -1 : 1;
      if (!f || (i === 1 && sorted.length < 2)) { L.intensity = 0; continue; }
      const hh = heroHeight(f.hero), by = floorY + f.y;
      L.target.position.set(f.x, by + hh * 0.66, 0); L.target.updateMatrixWorld();
      L.position.set(f.x + side * hh * 0.42, by + hh * 0.86, -hh * 1.25);
      const d = L.position.distanceTo(L.target.position);
      L.angle = Math.atan((hh * 0.62) / d); L.penumbra = 0.75;
      // range cut just past the fighter: the beam must not reach (and mirror in) the floor in front of the camera
      const reach = 1.6, win = Math.pow(1 - Math.pow(1 / reach, 4), 2);
      L.distance = d * reach; L.intensity = (stage.rimStrength ?? 3.5) * d * d / win;
    }
    // optional: arena rim point lights can follow the fighters too (off by default; arenas usually place them for the set)
    if (stage.rimsFollow && stage.rims) stage.rims.slice(0, 2).forEach((L, i) => { const f = i === 0 ? sorted[0] : sorted[sorted.length - 1]; if (f) L.position.set(f.x + (i ? 1 : -1) * 250, floorY + f.y + 420, -420); });

    // ---- front fill: camera-relative so the faces always read
    if (stage.front) { stage.front.position.set(camX + 300, floorY + 520, 1600); stage.front.target.position.set(mid, floorY + 120, 0); stage.front.target.updateMatrixWorld(); }

    // ---- contact shadows (blob under the body, one per foot)
    let n = 0;
    if (contactOn) for (const f of fighters) {
      const info = feetOf(f), k = info.k, op = stage.contact?.opacity ?? 0.62;
      const airK = 1 - Math.min(1, f.y / 260);
      if (airK > 0.02) {
        const b = blob(n++), r = 7.6 * k * (1 + f.y / 320);
        b.position.set(info.cx, floorY + 0.6, 0); b.scale.set(r, 1, r * 0.6); b.material.opacity = Math.min(1, op * 0.85 * airK * airK); b.visible = true;
      }
      for (const ft of info.feet) {
        const a = 1 - Math.min(1, ft.h / (2.2 * k));
        if (a <= 0.02) continue;
        const b = blob(n++);
        b.position.set(ft.x, floorY + 0.7, ft.z); b.scale.set(ft.len * (1 + (1 - a) * 0.5), 1, ft.wid * (1 + (1 - a) * 0.5)); b.material.opacity = Math.min(1, op * 1.35 * a * a); b.visible = true;
      }
    }
    for (let i = n; i < blobs.length; i++) blobs[i].visible = false;
  }

  // ---------------------------------------------------------------- quality
  function effectivePR() { const P = PRESETS[tier]; const cap = Math.min(P.pr, Math.max(dpr, P.ss || 1)); /* [sharp] high supersamples 1.5x on ordinary 1x monitors */ return quality === 'auto' ? Math.max(Math.min(1, cap), Math.min(cap, cap * prScale)) : cap; } // [crisp] auto never renders below one pixel per screen point
  function applyQuality() {
    const P = PRESETS[tier];
    const samples = canFloatMSAA ? P.samples : 0;
    const rb = composer.renderTarget2;
    if (rb.samples !== samples) { rb.samples = samples; rb.dispose(); }
    setFXAA(samples === 0);
    out.material.uniforms.uSharp.value = P.sharp ?? 0.5;
    bloom.enabled = P.bloom;
    cineDefs(P.ao, P.dof);
    R.setPixelRatio(effectivePR());
    if (cssW) sizeTargets();
    cinema.uniforms.uTexel.value.copy(out.uniforms.uTexel.value); cinema.uniforms.uDofPx.value = 4.5 * Math.max(1, cssH * R.getPixelRatio()) / 720;
    applyShadowSize();
    stage?.setReflectorScale?.(P.refl * (quality === 'auto' ? Math.min(1, prScale + 0.15) : 1));
  }
  function setQuality(name) {
    if (name !== 'auto' && !PRESETS[name]) return quality;
    quality = name;
    store();
    tier = name === 'auto' ? autoStart() : name; prScale = 1;
    st.slow = st.fast = 0; st.ema = 16.7;
    applyQuality();
    updateButton();
    return quality;
  }
  // adaptive governor: frame interval EMA; scale pixel ratio first, then drop a tier; recover slowly
  function govern(now) {
    if (!st.lastT) { st.lastT = now; return; }
    const dt = now - st.lastT; st.lastT = now;
    if (dt > 400 || dt <= 0) return; // tab switch, breakpoint, first frame after a pause (slow devices still count)
    st.ema += (Math.min(dt, 100) - st.ema) * 0.05;
    if (quality !== 'auto') return;
    if (st.ema > 21) { st.slow++; st.fast = 0; } else if (st.ema < 14.5) { st.fast++; st.slow = 0; } else { st.slow = Math.max(0, st.slow - 1); st.fast = Math.max(0, st.fast - 1); }
    if (st.slow > (st.changes ? 90 : 45)) { // the first step down comes quickly: a stutter in the opening seconds is what people notice
      st.slow = 0; st.changes++;
      // [crisp] shed effects (AO, depth of field, MSAA, shadow size) before resolution: a softer picture is the last resort
      if (tier !== 'low') { tier = TIERS[TIERS.indexOf(tier) - 1]; prScale = 1; }
      else if (prScale > 0.76 && effectivePR() > 1) prScale = Math.max(0.5, prScale - 0.15);
      st.ema = 16.7; applyQuality(); updateButton(); saveAuto();
    } else if (st.fast > 600) {
      st.fast = 0;
      const maxTier = mobile ? 'medium' : 'high';
      if (prScale < 1) { prScale = Math.min(1, prScale + 0.1); st.changes++; applyQuality(); }
      else if (TIERS.indexOf(tier) < TIERS.indexOf(maxTier)) { tier = TIERS[TIERS.indexOf(tier) + 1]; prScale = 0.85; st.changes++; applyQuality(); updateButton(); saveAuto(); }
    }
  }
  function saveAuto() { autoTier = tier; store(); }

  function render() {
    if (lost) return;
    const now = performance.now();
    govern(now);
    out.uniforms.uTime.value = (now * 0.001) % 1000;
    out.uniforms.uAspect.value = cssW && cssH ? cssW / cssH : 16 / 9;
    if (cinema.enabled) { // focus on the fight plane (z = 0); the camera looks roughly down -z
      const u = cinema.uniforms; u.uNear.value = cam.near; u.uFar.value = cam.far; u.uFocus.value = Math.max(50, cam.position.z);
      const ty = Math.tan(cam.fov * Math.PI / 360); u.uTanFov.value.set(ty * cam.aspect, ty);
      u.uDof.value = stage?.dof ?? 1; u.uAO.value = stage?.ao ?? 0.55;
    }
    R.info.reset();
    composer.render();
    st.frames++; st.renderMs = performance.now() - now;
  }

  function resize(w, h) {
    if (!w || !h) return;
    cssW = w; cssH = h;
    R.setPixelRatio(effectivePR());
    sizeTargets();
    cinema.uniforms.uTexel.value.copy(out.uniforms.uTexel.value);
  }
  // [fb-fix] render targets in whole device pixels, matching the canvas. A fractional CSS size times the pixel ratio
  // (125%/150% display scaling, supersampling) gave fractional target sizes that drivers round differently per
  // attachment: "framebuffer incomplete" and a black frame.
  function sizeTargets() {
    R.setSize(cssW, cssH, false);
    const pw = R.domElement.width, ph = R.domElement.height;
    composer.setPixelRatio(1); composer.setSize(pw, ph);
    // [fb-fix] a resized render target kept its depth texture at the old size on the GPU, so the MSAA resolve
    // framebuffer was incomplete (black frame) after any mid-game resolution change, e.g. the governor stepping a
    // Retina screen from 2x to 1.5x. Give it a fresh depth texture at the new size.
    const rt2 = composer.renderTarget2;
    if (sceneDepth.userData.w !== pw || sceneDepth.userData.h !== ph) {
      const old = sceneDepth; sceneDepth = new T.DepthTexture(pw, ph); sceneDepth.type = T.UnsignedIntType; sceneDepth.userData.w = pw; sceneDepth.userData.h = ph;
      rt2.depthTexture = sceneDepth; rt2.dispose(); old.dispose(); cinema.uniforms.tDepth.value = sceneDepth;
    }
    out.uniforms.uTexel.value.set(1 / Math.max(1, pw), 1 / Math.max(1, ph));
  }

  // ---------------------------------------------------------------- offscreen snapshots (portraits) on the main context
  const snapMat = new T.RawShaderMaterial({ uniforms: { tDiffuse: { value: null }, toneMappingExposure: { value: 1.1 } }, vertexShader: QUAD_VERT, fragmentShader: SNAP_FRAG, defines: { ACES_FILMIC_TONE_MAPPING: '' }, depthTest: false, depthWrite: false });
  const snapQuad = new T.Mesh(new T.PlaneGeometry(2, 2), snapMat), snapScene = new T.Scene(), snapCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  snapQuad.frustumCulled = false; snapScene.add(snapQuad);
  function snapshot(sc, camera, w, h, opts = {}) {
    const outC = document.createElement('canvas'); outC.width = w; outC.height = h;
    if (lost) return outC;
    const hdr = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, samples: canFloatMSAA ? 4 : 0 });
    const ldr = new T.WebGLRenderTarget(w, h, { type: T.UnsignedByteType });
    const prevT = R.getRenderTarget(), prevC = R.getClearColor(new T.Color()), prevA = R.getClearAlpha(), prevAuto = R.shadowMap.autoUpdate;
    try {
      R.setClearColor(0x000000, 0);
      R.setRenderTarget(hdr); R.clear(); R.render(sc, camera);
      snapMat.uniforms.tDiffuse.value = hdr.texture; snapMat.uniforms.toneMappingExposure.value = opts.exposure ?? 1.1;
      R.setRenderTarget(ldr); R.clear(); R.render(snapScene, snapCam);
      const px = new Uint8Array(w * h * 4);
      R.readRenderTargetPixels(ldr, 0, 0, w, h, px);
      const img = new ImageData(w, h), row = w * 4;
      for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      outC.getContext('2d').putImageData(img, 0, 0);
    } finally {
      R.setRenderTarget(prevT); R.setClearColor(prevC, prevA); R.shadowMap.autoUpdate = prevAuto;
      hdr.dispose(); ldr.dispose();
    }
    return outC;
  }

  // ---------------------------------------------------------------- context loss
  const onLost = (e) => { e.preventDefault?.(); if (lost) return; lost = true; console.warn('Paragon Clash: WebGL context lost, switching to the 2D renderer'); ctx.onLost?.(); };
  canvas.addEventListener('webglcontextlost', onLost, false);

  // ---------------------------------------------------------------- tiny in-game control (header button, no HTML edits)
  let btn = null;
  const LABEL = { auto: 'Auto', low: 'Low', medium: 'Med', high: 'High' };
  function updateButton() { if (btn) { btn.textContent = 'Gfx ' + LABEL[quality] + (quality === 'auto' ? ' (' + LABEL[tier] + ')' : ''); btn.title = 'Graphics quality: ' + quality + ' (' + tier + ', ' + R.getPixelRatio().toFixed(2) + 'x)'; } }
  try {
    const ref = document.getElementById('help');
    if (ref && ref.parentNode && !document.getElementById('gfxq')) {
      btn = document.createElement('button'); btn.className = 'hb'; btn.id = 'gfxq'; btn.type = 'button';
      btn.addEventListener('click', (e) => { const order = ['auto', 'high', 'medium', 'low']; setQuality(order[(order.indexOf(quality) + 1) % order.length]); e.currentTarget.blur(); });
      ref.parentNode.insertBefore(btn, ref);
    }
  } catch (e) { /* no DOM */ }

  setQuality(quality);

  function stats() {
    return { quality, tier, pixelRatio: R.getPixelRatio(), samples: composer.renderTarget2.samples, shadow: stage?.key?.shadow.mapSize.x, bloom: bloom.enabled, frameMs: +st.ema.toFixed(2), lastRenderCpuMs: +st.renderMs.toFixed(2), adaptations: st.changes, mobile, lost, calls: R.info.render.calls, triangles: R.info.render.triangles, programs: R.info.programs ? R.info.programs.length : 0, textures: R.info.memory.textures, geometries: R.info.memory.geometries };
  }
  function dispose() {
    canvas.removeEventListener('webglcontextlost', onLost);
    rt.dispose(); composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); sceneDepth.dispose(); cinema.dispose(); bloom.dispose(); out.dispose();
    envCache.forEach(t => t.dispose()); envCache.clear(); pmrem.dispose();
    blobs.forEach(b => b.material.dispose()); blobGeo.dispose(); blobTex.dispose(); scene.remove(blobGroup);
    scene.remove(fill); scene.remove(fill.target); rimSpots.forEach(l => { scene.remove(l); scene.remove(l.target); });
    snapMat.dispose(); snapQuad.geometry.dispose();
    if (btn) btn.remove();
  }

  return { setStage, beforeRender, render, resize, setQuality, getQuality: () => quality, stats, dispose, snapshot, composer, bloom, isLost: () => lost, envFor };
}

// ------------------------------------------------------------------ costume material upgrade
// Call inside costumeMaterial's onBeforeCompile after its own replacements. Expects the costume shader's main-scope
// variables (p, pt, z, base, rough, metal, uSh, uHp, uKn, uAn, uNk, vn()). Zones: 0 suit 1 plate 2 dark 3 glow 4 skin
// 5 belt 6 glove 7 boot 8 hair 9 mask. Classifies each pixel as fabric / armour / skin / hair / gloss and sets sheen,
// clearcoat and specular per class; adds rest-pose occlusion (armpits, crotch, under the chin, near the floor).
export function costumeShaderPatch(sh) {
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
  {
    bool isMetal = metal > .3, isSkin = z == 4, isHair = z == 8, isGlow = z == 3;
    bool isFabric = !isMetal && !isSkin && !isHair && rough >= .5;
    #ifdef USE_CLEARCOAT
    material.clearcoat = isMetal ? .18 : (z == 9 ? .35 : (!isFabric && !isSkin && !isHair && !isGlow ? .22 : 0.));
    material.clearcoatRoughness = isMetal ? .32 : .22;
    #endif
    #ifdef USE_SHEEN
    material.sheenColor = isFabric ? mix(base, vec3(1.), .3) * .5 : isSkin ? vec3(.42, .2, .14) : isHair ? mix(base, vec3(1.), .45) * .8 : vec3(0.);
    material.sheenRoughness = isFabric ? .5 : isSkin ? .65 : .35;
    #endif
    if (isFabric) { material.specularColor *= .5; material.specularF90 = .55; }
    if (isSkin) { material.specularColor *= .8; material.specularF90 = .8; }
    if (isMetal) { // satin armour: low-frequency roughness variation (wear, smudges) so plates do not read as chrome
      material.roughness = clamp(material.roughness + (vn(p * 2.3) - .5) * .16 + (vn(p * 9.) - .5) * .06, .12, 1.);
    }
  }`)
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>
  {
    float bAO = 1.;
    if (pt < 12 || pt == 13 || pt == 14 || pt == 15) {
      vec3 ap = vec3(uSh.x - .1, uSh.y - .8, uSh.z * .78);
      bAO *= mix(.42, 1., smoothstep(.05, .85, length((p - ap) * vec3(1.1, .9, 1.25))));
      vec3 cr = vec3(uHp.x, uHp.y - .95, 0.);
      bAO *= mix(.45, 1., smoothstep(.1, 1.05, length((p - cr) * vec3(1., .85, 1.15))));
      vec3 ch = vec3(uNk.x + .3, uNk.y + .15, 0.);
      bAO *= mix(.62, 1., smoothstep(.15, .7, length((p - ch) * vec3(1.2, 1.4, .9))));
      bAO *= mix(.72, 1., smoothstep(uAn.y - .7, uKn.y - .4, p.y));
    }
    reflectedLight.indirectDiffuse *= bAO;
    reflectedLight.indirectSpecular *= mix(1., bAO, .85);
    reflectedLight.directDiffuse *= mix(1., bAO, .45);
    reflectedLight.directSpecular *= mix(1., bAO, .45);
    #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= bAO;
    #endif
    #if defined( USE_SHEEN )
    sheenSpecularIndirect *= bAO;
    #endif
  }`);
  return sh;
}
