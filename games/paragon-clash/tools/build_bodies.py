# Builds Paragon Clash hero bodies from the MakeHuman CC0 assets (base mesh, macro targets, default rig weights).
# Output: bodies.bin (geometry for 4 body types) + bodies.json (layout, joints, bone parts).
import json, sys
import numpy as np

D = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = sys.argv[2] if len(sys.argv) > 2 else '.'

# ---- base mesh
V, faces, cur = [], [], None
for ln in open(f'{D}/base.obj'):
    if ln.startswith('v '):
        V.append([float(x) for x in ln.split()[1:4]])
    elif ln.startswith('g '):
        cur = ln.split()[1].strip()
    elif ln.startswith('f ') and cur == 'body':
        faces.append([int(p.split('/')[0]) - 1 for p in ln.split()[1:]])
V = np.array(V, dtype=np.float64)

def target(name):
    off = np.zeros_like(V)
    for ln in open(f'{D}/t/{name}.target'):
        if ln.startswith('#') or not ln.strip():
            continue
        i, x, y, z = ln.split()
        off[int(i)] = [float(x), float(y), float(z)]
    return off

VARIANTS = {
    'hero':   [('caucasian-male-young', 0.5), ('african-male-young', 0.25), ('asian-male-young', 0.25), ('universal-male-young-maxmuscle-averageweight', 1.0), ('universal-male-young-maxmuscle-minweight', 0.35)],
    'brute':  [('caucasian-male-young', 0.4), ('african-male-young', 0.4), ('asian-male-young', 0.2), ('universal-male-young-maxmuscle-maxweight', 1.0)],
    'youth':  [('caucasian-male-young', 0.2), ('african-male-young', 0.6), ('asian-male-young', 0.2), ('universal-male-young-maxmuscle-minweight', 0.8)],
    'female': [('caucasian-female-young', 0.4), ('african-female-young', 0.1), ('asian-female-young', 0.5), ('universal-female-young-maxmuscle-minweight', 1.0)],
}
cache = {}
def shaped(spec):
    out = V.copy()
    for n, w in spec:
        if n not in cache:
            cache[n] = target(n)
        out += cache[n] * w
    return out

skel = json.load(open(f'{D}/default.mhskel'))
W = json.load(open(f'{D}/default_weights.mhw'))['weights']
bones = skel['bones']

def joint(P, name):
    return P[skel['joints'][name]].mean(axis=0)

def head(P, b):
    return joint(P, bones[b]['head'])
def tail(P, b):
    return joint(P, bones[b]['tail'])

# ---- body vertices only, re-indexed
used = sorted({i for f in faces for i in f})
remap = {v: k for k, v in enumerate(used)}
tris = []
for f in faces:
    f = [remap[i] for i in f]
    tris.append([f[0], f[1], f[2]])
    if len(f) == 4:
        tris.append([f[0], f[2], f[3]])
tris = np.array(tris, dtype=np.uint32)
N = len(used)

# ---- neighbours for smoothing
nbr = [set() for _ in range(N)]
for a, b, c in tris:
    nbr[a].update((b, c)); nbr[b].update((a, c)); nbr[c].update((a, b))
def smooth(P, sel, it=12, lams=(0.5, -0.53)):
    P = P.copy(); sel = np.array(sorted(sel))
    nb = [np.array(sorted(nbr[i])) for i in sel]
    for k in range(it):
        for lam in lams:
            avg = np.array([P[n].mean(axis=0) for n in nb])
            P[sel] += lam * (avg - P[sel])
    return P

# ---- MakeHuman bone weights per body vertex
names = list(W.keys())
wmat = {}
for b in names:
    for vi, w in W[b]:
        if vi in remap:
            wmat.setdefault(remap[vi], {})[b] = wmat.get(remap[vi], {}).get(b, 0) + w

# ---- curl fingers into fists (forward kinematics on the finger bones, linear blend skinning)
def rot(axis, ang):
    a = axis / np.linalg.norm(axis); c, s = np.cos(ang), np.sin(ang); x, y, z = a
    return np.array([[c + x*x*(1-c), x*y*(1-c) - z*s, x*z*(1-c) + y*s],
                     [y*x*(1-c) + z*s, c + y*y*(1-c), y*z*(1-c) - x*s],
                     [z*x*(1-c) - y*s, z*y*(1-c) + x*s, c + z*z*(1-c)]])

