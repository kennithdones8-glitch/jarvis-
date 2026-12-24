# Graven: heavy war helm. Chunky faceted dome with a brow overhang, a cracked faceplate with a violet glow showing
# through a jagged eye slit and the crack, cheek guards with rivets, layered gorget, horns grown out of side bosses.
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from gearlib import *

reset()
P, part, idx, J = load_body('brute')
head = P[part == 3]
C = np.array([0.45, 8.2, 0.0])
env = Envelope(head, C)
ss = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((x - e0) / (e1 - e0), 0, 1))
objs = []

PLATE = mat('graven_plate', hexc('#4a3f60'), rough=0.46, metal=0.55)
DARK = mat('graven_dark', hexc('#231d2e'), rough=0.55, metal=0.45)
FACE = mat('graven_face', hexc('#3a3049'), rough=0.5, metal=0.5)
TRIM = mat('graven_trim', hexc('#7a6c94'), rough=0.4, metal=0.6)
HORN = mat('graven_horn', hexc('#d8cdbd'), rough=0.62, metal=0.0)
GLOW = mat('graven_glow', hexc('#12061f'), rough=0.3, metal=0.0, emissive=hexc('#7c2cff'), strength=2.2)

NK = 10
def facetpt(t, f, off):
    t = np.asarray(t, float)
    k = (np.mod(t + math.pi + 1e-9, 2 * math.pi)) / (2 * math.pi) * NK
    k0 = np.floor(k); a = (k - k0)[..., None]
    ta = -math.pi + k0 / NK * 2 * math.pi; tb = ta + 2 * math.pi / NK
    return env.pt(ta, f, off) * (1 - a) + env.pt(tb, f, off) * a
wrapd = lambda t: np.abs(np.mod(t + math.pi, 2 * math.pi) - math.pi)

# jagged slit: the dome's lower front edge breaks in a crack line
def jag(t):
    t = np.asarray(t, float)
    return 0.035 * np.sin(t * 17.0) * np.sin(t * 5.3 + 0.7) + 0.02 * np.sign(np.sin(t * 9.0)) * np.abs(np.sin(t * 9.0)) ** 3
def dome_lo(t):
    a = wrapd(t)
    return 0.15 + jag(t) * (1 - ss(0.9, 1.2, a)) - 1.0 * ss(0.85, 2.7, a)
brow = lambda t, f: 0.07 * np.clip(1 - wrapd(t) / 1.1, 0, 1) * (1 - ss(0.2, 0.5, f))       # heavy brow overhang
spine = lambda t, f: 0.05 * np.clip(1 - np.abs(np.sin(t)) * np.cos(f) / 0.16, 0, 1) * ss(0.25, 0.6, f)
dome = patch(env, 'head_dome', -math.pi, math.pi, dome_lo, lambda t: math.pi / 2 - 0.001,
             lambda t, f: 0.16 + brow(t, f) + spine(t, f), nu=NK * 3, nv=11, material=PLATE, wrap=True, posfn=facetpt,
             fspace=np.concatenate([[0, 0.04], np.linspace(0.1, 0.8, 7), [0.9, 0.96, 1.0]]))
lip(dome, 0.08, bevel=0.022, merge=0.004, angle=18)
objs.append(dome)

# glow behind the slit and the crack
g1 = patch(env, 'head_glow', -1.1, 1.1, lambda t: -0.08 + 0 * t, lambda t: 0.3 + 0 * t, lambda t, f: 0.07 + 0 * f, nu=14, nv=3, material=GLOW)
g2 = patch(env, 'head_glow2', -0.22, 0.22, lambda t: -1.0 + 0 * t, lambda t: -0.02 + 0 * t, lambda t, f: 0.1 + 0 * f, nu=4, nv=6, material=GLOW)
for g in (g1, g2):
    solid(g, 0.02, bevel=0, angle=50); objs.append(g)

# cracked faceplate: two halves meeting at a jagged, glowing crack down the centre line
def crack(f):
    f = np.asarray(f, float)
    return 0.03 * np.sin(f * 21.0 + 0.4) + 0.018 * np.sin(f * 47.0)
def gap(f):
    return 0.028 * np.clip((np.asarray(f, float) + 1.0) / 0.9, 0.12, 1)
fp_hi = lambda t: 0.04 - 0.22 * (np.abs(t) / 1.3) ** 1.7 + 0.5 * jag(t) * 0.5
fp_lo = lambda t: -1.02 + 0.2 * (np.abs(t) / 1.3) ** 2
keel = lambda t, f: 0.07 * np.clip(1 - np.abs(t) / 0.5, 0, 1)
for side in (1, -1):
    TM = 1.3
    def posfn(t, f, off, side=side):
        u = np.abs(t) / TM
        tt = t + (crack(f) + side * gap(f) / 2) * (1 - u) ** 2
        return env.pt(tt, f, off)
    t0, t1 = (0.0, TM) if side > 0 else (-TM, 0.0)
    half = patch(env, 'head_face%s' % ('L' if side > 0 else 'R'), t0, t1, fp_lo, fp_hi,
                 lambda t, f: 0.15 + keel(t, f) - 0.02 * (np.abs(f + 0.45) < 0.03), nu=10, nv=9, material=FACE, posfn=posfn)
    orient_out(half, C)
    lip(half, 0.06, bevel=0.016, segs=1, angle=24)
    objs.append(half)

