# Paragon Clash full skeleton: MakeHuman's artist-weighted default rig (163 bones, CC0) reduced to the bones a
# fighter needs (five-segment spine, three neck bones, clavicles, shoulder, twist bones), the body skinned to it
# with MakeHuman's own weights, and CMU motion capture retargeted onto it. Writes a skinned, animated .glb.
#
#   python3 build_rig.py <makehuman dir> <cmu bvh dir> <out.glb> [clip specs...]
#   clip spec: name=relative/path.bvh@t0-t1   (seconds)
#
# CMU data: "The data used in this project was obtained from mocap.cs.cmu.edu.
#            The database was created with funding from NSF EIA-0196217."
import json, os, struct, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'anim'))
from bvh import BVH, C as BVH2GAME  # noqa: E402

MH, CMU_DIR, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
SPECS = sys.argv[4:]
UNIT = 0.1  # MakeHuman decimetres -> metres

# ---------------------------------------------------------------- body (shared with the current hero bodies)
_src = open(os.path.join(MH, 'build_bodies.py')).read().split('# ---- collapse')[0]
_g = {'__name__': 'mhbody'}
_argv = sys.argv; sys.argv = ['x', MH, '.']
exec(compile(_src, 'build_bodies.py', 'exec'), _g)
sys.argv = _argv
bones, head, tail, wmat, N, tris, used = (_g[k] for k in ('bones', 'head', 'tail', 'wmat', 'N', 'tris', 'used'))


def to_game(p):
    p = np.asarray(p, float)
    return np.stack([p[..., 2], p[..., 1], -p[..., 0]], axis=-1)


