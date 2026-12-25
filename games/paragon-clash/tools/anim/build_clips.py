# Paragon Clash: bake CC0 mocap (Quaternius UAL1/UAL2) + hand-keyed moves into the game's compact pose format.
# Space: character-local, +x forward, +y up, +z the character's right (the near-camera side in game), units = leg length.
# Per frame, 42 channels: hip(3) qP(4) qC(4) qH(4) chestDir(3) armDirs R.E R.H L.E L.H (12) ankles R L (6) kneePoles R L (6)
# Run: python3 -I build_clips.py <outdir>
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from rep import mocap, consts, src
from gltfanim import qmul

FPS = 30
C = consts()
TH, SH = C['th'], C['sh']
HP_OFF = np.array(C['hip_to_hp'])  # hips joint -> right hip joint (rest)


def nrm(v):
    v = np.asarray(v, float); return v / np.linalg.norm(v)


def qaxis(ax, deg):
    a = np.radians(deg) / 2; ax = nrm(ax); return np.array([*(ax * np.sin(a)), np.cos(a)])


def qrot(q, v):
    x, y, z, w = q; u = np.array([x, y, z]); v = np.asarray(v, float)
    return v + 2 * np.cross(u, np.cross(u, v) + w * v)


def slerp(a, b, t):
    a = np.asarray(a, float); b = np.asarray(b, float)
    if np.dot(a, b) < 0: b = -b
    d = np.clip(np.dot(a, b), -1, 1)
    if d > 0.9995: r = a + (b - a) * t; return r / np.linalg.norm(r)
    th = np.arccos(d); return (np.sin((1 - t) * th) * a + np.sin(t * th) * b) / np.sin(th)


def vslerp(a, b, t):
    a = nrm(a); b = nrm(b); d = np.clip(np.dot(a, b), -1, 1)
    if d > 0.9995: return nrm(a + (b - a) * t)
    if d < -0.999: b = nrm(b + np.array([0, 0.05, 0]))
    th = np.arccos(np.clip(np.dot(a, b), -1, 1)); return nrm((np.sin((1 - t) * th) * a + np.sin(t * th) * b) / np.sin(th))


def Q(yaw=0, pitch=0, roll=0):
    # yaw about +y (+ turns the lead/far side back), pitch: + leans BACK (about +z), roll about +x
    return qmul(qmul(qaxis([0, 1, 0], yaw), qaxis([0, 0, 1], pitch)), qaxis([1, 0, 0], roll))


class Pose:
    """hip, qP, qC, qH, arm dirs a[side][seg], ankles an[side], knee poles kp[side]; side 'R' (near/rear) or 'L' (far/lead)"""
    def __init__(s): pass

    def copy(s):
        p = Pose(); p.hip = s.hip.copy(); p.qP = s.qP.copy(); p.qC = s.qC.copy(); p.qH = s.qH.copy(); p.cD = s.cD.copy()
        p.a = {k: v.copy() for k, v in s.a.items()}; p.an = {k: v.copy() for k, v in s.an.items()}; p.kp = {k: v.copy() for k, v in s.kp.items()}
        return p

    def hp(s, sd):
        o = HP_OFF.copy()
        if sd == 'L': o[2] = -o[2]
        return s.hip + qrot(s.qP, o)

    # editing helpers --------------------------------------------------------
    def turn_upper(s, q):  # rotate chest, arms and head together (world-space delta)
        s.qC = qmul(q, s.qC); s.qH = qmul(q, s.qH); s.cD = qrot(q, s.cD)
        for k in s.a: s.a[k] = qrot(q, s.a[k])
        return s

    def turn_pelvis(s, q):
        s.qP = qmul(q, s.qP); return s

    def move(s, dx=0, dy=0, dz=0):
        s.hip = s.hip + np.array([dx, dy, dz]); return s

    def arm(s, sd, E=None, H=None):
        if E is not None: s.a[sd + 'E'] = nrm(E)
        if H is not None: s.a[sd + 'H'] = nrm(H)
        return s

    def foot(s, sd, pos=None, d=None, pole=None):
        if pos is not None: s.an[sd] = np.asarray(pos, float)
        if d is not None: s.an[sd] = s.an[sd] + np.asarray(d, float)
        if pole is not None: s.kp[sd] = nrm(pole)
        return s

    def head(s, pitch=0, yaw=0):
        s.qH = qmul(Q(yaw=yaw, pitch=pitch), s.qH); return s

    def shoulder(s, sd):
        # approximate: chest joint from pelvis, shoulder from chest (rest offsets)
        r = src('ual1').rest; L = src('ual1').leg
        ch = s.hip + s.cD * np.linalg.norm(r['chest'] - r['hips']) / L
        return ch + qrot(s.qC, (r['sh' + sd] - r['chest']) / L)

    def reach(s, sd, wrist, pole):
        # arm IK: wrist position (char space) with elbow toward pole
        sh = s.shoulder(sd); ua, fa = C['ua'], C['fa']
        Dv = np.asarray(wrist, float) - sh; d = np.clip(np.linalg.norm(Dv), abs(ua - fa) + 1e-3, ua + fa - 1e-3); Dn = Dv / np.linalg.norm(Dv)
        al = (ua * ua - fa * fa + d * d) / (2 * d); h = np.sqrt(max(0, ua * ua - al * al))
        b = np.asarray(pole, float) - np.dot(pole, Dn) * Dn; b = nrm(b)
        el = sh + Dn * al + b * h; wr = sh + Dn * d
        s.a[sd + 'E'] = nrm(el - sh); s.a[sd + 'H'] = nrm(wr - el); return s


def from_rep(r, f):
    p = Pose(); p.hip = r['hip'][f].copy(); p.qP = r['qP'][f].copy(); p.qC = r['qC'][f].copy(); p.qH = r['qH'][f].copy(); p.cD = r['cD'][f].copy()
    J = r['_j']
    p.a = {sd + sg: r[sd + sg][f].copy() for sd in 'RL' for sg in 'EH'}
    p.an = {sd: J['an' + sd][f].copy() for sd in 'RL'}
    p.kp = {sd: r[sd + 'K'][f].copy() for sd in 'RL'}
    return p


def lerp_pose(a, b, t):
    p = Pose(); p.hip = a.hip + (b.hip - a.hip) * t
    p.qP = slerp(a.qP, b.qP, t); p.qC = slerp(a.qC, b.qC, t); p.qH = slerp(a.qH, b.qH, t); p.cD = vslerp(a.cD, b.cD, t)
    p.a = {k: vslerp(a.a[k], b.a[k], t) for k in a.a}
    p.an = {k: a.an[k] + (b.an[k] - a.an[k]) * t for k in a.an}
    p.kp = {k: vslerp(a.kp[k], b.kp[k], t) for k in a.kp}
    return p


EASE = {'lin': lambda u: u, 'in': lambda u: u * u, 'out': lambda u: 1 - (1 - u) ** 2,
        'smooth': lambda u: u * u * (3 - 2 * u), 'snap': lambda u: 1 - (1 - u) ** 3, 'slow': lambda u: u ** 2.4}


def keyed(keys):
    """keys: list of (frame, Pose, ease-into-this-key). Returns list of Poses per frame (inclusive)."""
    out = []
    for i in range(len(keys) - 1):
        f0, p0, _ = keys[i]; f1, p1, e = keys[i + 1]
        for f in range(f0, f1):
            u = (f - f0) / (f1 - f0); out.append(lerp_pose(p0, p1, EASE[e](u)))
    out.append(keys[-1][1].copy())
    return out


def mocap_poses(lib, clip, a=0, b=None, step=1.0):
    r = mocap(lib, clip); n = r['n']; b = n - 1 if b is None else b
    out = []; t = float(a)
    while t <= b + 1e-6:
        f0 = int(np.floor(t)); f1 = min(n - 1, f0 + 1); u = t - f0
        out.append(lerp_pose(from_rep(r, f0), from_rep(r, f1), u)); t += step
    return out


def layer(upper, lower, follow_chest=True):
    """upper body (chest, head, arms) of `upper` on the hips/legs of `lower`. If follow_chest, the upper body
    keeps its pose relative to the lower clip's chest."""
    out = []
    n = max(len(upper), len(lower))
    for i in range(n):
        u = upper[min(i, len(upper) - 1)]; l = lower[min(i, len(lower) - 1)]
        p = l.copy()
        if follow_chest:
            # rotation that carries the upper clip's chest onto the lower clip's chest, applied to arms/head
            p.qC = u.qC.copy(); p.qH = u.qH.copy(); p.cD = u.cD.copy(); p.a = {k: v.copy() for k, v in u.a.items()}
        else:
            p.qC = u.qC.copy(); p.qH = u.qH.copy(); p.a = {k: v.copy() for k, v in u.a.items()}
        out.append(p)
    return out


