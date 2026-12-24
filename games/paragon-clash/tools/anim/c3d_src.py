"""Marker-based mocap source (ACCAD Open Motion Project, Plug-in-Gait style 41-marker set) for the rep pipeline.
Joint centres are estimated from skin markers (hip centres by pelvis-width regression, knees/ankles/elbows offset
medially from the lateral markers, wrists between the two wrist bars); hips, thorax and head frames come from their
marker triads and are calibrated against the subject's T-pose capture so a neutral stance reads as identity.
clip spec: 'file.c3d@t0-t1#<key>@<sec>' as for CMUSrc."""
import os, numpy as np
import c3d_read
from bvh import orient

KEYS = ['hips', 'chest', 'neck', 'head', 'shR', 'elR', 'wrR', 'knuR', 'hpR', 'knR', 'anR', 'toR',
        'shL', 'elL', 'wrL', 'knuL', 'hpL', 'knL', 'anL', 'toL']
FRAMES = ('hips', 'chest', 'head')


def _nrm(v): return v / np.linalg.norm(v, axis=-1, keepdims=True)


def _frame(right, fwd):  # columns X fwd, Y up, Z right (game convention)
    Z = _nrm(right); X = _nrm(fwd - np.sum(fwd * Z, -1, keepdims=True) * Z); Y = np.cross(Z, X)
    return np.stack([X, Y, Z], -1)


def _fill(P):  # linear gap fill per marker
    F = len(P); t = np.arange(F)
    for j in range(P.shape[1]):
        bad = np.isnan(P[:, j, 0])
        if bad.all(): P[:, j] = 0; continue
        if bad.any():
            for a in range(3): P[bad, j, a] = np.interp(t[bad], t[~bad], P[~bad, j, a])
    return P


# rigid neighbours on the same segment: a marker absent from a take is rebuilt from these, using their
# geometry in the reference (T-pose) capture
CLUSTER = {}
for sd in 'RL':
    CLUSTER.update({sd + 'ANK': (sd + 'HEE', sd + 'TOE', sd + 'MT5'), sd + 'HEE': (sd + 'ANK', sd + 'TOE', sd + 'MT5'),
                    sd + 'TOE': (sd + 'HEE', sd + 'ANK', sd + 'MT5'), sd + 'MT5': (sd + 'HEE', sd + 'ANK', sd + 'TOE'),
                    sd + 'KNE': (sd + 'THI', sd + 'SHN', sd + 'ANK'), sd + 'ELB': (sd + 'UPA', sd + 'FRM', sd + 'WRA'),
                    sd + 'WRA': (sd + 'WRB', sd + 'FIN', sd + 'FRM'), sd + 'WRB': (sd + 'WRA', sd + 'FIN', sd + 'FRM'),
                    sd + 'FIN': (sd + 'WRA', sd + 'WRB', sd + 'FRM'), sd + 'SHO': ('C7', 'CLAV', sd + 'UPA'),
                    sd + 'FHD': ('LBHD' if sd == 'R' else 'RBHD', sd + 'BHD', 'LFHD' if sd == 'R' else 'RFHD'),
                    sd + 'BHD': (sd + 'FHD', 'LFHD' if sd == 'R' else 'RFHD', 'LBHD' if sd == 'R' else 'RBHD'),
                    sd + 'FWT': ('LFWT' if sd == 'R' else 'RFWT', sd + 'BWT', 'LBWT' if sd == 'R' else 'RBWT'),
                    sd + 'BWT': (sd + 'FWT', 'LFWT' if sd == 'R' else 'RFWT', 'LBWT' if sd == 'R' else 'RBWT')})
REF = os.environ.get('ACCAD_C3D', '/tmp/claude-0/s/104778397766/scratchpad/dl/accad/') + 'Male2MartialArtsKicks_c3d/male2 Subject Cal 2.c3d'
_ref = {}


def _tri(a, b, c):  # orthonormal frame from three points
    x = _nrm(b - a); z = _nrm(np.cross(x, c - a)); return np.stack([x, np.cross(z, x), z], -1)


def _rebuild(ix, P, name):
    if not _ref:
        l, r, Q = c3d_read.read(REF); q = Q[5].astype(np.float64)
        _ref.update({k.split(':')[-1].upper(): q[i] for i, k in enumerate(l)})
    a, b, c = CLUSTER[name]
    if not all(k in ix for k in (a, b, c)): raise KeyError(f'{name} missing and cannot be rebuilt')
    Fr = _tri(_ref[a], _ref[b], _ref[c]); loc = Fr.T @ (_ref[name] - _ref[a])
    F = _tri(P[:, ix[a]], P[:, ix[b]], P[:, ix[c]])
    return P[:, ix[a]] + np.einsum('fij,j->fi', F, loc)