# ---------------------------------------------------------------- skeleton
SIDE = ['clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist',
        'pelvis', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe3-1']
KEEP = ['root', 'spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head']
KEEP += [f'{b}.{s}' for s in 'LR' for b in SIDE]
KSET = set(KEEP)


def keep_of(b):
    if b.startswith('toe'): return 'toe3-1.' + b[-1]
    while b not in KSET: b = bones[b]['parent']
    return b


PARENT = {b: (None if b == 'root' else keep_of(bones[b]['parent'])) for b in KEEP}
# source joint (CMU) driving each bone, and the pair of joints that defines the bone's direction on each side
#   target dir: this bone's head -> head of DIRT[b];  source dir: SRC[b] -> DIRS[b]
SRC, DIRT, DIRS = {}, {}, {}
def m(b, src, tgt_to, src_to): SRC[b], DIRT[b], DIRS[b] = src, tgt_to, src_to
m('root', 'Hips', None, None)
m('spine05', 'LowerBack', 'spine03', 'Spine'); m('spine04', 'LowerBack', 'spine03', 'Spine')
m('spine03', 'Spine', 'spine02', 'Spine1')
m('spine02', 'Spine1', 'neck01', 'Neck1'); m('spine01', 'Spine1', 'neck01', 'Neck1')
m('neck01', 'Neck', 'neck03', 'Neck1'); m('neck02', 'Neck', 'neck03', 'Neck1')
m('neck03', 'Neck1', 'head', 'Head'); m('head', 'Head', None, None)
for s, S in (('L', 'Left'), ('R', 'Right')):
    m(f'clavicle.{s}', f'{S}Shoulder', f'upperarm01.{s}', f'{S}Arm')
    m(f'shoulder01.{s}', f'{S}Shoulder', f'upperarm01.{s}', f'{S}Arm')
    m(f'upperarm01.{s}', f'{S}Arm', f'lowerarm01.{s}', f'{S}ForeArm')
    m(f'upperarm02.{s}', f'{S}Arm', f'lowerarm01.{s}', f'{S}ForeArm')
    m(f'lowerarm01.{s}', f'{S}ForeArm', f'wrist.{s}', f'{S}Hand')
    m(f'lowerarm02.{s}', f'{S}ForeArm', f'wrist.{s}', f'{S}Hand')
    m(f'wrist.{s}', f'{S}Hand', f'finger3-1.{s}', f'{S}HandIndex1')
    m(f'pelvis.{s}', 'Hips', None, None)
    m(f'upperleg01.{s}', f'{S}UpLeg', f'lowerleg01.{s}', f'{S}Leg')
    m(f'upperleg02.{s}', f'{S}UpLeg', f'lowerleg01.{s}', f'{S}Leg')
    m(f'lowerleg01.{s}', f'{S}Leg', f'foot.{s}', f'{S}Foot')
    m(f'lowerleg02.{s}', f'{S}Leg', f'foot.{s}', f'{S}Foot')
    m(f'foot.{s}', f'{S}Foot', f'toe3-1.{s}', f'{S}ToeBase')
    m(f'toe3-1.{s}', f'{S}ToeBase', None, None)

# body: the 'hero' build with fists baked in, plus the same chest / groin / toe smoothing as the hero bodies
P = _g['shaped'](_g['VARIANTS']['hero'])
Pf = _g['fists'](P)
hipy = head(P, 'upperleg01.R')[1]
sel = {vi for vi in range(N) if (wmat.get(vi, {}).get('breast.L', 0) + wmat.get(vi, {}).get('breast.R', 0) > 0.25)
       or (abs(Pf[vi][0]) < 0.75 and hipy - 1.3 < Pf[vi][1] < hipy + 0.4 and Pf[vi][2] > 0)}
Pf = _g['smooth'](Pf, sel)
HEAD = {b: to_game(head(P, b)) * UNIT for b in KEEP}
HEAD.update({f'finger3-1.{s}': to_game(head(P, f'finger3-1.{s}')) * UNIT for s in 'LR'})
VERT = to_game(Pf) * UNIT
FLOOR = VERT[:, 1].min()  # put the soles on y = 0
VERT[:, 1] -= FLOOR
for k in HEAD: HEAD[k] = HEAD[k] - [0, FLOOR, 0]
# smooth vertex normals (area weighted)
_tv = VERT[tris.astype(np.int64)]; _fn = np.cross(_tv[:, 1] - _tv[:, 0], _tv[:, 2] - _tv[:, 0])
NORM = np.zeros_like(VERT)
for k in range(3): np.add.at(NORM, tris[:, k].astype(np.int64), _fn)
NORM /= np.linalg.norm(NORM, axis=1, keepdims=True)

# skin: merge every MakeHuman bone's weight into the kept bone it belongs to, top four per vertex
J = {b: i for i, b in enumerate(KEEP)}
ji = np.zeros((N, 4), np.uint8); jw = np.zeros((N, 4), np.float32)
for vi in range(N):
    acc = {}
    for b, w in wmat.get(vi, {}).items():
        k = keep_of(b); acc[k] = acc.get(k, 0) + w
    top = sorted(acc.items(), key=lambda x: -x[1])[:4] or [('root', 1)]
    tot = sum(w for _, w in top)
    for k, (b, w) in enumerate(top): ji[vi, k] = J[b]; jw[vi, k] = w / tot


# ---------------------------------------------------------------- retarget
def unit(v): return v / np.linalg.norm(v)


def align(a, b):
    """minimal rotation taking unit vector a onto unit vector b"""
    a, b = unit(a), unit(b); v = np.cross(a, b); c = float(np.dot(a, b))
    if c < -0.9999: ax = unit(np.cross(a, [1, 0, 0] if abs(a[0]) < 0.9 else [0, 1, 0])); return 2 * np.outer(ax, ax) - np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


def mat2q(R):
    t = np.trace(R)
    if t > 0:
        s = np.sqrt(t + 1) * 2; return np.array([(R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s, s / 4])
    i = int(np.argmax(np.diag(R))); j, k = (i + 1) % 3, (i + 2) % 3
    s = np.sqrt(1 + R[i, i] - R[j, j] - R[k, k]) * 2; q = np.zeros(4)
    q[i] = s / 4; q[j] = (R[j, i] + R[i, j]) / s; q[k] = (R[k, i] + R[i, k]) / s; q[3] = (R[k, j] - R[j, k]) / s
    return q


TLEG = np.linalg.norm(HEAD['upperleg01.R'] - HEAD['lowerleg01.R']) + np.linalg.norm(HEAD['lowerleg01.R'] - HEAD['foot.R'])


def retarget(fn, t0, t1, fps=30):
    b = BVH(fn)
    rest = np.zeros((len(b.names), 3))
    for j in range(len(b.names)):
        p = b.parent[j]; rest[j] = (rest[p] if p >= 0 else 0) + (b.offset[j] if p >= 0 else 0)
    rest = rest @ BVH2GAME.T
    I = b.idx
    sleg = np.linalg.norm(rest[I['RightUpLeg']] - rest[I['RightLeg']]) + np.linalg.norm(rest[I['RightLeg']] - rest[I['RightFoot']])
    t1 = min(t1, (b.n - 1) * b.dt)
    t = np.arange(t0, t1 + 1e-9, 1 / fps); Pb, Rb = b.fk(np.clip(t / b.dt, 0, b.n - 1))
    Pg = np.einsum('ij,fkj->fki', BVH2GAME, Pb); Rg = np.einsum('ij,fkjl,ml->fkim', BVH2GAME, Rb, BVH2GAME)
    rv = Pg[0, I['RightUpLeg']] - Pg[0, I['LeftUpLeg']]; rv[1] = 0; rv = unit(rv)
    yaw = np.arctan2(rv[0], rv[2]); c, s = np.cos(yaw), np.sin(yaw)
    Y = np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])
    if np.linalg.norm(Y @ rv - [0, 0, 1]) > 1e-3: Y = Y.T
    Pg = np.einsum('ij,fkj->fki', Y, Pg); Rg = np.einsum('ij,fkjl->fkil', Y, Rg)
    hips = Pg[:, I['Hips']].copy(); hips[:, [0, 2]] -= hips[0, [0, 2]]
    F = len(t); G = {}
    for bn in KEEP:
        A = np.eye(3)
        if DIRT[bn]:
            A = align(HEAD[DIRT[bn]] - HEAD[bn], rest[I[DIRS[bn]]] - rest[I[SRC[bn]]])
        G[bn] = Rg[:, I[SRC[bn]]] @ A
    L = {}
    for bn in KEEP:
        p = PARENT[bn]
        L[bn] = G[bn] if p is None else np.einsum('fji,fjk->fik', G[p], G[bn])
    # root: performer's hip path scaled to this body's leg length; height fixed so the lower foot meets the floor
    root = hips * (TLEG / sleg)
    root[:, 1] += HEAD['root'][1] - root[0, 1]
    # floor contact: ankle heights by forward kinematics; set the floor from the planted frames, never let a foot sink
    def fk(bn):
        p = PARENT[bn]
        return root if p is None else fk(p) + np.einsum('fij,j->fi', G[p], HEAD[bn] - HEAD[p])
    low = np.minimum(fk('foot.L')[:, 1], fk('foot.R')[:, 1]) - HEAD['foot.R'][1]
    root[:, 1] -= np.percentile(low, 10)
    low -= np.percentile(low, 10)
    root[:, 1] += np.clip(-low, 0, None)
    return t - t0, root, {bn: np.array([mat2q(R) for R in L[bn]], np.float32) for bn in KEEP}