def ik_leg(hp, an, pole):
    Dv = an - hp; d0 = np.linalg.norm(Dv); d = np.clip(d0, abs(TH - SH) + 1e-3, TH + SH - 1e-3); Dn = Dv / d0
    al = (TH * TH - SH * SH + d * d) / (2 * d); h = np.sqrt(max(0, TH * TH - al * al))
    b = pole - np.dot(pole, Dn) * Dn
    if np.linalg.norm(b) < 1e-4: b = np.array([1.0, 0, 0]) - Dn[0] * Dn
    b = nrm(b); kn = hp + Dn * al + b * h; a2 = hp + Dn * d
    return nrm(kn - hp), nrm(a2 - kn), a2


def finalize(p):
    """channels for one pose (also re-derives knee poles from IK so blending stays stable)"""
    ch = list(p.hip) + list(p.qP) + list(p.qC) + list(p.qH) + list(nrm(p.cD))
    for k in ['RE', 'RH', 'LE', 'LH']: ch += list(nrm(p.a[k]))
    an_out, kp_out = [], []
    for sd in 'RL':
        dK, dF, a2 = ik_leg(p.hp(sd), p.an[sd], p.kp[sd])
        an_out += list(p.an[sd]); kp_out += list(dK)
    return ch + an_out + kp_out


# ---------------------------------------------------------------- base poses
GUARD = from_rep(mocap('ual1', 'Punch_Jab'), 0)
HX0 = float(GUARD.hip[0])
G = lambda: GUARD.copy()


def rehip(p, h):
    d = np.asarray(h, float) - p.hip; p.hip = p.hip + d
    for sd in 'RL': p.an[sd] = p.an[sd] + d
    return p


def planted(p, ref=None):
    ref = ref or GUARD
    for sd in 'RL': p.an[sd] = ref.an[sd].copy()
    return p


def loopify(poses, blend=6):
    # cross-fade the tail into the head so the loop is seamless
    n = len(poses); out = [q.copy() for q in poses]
    for i in range(blend):
        t = (i + 1) / (blend + 1)
        out[n - blend + i] = lerp_pose(poses[n - blend + i], poses[i] if False else poses[0], t)
    return out


CLIPS = {}  # name -> dict(frames=[Pose], loop, meta)


def add(name, frames, loop=False, src_='', **meta):
    CLIPS[name] = dict(frames=frames, loop=loop, src=src_, meta=meta)


# ---- fight idle: guard with a boxer's bounce (hand-keyed on the mocap guard), 32 frames = two bounces
def fight_idle():
    out = []
    n = 32
    for i in range(n):
        ph = 2 * np.pi * i / n
        b = np.cos(2 * ph)                      # two bounces per loop
        p = G()
        p.move(dx=0.008 * np.sin(ph), dy=-0.022 * (1 - b) / 2 - 0.004, dz=0.006 * np.sin(ph))
        p.turn_pelvis(Q(yaw=2.5 * np.sin(ph)))
        p.turn_upper(Q(yaw=3.5 * np.sin(ph + 0.4), pitch=-1.8 * (1 - b) / 2))
        # hands bob a beat behind the body
        lag = np.cos(2 * ph - 0.7)
        for sd, amp in (('R', 1.0), ('L', 0.8)):
            p.a[sd + 'H'] = qrot(Q(pitch=-4 * amp * lag), p.a[sd + 'H'])
            p.a[sd + 'E'] = qrot(Q(roll=(2 if sd == 'R' else -2) * lag), p.a[sd + 'E'])
        p.head(pitch=1.2 * (1 - b) / 2)
        planted(p); out.append(p)
    return out


add('idle', fight_idle(), loop=True, src_='hand-keyed on UAL1 Punch_Jab guard')

# ---- relaxed idle (intro start) and fight-stance entry
add('relax', mocap_poses('ual1', 'Idle_Loop'), loop=True, src_='UAL1 Idle_Loop')
add('enter', mocap_poses('ual1', 'Punch_Enter'), src_='UAL1 Punch_Enter')

# ---- fight walk: Walk_Loop legs/hips with a lowered, shorter stride and the guard upper body
def fight_walk():
    W = mocap_poses('ual1', 'Walk_Loop')[:-1]
    r = mocap('ual1', 'Walk_Loop'); J = r['_j']
    hipm = np.mean([w.hip for w in W], axis=0)
    out = []
    for w in W:
        p = w.copy()
        # lower the hips to the guard height, halve the stride and keep the stance width
        p.hip = np.array([HX0 + (w.hip[0] - hipm[0]) * 0.5, GUARD.hip[1] + (w.hip[1] - hipm[1]) * 0.8, GUARD.hip[2] + (w.hip[2] - hipm[2]) * 0.5])
        for sd in 'RL':
            a = w.an[sd] - np.array([hipm[0], 0, 0])
            g = GUARD.an[sd]
            p.an[sd] = np.array([HX0 + a[0] * 0.55 + (g[0] - HX0) * 0.35, a[1] * 0.75 + g[1] * 0.25, g[2] * 0.8 + a[2] * 0.2])
            p.kp[sd] = nrm(w.kp[sd] + np.array([0.3, 0, 0]))
        p.qP = slerp(GUARD.qP, w.qP, 0.6)
        u = G(); bob = Q(yaw=np.degrees(2 * np.arctan2(w.qC[1], w.qC[3])) * 0.25)
        u.turn_upper(bob)
        p.qC, p.qH, p.a, p.cD = u.qC, u.qH, u.a, u.cD
        out.append(p)
    return out


add('walk', fight_walk(), loop=True, src_='UAL1 Walk_Loop (legs) + guard')

# ---- crouch (hand-keyed from guard), block, crouch block
def crouch_pose():
    p = G(); p.move(dx=-0.02, dy=-0.34)
    p.turn_pelvis(Q(pitch=-12)); p.turn_upper(Q(pitch=-16, yaw=4)); p.head(pitch=10)
    p.foot('L', d=[0.06, 0, -0.04], pole=[1, 0.2, -0.2]); p.foot('R', d=[-0.06, 0, 0.05], pole=[1, 0.1, 0.4])
    return p


def block_arms(p):
    # forearms up in front of the face, elbows tucked
    p.reach('L', p.hip + np.array([0.34, 0.70, -0.08]), [0.3, -1, -0.4])
    p.reach('R', p.hip + np.array([0.30, 0.64, 0.10]), [0.3, -1, 0.4])
    return p


CR = crouch_pose()
crl = []
for i in range(40):
    ph = 2 * np.pi * i / 40; p = CR.copy(); p.move(dy=-0.012 * (1 - np.cos(ph)) / 2); p.turn_upper(Q(pitch=-1.5 * (1 - np.cos(ph)) / 2)); crl.append(p)
add('crouch', crl, loop=True, src_='hand-keyed')
BL = G(); BL.move(dx=-0.02, dy=-0.03); BL.turn_upper(Q(pitch=-8, yaw=-6)); BL.head(pitch=8); block_arms(BL); planted(BL)
add('block', [BL, BL.copy()], src_='hand-keyed')
CB = CR.copy(); CB.turn_upper(Q(pitch=-6)); block_arms(CB)
add('cblock', [CB, CB.copy()], src_='hand-keyed')

# ---- punches (mocap): contact = frame of furthest reach
def contact(lib, clip, side):
    r = mocap(lib, clip); J = r['_j']; reach = J['wr' + side][:, 0] - J['hips'][:, 0]
    return int(np.argmax(reach)), r['n']


cj, nj = contact('ual1', 'Punch_Jab', 'L')
add('jab', mocap_poses('ual1', 'Punch_Jab'), src_='UAL1 Punch_Jab', c=cj, h=cj + 2, e=nj - 1, limb='hL')
cc, nc = contact('ual1', 'Punch_Cross', 'R')
add('cross', mocap_poses('ual1', 'Punch_Cross'), src_='UAL1 Punch_Cross', c=cc, h=cc + 3, e=nc - 1, limb='hR')

