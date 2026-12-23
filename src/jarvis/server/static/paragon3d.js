// Paragon Clash: 3D renderer. Real lit models, shadows, a wet mirror floor and bloom, drawn under the game's
// 2D overlay (HUD, hit sparks, text). The fight engine is unchanged: it hands each fighter's skeleton to this
// module every frame. Loads only its own files.
import * as T from './three-bundle.js';

const A = window.__pcAPI;
const { G, W, H, GROUND, STAGE_W } = A;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const UP = V(0, 1, 0), ZAX = V(0, 0, 1);
const col = (c) => new T.Color(c);

// ------------------------------------------------------------------ renderer, camera, post-processing
const canvas = document.getElementById('g');
let R;
try {
  R = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  console.warn('Paragon Clash: no WebGL, using the 2D renderer', e);
}
// realistic body meshes (MakeHuman CC0 base mesh, rigged to the game's skeleton by mh/build_bodies.py)
const BODY = R ? await (async () => {
  try {
    const [meta, bin] = await Promise.all([
      fetch(new URL('./bodies.json', import.meta.url)).then(r => r.json()),
      fetch(new URL('./bodies.bin', import.meta.url)).then(r => r.arrayBuffer())]);
    const n = meta.count, J = {};
    for (const [k, v] of Object.entries(meta.variants)) J[k] = { pos: new Float32Array(bin, v.pos, n * 3), joints: Object.fromEntries(Object.entries(v.joints).map(([a, b]) => [a, V(...b)])), sole: v.min[1] };
    return { n, tris: meta.tris, index: (meta.index_type === 'u16' ? new Uint16Array(bin, meta.index, meta.tris * 3) : new Uint32Array(bin, meta.index, meta.tris * 3)),
      si: new Uint8Array(bin, meta.skinIndex, n * 4), sw: new Uint8Array(bin, meta.skinWeight, n * 4), part: new Uint8Array(bin, meta.part, n), v: J };
  } catch (e) { console.warn('Paragon Clash: body meshes unavailable, using built-in shapes', e); return null; }
})() : null;
if (R) init();

function init() {
R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
R.outputColorSpace = T.SRGBColorSpace;
R.toneMapping = T.ACESFilmicToneMapping;
R.toneMappingExposure = 1.05;
R.shadowMap.enabled = true;
R.shadowMap.type = T.PCFSoftShadowMap;

const scene = new T.Scene();
const pmrem = new T.PMREMGenerator(R);
scene.environment = pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.32;

const cam = new T.PerspectiveCamera(26, W / H, 8, 70000);
const composer = new T.EffectComposer(R);
composer.addPass(new T.RenderPass(scene, cam));
const bloom = new T.UnrealBloomPass(new T.Vector2(W / 2, H / 2), 0.55, 0.5, 1.0);
composer.addPass(bloom);
composer.addPass(new T.OutputPass());

function fit() {
  const r = canvas.getBoundingClientRect();
  if (!r.width) return;
  R.setSize(r.width, r.height, false);
  composer.setSize(r.width, r.height);
  composer.setPixelRatio(R.getPixelRatio());
}
new ResizeObserver(fit).observe(canvas);
fit();

// ------------------------------------------------------------------ procedural textures
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const rnd = (a, b) => a + Math.random() * (b - a);
// fine weave for suits, used as a bump map
const FABRIC = canvasTex(256, 256, (c, w, h) => {
  c.fillStyle = '#808080'; c.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
    const v = 110 + ((x / 4 + y / 4) % 2) * 40 + rnd(-14, 14);
    c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(x, y, 4, 4);
  }
}, false);
FABRIC.wrapS = FABRIC.wrapT = T.RepeatWrapping; FABRIC.repeat.set(3, 6);
// brushed metal bump
const BRUSHED = canvasTex(256, 256, (c, w, h) => {
  c.fillStyle = '#808080'; c.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { const v = rnd(90, 170); c.strokeStyle = `rgba(${v},${v},${v},.5)`; c.beginPath(); const y = rnd(0, h); c.moveTo(0, y); c.lineTo(w, y + rnd(-2, 2)); c.stroke(); }
}, false);
BRUSHED.wrapS = BRUSHED.wrapT = T.RepeatWrapping;

// ------------------------------------------------------------------ hero materials
const DES = A.DESIGN;
function heroMats(f) {
  const D = A.palette(f), id = f.id, armor = !!D.armor;
  const mats = [];
  const M = (o) => { const m = new T.MeshPhysicalMaterial(o); mats.push(m); return m; };
  const fabric = (c, o = {}) => M(Object.assign({ color: col(c), roughness: 0.58, metalness: 0.04, bumpMap: FABRIC, bumpScale: 0.5, sheen: 0.5, sheenRoughness: 0.5, sheenColor: col(c).lerp(col('#ffffff'), 0.35) }, o));
  const metal = (c, o = {}) => M(Object.assign({ color: col(c), roughness: 0.3, metalness: 0.75, clearcoat: 0.6, clearcoatRoughness: 0.2, bumpMap: BRUSHED, bumpScale: 0.15 }, o));
  const vinyl = (c) => M({ color: col(c), roughness: 0.22, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
  const out = { mats };
  if (D.tube) {
    out.suit = vinyl(D.suit); out.plate = vinyl(D.plate); out.glove = vinyl(D.glove); out.boot = vinyl(D.boot); out.dark = vinyl(D.dark);
  } else if (id === 'volt' || id === 'graven') {
    out.suit = metal(D.suit, id === 'graven' ? { roughness: 0.38 } : {});
    out.plate = metal(D.plate, { metalness: id === 'volt' ? 0.45 : 0.8, roughness: id === 'volt' ? 0.25 : 0.32 });
    out.glove = metal(D.glove); out.boot = metal(D.boot); out.dark = metal(D.dark, { roughness: 0.5 });
  } else {
    out.suit = fabric(D.suit, id === 'warden' ? { roughness: 0.48, sheen: 0.25 } : {});
    out.plate = id === 'warden' ? metal(D.plate, { metalness: 0.5, roughness: 0.42 }) : fabric(D.plate);
    out.glove = fabric(D.glove, { roughness: 0.42 }); out.boot = fabric(D.boot, { roughness: 0.4, sheen: 0.2 });
    out.dark = fabric(D.dark);
  }
  out.skin = M({ color: col(D.skin || '#c99a7a'), roughness: 0.55, metalness: 0, sheen: 0.3, sheenColor: col('#ffccaa'), clearcoat: 0.08 });
  out.hair = M({ color: col(D.hair || '#222'), roughness: 0.5, metalness: 0.05, sheen: 1, sheenColor: col(D.hair || '#222').lerp(col('#ffffff'), 0.5) });
  out.belt = (armor || id === 'aerion') ? metal(D.belt, { roughness: 0.28 }) : fabric(D.belt, { roughness: 0.4 });
  out.cape = M({ color: col(D.cape || D.accent), roughness: 0.7, metalness: 0, sheen: 0.8, sheenColor: col('#5a5f78'), side: T.DoubleSide, bumpMap: FABRIC, bumpScale: 0.4 });
  out.white = M({ color: col('#f2eee8'), roughness: 0.35, clearcoat: 0.4 });
  out.blade = metal('#d9dee8', { roughness: 0.15, metalness: 1, clearcoat: 1 });
  out.rock = M({ color: col('#4a5a3a'), roughness: 0.9, metalness: 0, emissive: col('#1d3a08'), emissiveIntensity: 0.6, flatShading: true });
  out.glow = new T.MeshBasicMaterial({ color: col(D.accent).multiplyScalar(2.2), toneMapped: false });
  out.glowSoft = new T.MeshBasicMaterial({ color: col(D.accent).multiplyScalar(1.4), toneMapped: false, transparent: true, opacity: 0.85 });
  out.black = M({ color: col('#05060a'), roughness: 0.3 });
  out.torso = torsoMaterial(f, D, out);
  return out;
}

// the torso wears a painted costume (panels, muscle definition, belt, emblem); u wraps the body, u=.25 is the chest
function torsoMaterial(f, D, out) {
  const id = f.id, S = 512;
  const paint = (c) => {
    const g = c.createLinearGradient(0, 0, 0, S); g.addColorStop(0, D.suit); g.addColorStop(1, shadeHex(D.suit, -0.18));
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    const fx = 128;
    if (id === 'aerion') {
      c.fillStyle = D.plate; c.fillRect(0, 0, S, 120);
      c.beginPath(); c.moveTo(fx - 110, 110); c.lineTo(fx, 205); c.lineTo(fx + 110, 110); c.closePath(); c.fill();
    }
    if (id === 'volt') {
      c.fillStyle = D.plate; c.beginPath(); c.moveTo(fx - 70, 60); c.lineTo(fx + 70, 60); c.lineTo(fx + 50, 220); c.lineTo(fx, 250); c.lineTo(fx - 50, 220); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 3; for (const y of [300, 345, 390]) { c.beginPath(); c.moveTo(fx - 60, y); c.lineTo(fx + 60, y); c.stroke(); }
    }
    if (id === 'warden') {
      c.fillStyle = D.plate; c.beginPath(); c.moveTo(fx - 80, 70); c.lineTo(fx + 80, 70); c.lineTo(fx + 70, 250); c.lineTo(fx - 70, 250); c.closePath(); c.fill();
      c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = 3; c.beginPath(); c.moveTo(fx, 70); c.lineTo(fx, 250); c.moveTo(fx - 75, 165); c.lineTo(fx + 75, 165); c.stroke();
      for (const y of [290, 335, 380]) { c.beginPath(); c.moveTo(fx - 45, y); c.lineTo(fx + 45, y); c.stroke(); }
    }
    if (id === 'graven') {
      c.fillStyle = D.plate; for (let i = 0; i < 5; i++) c.fillRect(0, 40 + i * 52, S, 40);
      c.fillStyle = '#9a86bd'; for (let i = 0; i < 5; i++) for (let x = 8; x < S; x += 32) { c.beginPath(); c.arc(x, 46 + i * 52, 3, 0, 7); c.fill(); }
    }
    if (id === 'kitsune') {
      c.strokeStyle = D.plate; c.lineWidth = 46; c.beginPath(); c.moveTo(fx - 90, 0); c.lineTo(fx + 90, 470); c.stroke();
      c.strokeStyle = '#ff7a1a'; c.lineWidth = 14; c.beginPath(); c.moveTo(fx - 80, 0); c.lineTo(fx + 98, 470); c.stroke();
    }
    if (id === 'flux') {
      c.fillStyle = '#303650'; c.fillRect(0, 0, fx, S);
      c.fillStyle = '#6d3fe0'; c.fillRect(fx - 6, 30, 12, 420);
    }
    if (id === 'flailo') { c.fillStyle = D.plate; c.fillRect(0, 290, S, 34); c.fillRect(0, 170, S, 34); }
    // muscle definition (soft, blurred)
    if (!DES[id].armor && !DES[id].tube) {
      c.save(); c.filter = 'blur(3px)'; c.strokeStyle = 'rgba(0,0,0,.38)'; c.lineWidth = 6;
      c.beginPath(); c.moveTo(fx - 85, 150); c.quadraticCurveTo(fx - 40, 205, fx, 175); c.quadraticCurveTo(fx + 40, 205, fx + 85, 150); c.stroke();
      c.beginPath(); c.moveTo(fx, 175); c.lineTo(fx, 430); c.stroke();
      for (const y of [250, 305, 360]) { c.beginPath(); c.moveTo(fx - 38, y); c.lineTo(fx + 38, y); c.stroke(); }
      c.beginPath(); c.moveTo(fx - 60, 230); c.quadraticCurveTo(fx - 70, 360, fx - 40, 430); c.moveTo(fx + 60, 230); c.quadraticCurveTo(fx + 70, 360, fx + 40, 430); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.16)'; c.lineWidth = 10;
      c.beginPath(); c.moveTo(fx - 70, 120); c.quadraticCurveTo(fx - 35, 150, fx - 10, 140); c.moveTo(fx + 10, 140); c.quadraticCurveTo(fx + 35, 150, fx + 70, 120); c.stroke();
      c.restore();
    }
    // belt
    c.fillStyle = D.belt; c.fillRect(0, 440, S, 56);
    c.fillStyle = 'rgba(255,255,255,.25)'; c.fillRect(0, 444, S, 6);
    c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(0, 488, S, 8);
    if (id === 'warden') { c.fillStyle = '#6b5a2c'; for (let x = 30; x < S; x += 52) c.fillRect(x, 448, 26, 40); }
    c.fillStyle = shadeHex(D.belt, 0.3); c.fillRect(fx - 24, 444, 48, 48);
    // emblem (base colour)
    if (id === 'aerion') {
      c.fillStyle = '#ffd86a'; c.strokeStyle = '#6a4a00'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(fx - 58, 128); c.lineTo(fx, 175); c.lineTo(fx + 58, 128); c.lineTo(fx + 32, 128); c.lineTo(fx, 152); c.lineTo(fx - 32, 128); c.closePath(); c.fill(); c.stroke();
    }
    if (id === 'flailo') { c.fillStyle = '#a8360a'; c.font = '700 58px Impact, sans-serif'; c.textAlign = 'center'; c.fillText('SALE!', fx, 270); }
  };
  const map = canvasTex(S, S, paint);
  const emi = canvasTex(S, S, (c) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
    const fx = 128; c.shadowBlur = 18;
    if (id === 'warden') { c.shadowColor = c.strokeStyle = c.fillStyle = '#7ffcf0'; c.lineWidth = 7; c.beginPath(); c.moveTo(fx - 42, 125); c.quadraticCurveTo(fx, 92, fx + 42, 125); c.quadraticCurveTo(fx, 158, fx - 42, 125); c.stroke(); c.beginPath(); c.arc(fx, 125, 11, 0, 7); c.fill(); }
    if (id === 'volt') { c.shadowColor = c.fillStyle = '#bff2ff'; c.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + Math.PI / 6; c.lineTo(fx + Math.cos(a) * 34, 135 + Math.sin(a) * 34); } c.closePath(); c.fill(); }
    if (id === 'flux' || f.beast) { c.shadowColor = c.fillStyle = '#b6ff6a'; c.beginPath(); c.moveTo(fx + 60, 100); c.lineTo(fx + 82, 140); c.lineTo(fx + 60, 180); c.lineTo(fx + 38, 140); c.closePath(); c.fill(); }
    if (id === 'graven') { c.shadowColor = c.strokeStyle = '#d9a6ff'; c.lineWidth = 9; c.beginPath(); c.arc(fx, 140, 34, 0, 7); c.stroke(); }
    if (id === 'kitsune') { c.shadowColor = c.strokeStyle = '#ff8a2a'; c.lineWidth = 3; c.beginPath(); c.moveTo(fx - 78, 0); c.lineTo(fx + 100, 470); c.stroke(); }
  });
  const m = new T.MeshPhysicalMaterial({
    map, emissiveMap: emi, emissive: col('#ffffff'), emissiveIntensity: 2.2,
    roughness: DES[id].tube ? 0.22 : DES[id].armor ? 0.36 : 0.56, metalness: (id === 'volt' || id === 'graven') ? 0.6 : 0.04,
    clearcoat: DES[id].tube ? 1 : (DES[id].armor ? 0.5 : 0), sheen: DES[id].armor ? 0 : 0.4, sheenColor: col('#ffffff').multiplyScalar(0.4),
    bumpMap: DES[id].armor ? BRUSHED : FABRIC, bumpScale: 0.4,
  });
  out.mats.push(m);
  return m;
}
function shadeHex(hex, amt) { const c = col(hex); return '#' + (amt < 0 ? c.multiplyScalar(1 + amt) : c.lerp(col('#ffffff'), amt)).getHexString(); }