# ---------------------------------------------------------------- glTF writer
blob = bytearray(); views = []; accs = []


def add(arr, comp, typ, target=None, minmax=False):
    arr = np.ascontiguousarray(arr)
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(arr.tobytes())
    v = {'buffer': 0, 'byteOffset': off, 'byteLength': arr.nbytes}
    if target: v['target'] = target
    views.append(v)
    a = {'bufferView': len(views) - 1, 'componentType': comp, 'count': int(arr.shape[0]), 'type': typ}
    if minmax: a['min'] = arr.min(axis=0).tolist() if arr.ndim > 1 else [float(arr.min())]; a['max'] = arr.max(axis=0).tolist() if arr.ndim > 1 else [float(arr.max())]
    accs.append(a); return len(accs) - 1


nodes = []
for bn in KEEP:
    p = PARENT[bn]
    tr = HEAD[bn] - (HEAD[p] if p else 0)
    nodes.append({'name': bn.replace('.', '_'), 'translation': [float(x) for x in tr]})
for bn in KEEP:
    ch = [J[c] for c in KEEP if PARENT[c] == bn]
    if ch: nodes[J[bn]]['children'] = ch
ibm = np.zeros((len(KEEP), 4, 4), np.float32)
for bn in KEEP:
    M = np.eye(4); M[:3, 3] = -HEAD[bn]; ibm[J[bn]] = M.T  # column-major