# ---- crouching jab: Punch_Jab upper body on the crouch
up = mocap_poses('ual1', 'Punch_Jab'); low = []
for i, u in enumerate(up):
    p = CR.copy(); d = qmul(Q(pitch=-10), qmul(u.qC, np.array([*-GUARD.qC[:3], GUARD.qC[3]])))
    p.qC = qmul(d, GUARD.qC); p.qH = qmul(d, GUARD.qH); p.qH = qmul(Q(pitch=10), p.qH); p.cD = qrot(Q(pitch=-6), CR.cD)
    p.a = {k: qrot(qmul(Q(pitch=-10), np.array([0, 0, 0, 1.0])), v) for k, v in u.a.items()}
    low.append(p)
add('low', low, src_='UAL1 Punch_Jab on hand-keyed crouch', c=cj, h=cj + 2, e=nj - 1, limb='hL')

# ---- lead hook (hand-keyed; the mocap Melee_Hook is a rear-hand lunge)
def hook():
    k0 = G()
    k1 = G().move(dx=0.02, dy=-0.04, dz=-0.02).turn_pelvis(Q(yaw=12)).turn_upper(Q(yaw=22, pitch=-6))
    k1.reach('L', k1.hip + np.array([0.18, 0.72, -0.30]), [0, -0.3, -1]); planted(k1)
    k2 = G().move(dx=0.06, dy=-0.06, dz=-0.03).turn_pelvis(Q(yaw=-30)).turn_upper(Q(yaw=-45, pitch=-8))
    k2.arm('L', E=[0.62, 0.02, -0.78], H=[0.30, 0.04, 0.95]); k2.reach('R', k2.hip + np.array([0.22, 0.66, 0.16]), [0.2, -1, 0.5]); k2.head(pitch=6); planted(k2)
    k2.foot('R', d=[0.0, 0.03, 0]);
    k3 = G().move(dx=0.07, dy=-0.07, dz=-0.03).turn_pelvis(Q(yaw=-38)).turn_upper(Q(yaw=-58, pitch=-9))
    k3.arm('L', E=[0.80, 0.0, -0.60], H=[0.10, 0.02, 0.99]); k3.a['RE'], k3.a['RH'] = k2.a['RE'], k2.a['RH']; planted(k3); k3.foot('R', d=[0.0, 0.03, 0])
    k4 = G().move(dx=0.03, dy=-0.04).turn_pelvis(Q(yaw=-15)).turn_upper(Q(yaw=-20, pitch=-4)); planted(k4)
    return keyed([(0, k0, 'lin'), (4, k1, 'smooth'), (7, k2, 'snap'), (9, k3, 'out'), (14, k4, 'smooth'), (20, G(), 'smooth')])


add('hook', hook(), src_='hand-keyed', c=7, h=9, e=20, limb='hL')

# ---- lead kick: load, chamber, snap, hold, re-chamber, set down (hand-keyed)
def kick():
    k0 = G()
    hpL = GUARD.hp('L')
    k1 = G().move(dx=-0.05, dy=-0.04, dz=0.04).turn_upper(Q(pitch=-4)); planted(k1); k1.foot('L', d=[-0.03, 0.06, 0.02], pole=[1, 0.4, -0.2])
    k2 = G().move(dx=-0.07, dy=-0.02, dz=0.05).turn_pelvis(Q(yaw=-22, pitch=8)).turn_upper(Q(yaw=-10, pitch=6)); planted(k2)
    k2.foot('L', pos=[hpL[0] + 0.30, hpL[1] - 0.30, -0.12], pole=[1, 1.2, -0.2])
    k2.arm('R', E=[-0.2, -0.85, 0.45], H=[0.35, 0.6, 0.2]); k2.head(pitch=-4)
    k3 = G().move(dx=-0.10, dy=-0.01, dz=0.05).turn_pelvis(Q(yaw=-45, pitch=16)).turn_upper(Q(yaw=-22, pitch=20)); planted(k3)
    k3.foot('L', pos=[hpL[0] + 0.98, hpL[1] + 0.02, -0.04], pole=[0, 1, 0.3])
    k3.arm('R', E=[-0.55, -0.75, 0.35], H=[-0.2, -0.9, 0.35]); k3.arm('L', E=[0.55, -0.55, -0.62], H=[0.45, 0.85, 0.25]); k3.head(pitch=-14)
    k4 = k3.copy(); k4.foot('L', d=[0.03, 0.01, 0]); k4.turn_upper(Q(pitch=2))
    k5 = k2.copy(); k5.foot('L', d=[0.04, 0.02, 0])
    k6 = G().move(dx=0.0, dy=-0.05); planted(k6); k6.foot('L', d=[0.03, 0, 0])
    return keyed([(0, k0, 'lin'), (3, k1, 'smooth'), (6, k2, 'smooth'), (8, k3, 'snap'), (10, k4, 'lin'), (14, k5, 'smooth'), (18, k6, 'smooth'), (22, G(), 'smooth')])


add('kick', kick(), src_='hand-keyed', c=8, h=10, e=22, limb='fL')

# ---- sweep: drop, lead leg arcs along the floor from the side to the front and past (hand-keyed)
def sweep():
    k0 = G()
    def low(yaw_p, yaw_c, dx=-0.06):
        p = G().move(dx=dx, dy=-0.46, dz=0.06).turn_pelvis(Q(yaw=yaw_p, pitch=-18)).turn_upper(Q(yaw=yaw_c, pitch=-38)); p.head(pitch=26)
        p.foot('R', d=[-0.06, 0, 0.06], pole=[1, 0.1, 0.5])
        p.reach('R', p.hip + np.array([0.42, -0.38, 0.22]), [-0.3, 0.3, 1])  # rear hand to the floor
        p.arm('L', E=[-0.1, -0.5, -0.86], H=[0.2, -0.3, -0.93])               # lead arm out for balance
        return p
    k1 = low(18, 14); k1.foot('L', pos=[HX0 - 0.10, 0.13, -0.78], pole=[0, 1, 0])
    k2 = low(0, -5); k2.foot('L', pos=[HX0 + 0.45, 0.13, -0.80], pole=[0, 1, 0])
    k3 = low(-42, -25, dx=-0.08); k3.foot('L', pos=[HX0 + 0.92, 0.13, -0.22], pole=[0, 1, 0])
    k4 = low(-62, -38, dx=-0.08); k4.foot('L', pos=[HX0 + 0.86, 0.13, 0.20], pole=[0, 1, 0])
    k5 = low(-25, -15); k5.foot('L', pos=[HX0 + 0.35, 0.13, -0.18], pole=[1, 0.3, -0.2])
    k6 = G().move(dy=-0.18).turn_upper(Q(pitch=-10)); planted(k6)
    return keyed([(0, k0, 'lin'), (4, k1, 'out'), (7, k2, 'in'), (9, k3, 'lin'), (11, k4, 'out'), (15, k5, 'smooth'), (20, k6, 'smooth'), (25, G(), 'smooth')])


add('sweep', sweep(), src_='hand-keyed', c=9, h=11, e=25, limb='fL')

# ---- lead uppercut: dip, drive up through the legs, fist rises past the face (hand-keyed)
def uppercut():
    k0 = G()
    k1 = G().move(dx=0.03, dy=-0.12, dz=-0.04).turn_pelvis(Q(yaw=10, pitch=-6)).turn_upper(Q(yaw=12, pitch=-16, roll=8)); planted(k1)
    k1.reach('L', k1.hip + np.array([0.26, 0.22, -0.18]), [-0.3, -1, -0.6]); k1.head(pitch=10)
    k2 = G().move(dx=0.05, dy=-0.03, dz=-0.03).turn_pelvis(Q(yaw=-14)).turn_upper(Q(yaw=-22, pitch=-2)); planted(k2)
    k2.reach('L', k2.hip + np.array([0.36, 0.62, -0.08]), [0, -1, -0.5])
    k3 = G().move(dx=0.05, dy=0.06, dz=-0.02).turn_pelvis(Q(yaw=-24, pitch=6)).turn_upper(Q(yaw=-34, pitch=12)); planted(k3)
    k3.arm('L', E=[0.42, 0.88, -0.2], H=[0.05, 0.99, 0.1]); k3.reach('R', k3.hip + np.array([0.18, 0.68, 0.16]), [0.2, -1, 0.5]); k3.head(pitch=-12)
    k3.foot('R', d=[0, 0.05, 0])
    k4 = k3.copy(); k4.move(dy=0.01); k4.turn_upper(Q(pitch=3))
    k5 = G().move(dy=-0.06).turn_upper(Q(yaw=-10)); planted(k5)
    return keyed([(0, k0, 'lin'), (4, k1, 'smooth'), (7, k2, 'in'), (9, k3, 'snap'), (11, k4, 'lin'), (16, k5, 'smooth'), (21, G(), 'smooth')])