// ------------------------------------------------------------------ geometry
// a limb segment shaped like a muscle, along +Y from 0 to len, rounded ends
function muscleGeo(len, r0, rm, r1, peak = 0.38) {
  const pts = [];
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; pts.push(new T.Vector2(Math.sin(a) * r0 + 0.001, -Math.cos(a) * r0 * 0.75)); }
  for (let i = 1; i < 16; i++) {
    const t = i / 16, base = r0 + (r1 - r0) * t;
    const u = t < peak ? (t / peak) * 0.5 : 0.5 + ((t - peak) / (1 - peak)) * 0.5;
    pts.push(new T.Vector2(base + (rm - base) * Math.sin(Math.PI * u), t * len));
  }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; pts.push(new T.Vector2(Math.cos(a) * r1 + 0.001, len + Math.sin(a) * r1 * 0.75)); }
  return new T.LatheGeometry(pts, 22);
}
// torso: V-taper, elliptical; scaled to (depth, length, width) per hero
const TORSO_PROFILE = [[0.001, -0.06], [0.5, -0.04], [0.62, 0.04], [0.6, 0.14], [0.52, 0.3], [0.58, 0.46], [0.78, 0.64], [0.92, 0.78], [0.96, 0.86], [0.84, 0.94], [0.5, 1.0], [0.32, 1.03], [0.001, 1.04]];
const TORSO_GEO = new T.LatheGeometry(TORSO_PROFILE.map(([r, y]) => new T.Vector2(r, y)), 40);
const SPH = new T.SphereGeometry(1, 32, 22);
const CONE = new T.ConeGeometry(1, 1, 16);
const BOX = new T.BoxGeometry(1, 1, 1);
const CYL = new T.CylinderGeometry(1, 1, 1, 24);
const ICO = new T.IcosahedronGeometry(1, 0);
const DODE = new T.DodecahedronGeometry(1, 0);

function mesh(geo, mat, cast = true) { const m = new T.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; return m; }

// ------------------------------------------------------------------ fighter model
const tmpQ = new T.Quaternion(), tmpM = new T.Matrix4(), tv = V(), tv2 = V(), tv3 = V();
function placeSeg(m, a, b, built) { // orient a +Y segment from a to b
  tv.subVectors(b, a); const len = tv.length() || 1;
  m.position.copy(a); m.quaternion.setFromUnitVectors(UP, tv.multiplyScalar(1 / len)); m.scale.set(1, len / built, 1);
}
function basis(obj, fwd, up) { // local +x forward, +y up
  const x = fwd.clone().normalize(), y = up.clone().sub(tv3.copy(x).multiplyScalar(up.dot(x))).normalize(), z = V().crossVectors(x, y);
  tmpM.makeBasis(x, y, z); obj.quaternion.setFromRotationMatrix(tmpM);
}