# breathing ribs across the lower faceplate
for i, fy in enumerate([-0.5, -0.64, -0.78]):
    w = 0.46 - 0.08 * i
    for side in (1, -1):
        rb = patch(env, 'head_rib%d%d' % (i, side > 0), 0.06 if side > 0 else -w, w if side > 0 else -0.06, lambda t, fy=fy: fy + 0 * t, lambda t, fy=fy: fy + 0.045 + 0 * t,
                   lambda t, f: 0.185 + keel(t, f), nu=4, nv=2, material=TRIM)
        orient_out(rb, C); solid(rb, 0.03, bevel=0.008, segs=1, angle=40); objs.append(rb)

# cheek guards with rivets
for side in (1, -1):
    u = lambda t: np.clip((np.abs(t) - 1.0) / 0.95, 0, 1)
    t0, t1 = (1.0, 1.95) if side > 0 else (-1.95, -1.0)
    ck = patch(env, 'head_cheek%s' % ('L' if side > 0 else 'R'), t0, t1, lambda t: -1.0 + 0.3 * u(t), lambda t: 0.12 - 0.35 * u(t) ** 2,
               lambda t, f: 0.22 + 0.02 * np.clip(1 - np.abs(f + 0.4) / 0.5, 0, 1), nu=9, nv=8, material=PLATE, posfn=facetpt)
    orient_out(ck, C)
    lip(ck, 0.07, bevel=0.018, segs=1, angle=24)
    objs.append(ck)
    for (tt, ff) in [(1.12, -0.05), (1.12, -0.75), (1.75, -0.5)]:
        objs.append(ico('head_rivet%s%.0f%.0f' % (side, tt * 10, ff * -10), env.pt(side * tt, ff, 0.255), 0.035, TRIM))

# gorget: three heavy lames round the back of the neck
for i, (fa, fb, off) in enumerate([(-0.95, -0.6, 0.2), (-1.12, -0.82, 0.25), (-1.28, -1.0, 0.3)]):
    ng = patch(env, 'head_gorget%d' % i, 1.9, 2 * math.pi - 1.9, lambda t, fa=fa: fa + 0 * t, lambda t, fb=fb: fb + 0 * t, lambda t, f, off=off: off + 0 * f, nu=12, nv=3, material=TRIM if i == 1 else PLATE)
    orient_out(ng, C)
    lip(ng, 0.06, bevel=0.016, segs=1, angle=30)
    objs.append(ng)

# horns: a flared boss on each side of the dome, the horn growing out of it, sweeping out, up and forward
def hornpath(side):
    t, f = side * 1.42, 0.42
    b = env.pt(t, f, 0.16 + 0.0)
    n = sdir(t, f); out = np.array([0, 0, side * 1.0])
    pts = [b - n * 0.05, b + n * 0.22, b + n * 0.35 + out * 0.45 + np.array([0.05, 0.12, 0]), b + out * 1.05 + np.array([0.15, 0.5, 0]),
           b + out * 1.25 + np.array([0.35, 1.1, 0]), b + out * 1.0 + np.array([0.7, 1.55, 0])]
    pts = np.array(pts)
    # smooth with catmull-rom
    Q = np.vstack([pts[0] * 2 - pts[1], pts, pts[-1] * 2 - pts[-2]]); out_ = []
    for i in range(1, len(Q) - 2):
        for s in np.linspace(0, 1, 5, endpoint=False):
            p0, p1, p2, p3 = Q[i - 1:i + 3]
            out_.append(0.5 * (2 * p1 + (-p0 + p2) * s + (2 * p0 - 5 * p1 + 4 * p2 - p3) * s * s + (-p0 + 3 * p1 - 3 * p2 + p3) * s ** 3))
    out_.append(pts[-1])
    return np.array(out_), b, n
horns = []
for side in (1, -1):
    path, b, n = hornpath(side)
    rr = lambda s: 0.25 * (1 - s) ** 1.2 + 0.012
    ring = lambda s, a: 1 + 0.06 * max(0, math.sin(s * 40)) ** 4 * (1 - s)  # growth ridges
    hn = sweep('head_horn%s' % ('L' if side > 0 else 'R'), path, rr, prof=10, material=HORN, ring_fn=ring)
    shade(hn, 50); objs.append(hn); horns.append(hn)
    # boss: a flared collar the horn grows from
    bp = np.array([b - n * 0.06, b + n * 0.06, b + n * 0.14])
    boss = sweep('head_boss%s' % ('L' if side > 0 else 'R'), bp, lambda s: 0.34 - 0.1 * s, prof=12, material=TRIM, closed_tip=False, cap_base=False)
    shade(boss, 40); objs.append(boss)
    ring2 = sweep('head_bossrim%s' % ('L' if side > 0 else 'R'), np.array([b + n * 0.12, b + n * 0.2]), lambda s: 0.25 - 0.03 * s, prof=12, material=DARK, closed_tip=False, cap_base=False)
    shade(ring2, 40); objs.append(ring2)

occ = body_occluder(P, idx, part)
bake_ao(objs, occ, lo=0.45)
# horns: darken toward the base (stained bone), pale tips
for hn in horns:
    me = hn.data; ca = me.color_attributes['Color']
    ys = np.array([v.co.y for v in me.vertices]); y0, y1 = ys.min(), ys.max()
    for i, d in enumerate(ca.data):
        s = (me.vertices[i].co.y - y0) / (y1 - y0)
        g = 0.28 + 0.72 * s ** 0.8
        c = d.color
        d.color = (c[0] * g, c[1] * g * 0.97, c[2] * g * 0.95, 1)
export(objs, os.path.join(OUT, 'graven.glb'))