add('up', uppercut(), src_='hand-keyed', c=9, h=11, e=21, limb='hL')

# ---- jumps (mocap) and the hand-keyed flying kick
jstart = mocap_poses('ual2', 'NinjaJump_Start', 3, 14)
add('jump', jstart, src_='UAL2 NinjaJump_Start')
TUCK = mocap_poses('ual2', 'NinjaJump_Idle_Loop')
add('air', TUCK[:-1], loop=True, src_='UAL2 NinjaJump_Idle_Loop')
add('land', mocap_poses('ual2', 'NinjaJump_Land', 3, 20), src_='UAL2 NinjaJump_Land')


def airkick():
    t = TUCK[0]
    hp = t.hp('L')
    k1 = t.copy(); k1.turn_upper(Q(pitch=8)); k1.foot('L', pos=[hp[0] + 0.25, hp[1] - 0.28, -0.12], pole=[1, 1, 0])
    k1.foot('R', pos=[hp[0] - 0.32, hp[1] - 0.55, 0.14], pole=[1, -0.2, 0.2])
    k2 = t.copy(); k2.turn_pelvis(Q(yaw=-40, pitch=18)).turn_upper(Q(yaw=-18, pitch=24)); k2.head(pitch=-16)
    k2.foot('L', pos=[hp[0] + 0.80, hp[1] - 0.55, -0.05], pole=[0, 1, 0.2])
    k2.foot('R', pos=[hp[0] - 0.30, hp[1] - 0.52, 0.15], pole=[1, -0.3, 0.2])
    k2.arm('L', E=[0.55, -0.3, -0.75], H=[0.5, 0.8, 0.3]); k2.arm('R', E=[-0.6, -0.55, 0.55], H=[-0.4, -0.85, 0.3])
    k3 = k2.copy(); k3.foot('L', d=[0.03, -0.02, 0])
    return keyed([(0, t.copy(), 'lin'), (3, k1, 'smooth'), (6, k2, 'snap'), (12, k3, 'lin'), (17, t.copy(), 'smooth')])


add('airK', airkick(), src_='hand-keyed on UAL2 NinjaJump_Idle_Loop', c=6, h=12, e=17, limb='fL')
# air punch: Punch_Jab upper body over the tuck
ap = []
for i, u in enumerate(mocap_poses('ual1', 'Punch_Jab')):
    p = TUCK[0].copy(); p.qC = qmul(Q(pitch=-8), u.qC); p.qH = u.qH.copy(); p.cD = qrot(Q(pitch=-8), u.cD); p.a = {k: qrot(Q(pitch=-14), v) for k, v in u.a.items()}; ap.append(p)
add('airP', ap, src_='UAL1 Punch_Jab over UAL2 NinjaJump_Idle_Loop', c=cj, h=cj + 3, e=nj - 1, limb='hL')

# ---- two-hand blast (projectile specials, grab): chamber at the rear hip, thrust both palms (hand-keyed)
def cast():
    k1 = G().move(dx=-0.05, dy=-0.06, dz=0.03).turn_pelvis(Q(yaw=20)).turn_upper(Q(yaw=35, pitch=-6)); planted(k1)
    k1.reach('R', k1.hip + np.array([-0.18, 0.30, 0.28]), [-1, -0.3, 0.3]); k1.reach('L', k1.hip + np.array([-0.08, 0.36, 0.20]), [-0.5, -1, -0.2])
    k2 = G().move(dx=0.08, dy=-0.07, dz=-0.02).turn_pelvis(Q(yaw=-20)).turn_upper(Q(yaw=-25, pitch=-8)); planted(k2); k2.foot('R', d=[0.02, 0.02, 0])
    k2.reach('R', k2.hip + np.array([0.78, 0.55, 0.04]), [0, -1, 0.6]); k2.reach('L', k2.hip + np.array([0.80, 0.68, -0.06]), [0, -1, -0.6])
    k3 = k2.copy(); k3.move(dx=0.01)
    return keyed([(0, G(), 'lin'), (6, k1, 'smooth'), (9, k2, 'snap'), (13, k3, 'lin'), (22, G(), 'smooth')])


add('cast', cast(), src_='hand-keyed', c=9, h=13, e=22, limb='hb')
oc = mocap('ual2', 'OverhandThrow')
add('throw', mocap_poses('ual2', 'OverhandThrow'), src_='UAL2 OverhandThrow', c=13, h=15, e=oc['n'] - 1, limb='hR')

# ---- reactions (mocap)
add('hitH', mocap_poses('ual1', 'Hit_Head'), src_='UAL1 Hit_Head')
add('hitC', mocap_poses('ual1', 'Hit_Chest'), src_='UAL1 Hit_Chest')
kb = mocap_poses('ual2', 'Hit_Knockback')
# airborne part: engine owns height and drift, so take the clip's vertical/horizontal travel out
for i, p in enumerate(kb[:9]):
    w = min(1, i / 2)
    rehip(p, np.array([HX0 + (p.hip[0] - HX0) * (1 - w), GUARD.hip[1] * w + p.hip[1] * (1 - w), p.hip[2]]))
add('knock', kb, src_='UAL2 Hit_Knockback', land=8)
add('ko', mocap_poses('ual1', 'Death01'), src_='UAL1 Death01')
add('getup', mocap_poses('ual2', 'LayToIdle'), src_='UAL2 LayToIdle')

# ---- dashes
spr = mocap_poses('ual1', 'Sprint_Loop')
dashF = []
for i, s in enumerate(spr[:13]):
    p = s.copy(); u = G().turn_upper(Q(pitch=-14)); p.qC, p.qH, p.a, p.cD = u.qC, u.qH, u.a, u.cD
    p.hip = np.array([HX0 + (s.hip[0] - spr[0].hip[0]) * 0.5, s.hip[1] - 0.06, s.hip[2]])
    for sd in 'RL': p.an[sd] = s.an[sd] - np.array([spr[0].hip[0] - HX0, 0.06 * 0, 0])
    dashF.append(p)
add('dashF', dashF, src_='UAL1 Sprint_Loop (legs) + guard')


def backdash():
    k1 = G().move(dx=0.02, dy=-0.10).turn_upper(Q(pitch=-8)); planted(k1)
    k2 = G().move(dx=-0.06, dy=0.04).turn_upper(Q(pitch=8)); k2.foot('L', pos=GUARD.an['L'] + [-0.12, 0.22, 0], pole=[1, 0, 0]); k2.foot('R', pos=GUARD.an['R'] + [0.05, 0.16, 0], pole=[1, 0, 0.3])
    k3 = G().move(dy=-0.09).turn_upper(Q(pitch=-6)); planted(k3)
    return keyed([(0, G(), 'lin'), (3, k1, 'smooth'), (7, k2, 'out'), (11, k3, 'in'), (16, G(), 'smooth')])


add('dashB', backdash(), src_='hand-keyed')

# ---- win: lead fist pumped overhead, chest open, chin up (hand-keyed on the relaxed idle)
def win():
    R0 = mocap_poses('ual1', 'Idle_Loop')[0]
    k1 = G().move(dy=-0.08).turn_upper(Q(pitch=-10, yaw=10)); planted(k1)
    k1.reach('L', k1.hip + np.array([0.15, 0.55, -0.2]), [0.2, -1, -0.6])
    k2 = R0.copy(); k2.move(dy=0.02).turn_upper(Q(yaw=18, pitch=8)); k2.head(pitch=-12)
    k2.arm('L', E=[0.12, 0.97, -0.2], H=[0.04, 0.99, 0.12]); k2.reach('R', k2.hip + np.array([0.04, 0.22, 0.30]), [-0.4, 0.2, 1])
    k3 = k2.copy(); k3.move(dy=-0.015); k3.arm('L', H=[0.15, 0.97, 0.15]); k3.head(pitch=4)
    return keyed([(0, G(), 'lin'), (6, k1, 'smooth'), (11, k2, 'snap'), (16, k3, 'smooth'), (24, k2.copy(), 'smooth')])


add('win', win(), src_='hand-keyed on UAL1 Idle_Loop')
add('winLoop', mocap_poses('ual2', 'Idle_FoldArms_Loop'), loop=True, src_='UAL2 Idle_FoldArms_Loop')


# ---------------------------------------------------------------- fight moves, round 2 (hand-keyed unless noted)
# Real techniques: overhand right, rear power uppercut, rear roundhouse, spinning back kick, flying knee,
# double-leg takedown with ground strikes. Units: leg length; +x toward the opponent; R = rear/near, L = lead/far.
HIP0 = GUARD.hip.copy()