// ------------------------------------------------------------------ realistic heroes: costume shader
// The costume is painted in the shader from the body's rest-pose position (MakeHuman units), so seams, plates,
// emblems and lenses stay sharp at any size. Zones: 0 suit, 1 plate, 2 dark, 3 accent glow, 4 skin, 5 belt,
// 6 glove, 7 boot, 8 hair, 9 mask/white.
const BODY_OF = { warden: 'hero', volt: 'hero', flux: 'youth', aerion: 'hero', kitsune: 'female', graven: 'brute' };
const GLSL_COMMON = `
uniform vec3 uC[10]; uniform float uRg[10]; uniform float uMt[10];
uniform vec3 uSh, uEl, uWr, uHp, uKn, uAn, uEye, uHC; uniform float uCh, uK, uFlash, uGlow, uTime;
varying vec3 vR; flat varying float vPart;
float aa(float d, float w) { float f = fwidth(d) + 1e-5; return 1. - smoothstep(w - f, w + f, abs(d)); }
float sg(vec3 p, vec3 a, vec3 b) { vec3 ab = b - a; return dot(p - a, ab) / dot(ab, ab); }
float hsh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float vn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hsh(i), hsh(i + vec3(1,0,0)), f.x), mix(hsh(i + vec3(0,1,0)), hsh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hsh(i + vec3(0,0,1)), hsh(i + vec3(1,0,1)), f.x), mix(hsh(i + vec3(0,1,1)), hsh(i + vec3(1,1,1)), f.x), f.y), f.z); }
#define SEAM(d, w) S = max(S, aa(d, w))
#define RIDGE(d, w) Hh += aa(d, w) * .06
`;
// per-hero costume: sets z (zone), S (seam groove 0..1), E (extra glow), Hh (surface height)
const COSTUME = {
  warden: `
  if (HEAD) { z = 0; if (hp.x > .18 && p.y < uEye.y - .42) z = 4; if (hp.x > .1 && abs(p.y - uEye.y - .03) < .07 && p.z < .5) E += uC[3] * 1.6 * aa(p.y - uEye.y - .03, .055);
    SEAM(p.y - (uEye.y - .42), .02); }
  else if (NECK) z = 0;
  else if (TOR) {
    if (p.y > uCh - 1.05 && p.y < uSh.y + .3 && p.x > -.25) { z = 1; SEAM(p.z, .03); SEAM(p.y - (uCh - .2), .025); SEAM(p.y - (uCh - 1.05), .03); SEAM(p.x + .25, .03); }
    else if (p.y > uHp.y + 1.1 && p.x > .35) { z = 1; SEAM(p.z, .03); SEAM(fract((p.y - uHp.y) / .42) - .5, .03); }
    if (BELT) { z = 5; float a = atan(p.z, p.x); SEAM(fract(a * 2.2) - .5, .03); SEAM(p.y - uHp.y - .62, .02); SEAM(p.y - uHp.y - 1.08, .02); }
    vec2 e = vec2(p.z / .62, (p.y - uCh - .25) / .26); float r = length(e);
    if (p.x > .3) { E += uC[3] * 2.4 * (aa(r - .85, .1) + step(r, .28)); }
  } else if (ARM) { z = GLOVE ? 6 : 0; if (pt == 10 || tU < .22) { z = 1; SEAM(tU - .22, .02); }
    if (pt == 5) E += uC[3] * 1.4 * aa(tF - .52, .012); SEAM(tF - .52, .03); }
  else if (LEG) { z = BOOT ? 7 : 0; vec3 kp = uKn + vec3(.38, 0, 0); if (length((p - kp) * vec3(.7, 1., 1.)) < .55 && p.x > uKn.x) { z = 1; SEAM(length((p - kp) * vec3(.7, 1., 1.)) - .55, .03); }
    SEAM(p.z - uHp.z - .02, .022); if (BOOT) SEAM(p.y - uAn.y + .5, .03); }
  `,
  volt: `
  if (HEAD) { z = 0; if (hp.x > .25) { z = 1; SEAM(hp.x - .25, .025); } if (hp.x > .2 && abs(p.y - uEye.y) < .1) { z = 3; }
    SEAM(p.z - .0, .02); if (hp.y > .5) SEAM(hp.y - .5, .02); }
  else if (NECK) { z = 2; SEAM(fract(p.y * 4.) - .5, .05); }
  else if (TOR) {
    z = 0;
    if (p.y > uCh - .9 && p.x > -.1 && p.z < .9 + (p.y - uCh) * .6) { z = 1; SEAM(p.z - (.9 + (p.y - uCh) * .6), .03); SEAM(p.y - (uCh - .9), .03); }
    if (p.y < uCh - .9 && p.y > uHp.y + 1.1 && p.x > .2 && p.z < .85) { z = 2; SEAM(fract((p.y - uHp.y) / .38) - .5, .04); SEAM(p.z, .03); }
    if (p.x < -.4 && p.y > uHp.y + 1.5) { SEAM(p.z, .03); SEAM(fract((p.y - uHp.y) / .7) - .5, .03); E += uC[3] * 1.2 * aa(p.z - .45, .015) * step(p.y, uCh); }
    if (BELT) { z = 2; SEAM(p.y - uHp.y - .62, .03); }
    vec2 e = vec2(p.z, p.y - uCh - .15); float hx = max(abs(e.x) * .866 + abs(e.y) * .5, abs(e.y));
    if (p.x > .3) { if (hx < .34) { z = 3; } SEAM(hx - .4, .03); }
    SEAM(p.y - (uHp.y + .25), .025);
  } else if (ARM) { z = 0; if (pt == 10 || tU < .3) { z = 1; SEAM(tU - .3, .03); } if (GLOVE) z = 1;
    SEAM(fract(tU * 3.) - .5, .03 * step(.3, tU) * step(float(pt), 4.5)); if (pt == 5) { E += uC[3] * 1.4 * aa(p.x - uEl.x - (p.y - uEl.y) * .0, .02) * step(tF, .5); SEAM(tF - .5, .03); } }
  else if (LEG) { z = BOOT ? 2 : 0; vec3 kp = uKn + vec3(.35, 0, 0); float kd = length((p - kp) * vec3(.8, 1., 1.));
    if (kd < .6) { z = 1; SEAM(kd - .6, .03); } SEAM(p.z - uHp.z, .025); if (!BOOT) SEAM(fract((p.y - uKn.y) / 1.4) - .5, .025); if (BOOT) SEAM(p.y - uAn.y + .45, .03); }
  `,
  flux: `
  if (HEAD) { z = 4; if (hp.y > .2 && hp.x < .45) z = 4; }
  else if (NECK) z = 4;
  else if (TOR) { z = vR.z < 0. ? 0 : 2; if (p.z < .07 && p.x > 0.) { z = 1; } SEAM(p.z - .07, .02);
    if (p.y > uSh.y - .35) { z = 1; SEAM(p.y - uSh.y + .35, .02); }
    vec2 c = vec2(vR.z + .6, p.y - uCh - .1); float d = abs(c.x) * 1.4 + abs(c.y);
    if (p.x > .3 && d < .3) { z = 3; } if (p.x > .3) SEAM(d - .34, .025);
    if (BELT) { z = 2; SEAM(p.y - uHp.y - .62, .02); } }
  else if (ARM) { z = 0; if (tU < .35 || pt == 10) z = 1; SEAM(tU - .35, .02); if (GLOVE) { z = 2; } if (pt == 6 && p.x > uWr.x + .55) z = 4; }
  else if (LEG) { z = 0; if (abs(p.y - uKn.y) < .35 && p.x > uKn.x - .05) { z = 1; SEAM(abs(p.y - uKn.y) - .35, .02); } if (BOOT) { z = 7; if (p.y < uAn.y - .45) z = 9; SEAM(p.y - uAn.y + .45, .02); } }
  `,
  aerion: `
  if (HEAD) { z = 4; float band = abs(p.y - uEye.y - .02); if (hp.x > -.2 && band < .2) { z = 0; SEAM(band - .2, .015); }
    if (hp.x > .2 && length(vec2(p.z - .33, (p.y - uEye.y) * 1.5)) < .15) { z = 9; E += vec3(1.6); } }
  else if (NECK) z = 4;
  else if (TOR) { z = 0; float yoke = uCh + .55 - abs(p.z) * .45;
    if (p.y > yoke) { z = 9; } SEAM(p.y - yoke, .025);
    vec2 w = vec2(p.z, p.y - uCh - .05); float wing = (w.y - abs(w.x) * .55);
    if (p.x > .3 && abs(w.x) < .75 && wing < .05 && wing > -.32 + abs(w.x) * .0 && w.y > -.45) { z = 5; } if (p.x > .3 && abs(w.x) < .75 && w.y > -.45) SEAM(wing - .05, .02);
    if (BELT) { z = 5; SEAM(p.y - uHp.y - .62, .02); SEAM(p.y - uHp.y - 1.08, .02); }
    SEAM(p.z, .015 * step(p.x, 0.)); }
  else if (ARM) { z = GLOVE ? 9 : 0; if (pt == 5) SEAM(tF - .52, .03); if (pt == 10) z = (p.y > uSh.y - .05 ? 9 : 0); }
  else if (LEG) { z = 0; if (p.y < uKn.y + .25) { z = 9; SEAM(p.y - uKn.y - .25, .03); } SEAM(p.z - uHp.z, .015); }
  `,
  kitsune: `
  if (HEAD) { z = 2; if (hp.x > .12 && p.y < uEye.y + .45 && p.y > uEye.y - .95) { z = 9; SEAM(hp.x - .12, .02); }
    float mark = abs(length(vec2(p.z - .33, (p.y - uEye.y) * 1.4)) - .16); if (hp.x > .12 && z == 9 && mark < .04) z = 3;
    if (hp.x > .2 && abs(p.y - uEye.y) < .045 && p.z > .15 && p.z < .48) E += vec3(3., 1.3, .3); }
  else if (NECK) z = 2;
  else if (TOR) { z = 0; if (p.y > uCh - .8 && p.x > -.2) { z = 1; SEAM(fract((p.y - uCh) / .32) - .5, .035); SEAM(p.y - uCh + .8, .03); }
    float sash = vR.z * .62 - (p.y - uCh) + .1; if (abs(sash) < .2 && p.x > -1.) { z = 3; SEAM(abs(sash) - .2, .02); }
    if (BELT) { z = 5; SEAM(p.y - uHp.y - .62, .02); SEAM(p.y - uHp.y - 1.08, .02); } }
  else if (ARM) { z = 0; if (pt == 5 || pt == 6) { z = 1; SEAM(fract((p.y * .8 + p.x * .6) * 3.) - .5, .05); } if (GLOVE) z = 6; if (pt == 10) z = 1; }
  else if (LEG) { z = 0; if (p.y < uKn.y - .1) { z = 1; SEAM(fract((p.y + p.x * .6) * 2.6) - .5, .05); } if (BOOT) { z = 7; SEAM(p.y - uAn.y + .5, .03); } }
  `,
  graven: `
  if (HEAD) { z = 1; if (hp.x > .2 && p.y < uEye.y + .25) { z = 2; } if (hp.x > .2 && abs(p.y - uEye.y) < .06 && p.z < .55) { z = 3; }
    SEAM(fract((p.y - uEye.y) * 4.) - .5, .06 * step(hp.x, .2) * step(p.y, uEye.y)); }
  else if (NECK) { z = 2; SEAM(fract(p.y * 3.) - .5, .06); }
  else if (TOR) { z = 0; float band = fract((p.y - uHp.y) / .55); if (p.y > uHp.y + 1.1) { z = band < .82 ? 1 : 2; SEAM(band - .82, .03); SEAM(band, .03);
      float a = atan(p.z, p.x); if (abs(fract(a * 3.5) - .5) < .06 && abs(band - .1) < .05) Hh += .05; }
    float r = length(vec2(p.z, p.y - uCh - .1)); if (p.x > .3) { if (abs(r - .42) < .07) z = 3; if (r < .3) z = 2; SEAM(r - .5, .03); }
    if (BELT) { z = 5; SEAM(p.y - uHp.y - .62, .03); }
    E += uC[3] * .9 * aa(fract((p.y - uHp.y) / .55) - .91, .015) * step(uHp.y + 1.1, p.y) * step(.3, p.x); }
  else if (ARM) { z = 1; SEAM(fract(tU * 2.5) - .5, .04 * step(float(pt), 4.5)); if (GLOVE) z = 2; if (pt == 5) { SEAM(fract(tF * 3.) - .5, .04); } }
  else if (LEG) { z = 1; SEAM(fract((p.y - uKn.y) / .9) - .5, .04); if (BOOT) z = 2; vec3 kp = uKn + vec3(.4, 0, 0); if (length(p - kp) < .5) { z = 2; E += uC[3] * .6 * aa(length(p - kp) - .25, .03); } }
  `,
  beast: `
  z = 1; float v = vn(p * 2.3) * .6 + vn(p * 5.1) * .4; float cr = aa(fract(v * 4.) - .5, .05);
  E += uC[3] * 2.2 * cr * (.6 + .4 * sin(uTime * 3. + p.y)); SEAM(fract(v * 4.) - .5, .06); if (HEAD && hp.x > .2 && abs(p.y - uEye.y) < .08 && p.z < .5) { z = 3; }
  `,
};
// accessory parts (rigid, part id >= 12): 12 hair, 13 plate, 14 suit, 15 dark, 16 glow, 17 eye white, 18 iris, 19 mask/white
function costumeMaterial(id, D, joints, k, opts) {
  const P = [D.suit, D.plate, D.dark, D.accent, D.skin || '#c99a7a', D.belt, D.glove, D.boot, D.hair || '#222', D.mask || (id === 'aerion' ? '#cfcac0' : '#d6d2cc')];
  if (id === 'beast') { P[1] = '#2c3a22'; P[3] = '#9dff4a'; }
  if (id === 'graven') { P[0] = '#2b2535'; P[1] = '#453a5a'; P[2] = '#151219'; P[5] = '#6f6380'; }
  if (id === 'volt') { P[0] = '#1d4f9e'; }
  const metalSuit = id === 'volt' || id === 'graven';
  const rg = opts.rough, mt = opts.metal;
  const J = joints, ch = J.shoulder1.y - (J.shoulder1.y - J.hip1.y) * 0.24;
  const u = {
    uC: { value: P.map(c => col(c)) }, uRg: { value: rg }, uMt: { value: mt },
    uSh: { value: J.shoulder1 }, uEl: { value: J.elbow1 }, uWr: { value: J.wrist1 }, uHp: { value: J.hip1 }, uKn: { value: J.knee1 }, uAn: { value: J.ankle1 },
    uEye: { value: J.eye1 }, uHC: { value: J.headBase.clone().lerp(J.headTop, 0.42) }, uCh: { value: ch }, uK: { value: k },
    uFlash: { value: 0 }, uGlow: { value: 2.2 }, uTime: { value: 0 },
  };
  const m = new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, clearcoat: opts.clearcoat || 0, clearcoatRoughness: 0.25, sheen: opts.sheen || 0, sheenRoughness: 0.45, sheenColor: col('#ffffff').multiplyScalar(0.35) });
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float part;\nuniform float uK;\nvarying vec3 vR; flat varying float vPart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = position / uK; vPart = part;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_COMMON)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 p = vec3(vR.x, vR.y, abs(vR.z)); vec3 hp = p - uHC;
  int pt = int(vPart + .5); int z = 0; float S = 0., Hh = 0.; vec3 E = vec3(0.);
  bool HEAD = pt == 3, NECK = pt == 2, ARM = pt == 4 || pt == 5 || pt == 6 || pt == 10, LEG = pt == 7 || pt == 8 || pt == 9, TOR = pt == 0 || pt == 1 || pt == 11;
  float tU = sg(p, uSh, uEl), tF = sg(p, uEl, uWr);
  bool GLOVE = pt == 6 || (pt == 5 && tF > .52);
  bool BOOT = LEG && p.y < uKn.y - (uKn.y - uAn.y) * .42;
  bool BELT = TOR && p.y > uHp.y + .62 && p.y < uHp.y + 1.08;
  if (pt >= 12) {
    z = pt == 12 ? 8 : pt == 13 ? 1 : pt == 14 ? 0 : pt == 15 ? 2 : pt == 16 ? 3 : pt == 17 ? 9 : pt == 18 ? 2 : 9;
    if (pt == 12) { float st = vn(vec3(p.x * 3., p.y * 3., p.z * 26.)); Hh += st * .05; diffuseColor.rgb = vec3(.7 + .5 * st); }
    if (pt == 17) E += vec3(.08);
  } else {
    ${COSTUME[id] || ''}
  }
  vec3 base = uC[z]; float rough = uRg[z], metal = uMt[z];
  if (z == 3) E += uC[3] * uGlow;
  // fine fabric weave where the pixel density allows it, groove for seams
  float fw = fwidth(p.y); float fade = 1. - smoothstep(.008, .03, fw);
  bool fabric = rough > .45 && z != 4 && z != 8;
  if (fabric) Hh += fade * .012 * (sin(p.y * 160.) * sin((p.x + p.z) * 160.));
  if (z == 4) Hh += fade * .006 * (vn(p * 40.) - .5);
  Hh -= S * .05;
  diffuseColor.rgb = (pt == 12 ? diffuseColor.rgb : vec3(1.)) * base * (1. - .45 * S);
  `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp(rough + S * .15, .05, 1.);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition); float hx = dFdx(Hh * uK), hy = dFdy(Hh * uK);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx); float det = dot(dpx, r1) * faceDirection;
    vec3 grad = sign(det) * (hx * r1 + hy * r2); normal = normalize(abs(det) * normal - grad); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance = E + vec3(uFlash);');
  };
  m.customProgramCacheKey = () => 'costume-' + id;
  return m;
}
const ZONE_ROUGH = {
  //          suit plate dark glow skin belt glove boot hair mask
  warden:  [[.62, .34, .5, .3, .5, .32, .5, .45, .5, .35], [0, .55, .1, 0, 0, .8, 0, .05, 0, 0]],
  volt:    [[.3, .28, .42, .3, .5, .3, .3, .35, .5, .3], [.75, .35, .6, 0, 0, .7, .35, .6, 0, 0]],
  flux:    [[.72, .55, .7, .3, .55, .6, .6, .55, .55, .4], [0, 0, 0, 0, 0, 0, 0, 0, .05, 0]],
  aerion:  [[.55, .45, .5, .3, .5, .28, .45, .4, .45, .4], [0, 0, 0, 0, 0, .9, 0, 0, .05, 0]],
  kitsune: [[.6, .4, .55, .3, .5, .5, .5, .5, .5, .32], [0, .2, 0, 0, 0, 0, 0, 0, 0, 0]],
  graven:  [[.46, .4, .5, .3, .5, .35, .5, .45, .5, .35], [.7, .75, .55, 0, 0, .8, .6, .6, 0, 0]],
  beast:   [[.6, .75, .6, .3, .5, .5, .6, .6, .5, .4], [0, .1, 0, 0, 0, 0, 0, 0, 0, 0]],
};

// accessory geometry for one hero, in rest-pose body space (already scaled); each piece is rigid to one bone
function heroGear(id, J, k, body) {
  const out = [];
  const add = (geo, bone, part) => { out.push({ geo, bone, part }); };
  const at = (g, p, s, rot) => { const o = new T.Object3D(); o.position.copy(p).multiplyScalar(k); o.scale.set(...s.map(v => v * k)); if (rot) o.rotation.set(...rot); o.updateMatrix(); return g.clone().applyMatrix4(o.matrix); };
  const HC = J.headBase.clone().lerp(J.headTop, 0.42), top = J.headTop;
  const eyes = () => { for (const z of [1, -1]) { const e = V(J.eye1.x - 0.02, J.eye1.y, z * J.eye1.z); add(at(SPH, e, [0.115, 0.115, 0.115]), 1, 17); add(at(SPH, e.clone().add(V(0.075, 0, 0)), [0.055, 0.06, 0.06]), 1, 18); } };
  const hair = (thick, quiff, spikes) => { // a shell over the scalp
    const pos = body.pos, part = BODY.part, n = BODY.n, sel = new Int32Array(n).fill(-1), vs = [], nrm = body.nrm;
    for (let i = 0; i < n; i++) {
      if (part[i] !== 3) continue;
      const x = pos[i * 3] / k, y = pos[i * 3 + 1] / k, z = pos[i * 3 + 2] / k;
      const hx = x - HC.x, hy = y - J.eye1.y;
      const ok = (hy > 0.32 && hx < 0.55 + (hy - 0.32) * 0.3) || (hx < -0.15 && y > J.headBase.y - 0.15 && hy > -0.9 - 0) || (Math.abs(z) > 0.62 && hy > -0.05 && hx < 0.1);
      if (!ok) continue;
      const up = Math.max(0, Math.min(1, (y - J.eye1.y) / (top.y - J.eye1.y)));
      let t = thick * (0.45 + 0.75 * up);
      if (quiff && hx > 0.1) t += quiff * Math.max(0, hx) * up;
      if (spikes) t += spikes * Math.max(0, Math.sin(z * 9 + hx * 7) * Math.sin(y * 8)) * up;
      sel[i] = vs.length / 3; vs.push(pos[i * 3] + nrm[i * 3] * t * k, pos[i * 3 + 1] + nrm[i * 3 + 1] * t * k + (quiff ? up * up * 0.12 * k : 0), pos[i * 3 + 2] + nrm[i * 3 + 2] * t * k);
    }
    const idx = [], I = BODY.index;
    for (let f = 0; f < BODY.tris; f++) { const a = sel[I[f * 3]], b = sel[I[f * 3 + 1]], c = sel[I[f * 3 + 2]]; if (a >= 0 && b >= 0 && c >= 0) idx.push(a, b, c); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(vs, 3)); g.setIndex(idx); g.computeVertexNormals();
    add(g, 1, 12);
  };
  const cone = (p, r, h, rot, bone, part) => add(at(CONE, p, [r, h, r * 0.6], rot), bone, part);
  if (id === 'warden') {
    for (const z of [1, -1]) cone(V(HC.x - 0.12, top.y - 0.05, z * 0.42), 0.16, 0.75, [z * -0.12, 0, 0.12], 1, 14);
    for (const side of [1, 2]) { const zz = side === 1 ? 1 : -1, e = J.elbow1.clone(), w = J.wrist1.clone(); e.z *= zz; w.z *= zz;
      const d = w.clone().sub(e), back = V(-1, 0, 0).addScaledVector(d.clone().normalize(), d.x / d.length()).normalize();
      for (let i = 0; i < 3; i++) { const p = e.clone().addScaledVector(d, 0.32 + i * 0.17).addScaledVector(back, 0.38); const q = new T.Quaternion().setFromUnitVectors(UP, back.clone().add(d.clone().normalize().multiplyScalar(0.9)).normalize()); const rot = new T.Euler().setFromQuaternion(q);
        add(at(CONE, p, [0.11, 0.5, 0.045], [rot.x, rot.y, rot.z]), side === 1 ? 3 : 7, 13); } }
  }
  if (id === 'volt') {
    for (const side of [1, 2]) { const zz = side === 1 ? 1 : -1, s = J.shoulder1.clone(); s.z *= zz;
      add(at(SPH, s.clone().add(V(0, 0.18, zz * 0.12)), [0.78, 0.55, 0.72]), side === 1 ? 2 : 6, 13); }
  }
  if (id === 'graven') {
    for (const side of [1, 2]) { const zz = side === 1 ? 1 : -1, s = J.shoulder1.clone(); s.z *= zz;
      add(at(SPH, s.clone().add(V(-0.05, 0.25, zz * 0.2)), [1.0, 0.7, 0.95]), side === 1 ? 2 : 6, 13);
      for (let i = 0; i < 3; i++) cone(s.clone().add(V(-0.25 + i * 0.25, 0.85, zz * 0.3)), 0.13, 0.65, [zz * -0.35, 0, 0.15], side === 1 ? 2 : 6, 15); }
    for (const z of [1, -1]) cone(V(HC.x - 0.1, top.y + 0.1, z * 0.48), 0.16, 1.0, [z * -0.55, 0, 0.55], 1, 15);
    cone(V(HC.x - 0.05, top.y + 0.35, 0), 0.14, 0.9, [0, 0, 0.35], 1, 15);
  }
  if (id === 'kitsune') {
    for (const z of [1, -1]) { cone(V(HC.x - 0.05, top.y + 0.05, z * 0.42), 0.24, 0.8, [z * -0.2, 0, 0.08], 1, 19); cone(V(HC.x - 0.02, top.y + 0.02, z * 0.42), 0.13, 0.5, [z * -0.2, 0, 0.08], 1, 16); }
    add(at(SPH, V(HC.x - 0.75, J.headBase.y + 0.3, 0), [0.3, 0.3, 0.3]), 1, 15);
  }
  if (id === 'aerion') { hair(0.16, 0.55, 0); eyes(); }
  if (id === 'flux') { hair(0.2, 0, 0.35); eyes(); }
  return out;
}

class Hero {
  constructor(f) {
    this.id = f.id; this.beast = !!f.beast; this.f = f;
    const D = A.palette(f), B = A.BUILD(f), sk = A.skel(f, A.POSE.idle, true), s = sk.s;
    this.D = D; this.B = B; this.s = s;
    const m = this.m = heroMats(f);
    const g = this.g = new T.Group();
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const L = { th: dist(sk.hf, sk.k1), sh: dist(sk.k1, sk.f1), ua: dist(sk.sh, sk.e1), fa: dist(sk.e1, sk.h1) };
    this.L = L;
    if (BODY && !D.tube) {
      this.human = true;
      this.buildHuman(f, sk, L);
      const m = this.m, g = this.g;
      if (this.id === 'volt') { this.hglow = [mesh(SPH, m.glow, false), mesh(SPH, m.glow, false)]; this.hglow.forEach(o => g.add(o)); }
      if (this.id === 'kitsune') { this.blade = mesh(BOX, m.blade); g.add(this.blade); this.scarf = this.ribbon(6, 2, m.belt); }
      if (this.id === 'graven') { this.stones = []; for (let i = 0; i < 5; i++) { const o = mesh(ICO, m.glowSoft, false); g.add(o); this.stones.push(o); } }
      if (this.id === 'flux') { this.rocks = []; for (let i = 0; i < 6; i++) { const o = mesh(DODE, m.rock); g.add(o); this.rocks.push(o); } }
      if (D.cape) this.cape = this.ribbon(8, 9, m.cape);
      this.aura = new T.PointLight(col(D.accent), 0, 420, 2); g.add(this.aura);
      return;
    }
    const tube = !!D.tube, la = B.arm, ll = B.leg;
    const seg = (len, r0, rm, r1, mat, peak) => { const o = mesh(muscleGeo(len, r0, rm, r1, peak), mat); o.userData.len = len; g.add(o); return o; };
    // ---- one continuous skinned body: bones 0 torso, 1 neck, then per side upper arm, forearm, thigh, shin
    const TL = dist(sk.hip, sk.nk), depth = 17 * s * B.chest, width = 31 * s * B.sh;
    this.TL = TL; this.depth = depth; this.width = width;
    const rest = { 0: V(0, 0, 0), 1: V(0, TL, 0) };
    this.restSh = {}; this.restHp = {};
    for (const k of [1, 2]) {
      const kz = k === 1 ? 1 : -1, o = k === 1 ? 2 : 6;
      this.restSh[k] = V(-2 * s, 0.84 * TL, kz * width * 0.9);
      this.restHp[k] = V(0, 0, kz * 12 * s * B.waist);
      rest[o] = this.restSh[k].clone(); rest[o + 1] = rest[o].clone().add(V(0, -L.ua, 0));
      rest[o + 2] = this.restHp[k].clone(); rest[o + 3] = rest[o + 2].clone().add(V(0, -L.th, 0));
    }
    const geos = [], mats = [];
    const DOWN = new T.Matrix4().makeRotationZ(Math.PI);
    // add a piece: geometry built along +Y from 0..len; weights blend into the parent at its start, the child at its end
    const piece = (geo, len, at, down, bone, mat, parent = -1, child = -1, p0 = 0.22, c1 = 0.2) => {
      const pos = geo.attributes.position, n = pos.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const t = len ? Math.min(1, Math.max(0, pos.getY(i) / len)) : 0.5;
        let wp = 0, wc = 0;
        if (parent >= 0 && t < p0) wp = 0.5 * (1 - t / p0);
        if (child >= 0 && t > 1 - c1) wc = 0.5 * ((t - (1 - c1)) / c1);
        si.set([bone, parent < 0 ? 0 : parent, child < 0 ? 0 : child, 0], i * 4);
        sw.set([1 - wp - wc, wp, wc, 0], i * 4);
      }
      geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(si, 4)); geo.setAttribute('skinWeight', new T.Float32BufferAttribute(sw, 4));
      if (down) geo.applyMatrix4(DOWN);
      geo.translate(at.x, at.y, at.z);
      geos.push(geo); mats.push(mat);
    };
    const rigid = (geo, bone, mat, w2 = -1, w2v = 0) => {
      const n = geo.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { si.set([bone, w2 < 0 ? 0 : w2, 0, 0], i * 4); sw.set([1 - w2v, w2v, 0, 0], i * 4); }
      geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(si, 4)); geo.setAttribute('skinWeight', new T.Float32BufferAttribute(sw, 4));
      geos.push(geo); mats.push(mat);
    };
    const ell = (sx, sy, sz, x, y, z) => SPH.clone().scale(sx, sy, sz).translate(x, y, z);
    // torso, pelvis, trapezius
    rigid(TORSO_GEO.clone().scale(depth, TL, width), 0, m.torso);
    rigid(ell(depth * 0.95, 16 * s, 17 * s * B.waist, 0, 4 * s, 0), 0, m.suit);
    rigid(ell(depth * 0.72, 9 * s, width * 0.72, -1 * s, TL * 0.9, 0), 0, DES[this.id].armor ? m.plate : m.suit);
    // neck (skin for unmasked heroes) blends into the torso
    const nl = 18 * s;
    piece(muscleGeo(nl, 7.4 * s * B.sh, 7.6 * s * B.sh, 6.4 * s, 0.5), nl, V(0, TL - 7 * s, 0), false, 1, ['kid', 'hero'].includes(D.head) ? m.skin : m.suit, 0, -1, 0.45);
    this.parts = {};
    for (const k of [1, 2]) {
      const P = this.parts[k] = {}, o = k === 1 ? 2 : 6, dim = k === 2 ? 0.92 : 1;
      if (tube) {
        piece(muscleGeo(L.ua, 8 * s, 8 * s, 8 * s, 0.5), L.ua, rest[o], true, o, m.suit, 0, o + 1, 0.3, 0.25);
        piece(muscleGeo(L.fa, 8 * s, 8 * s, 7 * s, 0.5), L.fa, rest[o + 1], true, o + 1, m.suit, o, -1, 0.25);
        piece(muscleGeo(L.th, 10 * s, 10 * s, 10 * s, 0.5), L.th, rest[o + 2], true, o + 2, m.suit, 0, o + 3, 0.25, 0.25);
        piece(muscleGeo(L.sh, 10 * s, 10 * s, 9 * s, 0.5), L.sh, rest[o + 3], true, o + 3, m.suit, o + 2, -1, 0.25);
      } else {
        // arm: deltoid cap blended between torso and arm, biceps, forearm, gauntlet
        if (!DES[this.id].armor) rigid(ell(11.5 * s * la, 11 * s * la, 11.5 * s * la, rest[o].x, rest[o].y + 1 * s, rest[o].z), o, m.suit, 0, 0.45);
        piece(muscleGeo(L.ua, 10.5 * s * la, 11.6 * s * la * dim, 7.8 * s * la, 0.42), L.ua, rest[o], true, o, m.suit, 0, o + 1, 0.28, 0.24);
        piece(muscleGeo(L.fa * 0.56, 7.9 * s * la, 9.2 * s * la, 7.6 * s * la, 0.3), L.fa * 0.56, rest[o + 1], true, o + 1, m.suit, o, -1, 0.3);
        piece(muscleGeo(L.fa * 0.5, 8.1 * s * la, 7.9 * s * la, 6.4 * s * la, 0.2), L.fa * 0.5, rest[o + 1].clone().add(V(0, -L.fa * 0.5, 0)), true, o + 1, m.glove);
        // leg: glute/hip blend, thigh, calf, boot
        piece(muscleGeo(L.th, 13.5 * s * ll, 14.8 * s * ll * dim, 9.4 * s * ll, 0.3), L.th, rest[o + 2].clone().add(V(0, 6 * s, 0)), true, o + 2, m.suit, 0, o + 3, 0.3, 0.22);
        piece(muscleGeo(L.sh * 0.56, 9.3 * s * ll, 11 * s * ll, 8.6 * s * ll, 0.38), L.sh * 0.56, rest[o + 3], true, o + 3, m.suit, o + 2, -1, 0.3);
        piece(muscleGeo(L.sh * 0.52, 9.2 * s * ll, 8.8 * s * ll, 7.2 * s * ll, 0.25), L.sh * 0.52, rest[o + 3].clone().add(V(0, -L.sh * 0.48, 0)), true, o + 3, m.boot);
        if (DES[this.id].armor) { P.delt = mesh(SPH, m.plate); g.add(P.delt); P.knee = mesh(SPH, m.plate); g.add(P.knee); }
      }
      P.fist = mesh(SPH, m.glove); g.add(P.fist);
      P.foot = mesh(SPH, tube ? m.suit : m.boot); g.add(P.foot);
    }
    if (this.id === 'warden') for (const side of [1, 2]) { const fins = []; for (let i = 0; i < 3; i++) { const c = mesh(CONE, m.plate); g.add(c); fins.push(c); } this.parts[side].fins = fins; }
    // merge into one skinned mesh, grouping faces by material
    const uniq = [...new Set(mats)], ordered = [];
    for (const mt of uniq) geos.forEach((ge, i) => { if (mats[i] === mt) ordered.push([ge, mt]); });
    const merged = T.mergeGeometries(ordered.map(x => x[0]), true);
    const body = this.body = new T.SkinnedMesh(merged, ordered.map(x => x[1]));
    body.castShadow = true; body.receiveShadow = true; body.frustumCulled = false;
    const bones = this.bones = [];
    for (let i = 0; i < 10; i++) { const bn = new T.Bone(); bn.position.copy(rest[i]); bones.push(bn); body.add(bn); }
    g.add(body); body.updateMatrixWorld(true);
    body.bind(new T.Skeleton(bones));
    this.head = this.buildHead(sk.HR);
    g.add(this.head);
    // extras
    if (this.id === 'volt') { this.hglow = [mesh(SPH, m.glow, false), mesh(SPH, m.glow, false)]; this.hglow.forEach(o => g.add(o)); }
    if (this.id === 'kitsune') { this.blade = mesh(BOX, m.blade); g.add(this.blade); this.scarf = this.ribbon(6, 2, m.belt); }
    if (this.id === 'graven') { this.stones = []; for (let i = 0; i < 5; i++) { const o = mesh(ICO, m.glowSoft, false); g.add(o); this.stones.push(o); } }
    if (this.id === 'flux') { this.rocks = []; for (let i = 0; i < 6; i++) { const o = mesh(DODE, m.rock); g.add(o); this.rocks.push(o); } }
    if (D.cape) this.cape = this.ribbon(8, 9, m.cape);
    this.aura = new T.PointLight(col(D.accent), 0, 420, 2); g.add(this.aura);
  }
  ribbon(rows, cols, mat) {
    const geo = new T.BufferGeometry();
    const pos = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2), idx = [];
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { uv[(i * cols + j) * 2] = j / (cols - 1); uv[(i * cols + j) * 2 + 1] = i / (rows - 1); }
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols - 1; j++) { const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1; idx.push(a, c, b, b, c, d); }
    geo.setIndex(idx); geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.BufferAttribute(uv, 2));
    const o = mesh(geo, mat); o.frustumCulled = false; this.g.add(o); o.userData = { rows, cols };
    return o;
  }
  buildHead(r) {
    const D = this.D, m = this.m, h = new T.Group(), id = this.id;
    const add = (geo, mat, p, sc, rot) => { const o = mesh(geo, mat); o.position.set(...p); o.scale.set(...sc); if (rot) o.rotation.set(...rot); h.add(o); return o; };
    const glowMat = (c) => new T.MeshBasicMaterial({ color: col(c).multiplyScalar(2.4), toneMapped: false });
    if (D.head === 'cowl') {
      add(SPH, m.suit, [0, 0.08 * r, 0], [r * 1.0, r * 1.12, r * 0.95]);
      add(SPH, m.skin, [0.32 * r, -0.42 * r, 0], [r * 0.72, r * 0.6, r * 0.7]);
      add(SPH, m.suit, [-0.05 * r, -0.1 * r, 0], [r * 0.9, r * 0.95, r * 0.98]);
      for (const z of [-1, 1]) add(CONE, m.suit, [-0.08 * r, 1.05 * r, z * 0.48 * r], [r * 0.2, r * 0.75, r * 0.16], [0, 0, 0.12]);
      add(BOX, glowMat('#7ffcf0'), [0.9 * r, 0.12 * r, 0], [0.1 * r, 0.14 * r, 0.95 * r]);
      add(BOX, m.plate, [0.7 * r, 0.42 * r, 0], [0.5 * r, 0.12 * r, 1.0 * r], [0, 0, -0.25]);
      add(BOX, m.black, [0.92 * r, -0.62 * r, 0], [0.02 * r, 0.03 * r, 0.4 * r]);
    } else if (D.head === 'helm') {
      add(SPH, m.suit, [0, 0.05 * r, 0], [r * 1.02, r * 1.12, r * 0.98]);
      const face = new T.SphereGeometry(1.04, 28, 18, Math.PI - 0.95, 1.9, 0.36 * Math.PI, 0.6 * Math.PI);
      add(face, m.plate, [0, 0.05 * r, 0], [r, r * 1.1, r * 0.98]);
      add(BOX, glowMat('#9ff0ff'), [0.93 * r, 0.14 * r, 0], [0.08 * r, 0.16 * r, 1.0 * r]);
      add(BOX, m.plate, [0.05 * r, 1.08 * r, 0], [1.1 * r, 0.16 * r, 0.14 * r]);
      for (const z of [-1, 1]) add(CYL, m.plate, [0, 0.05 * r, z * 0.95 * r], [r * 0.32, r * 0.1, r * 0.32], [Math.PI / 2, 0, 0]);
    } else if (D.head === 'kid' || D.head === 'hero') {
      add(SPH, m.skin, [0, 0.05 * r, 0], [r * 0.95, r * 1.08, r * 0.9]);
      add(SPH, m.skin, [0.28 * r, -0.5 * r, 0], [r * 0.7, r * 0.52, r * 0.72]);
      add(CONE, m.skin, [0.98 * r, -0.05 * r, 0], [r * 0.14, r * 0.35, r * 0.14], [0, 0, -Math.PI / 2 + 0.3]);
      add(BOX, m.skin, [0.78 * r, 0.32 * r, 0], [0.18 * r, 0.1 * r, 0.95 * r]);
      for (const z of [-1, 1]) add(SPH, m.skin, [-0.08 * r, 0, z * 0.88 * r], [r * 0.18, r * 0.26, r * 0.1]);
      add(BOX, m.black, [0.86 * r, -0.5 * r, 0], [0.02 * r, 0.04 * r, 0.42 * r]);
      if (D.head === 'hero') {
        const band = new T.SphereGeometry(1.03, 30, 8, Math.PI - 1.2, 2.4, 0.38 * Math.PI, 0.14 * Math.PI);
        add(band, m.suit, [0, 0.05 * r, 0], [r * 0.95, r * 1.08, r * 0.9]);
        for (const z of [-1, 1]) add(SPH, glowMat('#ffffff'), [0.84 * r, 0.16 * r, z * 0.33 * r], [r * 0.08, r * 0.06, r * 0.16]);
        // swept hair
        for (let i = 0; i < 7; i++) add(SPH, m.hair, [-0.15 * r + i * 0.04 * r, 0.6 * r + Math.sin(i) * 0.06 * r, (i - 3) * 0.24 * r], [r * 0.72, r * 0.42, r * 0.3], [0, 0, 0.35]);
        add(SPH, m.hair, [-0.4 * r, 0.25 * r, 0], [r * 0.6, r * 0.65, r * 0.82]);
      } else {
        for (const z of [-1, 1]) { add(SPH, m.white, [0.78 * r, 0.14 * r, z * 0.33 * r], [r * 0.15, r * 0.11, r * 0.15]); add(SPH, this.beast ? glowMat('#9dff4a') : m.black, [0.9 * r, 0.14 * r, z * 0.33 * r], [r * 0.06, r * 0.07, r * 0.07]); }
        for (let i = 0; i < 11; i++) { const a = (i / 10) * Math.PI - 0.2, z = (i % 3 - 1) * 0.35 * r; add(CONE, m.hair, [Math.cos(a) * -0.3 * r, 0.75 * r + Math.sin(a) * 0.3 * r, z], [r * 0.24, r * 0.8, r * 0.24], [0.2 * (i % 3 - 1), 0, a - 0.2]); }
        add(SPH, m.hair, [-0.2 * r, 0.42 * r, 0], [r * 0.85, r * 0.6, r * 0.92]);
      }
    } else if (D.head === 'fox') {
      add(SPH, m.suit, [-0.12 * r, 0.06 * r, 0], [r * 1.1, r * 1.15, r * 1.02]);
      add(SPH, m.white, [0.38 * r, 0.02 * r, 0], [r * 0.72, r * 0.86, r * 0.82]);
      add(CONE, m.white, [1.0 * r, -0.12 * r, 0], [r * 0.32, r * 0.75, r * 0.34], [0, 0, -Math.PI / 2 + 0.12]);
      for (const z of [-1, 1]) {
        add(CONE, m.white, [0.1 * r, 1.02 * r, z * 0.45 * r], [r * 0.26, r * 0.8, r * 0.12], [z * 0.15, 0, 0.1]);
        add(CONE, m.belt, [0.13 * r, 0.98 * r, z * 0.45 * r], [r * 0.15, r * 0.5, r * 0.13], [z * 0.15, 0, 0.1]);
        add(BOX, glowMat('#ffb24a'), [0.92 * r, 0.24 * r, z * 0.3 * r], [0.06 * r, 0.06 * r, 0.26 * r], [0, z * 0.4, 0]);
        add(BOX, m.belt, [0.9 * r, -0.22 * r, z * 0.42 * r], [0.05 * r, 0.06 * r, 0.3 * r], [0, z * 0.6, 0]);
      }
    } else if (D.head === 'crown') {
      add(SPH, m.plate, [0, 0.05 * r, 0], [r * 1.08, r * 1.15, r * 1.02]);
      add(BOX, m.plate, [0.5 * r, -0.55 * r, 0], [0.95 * r, 0.55 * r, 1.4 * r]);
      add(BOX, m.dark, [0.2 * r, 0.95 * r, 0], [1.3 * r, 0.55 * r, 0.16 * r], [0, 0, 0.25]);
      add(CONE, m.dark, [-0.35 * r, 1.45 * r, 0], [r * 0.25, r * 1.0, r * 0.12], [0, 0, 0.6]);
      for (const z of [-1, 1]) add(CONE, m.dark, [-0.3 * r, 0.75 * r, z * 0.85 * r], [r * 0.2, r * 1.1, r * 0.2], [z * 0.5, 0, 0.9]);
      add(BOX, glowMat('#e9c2ff'), [0.98 * r, 0.12 * r, 0], [0.08 * r, 0.1 * r, 0.9 * r]);
      for (const y of [-0.42, -0.6, -0.78]) add(BOX, m.black, [0.98 * r, y * r, 0], [0.02 * r, 0.04 * r, 0.9 * r]);
    } else { // flailo
      add(SPH, m.suit, [0.05 * r, 0, 0], [r * 0.95, r * 1.2, r * 0.95]);
      for (const z of [-1, 1]) { add(SPH, m.white, [0.78 * r, 0.2 * r, z * 0.35 * r], [r * 0.28, r * 0.32, r * 0.28]); add(SPH, m.black, [0.98 * r, 0.22 * r, z * 0.35 * r], [r * 0.12, r * 0.14, r * 0.12]); }
      add(new T.TorusGeometry(1, 0.12, 8, 20, Math.PI), m.dark, [0.9 * r, -0.35 * r, 0], [0.38 * r, 0.3 * r, 0.5 * r], [Math.PI / 2, Math.PI / 2, Math.PI]);
      this.streamers = [];
      for (let i = 0; i < 5; i++) { const o = add(BOX, m.plate, [-0.1 * r + i * 0.05 * r, 1.4 * r, (i - 2) * 0.28 * r], [0.1 * r, 0.9 * r, 0.1 * r]); this.streamers.push(o); }
    }
    return h;
  }
  update(f, pose, ox = f.x, oy = f.y) {
    if (this.human) return this.updateHuman(f, pose, ox, oy);
    const sk = A.skel(f, pose, !!this.portrait), s = this.s, B = this.B, face = f.face, id = this.id;
    const P3 = (p, z = 0) => V(ox + p[0], GROUND - (oy + p[1]), z);
    const hip = P3(sk.hip), nk = P3(sk.nk);
    // torso frame: chest turned 32 degrees toward the camera
    const U = V().subVectors(nk, hip).normalize();
    const Fp = V(U.y * face, -U.x * face, 0);
    const yaw = 0.56;
    const F = Fp.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(ZAX, Math.sin(yaw)).normalize();
    const Sd = V().crossVectors(F, U).normalize(); // toward the camera for the lead side
    const TL = this.TL, depth = this.depth, width = this.width;
    const qT = new T.Quaternion(); 
    { const o = new T.Object3D(); basis(o, F, U); qT.copy(o.quaternion); }
    const bones = this.bones, DN = V(0, -1, 0);
    bones[0].position.copy(hip); bones[0].quaternion.copy(qT);
    const dir = (a, b) => V(b[0] - a[0], -(b[1] - a[1]), 0);
    const limbs = { 1: { sh: this.restSh[1].clone().applyQuaternion(qT).add(hip), hp: this.restHp[1].clone().applyQuaternion(qT).add(hip), e: dir(sk.sh, sk.e1), h: dir(sk.e1, sk.h1), k: dir(sk.hf, sk.k1), ft: dir(sk.k1, sk.f1) },
                    2: { sh: this.restSh[2].clone().applyQuaternion(qT).add(hip), hp: this.restHp[2].clone().applyQuaternion(qT).add(hip), e: dir(sk.sh2, sk.e2), h: dir(sk.e2, sk.h2), k: dir(sk.hb, sk.k2), ft: dir(sk.k2, sk.f2) } };
    for (const side of [1, 2]) {
      const P = this.parts[side], Lm = limbs[side], o = side === 1 ? 2 : 6;
      Lm.hp.y = hip.y;
      const e = Lm.sh.clone().add(Lm.e), hnd = e.clone().add(Lm.h);
      const kn = Lm.hp.clone().add(Lm.k), ft = kn.clone().add(Lm.ft);
      bones[o].position.copy(Lm.sh); bones[o].quaternion.setFromUnitVectors(DN, Lm.e.clone().normalize());
      bones[o + 1].position.copy(e); bones[o + 1].quaternion.setFromUnitVectors(DN, Lm.h.clone().normalize());
      bones[o + 2].position.copy(Lm.hp); bones[o + 2].quaternion.setFromUnitVectors(DN, Lm.k.clone().normalize());
      bones[o + 3].position.copy(kn); bones[o + 3].quaternion.setFromUnitVectors(DN, Lm.ft.clone().normalize());
      if (P.delt) { P.delt.position.copy(Lm.sh).addScaledVector(U, 3 * s); basis(P.delt, F, U); const dr = 14.5 * s * B.sh; P.delt.scale.set(dr, dr * 0.8, dr); }
      if (P.knee) { P.knee.position.copy(kn).addScaledVector(V(face, 0, 0), 5 * s); P.knee.scale.set(7 * s, 9 * s, 8 * s); }
      if (P.fins) P.fins.forEach((c, i) => { const p = e.clone().lerp(hnd, 0.3 + i * 0.18); const n = V().crossVectors(Lm.h, ZAX).normalize().multiplyScalar(-face); c.position.copy(p).addScaledVector(n, 8 * s); c.quaternion.setFromUnitVectors(UP, n.clone().add(Lm.h.clone().normalize().multiplyScalar(0.8)).normalize()); c.scale.set(2.5 * s, 9 * s, 1.2 * s); });
      // fist and boot
      const hd = Lm.h.clone().normalize();
      P.fist.position.copy(hnd).addScaledVector(hd, 4 * s); basis(P.fist, hd, V().crossVectors(ZAX, hd));
      P.fist.scale.set(8.5 * s * B.arm, 7.2 * s * B.arm, 6.8 * s * B.arm);
      const shin = Lm.ft.clone().normalize();
      const fwd = V(face, 0, 0).addScaledVector(shin, -shin.x * face * 0.2).normalize();
      P.foot.position.copy(ft).addScaledVector(fwd, 9 * s).addScaledVector(shin, 2 * s); basis(P.foot, fwd, V().crossVectors(ZAX, fwd).multiplyScalar(face));
      P.foot.scale.set(15 * s * B.leg, 6 * s, 7.5 * s);
    }
    // neck and head
    const hdP = P3(sk.hd), hU = V().subVectors(hdP, nk).normalize();
    { const o = new T.Object3D(); basis(o, V(hU.y * face, -hU.x * face, 0), hU); bones[1].position.copy(nk); bones[1].quaternion.copy(o.quaternion); }
    const hF = V(hU.y * face, -hU.x * face, 0).multiplyScalar(Math.cos(0.4)).addScaledVector(ZAX, Math.sin(0.4));
    this.head.position.copy(hdP); basis(this.head, hF, hU);
    if (this.streamers) this.streamers.forEach((o, i) => { o.rotation.set((Math.sin(G.tick * 0.4 + i) * 0.5), 0, Math.cos(G.tick * 0.33 + i * 1.3) * 0.7); });
    // extras
    const fist1 = this.parts[1].fist.position, fist2 = this.parts[2].fist.position;
    if (this.hglow) { this.hglow[0].position.copy(fist1); this.hglow[1].position.copy(fist2); this.hglow.forEach(o => o.scale.setScalar(5 * s)); }
    if (this.blade) {
      const on = f.st === 'attack' || f.st === 'super' || f.blade; this.blade.visible = !!on;
      const hd = limbs[1].h.clone().normalize();
      this.blade.position.copy(fist1).addScaledVector(hd, 34 * s); basis(this.blade, hd, V().crossVectors(ZAX, hd)); this.blade.scale.set(62 * s, 3.2 * s, 1.2 * s);
    }
    if (this.stones) this.stones.forEach((o, i) => { const a = G.tick * 0.03 + i * 1.256, c = hip.clone().addScaledVector(U, TL * 0.8); o.position.set(c.x + Math.cos(a) * 62 * s, c.y + Math.sin(a * 2) * 10 * s, c.z + Math.sin(a) * 62 * s); o.scale.setScalar(6 * s); o.rotation.set(a, a * 1.3, 0); });
    if (this.rocks) { const on = f.rockArm || f.beast; this.rocks.forEach((o, i) => { o.visible = !!on; const a = i * 1.05; o.position.copy(fist1).add(V(Math.cos(a) * 9 * s, Math.sin(a) * 9 * s, Math.sin(a * 2) * 7 * s)); o.scale.setScalar((f.rockArm ? 11 : 7) * s); o.rotation.set(a, a * 2, 0); }); }
    // cape / scarf: the engine's cloth chain gives the centre line
    if (this.cape && !this.portrait) this.drapeCape(f, sk, ox, oy, F, U, Sd, depth, width);
    if (this.scarf && !this.portrait) this.drapeScarf(f, sk, ox, oy);
    // hit flash and super-ready aura
    const fl = f.flashT > 0 ? 0.55 : 0;
    for (const mt of this.m.mats) if (mt !== this.m.torso && mt !== this.m.rock) mt.emissive.setScalar(fl);
    this.m.torso.emissiveIntensity = 2.2 + fl * 3;
    this.aura.position.copy(hip).addScaledVector(U, TL * 0.7).addScaledVector(ZAX, 60);
    this.aura.intensity = f.meter >= 100 && !G.sup ? 2.2e5 * (0.8 + Math.sin(G.tick * 0.15) * 0.2) : (f.flashT > 0 ? 1.2e5 : 0);
  }
  // ---- realistic body: one skinned mesh (body + gear), 12 bones driven by the 2D skeleton
  buildHuman(f, sk, L) {
    const id = this.id, D = this.D, ck = this.beast ? 'beast' : id, VB = BODY.v[this.beast ? 'brute' : BODY_OF[id]], J0 = VB.joints;
    const dd = (a, b) => J0[a].distanceTo(J0[b]);
    const k = this.k = (L.th + L.sh) / (dd('hip1', 'knee1') + dd('knee1', 'ankle1'));
    const cl = (v) => Math.min(1.3, Math.max(0.95, v));
    this.rA = cl(L.ua / (dd('shoulder1', 'elbow1') * k)); this.rF = cl(L.fa / (dd('elbow1', 'wrist1') * k));
    const J = this.J = {}; for (const [a, b] of Object.entries(J0)) J[a] = b.clone().multiplyScalar(k);
    this.len = { ua: dd('shoulder1', 'elbow1') * k * this.rA, fa: dd('elbow1', 'wrist1') * k * this.rF, th: dd('hip1', 'knee1') * k, sh: dd('knee1', 'ankle1') * k };
    this.rest = {}; for (const s of [1, 2]) this.rest[s] = { ua: J['elbow' + s].clone().sub(J['shoulder' + s]).normalize(), fa: J['wrist' + s].clone().sub(J['elbow' + s]).normalize(), th: J['knee' + s].clone().sub(J['hip' + s]).normalize(), sh: J['ankle' + s].clone().sub(J['knee' + s]).normalize() };
    // geometry: body + gear, merged
    const n = BODY.n, pos = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) pos[i] = VB.pos[i] * k;
    const body = new T.BufferGeometry();
    body.setAttribute('position', new T.BufferAttribute(pos, 3)); body.setIndex(new T.BufferAttribute(BODY.index.slice(), 1)); body.computeVertexNormals();
    body.setAttribute('skinIndex', new T.BufferAttribute(BODY.si.slice(), 4)); body.setAttribute('skinWeight', new T.BufferAttribute(BODY.sw.slice(), 4, true));
    body.setAttribute('part', new T.BufferAttribute(BODY.part.slice(), 1));
    const geos = [body];
    for (const gp of heroGear(this.beast ? 'beast' : id, J0, k, { pos, nrm: body.attributes.normal.array })) {
      let g = gp.geo; for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
      const m = g.attributes.position.count;
      g.setAttribute('skinIndex', new T.BufferAttribute(new Uint8Array(m * 4).map((_, i) => i % 4 ? 0 : gp.bone), 4));
      g.setAttribute('skinWeight', new T.BufferAttribute(new Uint8Array(m * 4).map((_, i) => i % 4 ? 0 : 255), 4, true));
      g.setAttribute('part', new T.BufferAttribute(new Uint8Array(m).fill(gp.part), 1));
      if (g.index.array.constructor !== body.index.array.constructor) g.setIndex(new T.BufferAttribute(Uint16Array.from(g.index.array), 1));
      geos.push(g);
    }
    const merged = geos.length > 1 ? T.mergeGeometries(geos) : body;
    const [rg, mt] = ZONE_ROUGH[ck];
    const mat = this.cmat = costumeMaterial(ck, D, J0, k, { rough: rg, metal: mt, clearcoat: (id === 'volt' || id === 'graven') ? 0.6 : id === 'warden' ? 0.2 : 0, sheen: (id === 'aerion' || id === 'flux' || id === 'kitsune') ? 0.5 : 0.15 });
    this.m.mats.push(mat);
    const sm = this.body = new T.SkinnedMesh(merged, mat);
    sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
    const restAt = [J.pelvis, J.neck, J.shoulder1, J.elbow1, J.hip1, J.knee1, J.shoulder2, J.elbow2, J.hip2, J.knee2, J.ankle1, J.ankle2];
    const bones = this.bones = restAt.map(p => { const b = new T.Bone(); b.position.copy(p); sm.add(b); return b; });
    this.rig = new T.Group(); this.rig.add(sm); this.g.add(this.rig);
    sm.updateMatrixWorld(true); sm.bind(new T.Skeleton(bones));
    // feet on the ground in the idle pose
    this.lift = 0; const fk = this.fk(f, sk);
    this.lift = (J0.ankle1.y - VB.sole) * k - Math.min(fk[1].an.y, fk[2].an.y);
    this.torsoLen = J.neck.y - J.pelvis.y;
  }
  fk(f, sk) {
    const face = f.face, J = this.J, len = this.len, lift = this.lift;
    const Lp = (p) => V(p[0] * face, -p[1] + lift, 0), dir = (a, b) => V((b[0] - a[0]) * face, -(b[1] - a[1]), 0).normalize();
    const hip = Lp(sk.hip), nk = Lp(sk.nk), U = nk.clone().sub(hip).normalize(), yaw = 0.56;
    const F = V(U.y, -U.x, 0).multiplyScalar(Math.cos(yaw)).addScaledVector(ZAX, Math.sin(yaw)).normalize();
    const o = new T.Object3D(); basis(o, F, U); const qT = o.quaternion.clone();
    const out = { hip, U, F, qT };
    const src = { 1: [sk.sh, sk.e1, sk.h1, sk.hf, sk.k1, sk.f1], 2: [sk.sh2, sk.e2, sk.h2, sk.hb, sk.k2, sk.f2] };
    for (const s of [1, 2]) {
      const [a, e, h, hf, kk, ff] = src[s];
      const sh = J['shoulder' + s].clone().sub(J.pelvis).applyQuaternion(qT).add(hip);
      const dE = dir(a, e), dH = dir(e, h), hp = J['hip' + s].clone().sub(J.pelvis).applyQuaternion(qT).add(hip), dK = dir(hf, kk), dF = dir(kk, ff);
      const el = sh.clone().addScaledVector(dE, len.ua), wr = el.clone().addScaledVector(dH, len.fa);
      const kn = hp.clone().addScaledVector(dK, len.th), an = kn.clone().addScaledVector(dF, len.sh);
      out[s] = { sh, el, wr, hp, kn, an, dE, dH, dK, dF };
    }
    out.neck = J.neck.clone().sub(J.pelvis).applyQuaternion(qT).add(hip);
    const hU = dir(sk.nk, sk.hd); out.hU = hU;
    return out;
  }
  updateHuman(f, pose, ox, oy) {
    const sk = A.skel(f, pose, !!this.portrait), face = f.face, k = this.k, B = this.bones, s = this.s;
    this.rig.position.set(ox, GROUND - oy, 0); this.rig.scale.set(face, 1, 1);
    const P = this.fk(f, sk);
    const m1 = new T.Matrix4(), m2 = new T.Matrix4();
    const frame = (y, m) => { const z = V(0, 0, 1).addScaledVector(y, -y.z).normalize(); m.makeBasis(V().crossVectors(y, z), y, z); return m; };
    const limbQ = (r, d, q) => q.setFromRotationMatrix(frame(d, m2).multiply(frame(r, m1).transpose()));
    B[0].position.copy(P.hip); B[0].quaternion.copy(P.qT);
    const ho = new T.Object3D(), hU = P.hU, hF = V(hU.y, -hU.x, 0).multiplyScalar(Math.cos(0.4)).addScaledVector(ZAX, Math.sin(0.4));
    basis(ho, hF, hU); B[1].position.copy(P.neck); B[1].quaternion.copy(ho.quaternion);
    for (const sd of [1, 2]) {
      const o = sd === 1 ? 2 : 6, L = P[sd], R = this.rest[sd];
      B[o].position.copy(L.sh); limbQ(R.ua, L.dE, B[o].quaternion); B[o].scale.setScalar(this.rA);
      B[o + 1].position.copy(L.el); limbQ(R.fa, L.dH, B[o + 1].quaternion); B[o + 1].scale.setScalar(this.rF);
      B[o + 2].position.copy(L.hp); limbQ(R.th, L.dK, B[o + 2].quaternion);
      B[o + 3].position.copy(L.kn); limbQ(R.sh, L.dF, B[o + 3].quaternion);
      const fb = B[sd === 1 ? 10 : 11]; fb.position.copy(L.an);
      const air = Math.min(1, Math.max(0, (L.an.y - oy - this.J.ankle1.y * 0 - 1.6 * k) / (3 * k)));
      fb.quaternion.identity().slerp(B[o + 3].quaternion, air);
    }
    // world-space anchors for effects and gear that is not part of the body
    const Wd = (l) => V(ox + face * l.x, GROUND - oy + l.y, l.z), Wv = (d) => V(face * d.x, d.y, d.z);
    const fist1 = Wd(P[1].wr.clone().addScaledVector(P[1].dH, 0.5 * k * this.rF)), fist2 = Wd(P[2].wr.clone().addScaledVector(P[2].dH, 0.5 * k * this.rF));
    const hip = Wd(P.hip), U = Wv(P.U), F = Wv(P.F), Sd = V().crossVectors(F, U).normalize(), TL = this.torsoLen;
    if (this.hglow) { this.hglow[0].position.copy(fist1); this.hglow[1].position.copy(fist2); this.hglow.forEach(o => o.scale.setScalar(5 * s)); }
    if (this.blade) {
      const on = f.st === 'attack' || f.st === 'super' || f.blade; this.blade.visible = !!on;
      const hd = Wv(P[1].dH);
      this.blade.position.copy(fist1).addScaledVector(hd, 34 * s); basis(this.blade, hd, V().crossVectors(ZAX, hd)); this.blade.scale.set(62 * s, 3.2 * s, 1.2 * s);
    }
    if (this.stones) this.stones.forEach((o, i) => { const a = G.tick * 0.03 + i * 1.256, c = hip.clone().addScaledVector(U, TL * 0.8); o.position.set(c.x + Math.cos(a) * 62 * s, c.y + Math.sin(a * 2) * 10 * s, c.z + Math.sin(a) * 62 * s); o.scale.setScalar(6 * s); o.rotation.set(a, a * 1.3, 0); });
    if (this.rocks) { const on = f.rockArm || f.beast; this.rocks.forEach((o, i) => { o.visible = !!on; const a = i * 1.05; o.position.copy(fist1).add(V(Math.cos(a) * 9 * s, Math.sin(a) * 9 * s, Math.sin(a * 2) * 7 * s)); o.scale.setScalar((f.rockArm ? 11 : 7) * s); o.rotation.set(a, a * 2, 0); }); }
    if (this.cape && !this.portrait) this.drapeCape(f, sk, ox, oy, F, U, Sd, 1.25 * k, this.J.shoulder1.z * 1.15);
    if (this.scarf && !this.portrait) this.drapeScarf(f, sk, ox, oy);
    const u = this.cmat.userData.u, fl = f.flashT > 0 ? 0.55 : 0;
    u.uFlash.value = fl; u.uTime.value = G.tick / 60; u.uGlow.value = 2.2 + (f.meter >= 100 ? Math.sin(G.tick * 0.15) * 0.8 : 0);
    for (const mt of this.m.mats) if (mt !== this.cmat && mt.emissive) mt.emissive.setScalar(fl);
    this.aura.position.copy(hip).addScaledVector(U, TL * 0.7).addScaledVector(ZAX, 60);
    this.aura.intensity = f.meter >= 100 && !G.sup ? 2.2e5 * (0.8 + Math.sin(G.tick * 0.15) * 0.2) : (f.flashT > 0 ? 1.2e5 : 0);
    this.fists = [fist1, fist2];
  }
  drapeCape(f, sk, ox, oy, F, U, Sd, depth, width) {
    const s = this.s, face = f.face, id = this.id;
    const n = 8, len = 16.5 * s;
    const anc = [ox + sk.nk[0] - 7 * s * face, oy + sk.nk[1] + 5 * s];
    const pts = A.cloth(f, anc, n, len);
    const o = this.cape, { rows, cols } = o.userData, pos = o.geometry.attributes.position.array;
    const back = V(-face, 0, 0);
    for (let i = 0; i < rows; i++) {
      const q = pts[Math.min(i, pts.length - 1)];
      const c = V(q.x, GROUND - q.y, 0).addScaledVector(back, depth * 0.55);
      const w = width * 0.92 + i * (id === 'graven' ? 6 : 4.6) * s;
      for (let j = 0; j < cols; j++) {
        const a = (j / (cols - 1)) * Math.PI;
        const wave = Math.sin(G.tick * 0.08 + i * 0.7 + j) * i * 0.6 * s;
        const p = c.clone().addScaledVector(ZAX, Math.cos(a) * w).addScaledVector(back, Math.sin(a) * w * 0.42 + wave);
        if (i === rows - 1 && j % 2) p.y -= 8 * s;
        pos.set([p.x, p.y, p.z], (i * cols + j) * 3);
      }
    }
    o.geometry.attributes.position.needsUpdate = true; o.geometry.computeVertexNormals(); o.geometry.computeBoundingSphere();
  }
  drapeScarf(f, sk, ox, oy) {
    const s = this.s, face = f.face;
    const anc = [ox + sk.nk[0] - 7 * s * face, oy + sk.nk[1] + 5 * s];
    const pts = A.cloth(f, anc, 6, 15 * s);
    const o = this.scarf, { rows, cols } = o.userData, pos = o.geometry.attributes.position.array;
    for (let i = 0; i < rows; i++) { const q = pts[i]; for (let j = 0; j < cols; j++) pos.set([q.x, GROUND - q.y, (j ? 1 : -1) * 6 * s + i * 3 * s], (i * cols + j) * 3); }
    o.geometry.attributes.position.needsUpdate = true; o.geometry.computeVertexNormals(); o.geometry.computeBoundingSphere();
  }
  dispose() { this.g.traverse(o => { if (o.geometry && o.geometry.userData.own !== false && ![SPH, CONE, BOX, CYL, ICO, DODE, TORSO_GEO].includes(o.geometry)) o.geometry.dispose(); }); this.m.mats.forEach(m => m.dispose()); }
}

// ------------------------------------------------------------------ arenas
const stages = [new T.Group(), new T.Group()];
stages.forEach(s => scene.add(s));
const lights = [[], []];
function facadeTex() { // concrete face with glass: colour map (overcast daylight)
  return canvasTex(256, 512, (c, w, h) => {
    c.fillStyle = '#6d7178'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 1500; i++) { const v = rnd(80, 130); c.fillStyle = `rgba(${v},${v},${v + 4},.25)`; c.fillRect(rnd(0, w), rnd(0, h), rnd(1, 5), rnd(1, 5)); }
    for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 32) {
      const v = rnd(38, 70), b = v + rnd(6, 16); c.fillStyle = `rgb(${v},${v + 4},${b})`; c.fillRect(x + 5, y + 5, 22, 22);
      c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(x + 5, y + 5, 22, 5);
      if (Math.random() < 0.05) { c.fillStyle = `hsl(38,45%,${rnd(55, 70)}%)`; c.fillRect(x + 7, y + 7, 18, 18); }
    }
    c.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 0; y < h; y += 32) c.fillRect(0, y + 27, w, 5);
  });
}
function windowTex(warm) {
  return canvasTex(256, 512, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) {
      const floorLit = Math.random() < 0.75;
      for (let x = 0; x < w; x += 32) {
        if (!floorLit || Math.random() < 0.55) { c.fillStyle = 'rgb(10,10,16)'; c.fillRect(x + 6, y + 6, 20, 22); continue; }
        const hue = warm ? (Math.random() < 0.75 ? 36 : 205) : (Math.random() < 0.75 ? 205 : 30), l = rnd(45, 72);
        const g = c.createLinearGradient(0, y + 6, 0, y + 28); g.addColorStop(0, `hsl(${hue},${rnd(30, 70)}%,${l}%)`); g.addColorStop(1, `hsl(${hue},${rnd(30, 70)}%,${l * 0.6}%)`);
        c.fillStyle = g; c.fillRect(x + 6, y + 6, 20, 22);
      }
    }
  });
}
function neonSign(text, color, w = 512, h = 160) {
  const t = canvasTex(w, h, (c) => {
    c.clearRect(0, 0, w, h); c.font = `700 ${h * 0.7}px Impact, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = color; c.shadowBlur = 24; c.fillStyle = color; c.fillText(text, w / 2, h / 2); c.shadowBlur = 0; c.fillStyle = '#fff'; c.globalAlpha = 0.65; c.fillText(text, w / 2, h / 2);
  });
  return new T.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, color: col('#ffffff').multiplyScalar(1.6), depthWrite: false });
}
function overcastSky() {
  const t = canvasTex(2048, 1024, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#3e4855'); g.addColorStop(0.35, '#6c7886'); g.addColorStop(0.56, '#a3adb7'); g.addColorStop(0.62, '#8c96a1'); g.addColorStop(1, '#2a2e34');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.filter = 'blur(18px)';
    for (let i = 0; i < 420; i++) { const y = Math.pow(Math.random(), 1.4) * h * 0.58, l = rnd(28, 62) + y / h * 40; c.fillStyle = `hsla(212,${rnd(6, 14)}%,${l}%,${rnd(0.18, 0.45)})`; c.beginPath(); c.ellipse(rnd(0, w), y, rnd(80, 380), rnd(20, 70), 0, 0, 7); c.fill(); }
    c.filter = 'none';
    const sg = c.createRadialGradient(w * 0.68, h * 0.3, 10, w * 0.68, h * 0.3, 260); sg.addColorStop(0, 'rgba(235,240,245,.55)'); sg.addColorStop(1, 'rgba(235,240,245,0)'); c.fillStyle = sg; c.fillRect(0, 0, w, h);
  });
  return new T.Mesh(new T.SphereGeometry(40000, 48, 24), new T.MeshBasicMaterial({ map: t, side: T.BackSide, fog: false, depthWrite: false }));
}
function skyDome(top, mid, bottom, stars) {
  const t = canvasTex(1024, 512, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, top); g.addColorStop(0.45, mid); g.addColorStop(0.62, bottom); g.addColorStop(1, '#000');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let i = 0; i < stars; i++) { c.fillStyle = `rgba(255,255,255,${rnd(0.2, 0.9)})`; const r = Math.random() < 0.05 ? 1.6 : 0.8; c.fillRect(rnd(0, w), rnd(0, h * 0.55), r, r); }
  });
  const m = new T.Mesh(new T.SphereGeometry(40000, 48, 24), new T.MeshBasicMaterial({ map: t, side: T.BackSide, fog: false, depthWrite: false }));
  return m;
}
function floorTex(kind) {
  return canvasTex(1024, 1024, (c, w, h) => {
    if (kind === 'roof') {
      c.fillStyle = '#3c3f44'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 256) for (let x = 0; x < w; x += 256) { const v = rnd(-10, 10); c.fillStyle = `rgb(${86 + v},${89 + v},${94 + v})`; c.fillRect(x + 3, y + 3, 250, 250); }
      for (let i = 0; i < 9000; i++) { const v = rnd(60, 130); c.fillStyle = `rgba(${v},${v},${v},${rnd(0.08, 0.25)})`; c.fillRect(rnd(0, w), rnd(0, h), rnd(1, 3), rnd(1, 3)); }
      c.filter = 'blur(10px)'; for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(20,22,26,${rnd(0.1, 0.3)})`; c.beginPath(); c.ellipse(rnd(0, w), rnd(0, h), rnd(30, 140), rnd(20, 70), rnd(0, 3), 0, 7); c.fill(); } c.filter = 'none';
      for (let i = 0; i < 3000; i++) { c.fillStyle = `rgba(0,0,0,${rnd(0.05, 0.2)})`; c.fillRect(rnd(0, w), rnd(0, h), rnd(1, 4), rnd(1, 4)); }
      c.strokeStyle = 'rgba(255,61,110,.0)';
    } else {
      c.fillStyle = '#2b3442'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 256) for (let x = 0; x < w; x += 256) {
        const v = rnd(-8, 8); c.fillStyle = `rgb(${46 + v},${56 + v},${70 + v})`; c.fillRect(x + 3, y + 3, 250, 250);
        c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 2; c.strokeRect(x + 20, y + 20, 216, 216);
        c.fillStyle = 'rgba(0,0,0,.35)'; for (const [a, b] of [[30, 30], [226, 30], [30, 226], [226, 226]]) { c.beginPath(); c.arc(x + a, y + b, 5, 0, 7); c.fill(); }
      }
      for (let i = 0; i < 400; i++) { c.strokeStyle = `rgba(255,255,255,${rnd(0.02, 0.07)})`; c.beginPath(); const x = rnd(0, w), y = rnd(0, h); c.moveTo(x, y); c.lineTo(x + rnd(-60, 60), y + rnd(-3, 3)); c.stroke(); }
    }
  });
}
function puddleAlpha() {
  return canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
    c.filter = 'blur(14px)';
    for (let i = 0; i < 26; i++) { c.fillStyle = `rgb(${rnd(60, 120)},${rnd(60, 120)},${rnd(60, 120)})`; c.beginPath(); c.ellipse(rnd(0, w), rnd(0, h), rnd(30, 120), rnd(14, 50), rnd(0, 3), 0, 7); c.fill(); }
  }, false);
}

function buildRoof() {
  const S = stages[0];
  S.add(overcastSky());
  const moon = new T.Mesh(new T.CircleGeometry(700, 48), new T.MeshBasicMaterial({ color: col('#ffe9f4').multiplyScalar(1.6), toneMapped: false, fog: false }));
  moon.position.set(4200, 5200, -30000);
  const halo = new T.Mesh(new T.CircleGeometry(2200, 48), new T.MeshBasicMaterial({ map: canvasTex(256, 256, (c) => { const g = c.createRadialGradient(128, 128, 30, 128, 128, 128); g.addColorStop(0, 'rgba(255,170,210,.55)'); g.addColorStop(1, 'rgba(255,120,190,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 256); }), transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  halo.position.set(4200, 5200, -30010);
  // wet roof: a mirror under a puddled surface
  const fw = 12000, fd = 4200;
  const mirror = new T.Reflector(new T.PlaneGeometry(fw, fd), { textureWidth: 1024, textureHeight: 512, color: 0x50545c, clipBias: 0.003 });
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(STAGE_W / 2, -0.5, -fd / 2 + 2600); S.add(mirror);
  const ft = floorTex('roof'); ft.wrapS = ft.wrapT = T.RepeatWrapping; ft.repeat.set(fw / 600, fd / 600);
  const pa = puddleAlpha(); pa.wrapS = pa.wrapT = T.RepeatWrapping; pa.repeat.set(fw / 1400, fd / 1400);
  const floor = new T.Mesh(new T.PlaneGeometry(fw, fd), new T.MeshStandardMaterial({ map: ft, alphaMap: pa, transparent: true, opacity: 0.9, roughness: 0.42, metalness: 0.1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(STAGE_W / 2, 0, -fd / 2 + 2600); floor.receiveShadow = true; S.add(floor);
  // parapet + rail behind the fight
  const wallM = new T.MeshStandardMaterial({ color: col('#6b6e73'), roughness: 0.9, bumpMap: BRUSHED, bumpScale: 0.3 });
  const wall = mesh(new T.BoxGeometry(fw, 46, 40), wallM); wall.position.set(STAGE_W / 2, 23, -520); S.add(wall);
  const railM = new T.MeshStandardMaterial({ color: col('#555a6a'), roughness: 0.35, metalness: 0.8 });
  const rail = mesh(new T.BoxGeometry(fw, 5, 5), railM); rail.position.set(STAGE_W / 2, 120, -520); S.add(rail);
  for (let x = -4000; x < 6000; x += 180) { const p = mesh(new T.BoxGeometry(5, 74, 5), railM); p.position.set(x, 83, -520); S.add(p); }
  const strip = new T.Mesh(new T.BoxGeometry(fw, 3, 3), new T.MeshStandardMaterial({ color: col('#2b2d31'), roughness: 0.5, metalness: 0.6 })); strip.position.set(STAGE_W / 2, 47, -498); S.add(strip);
  // rooftop clutter
  const metalM = new T.MeshStandardMaterial({ color: col('#4a4f5e'), roughness: 0.45, metalness: 0.6, bumpMap: BRUSHED, bumpScale: 0.2 });
  for (const [x, z, w, h, d] of [[-120, -560, 220, 120, 160], [2250, -520, 260, 150, 180], [480, -900, 160, 90, 140], [1650, -880, 300, 110, 160]]) { const b = mesh(new T.BoxGeometry(w, h, d), metalM); b.position.set(x, h / 2, z); S.add(b); }
  const tower = new T.Group(); const tankM = new T.MeshStandardMaterial({ color: col('#5a3b2c'), roughness: 0.85 });
  const tank = mesh(new T.CylinderGeometry(120, 120, 220, 28), tankM); tank.position.y = 330; tower.add(tank);
  const roofc = mesh(new T.ConeGeometry(130, 80, 28), tankM); roofc.position.y = 480; tower.add(roofc);
  for (const [a, b] of [[-80, -80], [80, -80], [-80, 80], [80, 80]]) { const l = mesh(new T.CylinderGeometry(6, 6, 220, 8), railM); l.position.set(a, 110, b); tower.add(l); }
  tower.position.set(250, 0, -1300); S.add(tower);
  // antenna with a blinking light
  const ant = mesh(new T.CylinderGeometry(4, 8, 600, 8), railM); ant.position.set(2600, 300, -1100); S.add(ant);
  const blink = new T.Mesh(new T.SphereGeometry(10, 12, 8), new T.MeshBasicMaterial({ color: col('#ff2030').multiplyScalar(3), toneMapped: false })); blink.position.set(2600, 610, -1100); S.add(blink);
  S.userData.blink = blink;
  // billboard
  const bb = new T.Group();
  const frame = mesh(new T.BoxGeometry(900, 320, 20), new T.MeshStandardMaterial({ color: col('#1a1622'), roughness: 0.6 })); bb.add(frame);
  const sign = new T.Mesh(new T.PlaneGeometry(860, 280), new T.MeshStandardMaterial({ roughness: 0.7, map: canvasTex(1024, 330, (c, w, h) => { const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#24344a'); g.addColorStop(1, '#53657a'); c.fillStyle = g; c.fillRect(0, 0, w, h); c.font = '700 200px Impact, sans-serif'; c.fillStyle = '#d9dde2'; c.textBaseline = 'middle'; c.fillText('NOVA', 60, h / 2 + 10); c.fillStyle = '#c2452f'; c.fillRect(620, 70, 340, 18); c.font = '600 54px sans-serif'; c.fillStyle = '#d9dde2'; c.fillText('HARBOR POWER', 600, 190); }) })); sign.position.z = 12; bb.add(sign);
  for (const x of [-300, 300]) { const l = mesh(new T.BoxGeometry(14, 700, 14), railM); l.position.set(x, -500, -10); bb.add(l); }
  bb.position.set(3300, 760, -2600); bb.rotation.y = -0.35; S.add(bb);
  // city
  const warm = windowTex(true), facade = facadeTex();
  for (let i = 0; i < 140; i++) {
    const z = -2600 - Math.pow(Math.random(), 0.8) * 14000, x = rnd(-9000, 11000) + (-z) * (Math.random() - 0.5) * 0.4, w = rnd(400, 1100), d = rnd(400, 1000);
    const tall = Math.random() < 0.12, top = tall ? rnd(900, 3200) : rnd(-1400, 300), base = -4000, h = top - base;
    const t = warm.clone(); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(Math.max(1, Math.round(w / 300)), Math.max(1, Math.round(h / 520))); t.needsUpdate = true;
    const fcl = facade.clone(); fcl.wrapS = fcl.wrapT = T.RepeatWrapping; fcl.repeat.copy(t.repeat); fcl.needsUpdate = true;
    const tone = rnd(0.75, 1.15);
    const m = new T.MeshStandardMaterial({ color: col('#ffffff').multiplyScalar(tone), map: fcl, roughness: 0.75, metalness: 0.15, emissive: col('#ffd9a0'), emissiveMap: t, emissiveIntensity: rnd(0.03, 0.09) });
    const b = new T.Mesh(BOX, m); b.scale.set(w, h, d); b.position.set(x, base + h / 2, z); S.add(b);
    const h0 = h, x0 = x, w0 = w, d0 = d; { const h = top, x = x0, w = w0, d = d0;
    if (false) { const trim = new T.Mesh(BOX, new T.MeshBasicMaterial({ color: col(['#ff3d6e', '#3ff0e0', '#b06bff'][i % 3]).multiplyScalar(1.6), toneMapped: false })); trim.scale.set(w + 6, 14, d + 6); trim.position.set(x, h, z); S.add(trim); }
    if (tall && Math.random() < 0.6) { const sp = new T.Mesh(new T.CylinderGeometry(4, 10, 500, 6), new T.MeshStandardMaterial({ color: col('#333') })); sp.position.set(x, h + 250, z); S.add(sp); const bl = new T.Mesh(new T.SphereGeometry(18, 8, 6), new T.MeshBasicMaterial({ color: col('#ff2030').multiplyScalar(2.5), toneMapped: false })); bl.position.set(x, h + 500, z); S.add(bl); } }
  }
  const signs = [['HYPER', '#b06bff', -1800, 500, -5200], ['24H', '#ff3d6e', 4300, 700, -6000], ['LUMEN', '#ffc83d', 1400, 1500, -8200], ['ARC', '#3ff0e0', -3800, 900, -7000]];
  for (const [t, c, x, y, z] of signs.slice(0, 0)) { const p = new T.Mesh(new T.PlaneGeometry(t.length * 140, 220), neonSign(t, c)); p.position.set(x, y, z); S.add(p); }
  // rain
  const N = 1400, rp = new Float32Array(N * 6);
  const rain = new T.LineSegments(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(rp, 3)), new T.LineBasicMaterial({ color: col('#d8dee6'), transparent: true, opacity: 0.22, depthWrite: false }));
  rain.frustumCulled = false; rain.userData.d = Array.from({ length: N }, () => ({ x: rnd(-1200, 1200), y: rnd(0, 1100), z: rnd(-700, 600), v: rnd(22, 34) }));
  S.add(rain); S.userData.rain = rain;
  // lights
  const hemi = new T.HemisphereLight(col('#b4bfcc'), col('#2c2e33'), 1.15); S.add(hemi);
  const moonL = new T.DirectionalLight(col('#e8eef5'), 1.9); moonL.position.set(-600, 1400, 900); moonL.castShadow = true;
  setShadow(moonL); S.add(moonL); S.add(moonL.target); S.userData.key = moonL;
  const front = new T.DirectionalLight(col('#d4dbe4'), 0.9); front.position.set(300, 500, 1600); S.add(front); S.add(front.target); S.userData.front = front;
  const pink = new T.PointLight(col('#ffb070'), 1.6e5, 2600, 2); pink.position.set(-200, 420, -420); S.add(pink);
  const cyan = new T.PointLight(col('#9cc4ff'), 2.2e5, 2600, 2); cyan.position.set(2200, 420, -420); S.add(cyan);
  S.userData.rims = [pink, cyan];
  S.userData.fog = new T.Fog(col('#7f8996'), 2600, 16000);
}
function setShadow(l) {
  l.shadow.mapSize.set(2048, 2048); const c = l.shadow.camera; c.left = -900; c.right = 900; c.top = 700; c.bottom = -200; c.near = 10; c.far = 5000; l.shadow.bias = -0.0004; l.shadow.normalBias = 1.2; l.shadow.radius = 4;
}
function buildForge() {
  const S = stages[1];
  S.add(skyDome('#000004', '#03061a', '#0a1236', 2600));
  // planet with atmosphere
  const ptex = canvasTex(1024, 512, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0b2a5c'); g.addColorStop(0.5, '#2a6fb8'); g.addColorStop(1, '#0b2a5c'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.filter = 'blur(6px)';
    for (let i = 0; i < 160; i++) { c.fillStyle = `rgba(255,255,255,${rnd(0.08, 0.45)})`; c.beginPath(); c.ellipse(rnd(0, w), rnd(0, h), rnd(30, 180), rnd(4, 14), 0, 0, 7); c.fill(); }
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(30,90,60,${rnd(0.3, 0.6)})`; c.beginPath(); c.ellipse(rnd(0, w), rnd(h * 0.2, h * 0.8), rnd(30, 120), rnd(20, 60), rnd(0, 3), 0, 7); c.fill(); }
  });
  const planet = new T.Mesh(new T.SphereGeometry(9000, 96, 64), new T.MeshStandardMaterial({ map: ptex, roughness: 0.9, metalness: 0, emissive: col('#081430'), emissiveIntensity: 0.6, fog: false }));
  planet.position.set(6000, -4200, -34000); planet.rotation.z = 0.35; S.add(planet); S.userData.planet = planet;
  const atm = new T.Mesh(new T.SphereGeometry(9650, 96, 64), new T.ShaderMaterial({
    uniforms: { c: { value: col('#5fb2ff') } }, side: T.BackSide, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false,
    vertexShader: 'varying vec3 n;varying vec3 v;void main(){n=normalize(normalMatrix*normal);vec4 mv=modelViewMatrix*vec4(position,1.);v=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'uniform vec3 c;varying vec3 n;varying vec3 v;void main(){float i=pow(1.-abs(dot(n,v)),3.);gl_FragColor=vec4(c*i*2.2,i);}',
  }));
  atm.position.copy(planet.position); S.add(atm);
  // deck
  const fw = 12000, fd = 4200;
  const mirror = new T.Reflector(new T.PlaneGeometry(fw, fd), { textureWidth: 1024, textureHeight: 512, color: 0x5a6070, clipBias: 0.003 });
  mirror.rotation.x = -Math.PI / 2; mirror.position.set(STAGE_W / 2, -0.5, -fd / 2 + 2600); S.add(mirror);
  const ft = floorTex('deck'); ft.wrapS = ft.wrapT = T.RepeatWrapping; ft.repeat.set(fw / 500, fd / 500);
  const floor = new T.Mesh(new T.PlaneGeometry(fw, fd), new T.MeshStandardMaterial({ map: ft, transparent: true, opacity: 0.86, roughness: 0.32, metalness: 0.7, bumpMap: BRUSHED, bumpScale: 0.1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(STAGE_W / 2, 0, -fd / 2 + 2600); floor.receiveShadow = true; S.add(floor);
  const glowB = (c, k = 2.2) => new T.MeshBasicMaterial({ color: col(c).multiplyScalar(k), toneMapped: false });
  for (const z of [-460, 420]) { const s = new T.Mesh(new T.BoxGeometry(fw, 3, 6), glowB('#4fb7ff')); s.position.set(STAGE_W / 2, 1, z); S.add(s); }
  // hazard edge + rail
  const hz = canvasTex(256, 32, (c) => { c.fillStyle = '#e8b500'; c.fillRect(0, 0, 256, 32); c.fillStyle = '#111'; for (let x = -32; x < 256; x += 32) { c.beginPath(); c.moveTo(x, 32); c.lineTo(x + 16, 0); c.lineTo(x + 32, 0); c.lineTo(x + 16, 32); c.closePath(); c.fill(); } });
  hz.wrapS = T.RepeatWrapping; hz.repeat.set(fw / 200, 1);
  const edge = mesh(new T.BoxGeometry(fw, 24, 30), new T.MeshStandardMaterial({ map: hz, roughness: 0.5, metalness: 0.3 })); edge.position.set(STAGE_W / 2, 12, -500); S.add(edge);
  const railM = new T.MeshStandardMaterial({ color: col('#8a96aa'), roughness: 0.25, metalness: 0.9 });
  const rail = mesh(new T.BoxGeometry(fw, 6, 6), railM); rail.position.set(STAGE_W / 2, 120, -510); S.add(rail);
  for (let x = -4000; x < 6000; x += 200) { const p = mesh(new T.BoxGeometry(6, 100, 6), railM); p.position.set(x, 70, -510); S.add(p); }
  // station structure: pylons, trusses, a distant ring
  const hullM = new T.MeshStandardMaterial({ color: col('#3a4456'), roughness: 0.4, metalness: 0.8, bumpMap: BRUSHED, bumpScale: 0.2 });
  for (const x of [-700, 900, 2700]) {
    const py = mesh(new T.BoxGeometry(140, 1600, 140), hullM); py.position.set(x, 500, -1500); S.add(py);
    for (let y = 0; y < 1500; y += 220) { const l = new T.Mesh(new T.BoxGeometry(146, 6, 146), glowB('#4fb7ff', 2.5)); l.position.set(x, y, -1500); S.add(l); }
  }
  for (const y of [1250, 1320]) { const tr = mesh(new T.BoxGeometry(6000, 26, 26), hullM); tr.position.set(1000, y, -1500); S.add(tr); }
  for (let x = -2000; x < 4000; x += 140) { const d = mesh(new T.BoxGeometry(10, 100, 10), hullM); d.position.set(x, 1285, -1500); d.rotation.z = (x / 140) % 2 ? 0.7 : -0.7; S.add(d); }
  const ring = new T.Mesh(new T.TorusGeometry(2600, 160, 16, 96), new T.MeshStandardMaterial({ color: col('#2a3346'), roughness: 0.5, metalness: 0.8, emissive: col('#ffffff'), emissiveMap: (() => { const t = windowTex(false); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(60, 2); return t; })(), emissiveIntensity: 1.2 }));
  ring.position.set(-3500, 2600, -14000); ring.rotation.set(1.2, 0.3, 0); S.add(ring); S.userData.ring = ring;
  // modules in the distance
  const win = windowTex(false);
  for (let i = 0; i < 26; i++) {
    const w = rnd(300, 900), h = rnd(160, 500), d = rnd(300, 800), x = rnd(-7000, 9000), z = rnd(-6000, -14000);
    const t = win.clone(); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(Math.max(1, Math.round(w / 300)), Math.max(1, Math.round(h / 520))); t.needsUpdate = true;
    const b = new T.Mesh(BOX, new T.MeshStandardMaterial({ color: col('#1c2433'), roughness: 0.5, metalness: 0.7, emissive: col('#ffffff'), emissiveMap: t, emissiveIntensity: 0.9 }));
    b.scale.set(w, h, d); b.position.set(x, rnd(-1600, 600), z); S.add(b);
  }
  // lights
  const hemi = new T.HemisphereLight(col('#7aa8ff'), col('#1a1a22'), 0.8); S.add(hemi);
  const sun = new T.DirectionalLight(col('#fff1dc'), 2.2); sun.position.set(900, 1500, 1200); sun.castShadow = true; setShadow(sun); S.add(sun); S.add(sun.target); S.userData.key = sun;
  const front = new T.DirectionalLight(col('#cfe3ff'), 0.6); front.position.set(-300, 400, 1600); S.add(front); S.add(front.target); S.userData.front = front;
  const rimA = new T.PointLight(col('#4fb7ff'), 6e5, 2800, 2); rimA.position.set(-300, 450, -450); S.add(rimA);
  const rimB = new T.PointLight(col('#ff9a3d'), 3.2e5, 2600, 2); rimB.position.set(2300, 380, -450); S.add(rimB);
  S.userData.rims = [rimA, rimB];
  S.userData.fog = new T.Fog(col('#050a1c'), 4000, 30000);
}
buildRoof(); buildForge();

// props (the throwable fuel tank and the plasma coil)
const props = {
  tank: (() => {
    const g = new T.Group();
    const t = canvasTex(256, 128, (c) => { c.fillStyle = '#2a1d36'; c.fillRect(0, 0, 256, 128); c.fillStyle = '#ff3d6e'; c.fillRect(0, 34, 256, 16); c.fillStyle = '#ffcc33'; c.font = '700 40px Impact'; c.textAlign = 'center'; c.fillText('FUEL', 64, 100); c.fillText('FUEL', 192, 100); });
    const b = mesh(new T.CylinderGeometry(26, 26, 70, 28), new T.MeshPhysicalMaterial({ map: t, roughness: 0.35, metalness: 0.5, clearcoat: 0.6 })); b.position.y = 35; g.add(b);
    for (const y of [3, 67]) { const r = mesh(new T.TorusGeometry(26, 2.5, 8, 28), new T.MeshStandardMaterial({ color: col('#555'), metalness: 0.9, roughness: 0.3 })); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
    return g;
  })(),
  coil: (() => {
    const g = new T.Group();
    const b = mesh(new T.CylinderGeometry(22, 26, 78, 24), new T.MeshStandardMaterial({ color: col('#1e2638'), metalness: 0.8, roughness: 0.3 })); b.position.y = 39; g.add(b);
    const c = new T.Mesh(new T.TorusKnotGeometry(14, 2.4, 80, 8, 2, 5), new T.MeshBasicMaterial({ color: col('#ff8228').multiplyScalar(2.5), toneMapped: false })); c.position.y = 42; c.scale.y = 1.8; g.add(c); g.userData.c = c;
    const l = new T.PointLight(col('#ff8228'), 4e4, 400, 2); l.position.y = 50; g.add(l);
    return g;
  })(),
};
for (const k in props) { props[k].visible = false; scene.add(props[k]); }

// backdrop veil for supers (darkness, sky flash) between the arena and the fighters
const veil = new T.Mesh(new T.PlaneGeometry(30000, 20000), new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthWrite: false, fog: false }));
veil.position.z = -200; veil.renderOrder = 1; scene.add(veil);

// ------------------------------------------------------------------ per-frame
const heroes = new Map();
function heroFor(f, key = f) {
  let h = heroes.get(key);
  if (!h || h.id !== f.id || h.beast !== !!f.beast) { if (h) { scene.remove(h.g); h.dispose(); } h = new Hero(f); heroes.set(key, h); scene.add(h.g); }
  return h;
}
function placeCamera(cx, cy, z, shakeX = 0, shakeY = 0) {
  const D = (H / 2) / Math.tan(T.MathUtils.degToRad(cam.fov / 2)) / z;
  const yc = -cy + (0.33 * H) / z;
  cam.position.set(cx + shakeX / z, yc - shakeY / z, D); cam.lookAt(cx + shakeX / z, yc - shakeY / z, 0);
}
function useStage(i) {
  stages.forEach((s, k) => { s.visible = k === i; });
  scene.fog = stages[i].userData.fog;
}
function stageTick(i, cx) {
  const S = stages[i];
  for (const L of [S.userData.key, S.userData.front]) { L.target.position.set(cx, 120, 0); }
  S.userData.key.position.set(cx + (i ? 900 : -600), i ? 1500 : 1400, i ? 1200 : 900);
  S.userData.front.position.set(cx + 300, 500, 1600);
  if (i === 0) {
    S.userData.blink.visible = (G.tick % 90) < 45;
    const r = S.userData.rain, p = r.geometry.attributes.position.array;
    r.userData.d.forEach((d, k) => { d.y -= d.v; if (d.y < 0) { d.y = 1100; d.x = rnd(-1200, 1200); } const x = cx + d.x; p.set([x, d.y, d.z, x - 3, d.y + 30, d.z], k * 6); });
    r.geometry.attributes.position.needsUpdate = true;
  } else {
    S.userData.planet.rotation.y += 0.00025; S.userData.ring.rotation.z += 0.0006;
  }
}
// ---- hit impacts: a flash of real light plus forked energy bolts at the contact point
const impactLights = [0, 1, 2].map(() => { const l = new T.PointLight(0xffffff, 0, 1100, 2); scene.add(l); return l; });
let ilNext = 0;
const bolts = [], seenFx = new WeakSet();
const GLOW_TEX = canvasTex(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); });
function boltMesh(x, y, color, size) {
  const pos = [], idx = [];
  const branch = (x0, y0, ang, len, w, depth) => {
    let px = x0, py = y0; const n = 6;
    for (let i = 1; i <= n; i++) {
      const t = i / n, a = ang + (Math.random() - 0.5) * 1.1, step = len / n;
      const nx = px + Math.cos(a) * step, ny = py + Math.sin(a) * step, ww = w * (1 - t * 0.8);
      const ox = -Math.sin(a) * ww, oy = Math.cos(a) * ww, b = pos.length / 3;
      pos.push(px + ox, py + oy, 0, px - ox, py - oy, 0, nx + ox * 0.7, ny + oy * 0.7, 0, nx - ox * 0.7, ny - oy * 0.7, 0);
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      if (depth < 1 && Math.random() < 0.35) branch(nx, ny, a + (Math.random() - 0.5) * 1.6, len * 0.45, ww * 0.7, depth + 1);
      px = nx; py = ny;
    }
  };
  const k = 5 + Math.floor(Math.random() * 3);
  for (let i = 0; i < k; i++) branch(0, 0, (i / k) * Math.PI * 2 + Math.random() * 0.6, size * (0.6 + Math.random() * 0.7), 3.2, 0);
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const m = new T.Mesh(g, new T.MeshBasicMaterial({ color: col(color).lerp(col('#ffffff'), 0.45).multiplyScalar(3), toneMapped: false, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false }));
  m.position.set(x, y, 70); m.frustumCulled = false; scene.add(m);
  const core = new T.Mesh(new T.PlaneGeometry(size * 0.7, size * 0.7), new T.MeshBasicMaterial({ map: GLOW_TEX, color: col(color).lerp(col('#ffffff'), 0.6).multiplyScalar(2.5), toneMapped: false, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
  core.position.set(x, y, 72); scene.add(core);
  bolts.push({ m, core, t: 0, life: 10 });
}
function impacts() {
  let hit = null, n = 0;
  for (const e of G.fx) {
    if (seenFx.has(e)) continue; seenFx.add(e);
    if (e.k === 'spark') { n++; if (!hit) hit = e; }
    else if (e.k === 'blast' || e.k === 'shock') { hit = e; n += 10; }
  }
  if (hit && n >= 6) {
    const x = hit.x, y = GROUND - hit.y, c = hit.col || '#ffffff', big = n >= 12 || hit.k !== 'spark';
    const L = impactLights[ilNext++ % 3]; L.color.set(c).lerp(col('#ffffff'), 0.3); L.position.set(x, y, 160); L.intensity = big ? 9e5 : 5e5;
    boltMesh(x, y, c, big ? 120 : 75);
  }
  for (const L of impactLights) L.intensity *= 0.72;
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i]; b.t++; const k = 1 - b.t / b.life;
    b.m.material.opacity = k; b.core.material.opacity = k * k; b.core.scale.setScalar(1 + b.t * 0.12); b.m.scale.setScalar(1 + b.t * 0.05);
    if (b.t % 3 === 0) b.m.rotation.z += (Math.random() - 0.5) * 0.4;
    if (b.t >= b.life) { scene.remove(b.m); scene.remove(b.core); b.m.geometry.dispose(); b.m.material.dispose(); b.core.geometry.dispose(); b.core.material.dispose(); bolts.splice(i, 1); }
  }
}
const TITLE_POSES = ['power', 'win', 'intro', 'power', 'win', 'power', 'intro'];
let titleF = null;
function render() {
  const fighting = G.F.length > 0;
  for (const k in props) props[k].visible = false;
  for (const h of heroes.values()) h.g.visible = false;
  if (fighting) {
    useStage(G.stage);
    const sx = (Math.random() - 0.5) * G.shake * 2, sy = (Math.random() - 0.5) * G.shake * 2;
    placeCamera(G.cam.x, G.cam.y, G.cam.z, sx, sy);
    stageTick(G.stage, G.cam.x);
    for (const f of G.F) { const h = heroFor(f); h.g.visible = true; h.update(f, f.pose); }
    impacts();
    const p = G.prop;
    if (p && p.alive) { const m = props[p.kind]; m.visible = true; m.position.set(p.x, GROUND - p.y, 0); if (m.userData.c) m.userData.c.rotation.y = G.tick * 0.08; }
    const S = G.sup;
    if (S && S.dark) { veil.material.color.set(0x000000); veil.material.opacity = Math.min(0.92, S.dark); }
    else if (S && S.sky) { veil.material.color.set(0x78beff); veil.material.opacity = 0.55 * S.sky; }
    else veil.material.opacity = 0;
    veil.position.x = G.cam.x;
  } else {
    // title: the whole roster on the rooftop
    useStage(G.stage);
    if (!titleF) titleF = A.ROSTER.map((d, i) => { const f = A.mkFighter(0, i); f.grounded = true; f.face = i <= 3 ? 1 : -1; return f; });
    const z = 0.8, cx = STAGE_W / 2;
    placeCamera(cx + Math.sin(G.tick * 0.002) * 60, 20, z);
    stageTick(G.stage, cx);
    const xs = [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92];
    titleF.forEach((f, i) => {
      const h = heroFor(f, 'title' + i); h.g.visible = true;
      f.x = cx + (xs[i] - 0.5) * (W / z) * 0.92; f.y = GROUND + 40; f.flashT = 0; f.meter = 0;
      const pose = A.mix(A.POSE[TITLE_POSES[i]], A.POSE.idle, 0.15 + (Math.sin(G.tick * 0.04 + i) + 1) * 0.08);
      h.update(f, pose);
    });
    veil.material.opacity = 0;
  }
  composer.render();
}

// ------------------------------------------------------------------ portraits (select cards, VS screen)
const PR = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
PR.outputColorSpace = T.SRGBColorSpace; PR.toneMapping = T.ACESFilmicToneMapping; PR.toneMappingExposure = 1.1;
const pscene = new T.Scene(); pscene.environment = new T.PMREMGenerator(PR).fromScene(new T.RoomEnvironment(), 0.04).texture; pscene.environmentIntensity = 0.45;
pscene.add(new T.HemisphereLight(col('#9a9ac0'), col('#14101e'), 0.9));
const pkey = new T.DirectionalLight(col('#ffffff'), 2.6); pkey.position.set(400, 600, 900); pscene.add(pkey);
const prim1 = new T.DirectionalLight(col('#ff4d8d'), 3.2); prim1.position.set(-700, 300, -500); pscene.add(prim1);
const prim2 = new T.DirectionalLight(col('#3ff0e0'), 2.6); prim2.position.set(700, 200, -500); pscene.add(prim2);
const pcam = new T.PerspectiveCamera(24, 3 / 4, 10, 10000);
const pcache = {};
function portrait(i, w, h, poseName = 'idle', face = 1, head = false) {
  const key = i + ':' + w + ':' + h + ':' + poseName + ':' + face + ':' + head;
  if (pcache[key]) return pcache[key];
  const f = A.mkFighter(0, i); f.grounded = true; f.face = face; f.flashT = 0; f.meter = 0;
  const hero = new Hero(f); hero.portrait = true; pscene.add(hero.g);
  const pose = A.POSE[poseName] || A.POSE.idle;
  hero.update(f, pose, 0, GROUND);
  prim1.color.set(A.ROSTER[i].c.glow);
  hero.g.updateMatrixWorld(true); if (hero.body && hero.body.skeleton) hero.body.skeleton.update();
  pcam.aspect = w / h; pcam.updateProjectionMatrix();
  if (head && hero.human) {
    const hp = hero.bones[1].getWorldPosition(V()).add(V(0, (hero.J.headTop.y - hero.J.neck.y) * 0.5, 0)), r = (hero.J.headTop.y - hero.J.neck.y) * 0.95;
    const d = r / Math.tan(T.MathUtils.degToRad(pcam.fov / 2));
    pcam.position.set(hp.x + d * 0.35 * face, hp.y + r * 0.1, d); pcam.lookAt(hp.x, hp.y - r * 0.08, hp.z);
    PR.setSize(w, h, false); PR.setClearColor(0x000000, 0); PR.render(pscene, pcam);
    const out = document.createElement('canvas'); out.width = w; out.height = h; out.getContext('2d').drawImage(PR.domElement, 0, 0);
    pscene.remove(hero.g); hero.dispose();
    return (pcache[key] = out);
  }
  const box = new T.Box3().setFromObject(hero.g), c = box.getCenter(V()), sz = box.getSize(V());
  const fit = Math.max(sz.y, sz.x / pcam.aspect) * 0.55 / Math.tan(T.MathUtils.degToRad(pcam.fov / 2));
  pcam.position.set(c.x + 40 * face, c.y + sz.y * 0.05, fit); pcam.lookAt(c.x, c.y, 0);
  PR.setSize(w, h, false); PR.setClearColor(0x000000, 0); PR.render(pscene, pcam);
  const out = document.createElement('canvas'); out.width = w; out.height = h; out.getContext('2d').drawImage(PR.domElement, 0, 0);
  pscene.remove(hero.g); hero.dispose();
  return (pcache[key] = out);
}

window.PC3D = { ok: true, render, portrait };
document.getElementById('wrap').classList.add('gl');
if (A.onReady) A.onReady();
}