def fists(P):
    P = P.copy()
    Pb = P[used]
    M = {}  # bone -> (R, t): x' = R x + t
    order = []
    def visit(b):
        if b in order: return
        p = bones[b]['parent']
        if p: visit(p)
        order.append(b)
    for b in bones: visit(b)
    for side in ('L', 'R'):
        k2, k5 = head(P, f'finger2-1.{side}'), head(P, f'finger5-1.{side}')
        wr = head(P, f'wrist.{side}')
        mid = (k2 + k5) / 2
        fdir = mid - wr; fdir /= np.linalg.norm(fdir)
        across = k5 - k2; across /= np.linalg.norm(across)
        midline_x = 0.0
        for sign in (1, -1):
            # pick the curl direction that brings fingertips toward the body (palms face the thighs in the rest pose)
            R = rot(across, sign * 1.2)
            tip = tail(P, f'finger3-3.{side}')
            moved = R @ (tip - mid) + mid
            if abs(moved[0] - midline_x) < abs(tip[0] - midline_x):
                break
        curl_axis = across * sign
        for b in order:
            if not b.endswith('.' + side) or not b.startswith('finger'):
                continue
            n = int(b[6]); seg = int(b[8])
            if n == 1:
                continue
            else:
                ang = [1.55, 1.6, 1.25][seg - 1]
                ax = curl_axis
            Rl = rot(ax, ang)
            hp = head(P, b)
            pR, pt = M.get(bones[b]['parent'], (np.eye(3), np.zeros(3)))
            # world transform: parent then rotate about this bone's (posed) head
            hpw = pR @ hp + pt
            R = Rl @ pR
            t = Rl @ (pt - hpw) + hpw
            M[b] = (R, t)
        def posed(b, pt):
            R, t = M[b]; return R @ pt + t
        base = head(P, f'finger1-2.{side}'); tip = tail(P, f'finger1-3.{side}')
        tgt = posed(f'finger3-2.{side}', head(P, f'finger3-2.{side}')) * 0.5 + posed(f'finger2-2.{side}', head(P, f'finger2-2.{side}')) * 0.5
        palm_out = np.cross(fdir, curl_axis); palm_out /= np.linalg.norm(palm_out)
        tgt = tgt - palm_out * 0.12
        d0 = tip - base; d1 = tgt - base
        ax = np.cross(d0, d1); ang = np.arccos(np.clip(np.dot(d0, d1) / np.linalg.norm(d0) / np.linalg.norm(d1), -1, 1))
        R1 = rot(ax, ang)
        b0 = head(P, f'finger1-1.{side}')
        # the first thumb bone (metacarpal) turns part of the way, the rest follows fully
        Rm = rot(ax, ang * 0.35)
        M[f'finger1-1.{side}'] = (Rm, b0 - Rm @ b0)
        for b in (f'finger1-2.{side}', f'finger1-3.{side}'):
            bp = Rm @ base + (b0 - Rm @ b0)
            R = rot(ax, ang)
            M[b] = (R, bp - R @ base)
    out = Pb.copy()
    for vi in range(N):
        ws = wmat.get(vi, {})
        tot = 0; acc = np.zeros(3); hit = False
        for b, w in ws.items():
            if b in M:
                R, t = M[b]; acc += w * (R @ Pb[vi] + t); tot += w; hit = True
        if hit:
            rest_w = sum(w for b, w in ws.items() if b not in M)
            acc += rest_w * Pb[vi]; tot += rest_w
            out[vi] = acc / tot
    return out

