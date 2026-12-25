// Paragon Clash: 3D renderer. Real lit models, shadows, a wet mirror floor and bloom, drawn under the game's
// 2D overlay (HUD, hit sparks, text). The fight engine is unchanged: it hands each fighter's skeleton to this
// module every frame. Loads only its own files.
import * as T from './three-bundle.js';
import { createPipeline, makeEnvScene, costumeShaderPatch } from './modules/pipeline.js';
import { createVFX } from './modules/vfx3d.js';
import * as Anim from './modules/anim3d.js';
import * as Clips from './modules/clips3d.js'; // [anim2] baked mocap + hand-keyed clips, time-warped to the engine
import { loadOutfits, buildOutfit, skinMaterial, addRim, RIM } from './modules/outfits.js'; // [outfits] modelled clothing and armour
import { loadGear, attachGear, rockVariants } from './modules/gear3d.js'; // [gear] modelled helmets, mask, ears, hair cards, stones
import { build as buildForgeArena } from './modules/arena-forge.js';
import * as Rig from './modules/rig38.js'; // [rig38] 38-bone fighter skeleton
Rig.init(T);
const RIG38 = !/[?&]rig=12\b/.test(location.search); // [rig38] ?rig=12 keeps the original 12-bone skin for comparison
import { build as buildNeonArena } from './modules/arena-neon.js';
import { build as buildRoofArena } from './modules/arena-roof.js';

const A = window.__pcAPI;
const { G, W, H, GROUND, STAGE_W } = A;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const UP = V(0, 1, 0), ZAX = V(0, 0, 1);
const col = (c) => new T.Color(c);
// hit flash on the body: short and fading, gentler in supers, so the hit fighter never turns into a white cut-out
const flashAt = new WeakMap();
const hitFlash = (f) => {
  const p = flashAt.get(f); if (!p || f.flashT > p.ft) flashAt.set(f, { ft: f.flashT, t: G.tick }); else p.ft = f.flashT;
  if (f.flashT <= 0) return 0;
  const age = G.tick - flashAt.get(f).t; // decays in game ticks, so a long hit-stop does not hold the body white
  return (G.sup ? 0.09 : 0.16) * Math.exp(-age / 2.5);
};

// ------------------------------------------------------------------ renderer, camera, post-processing
const canvas = document.getElementById('g');
let R;
try {
  R = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); // [PIPELINE] AA comes from the MSAA composer target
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
    for (const [k, v] of Object.entries(meta.variants)) J[k] = { pos: new Float32Array(bin, v.pos, n * 3), joints: Object.fromEntries(Object.entries(v.joints).map(([a, b]) => [a, V(...b)])), sole: v.min[1],
      open: v.open ? { idx: new Uint16Array(bin, v.open.idx, v.open.count), d: new Float32Array(bin, v.open.delta, v.open.count * 3) } : null, rig: v.rig || null };
    return { n, tris: meta.tris, index: (meta.index_type === 'u16' ? new Uint16Array(bin, meta.index, meta.tris * 3) : new Uint32Array(bin, meta.index, meta.tris * 3)),
      si: new Uint8Array(bin, meta.skinIndex, n * 4), sw: new Uint8Array(bin, meta.skinWeight, n * 4), part: new Uint8Array(bin, meta.part, n), v: J,
      rig: meta.rig && meta.skinIndex38 != null ? { ...meta.rig, si: new Uint8Array(bin, meta.skinIndex38, n * 4), sw: new Uint8Array(bin, meta.skinWeight38, n * 4) } : null };
  } catch (e) { console.warn('Paragon Clash: body meshes unavailable, using built-in shapes', e); return null; }
})() : null;
// [outfits] modelled clothing/armour per hero (falls back to the painted costume when a hero has none)
const OUTFITS = BODY ? await loadOutfits(T, import.meta.url) : {};
// [gear] modelled head gear and Graven's stones (assets/heroes-gear/*.glb); absent files keep the painted heads
const GEAR = BODY ? await loadGear(T) : {};
if (R) init();