def solve(lab, P):
    """markers (mm, z up) -> game-axis joint positions (m) and segment rotations"""
    lab = [l.split(':')[-1].upper() for l in lab]; ix = {l: i for i, l in enumerate(lab)}
    P = _fill(P.astype(np.float64).copy())
    for name in CLUSTER:
        if name not in ix:
            P = np.concatenate([P, _rebuild(ix, P, name)[:, None]], 1); ix[name] = P.shape[1] - 1
    P = P / 1000.0
    P = np.stack([P[..., 0], P[..., 2], -P[..., 1]], -1)  # z-up -> y-up, still right-handed
    M = lambda n: P[:, ix[n]]
    up = np.array([0, 1.0, 0])
    J, R = {}, {}
    # pelvis
    A = (M('LFWT') + M('RFWT')) / 2; B = (M('LBWT') + M('RBWT')) / 2
    Rp = _frame(M('RFWT') - M('LFWT'), A - B); w = np.linalg.norm(M('RFWT') - M('LFWT'), axis=-1)[:, None]
    X, Y, Z = Rp[..., 0], Rp[..., 1], Rp[..., 2]
    for sd, sg in (('R', 1), ('L', -1)):
        J['hp' + sd] = A + sg * 0.36 * w * Z - 0.19 * w * X - 0.30 * w * Y
    J['hips'] = (J['hpR'] + J['hpL']) / 2 + 0.06 * w * Y; R['hips'] = Rp
    # thorax / head
    top = (M('C7') + M('CLAV')) / 2; bot = (M('T10') + M('STRN')) / 2
    fwd = (M('CLAV') + M('STRN')) / 2 - (M('C7') + M('T10')) / 2
    Yt = _nrm(top - bot); Zt = _nrm(np.cross(fwd, Yt)); R['chest'] = _frame(Zt, np.cross(Yt, Zt))
    J['chest'] = bot + 0.25 * (top - bot); J['neck'] = top + 0.03 * Yt
    hf = (M('LFHD') + M('RFHD')) / 2; hb = (M('LBHD') + M('RBHD')) / 2
    R['head'] = _frame((M('RFHD') + M('RBHD')) / 2 - (M('LFHD') + M('LBHD')) / 2, hf - hb)
    J['head'] = (hf + hb) / 2 - 0.06 * R['head'][..., 1]
    Zc = R['chest'][..., 2]
    for sd, sg in (('R', 1), ('L', -1)):
        J['sh' + sd] = M(sd + 'SHO') - 0.05 * Yt - sg * 0.01 * Zc
        J['wr' + sd] = (M(sd + 'WRA') + M(sd + 'WRB')) / 2
        J['knu' + sd] = M(sd + 'FIN')
        mid = (J['sh' + sd] + J['wr' + sd]) / 2
        J['el' + sd] = M(sd + 'ELB') + 0.03 * _nrm(mid - M(sd + 'ELB'))
        J['kn' + sd] = M(sd + 'KNE') - sg * 0.05 * Z
        f = M(sd + 'TOE') - M(sd + 'HEE'); f[:, 1] = 0; rt = _nrm(np.cross(_nrm(f), up))
        J['an' + sd] = M(sd + 'ANK') - sg * 0.035 * rt
        J['to' + sd] = M(sd + 'TOE')
    return J, R


class C3DSrc:
    anY = None

    def __init__(self, cal):
        self.m = {k: k for k in KEYS}; self._c = {}; self._st = {}
        lab, rate, P = c3d_read.read(cal); J, R = solve(lab, P)
        f = len(P) // 2 if len(P) < 20 else 5  # T-pose: early frame
        Jc = {k: v[f:f + 1] for k, v in J.items()}; Rc = {k: v[f:f + 1] for k, v in R.items()}
        t, o = self._orient(np.zeros(1), 0, 30, Jc, Rc, '', False)
        self.rest = {k: o[k][0] for k in KEYS}
        self.restR = {k: (o[k + '_R'][0] if k in FRAMES else np.eye(3)) for k in KEYS}
        r = self.rest; self.leg = np.linalg.norm(r['hpR'] - r['knR']) + np.linalg.norm(r['knR'] - r['anR'])

    def _orient(self, t, t0, fps, J, R, aim, mirror):
        idx = {k: i for i, k in enumerate(KEYS)}
        P = np.stack([J[k] for k in KEYS], 1)
        RR = np.stack([R[k] if k in R else np.broadcast_to(np.eye(3), (len(P), 3, 3)) for k in KEYS], 1)
        return orient(t, t0, fps, P, RR, idx, self.m, aim, mirror)

    def frames(self, clip, fps=30, mirror=False):
        clip, _, aim = clip.partition('#'); fn, _, rng = clip.partition('@')
        if fn not in self._c: self._c[fn] = c3d_read.read(fn)
        lab, rate, P = self._c[fn]; n = len(P)
        t0, t1 = (0, (n - 1) / rate) if not rng else map(float, rng.split('-'))
        t = np.arange(t0, t1 + 1e-9, 1 / fps); fr = np.clip(t * rate, 0, n - 1)
        i0 = np.floor(fr).astype(int); i1 = np.minimum(i0 + 1, n - 1); u = (fr - i0)[:, None, None]
        Pm = P[i0] * (1 - u) + P[i1] * u
        Pm[np.isnan(P[i0]) | np.isnan(P[i1])] = np.nan
        J, R = solve(lab, Pm)
        if self.anY is not None:
            if fn not in self._st:
                Jf, _ = solve(lab, P[::12]); self._st[fn] = float(np.percentile(np.minimum(Jf['anR'][:, 1], Jf['anL'][:, 1]), 3))
            dy = self.anY * self.leg - self._st[fn]
            for k in J: J[k] = J[k] + np.array([0, dy, 0])
        return self._orient(t, t0, fps, J, R, aim, mirror)