# ---- overhand right: load the rear shoulder, loop the fist over the top (elbow high), roll the torso down through it
def overhand():
    k1 = G().move(dx=-0.04, dy=-0.04, dz=0.03).turn_pelvis(Q(yaw=18)).turn_upper(Q(yaw=30, pitch=4)); planted(k1)
    k1.reach('R', k1.hip + np.array([-0.06, 0.80, 0.28]), [-0.5, 0.7, 0.6]); k1.reach('L', k1.hip + np.array([0.30, 0.72, -0.10]), [0.3, -1, -0.5]); k1.head(pitch=6)
    k2 = G().move(dx=0.10, dy=-0.08, dz=-0.02).turn_pelvis(Q(yaw=-30)).turn_upper(Q(yaw=-55)).turn_upper(Q(pitch=-20)); planted(k2)
    k2.foot('L', d=[0.12, 0, 0], pole=[1, 0.2, -0.3]); k2.foot('R', d=[0.06, 0.05, 0], pole=[1, 0.2, 0.4])
    k2.reach('R', k2.hip + np.array([0.66, 0.84, 0.02]), [0, 1, 0.4]); k2.reach('L', k2.hip + np.array([0.20, 0.68, -0.12]), [0.3, -1, -0.5]); k2.head(pitch=14)
    k3 = G().move(dx=0.13, dy=-0.12, dz=-0.03).turn_pelvis(Q(yaw=-42, pitch=-4)).turn_upper(Q(yaw=-72)).turn_upper(Q(pitch=-30)); planted(k3)
    k3.foot('L', d=[0.12, 0, 0], pole=[1, 0.2, -0.3]); k3.foot('R', d=[0.08, 0.07, 0], pole=[1, 0.2, 0.4])
    k3.reach('R', k3.hip + np.array([0.90, 0.56, -0.04]), [0, 1, 0.2]); k3.reach('L', k3.hip + np.array([0.18, 0.62, -0.14]), [0.3, -1, -0.5]); k3.head(pitch=22)
    k4 = k3.copy(); k4.move(dx=0.01, dy=-0.01)
    k5 = G().move(dx=0.04, dy=-0.06).turn_upper(Q(yaw=-15, pitch=-6)); planted(k5); k5.foot('L', d=[0.06, 0, 0])
    return keyed([(0, G(), 'lin'), (4, k1, 'smooth'), (7, k2, 'in'), (9, k3, 'snap'), (11, k4, 'lin'), (16, k5, 'smooth'), (22, G(), 'smooth')])


add('overhand', overhand(), src_='hand-keyed', c=9, h=11, e=22)


def rear_uppercut():
    k1 = G().move(dx=0.02, dy=-0.15, dz=0.03).turn_pelvis(Q(yaw=20, pitch=-6)).turn_upper(Q(yaw=30, pitch=-14, roll=-6)); planted(k1)
    k1.reach('R', k1.hip + np.array([0.12, 0.26, 0.26]), [-0.4, -1, 0.5]); k1.reach('L', k1.hip + np.array([0.30, 0.68, -0.10]), [0.3, -1, -0.5]); k1.head(pitch=10)
    k2 = G().move(dx=0.07, dy=0.03, dz=0.0).turn_pelvis(Q(yaw=-32, pitch=4)).turn_upper(Q(yaw=-48, pitch=10)); planted(k2)
    k2.reach('R', k2.hip + np.array([0.46, 0.98, 0.04]), [0.4, -1, 0.5]); k2.reach('L', k2.hip + np.array([0.22, 0.70, -0.14]), [0.3, -1, -0.5])
    k2.foot('R', d=[0.06, 0.07, 0], pole=[1, 0.2, 0.3]); k2.head(pitch=-10)
    k3 = k2.copy(); k3.move(dy=0.015); k3.turn_upper(Q(pitch=3))
    k4 = G().move(dy=-0.05).turn_upper(Q(yaw=-12)); planted(k4)
    return keyed([(0, G(), 'lin'), (5, k1, 'smooth'), (8, k2, 'snap'), (10, k3, 'lin'), (15, k4, 'smooth'), (21, G(), 'smooth')])


add('rearUp', rear_uppercut(), src_='hand-keyed', c=8, h=10, e=21)


def roundhouse():
    k1 = G().move(dx=0.03, dy=-0.03).turn_pelvis(Q(yaw=-15)).turn_upper(Q(yaw=-8)); planted(k1); k1.foot('L', d=[0.02, 0, 0.0], pole=[1, 0.2, -0.6])
    k2 = G().move(dx=0.06, dy=0.0, dz=-0.03).turn_pelvis(Q(yaw=-70, pitch=10)).turn_upper(Q(yaw=-35, pitch=10)); k2.foot('L', pos=GUARD.an['L'] + [0.02, 0, 0], pole=[1, 0.2, -0.6])
    k2.foot('R', pos=[HX0 + 0.30, 0.78, 0.05], pole=[0.3, 1, 0.3])
    k2.reach('L', k2.hip + np.array([0.42, 0.62, -0.30]), [0, -1, -0.4]); k2.arm('R', E=[-0.3, -0.85, 0.40], H=[-0.1, -0.95, 0.3]); k2.head(pitch=-8)
    k3 = G().move(dx=0.04, dy=0.02, dz=-0.04).turn_pelvis(Q(yaw=-100, pitch=26)).turn_upper(Q(yaw=-50, pitch=24)); k3.foot('L', pos=GUARD.an['L'] + [0.02, 0, 0], pole=[1, 0.2, -0.6])
    k3.foot('R', pos=[HX0 + 0.92, 1.42, -0.06], pole=[0.1, 1, 0.2])
    k3.reach('L', k3.hip + np.array([0.48, 0.66, -0.34]), [0, -1, -0.4]); k3.arm('R', E=[-0.55, -0.7, 0.45], H=[-0.45, -0.85, 0.3]); k3.head(pitch=-18)
    k4 = k3.copy(); k4.foot('R', d=[0.02, 0.01, 0.0])
    k5 = k2.copy(); k5.foot('R', d=[0.04, 0.04, 0])
    k6 = G().move(dy=-0.05); planted(k6)
    return keyed([(0, G(), 'lin'), (3, k1, 'smooth'), (6, k2, 'in'), (8, k3, 'snap'), (10, k4, 'lin'), (14, k5, 'smooth'), (18, k6, 'smooth'), (23, G(), 'smooth')])


add('round', roundhouse(), src_='hand-keyed', c=8, h=10, e=23)


def spin_back():
    def turned(yaw, pitch=0, dy=-0.04):
        p = G().move(dx=0.03, dy=dy).turn_pelvis(Q(yaw=yaw, pitch=pitch)).turn_upper(Q(yaw=yaw * 0.95, pitch=pitch * 1.2))
        p.head(yaw=-yaw * 0.25)  # spots the opponent over the shoulder
        p.foot('L', pos=GUARD.an['L'] + [0.04, 0, 0.02], pole=[1, 0.2, -0.2]); p.foot('R', pos=GUARD.an['R'].copy(), pole=[1, 0.1, 0.4])
        return p
    k1 = turned(-70); k1.foot('R', d=[0.10, 0.02, -0.12])
    k2 = turned(-150, -10, dy=-0.06); k2.foot('R', pos=[HX0 + 0.25, 0.62, -0.02], pole=[-1, 0.3, 0])
    k3 = turned(-180, -30, dy=-0.02); k3.foot('R', pos=[HX0 + 1.02, 1.02, 0.02], pole=[0, -1, 0.1]); k3.head(pitch=-14)
    k4 = k3.copy(); k4.foot('R', d=[0.03, 0.01, 0])
    k5 = turned(-250, -12); k5.foot('R', pos=[HX0 + 0.10, 0.45, 0.12], pole=[1, 0.2, 0.3])
    k6 = turned(-320, -4); k6.foot('R', pos=GUARD.an['R'] + [0.04, 0.05, 0], pole=[1, 0.1, 0.4])
    return keyed([(0, G(), 'lin'), (4, k1, 'in'), (8, k2, 'lin'), (10, k3, 'snap'), (12, k4, 'lin'), (17, k5, 'smooth'), (22, k6, 'smooth'), (26, G(), 'smooth')])


add('spin', spin_back(), src_='hand-keyed', c=10, h=12, e=26)