function init() {
// [PIPELINE] renderer settings, environment, composer, quality and context loss live in modules/pipeline.js
const scene = new T.Scene();
const cam = new T.PerspectiveCamera(26, W / H, 8, 70000);
const pipe = createPipeline({ T, R, scene, cam, A, col, V, canvas, onLost: () => fallback2D('context lost') });
function fallback2D(why) {
  if (window.PC3D) window.PC3D.ok = false;
  document.getElementById('wrap').classList.remove('gl');
  canvas.style.visibility = 'hidden';
  console.warn('Paragon Clash: 3D renderer disabled (' + why + '), using the 2D renderer');
}

function fit() {
  const r = canvas.getBoundingClientRect();
  if (!r.width) return;
  pipe.resize(r.width, r.height);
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
// [gear] cape lining: darker than the cape, nudged toward the hero's accent so it reads against the outer cloth
function capeLining(D, m) {
  const c = col(D.cape || D.accent).lerp(col(D.accent), 0.1).multiplyScalar(0.6);
  const l = m.cape.clone(); l.color = c; l.side = T.DoubleSide; l.sheenColor = c.clone().lerp(col('#ffffff'), 0.2).multiplyScalar(0.5); l.roughness = 0.85;
  m.mats.push(l); return l;
}
function heroMats(f, human = false) {
  const D = A.palette(f), id = f.id, armor = !!D.armor;
  const mats = [];
  const M = (o) => { const m = new T.MeshPhysicalMaterial(o); mats.push(m); return m; };
  const fabric = (c, o = {}) => M(Object.assign({ color: col(c), roughness: 0.72, metalness: 0.02, specularIntensity: 0.6, bumpMap: FABRIC, bumpScale: 0.5, sheen: 0.6, sheenRoughness: 0.5, sheenColor: col(c).lerp(col('#ffffff'), 0.3).multiplyScalar(0.6) }, o)); // [PIPELINE]
  const metal = (c, o = {}) => M(Object.assign({ color: col(c), roughness: 0.4, metalness: 0.75, clearcoat: 0.15, clearcoatRoughness: 0.35, bumpMap: BRUSHED, bumpScale: 0.15 }, o)); // [PIPELINE]
  const vinyl = (c) => M({ color: col(c), roughness: 0.34, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.16, sheen: 0.3, sheenRoughness: 0.4, sheenColor: col(c).multiplyScalar(0.5) }); // [PIPELINE] inflatable, but not wet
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
  out.skin = M({ color: col(D.skin || '#c99a7a'), roughness: 0.56, metalness: 0, specularIntensity: 0.8, sheen: 1, sheenRoughness: 0.65, sheenColor: col('#6b3324') }); // [PIPELINE]
  out.hair = M({ color: col(D.hair || '#222'), roughness: 0.5, metalness: 0.05, sheen: 1, sheenColor: col(D.hair || '#222').lerp(col('#ffffff'), 0.5) });
  out.belt = (armor || id === 'aerion') ? metal(D.belt, { roughness: 0.28 }) : fabric(D.belt, { roughness: 0.4 });
  out.cape = M({ color: col(D.cape || D.accent), roughness: 0.78, metalness: 0, specularIntensity: 0.5, sheen: 1, sheenRoughness: 0.5, sheenColor: col(D.cape || D.accent).lerp(col('#ffffff'), 0.35).multiplyScalar(0.55), side: T.DoubleSide, bumpMap: FABRIC, bumpScale: 0.4 }); // [PIPELINE]
  out.white = M({ color: col('#f2eee8'), roughness: 0.42, clearcoat: 0.25 }); // [PIPELINE]
  out.blade = metal('#d9dee8', { roughness: 0.15, metalness: 1, clearcoat: 1 });
  out.rock = M({ color: col('#4a5a3a'), roughness: 0.9, metalness: 0, emissive: col('#1d3a08'), emissiveIntensity: 0.6, flatShading: true });
  out.glow = new T.MeshBasicMaterial({ color: col(D.accent).multiplyScalar(2.2), toneMapped: false });
  out.glowSoft = new T.MeshBasicMaterial({ color: col(D.accent).multiplyScalar(1.4), toneMapped: false, transparent: true, opacity: 0.85 });
  out.black = M({ color: col('#05060a'), roughness: 0.3 });
  out.torso = human ? null : torsoMaterial(f, D, out);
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
const BODY_OF = { warden: 'hero', volt: 'hero', flux: 'youth', aerion: 'hero', kitsune: 'female', graven: 'brute', flailo: 'hero' };
const GLSL_COMMON = `
uniform vec3 uC[10]; uniform float uRg[10]; uniform float uMt[10];
uniform vec3 uSh, uEl, uWr, uHp, uKn, uAn, uEye, uHC; uniform float uCh, uK, uFlash, uGlow, uTime;
varying vec3 vR; flat varying float vPart; varying vec4 vPW; varying float vLg;
uniform vec4 uHair; uniform vec3 uNk; uniform float uGearHead;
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
  else if (ARM) { z = GLOVE ? 9 : 0; if (pt == 5) SEAM(tF - .52, .03); if (pt == 10 || tU < .2) { float yk = uCh + .55 - abs(p.z) * .45; z = p.y > yk ? 9 : 0; SEAM(p.y - yk, .025); } }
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
    uNk: { value: J.neck },
    uHair: { value: new T.Vector4(0, J.headBase.y - 0.15, 0, id === 'aerion' || id === 'flux' ? 1 : 0) },
    uGearHead: { value: opts.gearHead ? 1 : 0 }, // [gear] a modelled helmet/mask covers the head: paint it as the dark under-layer
  };
  const m = new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.25, sheen: 1, sheenRoughness: 0.45, sheenColor: col('#ffffff') }); // [PIPELINE] per-zone values set in costumeShaderPatch
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float part;\nuniform float uK;\nvarying vec3 vR; flat varying float vPart; varying vec4 vPW; varying float vLg;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = position / uK; vPart = part; int ip = int(part + .5); vPW = vec4(ip == 3, ip == 2, ip == 10, ip >= 4 && ip <= 6); vLg = float(ip >= 7 && ip <= 9);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_COMMON)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 p = vec3(vR.x, vR.y, abs(vR.z)); vec3 hp = p - uHC;
  int pt = int(vPart + .5); int z = 0; float S = 0., Hh = 0.; vec3 E = vec3(0.);
  // body-part regions from interpolated weights, so borders run smoothly through triangles instead of along mesh edges
  if (pt < 12) {
    float wT = 1. - vPW.x - vPW.y - vPW.z - vPW.w - vLg, mx = max(max(max(vPW.x, vPW.y), max(vPW.z, vPW.w)), max(vLg, wT));
    int c0 = pt == 3 ? 0 : pt == 2 ? 1 : pt == 10 ? 2 : (pt >= 4 && pt <= 6) ? 3 : (pt >= 7 && pt <= 9) ? 4 : 5;
    int c1 = mx == vPW.x ? 0 : mx == vPW.y ? 1 : mx == vPW.z ? 2 : mx == vPW.w ? 3 : mx == vLg ? 4 : 5;
    if (c1 != c0) pt = c1 == 0 ? 3 : c1 == 1 ? 2 : c1 == 2 ? 10 : c1 == 3 ? 4 : c1 == 4 ? 7 : (p.y < uHp.y + .6 ? 11 : 1);
    if (pt == 4 || pt == 5) pt = sg(p, uSh, uEl) > 1. ? 5 : 4;
    if (pt == 7 || pt == 8) pt = p.y > uKn.y ? 7 : 8;
    // neckline as a smooth slanted cut (lower at the throat, higher at the nape)
    if (pt == 0 || pt == 1 || pt == 2 || pt == 11) { bool nk = p.y > uNk.y - .05 - .3 * (p.x - uNk.x) && p.z < .75; pt = nk ? 2 : (pt == 2 ? 1 : pt); }
  }
  bool HEAD = pt == 3, NECK = pt == 2, ARM = pt == 4 || pt == 5 || pt == 6 || pt == 10, LEG = pt == 7 || pt == 8 || pt == 9, TOR = pt == 0 || pt == 1 || pt == 11;
  float tU = sg(p, uSh, uEl), tF = sg(p, uEl, uWr);
  bool GLOVE = pt == 6 || (pt == 5 && tF > .52);
  bool BOOT = LEG && p.y < uKn.y - (uKn.y - uAn.y) * .42;
  bool BELT = TOR && p.y > uHp.y + .62 && p.y < uHp.y + 1.08;
  if (pt >= 12) {
    z = pt == 12 ? 8 : (pt == 13 || pt == 20) ? 1 : pt == 14 ? 0 : (pt == 15 || pt == 21) ? 2 : pt == 16 ? 3 : pt == 17 ? 9 : pt == 18 ? 2 : pt == 22 ? 6 : pt == 23 ? 5 : 9;
    if (pt == 20 || pt == 21) { SEAM(fract(p.y * 2.4) - .5, .035); }
    if (pt == 13 || pt == 20 || pt == 21 || pt == 22) Hh += (vn(p * 9.) - .5) * .012;
    if (pt == 12) { float st = vn(vec3(p.x * 3., p.y * 3., p.z * 26.)); Hh += st * .05; diffuseColor.rgb = vec3(.7 + .5 * st); }
    if (pt == 17) E += vec3(.08);
  } else {
    ${COSTUME[id] || ''}
    if (HEAD && uGearHead > .5) { z = 2; S = 0.; E = vec3(0.); Hh = 0.; }
  }
  vec3 tc = vec3(1.);
  if (HEAD && uHair.w > 0.) { float hy = p.y - uEye.y;
    if ((hy > .32 && hp.x < .55 + (hy - .32) * .3) || (hp.x < -.15 && p.y > uHair.y) || (p.z > .62 && hy > -.05 && hp.x < .1)) {
      z = 8; Hh += vn(vec3(p.x * 3., p.y * 3., p.z * 26.)) * .04; tc = vec3(.75 + .4 * vn(vec3(p.x * 4., p.y * 4., p.z * 30.))); } }
  if (HEAD && z == 4 && hp.x > .2) {
    if (abs(p.y - uEye.y - .21) < .045 && p.z > .07 && p.z < .44 && hp.x > .3) z = 8;
    float es = length(vec2(p.z - uEye.z, (p.y - uEye.y) * 1.2)); tc *= mix(.8, 1., smoothstep(.11, .26, es));
  }
  vec3 base = uC[z]; float rough = uRg[z], metal = uMt[z];
  if (z == 3) E += uC[3] * uGlow;
  // fine fabric weave where the pixel density allows it, groove for seams
  float fw = fwidth(p.y); float fade = 1. - smoothstep(.0015, .004, fw);
  bool fabric = rough > .45 && z != 4 && z != 8;
  if (fabric) Hh += fade * .005 * (sin(p.y * 160.) * sin((p.x + p.z) * 160.));
  if (z == 4) Hh += fade * .0025 * (vn(p * 14.) - .5);
  Hh -= S * .05 * (1. - smoothstep(.012, .035, fw)); // groove bump only where it is resolvable (avoids sparkling seams at distance)
  diffuseColor.rgb = (pt == 12 ? diffuseColor.rgb : vec3(1.)) * base * tc * (1. - .45 * S);
  `)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp(rough + S * .15, .05, 1.);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition); float hx = dFdx(Hh * uK), hy = dFdy(Hh * uK);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx); float det = dot(dpx, r1) * faceDirection;
    vec3 grad = sign(det) * (hx * r1 + hy * r2); normal = normalize(abs(det) * normal - grad); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance = E + vec3(uFlash);');
    costumeShaderPatch(sh); // [PIPELINE] fabric/armour/skin response + baked body occlusion
  };
  m.customProgramCacheKey = () => 'costume-' + id;
  return m;
}
const ZONE_ROUGH = { // [PIPELINE] retuned: matte fabric (sheen), satin armour (metal > .3), soft skin; nothing reads as wet plastic
  //          suit plate dark glow skin belt glove boot hair mask
  warden:  [[.74, .44, .66, .3, .52, .36, .62, .5, .55, .42], [0, .6, .05, 0, 0, .85, 0, .05, 0, 0]],
  volt:    [[.4, .38, .5, .3, .52, .34, .42, .44, .55, .36], [.72, .42, .62, 0, 0, .75, .4, .62, 0, 0]],
  flux:    [[.82, .66, .78, .3, .56, .7, .7, .62, .6, .46], [0, 0, 0, 0, 0, 0, 0, 0, .05, 0]],
  aerion:  [[.68, .56, .62, .3, .5, .32, .56, .5, .5, .44], [0, 0, 0, 0, 0, .9, 0, 0, .05, 0]],
  kitsune: [[.72, .5, .66, .3, .5, .58, .6, .56, .55, .34], [0, .12, 0, 0, 0, 0, 0, 0, 0, 0]],
  graven:  [[.56, .46, .6, .3, .52, .4, .52, .5, .55, .4], [.58, .72, .5, 0, 0, .8, .6, .6, 0, 0]],
  beast:   [[.72, .8, .7, .3, .55, .6, .7, .7, .55, .5], [0, .1, 0, 0, 0, 0, 0, 0, 0, 0]],
  flailo:  [[.3, .3, .35, .3, .3, .3, .3, .3, .4, .3], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], // [outfits] glossy vinyl
};