# ---- collapse the MakeHuman rig onto the game's 10 bones
# game bones: 10 foot (lead), 11 foot (rear); 0 torso, 1 head, 2 upper arm (lead), 3 forearm (lead), 4 thigh (lead), 5 shin (lead), 6..9 same for the rear side
# lead side = MakeHuman right (.R): it ends up toward the camera
def gbone(b):
    side = 0 if b.endswith('.R') else 4 if b.endswith('.L') else None
    base = b.split('.')[0]
    if base.startswith(('upperarm',)): return [(2 + side, 1)]
    if base.startswith(('lowerarm', 'wrist', 'metacarpal', 'finger')): return [(3 + side, 1)]
    if base.startswith('shoulder'): return [(12, 0.45), (2 + side, 0.55)]
    if base.startswith('upperleg'): return [(4 + side, 1)]
    if base.startswith('lowerleg'): return [(5 + side, 1)]
    if base.startswith(('foot', 'toe')): return [(10 + side // 4, 1)]
    if base in ('neck01',): return [(12, 0.55), (1, 0.45)]
    if base in ('spine01', 'spine02', 'breast', 'clavicle'): return [(12, 1)]
    if base == 'spine03': return [(12, 0.6), (0, 0.4)]
    if base.startswith(('neck', 'head', 'jaw', 'eye', 'tongue', 'special', 'oris', 'levator', 'oculi', 'orbicularis', 'risorius', 'temporalis')): return [(1, 1)]
    return [(0, 1)]
PART = {'torso': 0, 'chest': 1, 'neck': 2, 'head': 3, 'uarm': 4, 'farm': 5, 'hand': 6, 'thigh': 7, 'shin': 8, 'foot': 9, 'shoulder': 10, 'pelvis': 11}
def part(b):
    base = b.split('.')[0]
    for pre, p in (('upperarm', 'uarm'), ('lowerarm', 'farm'), ('wrist', 'hand'), ('metacarpal', 'hand'), ('finger', 'hand'), ('shoulder', 'shoulder'),
                   ('upperleg', 'thigh'), ('lowerleg', 'shin'), ('foot', 'foot'), ('toe', 'foot'), ('neck', 'neck'), ('pelvis', 'pelvis'), ('root', 'pelvis'),
                   ('spine05', 'torso'), ('spine04', 'torso'), ('spine03', 'chest'), ('spine02', 'chest'), ('spine01', 'chest'), ('breast', 'chest'), ('clavicle', 'chest')):
        if base.startswith(pre): return PART[p]
    return PART['head']

skin_i = np.zeros((N, 4), np.uint8); skin_w = np.zeros((N, 4), np.uint8); parts = np.zeros(N, np.uint8)
for vi in range(N):
    acc = {}; best = (0, None)
    for b, w in wmat.get(vi, {}).items():
        for g, f in gbone(b):
            acc[g] = acc.get(g, 0) + w * f
        if w > best[0]: best = (w, b)
    if not acc: acc = {0: 1}
    top = sorted(acc.items(), key=lambda x: -x[1])[:4]
    tot = sum(w for _, w in top)
    ws = [int(round(255 * w / tot)) for _, w in top]
    ws[0] += 255 - sum(ws)
    for k, (g, _) in enumerate(top):
        skin_i[vi, k] = g; skin_w[vi, k] = ws[k]
    parts[vi] = part(best[1]) if best[1] else 0

# ---- the 38-bone fighter skeleton (tools/skeleton.py): its own weights, merged from the same MakeHuman weights
import os as _os
sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
import skeleton as SK
skin_i38, _jw38 = SK.weights(bones, wmat, N); skin_w38 = SK.quantize(_jw38)

# ---- convert MakeHuman axes (x = character's left, y up, z front) to the game's rest frame (x forward, y up, z = lead side)
def to_game(p):
    p = np.asarray(p)
    return np.stack([p[..., 2], p[..., 1], -p[..., 0]], axis=-1)

meta = {'license': 'Body geometry derived from MakeHuman assets, CC0 1.0 (makehumancommunity.org). Rig mapping and fists by Paragon Clash.',
        'count': N, 'tris': int(len(tris)), 'variants': {}, 'parts': PART}
blobs = []
offset = 0
def push(arr):
    global offset
    b = arr.tobytes()
    pad = (-len(b)) % 4
    blobs.append(b + b'\0' * pad)
    o = offset; offset += len(b) + pad
    return o
meta['index'] = push(tris.astype(np.uint16 if N < 65536 else np.uint32))
meta['index_type'] = 'u16' if N < 65536 else 'u32'
meta['skinIndex'] = push(skin_i)
meta['skinWeight'] = push(skin_w)
# clean part borders: a few rounds of neighbourhood majority vote, so borders follow edge loops instead of zig-zagging
nbrs = [set() for _ in range(N)]
for t in tris:
    for a_ in range(3):
        nbrs[t[a_]].update((t[(a_ + 1) % 3], t[(a_ + 2) % 3]))
for _ in range(4):
    newp = parts.copy()
    for vi in range(N):
        if not nbrs[vi]: continue
        votes = np.bincount([parts[j] for j in nbrs[vi]] + [parts[vi]] * 2, minlength=16)
        newp[vi] = int(np.argmax(votes))
    parts = newp
meta['part'] = push(parts)
meta['skinIndex38'] = push(skin_i38); meta['skinWeight38'] = push(skin_w38)
meta['rig'] = {'names': SK.KEEP, 'parent': SK.parents(bones)}
for name, spec in VARIANTS.items():
    P = shaped(spec)
    Pf = fists(P)
    hipy = head(P, 'upperleg01.R')[1]
    sel = set()
    for vi in range(N):
        ws = wmat.get(vi, {})
        x, y, z = Pf[vi]
        if ws.get('breast.L', 0) + ws.get('breast.R', 0) > 0.25: sel.add(vi)
        if abs(x) < 0.75 and hipy - 1.3 < y < hipy + 0.4 and z > 0: sel.add(vi)
    Pf = smooth(Pf, sel)
    toes = set()
    for vi in range(N):
        ws = wmat.get(vi, {})
        if sum(w for b, w in ws.items() if b.startswith('toe')) > 0.05: toes.add(vi)
    for side in ('R', 'L'):
        an = head(P, f'foot.{side}')
        for vi in range(N):
            ws = wmat.get(vi, {})
            fw = sum(w for b, w in ws.items() if (b.startswith('toe') or b.startswith('foot')) and b.endswith('.' + side))
            if fw > 0.3 and Pf[vi][2] > an[2] + 0.35: toes.add(vi)
    grow = set(toes)
    for _ in range(2):
        g2 = set(grow)
        for vi in grow: g2.update(nbr[vi])
        grow = g2
    Pf = smooth(Pf, grow, it=25, lams=(0.6,))
    Pf = smooth(Pf, grow, it=10)
    J = {}
    for side, tag in (('R', '1'), ('L', '2')):
        J['shoulder' + tag] = head(P, f'upperarm01.{side}')
        J['elbow' + tag] = head(P, f'lowerarm01.{side}')
        J['wrist' + tag] = head(P, f'wrist.{side}')
        J['hip' + tag] = head(P, f'upperleg01.{side}')
        J['knee' + tag] = head(P, f'lowerleg01.{side}')
        J['ankle' + tag] = head(P, f'foot.{side}')
        J['eye' + tag] = head(P, f'eye.{side}')
    J['pelvis'] = (J['hip1'] + J['hip2']) / 2
    J['neck'] = head(P, 'neck01')
    J['headBase'] = head(P, 'head')
    J['headTop'] = tail(P, 'head')
    J['chest'] = head(P, 'spine02')
    pos = to_game(Pf).astype(np.float32)
    # open-hand morph: sparse deltas from the fist back to the relaxed hand
    hand = [vi for vi in range(N) if sum(w for b, w in wmat.get(vi, {}).items() if b.startswith(('finger', 'metacarpal'))) > 0.02]
    Popen = P[used]
    dl = to_game(Popen[hand] - Pf[hand]).astype(np.float32)
    mo = {'idx': push(np.array(hand, dtype=np.uint16)), 'count': len(hand), 'delta': push(dl)}
    rig_heads = [[round(float(x), 5) for x in to_game(head(P, bn))] for bn in SK.KEEP]
    meta['variants'][name] = {'pos': push(pos), 'open': mo, 'joints': {k: [round(float(x), 5) for x in to_game(v)] for k, v in J.items()},
                              'min': pos.min(axis=0).tolist(), 'max': pos.max(axis=0).tolist(), 'rig': rig_heads}
open(f'{OUT}/bodies.bin', 'wb').write(b''.join(blobs))
json.dump(meta, open(f'{OUT}/bodies.json', 'w'))
print('vertices', N, 'triangles', len(tris), 'bytes', offset)
