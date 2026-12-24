# BVH motion capture reader (CMU "MotionBuilder-friendly" conversion by B. Hahne) with forward kinematics.
# Produces joint positions / rotations in GAME axes (+x character forward, +y up, +z character's right),
# resampled to the game's clip rate, with each segment's facing normalised to +x and its start centred.
# CMU data: "The data used in this project was obtained from mocap.cs.cmu.edu.
#            The database was created with funding from NSF EIA-0196217."
import numpy as np

CMU = dict(hips='Hips', chest='Spine1', neck='Neck1', head='Head',
           shR='RightArm', elR='RightForeArm', wrR='RightHand', knuR='RightFingerBase',
           hpR='RightUpLeg', knR='RightLeg', anR='RightFoot', toR='RightToeBase',
           shL='LeftArm', elL='LeftForeArm', wrL='LeftHand', knuL='LeftFingerBase',
           hpL='LeftUpLeg', knL='LeftLeg', anL='LeftFoot', toL='LeftToeBase')
# BVH rest faces +Z with its left on +X  ->  game x = bz, y = by, z (right) = -bx
C = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]], float)


def _rot(axis, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a)
    n = len(a); R = np.zeros((n, 3, 3)); R[:, 0, 0] = R[:, 1, 1] = R[:, 2, 2] = 1
    i, j = {'X': (1, 2), 'Y': (2, 0), 'Z': (0, 1)}[axis]
    R[:, i, i] = c; R[:, j, j] = c; R[:, i, j] = -s; R[:, j, i] = s
    return R


class BVH:
    def __init__(self, fn):
        tok = open(fn).read().split('\n')
        self.names, self.parent, self.offset, self.chans = [], [], [], []
        stack, i = [], 0
        while not tok[i].strip().startswith('MOTION'):
            w = tok[i].split()
            if w and w[0] in ('ROOT', 'JOINT'):
                self.names.append(w[1]); self.parent.append(stack[-1] if stack else -1); self.offset.append(None); self.chans.append([])
                cur = len(self.names) - 1
            elif w and w[0] == 'End':
                self.names.append(None); self.parent.append(stack[-1]); self.offset.append(None); self.chans.append([]); cur = len(self.names) - 1
            elif w and w[0] == '{': stack.append(cur)
            elif w and w[0] == '}': stack.pop()
            elif w and w[0] == 'OFFSET': self.offset[stack[-1]] = np.array([float(x) for x in w[1:4]])
            elif w and w[0] == 'CHANNELS': self.chans[stack[-1]] = w[2:]
            i += 1
        self.n = int(tok[i + 1].split()[1]); self.dt = float(tok[i + 2].split()[2])
        self.data = np.array([[float(x) for x in l.split()] for l in tok[i + 3:i + 3 + self.n]])
        self.idx = {n: k for k, n in enumerate(self.names) if n}

    def fk(self, frames):
        """global positions (F,J,3) and rotations (F,J,3,3) in BVH space for the given frame indices (may be fractional)"""
        f0 = np.floor(frames).astype(int); u = (frames - f0)[:, None]; f1 = np.minimum(f0 + 1, self.n - 1)
        D = self.data[f0] * (1 - u) + self.data[f1] * u  # channel lerp (fine at 120 Hz source)
        F = len(frames); J = len(self.names)
        P = np.zeros((F, J, 3)); R = np.zeros((F, J, 3, 3)); col = 0
        for j in range(J):
            loc = np.tile(np.eye(3), (F, 1, 1)); t = np.zeros((F, 3))
            for ch in self.chans[j]:
                v = D[:, col]; col += 1
                if ch.endswith('position'): t[:, 'XYZ'.index(ch[0])] = v
                else: loc = loc @ _rot(ch[0], v)
            p = self.parent[j]
            if p < 0: R[:, j] = loc; P[:, j] = self.offset[j] + t
            else:
                R[:, j] = R[:, p] @ loc; P[:, j] = P[:, p] + np.einsum('fij,j->fi', R[:, p], self.offset[j])
        return P, R


