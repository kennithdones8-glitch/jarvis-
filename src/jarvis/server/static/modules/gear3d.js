// Hero gear: modelled helmets, masks, ears, hair cards and Graven's gravity stones (original assets, built by
// build/*.py with Blender into assets/heroes-gear/*.glb, body units). Each piece rides the hero's skeleton:
//   head_*  -> bone 1 (head)      ear_* -> bone 15 (sprung ears)      pony_* -> bones 13-14 (sprung ponytail chain)
//   rock_*  -> not skinned: Graven's orbiting stones (three variants, crack glow in the vertex colour alpha)
// Missing files simply mean no gear: the painted costume head and primitive stones stay in place.
import { addRim } from './outfits.js';

const IDS = ['volt', 'kitsune', 'graven', 'rocks'];

export async function loadGear(T) {
  if (!T.GLTFLoader) return {};
  const L = new T.GLTFLoader(), out = {};
  await Promise.all(IDS.map(async (id) => {
    try {
      const g = await L.loadAsync(new URL(`../assets/heroes-gear/${id}.glb`, import.meta.url).href);
      g.scene.updateMatrixWorld(true);
      const meshes = [];
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
        const name = (o.name || (o.parent && o.parent.name) || '').toLowerCase();
        meshes.push({ name, geometry: geo, material: o.material });
      });
      out[id] = { id, meshes, hides: id === 'graven' ? ['horns'] : [] };
    } catch (e) { /* no gear for this hero: keep the painted head */ }
  }));
  return out;
}

// glTF material -> the game's look: satin armour with a little roughness breakup, glossy lacquer, rough rock.
// Emissive only where the asset says so (visor, eye slits, cracks).
export function gearMaterial(T, src, id, name) {
  const lacquer = /lacquer/.test(src.name || ''), hair = /hair/.test(src.name || ''), rock = id === 'rocks';
  const m = new T.MeshPhysicalMaterial({
    color: src.color.clone(), roughness: src.roughness, metalness: src.metalness,
    map: src.map || null, emissive: src.emissive.clone(), emissiveMap: src.emissiveMap || null, emissiveIntensity: src.emissiveIntensity,
    alphaTest: src.alphaTest || 0, side: hair ? T.DoubleSide : T.FrontSide, vertexColors: !!src.vertexColors,
    clearcoat: lacquer ? 0.6 : (id === 'volt' ? 0.15 : 0), clearcoatRoughness: lacquer ? 0.25 : 0.45,
    sheen: hair ? 0.6 : 0, sheenRoughness: 0.45, sheenColor: new T.Color(hair ? '#6a5a50' : '#000000'),
    flatShading: false,
  });
  if (m.map) m.map.anisotropy = 8;
  const glow = src.emissive && src.emissive.getHex() !== 0 && !src.emissiveMap && !rock;
  if (!lacquer && !hair && !rock && !glow) { m.roughness = Math.max(m.roughness, 0.45); m.metalness = Math.min(m.metalness, 0.5); } // armour: satin, never chrome
  const brk = rock ? 0.18 : hair ? 0.0 : 0.12; // roughness breakup (object space, so it sticks to the piece)
  const emA = !!src.vertexColors && rock;     // rocks: vertex colour alpha marks the glowing cracks
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGp = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vGp;
float gh(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float gn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  { vec3 q = vGp * ${rock ? '0.9' : '0.08'}; float nz = gn(q) * .65 + gn(q * 3.7) * .35; roughnessFactor = clamp(roughnessFactor + (nz - .5) * ${brk.toFixed(3)} * 2., .05, 1.); }`)
      .replace('#include <emissivemap_fragment>', emA ? `#include <emissivemap_fragment>
  totalEmissiveRadiance *= vColor.a;` : '#include <emissivemap_fragment>');
    if (emA) sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.a = 1.;');
  };
  m.customProgramCacheKey = () => 'gear-' + (rock ? 'r' : '') + (emA ? 'a' : '') + brk;
  m.userData.baseEmissive = m.emissive.clone();
  return rock ? m : addRim(T, m);
}

// skin weights for one piece by its name
function weights(T, g, name, Anim, k, J) {
  const n = g.attributes.position.count;
  if (/^pony/.test(name)) return Anim.chainWeights(g, 13, 14, J.headBase.y + 0.1 * k, J.headBase.y - 0.6 * k); // same split as the old tube
  const bone = /^ear/.test(name) ? 15 : 1, si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 255; }
  return [si, sw];
}

// attach a hero's gear to its skinned body. J: rest joints already scaled by k. Returns { meshes, mats, has }.
export function attachGear(T, set, { k, J, skeleton, bindMatrix, parent, Anim }) {
  const meshes = [], mats = [], has = new Set();
  if (!set) return { meshes, mats, has };
  // Pieces that share a material (and the same vertex attributes) are merged into one skinned mesh: each piece is
  // already weighted per vertex, so merging changes nothing visible but saves a colour and a shadow draw per piece.
  const groups = new Map();
  for (const piece of set.meshes) {
    if (/^rock/.test(piece.name)) continue;
    const g = piece.geometry.clone(); g.scale(k, k, k);
    const [si, sw] = weights(T, g, piece.name, Anim, k, J);
    g.setAttribute('skinIndex', new T.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new T.BufferAttribute(sw, 4, true));
    const key = Object.keys(g.attributes).sort().join(',') + (g.index ? '|i' : '|n');
    let grp = groups.get(piece.material);
    if (!grp) groups.set(piece.material, grp = new Map());
    if (!grp.has(key)) grp.set(key, []);
    grp.get(key).push([g, piece.name]);
    has.add(piece.name.split('_')[0]);
  }
  for (const [src, byKey] of groups) {
    const mat = gearMaterial(T, src, set.id, ''); mats.push(mat);
    for (const list of byKey.values()) {
      const merged = list.length > 1 && T.mergeGeometries ? T.mergeGeometries(list.map((x) => x[0])) : null;
      const parts = merged ? [[merged, list[0][1]]] : list;
      if (merged) list.forEach((x) => x[0].dispose());
      for (const [g, name] of parts) {
        const sm = new T.SkinnedMesh(g, mat);
        sm.name = 'gear-' + name; sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
        parent.add(sm); sm.bind(skeleton, bindMatrix);
        meshes.push(sm);
      }
    }
  }
  return { meshes, mats, has };
}

// Graven's stones: [geometry, material] variants (geometry in unit size, shared by every hero instance)
export function rockVariants(T, set) {
  if (!set) return null;
  const out = [];
  for (const p of set.meshes) if (/^rock/.test(p.name)) {
    const g = p.geometry; g.computeBoundingSphere(); const s = 1 / g.boundingSphere.radius; g.translate(-g.boundingSphere.center.x, -g.boundingSphere.center.y, -g.boundingSphere.center.z); g.scale(s * 1.15, s * 1.15, s * 1.15);
    g.userData.own = false;
    out.push([g, gearMaterial(T, p.material, 'rocks', p.name)]);
  }
  return out.length ? out : null;
}