def flying_knee():
    k1 = G().move(dx=-0.02, dy=-0.14).turn_pelvis(Q(pitch=-6)).turn_upper(Q(pitch=-12)); planted(k1); k1.head(pitch=8)
    k1.reach('R', k1.hip + np.array([0.30, 0.62, 0.14]), [0.3, -1, 0.5]); k1.reach('L', k1.hip + np.array([0.34, 0.66, -0.12]), [0.3, -1, -0.5])
    k2 = G().move(dx=0.16, dy=0.20).turn_pelvis(Q(yaw=-20, pitch=-14)).turn_upper(Q(yaw=-12, pitch=6))
    k2.foot('R', pos=[HX0 + 0.42, 0.98, 0.04], pole=[1, 0.1, 0.1]); k2.foot('L', pos=[HX0 - 0.25, 0.50, -0.15], pole=[1, -0.4, -0.2])
    k2.reach('R', k2.hip + np.array([0.62, 0.70, 0.10]), [0, -1, 0.6]); k2.reach('L', k2.hip + np.array([0.64, 0.74, -0.10]), [0, -1, -0.6]); k2.head(pitch=-4)
    k3 = k2.copy(); k3.move(dx=0.04, dy=0.02); k3.foot('R', d=[0.10, 0.10, 0])
    k3.reach('R', k3.hip + np.array([0.46, 0.50, 0.10]), [0, -1, 0.6]); k3.reach('L', k3.hip + np.array([0.48, 0.54, -0.10]), [0, -1, -0.6])  # hands pull the head down onto the knee
    k4 = k3.copy(); k4.foot('R', d=[0.02, 0.01, 0])
    k5 = G().move(dx=0.04, dy=-0.10).turn_upper(Q(pitch=-8)); planted(k5)
    return keyed([(0, G(), 'lin'), (4, k1, 'smooth'), (8, k2, 'out'), (10, k3, 'snap'), (12, k4, 'lin'), (16, k5, 'in'), (21, G(), 'smooth')])


add('knee', flying_knee(), src_='hand-keyed', c=10, h=12, e=21)


def takedown():
    # level change, penetration step, wrap both legs, drive through, land on top, two ground strikes, stand
    k1 = G().move(dx=0.02, dy=-0.30).turn_pelvis(Q(pitch=-20)).turn_upper(Q(pitch=-34)); k1.head(pitch=26)
    k1.foot('L', d=[0.05, 0, 0], pole=[1, 0.2, -0.3]); k1.foot('R', d=[-0.08, 0, 0.02], pole=[1, 0.2, 0.4])
    k1.reach('R', k1.hip + np.array([0.42, 0.30, 0.18]), [0, -1, 0.6]); k1.reach('L', k1.hip + np.array([0.46, 0.34, -0.16]), [0, -1, -0.6])
    k2 = G().move(dx=0.32, dy=-0.50).turn_pelvis(Q(pitch=-34)).turn_upper(Q(pitch=-58)); k2.head(pitch=46)
    k2.foot('L', pos=[HX0 + 0.20, 0.10, -0.16], pole=[1, -0.5, -0.2]); k2.foot('R', pos=[HX0 - 0.55, 0.12, 0.18], pole=[1, 0.3, 0.3])
    k2.reach('R', k2.hip + np.array([0.72, -0.12, 0.22]), [-0.2, 1, 0.8]); k2.reach('L', k2.hip + np.array([0.74, -0.08, -0.22]), [-0.2, 1, -0.8])
    k3 = G().move(dx=0.40, dy=-0.38).turn_pelvis(Q(pitch=-26)).turn_upper(Q(pitch=-40)); k3.head(pitch=30)
    k3.foot('L', pos=[HX0 + 0.30, 0.12, -0.16], pole=[1, 0.2, -0.3]); k3.foot('R', pos=[HX0 - 0.30, 0.12, 0.18], pole=[1, 0.2, 0.4])
    k3.reach('R', k3.hip + np.array([0.52, 0.18, 0.18]), [-0.3, 1, 0.8]); k3.reach('L', k3.hip + np.array([0.54, 0.22, -0.18]), [-0.3, 1, -0.8])
    top = lambda: G().move(dx=0.42, dy=-0.58).turn_pelvis(Q(pitch=-4)).turn_upper(Q(pitch=-22))
    k4 = top(); k4.head(pitch=14)  # on top: knees down, chest up
    for p_ in (k4,):
        p_.foot('L', pos=[HX0 + 0.05, 0.10, -0.24], pole=[1, -0.9, -0.1]); p_.foot('R', pos=[HX0 - 0.10, 0.10, 0.26], pole=[1, -0.9, 0.1])
    k4.reach('R', k4.hip + np.array([0.18, 0.62, 0.16]), [-0.3, -1, 0.5]); k4.reach('L', k4.hip + np.array([0.40, 0.30, -0.18]), [0, -1, -0.4])
    k5 = k4.copy(); k5.turn_upper(Q(yaw=-25, pitch=-42)); k5.reach('R', k5.hip + np.array([0.62, -0.30, 0.02]), [0, 1, 0.4])   # right hand down
    k6 = k4.copy(); k6.reach('L', k6.hip + np.array([0.22, 0.60, -0.14]), [-0.3, -1, -0.5])
    k7 = k4.copy(); k7.turn_upper(Q(yaw=20, pitch=-42)); k7.reach('L', k7.hip + np.array([0.62, -0.28, -0.04]), [0, 1, -0.4])  # left hand down
    k8 = G().move(dx=0.2, dy=-0.25).turn_upper(Q(pitch=-14)); planted(k8)
    return keyed([(0, G(), 'lin'), (4, k1, 'in'), (8, k2, 'out'), (12, k3, 'smooth'), (17, k4, 'in'), (21, k4.copy(), 'lin'), (24, k5, 'snap'), (27, k6, 'smooth'),
                  (30, k7, 'snap'), (34, k4.copy(), 'smooth'), (40, k8, 'smooth'), (46, G(), 'smooth')])


add('takedown', takedown(), src_='hand-keyed', c=8, h=12, e=46, lin=1)


# ---- throws / slams (attacker side): grip, lift overhead, hold, drive down into the floor. The engine plays it by
# throw progress, so every hero's throw script (suplex, power slam, spike...) shares one readable lift-and-slam body line.
def lift_slam():
    def both(p, x, y, z, pole):
        p.reach('R', p.hip + np.array([x, y, z]), pole); p.reach('L', p.hip + np.array([x, y, -z]), pole)
    k1 = G().move(dx=0.08, dy=-0.10).turn_upper(Q(pitch=-14)); planted(k1); both(k1, 0.58, 0.55, 0.16, [0, -1, 0.3]); k1.head(pitch=10)
    k2 = G().move(dx=0.02, dy=0.03).turn_upper(Q(pitch=14)); planted(k2); both(k2, 0.12, 1.42, 0.16, [-0.3, 0, 1]); k2.head(pitch=-16)
    k3 = k2.copy(); k3.move(dy=0.015); both(k3, 0.06, 1.46, 0.16, [-0.3, 0, 1])
    k4 = G().move(dx=0.14, dy=-0.30).turn_upper(Q(pitch=-42)); planted(k4)
    k4.foot('L', d=[0.10, 0, 0], pole=[1, 0.2, -0.3]); both(k4, 0.80, 0.12, 0.16, [0, -1, 0.3]); k4.head(pitch=20)
    k5 = k4.copy(); k5.move(dy=-0.02)
    return keyed([(0, G(), 'lin'), (4, k1, 'smooth'), (16, k2, 'smooth'), (26, k3, 'lin'), (35, k4, 'in'), (40, k5, 'lin')])


add('slam', lift_slam(), src_='hand-keyed')

# ---- CMU motion capture (mocap.cs.cmu.edu, NSF EIA-0196217): real boxing and karate in place of the generic and
# hand-keyed strikes. Each window starts and ends in the performer's guard; '#<joint>@<s>' faces the clip along the
# strike at contact (boxers stand bladed, so hip facing would aim every punch off-line). L is the lead side.
CMU = os.environ.get('CMU_BVH', '/home/user/una-dinosauria/cmu-mocap/data/')
def detrend(fr, travel=0.3):
    """the engine owns the fighter's travel: take out the performer's net drift (start -> end), and cap what remains"""
    n = len(fr); h0 = fr[0].hip.copy(); h1 = fr[-1].hip.copy()
    for i, p in enumerate(fr):
        u = i / max(1, n - 1); d = (h0 + (h1 - h0) * u) - h0; d[1] = 0
        rel = p.hip - d - h0; rel[1] = 0
        for ax in (0, 2):
            if abs(rel[ax]) > travel: d[ax] += np.sign(rel[ax]) * (abs(rel[ax]) - travel)
        p.hip = p.hip - d
        for sd in p.an: p.an[sd] = p.an[sd] - d
    return fr