idx = add(tris.astype(np.uint16).reshape(-1), 5123, 'SCALAR', 34963)
pos = add(VERT.astype(np.float32), 5126, 'VEC3', 34962, True)
jo = add(ji, 5121, 'VEC4', 34962); we = add(jw, 5126, 'VEC4', 34962)
nrm = add(NORM.astype(np.float32), 5126, 'VEC3', 34962)
mesh = {'name': 'body', 'primitives': [{'attributes': {'POSITION': pos, 'NORMAL': nrm, 'JOINTS_0': jo, 'WEIGHTS_0': we}, 'indices': idx}]}
nodes.append({'name': 'body', 'mesh': 0, 'skin': 0})
skin = {'joints': list(range(len(KEEP))), 'inverseBindMatrices': add(ibm.reshape(-1, 16), 5126, 'MAT4'), 'skeleton': 0}
anims = []
for spec in SPECS:
    name, rest_ = spec.split('=', 1); fn, rng = rest_.split('@'); a0, a1 = map(float, rng.split('-'))
    t, root, Q = retarget(os.path.join(CMU_DIR, fn), a0, a1)
    tin = add(t.astype(np.float32), 5126, 'SCALAR', None, True)
    ch, sm = [], []
    sm.append({'input': tin, 'output': add(root.astype(np.float32), 5126, 'VEC3'), 'interpolation': 'LINEAR'})
    ch.append({'sampler': 0, 'target': {'node': J['root'], 'path': 'translation'}})
    for bn in KEEP:
        q = Q[bn]
        for i in range(1, len(q)):
            if np.dot(q[i], q[i - 1]) < 0: q[i] = -q[i]
        sm.append({'input': tin, 'output': add(q, 5126, 'VEC4'), 'interpolation': 'LINEAR'})
        ch.append({'sampler': len(sm) - 1, 'target': {'node': J[bn], 'path': 'rotation'}})
    anims.append({'name': name, 'samplers': sm, 'channels': ch})
    print(name, len(t), 'frames', round(float(t[-1]), 2), 's')
gl = {'asset': {'version': '2.0', 'generator': 'Paragon Clash build_rig.py',
                'copyright': 'Body: MakeHuman CC0. Motion: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu, NSF EIA-0196217).'},
      'scene': 0, 'scenes': [{'nodes': [0, len(KEEP)]}], 'nodes': nodes, 'meshes': [mesh], 'skins': [skin],
      'animations': anims, 'buffers': [{'byteLength': 0}], 'bufferViews': views, 'accessors': accs}
while len(blob) % 4: blob.append(0)
gl['buffers'][0]['byteLength'] = len(blob)
js = json.dumps(gl, separators=(',', ':')).encode()
js += b' ' * ((-len(js)) % 4)
with open(OUT, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(blob), 0x004E4942)); f.write(bytes(blob))
print('bones', len(KEEP), 'verts', N, 'tris', len(tris), 'bytes', os.path.getsize(OUT))