// accessory geometry for one hero, in rest-pose body space (already scaled by k).
// Shells are fitted to the body surface and keep the body's skin weights, so armour bends with the body.
// Every entry comes back with skinIndex, skinWeight and part attributes set.
function heroGear(id, J, k, body, skip = null) {
  const out = [];
  const tag = (g, si, sw, part) => {
    for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
    if (!g.index) { const n = g.attributes.position.count; g.setIndex([...Array(n).keys()]); }
    const n = g.attributes.position.count;
    g.setAttribute('skinIndex', new T.BufferAttribute(si || new Uint8Array(n * 4), 4));
    g.setAttribute('skinWeight', new T.BufferAttribute(sw || new Uint8Array(n * 4), 4, true));
    g.setAttribute('part', new T.BufferAttribute(new Uint8Array(n).fill(part), 1));
    if (!g.attributes.normal) g.computeVertexNormals();
    out.push(g);
    return g;
  };
  const rigid = (g, bone, part) => {
    const n = g.attributes.position.count, si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 255; }
    return tag(g, si, sw, part);
  };
  // place geometry given in body units (MakeHuman units) at p with an Euler rotation; result is in scaled space
  const at = (g, p, s = [1, 1, 1], rot = [0, 0, 0]) => { const o = new T.Object3D(); o.position.copy(p).multiplyScalar(k); o.scale.set(s[0] * k, s[1] * k, s[2] * k); o.rotation.set(...rot); o.updateMatrix(); return g.clone().applyMatrix4(o.matrix); };
  const atQ = (g, p, q, s = 1) => { const m = new T.Matrix4().compose(p.clone().multiplyScalar(k), q, V(s * k, s * k, s * k)); return g.clone().applyMatrix4(m); };
  const segT = (x, y, z, a, b) => { const ax = b.x - a.x, ay = b.y - a.y, az = Math.abs(b.z) - Math.abs(a.z); return ((x - a.x) * ax + (y - a.y) * ay + (z - Math.abs(a.z)) * az) / (ax * ax + ay * ay + az * az); };
  const P = BODY.part, n = BODY.n, I = BODY.index, pos = body.pos, nrm = body.nrm;
  // shell: select body vertices, push them out along the normal, close the open edge with a rim down to the body
  // shell: raise a region of the body along its normals. The thickness eases to zero over `soft` body units at
  // the region's edge, so armour swells out of the suit instead of ending in a cut edge. With part=null the shell
  // keeps the body's own part ids and the costume shader colours it exactly like the suit underneath.
  const shell = (sel, thick, part = null, soft = 0.22) => {
    const map = new Int32Array(n).fill(-1), src = [];
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3] / k, y = pos[i * 3 + 1] / k, zr = pos[i * 3 + 2] / k, z = Math.abs(zr);
      if (sel(x, y, z, P[i], zr)) { map[i] = src.length; src.push(i); }
    }
    const idx = [], nb = src.map(() => []);
    for (let f = 0; f < BODY.tris; f++) {
      const A3 = [I[f * 3], I[f * 3 + 1], I[f * 3 + 2]], m3 = A3.map(i => map[i]);
      const inC = m3.filter(v => v >= 0).length;
      if (inC === 3) idx.push(...m3);
      for (let e = 0; e < 3; e++) { const u = m3[e], v = m3[(e + 1) % 3]; if (u >= 0) nb[u].push(v >= 0 ? v : -1); if (v >= 0) nb[v].push(u >= 0 ? u : -1); }
    }
    if (!idx.length) return;
    // distance (body units) to the region edge, relaxed along mesh edges
    const L = (u, v) => { const a = src[u] * 3, b = src[v] * 3; return Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]) / k; };
    const dist = new Float32Array(src.length).fill(1e9);
    src.forEach((_, u) => { if (nb[u].includes(-1)) dist[u] = 0; });
    for (let it = 0; it < 40; it++) { let ch = false; for (let u = 0; u < src.length; u++) for (const v of nb[u]) if (v >= 0 && dist[v] + L(u, v) < dist[u] - 1e-6) { dist[u] = dist[v] + L(u, v); ch = true; } if (!ch) break; }
    const p = new Float32Array(src.length * 3), si = new Uint8Array(src.length * 4), sw = new Uint8Array(src.length * 4), pa = new Uint8Array(src.length);
    src.forEach((i, j) => {
      const x = pos[i * 3] / k, y = pos[i * 3 + 1] / k, z = Math.abs(pos[i * 3 + 2] / k), e = Math.min(1, dist[j] / soft), ease = e * e * (3 - 2 * e);
      const t = (0.004 + thick(x, y, z) * ease) * k;
      p[j * 3] = pos[i * 3] + nrm[i * 3] * t; p[j * 3 + 1] = pos[i * 3 + 1] + nrm[i * 3 + 1] * t; p[j * 3 + 2] = pos[i * 3 + 2] + nrm[i * 3 + 2] * t;
      si.set(BODY.si.subarray(i * 4, i * 4 + 4), j * 4); sw.set(BODY.sw.subarray(i * 4, i * 4 + 4), j * 4); pa[j] = part === null ? P[i] : part;
    });
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setIndex(idx); g.computeVertexNormals();
    g.setAttribute('skinIndex', new T.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4, true));
    g.setAttribute('part', new T.BufferAttribute(pa, 1));
    out.push(g);
  };
  // extruded, bevelled flat shape (ears, fins, blades): outline in the x-y plane, thickness along z
  const plate = (pts, depth, bevel = 0.02) => {
    const s = new T.Shape(pts.map(([x, y]) => new T.Vector2(x, y)));
    const g = new T.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
    g.translate(0, 0, -depth / 2); return g;
  };
  // tapered tube along a curve (horns, ponytail, spikes)
  const taper = (points, r0, r1, segs = 18, rad = 10) => {
    const curve = new T.CatmullRomCurve3(points), g = new T.TubeGeometry(curve, segs, 1, rad, false), p = g.attributes.position;
    for (let i = 0; i <= segs; i++) { const t = i / segs, c = curve.getPointAt(t), r = r0 + (r1 - r0) * t;
      for (let j = 0; j <= rad; j++) { const v = i * (rad + 1) + j; tv.set(p.getX(v), p.getY(v), p.getZ(v)).sub(c).multiplyScalar(r).add(c); p.setXYZ(v, tv.x, tv.y, tv.z); } }
    // close the base with a cap
    return g;
  };
  const sh = J.shoulder1, el = J.elbow1, wr = J.wrist1, hp = J.hip1, kn = J.knee1, an = J.ankle1, HC = J.headBase.clone().lerp(J.headTop, 0.42), top = J.headTop, eye = J.eye1;
  const chestY = sh.y - (sh.y - hp.y) * 0.24;
  const inPad = (x, y, z, pt, big = 0) => pt === 10 || (pt === 4 && segT(x, y, z, sh, el) < 0.3 + big) || (pt === 1 && y > sh.y - 0.3 - big && z > sh.z - 0.55 - big);
  const gauntlet = (x, y, z, pt, from = 0.45) => pt === 5 && segT(x, y, z, el, wr) > from;
  const shin = (x, y, z, pt) => pt === 8 && x > kn.x - 0.1 && y < kn.y - 0.35 && y > an.y + 0.35;
  const knee = (x, y, z, pt, r = 0.5) => (pt === 7 || pt === 8) && Math.hypot((x - kn.x - 0.35) * 0.8, y - kn.y, z - Math.abs(kn.z)) < r;
  const eyes = () => { for (const z of [1, -1]) { const e = V(eye.x - 0.02, eye.y, z * eye.z); rigid(at(SPH, e, [0.115, 0.115, 0.115]), 1, 17); rigid(at(SPH, e.clone().add(V(0.075, 0, 0)), [0.055, 0.06, 0.06]), 1, 18); } };
  const hair = (thick, quiff, spikes) => shell((x, y, z, pt) => {
    if (pt !== 3) return false; const hx = x - HC.x, hy = y - eye.y;
    return (hy > 0.32 && hx < 0.55 + (hy - 0.32) * 0.3) || (hx < -0.15 && y > J.headBase.y - 0.15) || (z > 0.62 && hy > -0.05 && hx < 0.1);
  }, (x, y, z) => { const up = Math.max(0, Math.min(1, (y - eye.y) / (top.y - eye.y))), hx = x - HC.x; let t = thick * (0.45 + 0.75 * up);
    if (quiff && hx > 0.1) t += quiff * hx * up; if (spikes) t += spikes * Math.max(0, Math.sin(z * 9 + hx * 7) * Math.sin(y * 8)) * up; return t; }, null, 0.12);
  if (id === 'warden') {
    shell((x, y, z, pt) => pt === 1 && x > -0.2 && y > chestY - 1.05 && y < sh.y + 0.2 && z < 1.25, () => 0.06);
    shell((x, y, z, pt) => inPad(x, y, z, pt, -0.08), () => 0.1);
    shell((x, y, z, pt) => gauntlet(x, y, z, pt, 0.5), () => 0.07);
    shell((x, y, z, pt) => knee(x, y, z, pt, 0.48), () => 0.1);
    shell((x, y, z, pt) => shin(x, y, z, pt), () => 0.05);
    const ear = plate([[-0.12, 0], [0.12, 0], [0.04, 0.42], [0.01, 0.7], [-0.03, 0.42]], 0.06);
    for (const z of [1, -1]) rigid(at(ear, V(HC.x - 0.12, top.y - 0.22, z * 0.42), [1, 1, 1], [z * -0.12, 0, 0.1]), 1, 14);
    const fin = plate([[0, 0], [0.5, 0], [0.08, 0.32]], 0.04, 0.012);
    for (const side of [1, 2]) { const zz = side === 1 ? 1 : -1, e = el.clone(), w = wr.clone(); e.z *= zz; w.z *= zz;
      const d = w.clone().sub(e), dn = d.clone().normalize(), back = V(-1, 0, 0).addScaledVector(dn, dn.x).normalize(), zax = V().crossVectors(dn, back);
      const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(dn, back, zax));
      for (let i = 0; i < 3; i++) rigid(atQ(fin, e.clone().addScaledVector(d, 0.3 + i * 0.18).addScaledVector(back, 0.3), q), side === 1 ? 3 : 7, 13); }
  }
  if (id === 'volt') {
    shell((x, y, z, pt) => inPad(x, y, z, pt, 0.04), () => 0.2);
    shell((x, y, z, pt) => pt === 1 && x > 0.1 && y > chestY - 0.9 && z < 0.9 + (y - chestY) * 0.6, () => 0.08);
    shell((x, y, z, pt) => gauntlet(x, y, z, pt, 0.42), () => 0.1);
    shell((x, y, z, pt) => shin(x, y, z, pt), () => 0.1);
    shell((x, y, z, pt) => knee(x, y, z, pt, 0.55), () => 0.07);
  }
  if (id === 'graven') {
    shell((x, y, z, pt) => inPad(x, y, z, pt, 0.12), (x, y, z) => 0.22 + Math.max(0, y - sh.y + 0.3) * 0.35);
    shell((x, y, z, pt) => (pt === 1 || pt === 0) && y > hp.y + 1.1 && y < sh.y + 0.1 && !(z > sh.z - 0.6 && y > sh.y - 0.4), () => 0.1);
    shell((x, y, z, pt) => gauntlet(x, y, z, pt, 0.35), () => 0.14);
    shell((x, y, z, pt) => pt === 8 && y < kn.y + 0.2 && y > an.y + 0.3, () => 0.13);
    for (const z of [1, -1]) {
      rigid(taper([V(HC.x - 0.05, top.y - 0.25, z * 0.42), V(HC.x - 0.2, top.y + 0.25, z * 0.72), V(HC.x - 0.55, top.y + 0.75, z * 0.78), V(HC.x - 1.0, top.y + 0.95, z * 0.7)].map(v => v.multiplyScalar(k)), 0.15 * k, 0.015 * k), 1, 15);
      for (let i = 0; i < 3; i++) { const b = V(sh.x - 0.3 + i * 0.3, sh.y + 0.55, z * (sh.z + 0.1)); rigid(taper([b, b.clone().add(V(-0.1, 0.5, z * 0.15))].map(v => v.multiplyScalar(k)), 0.1 * k, 0.01 * k, 6, 8), z > 0 ? 2 : 6, 15); }
    }
  }
  if (id === 'kitsune' || id === 'kitsune-tail') { // [outfits] 'kitsune-tail' = only the ears and the sprung ponytail, worn over a modelled outfit
    if (id === 'kitsune') {
      shell((x, y, z, pt) => gauntlet(x, y, z, pt, 0.3), () => 0.05);
      shell((x, y, z, pt) => shin(x, y, z, pt), () => 0.05);
      shell((x, y, z, pt) => pt === 10, () => 0.06);
    }
    const earO = plate([[-0.2, 0], [0.18, 0], [0.02, 0.72]], 0.06), earI = plate([[-0.11, 0.05], [0.1, 0.05], [0.01, 0.5]], 0.03, 0.01);
    // [anim3d] ears on bone 15, ponytail on the two-bone chain 13-14 (springs in modules/anim3d.js)
    if (!skip || !skip.has('ear')) for (const z of [1, -1]) { rigid(at(earO, V(HC.x - 0.05, top.y - 0.18, z * 0.4), [1, 1, 1], [z * -0.18, 0, 0.08]), 15, 19); rigid(at(earI, V(HC.x - 0.02, top.y - 0.16, z * 0.44), [1, 1, 1], [z * -0.18, 0, 0.08]), 15, 23); }
    if (!skip || !skip.has('pony')) { const pt = taper([V(HC.x - 0.7, J.headBase.y + 0.45, 0), V(HC.x - 1.05, J.headBase.y + 0.1, 0), V(HC.x - 1.1, J.headBase.y - 0.6, 0.05), V(HC.x - 0.95, J.headBase.y - 1.5, 0.1)].map(v => v.multiplyScalar(k)), 0.2 * k, 0.04 * k);
      const [si, sw] = Anim.chainWeights(pt, 13, 14, (J.headBase.y + 0.1) * k, (J.headBase.y - 0.6) * k); tag(pt, si, sw, 12); }
    if (!skip || !skip.has('pony')) rigid(at(new T.TorusGeometry(0.17, 0.05, 8, 16), V(HC.x - 0.82, J.headBase.y + 0.38, 0), [1, 1, 1], [0, Math.PI / 2, 0.6]), 13, 23);
  }
  if (id === 'flailo-crown') { // [outfits] Flailo's crown of vinyl flaps (the air-dancer top), on the head bone
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2, r = 0.36, b = V(HC.x - 0.1 + Math.cos(a) * r * 0.9, top.y - 0.42, Math.sin(a) * r);
      const tip = b.clone().add(V(Math.cos(a) * 0.35 - 0.15, 0.75 + 0.2 * Math.sin(i * 2.3), Math.sin(a) * 0.4));
      const mid = b.clone().lerp(tip, 0.5).add(V(0.05 * Math.sin(i), 0.1, 0));
      rigid(taper([b, mid, tip].map(v => v.multiplyScalar(k)), 0.13 * k, 0.03 * k), 1, 14);
    }
  }
    if (id === 'aerion') { hair(0.16, 0.55, 0); eyes(); shell((x, y, z, pt) => pt === 8 && y > kn.y - 0.1 && y < kn.y + 0.28, () => 0.07); }
  if (id === 'flux') { hair(0.2, 0, 0.35); eyes(); shell((x, y, z, pt) => knee(x, y, z, pt, 0.42), () => 0.07); }
  return out;
}