def mocap_at(lib, spec, ts):
    """poses sampled at arbitrary clip times (30 fps frame units): time-warped mocap"""
    r = mocap(lib, spec); n = r['n']; out = []
    for t in ts:
        f0 = min(int(np.floor(t)), n - 1); f1 = min(n - 1, f0 + 1); out.append(lerp_pose(from_rep(r, f0), from_rep(r, f1), t - f0))
    return out


def cmu(name, f, t0, t1, tc, aim, limb=None, travel=0.3, lib='cmu', root=None, **kw):
    spec = f'{root or CMU}{f}@{t0:.3f}-{t1:.3f}#{aim}@{tc:.3f}'
    fr = mocap_poses(lib, spec)
    # the engine owns the fighter's travel: take out the performer's net drift (start -> end), and cap what remains
    n = len(fr); h0 = fr[0].hip.copy(); h1 = fr[-1].hip.copy()
    for i, p in enumerate(fr):
        u = i / max(1, n - 1); d = (h0 + (h1 - h0) * u) - h0; d[1] = 0
        rel = p.hip - d - h0; rel[1] = 0
        for ax in (0, 2):
            if abs(rel[ax]) > travel: d[ax] += np.sign(rel[ax]) * (abs(rel[ax]) - travel)
        p.hip = p.hip - d
        for sd in p.an: p.an[sd] = p.an[sd] - d
    c = int(round((tc - t0) * 30))
    m = dict(c=c, h=min(c + 2, len(fr) - 2), e=len(fr) - 1, **kw)
    if limb: m['limb'] = limb
    add(name, fr, src_=f'{"ACCAD" if lib == "accad" else "CMU"} {os.path.basename(f)} {t0:.2f}-{t1:.2f}s', **m)
if os.path.isdir(CMU):
    cmu('jab', '014/14_01.bvh', 40.85, 41.75, 41.20, 'wrL', 'hL')
    cmu('cross', '014/14_01.bvh', 8.25, 9.35, 8.67, 'wrR', 'hR')
    cmu('hook', '014/14_01.bvh', 23.95, 24.95, 24.30, 'wrL', 'hL')
    cmu('overhand', '013/13_17.bvh', 4.90, 6.00, 5.30, 'wrR')
    cmu('rearUp', '014/14_01.bvh', 29.00, 30.00, 29.43, 'wrR')
    cmu('round', '135/135_07.bvh', 5.90, 7.30, 6.43, 'anR')
    cmu('kick', '135/135_11.bvh', 4.55, 5.90, 5.07, 'anR')
    cmu('knee', '075/75_16.bvh', 1.50, 2.80, 2.03, 'knR')
    cmu('spin', '090/90_06.bvh', 2.90, 4.60, 3.70, 'anL')
    # per-hero styles: the same input, each fighter's own martial art ('<clip>@<hero id>' overrides '<clip>')
    cmu('jab@kitsune', '135/135_09.bvh', 8.60, 9.60, 9.03, 'wrL', 'hL')        # karate lunge punch
    cmu('round@kitsune', '135/135_11.bvh', 12.60, 13.90, 13.17, 'anL')          # lead-leg side kick
    cmu('jab@warden', '014/14_03.bvh', 26.75, 27.80, 27.20, 'wrL', 'hL')       # long stepping jab
    cmu('kick@graven', '135/135_04.bvh', 6.20, 7.50, 6.77, 'anR')             # front kick
    cmu('kick@aerion', '090/90_05.bvh', 1.70, 3.30, 2.43, 'anL')              # jumping spin kick
    cmu('jab@graven', '014/14_03.bvh', 26.75, 27.80, 27.20, 'wrL', 'hL')
    cmu('cross@graven', '015/15_13.bvh', 52.50, 54.00, 53.23, 'wrR', 'hR')     # heavy planted straight
    cmu('cross@flux', '080/80_10.bvh', 2.05, 3.10, 2.50, 'wrR', 'hR')
else:
    print('CMU data not found at', CMU, '- keeping the hand-keyed strikes')


# ---- knockdowns (CMU): real falls and get-ups. The engine plays 'knock' up to frame 7.5 while airborne and lands on
# frame 8, so the fall is time-warped to put the back hitting the floor on frame 8; then the bounce and settle.
if os.path.isdir(CMU):
    FALL = CMU + '090/90_18.bvh'                       # fall onto the back (rug pulled), head away from the attacker
    def fall(t0, impact, t1, warp_n):
        n0 = (impact - t0) * 30; ts = [n0 * i / warp_n for i in range(warp_n + 1)] + [n0 + j for j in range(1, int((t1 - impact) * 30) + 1)]
        fr = detrend(mocap_at('cmu', f'{FALL}@{t0:.3f}-{t1:.3f}', ts), travel=0.6)
        h0 = fr[0].hip[1] - GUARD.hip[1]               # the take starts on a raised mat: start from the game's stance height
        for i, p in enumerate(fr[:warp_n + 1]):
            w = 1 - i / warp_n; rehip(p, p.hip - np.array([0, h0 * w, 0]))
        return fr
    kb = fall(0.62, 1.10, 1.80, 8)
    for i, p in enumerate(kb[:8]):                       # airborne part: carried at stance height, the engine owns the arc
        w = min(1, i / 2); rehip(p, np.array([p.hip[0], GUARD.hip[1] * w + p.hip[1] * (1 - w), p.hip[2]]))
    add('knock', kb, src_='CMU 90_18 0.62-1.80s (time-warped)', land=8)
    add('ko', fall(0.40, 1.10, 2.60, 21), src_='CMU 90_18 0.40-2.60s')
    up = detrend(mocap_poses('cmu', CMU + '140/140_08.bvh@2.150-5.600', step=2.2), travel=0.6)
    add('getup', up, src_='CMU 140_08 2.15-5.60s (x2.2)')
    for h in ('kitsune', 'aerion'):                    # the agile ones: quicker sit-up and spring to the feet
        add('getup@' + h, detrend(mocap_poses('cmu', CMU + '139/139_18.bvh@2.500-4.600', step=1.35), travel=0.6), src_='CMU 139_18 2.50-4.60s')