class CMUSrc:
    """drop-in for rep.Src: frames(clip) where clip = 'path.bvh@t0-t1' (seconds) or 'path.bvh'"""
    def __init__(self, key='cmu'):
        self.key = key; self.m = CMU; self._b = {}; self._st = {}
        # rest pose (all rotations zero) from the first file opened
        self.rest = None

    def _bvh(self, fn):
        if fn not in self._b: self._b[fn] = BVH(fn)
        return self._b[fn]

    def _rest(self, b):
        P, R = b.fk(np.array([0.0]))  # positions only from offsets: rebuild with zero rotations
        J = len(b.names); P = np.zeros((J, 3))
        for j in range(J):
            p = b.parent[j]; P[j] = b.offset[j] if p < 0 else P[p] + b.offset[j]
        P[b.idx['Hips']] = 0
        for j in range(J):
            p = b.parent[j]
            if p >= 0: P[j] = P[p] + b.offset[j]
        self.rest = {k: C @ P[b.idx[v]] for k, v in self.m.items()}
        self.restR = {k: np.eye(3) for k in self.m}
        r = self.rest; self.leg = np.linalg.norm(r['hpR'] - r['knR']) + np.linalg.norm(r['knR'] - r['anR'])

    def frames(self, clip, fps=30, mirror=False):
        clip, _, aim = clip.partition('#')  # optional '#<joint key>@<seconds>': face along shoulder/hip -> that joint at that time
        fn, _, rng = clip.partition('@'); b = self._bvh(fn)
        if self.rest is None: self._rest(b)
        t0, t1 = (0, (b.n - 1) * b.dt) if not rng else map(float, rng.split('-'))
        t = np.arange(t0, t1 + 1e-9, 1 / fps); fr = np.clip(t / b.dt, 0, b.n - 1)
        P, R = b.fk(fr)
        P = np.einsum('ij,fkj->fki', C, P); R = np.einsum('ij,fkjl,ml->fkim', C, R, C)
        leg, an = self._stats(fn, b); self.leg = leg
        if self.anY is not None: P[:, :, 1] += self.anY * leg - an  # this file's floor -> the game's ankle height
        return orient(t, t0, fps, P, R, b.idx, self.m, aim, mirror)

    anY = None  # target flat-standing ankle height in leg lengths (set by rep from the base library)

    def _stats(self, fn, b):
        """per performer/file: leg length from the skeleton, and the flat-standing ankle height over the whole take
        (captures differ in performer size and in where their floor sits)"""
        if fn not in self._st:
            off = b.offset; ix = b.idx
            leg = sum(np.linalg.norm(off[ix[self.m[k]]]) for k in ('knR', 'anR'))
            P, _ = b.fk(np.arange(0, b.n, max(1, int(round(0.1 / b.dt))), dtype=float))
            Y = np.einsum('ij,fkj->fki', C, P)[:, :, 1]
            ank = np.minimum(Y[:, ix[self.m['anR']]], Y[:, ix[self.m['anL']]])
            self._st[fn] = (leg, float(np.percentile(ank, 3)))
        return self._st[fn]


def orient(t, t0, fps, P, R, idx, m, aim='', mirror=False):
    """shared by every mocap source: P/R are game-axis joint positions/rotations [frame, joint]; idx maps joint names to
    columns, m maps game keys to joint names. Faces the clip (hips' right vector, or '#aim'), centres the start, mirrors."""
    if True:
        class _B: pass
        b = _B(); b.idx = idx; self = _B(); self.m = m
        # facing: hips' right vector at the segment start -> game +z; then centre the start under the origin
        h, hr, hl = b.idx[m['hips']], b.idx[m['hpR']], b.idx[m['hpL']]
        rv = P[0, hr] - P[0, hl]; rv[1] = 0; rv /= np.linalg.norm(rv)
        if aim:
            key, ta = aim.split('@'); fa = int(round((float(ta) - t0) * fps)); fa = min(max(fa, 0), len(t) - 1)
            base = {'wr': 'sh', 'el': 'sh', 'kn': 'hp', 'an': 'hp', 'to': 'hp'}[key[:2]] + key[-1]
            d = P[fa, b.idx[self.m[key]]] - P[fa, b.idx[self.m[base]]]; d[1] = 0; d /= np.linalg.norm(d)
            rv = np.array([-d[2], 0, d[0]])  # the right vector of a body facing d
        yaw = np.arctan2(rv[0], rv[2])  # rotate about y so rv -> +z
        c, s = np.cos(-yaw), np.sin(-yaw); Y = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        if np.linalg.norm(Y @ rv - np.array([0, 0, 1])) > 1e-3: Y = Y.T
        P = np.einsum('ij,fkj->fki', Y, P); R = np.einsum('ij,fkjl->fkil', Y, R)
        P[:, :, [0, 2]] -= P[0, h, [0, 2]]
        if mirror:  # swap sides: the performer's left becomes the game's lead side the other way round
            M = np.diag([1, 1, -1.0]); P = P @ M; R = np.einsum('ij,fkjl,lm->fkim', M, R, M)
        out = {}
        for k, v in self.m.items():
            kk = k
            if mirror and k[-1] in 'RL' and k[:-1] in ('sh', 'el', 'wr', 'knu', 'hp', 'kn', 'an', 'to'): kk = k[:-1] + ('L' if k[-1] == 'R' else 'R')
            j = b.idx[v]; out[kk] = P[:, j]; out[kk + '_R'] = R[:, j]
        return t - t0, out
