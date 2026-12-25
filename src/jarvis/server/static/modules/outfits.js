// Hero outfits: modelled clothing and armour layers (MakeHuman CC0 assets fitted by mh/build_heroes.py),
// each a skinned mesh sharing the hero's skeleton, with real colour / normal / roughness-metal texture maps.
// Files: heroes/index.json (ids), heroes/<id>.json + .bin, heroes/tex/*.webp — all local, loaded once at start.

import { initCostume, applyCostume } from './costume.js';
const texCache = new Map();
// comic-book kicker rim: a view-dependent edge light on every hero material, coloured per side from the stage's rim lights
export const RIM = { uRimA: { value: null }, uRimB: { value: null }, uRimK: { value: 0 } };
export function addRim(T, mat) {
  if (!RIM.uRimA.value) { RIM.uRimA.value = new T.Color('#9fc8ff'); RIM.uRimB.value = new T.Color('#ffb27a'); RIM.uRimK.value = 0.9; }
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    Object.assign(sh.uniforms, RIM);
    sh.fragmentShader = 'uniform vec3 uRimA, uRimB; uniform float uRimK;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      { vec3 nW = normalize((vec4(normal, 0.) * viewMatrix).xyz); float nv = clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
        float fr = pow(1. - nv, 4.0) * (0.5 + 0.5 * smoothstep(-0.3, 0.6, nW.y)) * mix(0.15, 1.0, 1. - roughnessFactor); // glossy surfaces catch more of it
        totalEmissiveRadiance += mix(uRimA, uRimB, smoothstep(-0.35, 0.35, nW.x)) * fr * uRimK * 0.45; }`);
  };
  const pk = mat.customProgramCacheKey && mat.customProgramCacheKey !== T.Material.prototype.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => (pk ? pk() : '') + '|pcRim';
  return mat;
}
// half-float decode (positions and texture coordinates are stored as 16-bit floats to halve the download)
function f16(h) {
  const o = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) {
    const x = h[i], s = x & 0x8000 ? -1 : 1, e = (x >> 10) & 31, m = x & 1023;
    o[i] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15);
  }
  return o;
}
const BODY_VERTS = 13380; // MakeHuman body vertex count (bodies.json count)
const uvCount = () => BODY_VERTS * 2;

export async function loadOutfits(T, base) {
  let ids = [];
  try { ids = await fetch(new URL('heroes/index.json', base)).then(r => r.json()); } catch (e) { return {}; }
  const loader = new T.TextureLoader(); initCostume(T, base);
  const tex = (path, srgb) => {
    const key = path + (srgb ? ':s' : ':l');
    if (!texCache.has(key)) {
      texCache.set(key, loader.loadAsync(new URL('heroes/' + path, base).href).then(t => {
        t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.flipY = true; t.anisotropy = 8; t.userData.shared = true; return t;
      }));
    }
    return texCache.get(key);
  };
  const out = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const [meta, bin] = await Promise.all([
        fetch(new URL(`heroes/${id}.json`, base)).then(r => r.json()),
        fetch(new URL(`heroes/${id}.bin`, base)).then(r => r.arrayBuffer())]);
      const layers = await Promise.all(meta.layers.map(async (L) => {
        const n = L.count, m = L.mat;
        const maps = {};
        if (m.map) maps.map = await tex(m.map, true);
        if (m.normalMap) maps.normalMap = await tex(m.normalMap, false);
        if (m.ormMap) { const t = await tex(m.ormMap, false); maps.roughnessMap = t; maps.metalnessMap = t; }
        if (typeof m.emissiveMap === 'string') maps.emissiveMap = await tex(m.emissiveMap, true);
        return {
          slot: L.slot, mat: m, maps,
          pos: L.fmt === 'h' ? f16(new Uint16Array(bin, L.pos, n * 3)) : new Float32Array(bin, L.pos, n * 3),
          nrm: L.fmt === 'h' ? new Int8Array(bin, L.nrm, n * 3) : new Float32Array(bin, L.nrm, n * 3),
          uv: L.fmt === 'h' ? f16(new Uint16Array(bin, L.uv, n * 2)) : new Float32Array(bin, L.uv, n * 2),
          si: new Uint8Array(bin, L.skinIndex, n * 4), sw: new Uint8Array(bin, L.skinWeight, n * 4),
          si38: L.skinIndex38 != null ? new Uint8Array(bin, L.skinIndex38, n * 4) : null, sw38: L.skinWeight38 != null ? new Uint8Array(bin, L.skinWeight38, n * 4) : null, // [rig38]
          index: L.indexType === 'u16' ? new Uint16Array(bin, L.index, L.indexCount) : new Uint32Array(bin, L.index, L.indexCount),
        };
      }));
      const bodyIndex = new Uint16Array(bin, meta.bodyIndex, meta.bodyIndexCount);
      const skin = meta.skin ? { ...meta.skin, map: await tex(meta.skin.map, true) } : null;
      const bodyUV = meta.bodyUV != null ? new Float32Array(bin, meta.bodyUV, uvCount()) : null;
      out[id] = { id, body: meta.body, bodyIndex, layers, skin, bodyUV, gear: meta.gear || null, costumeHead: !!meta.costumeHead, stretchy: !!meta.stretchy,
        bodyColor: meta.bodyColor != null ? new Uint8Array(bin, meta.bodyColor, BODY_VERTS * 4) : null, bodyMat: meta.bodyMat || null,
        bodyPos: meta.bodyPos != null ? f16(new Uint16Array(bin, meta.bodyPos, BODY_VERTS * 3)) : null };
    } catch (e) { console.warn('Paragon Clash: outfit unavailable for', id, e); }
  }));
  return out;
}

// one material per layer; tuned per surface type (fabric, armour, leather) via the build spec
function layerMaterial(T, L, heroId) {
  const m = L.mat, mx = L.maps;
  const mat = new T.MeshPhysicalMaterial({
    color: new T.Color(m.color || '#ffffff'),
    roughness: mx.roughnessMap ? 1 : (m.rough ?? 0.6), metalness: mx.metalnessMap ? (m.metal ?? 1) : (m.metal ?? 0),
    map: mx.map || null, normalMap: mx.normalMap || null, roughnessMap: mx.roughnessMap || null, metalnessMap: mx.metalnessMap || null,
    side: m.side === 'double' ? T.DoubleSide : T.FrontSide, alphaTest: m.alphaTest || 0, transparent: !!m.transparent,
    sheen: m.sheen || 0, sheenRoughness: 0.6, clearcoat: m.clearcoat || 0, clearcoatRoughness: 0.35, envMapIntensity: 1,
  });
  if (mx.roughnessMap && m.rough != null) mat.roughness = Math.min(1, m.rough / 0.6); // scales the map around the spec's value
  if (mx.roughnessMap && m.ao != null) { mat.aoMap = mx.roughnessMap; mat.aoMapIntensity = m.ao; } // baked occlusion lives in the packed map's R channel
  if (m.ormAbs) { mat.roughness = 1; mat.metalness = 1; } // the packed map holds absolute values (baked wear and grime)
  if (mat.normalMap) mat.normalScale.set(m.normalScale ?? 1, m.normalScale ?? 1);
  if (m.emissive) { mat.emissive = new T.Color(m.emissive); mat.emissiveIntensity = m.emissiveIntensity ?? 1; if (mx.emissiveMap) mat.emissiveMap = mx.emissiveMap; else if (m.emissiveMap === true && mx.map) mat.emissiveMap = mx.map; }
  if (L.slot === 'suit' && m.clearcoat) { mat.metalnessMap = null; mat.metalness = 0; }
  if (/^(armor|chest)$/.test(L.slot)) { mat.clearcoat = Math.min(mat.clearcoat, 0.35); mat.clearcoatRoughness = 0.45; mat.metalness = Math.min(mat.metalness, m.ormAbs ? 1 : 0.7); } // vinyl (Flailo): glossy dielectric, never metal
  if (/^(armor|chest)$/.test(L.slot) && !m.ormAbs) { // armour plates: satin, never mirror chrome (roughness floor); detail comes from the baked maps
    mat.roughness = Math.max(mat.roughness, mx.roughnessMap ? 0.75 : 0.45); mat.metalness = Math.min(mat.metalness, 0.7); mat.clearcoat = Math.min(mat.clearcoat, 0.35); mat.clearcoatRoughness = 0.45;
  }
  if (/^(gloves|boots)$/.test(L.slot) && !m.ormAbs) { mat.roughness = Math.max(mat.roughness, 0.5); mat.metalness = Math.min(mat.metalness, 0.05); mat.sheen = 0.2; mat.sheenRoughness = 0.6; } // leather / rubber
  if (L.slot === 'suit' && !m.clearcoat) { // fabric: never metallic, soft cloth sheen at grazing angles, no wet-plastic highlight
    mat.metalnessMap = null; mat.metalness = 0.04;
    mat.roughness = Math.max(mat.roughness, mx.roughnessMap ? 1.15 : 0.7);
    mat.sheen = 0.35; mat.sheenRoughness = 0.5; mat.sheenColor = new T.Color(0.32, 0.32, 0.34); // neutral, low: cloth edge glow without lifting dark suits
    mat.specularIntensity = 0.75; mat.roughness = Math.min(mat.roughness, mx.roughnessMap ? 1.1 : 0.72);
  }
  applyCostume(T, mat, L, heroId); // [costume] the fighter's own material look + micro-detail
  mat.userData.baseEmissive = mat.emissive.clone(); // hit flashes add on top of the costume's own glow
  return addRim(T, mat);
}

// build the outfit's skinned meshes for one hero; `k` scales from body units to game units
export function buildOutfit(T, outfit, k, skeleton, bindMatrix, parent, opt) {
  const meshes = [], mats = [];
  for (const L of outfit.layers) {
    const g = new T.BufferGeometry(), n = L.pos.length / 3, p = new Float32Array(n * 3);
    for (let i = 0; i < p.length; i++) p[i] = L.pos[i] * k;
    g.setAttribute('position', new T.BufferAttribute(p, 3));
    g.setAttribute('normal', new T.BufferAttribute(L.nrm, 3, L.nrm instanceof Int8Array));
    g.setAttribute('uv', new T.BufferAttribute(L.uv, 2));
    if (opt && opt.off38 != null && L.si38) { // [rig38] the 38-bone skin, indices past the original bones
      const si = new Uint8Array(L.si38.length); for (let i = 0; i < si.length; i++) si[i] = L.si38[i] + opt.off38;
      g.setAttribute('skinIndex', new T.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new T.BufferAttribute(L.sw38, 4, true));
    } else {
      g.setAttribute('skinIndex', new T.BufferAttribute(L.si, 4));
      g.setAttribute('skinWeight', new T.BufferAttribute(L.sw, 4, true));
    }
    g.setIndex(new T.BufferAttribute(L.index, 1));
    const mat = layerMaterial(T, L, outfit.id);
    const sm = new T.SkinnedMesh(g, mat);
    sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false; sm.name = 'outfit-' + L.slot;
    parent.add(sm); sm.bind(skeleton, bindMatrix);
    meshes.push(sm); mats.push(mat);
  }
  return { meshes, mats };
}

// skin for exposed body parts (face, jaw, hands): photographic skin texture on the body's own UVs
export function skinMaterial(T, outfit) {
  const sk = outfit.skin;
  if (outfit.bodyColor) { // painted vinyl body (Flailo): colour per vertex, glossy clear coat
    const bm = outfit.bodyMat || {};
    return new T.MeshPhysicalMaterial({ vertexColors: true, roughness: bm.rough ?? 0.3, metalness: 0, clearcoat: bm.clearcoat ?? 1, clearcoatRoughness: 0.15 });
  }
  return new T.MeshPhysicalMaterial({ color: new T.Color(sk.color || '#ffffff'), map: sk.map, roughness: sk.rough ?? 0.55, metalness: 0,
    sheen: sk.sheen ?? 0.25, sheenRoughness: 0.5, sheenColor: new T.Color('#ffb8a0'), clearcoat: 0.05, clearcoatRoughness: 0.6 });
}