# ---- ACCAD Open Motion Project (CC BY 3.0, marker data solved to joints by c3d_src.py): per-fighter signature
# strikes, blocks and victories, so every fighter moves like themselves.
ACC = os.environ.get('ACCAD_C3D', '/tmp/claude-0/s/104778397766/scratchpad/dl/accad/')
if os.path.isdir(ACC):
    import c3d_read, c3d_src
    def peak(path, key):
        lab, rate, P = c3d_read.read(ACC + path); J, R = c3d_src.solve(lab, P)
        b = {'wr': 'sh', 'an': 'hp', 'kn': 'hp'}[key[:2]] + key[-1]
        d = J[key] - J[b]; reach = np.einsum('fi,fi->f', d, R['hips'][:, :, 0])
        if key[:2] != 'wr': reach = reach + 0.6 * (J[key][:, 1] - J[key][:, 1].min())
        return int(np.argmax(reach)) / rate, (len(P) - 1) / rate
    def accad(name, path, key, pre, post, limb=None, tc=None, **kw):
        pk, end = peak(path, key); tc = pk if tc is None else tc
        cmu(name, path, max(0, tc - pre), min(end, tc + post), tc, key, limb, lib='accad', root=ACC, **kw)
    K, P_, S_, W_ = 'Male2MartialArtsKicks_c3d/', 'Male2MartialArtsPunches_c3d/', 'Male2MartialArtsStances_c3d/', 'MartialArtsWalksTurns_c3d/'
    accad('hook@kitsune', P_ + 'E11 - backfist left.c3d', 'wrL', 0.40, 0.50, 'hL')        # snapping lead backfist
    accad('spin@kitsune', K + 'G4 -spinning back kick.c3d', 'anL', 0.85, 0.80)              # spinning back kick
    accad('up@graven', K + 'G6 -  axe kick.c3d', 'anR', 0.75, 0.80)                         # axe kick
    accad('spin@graven', K + 'G20 -  reverse spin cresent right.c3d', 'anR', 0.85, 0.80)    # reverse spinning crescent
    accad('hook@graven', P_ + 'E9 - body hook left.c3d', 'wrL', 0.45, 0.55, 'hL')           # digging body hook
    accad('kick@flailo', K + 'G13-  cresent right.c3d', 'anR', 0.70, 0.75)                  # crescent kick
    accad('spin@flux', K + 'G7 -  capoera.c3d', 'anL', 0.65, 0.85)                          # capoeira kick
    accad('round@flux', K + 'G16-  double kick.c3d', 'anR', 0.75, 0.85)                     # double roundhouse
    accad('kick@volt', K + 'G18-  push kick right.c3d', 'anR', 0.55, 0.70)                  # boxer's teep
    accad('round@warden', K + 'G9-  roundhouse right t2.c3d', 'anR', 0.70, 0.75)            # roundhouse
    def still(path, t, frames=2):  # one held pose from a take
        fr = mocap_poses('accad', f'{ACC}{path}@{t:.3f}-{t + 0.04:.3f}'); return [fr[0].copy() for _ in range(frames)]
    add('block@kitsune', still(W_ + 'E17 - block middle high.c3d', 0.95), src_='ACCAD E17 block middle high')
    add('cblock@kitsune', still(W_ + 'E18 - block middle low.c3d', 1.35), src_='ACCAD E18 block middle low')
    for nm, h, f, a, b in [('win', 'kitsune', 'D8 - bow to ready.c3d', 0.0, 2.0), ('win', 'volt', 'D10 - victory 2.c3d', 1.0, 4.5),
                           ('win', 'aerion', 'D9 - victory 1.c3d', 0.8, 4.0), ('win', 'graven', 'D12 - ready to taunt two to ready.c3d', 1.4, 4.2),
                           ('win', 'flux', 'D11 - ready to taunt one to ready.c3d', 1.4, 4.6)]:
        add(nm + '@' + h, detrend(mocap_poses('accad', f'{ACC}{S_}{f}@{a:.3f}-{b:.3f}'), travel=0.4), src_=f'ACCAD {f[:-4]} {a:.1f}-{b:.1f}s')
    # ---- hit reactions from real evasions: a dodge is the body's own snap away from a blow. Time-warped: neutral ->
    # extreme in a few frames (the engine holds the early frames through hit-stop), then a slower recovery.
    def react(path, sign, peak_at, t_from, t_to, snap=3, hold=2, rec=18, src=''):
        lab, rate, P = c3d_read.read(ACC + path); J, R = c3d_src.solve(lab, P)
        fw = R['hips'][:, :, 0]
        m = np.einsum('fi,fi->f', J['head'] - J['hips'], fw) if sign == 'back' else -(J['head'][:, 1] - J['hips'][:, 1])
        n = len(P); a = int(t_from * rate); b = int(t_to * rate)
        tp = (a + int(np.argmin(m[a:b]) if sign == 'back' else np.argmax(m[a:b]))) / rate  # moment of the deepest snap
        t0 = max(0.0, tp - peak_at); t1 = min((n - 1) / rate, tp + 0.75)
        u0 = (tp - t0) * 30; u1 = (t1 - tp) * 30
        ts = [u0 * (i / snap) ** 0.6 for i in range(snap + 1)] + [u0] * hold + [u0 + u1 * (1 - (1 - j / rec) ** 1.6) for j in range(1, rec + 1)]
        fr = detrend(mocap_at('accad', f'{ACC}{path}@{t0:.3f}-{t1:.3f}', ts), travel=0.35)
        return fr, f'ACCAD {os.path.basename(path)[:-4]} {t0:.2f}-{t1:.2f}s (time-warped)'
    fr, sr = react(W_ + 'E19 - dodge left.c3d', 'back', 0.45, 0.3, 1.3); add('hitH', fr, src_=sr)
    fr, sr = react(W_ + 'E20 - dodge right.c3d', 'back', 0.45, 0.5, 1.5)
    for h in ('volt', 'graven', 'flailo'): add('hitH@' + h, fr, src_=sr)   # the other way round: no two react the same
    fr, sr = react(W_ + 'E22 - duck right.c3d', 'down', 0.40, 0.4, 1.3, snap=4, hold=3); add('hitC', fr, src_=sr)
    fr, sr = react(W_ + 'E21 - duck left.c3d', 'down', 0.45, 0.8, 1.6, snap=4, hold=3)
    for h in ('warden', 'kitsune', 'aerion'): add('hitC@' + h, fr, src_=sr)

    # ---- fighting stances: real footwork loops, cut where the start and end poses match best
    def loop_cut(lib, spec_path, a, b, lo=1.0, hi=2.2):
        S_ = rep_src(lib); t, o = S_.frames(spec_path + f'@{a:.3f}-{b:.3f}', fps=30)
        keys = [k for k in ('wrR', 'wrL', 'elR', 'elL', 'anR', 'anL', 'knR', 'knL', 'head') if k in o]
        V = np.concatenate([o[k] - o['hips'] for k in keys], 1) / S_.leg; V = np.concatenate([V, o['hips'][:, 1:2] / S_.leg * 2], 1)
        best = None; up_ref = float(np.percentile(o['head'][:, 1] - o['hips'][:, 1], 80) / S_.leg)
        for i in range(len(t)):
            for j in range(i + int(lo * 30), min(len(t), i + int(hi * 30))):
                d = np.linalg.norm(V[i] - V[j]) + 0.02 * np.linalg.norm(V[i + 1] - V[i] - (V[j] - V[j - 1])) * 30
                d += 3.0 * max(0.0, up_ref - float(np.min(o['head'][i:j + 1, 1] - o['hips'][i:j + 1, 1]) / S_.leg))  # stay upright: no ducks/slips
                if best is None or d < best[0]: best = (d, i, j)
        _, i, j = best; return a + i / 30, a + j / 30
    from rep import src as rep_src
    for nm, lib, path, a, b in [('idle@volt', 'cmu', CMU + '014/14_01.bvh', 8.8, 11.2),
                                 ('idle@kitsune', 'accad', ACC + W_ + 'E8 - bounce.c3d', 0.5, 4.5),
                                 ('idle@flux', 'accad', ACC + S_ + 'D16 - switch stance and bounce.c3d', 3.0, 4.9)]:
        if lib == 'cmu' and not os.path.isdir(CMU): continue
        t0, t1 = loop_cut(lib, path, a, b)
        fr = mocap_poses(lib, f'{path}@{t0:.3f}-{t1:.3f}')
        n = len(fr); h0 = fr[0].hip.copy(); h1 = fr[-1].hip.copy()
        for i, p in enumerate(fr):  # close the loop: remove the net drift exactly, and centre over the stance
            d = (h1 - h0) * (i / max(1, n - 1)); d[1] = 0; rehip(p, p.hip - d)
        add(nm, fr, loop=True, src_=f'{lib.upper()} {os.path.basename(path)[:-4]} {t0:.2f}-{t1:.2f}s (loop)')
else:
    print('ACCAD data not found at', ACC, '- skipping the ACCAD styles')


# ---------------------------------------------------------------- write
def main(out):
    os.makedirs(out, exist_ok=True)
    names = list(CLIPS); meta = {}; chunks = []; off = 0
    for nm in names:
        c = CLIPS[nm]; fr = c['frames']
        if c['loop']:
            fr = loopify(fr, 4)
        arr = np.array([finalize(p) for p in fr], np.float64)
        # quaternion hemisphere continuity
        for qo in (3, 7, 11):
            for i in range(1, len(arr)):
                if np.dot(arr[i, qo:qo + 4], arr[i - 1, qo:qo + 4]) < 0: arr[i, qo:qo + 4] *= -1
        q = np.empty_like(arr)
        q[:, :3] = arr[:, :3] * 4096; q[:, 3:30] = arr[:, 3:30] * 32767; q[:, 30:36] = arr[:, 30:36] * 4096; q[:, 36:] = arr[:, 36:] * 32767
        q = np.clip(np.round(q), -32767, 32767).astype('<i2')
        chunks.append(q.tobytes())
        m = dict(off=off, n=len(arr), loop=c['loop'], src=c['src']); m.update({k: v for k, v in c['meta'].items()})
        meta[nm] = m; off += len(arr)
    data = b''.join(chunks)
    open(os.path.join(out, 'clips.bin'), 'wb').write(data)
    hdr = dict(version=1, fps=FPS, ch=42, scale=dict(pos=1 / 4096, rot=1 / 32767),
               layout='hip3 qP4 qC4 qH4 cD3 R.E3 R.H3 L.E3 L.H3 anR3 anL3 kpR3 kpL3 (char space: +x fwd, +y up, +z right/near; units: leg length)',
               consts=dict(th=TH, sh=SH, anY=C['anY'], hx0=HX0, guardHipY=float(GUARD.hip[1])), clips=meta)
    json.dump(hdr, open(os.path.join(out, 'clips.json'), 'w'), indent=0)
    print('clips', len(names), 'frames', off, 'bytes', len(data))
    return CLIPS


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'out')