// Graven's gravity stones: faceted rock shards, dark and lit by the scene, with a violet glow in the cracks
const ROCK_GEO = [0, 1, 2].map((seed) => {
  const g = new T.IcosahedronGeometry(1, 1), p = g.attributes.position, v = V();
  const h = (x, y, z) => { const t = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 4.1) * 43758.5453; return t - Math.floor(t); };
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 0.72 + 0.5 * h(Math.round(v.x * 50), Math.round(v.y * 50), Math.round(v.z * 50)); v.multiplyScalar(k); v.y *= 1.25; p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals(); g.userData.own = false; return g; // faceted (flat shaded), shared: never disposed per hero
});
const ROCK_MAT = new T.MeshStandardMaterial({ color: col('#3a3046'), roughness: 0.78, metalness: 0.1, emissive: col('#9b4dff'), emissiveIntensity: 0.35, flatShading: true });
const ROCKS = rockVariants(T, GEAR.rocks); // [gear] sculpted stones with glowing cracks: [geometry, material] x3
const stone = (i) => ROCKS ? mesh(ROCKS[i % ROCKS.length][0], ROCKS[i % ROCKS.length][1], true) : mesh(ROCK_GEO[i % ROCK_GEO.length], ROCK_MAT, true);

class Hero {
  constructor(f) {
    this.id = f.id; this.beast = !!f.beast; this.f = f;
    const D = A.palette(f), B = A.BUILD(f), sk = A.skel(f, A.POSE.idle, true), s = sk.s;
    this.D = D; this.B = B; this.s = s;
    const m = this.m = heroMats(f, !!BODY && !A.palette(f).tube);
    const g = this.g = new T.Group();
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const L = { th: dist(sk.hf, sk.k1), sh: dist(sk.k1, sk.f1), ua: dist(sk.sh, sk.e1), fa: dist(sk.e1, sk.h1) };
    this.L = L;
    if (BODY && (!D.tube || (OUTFITS[this.id] && !this.beast))) { // [outfits] a modelled outfit replaces the tube build too
      this.human = true;
      this.buildHuman(f, sk, L);
      const m = this.m, g = this.g;
      if (this.id === 'volt') { this.hglow = [mesh(SPH, m.glow, false), mesh(SPH, m.glow, false)]; this.hglow.forEach(o => g.add(o)); }
      if (this.id === 'kitsune') { this.blade = mesh(BOX, m.blade); g.add(this.blade); this.scarf = this.ribbon(6, 2, m.belt); }
      if (this.id === 'graven') { this.stones = []; for (let i = 0; i < 5; i++) { const o = stone(i); g.add(o); this.stones.push(o); } }
      if (this.id === 'flux') { this.rocks = []; for (let i = 0; i < 6; i++) { const o = mesh(DODE, m.rock); g.add(o); this.rocks.push(o); } }
      if (D.cape) this.cape = this.ribbon(15, 13, m.cape, capeLining(D, m)); // [gear] two-layer cape with a hem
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
    if (this.id === 'graven') { this.stones = []; for (let i = 0; i < 5; i++) { const o = stone(i); g.add(o); this.stones.push(o); } }
    if (this.id === 'flux') { this.rocks = []; for (let i = 0; i < 6; i++) { const o = mesh(DODE, m.rock); g.add(o); this.rocks.push(o); } }
    if (D.cape) this.cape = this.ribbon(8, 9, m.cape, capeLining(D, m));
    this.aura = new T.PointLight(col(D.accent), 0, 420, 2); g.add(this.aura);
  }
  ribbon(rows, cols, mat, lining = null) {
    if (lining) return this.thickRibbon(rows, cols, mat, lining);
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
    if (this.stones) this.stones.forEach((o, i) => { const a = G.tick * 0.03 + i * 1.256, c = hip.clone().addScaledVector(U, TL * 0.8); o.position.set(c.x + Math.cos(a) * 62 * s, c.y + Math.sin(a * 2) * 10 * s, c.z + Math.sin(a) * 62 * s); o.scale.setScalar((5.5 + (i % 3)) * s); o.rotation.set(a * 1.7 + i, a * 1.3, a * 0.6); });
    if (this.rocks) { const on = f.rockArm || f.beast; this.rocks.forEach((o, i) => { o.visible = !!on; const a = i * 1.05; o.position.copy(fist1).add(V(Math.cos(a) * 9 * s, Math.sin(a) * 9 * s, Math.sin(a * 2) * 7 * s)); o.scale.setScalar((f.rockArm ? 11 : 7) * s); o.rotation.set(a, a * 2, 0); }); }
    // cape / scarf: the engine's cloth chain gives the centre line
    if (this.cape && !this.portrait) this.drapeCape(f, sk, ox, oy, F, U, Sd, depth, width);
    if (this.scarf && !this.portrait) this.drapeScarf(f, sk, ox, oy);
    // hit flash and super-ready aura
    const fl = hitFlash(f); // [vfx]
    for (const mt of this.m.mats) if (mt !== this.m.torso && mt !== this.m.rock) mt.emissive.setScalar(fl);
    this.m.torso.emissiveIntensity = 2.2 + fl * 3;
    this.aura.position.copy(hip).addScaledVector(U, TL * 0.7).addScaledVector(ZAX, 60);
    this.aura.intensity = f.meter >= 100 && !G.sup ? 2.2e5 * (0.8 + Math.sin(G.tick * 0.15) * 0.2) : fl * 1.0e5; // follows the short body flash (the engine's flash timer stands still through hit-stop)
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
    const OF = this.beast ? null : OUTFITS[id] && OUTFITS[id].body === BODY_OF[id] ? OUTFITS[id] : null; // [outfits]
    const n = BODY.n, pos = new Float32Array(n * 3), srcP = OF && OF.bodyPos ? OF.bodyPos : VB.pos; for (let i = 0; i < n * 3; i++) pos[i] = srcP[i] * k; // [outfits] reshaped body (Flailo's vinyl head)
    // [rig38] outfitted heroes (not the stretchy one) skin the body and outfit to the 38-bone skeleton
    const nOld = 13 + Anim.extraRest(J, k).length;
    const use38 = RIG38 && !!(BODY.rig && VB.rig && OF && !OF.stretchy && !this.beast && OF.layers.every(L => L.si38));
    const body = new T.BufferGeometry();
    body.setAttribute('position', new T.BufferAttribute(pos, 3)); body.setIndex(new T.BufferAttribute(BODY.index.slice(), 1)); body.computeVertexNormals();
    if (OF) body.setIndex(new T.BufferAttribute(OF.bodyIndex.slice(), 1)); // [outfits] skin hidden under clothes is not drawn
    if (use38) { body.setAttribute('skinIndex', new T.BufferAttribute(Rig.skinAttrs(BODY.rig.si, nOld), 4)); body.setAttribute('skinWeight', new T.BufferAttribute(BODY.rig.sw.slice(), 4, true)); }
    else { body.setAttribute('skinIndex', new T.BufferAttribute(BODY.si.slice(), 4)); body.setAttribute('skinWeight', new T.BufferAttribute(BODY.sw.slice(), 4, true)); }
    body.setAttribute('part', new T.BufferAttribute(BODY.part.slice(), 1));
    const geos = [body];
    if (!OF) for (const g of heroGear(this.beast ? 'beast' : id, J0, k, { pos, nrm: body.attributes.normal.array })) geos.push(g);
    // open-hand morph (relative): fists open for blasts and when hurt
    for (const g of geos) {
      const m = new Float32Array(g.attributes.position.count * 3);
      if (g === body && VB.open) { const o = VB.open; for (let j = 0; j < o.idx.length; j++) { const i = o.idx[j]; m[i * 3] = o.d[j * 3] * k; m[i * 3 + 1] = o.d[j * 3 + 1] * k; m[i * 3 + 2] = o.d[j * 3 + 2] * k; } }
      g.morphAttributes.position = [new T.BufferAttribute(m, 3)]; g.morphTargetsRelative = true;
    }
    const merged = geos.length > 1 ? T.mergeGeometries(geos) : body;
    merged.morphTargetsRelative = true; // mergeGeometries drops this flag; without it the hand morph collapses the body
    const [rg, mt] = ZONE_ROUGH[ck];
    const GS = OF && !this.beast ? GEAR[id] || null : null; // [gear]
    const mat = this.cmat = costumeMaterial(ck, D, J0, k, { gearHead: !!(GS && OF.costumeHead), rough: rg, metal: mt, clearcoat: (id === 'volt' || id === 'graven') ? 0.6 : id === 'warden' ? 0.2 : 0, sheen: (id === 'aerion' || id === 'flux' || id === 'kitsune') ? 0.5 : 0.15 });
    this.m.mats.push(mat);
    if (OF && OF.bodyUV) merged.setAttribute('uv', new T.BufferAttribute(OF.bodyUV, 2)); // [outfits]
    if (OF && OF.bodyColor) merged.setAttribute('color', new T.BufferAttribute(OF.bodyColor, 4, true));
    if (OF) addRim(T, mat); // [outfits] kicker rim on the costume head / gear material too
    let bodyMat = OF && OF.skin ? skinMaterial(T, OF) : mat; // [outfits] real skin where the body shows (no rim: skin must read as skin)
    if (OF && OF.skin) this.m.mats.push(bodyMat);
    if (OF && OF.costumeHead) { // [outfits] helmeted heroes: head and neck keep the painted helmet (costume shader), the rest is skin
      const ix = merged.index.array, pa = BODY.part, a = [], b = [];
      for (let t = 0; t < ix.length; t += 3) { const hd = (p) => pa[p] === 3 || pa[p] === 2; (hd(ix[t]) && hd(ix[t + 1]) && hd(ix[t + 2]) ? b : a).push(ix[t], ix[t + 1], ix[t + 2]); }
      merged.setIndex(new T.BufferAttribute(new Uint16Array(a.concat(b)), 1)); merged.clearGroups(); merged.addGroup(0, a.length, 0); merged.addGroup(a.length, b.length, 1);
      bodyMat = [bodyMat, mat];
    }
    const sm = this.body = new T.SkinnedMesh(merged, bodyMat);
    sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
    const restAt = [J.pelvis, J.neck, J.shoulder1, J.elbow1, J.hip1, J.knee1, J.shoulder2, J.elbow2, J.hip2, J.knee2, J.ankle1, J.ankle2, J.chest, ...Anim.extraRest(J, k)];
    this.openAmt = 0;
    const bones = this.bones = restAt.map(p => { const b = new T.Bone(); b.position.copy(p); sm.add(b); return b; });
    this.stretchy = !!(OF && OF.stretchy);
    if (this.stretchy) for (const b of bones) { // [outfits] limb bones carry an extra stretch along their rest axis
      b.userData.str = new T.Matrix4();
      b.updateMatrix = function () { this.matrix.compose(this.position, this.quaternion, this.scale).multiply(this.userData.str); this.matrixWorldNeedsUpdate = true; };
    }
    this.r38 = null; let allBones = bones;
    if (use38) { this.r38 = Rig.create(BODY.rig, VB.rig, k); sm.add(this.r38.root); allBones = bones.concat(this.r38.bones); }
    this.rig = new T.Group(); this.rig.add(sm); this.g.add(this.rig);
    sm.updateMatrixWorld(true); sm.bind(new T.Skeleton(allBones));
    if (OF) { this.outfit = buildOutfit(T, OF, k, sm.skeleton, sm.bindMatrix, this.rig, use38 ? { off38: nOld } : null); this.m.mats.push(...this.outfit.mats); } // [outfits]
    if (GS) { // [gear] modelled helmet / mask / ears / hair cards on the head, ear and ponytail bones
      this.gear = attachGear(T, GS, { k, J, skeleton: sm.skeleton, bindMatrix: sm.bindMatrix, parent: this.rig, Anim });
      this.m.mats.push(...this.gear.mats);
      if (this.outfit) for (const o of this.outfit.meshes) if (GS.hides.some(h => o.name === 'outfit-' + h)) o.visible = false; // e.g. Graven's old horns
    }
    if (OF && OF.gear) { // [outfits] selected painted gear pieces kept on top of the outfit (e.g. Kitsune's sprung ponytail)
      const gg = heroGear(OF.gear, J0, k, { pos, nrm: body.attributes.normal.array }, this.gear ? this.gear.has : null);
      if (gg.length) { const gm = gg.length > 1 ? T.mergeGeometries(gg) : gg[0]; const gs = new T.SkinnedMesh(gm, mat); gs.castShadow = true; gs.frustumCulled = false; this.rig.add(gs); gs.bind(sm.skeleton, sm.bindMatrix); }
    }
    // feet on the ground in the idle pose
    this.lift = 0; const fk = this.fk(f, sk);
    this.lift = (J0.ankle1.y - VB.sole) * k - Math.min(fk[1].an.y, fk[2].an.y);
    this.torsoLen = J.neck.y - J.pelvis.y;
    this.ankleH = (J0.ankle1.y - VB.sole) * k; this.anim = Anim.createAnimState(this);
  }
  fk(f, sk) {
    const face = f.face, J = this.J, len = this.len, lift = this.lift;
    const Lp = (p) => V(p[0] * face, -p[1] + lift, 0), dir = (a, b) => V((b[0] - a[0]) * face, -(b[1] - a[1]), 0).normalize();
    const hip = Lp(sk.hip), nk = Lp(sk.nk), U = nk.clone().sub(hip).normalize();
    const fr = (u, yaw) => { const F = V(u.y, -u.x, 0).multiplyScalar(Math.cos(yaw)).addScaledVector(ZAX, Math.sin(yaw)).normalize(); const o = new T.Object3D(); basis(o, F, u); return [F, o.quaternion.clone()]; };
    // hips stay nearer upright and turned more side-on; the chest takes the lean, breathes, and twists into strikes
    this.twist = Anim.twist(this, f, sk); // coil, strike with the striking arm's shoulder, open up on win
    const Uh = V(0, 1, 0).lerp(U, 0.45).normalize();
    const [, qP] = fr(Uh, 0.42);
    const [F, qC0] = fr(U, 0.56 - this.twist * 0.3);
    const br = this.portrait ? 0 : Math.sin(G.tick * 0.06 + (f.i || 0) * 2) * (f.st === 'idle' || f.st === 'walk' ? 1 : 0.3);
    const qC = qC0.clone().multiply(new T.Quaternion().setFromAxisAngle(ZAX, br * 0.025));
    const chest = J.chest.clone().sub(J.pelvis).applyQuaternion(qP).add(hip); chest.y += br * 0.04 * this.k;
    const qT = qC;
    const out = { hip, U, F, qT, qP, chest };
    const src = { 1: [sk.sh, sk.e1, sk.h1, sk.hf, sk.k1, sk.f1], 2: [sk.sh2, sk.e2, sk.h2, sk.hb, sk.k2, sk.f2] };
    const ex = this.stretchy ? this.elastic(f, src) : null;
    for (const s of [1, 2]) {
      const [a, e, h, hf, kk, ff] = src[s];
      const sh = J['shoulder' + s].clone().sub(J.chest).applyQuaternion(qC).add(chest);
      // limbs get depth: elbows and hands tuck toward the centre line, the lead knee turns out a little
      const sz = s === 1 ? 1 : -1, dep = (d, z) => { d.z = z; return d.normalize(); };
      const dE = dep(dir(a, e), -sz * 0.28), dH = dep(dir(e, h), -sz * 0.16), hp = J['hip' + s].clone().sub(J.pelvis).applyQuaternion(qP).add(hip), dK = dep(dir(hf, kk), sz * 0.08), dF = dir(kk, ff);
      // [outfits] stretchy heroes (Flailo): limbs follow the 2D segment lengths
      const d2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]), Ls = this.L;
      const st = this.stretchy ? [Math.max(1, d2(a, e) / Ls.ua), Math.max(1, d2(e, h) / Ls.fa), Math.max(1, d2(hf, kk) / Ls.th), Math.max(1, d2(kk, ff) / Ls.sh)].map(v => Math.min(v, 3)) : null;
      if (st && ex) { const g = ex[s]; st[0] *= g[0]; st[1] *= g[0]; st[2] *= g[1]; st[3] *= g[1]; }
      const el = sh.clone().addScaledVector(dE, len.ua * (st ? st[0] : 1)), wr = el.clone().addScaledVector(dH, len.fa * (st ? st[1] : 1));
      const kn = hp.clone().addScaledVector(dK, len.th * (st ? st[2] : 1)), an = kn.clone().addScaledVector(dF, len.sh * (st ? st[3] : 1));
      out[s] = { sh, el, wr, hp, kn, an, dE, dH, dK, dF, st };
    }
    out.neck = J.neck.clone().sub(J.chest).applyQuaternion(qC).add(chest);
    const hU = dir(sk.nk, sk.hd); out.hU = hU;
    return out;
  }
  // [outfits] Flailo's elastic strikes: the striking hand or foot (whichever is furthest forward) extends during a move's
  // active frames and wobbles back during recovery. Visual only: hitboxes and timing are untouched.
  elastic(f, src) {
    const g = { 1: [1, 1], 2: [1, 1] }, m = f.move;
    if (!m || (f.st !== 'attack' && f.st !== 'super')) return g;
    const t = f.mf || 0, s0 = m.s || 0, a0 = m.a || 0, kick = /kick|up|sweep|airK/.test(m.k || '');
    let env = 0;
    if (t < s0) env = 0.25 * t / Math.max(1, s0);
    else if (t < s0 + a0) env = Math.min(1, (t - s0 + 1) / 2);
    else { const u = t - s0 - a0; env = Math.exp(-u * 0.25) * Math.cos(u * 0.9); }
    const amt = (m.spin ? 0.8 : 0.7) * env, fwd = (s, i) => f.face * (src[s][i][0] - src[s][kick ? 3 : 0][0]);
    if (m.spin) { g[1][0] = g[2][0] = 1 + amt; return g; }
    const lead = fwd(1, kick ? 5 : 2) >= fwd(2, kick ? 5 : 2) ? 1 : 2;
    g[lead][kick ? 1 : 0] = Math.max(0.85, 1 + amt);
    return g;
  }
  updateHuman(f, pose, ox, oy) {
    if (Anim.between(this.anim, this, f)) return; // no new engine step: interpolate the last two
    const sk = A.skel(f, pose, !!this.portrait), face = f.face, k = this.k, B = this.bones, s = this.s;
    this.rig.position.set(ox, GROUND - oy, 0); this.rig.scale.set(face, 1, 1);
    { const hr = f.st === 'held' && f.heldRot ? -f.heldRot : 0; this.rig.rotation.z = hr; // [throws] roll the held fighter about the hips
      if (hr) { const Hh = this.J.pelvis.y + this.lift; this.rig.position.x += Hh * Math.sin(hr); this.rig.position.y += Hh - Hh * Math.cos(hr); } }
    const P0 = this.fk(f, sk), P = Clips.drive(this, f, sk, P0); // [anim2] clip pose (falls back to fk)
    if (this.stretchy && P !== P0) { const sw = P.lead === 2; P[1].st = P0[sw ? 2 : 1].st; P[2].st = P0[sw ? 1 : 2].st; } // [outfits] keep Flailo's stretch on clip poses
    Anim.shapePose(this.anim, this, f, P, ox, oy); // lean, recoil, landing squash, look-at
    const m1 = new T.Matrix4(), m2 = new T.Matrix4();
    const frame = (y, m) => { const z = V(0, 0, 1).addScaledVector(y, -y.z).normalize(); m.makeBasis(V().crossVectors(y, z), y, z); return m; };
    const limbQ = (r, d, q) => q.setFromRotationMatrix(frame(d, m2).multiply(frame(r, m1).transpose()));
    B[0].position.copy(P.hip); B[0].quaternion.copy(P.qP);
    B[12].position.copy(P.chest); B[12].quaternion.copy(P.qT);
    const mv = f.move, openT = (f.st === 'super' || (mv && (mv.proj || mv.beam) && f.st === 'attack')) ? 1 : (f.st === 'hit' || f.st === 'down' || f.st === 'ko') ? 0.55 : 0;
    this.openAmt += (openT - this.openAmt) * 0.3; this.body.morphTargetInfluences[0] = this.openAmt;
    const ho = new T.Object3D(), hU = P.hU, hF = V(hU.y, -hU.x, 0).multiplyScalar(Math.cos(0.4)).addScaledVector(ZAX, Math.sin(0.4));
    basis(ho, hF, hU); B[1].position.copy(P.neck); B[1].quaternion.copy(ho.quaternion);
    for (const sd of [1, 2]) {
      const o = sd === 1 ? 2 : 6, L = P[sd], R = this.rest[sd];
      B[o].position.copy(L.sh); limbQ(R.ua, L.dE, B[o].quaternion); B[o].scale.setScalar(this.rA);
      B[o + 1].position.copy(L.el); limbQ(R.fa, L.dH, B[o + 1].quaternion); B[o + 1].scale.setScalar(this.rF);
      B[o + 2].position.copy(L.hp); limbQ(R.th, L.dK, B[o + 2].quaternion);
      B[o + 3].position.copy(L.kn); limbQ(R.sh, L.dF, B[o + 3].quaternion);
      const fb = B[sd === 1 ? 10 : 11]; fb.position.copy(L.an);
    }
    if (this.stretchy) for (const s of [1, 2]) { // [outfits] scale each limb bone along its own rest axis
      const o = s === 1 ? 2 : 6, R0 = this.rest[s], dirs = [R0.ua, R0.fa, R0.th, R0.sh], st = P[s].st || [1, 1, 1, 1];
      for (let j = 0; j < 4; j++) { const r = dirs[j], f1 = st[j] - 1, M = B[o + j].userData.str;
        M.set(1 + f1 * r.x * r.x, f1 * r.x * r.y, f1 * r.x * r.z, 0, f1 * r.y * r.x, 1 + f1 * r.y * r.y, f1 * r.y * r.z, 0, f1 * r.z * r.x, f1 * r.z * r.y, 1 + f1 * r.z * r.z, 0, 0, 0, 0, 1); }
    }
    Anim.secondary(this.anim, this, f, P, ox, oy); // feet, ponytail, ears, hit-stop shudder
    if (this.r38) Rig.poseFromP(this.r38, P, B, this.J); // [rig38]
    // world-space anchors for effects and gear that is not part of the body
    const Wd = (l) => V(ox + face * l.x, GROUND - oy + l.y, l.z), Wv = (d) => V(face * d.x, d.y, d.z);
    const fist1 = Wd(P[1].wr.clone().addScaledVector(P[1].dH, 0.5 * k * this.rF)), fist2 = Wd(P[2].wr.clone().addScaledVector(P[2].dH, 0.5 * k * this.rF));
    const LD = P.lead === 2 ? 2 : 1, fistL = LD === 2 ? fist2 : fist1; // [anim2] lead hand (far side when clip-driven)
    const hip = Wd(P.hip), U = Wv(P.U), F = Wv(P.F), Sd = V().crossVectors(F, U).normalize(), TL = this.torsoLen;
    if (this.hglow) { this.hglow[0].position.copy(fist1); this.hglow[1].position.copy(fist2); this.hglow.forEach(o => o.scale.setScalar(5 * s)); }
    if (this.blade) {
      const on = f.st === 'attack' || f.st === 'super' || f.blade; this.blade.visible = !!on;
      const hd = Wv(P[LD].dH); // [anim2]
      this.blade.position.copy(fistL).addScaledVector(hd, 34 * s); basis(this.blade, hd, V().crossVectors(ZAX, hd)); this.blade.scale.set(62 * s, 3.2 * s, 1.2 * s);
    }
    if (this.stones) this.stones.forEach((o, i) => { const a = G.tick * 0.03 + i * 1.256, c = hip.clone().addScaledVector(U, TL * 0.8); o.position.set(c.x + Math.cos(a) * 62 * s, c.y + Math.sin(a * 2) * 10 * s, c.z + Math.sin(a) * 62 * s); o.scale.setScalar((5.5 + (i % 3)) * s); o.rotation.set(a * 1.7 + i, a * 1.3, a * 0.6); });
    if (this.rocks) { const on = f.rockArm || f.beast; this.rocks.forEach((o, i) => { o.visible = !!on; const a = i * 1.05; o.position.copy(fistL).add(V(Math.cos(a) * 9 * s, Math.sin(a) * 9 * s, Math.sin(a * 2) * 7 * s)); o.scale.setScalar((f.rockArm ? 11 : 7) * s); o.rotation.set(a, a * 2, 0); }); }
    this.bodyC = Wd(P.hip.clone().lerp(P.chest, 0.6));
    if (this.cape && !this.portrait) this.drapeCape(f, sk, ox, oy, F, U, Sd, 1.25 * k, this.J.shoulder1.z * 1.15, Wd(P.neck));
    if (this.scarf && !this.portrait) this.drapeScarf(f, sk, ox, oy);
    const u = this.cmat.userData.u, fl = hitFlash(f); // [vfx]
    u.uFlash.value = fl; u.uTime.value = G.tick / 60; u.uGlow.value = 2.2 + (f.meter >= 100 ? Math.sin(G.tick * 0.15) * 0.8 : 0);
    for (const mt of this.m.mats) if (mt !== this.cmat && mt.emissive) { if (mt.userData.baseEmissive) mt.emissive.copy(mt.userData.baseEmissive).addScalar(fl); else mt.emissive.setScalar(fl); }
    this.aura.position.copy(hip).addScaledVector(U, TL * 0.7).addScaledVector(ZAX, 60);
    this.aura.intensity = f.meter >= 100 && !G.sup ? 2.2e5 * (0.8 + Math.sin(G.tick * 0.15) * 0.2) : fl * 1.0e5; // follows the short body flash (the engine's flash timer stands still through hit-stop)
    this.fists = [fist1, fist2];
    this.feet = [Wd(P[1].an), Wd(P[2].an)]; // anchors for kick trails
    Anim.snapshot(this.anim, this);
  }
  // [gear] cape with thickness: an outer sheet (cape colour), a lining sheet (darker) and a hem strip joining their
  // edges. drapeCape still writes the centre sheet into userData.base; thicken() offsets it along its normals.
  thickRibbon(rows, cols, mat, lining) {
    const base = new T.BufferGeometry(), idx = [];
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols - 1; j++) { const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1; idx.push(a, c, b, b, c, d); }
    base.setIndex(idx); base.setAttribute('position', new T.BufferAttribute(new Float32Array(rows * cols * 3), 3));
    const ring = []; // boundary loop: left column down, bottom row across, right column up, top row back
    for (let i = 0; i < rows; i++) ring.push(i * cols);
    for (let j = 1; j < cols; j++) ring.push((rows - 1) * cols + j);
    for (let i = rows - 2; i >= 0; i--) ring.push(i * cols + cols - 1);
    for (let j = cols - 2; j > 0; j--) ring.push(j);
    const n = rows * cols, nr = ring.length, geo = new T.BufferGeometry(), gi = [];
    const uv = new Float32Array((2 * n + 2 * nr) * 2);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) for (const o of [0, n]) { uv[(o + i * cols + j) * 2] = j / (cols - 1); uv[(o + i * cols + j) * 2 + 1] = i / (rows - 1); }
    for (const t of idx) gi.push(t); // outer sheet
    for (let t = 0; t < idx.length; t += 3) gi.push(n + idx[t], n + idx[t + 2], n + idx[t + 1]); // lining, reversed
    const outerCount = gi.length / 2;
    const r0 = 2 * n;
    for (let k = 0; k < nr; k++) { const a = r0 + k, b = r0 + (k + 1) % nr, c = r0 + nr + k, d = r0 + nr + (k + 1) % nr; gi.push(a, b, c, b, d, c); }
    geo.setIndex(gi); geo.setAttribute('position', new T.BufferAttribute(new Float32Array((2 * n + 2 * nr) * 3), 3)); geo.setAttribute('uv', new T.BufferAttribute(uv, 2));
    geo.addGroup(0, outerCount, 0); geo.addGroup(outerCount, outerCount, 1); geo.addGroup(2 * outerCount, gi.length - 2 * outerCount, 0);
    const o = mesh(geo, [mat, lining]); o.frustumCulled = false; this.g.add(o);
    o.userData = { rows, cols, base, ring, thick: true };
    return o;
  }
  thicken(o, h) {
    const { base, ring, rows, cols } = o.userData, n = rows * cols, nr = ring.length;
    base.computeVertexNormals();
    const bp = base.attributes.position.array, bn = base.attributes.normal.array, P = o.geometry.attributes.position.array;
    // orient: the outer sheet is the side facing away from the body (normal along "back" at the middle of the cape)
    const mid = ((rows >> 1) * cols + (cols >> 1)) * 3, back = this.capeBack || 1;
    const sg = (bn[mid] * back) >= 0 ? 1 : -1, hh = h * 0.5;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
      const p = bp[i * 3 + c], d = bn[i * 3 + c] * sg * hh;
      P[i * 3 + c] = p + d; P[(n + i) * 3 + c] = p - d;
    }
    for (let k = 0; k < nr; k++) for (let c = 0; c < 3; c++) { const v = ring[k]; P[(2 * n + k) * 3 + c] = P[v * 3 + c]; P[(2 * n + nr + k) * 3 + c] = P[(n + v) * 3 + c]; }
    o.geometry.attributes.position.needsUpdate = true; o.geometry.computeVertexNormals(); o.geometry.computeBoundingSphere();
  }
  drapeCape(f, sk, ox, oy, F, U, Sd, depth, width, anchor) {
    const s = this.s, face = f.face, id = this.id;
    const n = 8, len = 16.5 * s;
    const anc = [ox + sk.nk[0] - 7 * s * face, oy + sk.nk[1] + 5 * s];
    const pts = A.cloth(f, anc, n, len), m = pts.length;
    const o = this.cape, { rows, cols } = o.userData, pos = (o.userData.base || o.geometry).attributes.position.array;
    const back = V(-face, 0, 0); this.capeBack = -face;
    // the engine's cloth chain gives the centre line; smooth it and hang it from the 3D neck
    const cr = (a, b, c, d, t) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    const at = (u) => { const i = Math.min(m - 2, Math.floor(u)), t = u - i, q = (j) => pts[Math.max(0, Math.min(m - 1, j))];
      return V(cr(q(i - 1).x, q(i).x, q(i + 1).x, q(i + 2).x, t), GROUND - cr(q(i - 1).y, q(i).y, q(i + 1).y, q(i + 2).y, t), 0); };
    const shift = anchor ? anchor.clone().sub(V(pts[0].x, GROUND - pts[0].y, 0)) : V(); shift.z = 0;
    const p = V(), spread = id === 'graven' ? 6 : 4.6;
    for (let i = 0; i < rows; i++) {
      const r = i / (rows - 1), ie = r * 7;
      const c = at(r * (m - 1)).add(shift).addScaledVector(back, depth * 0.55);
      const w = width * 0.92 + ie * spread * s;
      for (let j = 0; j < cols; j++) {
        const a = (j / (cols - 1)) * Math.PI;
        const wave = Math.sin(G.tick * 0.08 + ie * 0.7 + j * 0.7) * ie * 0.6 * s + Math.sin(G.tick * 0.13 + j * 1.9 + ie) * ie * 0.25 * s;
        p.copy(c).addScaledVector(ZAX, Math.cos(a) * w).addScaledVector(back, Math.sin(a) * w * 0.42 + wave);
        if (i === rows - 1 && j % 2) p.y -= 6 * s;
        if (this.bodyC) { // keep the cloth behind the body
          const d = (p.x - this.bodyC.x) * back.x, need = depth * (0.85 - r * 0.35);
          if (d < need) p.x += back.x * (need - d);
        }
        pos[(i * cols + j) * 3] = p.x; pos[(i * cols + j) * 3 + 1] = p.y; pos[(i * cols + j) * 3 + 2] = p.z;
      }
    }
    if (o.userData.thick) { this.thicken(o, this.k ? 0.14 * this.k : 1.4 * s); return; } // [gear]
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
const stages = [new T.Group(), new T.Group(), new T.Group()];
stages.forEach(s => scene.add(s));
function setShadow(l) {
  l.shadow.mapSize.set(2048, 2048); const c = l.shadow.camera; c.left = -900; c.right = 900; c.top = 700; c.bottom = -200; c.near = 10; c.far = 5000; l.shadow.bias = -0.0004; l.shadow.normalBias = 1.2; l.shadow.radius = 4;
}
// arena modules: each returns { group, key, front, rims, fog, envScene, envIntensity, exposure, bloom, tick, dispose }
function adoptArena(i, st) {
  const S = stages[i]; S.add(st.group);
  Object.assign(S.userData, { arena: st, key: st.key, front: st.front, rims: st.rims, fog: st.fog, planet: st.planet, ring: st.ring });
}
const arenaCtx = () => ({ T, R, A, canvasTex, col, V, rnd, mesh, setShadow, mergeGeometries: T.mergeGeometries });
function buildForge() { adoptArena(1, buildForgeArena(arenaCtx())); }
adoptArena(0, buildRoofArena(arenaCtx())); buildForge(); adoptArena(2, buildNeonArena(arenaCtx()));
// each stage in the pipeline's shape: arena modules supply their own lights/env/exposure/bloom; grades are set here
const GRADES = {
  roof: { lift: [0.01, 0.014, 0.022], gain: [1.0, 1.0, 1.02], shadows: [0.95, 1.0, 1.06], highlights: [1.04, 1.0, 0.96], saturation: 1.12, contrast: 0.28, vignette: 0.4 },
  forge: { lift: [0.006, 0.01, 0.024], gain: [1.02, 1.0, 1.0], shadows: [0.94, 0.99, 1.08], highlights: [1.05, 1.0, 0.95], saturation: 1.14, contrast: 0.3, vignette: 0.42 },
  neon: { lift: [0.012, 0.008, 0.02], gain: [1.02, 1.0, 1.02], shadows: [0.96, 0.98, 1.08], highlights: [1.05, 0.99, 1.0], saturation: 1.14, contrast: 0.26, vignette: 0.44 },
};
const STAGE_PIPE = [
  Object.assign({ id: 'roof', fill: 0.34, rimStrength: 3.4, kicker: 1.15, rimColors: ['#6fb6ff', '#ffab5c'], grade: GRADES.roof, contact: { color: '#0a0c12', opacity: 0.6 } }, stages[0].userData.arena),
  Object.assign({ id: 'forge', fill: 0.42, rimStrength: 4.0, kicker: 1.2, rimColors: ['#ff8a3c', '#6aa8ff'], grade: GRADES.forge, contact: { color: '#04060c', opacity: 0.66 } }, stages[1].userData.arena),
  Object.assign({ id: 'neon', fill: 0.5, rimStrength: 4.4, kicker: 1.1, grade: GRADES.neon, contact: { color: '#06040a', opacity: 0.7 } }, stages[2].userData.arena),
];
// [light2] fighters are lit apart from the arena (key fill + coloured back rims + costume kicker), so they read
// against dark sets the way fighting-game characters do
for (const sp of STAGE_PIPE) { sp.fill = (sp.fill ?? 0.55) * 2.2; sp.rimStrength = (sp.rimStrength ?? 3.5) * 1.8; sp.kicker = (sp.kicker ?? 1) * 1.25; }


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
  if (window.__camDebug) { const d = window.__camDebug; cx = d.x ?? cx; cy = d.y ?? cy; z = d.z ?? z; } // test harness close-ups only
  const D = (H / 2) / Math.tan(T.MathUtils.degToRad(cam.fov / 2)) / z;
  const yc = -cy + (0.33 * H) / z;
  cam.position.set(cx + shakeX / z, yc - shakeY / z, D); cam.lookAt(cx + shakeX / z, yc - shakeY / z, 0);
}
function useStage(i) {
  stages.forEach((s, k) => { s.visible = k === i; });
  scene.fog = stages[i].userData.fog;
  pipe.setStage(STAGE_PIPE[i]);
  { const sp = STAGE_PIPE[i], rc = sp.rimColors || (sp.rims && sp.rims.length ? sp.rims.map(l => '#' + l.color.getHexString()) : ['#9fc8ff', '#ffb27a']); // [outfits] kicker rim colours follow the stage
    if (RIM.uRimA.value) { RIM.uRimA.value.set(rc[0]); RIM.uRimB.value.set(rc[Math.min(1, rc.length - 1)]); RIM.uRimK.value = sp.kicker ?? 0.9; } }
}
function stageTick(i, cx) {
  const S = stages[i];
  if (S.userData.arena) { S.userData.arena.tick(cx, G.tick); return; }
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
// ---- [vfx] hit impacts, particles, trails, beams and KO effects live in modules/vfx3d.js
const seenFx = new WeakSet();
const GLOW_TEX = canvasTex(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); });
const vfx = createVFX({ T, scene, cam, R, A, col, V, GLOW_TEX });
function impacts() {
  for (const e of G.fx) { if (seenFx.has(e)) continue; seenFx.add(e); vfx.onFx(e, null); }
}
let vfxLast = performance.now(), koSeen = false, wasFighting = false;
const TITLE_POSES = ['power', 'win', 'intro', 'power', 'win', 'power', 'intro'];
let titleF = null;
function render() {
  const fighting = G.F.length > 0;
  for (const k in props) props[k].visible = false;
  for (const h of heroes.values()) h.g.visible = false;
  if (fighting) {
    useStage(Math.min(G.stage, stages.length - 1));
    const [sx, sy] = vfx.shake(); window.PC3D.shake[0] = sx; window.PC3D.shake[1] = sy; // smooth shake, shared with the 2D overlay
    const cm = Anim.camera(G.cam); placeCamera(cm.x, cm.y, cm.z, -sx, -sy); // camera blended between steps
    stageTick(Math.min(G.stage, stages.length - 1), G.cam.x);
    for (const f of G.F) { const h = heroFor(f); h.g.visible = true; h.update(f, f.pose); vfx.trail(f, h); }
    impacts();
    if (G.over && !koSeen) { koSeen = true; const l = G.F.find(f => f.hp <= 0); if (l) vfx.onKO(l); } else if (!G.over) koSeen = false;
    const p = G.prop;
    if (p && p.alive) { const m = props[p.kind]; m.visible = true; m.position.set(p.x, GROUND - p.y, 0); if (m.userData.c) m.userData.c.rotation.y = G.tick * 0.08; }
    const S = G.sup;
    if (S && S.dark) { veil.material.color.set(0x000000); veil.material.opacity = Math.min(0.92, S.dark); }
    else if (S && S.sky) { veil.material.color.set(0x78beff); veil.material.opacity = 0.55 * S.sky; }
    else veil.material.opacity = 0;
    veil.position.x = G.cam.x;
    pipe.beforeRender(G.F.map(f => ({ x: f.x, y: GROUND - f.y, face: f.face, hero: heroFor(f) })), G.cam.x);
    wasFighting = true;
  } else {
    if (wasFighting) { vfx.clear(); wasFighting = false; }
    // title: the whole roster on the rooftop
    useStage(Math.min(G.stage, stages.length - 1));
    if (!titleF) titleF = A.ROSTER.map((d, i) => { const f = A.mkFighter(0, i); f.grounded = true; f.face = i <= 3 ? 1 : -1; return f; });
    const z = 0.8, cx = STAGE_W / 2;
    placeCamera(cx + Math.sin(G.tick * 0.002) * 60, 20, z);
    stageTick(Math.min(G.stage, stages.length - 1), cx);
    const xs = [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92];
    titleF.forEach((f, i) => {
      const h = heroFor(f, 'title' + i); h.g.visible = true;
      f.x = cx + (xs[i] - 0.5) * (W / z) * 0.92; f.y = GROUND + 40; f.flashT = 0; f.meter = 0;
      const pose = A.mix(A.POSE[TITLE_POSES[i]], A.POSE.idle, 0.15 + (Math.sin(G.tick * 0.04 + i) + 1) * 0.08);
      h.update(f, pose);
    });
    veil.material.opacity = 0;
    pipe.beforeRender(titleF.map((f, i) => ({ x: f.x, y: GROUND - f.y, face: f.face, hero: heroFor(f, 'title' + i) })), cx); // [PIPELINE]
  }
  { const now = performance.now(); vfx.tick((now - vfxLast) / 1000); vfxLast = now; }
  pipe.render();
}

