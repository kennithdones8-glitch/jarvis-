// [rig38] The 38-bone fighter skeleton (MakeHuman's default rig reduced by tools/skeleton.py): five spine segments,
// three neck bones, clavicles, shoulders, arm and leg twist bones, toes. The body and outfits skin to it; gear keeps
// riding the original head / ponytail / ear bones, which follow it.
// poseFromP drives it from the pose the rest of the renderer already computes (hip / chest / head frames and limb
// directions), spreading the pelvis-to-chest turn over the spine and the chest-to-head turn over the neck.
let T = null;
export function init(three) { T = three; }

const SIDE = { 1: 'R', 2: 'L' }; // renderer side 1 (lead, near the camera) is MakeHuman's right
export function create(rig, heads, k) {
  const names = rig.names, par = rig.parent, n = names.length, idx = {};
  names.forEach((nm, i) => { idx[nm] = i; });
  const H = heads.map(h => new T.Vector3(h[0], h[1], h[2]).multiplyScalar(k));
  const bones = names.map((nm, i) => {
    const b = new T.Bone(); b.name = 'rig38_' + nm;
    b.position.copy(H[i]); if (par[i] >= 0) b.position.sub(H[par[i]]);
    return b;
  });
  for (let i = 0; i < n; i++) if (par[i] >= 0) bones[par[i]].add(bones[i]);
  const G = names.map(() => new T.Quaternion());
  // spine / neck blend factors and limb bones by renderer side
  const S = { spine05: 0.15, spine04: 0.35, spine03: 0.6, spine02: 0.85, spine01: 1 };
  const N = { neck01: 0.35, neck02: 0.6, neck03: 0.85, head: 1 };
  return { names, par, idx, H, bones, root: bones[0], G, S, N, q: new T.Quaternion(), v: new T.Vector3() };
}

// skin attributes for the body / an outfit layer, with bone indices moved past the original bones
export function skinAttrs(si38, off) {
  const out = new Uint8Array(si38.length);
  for (let i = 0; i < si38.length; i++) out[i] = si38[i] + off;
  return out;
}

const _qi = () => new T.Quaternion();
let _a, _b;
export function poseFromP(R, P, B, J) {
  if (!_a) { _a = _qi(); _b = _qi(); }
  const { idx, G, par, bones, H } = R, qP = P.qP, qT = P.qT, qH = B[1].quaternion;
  const set = (nm, q) => { G[idx[nm]].copy(q); };
  set('root', qP);
  for (const [nm, w] of Object.entries(R.S)) G[idx[nm]].copy(qP).slerp(qT, w);
  for (const [nm, w] of Object.entries(R.N)) G[idx[nm]].copy(qT).slerp(qH, w);
  for (const sd of [1, 2]) {
    const s = SIDE[sd], o = sd === 1 ? 2 : 6, foot = B[sd === 1 ? 10 : 11].quaternion;
    set('clavicle.' + s, qT); set('shoulder01.' + s, qT);
    set('upperarm01.' + s, B[o].quaternion); set('upperarm02.' + s, B[o].quaternion);
    set('lowerarm01.' + s, B[o + 1].quaternion); set('lowerarm02.' + s, B[o + 1].quaternion); set('wrist.' + s, B[o + 1].quaternion);
    set('pelvis.' + s, qP);
    set('upperleg01.' + s, B[o + 2].quaternion); set('upperleg02.' + s, B[o + 2].quaternion);
    set('lowerleg01.' + s, B[o + 3].quaternion); set('lowerleg02.' + s, B[o + 3].quaternion);
    set('foot.' + s, foot); set('toe3-1.' + s, foot);
  }
  // locals from globals; the root carries the hip position (pelvis joint -> root bone head, turned with the pelvis)
  for (let i = 0; i < bones.length; i++) {
    const p = par[i];
    if (p < 0) bones[i].quaternion.copy(G[i]);
    else bones[i].quaternion.copy(_a.copy(G[p]).invert()).multiply(G[i]);
  }
  R.root.position.copy(H[0]).sub(J.pelvis).applyQuaternion(qP).add(P.hip);
}
