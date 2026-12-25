// Costume surfaces: real material character per fighter (carbon weave, leather grain, brushed or worn metal, rubber,
// knit cloth) instead of smooth toy plastic. Each costume layer gets
//   - a tileable micro-detail map (heroes/tex/detail-<family>.webp, from CC0 ambientCG scans) that adds a normal,
//     roughness and cavity variation on top of the layer's own maps, sized in real-world units: the repeat comes from
//     the garment's own UV density, so a weave or grain keeps its size whatever the UV layout of the asset;
//   - surface settings (roughness, metalness, clear coat, sheen, tint) chosen per fighter and slot.
// STYLE is the design table: one look per fighter, so no two read the same.

// detail families: tile = size of one repeat in body units (1 unit = 1 dm); n/r/a = normal, roughness, cavity strength
const FAM = {
  carbon: { tile: 0.55, n: 0.9, r: 0.55, a: 0.35 }, weave: { tile: 0.45, n: 0.7, r: 0.4, a: 0.25 },
  knit: { tile: 0.9, n: 0.8, r: 0.3, a: 0.3 }, leather: { tile: 1.6, n: 1.0, r: 0.6, a: 0.35 },
  hide: { tile: 1.2, n: 0.9, r: 0.5, a: 0.3 }, brushed: { tile: 2.0, n: 0.35, r: 0.7, a: 0.15 },
  paint: { tile: 2.5, n: 0.5, r: 0.6, a: 0.3 }, scratch: { tile: 2.2, n: 0.45, r: 0.9, a: 0.35 },
  rubber: { tile: 0.9, n: 0.5, r: 0.35, a: 0.2 }, hexmesh: { tile: 0.7, n: 0.8, r: 0.45, a: 0.3 },
};

// per fighter, per slot: d = detail family (+ optional k* overrides), and material settings
export const STYLE = {
  // Nightwarden: armoured night vigilante: matte carbon-weave undersuit, gunmetal plates with worn edges, leather
  warden: {
    suit: { d: 'carbon', rough: 0.62, clearcoat: 0, sheen: 0.25 },
    armor: { d: 'scratch', rough: 0.5, metal: 0.85 }, chest: { d: 'brushed', rough: 0.42, metal: 0.9 },
    cowl: { d: 'leather', rough: 0.58, metal: 0, clearcoat: 0.15 }, hood: { d: 'weave', rough: 0.9, metal: 0 },
    gloves: { d: 'leather', rough: 0.55, metal: 0 }, boots: { d: 'leather', rough: 0.5, metal: 0 },
  },
  // Voltcase: pro tech-boxer: white enamel shell over a hex-mesh compression suit, rubber gloves
  volt: {
    suit: { d: 'hexmesh', rough: 0.5, clearcoat: 0.1, sheen: 0.2 },
    armor: { d: 'paint', rough: 0.32, metal: 0.05, clearcoat: 0.8, ccRough: 0.18 },
    gloves: { d: 'rubber', rough: 0.35, metal: 0, clearcoat: 0.5 }, boots: { d: 'rubber', rough: 0.45, metal: 0 },
  },
  // Flux: street capoeirista: soft knit training suit, wrapped leather hands, worn boots
  flux: {
    suit: { d: 'knit', rough: 0.92, clearcoat: 0, sheen: 0.6, metal: 0 },
    pants: { d: 'weave', rough: 0.95, metal: 0, sheen: 0.6, kt: 1.4 },
    gloves: { d: 'hide', rough: 0.75, metal: 0 }, boots: { d: 'knit', rough: 0.85, metal: 0 },
  },
  // Aerion: sky knight: polished brushed-metal plate with enamel, woven arming suit underneath
  aerion: {
    suit: { d: 'weave', rough: 0.95, clearcoat: 0, sheen: 0.3, metal: 0 }, tunic: { d: 'scratch', rough: 0.42, metal: 0.85 },
    armor: { d: 'brushed', rough: 0.3, metal: 1 }, chest: { d: 'brushed', rough: 0.26, metal: 1, clearcoat: 0.3 },
    gloves: { d: 'brushed', rough: 0.35, metal: 1 }, boots: { d: 'brushed', rough: 0.35, metal: 1 },
  },
  // Kitsune-9: shinobi: matte woven shozoku, lacquered leather armour, steel claws
  kitsune: {
    suit: { d: 'weave', rough: 0.88, clearcoat: 0, sheen: 0.4, metal: 0 },
    armor: { d: 'leather', rough: 0.42, metal: 0, clearcoat: 0.55, ccRough: 0.3 },
    claws: { d: 'scratch', rough: 0.3, metal: 1 }, gloves: { d: 'leather', rough: 0.6, metal: 0 }, boots: { d: 'hide', rough: 0.7, metal: 0 },
  },
  // Graven: gladiator brute: oiled hide undersuit, battered iron plate, bone horns
  graven: {
    suit: { d: 'hide', rough: 0.6, clearcoat: 0.1, sheen: 0.2, metal: 0 }, pants: { d: 'hide', rough: 0.7, metal: 0, sheen: 0.2 },
    armor: { d: 'scratch', rough: 0.55, metal: 0.9, kn: 1.3 }, horns: { d: 'paint', rough: 0.55, metal: 0, kn: 1.4 },
    gloves: { d: 'leather', rough: 0.6, metal: 0 }, boots: { d: 'leather', rough: 0.6, metal: 0 },
  },
  // Flailo: wind-up vinyl toy: glossy moulded vinyl on purpose, with a fine rubber texture so it reads as a material
  flailo: { suit: { d: 'rubber', kn: 0.6 }, gloves: { d: 'rubber', kn: 0.6 } },
};