// ------------------------------------------------------------------ portraits (select cards, VS screen)
// [PIPELINE] rendered by the main renderer into an offscreen target (no second WebGL context; matters on iPhone)
const pscene = new T.Scene(); pscene.environment = pipe.envFor({ envScene: makeEnvScene(T, { sky: '#5a5a78', horizon: '#3a3448', ground: '#120e18', panels: [{ color: '#ffffff', intensity: 3, dir: [0.4, 0.6, 0.9], size: 45 }, { color: '#ff4d8d', intensity: 3, dir: [-0.8, 0.3, -0.5] }, { color: '#3ff0e0', intensity: 2.5, dir: [0.8, 0.2, -0.5] }] }) }); pscene.environmentIntensity = 0.55;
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
    const out = pipe.snapshot(pscene, pcam, w, h, { exposure: 1.1 });
    pscene.remove(hero.g); hero.dispose();
    return (pcache[key] = out);
  }
  const box = new T.Box3().setFromObject(hero.g), c = box.getCenter(V()), sz = box.getSize(V());
  const fit = Math.max(sz.y, sz.x / pcam.aspect) * 0.55 / Math.tan(T.MathUtils.degToRad(pcam.fov / 2));
  pcam.position.set(c.x + 40 * face, c.y + sz.y * 0.05, fit); pcam.lookAt(c.x, c.y, 0);
  const out = pipe.snapshot(pscene, pcam, w, h, { exposure: 1.1 });
  pscene.remove(hero.g); hero.dispose();
  return (pcache[key] = out);
}

// a render error or a lost context drops the game back to its 2D renderer instead of a black screen
let renderErrors = 0;
function safeRender() {
  if (!window.PC3D.ok || pipe.isLost()) return;
  try { render(); renderErrors = 0; } catch (e) { console.error(e); if (++renderErrors >= 3) fallback2D('render error'); }
}
// [smooth] compile every material up front (hit sparks, flashes, trails, all arenas) so the first strike of a
// fight does not stall on a shader compile; Windows/ANGLE compiles can freeze a frame for a noticeable moment
try {
  const hidden = []; scene.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  R.compile(scene, cam); for (const o of hidden) o.visible = false;
} catch (e) { console.warn('prewarm skipped', e); }
window.PC3D = { ok: true, render: safeRender, portrait, setQuality: pipe.setQuality, getQuality: pipe.getQuality, stats: pipe.stats, vfx: true, shake: [0, 0], vfxStats: vfx.stats, _heroes: heroes };
Object.defineProperty(window.PC3D, '_dbg', { value: { T, R, scene, cam, pipe, STAGE_PIPE, stages, heroes }, enumerable: false });
document.getElementById('wrap').classList.add('gl');
if (A.onReady) A.onReady();
}