let base = null, loader = null, flat = null;
const texCache = new Map();
export function initCostume(T, b) { base = b; loader = new T.TextureLoader(); }
function detailTex(T, fam) {
  if (!texCache.has(fam)) {
    const t = loader.load(new URL(`heroes/tex/detail-${fam}.webp`, base).href);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.NoColorSpace; t.anisotropy = 8; t.userData.shared = true;
    texCache.set(fam, t);
  }
  return texCache.get(fam);
}
// body units per UV unit, from the garment's own triangles (area-weighted)
function uvDensity(L) {
  const P = L.pos, U = L.uv, I = L.index; let wa = 0, ua = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    wa += Math.sqrt(cx * cx + cy * cy + cz * cz);
    ua += Math.abs((U[b * 2] - U[a * 2]) * (U[c * 2 + 1] - U[a * 2 + 1]) - (U[c * 2] - U[a * 2]) * (U[b * 2 + 1] - U[a * 2 + 1]));
  }
  return ua > 1e-9 && isFinite(wa / ua) ? Math.sqrt(wa / ua) : 10;
}

// apply the fighter's look to one layer material (called before the rim light is added)
export function applyCostume(T, mat, L, heroId) {
  const st = STYLE[heroId] && STYLE[heroId][L.slot];
  if (!st || !loader) return mat;
  if (st.rough != null) mat.roughness = mat.roughnessMap ? st.rough / 0.62 : st.rough; // packed maps average ~0.62 (the shader clamps the product)
  if (st.metal != null) mat.metalness = st.metal;
  if (st.clearcoat != null) mat.clearcoat = st.clearcoat;
  if (st.ccRough != null) mat.clearcoatRoughness = st.ccRough;
  if (st.sheen != null) { mat.sheen = st.sheen; mat.sheenRoughness = 0.8; mat.sheenColor = mat.color.clone().multiplyScalar(0.35).addScalar(0.08); } // soft, low cloth fuzz, never a wet streak
  if (st.color) mat.color.set(st.color);
  if (!st.d) return mat;
  const F = FAM[st.d];
  if (!L._uvd) L._uvd = uvDensity(L);
  const rep = L._uvd / (F.tile * (st.kt || 1));
  if (!mat.normalMap) { // the detail rides on the tangent-space normal path; a flat map switches it on
    if (!flat) { flat = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); flat.needsUpdate = true; flat.userData.shared = true; }
    mat.normalMap = flat; mat.normalScale.set(1, 1);
  }
  const U = { uDet: { value: detailTex(T, st.d) }, uDetRep: { value: rep }, uDetK: { value: new T.Vector3(F.n * (st.kn || 1), F.r * (st.kr || 1), F.a * (st.ka || 1)) } };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = 'uniform sampler2D uDet; uniform float uDetRep; uniform vec3 uDetK;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 pcD = texture2D(uDet, vNormalMapUv * uDetRep);
        diffuseColor.rgb *= 1.0 + ((pcD.a - 0.25) / 0.75 - 0.5) * 2.0 * uDetK.z;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (1.0 + (pcD.b - 0.5) * 2.0 * uDetK.y), 0.05, 1.0);`)
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          { vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0; mapN.xy *= normalScale;
            vec2 dn = (pcD.rg * 2.0 - 1.0) * uDetK.x;
            mapN = normalize(vec3(mapN.xy + dn, mapN.z)); // whiteout blend: garment shape + material grain
            normal = normalize(tbn * mapN); }
        #else
          #include <normal_fragment_maps>
        #endif`);
  };
  const pk = mat.customProgramCacheKey && mat.customProgramCacheKey !== T.Material.prototype.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => (pk ? pk() : '') + '|pcDet';
  mat.userData.costume = st.d;
  return mat;
}
